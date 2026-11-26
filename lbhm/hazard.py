"""Landing hazard map: every grid cell is a candidate touchdown point for the lander's centre.

A cell is UNSAFE when a detected boulder lies under the lander footprint or the steepest slope under the footprint
reaches the unsafe limit; CAUTION when a boulder is within the safety margin, the slope reaches the caution limit,
the local boulder density is high, a low-confidence detection lies under the footprint, or there is no slope data;
SAFE otherwise. A reason bitmask per cell records which rule fired, so the viewer can say why.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass

import cv2
import numpy as np

SAFE, CAUTION, UNSAFE = 0, 1, 2
REASONS = {
    1: "boulder under lander footprint",
    2: "slope at or above unsafe limit",
    4: "boulder within safety margin",
    8: "slope at or above caution limit",
    16: "high boulder density nearby",
    32: "low-confidence detection under footprint",
    64: "no slope data",
}


@dataclass
class HazardParams:
    grid_m: float = 2.0  # resolution of the hazard map
    lander_diameter_m: float = 6.0  # footprint incl. legs; an assumption, adjustable in the UI
    margin_m: float = 5.0  # extra clearance for touchdown dispersion
    slope_caution_deg: float = 10.0
    slope_unsafe_deg: float = 15.0  # Chandrayaan-2 site criterion: slopes < 15 deg
    boulder_min_m: float = 0.5  # Chandrayaan-2 site criterion: boulders < 50 cm
    min_confidence: float = 0.35  # detections at or above this count as boulders
    low_confidence: float = 0.15  # detections between this and min_confidence raise caution
    density_radius_m: float = 50.0
    density_caution_per_ha: float = 30.0
    n_sites: int = 5
    site_separation_m: float = 150.0

    def to_dict(self) -> dict:
        return asdict(self)


def _disk(radius_cells: float) -> np.ndarray:
    r = max(int(np.ceil(radius_cells)), 0)
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def _dist_to(mask: np.ndarray, cell_m: float) -> np.ndarray:
    """Distance in metres from every cell to the nearest True cell (inf when there is none)."""
    if not mask.any():
        return np.full(mask.shape, np.inf, dtype=np.float32)
    return cv2.distanceTransform((~mask).astype(np.uint8), cv2.DIST_L2, 5) * cell_m


def compute(boulders: list[dict], shape_px: tuple[int, int], pixel_m: float, slope: np.ndarray | None,
            p: HazardParams) -> dict:
    """boulders: dicts with x, y (image px), diameter_m, confidence. slope: degrees on the image grid or None."""
    f = p.grid_m / pixel_m  # image px per hazard cell
    gh, gw = int(np.ceil(shape_px[0] / f)), int(np.ceil(shape_px[1] / f))

    def stamp(items) -> np.ndarray:
        m = np.zeros((gh, gw), np.uint8)
        for b in items:
            cv2.circle(m, (int(b["x"] / f), int(b["y"] / f)), max(int(round(b["diameter_m"] / 2 / p.grid_m)), 0), 1, -1)
        return m.astype(bool)

    big = [b for b in boulders if b["diameter_m"] >= p.boulder_min_m]
    sure = [b for b in big if b["confidence"] >= p.min_confidence]
    weak = [b for b in big if p.low_confidence <= b["confidence"] < p.min_confidence]
    d_sure = _dist_to(stamp(sure), p.grid_m)
    d_weak = _dist_to(stamp(weak), p.grid_m)
    r = p.lander_diameter_m / 2

    density = np.zeros((gh, gw), np.float32)
    for b in sure:
        density[min(int(b["y"] / f), gh - 1), min(int(b["x"] / f), gw - 1)] += 1
    rad = p.density_radius_m / p.grid_m
    k = _disk(rad).astype(np.float32)
    density = cv2.filter2D(density, -1, k, borderType=cv2.BORDER_CONSTANT) / (np.pi * p.density_radius_m ** 2 / 1e4)

    reasons = np.zeros((gh, gw), np.uint8)
    reasons |= np.where(d_sure < r, 1, 0).astype(np.uint8)
    reasons |= np.where((d_sure >= r) & (d_sure < r + p.margin_m), 4, 0).astype(np.uint8)
    reasons |= np.where(d_weak < r, 32, 0).astype(np.uint8)
    reasons |= np.where(density >= p.density_caution_per_ha, 16, 0).astype(np.uint8)

    slope_fp = None
    if slope is not None:
        s = cv2.resize(slope, (gw, gh), interpolation=cv2.INTER_AREA)
        nodata = ~np.isfinite(s)
        slope_fp = cv2.dilate(np.where(nodata, 0, s).astype(np.float32), _disk(r / p.grid_m))
        nodata_fp = cv2.dilate(nodata.astype(np.uint8), _disk(r / p.grid_m)).astype(bool)
        reasons |= np.where(slope_fp >= p.slope_unsafe_deg, 2, 0).astype(np.uint8)
        reasons |= np.where((slope_fp >= p.slope_caution_deg) & (slope_fp < p.slope_unsafe_deg), 8, 0).astype(np.uint8)
        reasons |= np.where(nodata_fp, 64, 0).astype(np.uint8)

    classes = np.full((gh, gw), SAFE, np.uint8)
    classes[(reasons & (4 | 8 | 16 | 32 | 64)) > 0] = CAUTION
    classes[(reasons & (1 | 2)) > 0] = UNSAFE

    sites = _rank_sites(classes, slope_fp, p, f)
    share = {name: round(float(np.mean(classes == c)), 4) for name, c in (("safe", SAFE), ("caution", CAUTION),
                                                                         ("unsafe", UNSAFE))}
    return {"classes": classes, "reasons": reasons, "density_per_ha": density, "slope_fp": slope_fp,
            "cell_px": f, "share": share, "sites": sites,
            "counts": {"boulders": len(boulders), "hazard_boulders": len(sure), "low_confidence": len(weak)}}


def _rank_sites(classes: np.ndarray, slope_fp: np.ndarray | None, p: HazardParams, f: float) -> list[dict]:
    """Greedy pick of the safe cells farthest from any non-safe cell, at least site_separation_m apart."""
    safe = classes == SAFE
    if not safe.any():
        return []
    # cells on the map edge cannot be judged beyond the image: cap clearance by distance to the edge
    gh, gw = classes.shape
    yy, xx = np.mgrid[0:gh, 0:gw]
    edge = np.minimum.reduce([xx, yy, gw - 1 - xx, gh - 1 - yy]).astype(np.float32)
    clear = np.minimum(cv2.distanceTransform(safe.astype(np.uint8), cv2.DIST_L2, 5), edge) * p.grid_m
    work = clear.copy()
    sites = []
    sep = int(p.site_separation_m / p.grid_m)
    for _ in range(p.n_sites):
        i = int(np.argmax(work))
        cy, cx = divmod(i, gw)
        if work[cy, cx] <= 0:
            break
        sites.append({"rank": len(sites) + 1, "x": round((cx + 0.5) * f, 1), "y": round((cy + 0.5) * f, 1),
                      "clearance_m": round(float(clear[cy, cx]), 1),
                      "max_slope_deg": None if slope_fp is None else round(float(slope_fp[cy, cx]), 1)})
        cv2.circle(work, (cx, cy), sep, 0, -1)
    return sites


def explain(reasons_value: int) -> list[str]:
    return [text for bit, text in REASONS.items() if reasons_value & bit]
