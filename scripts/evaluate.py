"""Evaluate trained boulder-segmentation weights and write the report the web app's Evidence tab reads.

Two test sets:
  1. held-out frames: 13 lunar NAC frames held out whole (data/boulder2024_frames.yaml, split test). Headline.
  2. published split: the dataset's tile-level test split (data/raw/boulder2024/data.yaml). Its frames also have
     tiles in train, so it is optimistic; reported for comparison with the dataset paper.

Per split: Ultralytics val (box and mask mAP) at imgsz 1024, max_det 1000, plus precision/recall at the operating
confidence from mask-IoU matching (IoU >= 0.5, greedy by IoU). On the held-out frames, matched boulders also give
the diameter error (equivalent diameter 2*sqrt(area/pi), both areas as rasterised pixel counts on the 500 px tile).

    python scripts/evaluate.py --weights <run>/yolo/weights/best.pt --device 0
    python scripts/evaluate.py --weights <best.pt> --device cpu --limit 8 --out reports/eval_smoke.json
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
from pathlib import Path

import cv2
import numpy as np
import yaml

ROOT = Path(__file__).resolve().parent.parent
TMP = ROOT / "reports" / "_eval_tmp"
IMGSZ, MAX_DET, IOU_MATCH = 1024, 1000, 0.5
SPLITS = [
    ("Held-out NAC frames (unseen)", ROOT / "data" / "boulder2024_frames.yaml"),
    ("Published test split (tile-level)", ROOT / "data" / "raw" / "boulder2024" / "data.yaml"),
]


# ---------- matching and diameter math (unit-tested, no model needed) ----------

def frame_id(name: str) -> str:
    return re.sub(r"_\d+_image\.png$", "", name)


def read_polygons(label: Path, size: int) -> list[np.ndarray]:
    """YOLO-seg label file -> polygons in pixel coordinates of a size x size tile."""
    polys = []
    if not label.exists():
        return polys
    for line in label.read_text().splitlines():
        v = line.split()[1:]
        if len(v) >= 6:
            polys.append(np.array(v, dtype=float).reshape(-1, 2) * size)
    return polys


def rasterise(polys: list[np.ndarray], shape: tuple[int, int]) -> list[np.ndarray]:
    masks = []
    for p in polys:
        m = np.zeros(shape, np.uint8)
        cv2.fillPoly(m, [np.round(p).astype(np.int32)], 1)
        masks.append(m.astype(bool))
    return masks


def equivalent_diameter(area_px: float) -> float:
    return float(2 * np.sqrt(area_px / np.pi))


def _bbox(m: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.nonzero(m)
    if len(xs) == 0:
        return None
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def iou_matrix(pred: list[np.ndarray], gt: list[np.ndarray]) -> np.ndarray:
    """Mask IoU for every (pred, gt) pair; only pairs whose boxes overlap are computed."""
    out = np.zeros((len(pred), len(gt)), np.float32)
    pb, gb = [_bbox(m) for m in pred], [_bbox(m) for m in gt]
    for i, (pm, b1) in enumerate(zip(pred, pb)):
        if b1 is None:
            continue
        for j, (gm, b2) in enumerate(zip(gt, gb)):
            if b2 is None or b1[0] >= b2[2] or b2[0] >= b1[2] or b1[1] >= b2[3] or b2[1] >= b1[3]:
                continue
            x0, y0, x1, y1 = min(b1[0], b2[0]), min(b1[1], b2[1]), max(b1[2], b2[2]), max(b1[3], b2[3])
            a, b = pm[y0:y1, x0:x1], gm[y0:y1, x0:x1]
            union = np.logical_or(a, b).sum()
            out[i, j] = np.logical_and(a, b).sum() / union if union else 0.0
    return out


def greedy_match(iou: np.ndarray, thr: float = IOU_MATCH) -> list[tuple[int, int, float]]:
    """One-to-one matches with IoU >= thr, taking the highest-IoU pairs first."""
    pairs = [(float(iou[i, j]), i, j) for i, j in zip(*np.nonzero(iou >= thr))]
    used_p, used_g, out = set(), set(), []
    for v, i, j in sorted(pairs, reverse=True):
        if i not in used_p and j not in used_g:
            used_p.add(i)
            used_g.add(j)
            out.append((int(i), int(j), v))
    return out


def tile_stats(pred: list[np.ndarray], gt: list[np.ndarray]) -> dict:
    matches = greedy_match(iou_matrix(pred, gt)) if pred and gt else []
    diam = [(equivalent_diameter(pred[i].sum()), equivalent_diameter(gt[j].sum())) for i, j, _ in matches]
    return {"tp": len(matches), "fp": len(pred) - len(matches), "fn": len(gt) - len(matches), "diam": diam}


def summarise_diameters(pairs: list[tuple[float, float]]) -> dict | None:
    if not pairs:
        return None
    p, g = np.array(pairs).T
    return {"matched": int(len(pairs)), "median_rel_err": round(float(np.median(np.abs(p - g) / g)), 4),
            "median_abs_err_px": round(float(np.median(np.abs(p - g))), 3)}


# ---------- evaluation with a model ----------

def split_images(data_yaml: Path) -> list[Path]:
    cfg = yaml.safe_load(data_yaml.read_text())
    base = Path(cfg.get("path", data_yaml.parent))
    test = base / cfg["test"]
    if test.is_file():
        return [Path(p) for p in test.read_text().split() if p.strip()]
    return sorted(test.glob("*.png"))


def stage(name: str, images: list[Path]) -> Path:
    """Link the tiles and labels into reports/_eval_tmp/<name>/ so Ultralytics' label cache lands there, not in data/."""
    d = TMP / name
    shutil.rmtree(d, ignore_errors=True)
    (d / "images").mkdir(parents=True)
    (d / "labels").mkdir(parents=True)
    for img in images:
        lab = img.parent.parent / "labels" / (img.stem + ".txt")
        for src, dst in ((img, d / "images" / img.name), (lab, d / "labels" / lab.name)):
            if src.exists():
                try:
                    os.link(src, dst)
                except OSError:
                    shutil.copy2(src, dst)
    y = d / "data.yaml"
    y.write_text(f"path: {d.as_posix()}\ntrain: images\nval: images\ntest: images\nnames:\n  0: boulder\n")
    return y


