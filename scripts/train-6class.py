"""Train the Spellcaster rune CNN with a sixth "none" (not a rune) class.

Architecture and training settings follow MODEL_SPEC.md; only the output grows
from 5 to 6 logits. The HUD icon augmentation of the original notebook is not
included.

Expected files (defaults, change with the options below):
    Spellcaster-Rune-Dataset-25000/train.npz, val.npz, test.npz   (base runes)
    none-data.npz                                                  (from make-none-data.py)

Usage:
    python train-6class.py
    python train-6class.py --base-dir Spellcaster-Rune-Dataset-25000 --none none-data.npz --out-dir run-6class

Outputs in --out-dir: runes.onnx, best.pt, metrics.json
"""
import argparse
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

CLASS_ORDER = ("fire", "water", "earth", "wind", "lightning", "none")
NONE = CLASS_ORDER.index("none")
CUTOFF = 0.60  # the game's current softmax cutoff


# ---------------------------------------------------------------- model
def block(cin, cout):
    return nn.Sequential(
        nn.Conv2d(cin, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
        nn.Conv2d(cout, cout, 3, padding=1, bias=False), nn.BatchNorm2d(cout), nn.ReLU(inplace=True),
        nn.MaxPool2d(2),
    )


class RuneCNN(nn.Module):
    """MODEL_SPEC.md: 24/48/64-channel blocks, 2x2 avg pool (stride 1), dense 256 -> 96 -> classes."""

    def __init__(self, classes=len(CLASS_ORDER)):
        super().__init__()
        self.features = nn.Sequential(block(1, 24), block(24, 48), block(48, 64))  # 28 -> 14 -> 7 -> 3
        self.pool = nn.AvgPool2d(2, stride=1)  # 3x3 -> 2x2, 64 * 2 * 2 = 256
        self.head = nn.Sequential(nn.Flatten(), nn.Linear(256, 96), nn.ReLU(inplace=True),
                                  nn.Dropout(0.20), nn.Linear(96, classes))

    def forward(self, x):
        return self.head(self.pool(self.features(x)))


# ---------------------------------------------------------------- data
def load_data(base_dir, none_path):
    """Return {split: (x float32 [N,1,28,28] in 0..1, y int64)} with base runes + none."""
    none = np.load(none_path)
    assert tuple(none["class_order"]) == CLASS_ORDER, "none-data.npz class order differs"
    data = {}
    for split in ("train", "val", "test"):
        base = np.load(Path(base_dir) / f"{split}.npz")
        bx = base["images"].astype(np.float32)[:, None] / 255.0  # uint8 0..255 -> 0..1
        by = base["labels"].astype(np.int64)
        assert by.max() < NONE, "base dataset should only contain the five runes"
        pick = none["split"] == split
        nx, ny = none["inputs"][pick].astype(np.float32), none["labels"][pick].astype(np.int64)
        data[split] = (np.concatenate([bx, nx]), np.concatenate([by, ny]))
        counts = np.bincount(data[split][1], minlength=len(CLASS_ORDER))
        print(f"{split:5s}: {len(data[split][1]):6d} images  " +
              "  ".join(f"{c}={n}" for c, n in zip(CLASS_ORDER, counts)))
    return data


# ---------------------------------------------------------------- train / eval
@torch.no_grad()
def predict(model, x, batch=2048):
    model.eval()
    return torch.cat([model(x[i:i + batch]) for i in range(0, len(x), batch)])


def evaluate(model, x, y):
    logits = predict(model, x)
    loss = F.cross_entropy(logits, y).item()
    probs = logits.softmax(1)
    score, pred = probs.max(1)
    return loss, (pred == y).float().mean().item(), pred.cpu().numpy(), score.cpu().numpy()


def train_one(args, data, device, batch_size):
    torch.manual_seed(args.seed)
    random.seed(args.seed)
    np.random.seed(args.seed)
    model = RuneCNN().to(device)
    x_train, y_train = (torch.from_numpy(a).to(device) for a in data["train"])
    x_val, y_val = (torch.from_numpy(a).to(device) for a in data["val"])
    steps = (len(y_train) + batch_size - 1) // batch_size
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, max_lr=args.lr, epochs=args.epochs,
                                                steps_per_epoch=steps, pct_start=0.15)
    best, best_key, since = None, None, 0
    gen = torch.Generator(device="cpu").manual_seed(args.seed)
    for epoch in range(1, args.epochs + 1):
        model.train()
        order = torch.randperm(len(y_train), generator=gen).to(device)
        total = 0.0
        for i in range(0, len(order), batch_size):
            idx = order[i:i + batch_size]
            loss = F.cross_entropy(model(x_train[idx]), y_train[idx])
            opt.zero_grad(set_to_none=True)
            loss.backward()
            opt.step()
            sched.step()
            total += loss.item() * len(idx)
        val_loss, val_acc, _, _ = evaluate(model, x_val, y_val)
        key = (val_acc, -val_loss)  # validation accuracy, then lower loss as tie-breaker
        mark = ""
        if best_key is None or key > best_key:
            best_key, since, mark = key, 0, "  *best"
            best = {"epoch": epoch, "val_acc": val_acc, "val_loss": val_loss,
                    "state": {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}}
        else:
            since += 1
        print(f"  batch {batch_size} epoch {epoch:2d}  train loss {total / len(y_train):.4f}  "
              f"val loss {val_loss:.4f}  val acc {val_acc * 100:.2f}%{mark}")
        if since >= args.patience:
            print(f"  early stop: no improvement for {args.patience} epochs")
            break
    return best


