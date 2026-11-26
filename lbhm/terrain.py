"""Terrain layers from a DTM: slope in degrees, resampled onto the image grid."""
from __future__ import annotations

import numpy as np
import rasterio
from rasterio.warp import Resampling, reproject


def slope_deg(dem: np.ndarray, pixel_m: float, nodata_mask: np.ndarray | None = None) -> np.ndarray:
    """Slope with Horn's 3x3 finite differences (the method GDAL's gdaldem uses).

    Edge cells and cells next to nodata get NaN rather than a made-up value.
    """
    z = dem.astype(np.float64)
    if nodata_mask is not None:
        z = np.where(nodata_mask, np.nan, z)
    p = np.pad(z, 1, mode="constant", constant_values=np.nan)
    a, b, c = p[:-2, :-2], p[:-2, 1:-1], p[:-2, 2:]
    d, f = p[1:-1, :-2], p[1:-1, 2:]
    g, h, i = p[2:, :-2], p[2:, 1:-1], p[2:, 2:]
    dzdx = ((c + 2 * f + i) - (a + 2 * d + g)) / (8 * pixel_m)
    dzdy = ((g + 2 * h + i) - (a + 2 * b + c)) / (8 * pixel_m)
    s = np.degrees(np.arctan(np.hypot(dzdx, dzdy)))
    s[np.isnan(z)] = np.nan  # Horn's kernel skips the centre cell, so nodata there must be set explicitly
    return s.astype(np.float32)


def to_grid(src: np.ndarray, src_transform, dst_shape: tuple[int, int], dst_transform, crs) -> np.ndarray:
    """Bilinear resample of a float raster onto another grid in the same CRS (NaN stays NaN)."""
    dst = np.full(dst_shape, np.nan, dtype=np.float32)
    reproject(src.astype(np.float32), dst, src_transform=src_transform, src_crs=crs, src_nodata=np.nan,
              dst_transform=dst_transform, dst_crs=crs, dst_nodata=np.nan, resampling=Resampling.bilinear)
    return dst


def read_slope_on_grid(dtm_path: str, dst_shape, dst_transform, crs) -> np.ndarray:
    """Slope from the DTM window covering the destination grid, returned on that grid."""
    with rasterio.open(dtm_path) as ds:
        left, top = dst_transform * (0, 0)
        right, bottom = dst_transform * (dst_shape[1], dst_shape[0])
        pad = 3 * ds.res[0]  # one DTM cell beyond the edge so Horn's kernel is complete
        win = ds.window(left - pad, bottom - pad, right + pad, top + pad).round_offsets().round_lengths()
        dem = ds.read(1, window=win, boundless=True, fill_value=ds.nodata)
        nodata = ~np.isfinite(dem) | (dem == ds.nodata) | (dem < -1e30)
        s = slope_deg(dem, ds.res[0], nodata)
        return to_grid(s, ds.window_transform(win), dst_shape, dst_transform, crs)
