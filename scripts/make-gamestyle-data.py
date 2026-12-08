"""Build rune images drawn the way the game draws player strokes.

The base dataset's Earth and Lightning come from thin Quick, Draw! bitmaps, while the
game renders every player stroke as a thicker 8 px line. The "none" data is rendered the
game way, so without this file the model can learn "thick game-style line = none".
This script adds rune examples rendered the same way as the game and the none data:

    earth      Quick, Draw! "triangle" strokes
    lightning  Quick, Draw! "lightning" strokes (at most 2 pen strokes, skips cloud drawings)
    wind       procedural S curves with hand wobble
    water      procedural droplets with hand wobble

Fire is not included: the original flame extraction from campfire drawings is not available.

Usage (on the training server):
    python make-gamestyle-data.py
    python make-gamestyle-data.py --per-class 1000 --out gamestyle-data.npz

Quick, Draw! drawings: Google, Inc. and contributors, CC BY 4.0.
"""
import argparse
import json
import random
import urllib.request
from pathlib import Path

import numpy as np

CLASS_ORDER = ("fire", "water", "earth", "wind", "lightning", "none")
URL = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/{}.ndjson"
QUICKDRAW = {"earth": ("triangle", 3), "lightning": ("lightning", 2)}  # class: (category, max strokes)
PROCEDURAL = ("wind", "water")
CANVAS, SPAN, LINE_WIDTH, MIN_SPAN = 112, 76, 8, 18  # from lib/spellcaster-recognizer.js


def rasterize(points):
    """Python port of rasterize() in lib/spellcaster-recognizer.js (same as make-none-data.py)."""
    pts = np.asarray(points, dtype=np.float64)
    if len(pts) < 2:
        return None
    lo, hi = pts.min(0), pts.max(0)
    width, height = hi - lo
    if max(width, height) < MIN_SPAN:
        return None
    scale = SPAN / max(width, height)
    pts = (pts - lo - np.array([width, height]) / 2) * scale + CANVAS / 2
    centers = np.stack(np.meshgrid(np.arange(CANVAS) + 0.5, np.arange(CANVAS) + 0.5), -1).reshape(-1, 2)
    a, b = pts[:-1], pts[1:]
    ab = b - a
    length2 = np.maximum((ab ** 2).sum(1), 1e-12)
    dist = np.full(len(centers), np.inf)
    for start in range(0, len(a), 64):
        sa, sab, sl = a[start:start + 64], ab[start:start + 64], length2[start:start + 64]
        rel = centers[:, None, :] - sa[None]
        t = np.clip((rel * sab[None]).sum(-1) / sl[None], 0, 1)
        dist = np.minimum(dist, np.sqrt(((rel - t[..., None] * sab[None]) ** 2).sum(-1)).min(1))
    alpha = np.clip(LINE_WIDTH / 2 - dist + 0.5, 0, 1).reshape(CANVAS, CANVAS)
    return alpha.reshape(28, 4, 28, 4).mean((1, 3)).astype(np.float32)


# ---------------------------------------------------------------- procedural shapes
def wobble(points, rng, amount):
    """Hand tremor: slow drift plus small jitter, in drawing units."""
    points = np.asarray(points, dtype=np.float64)
    drift = rng.normal(0, amount, points.shape).cumsum(0) * 0.12
    return points + drift - drift.mean(0) + rng.normal(0, amount * 0.35, points.shape)


def transform(points, rng, max_turn=20):
    """Random rotation, uneven scaling and optional reversed drawing direction."""
    turn = np.radians(rng.uniform(-max_turn, max_turn))
    rot = np.array([[np.cos(turn), -np.sin(turn)], [np.sin(turn), np.cos(turn)]])
    points = (points @ rot.T) * np.array([rng.uniform(0.75, 1.25), rng.uniform(0.75, 1.25)])
    return points[::-1] if rng.random() < 0.5 else points


def wind(rng):
    """An S drawn top to bottom as two round arcs: the upper one opens right, the lower one left."""
    r_top, r_bottom = rng.uniform(40, 60), rng.uniform(40, 60)
    n = int(rng.integers(30, 50))
    # Upper arc (y up): from upper right, over the top, down the left side to the middle.
    # Random arc lengths mix tightly curled S shapes with open, shallow ones.
    a = np.radians(np.linspace(rng.uniform(30, 110), 270, n))
    upper = np.c_[r_top * np.cos(a), r_top + r_top * np.sin(a)]
    # Lower arc: from the middle, down the right side and round the bottom to lower left.
    b = np.radians(np.linspace(90, rng.uniform(-150, -70), n))
    lower = np.c_[r_bottom * np.cos(b), -r_bottom + r_bottom * np.sin(b)]
    points = np.r_[upper, lower[1:]] * np.array([rng.uniform(1.0, 1.6), -1.0])  # wider, and y down
    return wobble(transform(points, rng), rng, rng.uniform(1.0, 3.0))


