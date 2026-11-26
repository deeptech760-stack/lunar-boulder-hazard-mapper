# STARTUP.md — read this first

Goal: bring **Lunar Boulder Hazard Mapper** live in a browser tab. No training, no dataset setup, no re-exploration needed.

Repo: `https://github.com/deeptech760-stack/lunar-boulder-hazard-mapper`

---

## 1. One-command launch (this machine)

From the repo root, run:

```powershell
E:/claude-lab/hackkit/.venv/Scripts/python.exe -m uvicorn lbhm.api:app --host 127.0.0.1 --port 8001
```

Then open:

```
http://127.0.0.1:8001/
```

Port **8001** is intentional — port 8000 is occupied by an unrelated server. Leave the terminal running.

Quick check:

```powershell
curl.exe -s http://127.0.0.1:8001/api/scenes
```

Expected: a JSON response containing `vikram`.

---

## 2. If the prebuilt Python env is missing

The venv above already contains FastAPI, NumPy, OpenCV, rasterio, torch, torchvision and ultralytics. On another machine:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python -m uvicorn lbhm.api:app --host 127.0.0.1 --port 8001
```

Do **not** install extra cloud/GPU packages; this app runs locally.

---

## 3. If `web/dist` is missing

The built UI is committed so the API can serve it immediately. If you cloned without it, or changed `web/src`:

```powershell
cd web
npm install
npm run build
cd ..
```

Then re-run the uvicorn command from step 1. Do **not** start the Vite dev server — its proxy targets port 8000; the production build is served by FastAPI itself.

---

## 4. What is already included

- `data/scenes/vikram/` — prepared Chandrayaan-3 scene + cached `boulders.json`, so the demo starts without running the model.
- `models/boulder-seg.pt` — weights used for new-image detection.
- `web/dist/` — built React/Leaflet/Three.js UI.
- `lbhm/api.py` — serves the UI and all `/api/...` endpoints.

New images: use the **Add your images** button in the top bar. It accepts multiple PNG/JPG/TIFF files, asks for an m/px scale, uploads them, and runs detection automatically. Uploaded scenes have no DTM, so hazard uses boulders only.

---

## 5. Verification / quality commands

From repo root:

```powershell
E:/claude-lab/hackkit/.venv/Scripts/python.exe -m pytest -q tests
cd web
npx eslint src
npm run build
```

Design check for UI edits (same system as the committed kit):

```json
check_design(system="ink-peach-hud", file_paths=["web/src/app.css", "web/src/App.jsx"])
```

Expected: zero errors and zero warnings.

---

## 6. Do not break these fixes

- `web/src/MapView.jsx`: Leaflet uses `addLayer(...)`, **not** `addLayers(...)`.
- `web/src/Flyover.jsx`: the marker is a 3D pin, not drei `<Html>` (a React DOM-unmount conflict caused `removeChild` errors).
- `web/src/app.css`: the shell scrolls as a document; do not restore the kit's pinned `height: 100%` layout.
- Port 8000 is unrelated — always use 8001 here.

---

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `ModuleNotFoundError` | Use the hackkit venv path above, or install `requirements.txt`. |
| Page is blank | Rebuild `web/dist` (step 3) and hard-refresh the browser. |
| Port already in use | Change `--port 8001` to another free port and open that URL. |
| Detection is slow on a new image | Expected; cached `vikram` detections avoid inference. Only one GPU job at a time. |
| Uploaded scene missing from dropdown | Refresh the page; scenes are read from `data/scenes/`. |

---

## 8. Notes

- No AI attribution in docs or commits.
- `data/raw/`, `reports/` and `web/node_modules/` are intentionally excluded from Git — they are not needed to run the demo.
