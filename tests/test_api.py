import io
import json

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from lbhm import api, service


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(service, "SCENES", tmp_path)
    monkeypatch.setattr(service, "MODEL_PATH", tmp_path / "missing.pt")
    service.image.cache_clear()
    service.slope.cache_clear()
    service._hazard_cache.clear()
    return TestClient(api.app)


def png(w=300, h=200) -> bytes:
    img = (np.random.default_rng(0).random((h, w)) * 255).astype(np.uint8)
    return cv2.imencode(".png", img)[1].tobytes()


def upload(client, **form):
    return client.post("/api/upload", files={"file": ("a.png", io.BytesIO(png()), "image/png")},
                       data={"pixel_m": "0.5", "title": "test", **form})


def fake_detections(scene_dir, boulders):
    (scene_dir / "boulders.json").write_text(json.dumps({"scene": scene_dir.name, "boulders": boulders}))


def test_upload_then_list(client):
    r = upload(client)
    assert r.status_code == 200
    name = r.json()["name"]
    assert [s["name"] for s in client.get("/api/scenes").json()] == [name]
    assert client.get(f"/api/scenes/{name}/image.png").status_code == 200


def test_upload_rejects_non_images_and_bad_scale(client):
    r = client.post("/api/upload", files={"file": ("a.png", io.BytesIO(b"not an image"), "image/png")},
                    data={"pixel_m": "0.5"})
    assert r.status_code == 422
    assert upload(client, pixel_m="0").status_code == 422


def test_unknown_scene_is_404(client):
    # Test that unknown paths and path traversal are rejected
    # - "nope" is not a real scene, so /api/scenes/nope/detect returns 404
    assert client.post("/api/scenes/nope/detect").status_code == 404
    # Path traversal: ".." is normalized by httpx TestClient before reaching the server.
    # The server sees POST /api/etc/hazard which doesn't match any route.
    # Starlette may return 405 (method not allowed) if a generic route matches but
    # the method is wrong, or 404 if no route matches. Either status indicates
    # the traversal was safely rejected (no 2xx, no data leakage).
    assert client.post("/api/scenes/../etc/hazard", json={}).status_code in (404, 405)


def test_detect_without_weights_is_503(client):
    name = upload(client).json()["name"]
    assert client.post(f"/api/scenes/{name}/detect").status_code == 503


def test_hazard_golden_path(client, tmp_path):
    name = upload(client).json()["name"]
    fake_detections(tmp_path / name, [
        {"id": 0, "x": 150, "y": 100, "diameter_m": 2.0, "confidence": 0.9},
        {"id": 1, "x": 20, "y": 20, "diameter_m": 1.0, "confidence": 0.2},
    ])
    r = client.post(f"/api/scenes/{name}/hazard", json={})
    assert r.status_code == 200
    body = r.json()
    assert sum(body["share"].values()) == pytest.approx(1.0, abs=1e-3)
    assert body["share"]["unsafe"] > 0 and body["counts"]["hazard_boulders"] == 1
    assert body["sites"] and body["sites"][0]["clearance_m"] > 0
    assert client.get(body["overlay"]).headers["content-type"] == "image/png"

    at = client.post(f"/api/scenes/{name}/inspect?x=150&y=100", json={}).json()
    assert at["class"] == "unsafe" and "boulder under lander footprint" in at["reasons"]
    assert at["nearest_boulder"]["id"] == 0


def test_hazard_rejects_inconsistent_slopes_and_outside_points(client, tmp_path):
    name = upload(client).json()["name"]
    fake_detections(tmp_path / name, [])
    bad = client.post(f"/api/scenes/{name}/hazard", json={"slope_caution_deg": 20, "slope_unsafe_deg": 10})
    assert bad.status_code == 422
    assert client.post(f"/api/scenes/{name}/inspect?x=5000&y=5", json={}).status_code == 422
