import numpy as np
import pytest

from lbhm.detect import slice_starts
from lbhm.hazard import CAUTION, SAFE, UNSAFE, HazardParams, compute, explain
from lbhm.terrain import slope_deg


def test_slope_of_a_tilted_plane():
    yy, xx = np.mgrid[0:50, 0:50].astype(float)
    dem = np.tan(np.radians(12)) * xx * 3.0  # 12 deg plane, 3 m posts
    s = slope_deg(dem, 3.0)
    assert np.isnan(s[0, 0])  # edges have no complete kernel
    assert s[1:-1, 1:-1] == pytest.approx(12.0, abs=1e-3)


def test_slope_nodata_spreads_to_neighbours_only():
    dem = np.zeros((10, 10))
    nod = np.zeros_like(dem, bool)
    nod[5, 5] = True
    s = slope_deg(dem, 1.0, nod)
    assert np.isnan(s[4:7, 4:7]).all() and s[2, 2] == 0


@pytest.mark.parametrize("length,size", [(500, 500), (1200, 500), (4000, 500), (300, 500)])
def test_slices_cover_the_whole_axis(length, size):
    starts = slice_starts(length, size, 0.2)
    assert starts[0] == 0
    assert min(length, starts[-1] + size) == length
    assert all(b - a <= size for a, b in zip(starts, starts[1:]))


def boulder(x, y, d=3.0, conf=0.9):
    return {"x": x, "y": y, "diameter_m": d, "confidence": conf}


def test_single_boulder_rings():
    p = HazardParams(grid_m=1.0, lander_diameter_m=6.0, margin_m=5.0, density_caution_per_ha=1e9)
    h = compute([boulder(100, 100)], (200, 200), 1.0, None, p)
    c = h["classes"]
    assert c[100, 100] == UNSAFE
    assert c[100, 100 + 3] == UNSAFE  # within the boulder radius (1.5) + lander radius (3)
    assert c[100, 100 + 7] == CAUTION  # inside the 5 m margin
    assert c[100, 100 + 12] == SAFE
    assert explain(int(h["reasons"][100, 100])) == ["boulder under lander footprint"]


def test_small_and_low_confidence_boulders():
    p = HazardParams(grid_m=1.0, density_caution_per_ha=1e9)
    h = compute([boulder(50, 50, d=0.3), boulder(150, 150, conf=0.2)], (200, 200), 1.0, None, p)
    assert h["classes"][50, 50] == SAFE  # below the 0.5 m tolerance
    assert h["classes"][150, 150] == CAUTION  # weak detection raises caution, not unsafe
    assert h["counts"] == {"boulders": 2, "hazard_boulders": 0, "low_confidence": 1}


def test_slope_ramp_classes_and_sites():
    slope = np.tile(np.linspace(0, 20, 400, dtype=np.float32), (400, 1))  # 0 deg left -> 20 deg right
    p = HazardParams(grid_m=2.0, lander_diameter_m=6.0)
    h = compute([], (400, 400), 1.0, slope, p)
    row = h["classes"][100]
    assert row[0] == SAFE and row[-1] == UNSAFE and CAUTION in row
    assert all(s["x"] < 200 for s in h["sites"])  # best sites are on the flat side
    assert h["sites"][0]["clearance_m"] > 0
