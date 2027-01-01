/**
 * Which houses stand in one row (docs/design/look_buildings.md, "Fronts"): houses built together share a brick and a
 * cornice, so their look is drawn from the row and not from the house. Two houses stand in a row where their middles are
 * within REACH_M, about a house's width; houses back to back across a yard are farther apart than that. The assessor's
 * years cannot tell a row: neighbours of one row mostly carry different ones. Illustrative (DESIGN.md 2, rule 8).
 */
import type { LayerData } from '../../load';

/** How near the middles of neighbours stand (m), and the share of houses that begin a new row. # heuristic */
const REACH_M = 7.5, BREAK = 0.07;
const IN = REACH_M ** 2 - 0.01, OUT = REACH_M ** 2 + 0.01;

/** For each building, the corner (x, y) that names its row: the least of its houses' first corners; its own where it
 *  stands in none. `house` says which buildings can stand in one, and (hx, hy) are their first corners. `outline` gives a
 *  building's whole outline where its ring is only a piece of it. `of` is the house whose corner it is. */
export function rowCorners(d: LayerData, house: (i: number) => boolean, hx: Float32Array, hy: Float32Array,
  outline?: (i: number) => Float32Array | undefined): { x: Float32Array; y: Float32Array; of: Uint32Array } {
  const n = d.count, pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const root = new Int32Array(n), cx = new Float32Array(n), cy = new Float32Array(n);
  const slots = 1 << Math.max(4, Math.ceil(Math.log2(n + 1)) + 1), head = new Int32Array(slots).fill(-1), next = new Int32Array(n);
  const slot = (a: number, b: number): number => (Math.imul(a, 73856093) ^ Math.imul(b, 19349663)) & (slots - 1);
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let i = 0; i < n; i++) {
    root[i] = i;
    if (!house(i)) continue;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const own = outline?.(i), P = own ?? pos;
    for (let v = own ? 0 : si[i], end = own ? own.length / 2 : si[i + 1]; v < end; v++) {
      const x = P[v * 2], y = P[v * 2 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    cx[i] = (x0 + x1) / 2; cy[i] = (y0 + y1) / 2;
    const a = Math.floor(cx[i] / REACH_M), b = Math.floor(cy[i] / REACH_M);
    for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) for (let j = head[slot(a + p, b + q)]; j >= 0; j = next[j]) {
      const dx = cx[i] - cx[j], dy = cy[i] - cy[j], far = dx * dx + dy * dy;
      if (far > OUT || (far > IN && Math.hypot(dx, dy) > REACH_M)) continue;   // the exact distance only where the square's rounding could matter
      const mx = cx[i] + cx[j], my = cy[i] + cy[j], s = Math.sin(mx * 12.9898 + my * 78.233) * 43758.5453;
      if (s - Math.floor(s) >= BREAK) root[find(i)] = find(j);
    }
    const k = slot(a, b);
    next[i] = head[k]; head[k] = i;
  }
  const x = Float32Array.from(hx), y = Float32Array.from(hy), of = new Uint32Array(n);
  for (let i = 0; i < n; i++) of[i] = i;
  for (let i = 0; i < n; i++) { const r = find(i); if (hx[i] < x[r] || (hx[i] === x[r] && hy[i] < y[r])) { x[r] = hx[i]; y[r] = hy[i]; of[r] = i; } }
  for (let i = 0; i < n; i++) { const r = find(i); x[i] = x[r]; y[i] = y[r]; of[i] = of[r]; }
  return { x, y, of };
}
