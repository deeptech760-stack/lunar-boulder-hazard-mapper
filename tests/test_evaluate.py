import importlib.util
from pathlib import Path

import numpy as np
import pytest

_spec = importlib.util.spec_from_file_location("evaluate", Path(__file__).resolve().parent.parent / "scripts" / "evaluate.py")
ev = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(ev)


def square(x, y, s, shape=(100, 100)):
    m = np.zeros(shape, bool)
    m[y:y + s, x:x + s] = True
    return m


def test_equivalent_diameter_of_a_disk():
    assert ev.equivalent_diameter(np.pi * 5 ** 2) == pytest.approx(10.0)


def test_frame_id_strips_tile_suffix():
    assert ev.frame_id("M139694087LE_00592_image.png") == "M139694087LE"


def test_polygon_labels_parse_and_rasterise(tmp_path):
    lab = tmp_path / "t.txt"
    lab.write_text("0 0.1 0.1 0.3 0.1 0.3 0.3 0.1 0.3\n0 0.5 0.5\n")  # second line is too short and is skipped
    polys = ev.read_polygons(lab, 100)
    assert len(polys) == 1 and polys[0][1].tolist() == [30.0, 10.0]
    (m,) = ev.rasterise(polys, (100, 100))
    assert m.sum() == 21 * 21  # fillPoly includes the boundary pixels
    assert ev.read_polygons(tmp_path / "missing.txt", 100) == []


def test_iou_of_offset_squares_and_disjoint_pairs():
    iou = ev.iou_matrix([square(0, 0, 10), square(50, 50, 10)], [square(5, 0, 10)])
    assert iou[0, 0] == pytest.approx(50 / 150)
    assert iou[1, 0] == 0


def test_greedy_match_is_one_to_one_and_respects_threshold():
    iou = np.array([[0.9, 0.6], [0.8, 0.0], [0.4, 0.3]])
    assert ev.greedy_match(iou, 0.5) == [(0, 0, pytest.approx(0.9))]  # gt 0 taken by the best pair; pred 1 has nothing left
    assert ev.greedy_match(np.array([[0.9, 0.6], [0.0, 0.7]]), 0.5) == [(0, 0, pytest.approx(0.9)), (1, 1, pytest.approx(0.7))]


def test_tile_stats_counts_and_diameters():
    gt = [square(10, 10, 10), square(60, 60, 10)]
    pred = [square(10, 10, 12), square(30, 80, 5)]  # first overlaps gt 0 with IoU 100/144; second is a false positive
    s = ev.tile_stats(pred, gt)
    assert (s["tp"], s["fp"], s["fn"]) == (1, 1, 1)
    (dp, dg), = s["diam"]
    assert dp == pytest.approx(ev.equivalent_diameter(144)) and dg == pytest.approx(ev.equivalent_diameter(100))
    assert ev.tile_stats([], gt) == {"tp": 0, "fp": 0, "fn": 2, "diam": []}


def test_summarise_diameters():
    out = ev.summarise_diameters([(11.0, 10.0), (9.0, 10.0), (20.0, 10.0)])
    assert out == {"matched": 3, "median_rel_err": 0.1, "median_abs_err_px": 1.0}
    assert ev.summarise_diameters([]) is None
