# Lunar Boulder Hazard Mapper: build plan

StarForge 2026 (BMSIT&M), Software track, SW-1. Judged on Creativity · Technical excellence · Feasibility.

## Problem statement (as summarised in the analysis doc; replace with the official text when available)

> Detect boulders in high-res lunar images, estimate position/size, produce a hazard map
> (safe/caution/unsafe). Interactive viewer with per-detection confidence scores.

| Req | What the PS asks | How we meet it (and prove it) |
|---|---|---|
| R1 | Detect boulders in high-res lunar images | YOLO instance-segmentation trained on 4,976 labelled NAC/HiRISE tiles; sliced inference over full-size images. Proof: mAP, precision, recall on the held-out test split |
| R2 | Estimate position and size | Position: pixel centroid + lat/lon from the GeoTIFF transform. Size: equivalent diameter in metres from the mask area x m/px. Proof: diameter error vs labelled outlines on the test split |
| R3 | Hazard map: safe / caution / unsafe | Per-cell classes from boulder presence/density + DTM slope + lander-footprint clearance, thresholds from published landing-site criteria. Proof: the map on the real Chandrayaan-3 site |
| R4 | Interactive viewer with per-detection confidence | Web viewer: zoom/pan the orthophoto, toggle layers, click a boulder for confidence/diameter/lat-lon, sliders for thresholds |

Tuning to the PS, kept deliberately: exactly three hazard classes; sizes in metres, not pixels; confidence on every
detection; everything runs on real lunar data. Cut (not asked for): crater detection model, rover path planning,
Mars/Earth demos.

## Demo scene
Chandrayaan-3 landing site, **pre-landing** LROC NAC DTM product `NAC_DTM_VIKRAMSITE1` (orthophoto 1 m/px +
DTM 3 m/px, July 2023). Golden path: open site -> run detection -> hazard map appears -> click boulders ->
safe-site candidates ranked -> compare with where Vikram actually landed (69.373 S, 32.319 E).

## Steps, in order (skill that owns each step in brackets)

| # | Phase (hackkit) | Step | Skill / source | Gate (done when) |
|---|---|---|---|---|
| 1 | Scope | requirements.md: the user, the 3 demo actions, cuts | `hackkit`, `webapp-pipeline` step 1 | File written, PS mapping table above |
| 2 | Research | Candidate repos + data scored; pick + runner-up | `research-pipeline` | RESEARCH.md in its output shape |
| 3 | Model | GPU check, `inspect_data.py` on the dataset | `ml-pipeline` steps 1-2 | Warnings read and acted on |
| 4 | Model | Smoke run `train_yolo.py` (seg, 2 epochs) | `ml-pipeline` step 4 | report.json written |
| 5 | Model | Baseline run with the dataset author's recipe | `ml-pipeline` step 5 | Gates: beats baseline, test split named, GPU >= 80 %, no overfit |
| 6 | Model | Failure review, then one change per run | `ml-pipeline` steps 6-7 | Before/after table in RESULTS.md |
| 7 | Geo core (CPU, while 5-6 train) | Fetch Vikram ortho + DTM windows; slope map | rasterio, LROC PDS | Slope stats sane vs published (<4 deg over most of site) |
| 8 | Geo core | Sliced inference (port of YOLOv8-BeyondEarth logic, MIT) -> boulder table (id, lat, lon, diameter_m, confidence) | `research-pipeline` step 5 | Unit tests pass; NOTICE credits source |
| 9 | Geo core | Hazard grid + lander-footprint clearance + safe-site ranking | own code; thresholds cited | Unit tests on synthetic boulders/slopes |
| 10 | Product | API contract (OpenAPI) then FastAPI backend + tests | `webapp-pipeline` steps 2-3 | Golden-path + one-failure test per endpoint |
| 11 | Product | UI: design-kit `plan_ui` -> `export_kit` -> React (Vite) viewer | `design-kit`, `dataviz` for charts | All states; 375 px + 1440 px |
| 12 | Product | Drive golden path in a real browser; `check_design` | `webapp-pipeline` step 5 | Screenshots, zero console errors |
| 13 | Product | Polish + security (file upload) | `impeccable`, `security-review` | Findings fixed |
| 14 | Proof | Evaluation report (numbers only from report.json / eval script), backup demo video | `ml-pipeline` step 8, `motion-video-pipeline` | RESULTS.md + MP4 |
| 15 | Story | Pitch deck with real screenshots and measured numbers | `deck-pipeline` | Deck reviewed |
| 16 | Stretch | 3D fly-over of the DTM with hazard overlay draped | `sim-pipeline` (three.js) | Only if 1-15 are done |

### Step 16 design (fly-over, built 2026-11-13)

- **Proves:** judges can fly over the real 4 km Vikram DTM and see the hazard map follow the terrain —
  boulder fields and steep ground read unsafe, the touchdown point sits in safe terrain.
- **State variables:** camera pose from a path parameter `t` (fixed `dt = 1/60`), play/pause, speed (0.25-2x),
  layer toggles (hazard overlay, boulders, ortho). Pure path math in `web/src/flyover-path.js` (unit-testable,
  `node --test web/src/flyover-path.test.mjs`: 1000 steps, progress monotonic and clamped, pose stays in bounds).
- **Real data only:** terrain from `data/raw/vikram/NAC_DTM_VIKRAMSITE1.TIF` resampled to a 512² float32 height
  grid (`scripts/make_flyover.py` → `web/public/flyover/height.bin` + `meta.json`), ortho texture downsampled to
  2048 px JPEG, hazard overlay and boulders come live from the same API the 2D map uses (`hazard.overlay`,
  `det.boulders`), so both views always agree.
- **View:** React Three Fiber (`three`, `@react-three/fiber`, `@react-three/drei`), new tab "03 Fly-over",
  design system ink-peach-hud (same as the other tabs). Vertex-displaced 512² mesh with geometry normals,
  15 k boulders as one InstancedMesh, touchdown ring at the published coordinates, ACES tone mapping,
  low lunar key light with shadows, OrbitControls for free look when paused.
- **Readouts (live numbers only):** altitude above the terrain minimum, path progress, speed, safe-area %,
  boulder count — all from scene/hazard state, nothing staged.
- **Gate:** `node --test` green, `pytest` green, `npm run build` clean, Playwright: tab renders the terrain,
  fly-over advances, zero console errors, screenshots captured; short MP4 of one pass with ffmpeg.

## Rules for this project
- Real data only; every number in README/deck traceable to a file in `runs/` or `reports/`.
- Licences: dataset CC-BY-4.0 (Prieur et al.), YOLOv8-BeyondEarth MIT, LROC products NASA/GSFC/ASU credit. Ultralytics is
  AGPL-3.0: fine for a hackathon demo, noted in NOTICE.
- Repos without a licence (other student projects) are read for ideas only; no code copied.
- No AI attribution in commits or docs.
