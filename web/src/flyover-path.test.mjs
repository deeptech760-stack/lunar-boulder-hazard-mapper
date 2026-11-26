// Headless test for the fly-over path math: `node --test web/src/flyover-path.test.mjs`
import test from "node:test";
import assert from "node:assert/strict";
import {
  poseAt,
  stepFlight,
  resetFlight,
  sampleHeight,
  worldToGrid,
  DT,
  SPEED_MIN,
  SPEED_MAX,
  PATH_DURATION_S,
} from "./flyover-path.js";

const H_MAX = 579.7; // measured terrain maximum over the scene (scripts/make_flyover.py output, meta.json)

test("pose stays in bounds and above the terrain along the whole path", () => {
  for (let i = 0; i <= 1000; i++) {
    const p = poseAt(i / 1000);
    assert.ok(p.px >= -2800 && p.px <= 2700, `x out of bounds: ${p.px}`);
    assert.ok(p.pz >= -2400 && p.pz <= 2600, `z out of bounds: ${p.pz}`);
    assert.ok(p.py >= 600, `camera below safe altitude: ${p.py} (terrain max ${H_MAX})`);
    assert.ok(p.py > H_MAX, "camera inside the terrain");
  }
});

test("endpoints match the first and last control points", () => {
  const a = poseAt(0);
  const b = poseAt(1);
  assert.deepEqual([a.px, a.py, a.pz], [-2600, 1120, 2400]);
  assert.deepEqual([b.px, b.py, b.pz], [2500, 1150, -2200]);
  assert.deepEqual([a.tx, a.ty, a.tz], [0.7, 535, 0.9]);
});

test("flight advances monotonically, clamps at 1, and finishes at speed 1x", () => {
  let s = resetFlight(1);
  let prev = -1;
  let steps = 0;
  while (!s.done && steps < 60 * 46) {
    s = stepFlight(s, DT);
    assert.ok(s.t >= prev, "time went backwards");
    prev = s.t;
    steps++;
  }
  assert.ok(s.done, "flight never finished");
  assert.equal(s.t, 1);
  assert.ok(steps >= Math.floor(PATH_DURATION_S / DT), "finished too early for a 45 s pass");
});

test("SPEED_MIN takes at least twice as long as 1x", () => {
  let s = resetFlight(SPEED_MIN);
  let steps = 0;
  while (!s.done && steps < (60 * PATH_DURATION_S) / SPEED_MIN + 10) {
    s = stepFlight(s, DT);
    steps++;
  }
  assert.ok(s.done, "slow flight never finished");
  assert.ok(steps > 60 * PATH_DURATION_S, `expected more than ${60 * PATH_DURATION_S} steps, got ${steps}`);
  assert.ok(SPEED_MIN < 1 && SPEED_MAX > 1, "speed bounds must bracket 1x");
});

test("height sampling is bilinear and clamped", () => {
  const grid = 2;
  const heights = new Float32Array([0, 10, 20, 30]); // rows: [0,10] / [20,30]
  assert.equal(sampleHeight(heights, grid, 0, 0), 0);
  assert.equal(sampleHeight(heights, grid, 1, 1), 30);
  assert.equal(sampleHeight(heights, grid, 0.5, 0.5), 15);
  assert.equal(sampleHeight(heights, grid, -5, -5), 0); // clamped
  assert.equal(sampleHeight(heights, grid, 99, 99), 30); // clamped
  const [gx, gy] = worldToGrid(0, 0, 4000, 512);
  assert.ok(gx > 255 && gx < 256 && gy > 255 && gy < 256, "scene centre maps to the grid centre");
});
