# TRAINING-LOG.md — handover state for the YOLO baseline (read this first if you take over)

Owner: lead (main session). Purpose: context for whoever continues the training/eval work.
Rule: metric numbers live only in `reports/` or a run's `report.json` — this file points at files, it does not quote metrics.

## What is being trained

- Task: object detection + instance segmentation (ml-pipeline Step 0 row: "Object detection / tracking").
- Runner: `E:/claude-lab/hackkit/ml/train_yolo.py` (kit), interpreter `E:/claude-lab/hackkit/.venv/Scripts/python.exe`.
- Model: `yolo11n-seg` (nano-seg), imgsz 1024, max_det=1000.
- Data: `data/boulder2024_frames.yaml` — 13 lunar NAC frames held out whole = headline test split.
- Pipeline position: ml-pipeline Step 5 (baseline run) in progress. Steps 1-4 done (GPU check, data
  inspect, research gate skipped as familiar, smoke run 2 epochs → `reports/eval_smoke.json`).

## Run state (as of 2026-11-13)

- Canonical weights dir: `E:/claude-lab/hackkit/runs/yolo-lbhm-baseline-n-1111-002059/yolo/`
  - `results.csv` — per-epoch progress (authoritative for "which epoch are we on").
  - `weights/last.pt` — resume checkpoint. `weights/best.pt` — best-val checkpoint.
- Resume attempts get their own dashboard dirs under `E:/claude-lab/hackkit/runs/`
  (`...-resume3-1113-043040`, next `...-resume4-...`), but ultralytics appends epochs into the
  canonical `results.csv` above (resume=True keeps the original save_dir).
- Last completed epoch at handover: **16** (see last row of `results.csv`).
- **Current run: resume #7** — launched 2026-11-13 ~15:03 via WMI (PID 28088 cmd → 24092 python),
  name `lbhm-baseline-resume7`, resumed from epoch 69, same config as below. Log:
  `E:/claude-lab/hackkit/runs/resume7_train.log` (ends with `[EXIT=n]` when python exits —
  no marker + stale `results.csv` = dead trainer). Env dump: `runs/resume7_env.txt`.
  Launch: `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }`
  with `cmd /v:on /c "cd /d <kit>/ml && <py> train_yolo.py <args> > <log> 2>&1 & echo [EXIT=!ERRORLEVEL!] >> <log>"`.
  A watcher background shell polls for the EXIT marker / dead process and notifies the lead.
- Resume #4 launched 2026-11-13 (shell `sh_1d21d5198001GxrFt6UjiaZaUB`), config `lbhm-baseline-resume4`,
  batch 4 / workers 2 / imgsz 1024 / patience 20 / max_det=1000. One logical trainer (venv launcher
  PID → child PID pattern is NORMAL, not a duplicate). Launch baseline: GPU ~7 GB, RAM ~4 GB free.

## Command that works (resume #4 shape)

```powershell
cd E:\claude-lab\hackkit\ml
& E:\claude-lab\hackkit\.venv\Scripts\python.exe train_yolo.py `
  --data E:\claude-lab\playground\lunar-boulder-hazard-mapper\data\boulder2024_frames.yaml `
  --model E:\claude-lab\hackkit\runs\yolo-lbhm-baseline-n-1111-002059\yolo\weights\last.pt `
  --epochs 100 --patience 20 --imgsz 1024 --batch 4 --workers 2 `
  --name lbhm-baseline-resume4 --set max_det=1000 --set resume=True
```

## Resource rules (user's hard requirements)

- **GPU**: freely usable by this training run (12 GB card). One GPU job at a time — never run a
  second torch/ultralytics job alongside it.
- **RAM**: 16 GB shared with the user's backend services — training must NOT rob RAM. Keep
  `--workers 2`; never raise workers/batch without checking free RAM first. If RAM free < 4 GB,
  stop and reduce workers.
- Batch history: batch 6 → CUDA OOM twice (epochs 12, 14). Batch 4 → stable (peak ~11.9 GB VRAM,
  ~4-6 GB RAM). Do not raise batch above 4.
- Ollama / Docker / spilado must stay OFF during training (Ollama caused an earlier OOM).

## Failure log

- **2026-11-13 13:31 — resume #5 KILLED externally at epoch 68** (same signature as 06:16: opencode
  server restart, shell .out deleted, no reboot, no OOM — mAP50 still improving: best 0.7563 at 68).
