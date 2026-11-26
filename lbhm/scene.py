"""A scene is a folder holding one image crop and the layers derived from it:

    image.tif   8-bit orthoimage (GeoTIFF; or a plain PNG/JPG for uploads with a user-given m/px)
    slope.tif   slope in degrees on the image grid (only when a DTM exists)
    scene.json  name, pixel size, CRS, source and credit, optional reference points (e.g. a landing site)

Build the Chandrayaan-3 site scene:
    python -m lbhm.scene vikram --size-m 4000
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import transform as warp_transform
from rasterio.windows import Window

from .terrain import read_slope_on_grid

ROOT = Path(__file__).resolve().parent.parent
SCENES = ROOT / "data" / "scenes"
MOON_LONLAT = "+proj=longlat +R=1737400 +no_defs"

PRESETS = {
    "vikram": {
        "title": "Chandrayaan-3 landing site (pre-landing)",
        "image": "data/raw/vikram/NAC_DTM_VIKRAMSITE1_M1442997156_100CM.TIF",
        "dtm": "data/raw/vikram/NAC_DTM_VIKRAMSITE1.TIF",
        "center": (-(69 + 22 / 60 + 23 / 3600), 32 + 19 / 60 + 8 / 3600),
        "source": "LROC NAC DTM product NAC_DTM_VIKRAMSITE1 (orthophoto M1442997156, 1 m/px; DTM 3 m/px), "
                  "images acquired 2023-07-03, before the 2023-08-23 landing.",
        "credit": "NASA/GSFC/Arizona State University",
        "points": [{"name": "Vikram touchdown (Statio Shiv Shakti)", "lat": -(69 + 22 / 60 + 23 / 3600),
                    "lon": 32 + 19 / 60 + 8 / 3600,
                    "note": "Published coordinates; position uncertainty is tens of metres."}],
    },
}


def lonlat_to_xy(crs, lon: float, lat: float) -> tuple[float, float]:
    x, y = warp_transform(MOON_LONLAT, crs, [lon], [lat])
    return x[0], y[0]


def xy_to_lonlat(crs, xs, ys) -> tuple[list[float], list[float]]:
    return warp_transform(crs, MOON_LONLAT, list(xs), list(ys))


def build(name: str, size_m: float) -> Path:
    p = PRESETS[name]
    out = SCENES / name
    out.mkdir(parents=True, exist_ok=True)
    with rasterio.open(ROOT / p["image"]) as src:
        lat, lon = p["center"]
        x, y = lonlat_to_xy(src.crs, lon, lat)
        r, c = src.index(x, y)
        half = int(size_m / src.res[0] / 2)
        win = Window(c - half, r - half, 2 * half, 2 * half)
        img = src.read(1, window=win)
        tr = src.window_transform(win)
        profile = {"driver": "GTiff", "dtype": "uint8", "count": 1, "width": img.shape[1], "height": img.shape[0],
                   "crs": src.crs, "transform": tr, "nodata": 0, "compress": "deflate", "tiled": True}
        with rasterio.open(out / "image.tif", "w", **profile) as dst:
            dst.write(img, 1)
        slope = read_slope_on_grid(str(ROOT / p["dtm"]), img.shape, tr, src.crs)
        with rasterio.open(out / "slope.tif", "w", **{**profile, "dtype": "float32", "nodata": np.nan}) as dst:
            dst.write(slope, 1)
        meta = {"name": name, "title": p["title"], "pixel_m": float(src.res[0]), "width": img.shape[1],
                "height": img.shape[0], "crs": src.crs.to_proj4(), "transform": list(tr)[:6], "has_slope": True,
                "source": p["source"], "credit": p["credit"], "points": []}
        for pt in p["points"]:
            px, py = lonlat_to_xy(src.crs, pt["lon"], pt["lat"])
            col, row = ~tr * (px, py)
            meta["points"].append({**pt, "x": round(col, 1), "y": round(row, 1)})
    (out / "scene.json").write_text(json.dumps(meta, indent=2))
    valid = slope[np.isfinite(slope)]
    print(f"{name}: {img.shape[1]}x{img.shape[0]} px at {meta['pixel_m']} m/px; slope median {np.median(valid):.1f} deg, "
          f"p95 {np.percentile(valid, 95):.1f} deg, share < 4 deg {np.mean(valid < 4):.0%}")
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("name", choices=sorted(PRESETS))
    ap.add_argument("--size-m", type=float, default=4000)
    a = ap.parse_args()
    build(a.name, a.size_m)
