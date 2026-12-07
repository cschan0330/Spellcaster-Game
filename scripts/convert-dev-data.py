"""Convert Spellcaster's Dev mode JSON export to NumPy model inputs."""
import argparse
import json
from pathlib import Path

import numpy as np

RUNES = ("fire", "water", "earth", "wind", "lightning")
# Exports from the 6-output model add "none"; older exports have the five runes only.
KNOWN_ORDERS = (RUNES, RUNES + ("none",))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, help="Spellcaster Dev mode JSON export")
    args = parser.parse_args()

    payload = json.loads(args.export.read_text(encoding="utf-8"))
    if payload.get("schemaVersion") not in (1, 2):
        parser.error("Expected a Spellcaster Dev mode export (version 1 or 2).")
    CLASS_ORDER = tuple(payload.get("modelInput", {}).get("classOrder", RUNES))
    if CLASS_ORDER not in KNOWN_ORDERS:
        parser.error("The exported class order does not match Spellcaster.")

    images, labels, predictions, scores, logits = [], [], [], [], []
    outcomes, sessions, record_indices = [], [], []
    for index, record in enumerate(payload["records"]):
        if record.get("type") != "drawing" or record.get("pixels") is None:
            continue
        pixels = np.asarray(record["pixels"], dtype=np.float32)
        if pixels.shape != (784,) or not np.isfinite(pixels).all() or pixels.min() < 0 or pixels.max() > 1:
            parser.error(f"Record {index} has an invalid 28 x 28 input tensor.")
        intended = record.get("intended")
        if intended not in RUNES:
            parser.error(f"Record {index} has no valid prompted rune label.")
        prediction = record.get("prediction") or {}
        predicted = prediction.get("rune")
        raw_logits = prediction.get("logits")
        if raw_logits is not None and len(raw_logits) != len(CLASS_ORDER):
            parser.error(f"Record {index} has an invalid logit vector.")
        images.append(pixels.reshape(1, 28, 28))
        labels.append(CLASS_ORDER.index(intended))
        predictions.append(CLASS_ORDER.index(predicted) if predicted in CLASS_ORDER else -1)
        scores.append(prediction.get("score", np.nan))
        logits.append(raw_logits if raw_logits is not None else [np.nan] * len(CLASS_ORDER))
        outcomes.append(record["outcome"])
        sessions.append(record["session"])
        record_indices.append(index)

    if not images:
        parser.error("The export has no drawings with model input pixels.")
    labels = np.asarray(labels, dtype=np.int64)
    predictions = np.asarray(predictions, dtype=np.int64)
    misclassified = (predictions >= 0) & (predictions != labels)
    destination = args.export.with_suffix(".npz")
    np.savez_compressed(
        destination, inputs=np.stack(images), labels=labels,
        predicted_labels=predictions, scores=np.asarray(scores, dtype=np.float32),
        logits=np.asarray(logits, dtype=np.float32), misclassified=misclassified,
        outcomes=np.asarray(outcomes), sessions=np.asarray(sessions),
        record_indices=np.asarray(record_indices, dtype=np.int64), class_order=np.asarray(CLASS_ORDER),
    )
    print(f"Saved {len(images)} inputs, including {misclassified.sum()} top-class mismatches, to {destination}.")


if __name__ == "__main__":
    main()
