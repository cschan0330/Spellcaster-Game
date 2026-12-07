"""Build the Spellcaster "none" (not a rune) class from Quick, Draw! sketches.

Each drawing is joined into one continuous stroke and rasterized exactly the way
the game's browser recognizer does it (lib/spellcaster-recognizer.js):
center the trace on a 112 x 112 canvas, scale its longer side to 76 px, draw a
round 8 px white stroke, then average alpha over 4 x 4 blocks into 28 x 28.

Usage (on the training server):
    python make-none-data.py
    python make-none-data.py --per-category 1000 --out none-data.npz

Without internet, download the .ndjson files yourself and pass --source-dir.
Quick, Draw! drawings: Google, Inc. and contributors, CC BY 4.0.
"""
import argparse
import json
import random
import urllib.request
from pathlib import Path

import numpy as np

CATEGORIES = ("hurricane", "circle", "cloud", "star", "square")
CLASS_ORDER = ("fire", "water", "earth", "wind", "lightning", "none")
NONE_LABEL = CLASS_ORDER.index("none")
URL = "https://storage.googleapis.com/quickdraw_dataset/full/simplified/{}.ndjson"

# Constants copied from lib/spellcaster-recognizer.js
CANVAS, SPAN, LINE_WIDTH, MIN_SPAN = 112, 76, 8, 18


def rasterize(points):
    """Python port of rasterize() in lib/spellcaster-recognizer.js.

    points: sequence of (x, y). Returns float32 [28, 28] in [0, 1], or None
    when the game would reject the stroke as too short.
    """
    pts = np.asarray(points, dtype=np.float64)
    if len(pts) < 2:
        return None
    lo, hi = pts.min(0), pts.max(0)
    width, height = hi - lo
    if max(width, height) < MIN_SPAN:
        return None
    scale = SPAN / max(width, height)
    pts = (pts - lo - np.array([width, height]) / 2) * scale + CANVAS / 2

    # Distance from every pixel center to the polyline. A round-capped,
    # round-joined stroke is exactly "distance <= half the line width".
    centers = np.stack(np.meshgrid(np.arange(CANVAS) + 0.5, np.arange(CANVAS) + 0.5), -1).reshape(-1, 2)
    a, b = pts[:-1], pts[1:]
    ab = b - a
    length2 = np.maximum((ab ** 2).sum(1), 1e-12)
    dist = np.full(len(centers), np.inf)
    for start in range(0, len(a), 64):  # chunk segments to bound memory
        sa, sab, sl = a[start:start + 64], ab[start:start + 64], length2[start:start + 64]
        rel = centers[:, None, :] - sa[None]
        t = np.clip((rel * sab[None]).sum(-1) / sl[None], 0, 1)
        d = np.sqrt(((rel - t[..., None] * sab[None]) ** 2).sum(-1)).min(1)
        dist = np.minimum(dist, d)
    # Anti-aliased coverage, like the canvas edge falloff.
    alpha = np.clip(LINE_WIDTH / 2 - dist + 0.5, 0, 1).reshape(CANVAS, CANVAS)
    return alpha.reshape(28, 4, 28, 4).mean((1, 3)).astype(np.float32)


def join_strokes(drawing):
    """Quick, Draw! strokes are [[xs], [ys]]; join them into one pen-down trace."""
    return [(x, y) for xs, ys in drawing for x, y in zip(xs, ys)]


def read_lines(category, source_dir):
    if source_dir:
        with open(Path(source_dir) / f"{category}.ndjson", encoding="utf-8") as handle:
            yield from handle
    else:
        # Stream: only the lines we need are read, nothing is stored on disk.
        with urllib.request.urlopen(URL.format(category), timeout=60) as response:
            for raw in response:
                yield raw.decode("utf-8")


def collect(category, count, max_strokes, pool_factor, source_dir, rng):
    pool = []
    for line in read_lines(category, source_dir):
        record = json.loads(line)
        if not record.get("recognized") or len(record["drawing"]) > max_strokes:
            continue
        pool.append(record)
        if len(pool) >= count * pool_factor:
            break
    rng.shuffle(pool)
    images, ids = [], []
    for record in pool:
        image = rasterize(join_strokes(record["drawing"]))
        if image is None or image.max() == 0:
            continue
        images.append(image)
        ids.append(str(record["key_id"]))
        if len(images) == count:
            break
    if len(images) < count:
        print(f"  warning: {category} has only {len(images)} usable drawings (wanted {count})")
    return images, ids


def save_preview(inputs, categories, path, per_category=12):
    try:
        from PIL import Image
    except ImportError:
        print("Pillow is not installed, skipping the preview image.")
        return
    rows = []
    for category in dict.fromkeys(categories):
        picks = [i for i, c in enumerate(categories) if c == category][:per_category]
        row = np.concatenate([np.pad(inputs[i, 0], 1, constant_values=0.3) for i in picks], 1)
        rows.append(row)
    width = max(r.shape[1] for r in rows)
    grid = np.concatenate([np.pad(r, ((0, 0), (0, width - r.shape[1]))) for r in rows], 0)
    Image.fromarray((grid * 255).astype(np.uint8)).resize((grid.shape[1] * 4, grid.shape[0] * 4), Image.NEAREST).save(path)
    print(f"Preview saved to {path} (one row per category, top to bottom: {', '.join(dict.fromkeys(categories))}).")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--categories", nargs="+", default=list(CATEGORIES))
    parser.add_argument("--per-category", type=int, default=1000)
    parser.add_argument("--split", type=float, nargs=3, default=(0.8, 0.1, 0.1), metavar=("TRAIN", "VAL", "TEST"))
    parser.add_argument("--max-strokes", type=int, default=3,
                        help="Skip drawings with more pen lifts than this (the game takes one stroke).")
    parser.add_argument("--pool-factor", type=int, default=3, help="Read this many times more candidates before sampling.")
    parser.add_argument("--source-dir", help="Folder with <category>.ndjson files, instead of downloading.")
    parser.add_argument("--seed", type=int, default=20261207)
    parser.add_argument("--out", type=Path, default=Path("none-data.npz"))
    args = parser.parse_args()

    rng = random.Random(args.seed)
    inputs, categories, ids, splits = [], [], [], []
    for category in args.categories:
        print(f"Collecting {category} ...")
        images, keys = collect(category, args.per_category, args.max_strokes, args.pool_factor, args.source_dir, rng)
        n = len(images)
        n_train, n_val = round(n * args.split[0]), round(n * args.split[1])
        # Split inside each category so train/val/test all contain every shape.
        split = ["train"] * n_train + ["val"] * n_val + ["test"] * (n - n_train - n_val)
        inputs += images
        categories += [category] * n
        ids += keys
        splits += split

    inputs = np.stack(inputs)[:, None]  # [N, 1, 28, 28], values 0..1
    np.savez_compressed(
        args.out, inputs=inputs, labels=np.full(len(inputs), NONE_LABEL, dtype=np.int64),
        split=np.asarray(splits), category=np.asarray(categories), key_id=np.asarray(ids),
        class_order=np.asarray(CLASS_ORDER),
    )
    counts = {s: splits.count(s) for s in ("train", "val", "test")}
    print(f"Saved {len(inputs)} 'none' inputs to {args.out}: {counts}. Label = {NONE_LABEL} (none).")
    save_preview(inputs, categories, args.out.with_suffix(".png"))


if __name__ == "__main__":
    main()