def report(pred, score, y):
    n = len(CLASS_ORDER)
    cm = np.zeros((n, n), dtype=int)
    np.add.at(cm, (y, pred), 1)
    recall = cm.diagonal() / cm.sum(1)
    precision = cm.diagonal() / np.maximum(cm.sum(0), 1)
    f1 = np.where(precision + recall > 0, 2 * precision * recall / np.maximum(precision + recall, 1e-12), 0)
    cast = (score >= CUTOFF) & (pred != NONE)  # what the game would cast
    rune, junk = y != NONE, y == NONE
    game = {
        "rune_cast_correctly": float((cast & (pred == y) & rune).sum() / rune.sum()),
        "rune_cast_wrongly": float((cast & (pred != y) & rune).sum() / rune.sum()),
        "rune_rejected": float((~cast & rune).sum() / rune.sum()),
        "rune_rejected_as_none": float(((pred == NONE) & rune).sum() / rune.sum()),
        "none_cast_as_rune": float((cast & junk).sum() / junk.sum()),
    }
    print("\nTest accuracy %.2f%%, macro F1 %.4f" % ((pred == y).mean() * 100, f1.mean()))
    print("\nPer-class recall")
    for c, r, row in zip(CLASS_ORDER, recall, cm):
        others = ", ".join(f"{v} {CLASS_ORDER[j]}" for j, v in enumerate(row) if v and CLASS_ORDER[j] != c)
        print(f"  {c:10s} {r * 100:6.2f}%  ({row.sum()} images){'  -> ' + others if others else ''}")
    print("\nConfusion matrix (rows = actual, columns = predicted)")
    print("            " + "".join(f"{c[:6]:>8s}" for c in CLASS_ORDER))
    for c, row in zip(CLASS_ORDER, cm):
        print(f"  {c:10s}" + "".join(f"{v:8d}" for v in row))
    print(f"\nAs the game would play it (cast when top class is a rune and score >= {CUTOFF:.2f})")
    print(f"  real runes cast correctly : {game['rune_cast_correctly'] * 100:6.2f}%")
    print(f"  real runes cast wrongly   : {game['rune_cast_wrongly'] * 100:6.2f}%")
    print(f"  real runes rejected       : {game['rune_rejected'] * 100:6.2f}%  "
          f"(of which predicted none: {game['rune_rejected_as_none'] * 100:.2f}%)")
    print(f"  none drawings cast        : {game['none_cast_as_rune'] * 100:6.2f}%")
    return {"accuracy": float((pred == y).mean()), "macro_f1": float(f1.mean()),
            "recall": dict(zip(CLASS_ORDER, map(float, recall))), "confusion": cm.tolist(), "game": game}


