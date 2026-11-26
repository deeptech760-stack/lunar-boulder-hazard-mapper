# AGENTS.md: shared notes for everyone working in this folder

Lunar Boulder Hazard Mapper (StarForge 2026, SW-1). Plan: `PLAN.md`. Requirements: `requirements.md`. Research: `RESEARCH.md`.

## START HERE — make the app live
Read [`STARTUP.md`](STARTUP.md) for the full guide. Short version, from the repo root:

```powershell
E:/claude-lab/hackkit/.venv/Scripts/python.exe -m uvicorn lbhm.api:app --host 127.0.0.1 --port 8001
```

Open `http://127.0.0.1:8001/`. Use port **8001** (8000 is unrelated). No training or dataset setup is needed; the built UI, model weights and cached demo scene are committed. If `web/dist` is missing, run `cd web && npm install && npm run build`. Do not start Vite separately.

## File ownership (parallel work: edit only what you own; ask the lead before touching anything else)

| Owner | Files |
|---|---|
| Lead (main session) | `web/**`, `lbhm/api.py`, `lbhm/service.py`, `lbhm/hazard.py`, `lbhm/detect.py`, `lbhm/terrain.py`, `tests/test_core.py`, `tests/test_api.py`, `PLAN.md`, `AGENTS.md`, `models/` |
| Scene helper | `lbhm/scene.py` (one new PRESETS entry), `data/raw/<new site>/`, `data/scenes/<new scene>/` |
| Eval helper | `scripts/evaluate.py`, `tests/test_evaluate.py`, `reports/**`, `README.md`, `NOTICE` |
| Nobody (generated) | `data/raw/boulder2024/`, `data/split_*.txt`, `data/dataset_stats.json`, `E:/claude-lab/hackkit/runs/**` |

## Shared rules
- GPU: one job at a time. The baseline training run owns it until it finishes. No torch/ultralytics on the GPU from helpers; CPU tests on at most a handful of tiles (RAM is 16 GB and training uses most of it).
- Python: `E:/claude-lab/hackkit/.venv/Scripts/python.exe`. Tests: `python -m pytest -q tests` from the project root.
- Numbers in docs only from files in `reports/` or a run's `report.json`.
- Data splits: `data/boulder2024_frames.yaml` (13 lunar NAC frames held out whole = headline test); `data/raw/boulder2024/data.yaml` (published tile-level split, optimistic).
- No AI attribution in docs or commits.
