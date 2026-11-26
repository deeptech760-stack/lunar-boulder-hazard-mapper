<div align="center">

# Lunar Boulder Hazard Mapper

### Find a safe touchdown site before you land

**A local hazard map for the Chandrayaan-3 site: detected boulders, DTM slope, safe / caution / unsafe cells and ranked landing spots.**

<img src="docs/screenshots/hero.png" alt="Lunar Boulder Hazard Mapper running in a browser, with a hazard map beside the boulder and landing-site panels" width="860" />
<br><sub><i>Live at http://127.0.0.1:8001 — the built UI and API are served by one FastAPI process.</i></sub>

</div>

---

Finds boulders in high-resolution lunar orbital images, measures each one, and turns them, together with the
terrain slope, into a safe / caution / unsafe map for a lander. Built for StarForge 2026 (BMSIT&M), software
track, problem SW-1.

The demo scene is the Chandrayaan-3 landing site as it was seen **before** the landing: LROC NAC images from
July 2023, a month before Vikram touched down. The question the tool answers is the one mission planners had:
where in this area can a lander set down without hitting a boulder or tipping on a slope?

## The viewer

All four images below are screenshots of the running app, not mockups.

<table>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/boulders.png" alt="Boulder outlines drawn over the lunar image with the hazard and site layers switched off" />
<br><sub><b>01 · Boulder outlines.</b> Hazard and site layers off, so every detection and its outline is visible. Click one for confidence, diameter and coordinates.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/upload.png" alt="Your image panel with a local file selected and the m/px scale field" />
<br><sub><b>02 · Add your own image.</b> Pick one or more PNG/JPG/TIFF files from your device, set the image scale, and detection starts automatically. Uploads have no DTM, so hazard uses boulders only.</sub>
</td>
</tr>
<tr>
<td width="50%" valign="top">
<img src="docs/screenshots/evidence.png" alt="Detector evidence tab with evaluation charts and model details" />
<br><sub><b>03 · Detector evidence.</b> The scores, charts and model details behind the boulder detector.</sub>
</td>
<td width="50%" valign="top">
<img src="docs/screenshots/flyover.png" alt="3D fly-over of the prepared Vikram terrain with the hazard layer" />
<br><sub><b>04 · 3D fly-over.</b> A camera path over the prepared Vikram terrain, with the hazard layer draped on top.</sub>
</td>
</tr>
</table>

---

## What it does, against the problem statement

| Requirement | How it is met |
|---|---|
| Detect boulders in high-resolution lunar images | A YOLO instance-segmentation model trained on 4,976 labelled boulder tiles. Large images are processed in overlapping slices so a 4,000 x 4,000 px scene works the same as a training tile. |
| Estimate position and size | Every boulder gets an outline. Position is the outline centroid in pixels and, for map-projected images, latitude/longitude. Size is the equivalent diameter in metres from the outline area and the image scale. |
| Hazard map: safe / caution / unsafe | Every 2 m cell is treated as a possible touchdown point for the lander's centre and classified from the boulders under and near the lander footprint, the steepest DTM slope under it and the local boulder density. The viewer explains which rule fired at any point. |
| Interactive viewer with per-detection confidence | Web viewer: zoom and pan the image, switch layers, click a boulder for its confidence, diameter and coordinates, change the limits and watch the map update. The five best landing spots are ranked by clear radius. |

## How the hazard rules work

The rules live in `lbhm/hazard.py`. Defaults (all adjustable in the viewer):

- **Unsafe**: a confident boulder (confidence >= 0.35, diameter >= 0.5 m) lies under the lander footprint, or
  the steepest slope under the footprint is 15 deg or more.
- **Caution**: a boulder within the 5 m safety margin around the footprint, slope of 10 deg or more, more than
  30 boulders per hectare within 50 m, a low-confidence detection (0.15 to 0.35) under the footprint, or no
  slope data.
- **Safe**: none of the above.

The 15 deg and 0.5 m limits are the Chandrayaan-2 landing-site criteria; the 10 deg caution limit and the
footprint are our choices. The lander footprint (6 m including legs) is an **assumption**: no reliable published
leg span for Vikram was found, so it is a setting rather than a claim. Safe sites are picked greedily: the safe
cell farthest from any non-safe cell, then the next one at least 150 m away, and so on.

The viewer also draws a 150 m ring around the touchdown point, the lateral divert distance reported for
Vikram's hazard avoidance during descent.

## Results

