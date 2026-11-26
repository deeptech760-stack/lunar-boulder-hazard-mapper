"""Scene operations behind the API: list/load scenes, run and cache detection, compute and render hazard maps."""
from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
import rasterio
from rasterio.transform import Affine

from . import hazard as hz
from .scene import SCENES, xy_to_lonlat

ROOT = Path(__file__).resolve().parent.parent
MODEL_PATH = Path(os.environ.get("LBHM_MODEL", ROOT / "models" / "boulder-seg.pt"))
DEVICE = os.environ.get("LBHM_DEVICE") or None  # e.g. "cpu" while the GPU is training
EVAL_PATH = ROOT / "reports" / "eval.json"
# overlay colours (RGBA) = the project theme's --good / --http / --bad (web/design-kit/ink-peach-hud/theme.json),
# picked for CVD separation; keep both in sync
PALETTE = {hz.SAFE: (0, 0, 0, 0), hz.CAUTION: (237, 207, 110, 120), hz.UNSAFE: (229, 103, 127, 160)}

_model_lock = threading.Lock()
_hazard_cache: dict[tuple[str, str], dict] = {}


class SceneNotFound(KeyError):
    pass


def list_scenes() -> list[dict]:
    return [json.loads(p.read_text()) for p in sorted(SCENES.glob("*/scene.json"))]


def scene_dir(name: str) -> Path:
    d = SCENES / name
    if not name.replace("-", "").replace("_", "").isalnum() or not (d / "scene.json").exists():
        raise SceneNotFound(name)
    return d


def meta(name: str) -> dict:
    return json.loads((scene_dir(name) / "scene.json").read_text())


@lru_cache(maxsize=4)
def image(name: str) -> np.ndarray:
    d = scene_dir(name)
    with rasterio.open(d / "image.tif") as ds:
        return ds.read(1)


@lru_cache(maxsize=4)
def slope(name: str) -> np.ndarray | None:
    p = scene_dir(name) / "slope.tif"
    if not p.exists():
        return None
    with rasterio.open(p) as ds:
        return ds.read(1)


def image_png(name: str) -> Path:
    """Display copy of the scene image (PNG, written once)."""
    out = scene_dir(name) / "image.png"
    if not out.exists():
        cv2.imwrite(str(out), image(name))
    return out


def lonlat(m: dict, xs, ys) -> tuple[list, list]:
    if not m.get("crs"):
        return [None] * len(xs), [None] * len(ys)
    t = Affine(*m["transform"])
    pts = [t * (x, y) for x, y in zip(xs, ys)]
    if not pts:
        return [], []
    return xy_to_lonlat(m["crs"], [p[0] for p in pts], [p[1] for p in pts])


@lru_cache(maxsize=1)
def model():
    from ultralytics import YOLO
    if not MODEL_PATH.exists():
        raise FileNotFoundError(f"model weights not found at {MODEL_PATH}")
    return YOLO(str(MODEL_PATH))


def model_info() -> dict:
    info = {"weights": MODEL_PATH.name, "available": MODEL_PATH.exists()}
    if EVAL_PATH.exists():
        info["evaluation"] = json.loads(EVAL_PATH.read_text())
    return info


def detections(name: str, rerun: bool = False, progress=None) -> dict:
    """Run sliced detection once per scene and cache it as boulders.json next to the scene."""
    from .detect import detect

    d = scene_dir(name)
    cache = d / "boulders.json"
    if cache.exists() and not rerun:
        return json.loads(cache.read_text())
    m = meta(name)
    t0 = time.time()
    with _model_lock:
        found = detect(image(name), model(), m["pixel_m"], conf=0.10, device=DEVICE, progress=progress)
    rows = [b.to_dict() for b in found]
    lons, lats = lonlat(m, [b["x"] for b in rows], [b["y"] for b in rows])
    for b, lo, la in zip(rows, lons, lats):
        b["lon"], b["lat"] = (round(lo, 6), round(la, 6)) if lo is not None else (None, None)
    out = {"scene": name, "model": MODEL_PATH.name, "runtime_s": round(time.time() - t0, 1),
           "conf_floor": 0.10, "boulders": rows}
    cache.write_text(json.dumps(out))
    _hazard_cache.clear()
    return out


def params_key(p: hz.HazardParams) -> str:
    return hashlib.sha1(json.dumps(p.to_dict(), sort_keys=True).encode()).hexdigest()[:12]


def hazard(name: str, p: hz.HazardParams) -> dict:
    key = (name, params_key(p))
    if key in _hazard_cache:
        return _hazard_cache[key]
    m = meta(name)
    det = detections(name)
    h = hz.compute(det["boulders"], (m["height"], m["width"]), m["pixel_m"], slope(name), p)
    lons, lats = lonlat(m, [s["x"] for s in h["sites"]], [s["y"] for s in h["sites"]])
    for s, lo, la in zip(h["sites"], lons, lats):
        s["lon"], s["lat"] = lo, la
    h["key"] = key[1]
    h["min_conf"] = p.min_confidence
    h["points"] = [{**pt, **inspect_cell(h, m, det, pt["x"], pt["y"])} for pt in m.get("points", [])]
    h["sfd"] = size_frequency(det["boulders"], m, p.min_confidence)
    if len(_hazard_cache) > 16:
        _hazard_cache.clear()
    _hazard_cache[key] = h
    return h