def export_onnx(model, path, device):
    model.eval()
    dummy = torch.zeros(1, 1, 28, 28, device=device)
    kwargs = dict(input_names=["drawing"], output_names=["logits"], opset_version=17)
    try:
        torch.onnx.export(model, dummy, str(path), dynamo=False, **kwargs)
    except TypeError:  # older torch without the dynamo argument
        torch.onnx.export(model, dummy, str(path), **kwargs)
    print(f"\nSaved {path} ({path.stat().st_size:,} bytes)")
    try:
        import onnx
        graph = onnx.load(str(path)).graph
        shape = lambda v: [d.dim_value for d in v.type.tensor_type.shape.dim]
        print(f"  input  {graph.input[0].name} {shape(graph.input[0])}")
        print(f"  output {graph.output[0].name} {shape(graph.output[0])}")
    except ImportError:
        pass
    try:
        import onnxruntime as ort
        x = torch.rand(64, 1, 28, 28)
        session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
        onnx_out = np.concatenate([session.run(None, {"drawing": x[i:i + 1].numpy()})[0] for i in range(64)])
        torch_out = predict(model, x.to(device)).cpu().numpy()
        print(f"  ONNX vs PyTorch: max logit difference {np.abs(onnx_out - torch_out).max():.2e}, "
              f"same top class {np.mean(onnx_out.argmax(1) == torch_out.argmax(1)) * 100:.0f}%")
    except ImportError:
        print("  onnxruntime is not installed, skipped the ONNX vs PyTorch check.")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--base-dir", default="Spellcaster-Rune-Dataset-25000")
    parser.add_argument("--none", default="none-data.npz")
    parser.add_argument("--out-dir", type=Path, default=Path("run-6class"))
    parser.add_argument("--batch-sizes", type=int, nargs="+", default=[128, 256])
    parser.add_argument("--epochs", type=int, default=24)
    parser.add_argument("--patience", type=int, default=6)
    parser.add_argument("--lr", type=float, default=0.002)
    parser.add_argument("--seed", type=int, default=20261123)
    args = parser.parse_args()

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"Device: {device}")
    data = load_data(args.base_dir, args.none)
    params = sum(p.numel() for p in RuneCNN().parameters())
    print(f"Model parameters: {params:,} (5-class original: 126,717)\n")

    results = []
    for batch_size in args.batch_sizes:
        start = time.time()
        best = train_one(args, data, device, batch_size)
        best["batch_size"] = batch_size
        print(f"  batch {batch_size}: best epoch {best['epoch']}, val acc {best['val_acc'] * 100:.2f}% "
              f"({time.time() - start:.0f}s)\n")
        results.append(best)
    chosen = max(results, key=lambda r: (r["val_acc"], -r["val_loss"]))
    print(f"Selected batch {chosen['batch_size']}, epoch {chosen['epoch']}, val acc {chosen['val_acc'] * 100:.2f}%")

    model = RuneCNN().to(device)
    model.load_state_dict(chosen["state"])
    x_test, y_test = data["test"]
    _, _, pred, score = evaluate(model, torch.from_numpy(x_test).to(device), torch.from_numpy(y_test).to(device))
    metrics = report(pred, score, y_test)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    torch.save({"state_dict": chosen["state"], "class_order": CLASS_ORDER}, args.out_dir / "best.pt")
    export_onnx(model, args.out_dir / "runes.onnx", device)
    metrics.update(selected={k: chosen[k] for k in ("batch_size", "epoch", "val_acc", "val_loss")},
                   class_order=CLASS_ORDER, seed=args.seed)
    (args.out_dir / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(f"Saved best.pt and metrics.json to {args.out_dir}/")


if __name__ == "__main__":
    main()