All numbers come from `reports/eval.json`, written by `scripts/evaluate.py` from the trained weights. The
headline test set is **13 whole lunar NAC frames the model never saw** in training. The dataset's published
test split shares frames with its training split, so its scores are optimistic and shown only for comparison
with the dataset paper.

| Test set | Tiles | Box mAP50 | Mask mAP50 | Precision | Recall |
|---|---|---|---|---|---|
| Held-out NAC frames (unseen) | 593 | 0.658 | 0.396 | 0.776 | 0.509 |
| Published test split (tile-level) | 280 | 0.748 | 0.558 | 0.844 | 0.542 |

Final model: `yolo11n-seg`, 98 epochs (early stop, patience 20), image size 1024 px.

Diameter error on matched boulders (held-out frames): median relative error 9.7%, from 7,537 matched boulders.

Precision and recall are at the operating confidence of 0.35: a predicted outline counts as correct when it
overlaps a labelled outline with IoU >= 0.5. mAP comes from Ultralytics validation at 1024 px.

## Limits

- **Detection floor.** At 1 m/px a boulder needs to be about 2 to 3 pixels across to be seen, so the map covers
  boulders of roughly 2.5 m and up. The Chandrayaan-2 tolerance was 0.5 m, so every detected boulder is a hazard,
  and sub-metre boulders are invisible in this data. The viewer states this next to the map.
- **Slope** comes from a 3 m/px DTM, which smooths features smaller than about 10 m.
- **Craters versus boulders.** A small fresh crater's bright far wall can look like a boulder. An early 2-epoch
  model made this mistake on the Chandrayaan-3 scene; check the outlines on that scene before trusting a count.
- **Training data** mixes Moon (most tiles), Mars and Earth images; reported scores are on lunar frames.
- **Touchdown coordinates** are the published ones; their uncertainty is tens of metres.

## Running the live demo

No dataset, training or GPU work is needed. The prepared scene, cached detections, model weights and built UI are in the repo. From the project root:

```powershell
E:/claude-lab/hackkit/.venv/Scripts/python.exe -m uvicorn lbhm.api:app --host 127.0.0.1 --port 8001
```

Open http://127.0.0.1:8001/. Port **8001** is used because 8000 is occupied on this machine. The same FastAPI process serves the API and `web/dist`. Full setup, fallbacks and troubleshooting are in [`STARTUP.md`](STARTUP.md).

## Rebuilding the model and scene from scratch

Python environment: `E:/claude-lab/hackkit/.venv/Scripts/python.exe` (PyTorch with CUDA, Ultralytics, rasterio, FastAPI). Node 20+ is only needed if you change the web app.

1. **Data.** Download the BOULDERING dataset (Zenodo 14250874) into `data/raw/`, unzip it, then build the
   frame-held-out split:
   `python scripts/make_splits.py data/raw/boulder2024`
2. **Train** (from `E:/claude-lab/hackkit/ml`):
   `python train_yolo.py --data <project>/data/boulder2024_frames.yaml --model yolo11n-seg.pt --imgsz 1024 --batch 6 --workers 6 --set max_det=1000`
   Copy the run's `yolo/weights/best.pt` to `models/boulder-seg.pt`.
3. **Evaluate:** `python scripts/evaluate.py --weights <run>/yolo/weights/best.pt --device 0`
   (writes `reports/eval.json`; add `--limit 8 --device cpu` for a quick check).
4. **Scene.** Put `NAC_DTM_VIKRAMSITE1.TIF` and `NAC_DTM_VIKRAMSITE1_M1442997156_100CM.TIF` (LROC PDS, volume
   LROLRC_2001) in `data/raw/vikram/`, then: `python -m lbhm.scene vikram --size-m 4000`
5. **Web changes only:** `cd web && npm install && npm run build`, then reload the URL above. Do not start Vite separately.

Tests: `python -m pytest -q tests`

## Layout

| Path | What |
|---|---|
| `lbhm/detect.py` | Sliced inference, outlines, diameters |
| `lbhm/hazard.py` | Hazard classes, reasons, safe-site ranking |
| `lbhm/terrain.py` | Slope from the DTM (Horn's method), resampled onto the image grid |
| `lbhm/scene.py` | Builds a scene (image crop, slope, metadata) from LROC products |
| `lbhm/service.py`, `lbhm/api.py` | Scene operations and the HTTP API |
| `scripts/make_splits.py` | Dataset statistics and the frame-held-out split |
| `scripts/evaluate.py` | Test-set scores, precision/recall at the operating confidence, diameter error |
| `web/` | React + Leaflet viewer |

Credits and licences for the data and code this builds on: see `NOTICE`.
