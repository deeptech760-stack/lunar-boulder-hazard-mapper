"""Dataset statistics and a frame-held-out split for the BOULDERING 2024 dataset.

The published split is tile-level: every test frame also has tiles in train, so its test score is optimistic.
This script holds out whole lunar NAC frames instead (the same situation as running on a new site) and writes
image lists that Ultralytics reads directly.

    python scripts/make_splits.py data/raw/boulder2024
"""
import argparse
import json
import random
import re
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

HOLDOUT_SHARE = 0.12  # of lunar tiles
SEED = 7


def frame_id(name: str) -> str:
    return re.sub(r"_\d+_image\.png$", "", name)


def body(frame: str) -> str:
    if frame.startswith(("M", "NAC_")):
        return "moon"
    if frame.startswith("ESP_"):
        return "mars"
    return "earth"


def label_stats(label: Path) -> tuple[int, list[float]]:
    """Instance count and equivalent diameters (px, on a 500 px tile) from YOLO polygon labels."""
    diam = []
    for line in label.read_text().splitlines():
        v = line.split()[1:]
        if len(v) < 6:
            continue
        xy = np.array(v, dtype=float).reshape(-1, 2) * 500
        x, y = xy[:, 0], xy[:, 1]
        area = 0.5 * abs(np.dot(x, np.roll(y, 1)) - np.dot(y, np.roll(x, 1)))
        diam.append(2 * np.sqrt(area / np.pi))
    return len(diam), diam


def main(root: Path) -> None:
    tiles = defaultdict(list)  # frame -> [(split, image path)]
    for split in ("train", "validation", "test"):
        for img in sorted((root / split / "images").glob("*.png")):
            tiles[frame_id(img.name)].append((split, img))

    counts, diams = [], []
    for imgs in tiles.values():
        for _, img in imgs:
            lab = img.parent.parent / "labels" / (img.stem + ".txt")
            n, d = label_stats(lab) if lab.exists() else (0, [])
            counts.append(n)
            diams += d
    counts, diams = np.array(counts), np.array(diams)

    lunar = {f: v for f, v in tiles.items() if body(f) == "moon"}
    total_lunar = sum(len(v) for v in lunar.values())
    candidates = sorted(f for f, v in lunar.items() if 15 <= len(v) <= 160)
    random.Random(SEED).shuffle(candidates)
    holdout, n = [], 0
    for f in candidates:
        if n >= HOLDOUT_SHARE * total_lunar:
            break
        holdout.append(f)
        n += len(lunar[f])

    lists = {"train": [], "val": [], "test_frames": [], "test_official": []}
    for f, imgs in tiles.items():
        for split, img in imgs:
            if f in holdout:
                lists["test_frames"].append(img)
            elif split == "train":
                lists["train"].append(img)
            elif split == "validation":
                lists["val"].append(img)
            if split == "test":
                lists["test_official"].append(img)

    out = root.parent.parent  # data/
    for name, paths in lists.items():
        (out / f"split_{name}.txt").write_text("\n".join(p.as_posix() for p in paths) + "\n")
    (out / "boulder2024_frames.yaml").write_text(
        f"path: {out.as_posix()}\ntrain: split_train.txt\nval: split_val.txt\ntest: split_test_frames.txt\n"
        "names:\n  0: boulder\n"
    )

    stats = {
        "frames": {b: c for b, c in Counter(body(f) for f in tiles).items()},
        "tiles_per_body": {b: sum(len(v) for f, v in tiles.items() if body(f) == b) for b in ("moon", "mars", "earth")},
        "instances_total": int(counts.sum()),
        "instances_per_tile": {"mean": round(float(counts.mean()), 1), "p95": int(np.percentile(counts, 95)),
                               "max": int(counts.max()), "empty_tiles": int((counts == 0).sum())},
        "diameter_px_on_500px_tile": {q: round(float(np.percentile(diams, p)), 1)
                                      for q, p in (("p5", 5), ("p25", 25), ("median", 50), ("p75", 75), ("p95", 95))},
        "split_frames_heldout": holdout,
        "split_sizes": {k: len(v) for k, v in lists.items()},
    }
    (out / "dataset_stats.json").write_text(json.dumps(stats, indent=2))
    print(json.dumps(stats, indent=2))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("root", type=Path)
    main(ap.parse_args().root.resolve())
