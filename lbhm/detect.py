"""Boulder detection over images of any size by sliced inference.

The slicing scheme follows astroNils/YOLOv8-BeyondEarth (MIT, predict.py: get_sliced_prediction): slices the size of
the training tiles, upscaled at inference; a prediction touching a slice edge is dropped unless that edge is the
image border, because the overlapping neighbour slice sees it whole; then a global NMS removes duplicates.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import cv2
import numpy as np


@dataclass
class Boulder:
    id: int
    x: float  # centroid, image pixels
    y: float
    diameter_m: float  # equivalent diameter of the mask outline
    area_m2: float
    confidence: float
    bbox: tuple[float, float, float, float]  # x1, y1, x2, y2 in image pixels
    polygon: list[list[float]]  # outline in image pixels

    def to_dict(self) -> dict:
        return asdict(self)


def slice_starts(length: int, size: int, overlap: float) -> list[int]:
    if length <= size:
        return [0]
    step = max(1, int(size * (1 - overlap)))
    starts = list(range(0, length - size, step))
    return starts + [length - size]


def _outline(mask: np.ndarray) -> np.ndarray | None:
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    return max(contours, key=cv2.contourArea).reshape(-1, 2).astype(np.float32)


def detect(image: np.ndarray, model, pixel_m: float, *, slice_px: int = 500, overlap: float = 0.2, imgsz: int = 1024,
           conf: float = 0.10, iou: float = 0.5, edge_frac: float = 0.05, max_det: int = 2000, batch: int = 8,
           device=None, progress=None) -> list[Boulder]:
    """Detect boulders in a 2-D uint8 image. Returns boulders sorted by confidence (highest first)."""
    import torch
    from torchvision.ops import nms

    h, w = image.shape[:2]
    gray = image if image.ndim == 2 else cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    windows = [(x0, y0) for y0 in slice_starts(h, slice_px, overlap) for x0 in slice_starts(w, slice_px, overlap)]
    boxes, scores, outlines, areas = [], [], [], []
    for b0 in range(0, len(windows), batch):
        chunk = windows[b0:b0 + batch]
        tiles = [cv2.cvtColor(np.ascontiguousarray(gray[y0:y0 + slice_px, x0:x0 + slice_px]), cv2.COLOR_GRAY2BGR)
                 for x0, y0 in chunk]
        results = model.predict(tiles, imgsz=imgsz, conf=conf, iou=iou, max_det=max_det, retina_masks=True,
                                verbose=False, device=device)
        for (x0, y0), tile, r in zip(chunk, tiles, results):
            if r.masks is None or len(r.boxes) == 0:
                continue
            th, tw = tile.shape[:2]
            m = edge_frac * slice_px
            masks = r.masks.data.cpu().numpy() > 0.5
            for (x1, y1, x2, y2), s, mask in zip(r.boxes.xyxy.cpu().numpy(), r.boxes.conf.cpu().numpy(), masks):
                touches = ((x1 < m and x0 > 0) or (y1 < m and y0 > 0) or
                           (x2 > tw - m and x0 + tw < w) or (y2 > th - m and y0 + th < h))
                if touches:
                    continue
                poly = _outline(mask[:th, :tw])
                if poly is None or len(poly) < 3:
                    continue
                boxes.append([x1 + x0, y1 + y0, x2 + x0, y2 + y0])
                scores.append(float(s))
                outlines.append(poly + np.array([x0, y0], dtype=np.float32))
                areas.append(float(mask[:th, :tw].sum()))
        if progress:
            progress(min(b0 + batch, len(windows)), len(windows))
    if not boxes:
        return []
    keep = nms(torch.tensor(boxes), torch.tensor(scores), iou).tolist()
    out = []
    for i in sorted(keep, key=lambda k: -scores[k]):
        poly = outlines[i]
        area_px = max(areas[i], 1.0)  # mask pixel count; contourArea under-counts masks a few px wide
        mom = cv2.moments(poly)
        cx, cy = (mom["m10"] / mom["m00"], mom["m01"] / mom["m00"]) if mom["m00"] else (
            (boxes[i][0] + boxes[i][2]) / 2, (boxes[i][1] + boxes[i][3]) / 2)
        area_m2 = area_px * pixel_m ** 2
        out.append(Boulder(id=len(out), x=round(cx, 2), y=round(cy, 2),
                           diameter_m=round(2 * np.sqrt(area_m2 / np.pi), 2), area_m2=round(area_m2, 2),
                           confidence=round(scores[i], 3), bbox=tuple(round(float(v), 1) for v in boxes[i]),
                           polygon=[[round(float(px), 1), round(float(py), 1)] for px, py in poly]))
    return out
