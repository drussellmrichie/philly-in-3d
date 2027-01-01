/** A flat roof's frame, and where the rule of rooftop plant (rooftops.ts) may stand on it. On its own, as the rule of the shopfronts
 *  (materials.ts) asks too whether a low roof carries any. */
/** Kinds that carry rooftop structures (pipeline/kinds.py): apartment, commercial, industrial, institutional, tower. */
export const KINDS = new Set([3, 4, 5, 6, 7]);
/** Smallest roof (m2) and lowest building (m) that carry any. */
export const ROOFTOP_MIN_AREA_M2 = 250;
export const ROOFTOP_MIN_HEIGHT_M = 6;
/** Structures keep this far from the roof's edge (m). */
export const ROOFTOP_EDGE_M = 1.5;
/** A stair bulkhead from this height (m), up to rooftops.ts PENTHOUSE_MIN_M. */
export const BULKHEAD_MIN_M = 8;
/** One unit of plant to about this much roof (m2), at most PLANT_MAX on a roof. */
export const PLANT_M2_EACH = 300;
export const PLANT_MAX = 12;
/** Places tried for each unit of plant. */
export const PLANT_TRIES = 6;
/** No structure is taller than this share of its building. */
export const ROOFTOP_MAX_SHARE = 0.15;

function hash01(x: number, y: number, salt: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + salt * 37.719) * 43758.5453;
  return s - Math.floor(s);
}

/** Is (x, y) inside the ring, at least `edge` metres from every side? */
function insideBy(pos: Float32Array, a: number, b: number, x: number, y: number, edge: number): boolean {
  let inside = false;
  for (let v = a, w = b - 1; v < b; w = v++) {
    const xi = pos[v * 2], yi = pos[v * 2 + 1], xj = pos[w * 2], yj = pos[w * 2 + 1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    const dx = xj - xi, dy = yj - yi, l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / l2)) : 0;
    const ex = xi + t * dx - x, ey = yi + t * dy - y;
    if (ex * ex + ey * ey < edge * edge) return false;
  }
  return inside;
}

export type RoofFrame = NonNullable<ReturnType<typeof roofFrame>>;
/** The outline of vertices [a, b) along its long axis: its area, extent, the test that a box fits on it, and its own random numbers. */
export function roofFrame(pos: Float32Array, a: number, b: number) {
  if (b - a > 3 && pos[a * 2] === pos[(b - 1) * 2] && pos[a * 2 + 1] === pos[(b - 1) * 2 + 1]) b--;   // closed ring
  const n = b - a;
  if (n < 3) return null;
  let cx = 0, cy = 0, area2 = 0;
  for (let v = a; v < b; v++) {
    cx += pos[v * 2]; cy += pos[v * 2 + 1];
    const w = v + 1 < b ? v + 1 : a;
    area2 += pos[v * 2] * pos[w * 2 + 1] - pos[w * 2] * pos[v * 2 + 1];
  }
  const area = Math.abs(area2) / 2;
  cx /= n; cy /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let v = a; v < b; v++) {
    const dx = pos[v * 2] - cx, dy = pos[v * 2 + 1] - cy;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  const major = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ux = Math.cos(major), uy = Math.sin(major);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (let v = a; v < b; v++) {
    const dx = pos[v * 2] - cx, dy = pos[v * 2 + 1] - cy;
    const pu = dx * ux + dy * uy, pv = -dx * uy + dy * ux;
    u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
  }
  const lu = u1 - u0, lv = v1 - v0;
  const world = (pu: number, pv: number): [number, number] => [cx + ux * pu - uy * pv, cy + uy * pu + ux * pv];
  // a box in the roof's frame: centre (pu, pv), half sizes (hu, hv); it fits if its corners and centre are inside
  const fits = (pu: number, pv: number, hu: number, hv: number) =>
    [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].every(([ku, kv]) => {
      const [x, y] = world(pu + ku * hu, pv + kv * hv);
      return insideBy(pos, a, b, x, y, ROOFTOP_EDGE_M);
    });
  const seedX = pos[a * 2], seedY = pos[a * 2 + 1];
  const r = (k: number) => hash01(seedX + k * 1.37, seedY - k * 2.11, 11);
  return { area, ux, uy, u0, u1, v0, v1, lu, lv, world, fits, r };
}

export const plantWanted = (area: number): number => Math.max(1, Math.min(PLANT_MAX, Math.round(area / PLANT_M2_EACH)));
/** The k-th place tried for a unit of plant: its centre and half sizes in the roof's frame. */
export function plantAt(f: RoofFrame, k: number): { pu: number; pv: number; hu: number; hv: number } {
  return { hu: 1.0 + 1.3 * f.r(10 + k * 5), hv: 0.8 + 0.8 * f.r(11 + k * 5), pu: f.u0 + f.lu * f.r(12 + k * 5), pv: f.v0 + f.lv * f.r(13 + k * 5) };
}
/** Does the rule put any plant on this flat roof? For buildings under BULKHEAD_MIN_M, which carry nothing else. */
export function carriesPlant(pos: Float32Array, a: number, b: number): boolean {
  const f = roofFrame(pos, a, b);
  if (!f || f.area < ROOFTOP_MIN_AREA_M2) return false;
  for (let k = 0; k < plantWanted(f.area) * PLANT_TRIES; k++) { const q = plantAt(f, k); if (f.fits(q.pu, q.pv, q.hu, q.hv)) return true; }
  return false;
}
