# Requirements

**User**: a mission planner choosing where a lander can touch down safely, working from orbital images.

**The three demo actions (golden path)**
1. Open the Chandrayaan-3 pre-landing site and run boulder detection over it; detections appear as outlines coloured by confidence.
2. Switch to the hazard map (safe / caution / unsafe), adjust the thresholds and watch it update; click any boulder for its confidence, diameter (m) and lat/lon.
3. See the ranked safe landing spots for the lander footprint and how they compare with Vikram's actual touchdown point.

A fourth, secondary action: upload any lunar image with its m/px value and get the same detections + hazard map (no DTM, so boulder-only hazard).

**Hazard rules (defaults, all adjustable in the UI)**
- Boulder tolerance: Chandrayaan-2 site criteria used boulders < 50 cm and slopes < 15 deg ([Pragyan/Chandrayaan-2, citing 2018 site study](https://en.wikipedia.org/wiki/Pragyan_(Chandrayaan-2))). Chandrayaan-3's primary site had slope < 4 deg over ~78 % of the area ([arXiv 2308.10712](https://arxiv.org/pdf/2308.10712)).
- At 1 m/px every boulder we can detect (~2 m and up) is above that tolerance, so a cell containing one is **unsafe**; a cell within the lander-footprint clearance of one, or with slope between the caution and unsafe limits, is **caution**; otherwise **safe**.
- Detection limit is stated in the UI, not hidden.

**Out of scope**: crater detection model, rover path planning, user accounts, deployment to a public URL (local demo; deploy only if the user asks).

**Data stored**: per-scene results as files (GeoJSON boulders, PNG/COG hazard layers, JSON summary). No database needed.
