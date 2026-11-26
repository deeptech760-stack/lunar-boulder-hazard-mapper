// Camera path for the 3D fly-over. Pure and dependency-free so `node --test` can run it.
// Units: metres, scene-centred (x east, z south, y up). Path parameter t in [0, 1].

export const PATH_DURATION_S = 45; // one full pass at speed 1x
export const SPEED_MIN = 0.25;
export const SPEED_MAX = 2;
export const DT = 1 / 60; // fixed simulation step; rendering interpolates, physics never ties to frame rate

// Control points: high approach from the south-west, low pass over the touchdown area, climb out north-east.
// Lowest point (650 m) stays above the terrain maximum (579.7 m) with margin; the test asserts it.
const CONTROL = [
  [-2600, 1120, 2400],
  [-900, 760, 1300],
  [400, 660, 500],
  [1900, 650, -500],
  [2500, 1150, -2200],
];

// Published Vikram touchdown (scene.json point, scene px 2000.7 / 2000.9 -> world 0.7 / 0.9), at ground level.
const TARGET = [0.7, 535, 0.9];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

const at = (i) => CONTROL[Math.min(CONTROL.length - 1, Math.max(0, i))];

/** Camera pose along the path: position (px, py, pz) looking at the touchdown (tx, ty, tz). */
export function poseAt(t) {
  const u = Math.min(1, Math.max(0, t)) * (CONTROL.length - 1);
  const i = Math.min(CONTROL.length - 2, Math.floor(u));
  const f = u - i;
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return {
    px: catmullRom(a[0], b[0], c[0], d[0], f),
    py: catmullRom(a[1], b[1], c[1], d[1], f),
    pz: catmullRom(a[2], b[2], c[2], d[2], f),
    tx: TARGET[0],
    ty: TARGET[1],
    tz: TARGET[2],
  };
}

/** Advance the flight by a fixed step. `state = { t, speed }`, returns the next state. */
export function stepFlight(state, dt) {
  const t = Math.min(1, state.t + (dt * state.speed) / PATH_DURATION_S);
  return { t, speed: state.speed, done: t >= 1 };
}

export function resetFlight(speed) {
  return { t: 0, speed, done: false };
}

/** Bilinear sample of the height grid (row-major, row 0 = top of the scene) at fractional grid coords, clamped. */
export function sampleHeight(heights, grid, gx, gy) {
  const x = Math.min(grid - 1, Math.max(0, gx));
  const y = Math.min(grid - 1, Math.max(0, gy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(grid - 1, x0 + 1);
  const y1 = Math.min(grid - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;
  const h00 = heights[y0 * grid + x0];
  const h10 = heights[y0 * grid + x1];
  const h01 = heights[y1 * grid + x0];
  const h11 = heights[y1 * grid + x1];
  return h00 * (1 - fx) * (1 - fy) + h10 * fx * (1 - fy) + h01 * (1 - fx) * fy + h11 * fx * fy;
}

/** World (x, z) in metres -> fractional height-grid coordinates. */
export function worldToGrid(x, z, world, grid) {
  return [((x + world / 2) / world) * (grid - 1), ((z + world / 2) / world) * (grid - 1)];
}