- **2026-11-13 14:49 — resume #6 died silently ~45 s after start** (WMI-launched, log stops at
  "Starting training for 100 epochs...", no traceback, no OS event, no exit code). Unexplained; the
  identical relaunch (resume #7) survived — if it recurs, suspect the launch path, not the data/config.
- **Lesson: background shells under opencode get killed by server restarts.** Resume #7 was launched
  OUTSIDE opencode via `Invoke-CimMethod Win32_Process.Create` (cmd wrapper writes exit code
  `[EXIT=n]` to the log when python ends). Launch template + watcher: see commands below.

## Training COMPLETE (2026-11-13 16:56)

- **Resume #8 finished with `[EXIT=0]`** — batch 2 + `PYTORCH_CUDA_ALLOC_CONF=expandable_segments:True`
  (the fix for resume7's CUDA OOM at batch 4; ultralytics auto-retry to batch 2 also fired once).
- Final: **98 epochs** (early stop, patience 20), 94.1 min in resume8. `report.json`:
  `E:/claude-lab/hackkit/runs/yolo-lbhm-baseline-resume8-1113-151935/report.json`
- Headline (report.json, **eval on the held-out `test` split = 13 whole NAC frames**):
  box mAP50 **0.6581**, mAP50-95 0.2278, mask mAP50 **0.3960**, mask mAP50-95 0.1043,
  P 0.6618 / R 0.6228. `best.pt` = best fitness epoch (~79, 15:52); val mAP50 peak ~0.755.
- Gate status: named split ✓ · no OOM in final run (peak 7.52 GB) ✓ · no overfit (val losses
  < train losses all along, plateaued) ✓ · beats 2-epoch smoke ✓ · **gpu_util_mean 32.5% ✗ (< 80%)**
  — dataloader-bound at batch 2/ workers 2; raising workers/batch trades against the user's RAM rule.
  **Deviation accepted by the user (2026-11-13)**: structural (batch 4 OOMs on this card, batch 2 was the
  OOM-mandated halving; faster feeding of the GPU would trade against the 16 GB RAM rule). Wall-clock
  efficiency only — model-quality gates pass. Do not retrain for this gate.

## Final evaluation (2026-11-13)

- `scripts/evaluate.py` OOM fix: Ultralytics 8.4.208 treats a Python list source as ONE batch, so
  `model.predict([593 paths])` built a multi-GB batch at warmup (tried to allocate 9.95 GiB, 16.35 GiB live)
  → torch.OutOfMemoryError. Fixed by predicting one image per call (`next(iter(model.predict(str(img), ...)))`),
  semantics unchanged; 22/22 tests still pass. The Lead made this edit directly — coder worker backend was
  unreachable (Ollama off, by user instruction).
- Full GPU eval run twice, identical numbers both times: `reports/eval.json` — **epochs 98**,
  held-out NAC frames (593 tiles / 13 frames): box mAP50 **0.6581**, mask mAP50 **0.396**,
  P 0.776 / R 0.509 at conf 0.35, diameter median rel err **9.7%** over 7,537 matched boulders.
  Published tile-level test (280 tiles): box mAP50 0.7483, mask mAP50 0.5584, P 0.844 / R 0.542.
- Baseline run dir now carries `report.json` (copied from the resume8 run dir — the run that finished these
  weights); without it evaluate.py reported `epochs: null`.
- README results table filled from `reports/eval.json`.

## Completed milestones

- [x] Steps 1-4 of ml-pipeline (GPU check, data inspect, research gate, smoke run).
- [x] Geo core + API + web demo built; Vikram scene added; 22/22 tests pass.
- [x] Step 5: baseline run to completion (98 epochs, early stop, `[EXIT=0]`, resume #8).
- [x] Step 6: gates applied — named split ✓, no OOM ✓, no overfit ✓, beats smoke ✓,
      gpu_util_mean 32.5% ✗ **deviation accepted by user** (see Final evaluation above).
- [x] Step 7: no one-change run needed — user chose to accept the util-gate deviation rather than retrain.
- [x] Step 8 (part): `scripts/evaluate.py` → `reports/eval.json` → README results table done.
      Remaining: browser-verify golden path → report COMPLETE.

## Gotchas already paid for

- Two `train_yolo.py` processes = duplicate trainers = VRAM/RAM spike. After any cancelled shell,
  check `Get-CimInstance Win32_Process -Filter "Name='python.exe'"` for `train_yolo` leftovers
  before relaunching.
- Shell "cancelled by server restart" does NOT kill the python child — it keeps training orphaned.
- PowerShell only (no bash syntax) in commands.
- A CUDA OOM inside a run kills it silently from the user's view: always tail `results.csv`
  after launching, and confirm a new epoch row appears.