def water(rng):
    """A droplet: round bottom, pointed top, drawn in one loop from the tip."""
    t = np.linspace(0, 1, int(rng.integers(60, 100)))
    r = rng.uniform(55, 85)
    angle = np.pi / 2 + 2 * np.pi * t
    x, y = r * np.cos(angle), -r * np.sin(angle)
    tip = np.exp(-(t / 0.13) ** 2) + np.exp(-((1 - t) / 0.13) ** 2)
    y = y - tip * r * rng.uniform(0.6, 1.1)
    x = x * (1 - 0.6 * tip)
    points = transform(np.c_[x, y], rng, max_turn=15)
    overshoot = int(rng.integers(0, 6))  # players often close the loop past the start
    if overshoot:
        points = np.r_[points, points[1:overshoot + 1]]
    return wobble(points, rng, rng.uniform(1.0, 3.0))


GENERATORS = {"wind": wind, "water": water}


# ---------------------------------------------------------------- Quick, Draw!
def read_lines(category, source_dir):
    if source_dir:
        with open(Path(source_dir) / f"{category}.ndjson", encoding="utf-8") as handle:
            yield from handle
    else:
        with urllib.request.urlopen(URL.format(category), timeout=60) as response:
            for raw in response:
                yield raw.decode("utf-8")


def from_quickdraw(category, max_strokes, count, source_dir, rng):
    pool = []
    for line in read_lines(category, source_dir):
        record = json.loads(line)
        if record.get("recognized") and len(record["drawing"]) <= max_strokes:
            pool.append(record["drawing"])
        if len(pool) >= count * 3:
            break
    rng.shuffle(pool)
    images = []
    for drawing in pool:
        image = rasterize([(x, y) for xs, ys in drawing for x, y in zip(xs, ys)])
        if image is not None and image.max() > 0:
            images.append(image)
        if len(images) == count:
            break
    return images


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--classes", nargs="+", default=["earth", "lightning", "wind", "water"])
    parser.add_argument("--per-class", type=int, default=1000)
    parser.add_argument("--split", type=float, nargs=3, default=(0.8, 0.1, 0.1), metavar=("TRAIN", "VAL", "TEST"))
    parser.add_argument("--source-dir", help="Folder with <category>.ndjson files, instead of downloading.")
    parser.add_argument("--seed", type=int, default=20261208)
    parser.add_argument("--out", type=Path, default=Path("gamestyle-data.npz"))
    args = parser.parse_args()

    py_rng, rng = random.Random(args.seed), np.random.default_rng(args.seed)
    inputs, labels, splits, sources = [], [], [], []
    for name in args.classes:
        print(f"Building {name} ...")
        if name in QUICKDRAW:
            category, max_strokes = QUICKDRAW[name]
            images = from_quickdraw(category, max_strokes, args.per_class, args.source_dir, py_rng)
            source = f"quickdraw:{category}"
        elif name in GENERATORS:
            images = []
            while len(images) < args.per_class:
                image = rasterize(GENERATORS[name](rng))
                if image is not None:
                    images.append(image)
            source = "procedural"
        else:
            parser.error(f"No game-style source for {name}.")
        n = len(images)
        if n < args.per_class:
            print(f"  warning: only {n} {name} images (wanted {args.per_class})")
        n_train, n_val = round(n * args.split[0]), round(n * args.split[1])
        inputs += images
        labels += [CLASS_ORDER.index(name)] * n
        splits += ["train"] * n_train + ["val"] * n_val + ["test"] * (n - n_train - n_val)
        sources += [f"{name}:{source}"] * n

    inputs = np.stack(inputs)[:, None]
    np.savez_compressed(args.out, inputs=inputs, labels=np.asarray(labels, dtype=np.int64),
                        split=np.asarray(splits), category=np.asarray(sources), class_order=np.asarray(CLASS_ORDER))
    counts = {s: splits.count(s) for s in ("train", "val", "test")}
    print(f"Saved {len(inputs)} game-style rune inputs to {args.out}: {counts}")
    try:
        from PIL import Image
        rows = []
        for name in args.classes:
            picks = [i for i, s in enumerate(sources) if s.startswith(name + ":")][:12]
            rows.append(np.concatenate([np.pad(inputs[i, 0], 1, constant_values=0.3) for i in picks], 1))
        grid = np.concatenate(rows, 0)
        preview = args.out.with_suffix(".png")
        Image.fromarray((grid * 255).astype(np.uint8)).resize((grid.shape[1] * 4, grid.shape[0] * 4), Image.NEAREST).save(preview)
        print(f"Preview saved to {preview} (rows: {', '.join(args.classes)}).")
    except ImportError:
        pass


if __name__ == "__main__":
    main()