def inspect_cell(h: dict, m: dict, det: dict, x: float, y: float) -> dict:
    f = h["cell_px"]
    gy, gx = int(y / f), int(x / f)
    gh, gw = h["classes"].shape
    if not (0 <= gy < gh and 0 <= gx < gw):
        raise ValueError("point outside the scene")
    nearest = None
    hz_boulders = [b for b in det["boulders"] if b["confidence"] >= h["min_conf"]]
    if hz_boulders:
        xy = np.array([[b["x"], b["y"]] for b in hz_boulders])
        dist = np.hypot(xy[:, 0] - x, xy[:, 1] - y) * m["pixel_m"]
        i = int(np.argmin(dist))
        nearest = {"id": hz_boulders[i]["id"], "distance_m": round(float(dist[i]), 1),
                   "diameter_m": hz_boulders[i]["diameter_m"], "confidence": hz_boulders[i]["confidence"]}
    slope_value = None
    s = h.get("slope_fp")
    if s is not None:
        slope_value = round(float(s[gy, gx]), 1)
    lo, la = lonlat(m, [x], [y])
    cls = int(h["classes"][gy, gx])
    return {"class": ["safe", "caution", "unsafe"][cls], "reasons": hz.explain(int(h["reasons"][gy, gx])),
            "max_slope_deg": slope_value, "nearest_boulder": nearest,
            "density_per_ha": round(float(h["density_per_ha"][gy, gx]), 1), "lon": lo[0], "lat": la[0]}


def size_frequency(boulders: list[dict], m: dict, min_conf: float) -> dict:
    """Cumulative boulder count per km^2 at or above each diameter, plus a power-law fit N(>=D) = k * D^-r."""
    d = np.array(sorted(b["diameter_m"] for b in boulders if b["confidence"] >= min_conf))
    area_km2 = m["width"] * m["height"] * m["pixel_m"] ** 2 / 1e6
    if len(d) == 0:
        return {"area_km2": area_km2, "bins": [], "fit": None}
    edges = np.unique(np.round(np.geomspace(max(d.min(), 0.5), d.max(), 14), 2))
    bins = [{"d_m": float(e), "n_per_km2": round(float((d >= e).sum()) / area_km2, 3)} for e in edges]
    fit = None
    pts = [(b["d_m"], b["n_per_km2"]) for b in bins if b["n_per_km2"] > 0]
    if len(pts) >= 4:
        x, y = np.log10([p[0] for p in pts]), np.log10([p[1] for p in pts])
        slope_, icpt = np.polyfit(x, y, 1)
        fit = {"k": round(float(10 ** icpt), 2), "exponent": round(float(-slope_), 2)}
    return {"area_km2": round(area_km2, 3), "bins": bins, "fit": fit}


def hazard_png(h: dict) -> bytes:
    c = h["classes"]
    rgba = np.zeros((*c.shape, 4), np.uint8)
    for cls, col in PALETTE.items():
        rgba[c == cls] = col
    ok, buf = cv2.imencode(".png", cv2.cvtColor(rgba, cv2.COLOR_RGBA2BGRA))
    return buf.tobytes()


def add_upload(title: str, data: bytes, pixel_m: float) -> dict:
    arr = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_UNCHANGED)
    if arr is None:
        raise ValueError("not a readable image")
    if arr.dtype == np.uint16:
        arr = cv2.normalize(arr, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    if arr.ndim == 3:
        arr = cv2.cvtColor(arr, cv2.COLOR_BGRA2GRAY if arr.shape[2] == 4 else cv2.COLOR_BGR2GRAY)
    h, w = arr.shape
    if max(h, w) > 12000 or min(h, w) < 64:
        raise ValueError("image sides must be between 64 and 12000 px")
    name = "upload-" + hashlib.sha1(data).hexdigest()[:10]
    d = SCENES / name
    d.mkdir(parents=True, exist_ok=True)
    profile = {"driver": "GTiff", "dtype": "uint8", "count": 1, "width": w, "height": h, "compress": "deflate"}
    with rasterio.open(d / "image.tif", "w", **profile) as dst:
        dst.write(arr, 1)
    m = {"name": name, "title": title[:80] or "Uploaded image", "pixel_m": pixel_m, "width": w, "height": h,
         "crs": None, "transform": None, "has_slope": False, "source": "User upload", "credit": "", "points": []}
    (d / "scene.json").write_text(json.dumps(m, indent=2))
    return m
