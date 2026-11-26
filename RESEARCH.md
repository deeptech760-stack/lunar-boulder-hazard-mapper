# Research (research-pipeline output)

QUESTION: the best way to detect lunar boulders with size/position and build a landing hazard map, given an
RTX 4070 Ti 12 GB on Windows, a 24 h hackathon, and a need for permissive licences.

PICK: Prieur et al. BOULDERING dataset (Zenodo 14250874, CC-BY-4.0, 4,976 labelled tiles, YOLO seg format, pre-split
train/val/test) + the dataset author's training recipe and sliced-inference logic from
[astroNils/YOLOv8-BeyondEarth](https://github.com/astroNils/YOLOv8-BeyondEarth) (MIT, pushed 2025-05) on Ultralytics
YOLO-seg. Why: the only openly labelled planetary boulder outlines at this scale, with a published model setup.

RUNNER-UP: BoulderNet Mask R-CNN weights (Zenodo 8171052, CC-BY-4.0, Detectron2). Switch if YOLO-seg fails the
gates; cost is a Detectron2 install on Windows.

DEMO DATA: LROC `NAC_DTM_VIKRAMSITE1` (Chandrayaan-3 pre-landing; DTM 3 m/px float32 GeoTIFF, orthophoto 1 m/px),
read by window over HTTP range requests.

REJECTED:
- [1sanemax/SIH](https://github.com/1sanemax/SIH) (SIH 2023, 4th, MIT): Faster R-CNN tutorial code, "slope" is the
  gradient direction, not slope. Kept: the idea of fusing slope + shadow + boulders; its Chandrayaan-2 TMC data as
  an optional extra test set.
- thanveer08/lunar-hazard-mapper (no licence; a StarForge SW-1 entry pushed 2026-11-08): single-pass box YOLO in
  Streamlit, no slicing, no masks, no DTM. Read only. Shows the baseline we have to beat.
- CODE-BUG25/Lunar_it_is, MANI1122906/lunar-hazard (no licence): ideas only (footprint dilation of hazards,
  shadow-length height estimate, rock size-frequency).
- sid-stack001/Crater-Boulder-Detection (MIT): box-only YOLO, no evaluation on held-out data.
- chaoticcuriosity-io/regolith (MIT): synthetic-data segmentation; interesting, but too slow to adopt in 24 h.

EVIDENCE: `gh repo view` / `gh search repos` outputs (2026-11-10); Zenodo API records 14250874, 14250970, 8171052;
LROC product page and PDS label for NAC_DTM_VIKRAMSITE1.

RISKS: Ultralytics is AGPL-3.0 (fine for a demo, noted in NOTICE). Dataset mixes Moon/Mars/Earth; we report Moon-only
test metrics separately. 1 m/px orthophoto limits detection to roughly >= 2 m boulders: stated in the UI.