def evaluate_split(model, label: str, data_yaml: Path, limit: int | None, device, conf: float, diameters: bool) -> dict:
    images = split_images(data_yaml)
    if limit:
        images = images[:limit]
    slug = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
    staged = stage(slug, images)
    m = model.val(data=str(staged), split="test", imgsz=IMGSZ, max_det=MAX_DET, device=device, batch=4, workers=0,
                  plots=False, project=str(TMP / "val"), name=slug, exist_ok=True, verbose=False)
    tp = fp = fn = 0
    diam = []
    for img in images:
        # one image per call: Ultralytics treats a Python list source as a single batch, which OOMs at 593 x 1024 px
        r = next(iter(model.predict(str(img), imgsz=IMGSZ, conf=conf, max_det=MAX_DET, retina_masks=True,
                                    device=device, verbose=False)))
        h, w = r.orig_shape
        pred = [] if r.masks is None else list(r.masks.data.cpu().numpy() > 0.5)
        lab = Path(r.path).parent.parent / "labels" / (Path(r.path).stem + ".txt")
        gt = rasterise(read_polygons(lab, w), (h, w))
        s = tile_stats(pred, gt)
        tp, fp, fn = tp + s["tp"], fp + s["fp"], fn + s["fn"]
        diam += s["diam"]
    row = {"name": label, "tiles": len(images), "frames": len({frame_id(p.name) for p in images}),
           "box_map50": round(float(m.box.map50), 4), "box_map50_95": round(float(m.box.map), 4),
           "mask_map50": round(float(m.seg.map50), 4), "mask_map50_95": round(float(m.seg.map), 4),
           "precision": round(tp / (tp + fp), 4) if tp + fp else 0.0,
           "recall": round(tp / (tp + fn), 4) if tp + fn else 0.0,
           "val_precision": round(float(m.box.mp), 4), "val_recall": round(float(m.box.mr), 4)}
    return {"row": row, "diam": diam if diameters else []}


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--weights", required=True, type=Path)
    ap.add_argument("--device", default="0")
    ap.add_argument("--limit", type=int, default=None, help="evaluate only the first N tiles of each split")
    ap.add_argument("--conf", type=float, default=0.35, help="operating confidence for matching P/R and diameters")
    ap.add_argument("--out", type=Path, default=ROOT / "reports" / "eval.json")
    a = ap.parse_args()

    from ultralytics import YOLO

    model = YOLO(str(a.weights))
    rows, diam = [], []
    for i, (label, y) in enumerate(SPLITS):
        r = evaluate_split(model, label, y, a.limit, a.device, a.conf, diameters=(i == 0))
        rows.append(r["row"])
        diam += r["diam"]

    run_report = a.weights.resolve().parent.parent.parent / "report.json"
    rep = json.loads(run_report.read_text()) if run_report.exists() else {}
    stats = json.loads((ROOT / "data" / "dataset_stats.json").read_text())
    tiles = stats["tiles_per_body"]
    out = {
        "model": f"{rep.get('model', 'YOLO-seg')} fine-tuned ({a.weights.name})",
        "weights": str(a.weights),
        "dataset": (f"BOULDERING 2024 (Prieur et al., Zenodo 14250874, CC-BY-4.0): {sum(tiles.values())} labelled "
                    f"500 px tiles ({tiles['moon']} Moon, {tiles['mars']} Mars, {tiles['earth']} Earth)"),
        "train_tiles": stats["split_sizes"]["train"],
        "instances_total": stats["instances_total"],
        "epochs": rep.get("epochs_run"),
        "operating_conf": a.conf,
        "limit": a.limit,
        "notes": (f"mAP from Ultralytics val (imgsz {IMGSZ}, max_det {MAX_DET}). Precision and recall are at confidence "
                  f"{a.conf}: a prediction counts when its mask overlaps a labelled outline with IoU >= {IOU_MATCH}."
                  + (f" Quick check on the first {a.limit} tiles of each split only." if a.limit else "")),
        "splits": rows,
        "diameter": summarise_diameters(diam),
    }
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(out, indent=2))
    print(json.dumps(out, indent=2))
    print(f"\nwritten: {a.out}")


if __name__ == "__main__":
    main()
