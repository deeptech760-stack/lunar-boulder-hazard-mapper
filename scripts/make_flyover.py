"""Bake the 3D fly-over assets from the Vikram scene and its DTM (real data only).

Outputs into web/public/flyover/:
  height.bin  float32 little-endian heights in metres, grid x grid, row 0 = top of the scene image
  ortho.jpg   orthophoto downsampled to --ortho-size px per side (texture budget: <= 2048)
  meta.json   grid, world size, height range, vertical scale, source and credit

The hazard overlay and the boulders are NOT baked here: the viewer fetches them from the same
API endpoints the 2D map uses, so both views always show the same state.

    python scripts/make_flyover.py [--grid 512] [--ortho-size 2048]
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import cv2
import numpy as np
import rasterio

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from lbhm.terrain import to_grid  # noqa: E402  (path set up above)

SCENE_DIR = ROOT / "data" / "scenes" / "vikram"
DTM = ROOT / "data" / "raw" / "vikram" / "NAC_DTM_VIKRAMSITE1.TIF"
OUT_DIR = ROOT / "web" / "public" / "flyover"


def bake_heights(grid: int) -> tuple[np.ndarray, dict]:
    """Resample the DTM window under the scene onto a grid x grid float32 grid (metres)."""
    scene = json.loads((SCENE_DIR / "scene.json").read_text())
    a, b, c, d, e, f = scene["transform"]
    world = scene["width"] * a  # scene is square, pixel_m ~ 1
    px = world / grid
    dst_tr = rasterio.Affine(px, 0.0, c, 0.0, -px, f)

    with rasterio.open(DTM) as ds:
        left, top = dst_tr * (0, 0)
        right, bottom = dst_tr * (grid, grid)
        pad = 3 * ds.res[0]  # one DTM cell beyond the edge, same as terrain.read_slope_on_grid
        win = ds.window(left - pad, bottom - pad, right + pad, top + pad).round_offsets().round_lengths()
        dem = ds.read(1, window=win, boundless=True, fill_value=ds.nodata)
        nodata = ~np.isfinite(dem) | (dem == ds.nodata) | (dem < -1e30)
        dem = np.where(nodata, np.nan, dem.astype(np.float64))
        h = to_grid(dem, ds.window_transform(win), (grid, grid), dst_tr, ds.crs)

    n_nan = int(np.isnan(h).sum())
    if n_nan:
        # DTM nodata inside the scene (unilluminated slopes): fill with the scene median, warn loudly
        fill = float(np.nanmedian(h))
        h = np.where(np.isnan(h), fill, h)
        print(f"WARNING: {n_nan} nodata cells filled with scene median {fill:.1f} m")
    return h.astype(np.float32), {
        "grid": grid,
        "world_m": float(world),
        "pixel_m": float(px),
        "h_min": float(h.min()),
        "h_max": float(h.max()),
    }


def bake_ortho(size: int) -> None:
    img = cv2.imread(str(SCENE_DIR / "image.png"), cv2.IMREAD_COLOR)
    if img is None:
        raise SystemExit(f"cannot read {SCENE_DIR / 'image.png'}")
    small = cv2.resize(img, (size, size), interpolation=cv2.INTER_AREA)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(OUT_DIR / "ortho.jpg"), small, [cv2.IMWRITE_JPEG_QUALITY, 88]):
        raise SystemExit("cannot write ortho.jpg")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--grid", type=int, default=512, help="height grid resolution (vertices per side)")
    ap.add_argument("--ortho-size", type=int, default=2048, help="ortho texture px per side")
    a = ap.parse_args()

    scene = json.loads((SCENE_DIR / "scene.json").read_text())
    h, meta = bake_heights(a.grid)
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / "height.bin").write_bytes(h.tobytes())
    bake_ortho(a.ortho_size)
    meta.update({
        "scene": scene["name"],
        "source": scene["source"],
        "credit": scene["credit"],
        "z_scale": 1.0,
        "ortho_size": a.ortho_size,
        "points": scene["points"],
    })
    (OUT_DIR / "meta.json").write_text(json.dumps(meta, indent=2))
    relief = meta["h_max"] - meta["h_min"]
    print(f"height {a.grid}x{a.grid}  relief {relief:.1f} m ({meta['h_min']:.1f} .. {meta['h_max']:.1f})")
    print(f"ortho {a.ortho_size} px   wrote {OUT_DIR}")


if __name__ == "__main__":
    main()
