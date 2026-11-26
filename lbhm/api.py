"""HTTP API. Run: uvicorn lbhm.api:app --port 8000 (one worker: it holds the GPU model)."""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import service as svc
from .hazard import HazardParams

app = FastAPI(title="Lunar Boulder Hazard Mapper", version="1.0")
MAX_UPLOAD = 60 * 1024 * 1024


class HazardRequest(BaseModel):
    lander_diameter_m: float = Field(6.0, ge=1, le=30)
    margin_m: float = Field(5.0, ge=0, le=100)
    slope_caution_deg: float = Field(10.0, ge=1, le=40)
    slope_unsafe_deg: float = Field(15.0, ge=1, le=45)
    boulder_min_m: float = Field(0.5, ge=0, le=20)
    min_confidence: float = Field(0.35, ge=0.05, le=0.95)
    density_caution_per_ha: float = Field(30.0, ge=1, le=10000)


def _scene(name: str) -> dict:
    try:
        return svc.meta(name)
    except svc.SceneNotFound:
        raise HTTPException(404, f"unknown scene '{name}'")


def _params(r: HazardRequest) -> HazardParams:
    if r.slope_caution_deg > r.slope_unsafe_deg:
        raise HTTPException(422, "slope_caution_deg must not exceed slope_unsafe_deg")
    return HazardParams(**r.model_dump())


@app.get("/api/scenes")
def scenes() -> list[dict]:
    return svc.list_scenes()


@app.get("/api/model")
def model_info() -> dict:
    return svc.model_info()


@app.get("/api/scenes/{name}/image.png")
def scene_image(name: str):
    _scene(name)
    return FileResponse(svc.image_png(name), media_type="image/png", headers={"Cache-Control": "max-age=86400"})


@app.post("/api/scenes/{name}/detect")
def detect(name: str, rerun: bool = False) -> dict:
    _scene(name)
    try:
        return svc.detections(name, rerun=rerun)
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))


def _hazard(name: str, r: HazardRequest) -> dict:
    _scene(name)
    try:
        return svc.hazard(name, _params(r))
    except FileNotFoundError as e:
        raise HTTPException(503, str(e))


@app.post("/api/scenes/{name}/hazard")
def hazard(name: str, r: HazardRequest) -> dict:
    h = _hazard(name, r)
    return {"key": h["key"], "share": h["share"], "counts": h["counts"], "sites": h["sites"], "points": h["points"],
            "sfd": h["sfd"], "grid_m": HazardParams.grid_m,
            "overlay": f"/api/scenes/{name}/hazard.png?{_query(r)}"}


def _query(r: HazardRequest) -> str:
    return "&".join(f"{k}={v}" for k, v in r.model_dump().items())


@app.get("/api/scenes/{name}/hazard.png")
def hazard_png(name: str, lander_diameter_m: float = 6.0, margin_m: float = 5.0, slope_caution_deg: float = 10.0,
               slope_unsafe_deg: float = 15.0, boulder_min_m: float = 0.5, min_confidence: float = 0.35,
               density_caution_per_ha: float = 30.0):
    r = HazardRequest(**{k: v for k, v in locals().items() if k != "name"})
    return Response(svc.hazard_png(_hazard(name, r)), media_type="image/png",
                    headers={"Cache-Control": "max-age=3600"})


@app.post("/api/scenes/{name}/inspect")
def inspect(name: str, r: HazardRequest, x: float = Query(...), y: float = Query(...)) -> dict:
    h = _hazard(name, r)
    try:
        return svc.inspect_cell(h, svc.meta(name), svc.detections(name), x, y)
    except ValueError as e:
        raise HTTPException(422, str(e))


@app.post("/api/upload")
async def upload(file: UploadFile = File(...), pixel_m: float = Form(..., gt=0.05, le=10), title: str = Form("")):
    data = await file.read(MAX_UPLOAD + 1)
    if len(data) > MAX_UPLOAD:
        raise HTTPException(413, "file larger than 60 MB")
    try:
        return svc.add_upload(title, data, pixel_m)
    except ValueError as e:
        raise HTTPException(422, str(e))


WEB = Path(__file__).resolve().parent.parent / "web" / "dist"
if WEB.exists():
    app.mount("/", StaticFiles(directory=WEB, html=True), name="web")
