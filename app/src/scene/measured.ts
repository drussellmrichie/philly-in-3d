/**
 * Buildings drawn from measured roofs (pipeline/roof_shapes.py; DESIGN.md 10.3). The export keeps one outline per building and says beside it how
 * the City's 2025 LiDAR found its roof: straight cuts through the outline, and over each piece a flat roof, a slope, or a gable. `measureRoofs`
 * cuts the outlines once, at load, before anything is made from them. A building's pieces follow its first ring as a tower's parts do
 * (`cont` 2), so they are one building everywhere; `moved` says where each exported ring went, for the files that name buildings by their
 * place. look/roofs.ts draws what stands over the walls. It is measured, not illustrative, so the switch for illustrative detail leaves it be.
 *
 * `roofRing`: the rings with something measured. `roofCode`: for each, LEB128 varints: the outline's edge that the cuts run along and across,
 * then its pieces as a tree. A node is op + 8 x value, lengths in 0.1 m:
 *   0 flat (height)   1, 2 slope along u, v (height at the piece's middle; then the rise in 0.01 m a metre, zigzag)
 *   3, 4 gable across u, v (ridge height; then the fall from it; then the ridge's place from the piece's middle, zigzag)
 *   5, 6 cut at u, v (from the outline's least), then the lesser side's node and the greater's
 */
import type { LayerData, TypedArray } from '../load';
import { letGo } from '../let_go';
import { gathered, renumbered } from './tiles';

/** Per ring, `roof` holds ROOF_N numbers: the building's height by the City (cm; 0 where nothing was measured), the form, the rise per metre
 *  east and north (1/1000), a height (cm: at the ring's first vertex; a gable's ridge), and the ridge's distance from that vertex (cm of rise). */
export const ROOF_N = 6;
export const FORM = { flat: 0, slope: 1, gable: 2 } as const;
/** Pieces smaller than this (m2) are left to the piece beside them. */
const MIN_PIECE_M2 = 0.3;
/** A step at least this tall (m) shows windows above the lower roof (pipeline/walls.py, 4 + h); a lower one is blank. # heuristic */
const STEP_WINDOWS_M = 2.5;
/** The walls' codes (pipeline/walls.py): a party wall, and the code that a measured building's party walls and low steps take here instead: as
 *  blank, and eased toward the roof's tone with distance (look/buildings.ts ROOF_STEP), or from far off they crowd the roofs with strips of brick. */
const PARTY = 2;
export const STEP_CODE = 254;

/** The outlines of the buildings that were cut, whole: ring `of[k]` is the first of the building whose outline is vertices from[k] .. from[k + 1],
 *  in `d` as decimetres (the export's own step) from its first vertex `first`. */
export interface Wholes { of: Uint32Array; from: Uint32Array; first: Float32Array; d: Int16Array }
/** A cut building's outline as it was exported, to the last bit (whole steps times 0.1, as load_decode.ts makes them): the walls' tones, awnings,
 *  and shopfronts are picked by hashes that a rounding's difference would change. */
export function wholeRing(w: Wholes, k: number): Float32Array {
  const a = w.from[k] * 2, out = new Float32Array(w.from[k + 1] * 2 - a), d = w.d;
  const x = Math.round(w.first[k * 2] * 10), y = Math.round(w.first[k * 2 + 1] * 10);
  for (let j = 0; j < out.length; j += 2) { out[j] = (x + d[a + j]) * 0.1; out[j + 1] = (y + d[a + j + 1]) * 0.1; }
  return out;
}
/** Every outline of `w` after one another, outline k at from[k] * 2: for a pass that reads most of them (an array of its own for each costs
 *  more than its numbers). */
export function wholeRings(w: Wholes): Float32Array {
  const out = new Float32Array(w.d.length), d = w.d;
  for (let k = 0; k < w.of.length; k++) {
    const x = Math.round(w.first[k * 2] * 10), y = Math.round(w.first[k * 2 + 1] * 10);
    for (let j = w.from[k] * 2, e = w.from[k + 1] * 2; j < e; j += 2) { out[j] = (x + d[j]) * 0.1; out[j + 1] = (y + d[j + 1]) * 0.1; }
  }
  return out;
}
export interface BundleSize { count: number; vertices: number }
export type Moved = LayerData & { moved?: Uint32Array };

export const roofOf = (d: LayerData): Int16Array | undefined => d.arrays.roof as unknown as Int16Array | undefined;
export const isMeasured = (r: Int16Array | undefined, i: number): boolean => r !== undefined && r[i * ROOF_N] > 0;
/** Whether ring `i` is a piece of a measured building after its first. */
export const isPiece = (d: LayerData, r: Int16Array | undefined, i: number): boolean => isMeasured(r, i) && !!(d.arrays.cont as Uint8Array | undefined)?.[i];

/** The size of the bundle as exported, which other files were made against. */
export function exportedSize(d: LayerData): BundleSize {
  return (d.meta?.replaces as BundleSize | undefined) ?? { count: d.count, vertices: (d.arrays.startIndices as Uint32Array)[d.count] };
}

/** The height a measured roof gives a point `dx`, `dy` metres from its ring's first vertex. */
export function roofZ(r: Int16Array, i: number, dx: number, dy: number): number {
  const o = i * ROOF_N, form = r[o + 1], z = r[o + 4] / 100;
  if (form === FORM.flat) return z;
  const w = (r[o + 2] * dx + r[o + 3] * dy) / 1000;
  return form === FORM.slope ? z + w : z - Math.abs(w - r[o + 5] / 100);
}

/** A closed-off polygon (XY pairs, its first vertex not repeated), and per vertex a value of the edge that leaves it. */
export interface Ring { xy: number[]; w: number[] }
/** Room that the cutting below reuses from ring to ring: it runs some 400,000 times a load, and arrays of its own each time were half its cost. */
let room = new Float64Array(0), ears = new Int32Array(0);
const sides = (n: number): Float64Array => (room.length < n ? (room = new Float64Array(n * 2)) : room);
/** `p` cut by the line where `side` is 0: the parts where it is at most 0, and the others. The new edges along the line get `edge`. */
export function cutRing(p: Ring, side: (x: number, y: number) => number, edge: number): [Ring[], Ring[]] {
  const n = p.w.length, s = sides(n);
  for (let v = 0; v < n; v++) s[v] = side(p.xy[v * 2], p.xy[v * 2 + 1]);
  return cutAt(p, s, edge);
}
/** cutRing, with each vertex's side in `s` (written over). */
function cutAt(p: Ring, s: Float64Array, edge: number): [Ring[], Ring[]] {
  const n = p.w.length, xy = p.xy, w = p.w;
  let lo = false, hi = false;
  for (let v = 0; v < n; v++) { const k = s[v]; if (Math.abs(k) < 0.02) { s[v] = -1e-9; lo = true; } else if (k > 0) hi = true; else lo = true; }
  if (!hi) return [[p], []];
  if (!lo) return [[], [p]];
  // the edges that cross the line; most outlines cross it twice, and fall in two
  let i = -1, j = -1, crossings = 0;
  for (let v = 0; v < n; v++) if (s[v] > 0 !== s[v + 1 < n ? v + 1 : 0] > 0) { if (crossings === 0) i = v; else j = v; crossings++; }
  if (crossings > 2) return cutMany(p, s, edge);
  const i1 = i + 1 < n ? i + 1 : 0, j1 = j + 1 < n ? j + 1 : 0, ti = s[i] / (s[i] - s[i1]), tj = s[j] / (s[j] - s[j1]);
  const ix = xy[i * 2] + (xy[i1 * 2] - xy[i * 2]) * ti, iy = xy[i * 2 + 1] + (xy[i1 * 2 + 1] - xy[i * 2 + 1]) * ti;
  const jx = xy[j * 2] + (xy[j1 * 2] - xy[j * 2]) * tj, jy = xy[j * 2 + 1] + (xy[j1 * 2 + 1] - xy[j * 2 + 1]) * tj;
  const a: Ring = { xy: [ix, iy], w: [w[i]] }, b: Ring = { xy: [jx, jy], w: [w[j]] };
  for (let v = i + 1; v <= j; v++) { a.xy.push(xy[v * 2], xy[v * 2 + 1]); a.w.push(w[v]); }
  a.xy.push(jx, jy); a.w.push(edge);
  for (let v = j + 1; v < n; v++) { b.xy.push(xy[v * 2], xy[v * 2 + 1]); b.w.push(w[v]); }
  for (let v = 0; v <= i; v++) { b.xy.push(xy[v * 2], xy[v * 2 + 1]); b.w.push(w[v]); }
  b.xy.push(ix, iy); b.w.push(edge);
  const ta = tidy(a), tb = tidy(b), A = ta.w.length > 2 ? [ta] : [], B = tb.w.length > 2 ? [tb] : [];
  return s[i1] > 0 ? [B, A] : [A, B];
}
/** ... for an outline that crosses the line more than twice. */
function cutMany(p: Ring, s: Float64Array, edge: number): [Ring[], Ring[]] {
  const n = p.w.length;
  // the outline again with the places it crosses the line, and those places in their order along the line: the 1st and 2nd bound a chord, ...
  const X: number[] = [], Y: number[] = [], W: number[] = [], S: number[] = [], cross: number[] = [];
  for (let v = 0; v < n; v++) {
    const q = (v + 1) % n;
    X.push(p.xy[v * 2]); Y.push(p.xy[v * 2 + 1]); W.push(p.w[v]); S.push(s[v] > 0 ? 1 : -1);
    if (s[v] > 0 !== s[q] > 0) {
      const t = s[v] / (s[v] - s[q]);
      cross.push(X.length);
      X.push(p.xy[v * 2] + (p.xy[q * 2] - p.xy[v * 2]) * t); Y.push(p.xy[v * 2 + 1] + (p.xy[q * 2 + 1] - p.xy[v * 2 + 1]) * t); W.push(p.w[v]); S.push(0);
    }
  }
  const a = cross[0], far = cross.reduce((m, c) => (Math.hypot(X[c] - X[a], Y[c] - Y[a]) > Math.hypot(X[m] - X[a], Y[m] - Y[a]) ? c : m), a);
  const dx = X[far] - X[a], dy = Y[far] - Y[a];
  const order = [...cross].sort((i, j) => (X[i] - X[j]) * dx + (Y[i] - Y[j]) * dy), mate = new Map<number, number>();
  for (let k = 0; k + 1 < order.length; k += 2) { mate.set(order[k], order[k + 1]); mate.set(order[k + 1], order[k]); }
  const N = X.length, out: [Ring[], Ring[]] = [[], []], seen = new Set<number>();
  // walk each part: along the outline to a crossing, over its chord, and on
  for (const c of cross) {
    if (seen.has(c)) continue;
    const r: Ring = { xy: [], w: [] }, part = S[(c + 1) % N] > 0 ? 1 : 0;
    let v = c;
    for (let guard = 0; guard <= 2 * N; guard++) {
      seen.add(v);
      do { r.xy.push(X[v], Y[v]); r.w.push(W[v]); v = (v + 1) % N; } while (S[v] !== 0);
      r.xy.push(X[v], Y[v]); r.w.push(edge);
      v = mate.get(v) ?? c;
      if (v === c) break;
    }
    out[part].push(tidy(r));
  }
  return [out[0].filter(r => r.w.length > 2), out[1].filter(r => r.w.length > 2)];
}
/** Without the vertices that repeat the one before. */
function tidy(r: Ring): Ring {
  const { xy, w } = r, n = w.length;
  const repeats = (v: number): boolean => {
    const q = v + 1 < n ? v + 1 : 0, dx = xy[q * 2] - xy[v * 2], dy = xy[q * 2 + 1] - xy[v * 2 + 1];
    return Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01 && Math.hypot(dx, dy) < 0.01;
  };
  let v = 0;
  while (v < n && !repeats(v)) v++;
  if (v === n) return r;
  const out: Ring = { xy: xy.slice(0, v * 2), w: w.slice(0, v) };
  for (v++; v < n; v++) if (!repeats(v)) { out.xy.push(xy[v * 2], xy[v * 2 + 1]); out.w.push(w[v]); }
  return out;
}
export function ringArea(xy: ArrayLike<number>, n = xy.length / 2): number {
  let s = 0;
  for (let v = 0, w = n - 1; v < n; w = v++) s += (xy[w * 2] - xy[0]) * (xy[v * 2 + 1] - xy[1]) - (xy[v * 2] - xy[0]) * (xy[w * 2 + 1] - xy[1]);
  return Math.abs(s) / 2;
}
/** Triangles of a simple polygon (ears clipped one by one), as indices into it. */
export function earTriangles(xy: ArrayLike<number>, n: number): number[] {
  const out = new Uint16Array(3 * (n - 2));
  earsInto(xy as number[], n, out, 0);
  return Array.from(out);
}
/** ... written to `out` from `o` on; how many numbers were written. */
function earsInto(xy: number[], n: number, out: Uint16Array, o: number): number {
  if (ears.length < n) ears = new Int32Array(n * 2);
  const at = ears, from = o;
  for (let v = 0; v < n; v++) at[v] = v;
  let turn = 0;
  const x0 = xy[0], y0 = xy[1];
  for (let v = 1; v + 1 < n; v++) turn += (xy[v * 2] - x0) * (xy[v * 2 + 3] - y0) - (xy[v * 2 + 1] - y0) * (xy[v * 2 + 2] - x0);
  turn = turn < 0 ? -1 : 1;
  let m = n;
  while (m > 3) {
    let best = -1, most = -Infinity;
    for (let k = 0; k < m; k++) {
      const a = at[k ? k - 1 : m - 1], b = at[k], c = at[k + 1 < m ? k + 1 : 0];
      const ax = xy[a * 2], ay = xy[a * 2 + 1], bx = xy[b * 2], by = xy[b * 2 + 1], cx = xy[c * 2], cy = xy[c * 2 + 1];
      const ear = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) * turn;
      if (ear < 0 || ear <= most) continue;
      let free = true;
      for (let q = 0; q < m; q++) {
        const v = at[q];
        if (v === a || v === b || v === c) continue;
        const x = xy[v * 2], y = xy[v * 2 + 1];
        if (((bx - ax) * (y - ay) - (by - ay) * (x - ax)) * turn > 0 && ((cx - bx) * (y - by) - (cy - by) * (x - bx)) * turn > 0
          && ((ax - cx) * (y - cy) - (ay - cy) * (x - cx)) * turn > 0) { free = false; break; }
      }
      if (!free) continue;
      best = k; most = ear;
      if (m === 4) break;
    }
    if (best < 0) best = 0;
    out[o++] = at[best ? best - 1 : m - 1]; out[o++] = at[best]; out[o++] = at[best + 1 < m ? best + 1 : 0];
    m--;
    for (let k = best; k < m; k++) at[k] = at[k + 1];
  }
  out[o++] = at[0]; out[o++] = at[1]; out[o++] = at[2];
  return o - from;
}

interface Piece { ring: Ring; form: number; gx: number; gy: number; z: number; r: number; mean: number }
/** The pieces of every measured building, record after record, in flat arrays: kept as objects they are a million that the collector must carry.
 *  Piece j: its form, `at` [gx, gy, z, r, mean] at j * 5, its corners vertex[j] .. vertex[j + 1] and roof triangles tri[j] .. tri[j + 1] (none
 *  for a building in one piece, which keeps its own). */
class Pieces {
  n = 0;
  form = new Uint8Array(0); at = new Float64Array(0); vertex = new Uint32Array(1); tri = new Uint32Array(1);
  xy = new Float32Array(0); wall = new Uint8Array(0); ears = new Uint16Array(0);
  constructor(pieces: number, vertices: number, private readonly ear: boolean) { this.hold(pieces, vertices); }
  private hold(pieces: number, vertices: number): void {
    const grown = <T extends TypedArray>(a: T, n: number): T => { const b = new (a.constructor as new (n: number) => T)(n); b.set(a as never); return b; };
    if (pieces > this.form.length) { this.form = grown(this.form, pieces); this.at = grown(this.at, pieces * 5); this.vertex = grown(this.vertex, pieces + 1); this.tri = grown(this.tri, pieces + 1); }
    if (vertices > this.wall.length) { this.xy = grown(this.xy, vertices * 2); this.wall = grown(this.wall, vertices); if (this.ear) this.ears = grown(this.ears, vertices * 3); }
  }
  /** `outline`: keep the piece's corners and its triangles. */
  add(p: Piece, outline: boolean): void {
    const j = this.n++, m = outline ? p.ring.w.length : 0, v = this.vertex[j];
    if (j >= this.form.length) this.hold(j * 2 + 2, 0);
    if (v + m > this.wall.length) this.hold(0, (v + m) * 2);
    this.form[j] = p.form;
    this.at[j * 5] = p.gx; this.at[j * 5 + 1] = p.gy; this.at[j * 5 + 2] = p.z; this.at[j * 5 + 3] = p.r; this.at[j * 5 + 4] = p.mean;
    const { xy, w } = p.ring;
    for (let k = 0; k < m; k++) { this.xy[(v + k) * 2] = xy[k * 2]; this.xy[(v + k) * 2 + 1] = xy[k * 2 + 1]; this.wall[v + k] = w[k]; }
    this.vertex[j + 1] = v + m;
    this.tri[j + 1] = this.tri[j] + (this.ear && outline ? earsInto(xy, m, this.ears, this.tri[j]) : 0);
  }
}

/** The bundle with its measured roofs cut into its outlines, or without them (`draw` false). `spend`: the bundle is not read again. */
export function measureRoofs(b: LayerData, draw = true, spend = false): Moved {
  const { roofRing, roofCode, ...plain } = b.arrays;
  if (!roofRing || !roofCode) return b;
  if (!draw) return { ...b, arrays: plain };
  const A = plain, n = b.count, si = A.startIndices as Uint32Array, pos = A.positions as Float32Array, height = A.height as Float32Array;
  const walls = A.walls as Uint8Array | undefined, cont = A.cont as Uint8Array | undefined;
  const code = roofCode as Uint8Array;
  let at = 0;
  const next = (): number => { let v = 0, m = 1; for (;;) { const c = code[at++]; v += (c & 127) * m; if (c < 128) return v; m *= 128; } };
  const zig = (): number => { const v = next(); return v % 2 ? -(v + 1) / 2 : v / 2; };

  const tri0 = A.triangles as Uint16Array | undefined, tn = A.triangleCount as Uint16Array | undefined;
  // the pieces of record k: from[k] .. from[k + 1]. # heuristic room: a piece and a half a building, five corners each (it grows)
  const nr = roofRing.length, got = new Pieces(Math.ceil(nr * 1.5), nr * 8, !!(tri0 && tn)), from = new Uint32Array(nr + 1);
  const moved = new Uint32Array(n);
  let rings = n, verts = si[n], cutN = 0, cutV = 0;
  // the building being cut: its axes, along the edge its cuts follow and across it (a point's places on them run from its first corner), its
  // least place on each, and its pieces so far
  let x0 = 0, y0 = 0, ax = 1, ay = 0, least0 = 0, least1 = 0;
  const out: Piece[] = [];
  const on = (a: number, x: number, y: number): number => (a ? (x - x0) * -ay + (y - y0) * ax : (x - x0) * ax + (y - y0) * ay);
  const node = (parts: Ring[], lo: number[], hi: number[]): void => {
    const t = next(), op = t % 8, val = Math.floor(t / 8) / 10;
    if (op > 4) {
      const a = op - 5, c = (a ? least1 : least0) + val, L: Ring[] = [], H: Ring[] = [];
      for (const p of parts) {
        const n = p.w.length, s = sides(n), ux = a ? -ay : ax, uy = a ? ax : ay;
        for (let v = 0; v < n; v++) s[v] = (p.xy[v * 2] - x0) * ux + (p.xy[v * 2 + 1] - y0) * uy - c;
        const [l, h] = cutAt(p, s, 0);
        for (const r of l) L.push(r);
        for (const r of h) H.push(r);
      }
      const h2 = [hi[0], hi[1]], l2 = [lo[0], lo[1]];
      h2[a] = l2[a] = c;
      node(L, lo, h2); node(H, l2, hi);
      return;
    }
    const a = (op + 1) % 2, s = op ? (op < 3 ? zig() : next()) / 100 : 0, ridge = op > 2 ? (lo[a] + hi[a]) / 2 + zig() / 10 : 0;
    for (const ring of parts) {
      if (ringArea(ring.xy) < MIN_PIECE_M2) continue;
      const p = on(a, ring.xy[0], ring.xy[1]);
      let z = val, r = 0, mean = val;
      if (op === 1 || op === 2) {
        const c = (lo[a] + hi[a]) / 2;
        z = val + s * (p - c);
        let q = 0;
        for (let v = 0; v < ring.w.length; v++) q += on(a, ring.xy[v * 2], ring.xy[v * 2 + 1]) / ring.w.length;
        mean = val + s * (q - c);
      } else if (op > 2) {
        r = s * (ridge - p);
        const g = Math.max(0, ridge - lo[a]), h = Math.max(0, hi[a] - ridge);
        mean = val - s * (g * g + h * h) / (2 * (g + h || 1));
      }
      out.push({ ring, form: op === 0 ? FORM.flat : op < 3 ? FORM.slope : FORM.gable, gx: s * (a ? -ay : ax), gy: s * (a ? ax : ay), z, r, mean: Math.max(1, mean) });
    }
  };
  for (let k = 0; k < nr; k++) {
    const i = roofRing[k], v0 = si[i], m = si[i + 1] - v0 - 1, edge = next();
    const ring: Ring = { xy: [], w: [] };
    for (let v = 0; v < m; v++) { ring.xy.push(pos[(v0 + v) * 2], pos[(v0 + v) * 2 + 1]); ring.w.push(walls ? walls[v0 + v] : 0); }
    const ex = pos[(v0 + edge + 1) * 2] - pos[(v0 + edge) * 2], ey = pos[(v0 + edge + 1) * 2 + 1] - pos[(v0 + edge) * 2 + 1], el = Math.hypot(ex, ey) || 1;
    ax = ex / el; ay = ey / el; x0 = pos[v0 * 2]; y0 = pos[v0 * 2 + 1];
    const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
    for (let v = 0; v < m; v++) for (let a = 0; a < 2; a++) { const q = on(a, ring.xy[v * 2], ring.xy[v * 2 + 1]); if (q < lo[a]) lo[a] = q; if (q > hi[a]) hi[a] = q; }
    least0 = lo[0]; least1 = lo[1]; out.length = 0;
    node([ring], lo, hi);
    for (const p of out) { got.add(p, out.length > 1); if (out.length > 1) verts += p.ring.w.length + 1; }
    from[k + 1] = got.n;
    if (out.length > 1) { cutN++; cutV += m + 1; rings += out.length - 1; verts -= m + 1; }
  }

  // each ring's place in the new bundle: a building's pieces in its own place, one after the other
  const src = new Uint32Array(rings), rec = new Int32Array(n).fill(-1);
  for (let k = 0; k < nr; k++) rec[roofRing[k]] = k;
  const starts = new Uint32Array(rings + 1), P = new Float32Array(verts * 2), W = walls ? new Uint8Array(verts) : undefined, roof = new Int16Array(rings * ROOF_N);
  const tri = tri0 && tn ? new Uint16Array(tri0.length + 3 * (verts - si[n]) + 3 * rings) : undefined, tcount = tri ? new Uint16Array(rings) : undefined;
  const H = new Float32Array(rings), C = new Uint8Array(rings);
  const wholes: Wholes = { of: new Uint32Array(cutN), from: new Uint32Array(cutN + 1), first: new Float32Array(cutN * 2), d: new Int16Array(cutV * 2) };
  let o = 0, v = 0, tq = 0, tp = 0, w = 0;
  for (let i = 0; i < n; i++) {
    moved[i] = o;
    const k = rec[i], p0 = k < 0 ? 0 : from[k], p1 = k < 0 ? 0 : from[k + 1], tc = tn ? tn[i] : 0;
    if (p1 - p0 < 2) {
      const a = si[i], b = si[i + 1];
      for (let j = a * 2, q = v * 2; j < b * 2; j++, q++) P[q] = pos[j];
      if (W) for (let j = a, q = v; j < b; j++, q++) W[q] = walls![j];
      if (tri) { for (let j = 0; j < tc; j++) tri[tp + j] = tri0![tq + j]; tp += tc; tcount![o] = tc; }
      if (W && k >= 0) for (let e = v; e < v + si[i + 1] - si[i]; e++) if (W[e] === PARTY) W[e] = STEP_CODE;
      v += si[i + 1] - si[i];
      put(i, p1 > p0 ? p0 : -1, 0);
    } else {
      const f = si[i] * 2;
      wholes.of[w] = o; wholes.first[w * 2] = pos[f]; wholes.first[w * 2 + 1] = pos[f + 1];
      for (let j = f; j < si[i + 1] * 2; j++) wholes.d[wholes.from[w] * 2 + j - f] = Math.round((pos[j] - pos[f + ((j - f) & 1)]) * 10);
      wholes.from[w + 1] = wholes.from[w] + si[i + 1] - si[i]; w++;
      let low = Infinity;
      for (let p = p0; p < p1; p++) low = Math.min(low, got.at[p * 5 + 4]);
      for (let p = p0; p < p1; p++) {
        const f = got.vertex[p], m = got.vertex[p + 1] - f, xy = got.xy;
        for (let j = f * 2, q = v * 2; j < (f + m) * 2; j++, q++) P[q] = xy[j];
        P[(v + m) * 2] = xy[f * 2]; P[(v + m) * 2 + 1] = xy[f * 2 + 1];
        // a wall along a cut: blank, or from the lower roof up where the step is tall
        const step = got.at[p * 5 + 4] - low >= STEP_WINDOWS_M ? Math.min(250, 4 + Math.ceil(low)) : STEP_CODE;
        if (W) for (let e = 0; e < m; e++) { const c = got.wall[f + e]; W[v + e] = c === PARTY ? STEP_CODE : c || step; }
        if (tri) { const a = got.tri[p], b = got.tri[p + 1]; for (let j = a; j < b; j++) tri[tp++] = got.ears[j]; tcount![o] = b - a; }
        v += m + 1;
        put(i, p, p === p0 ? 0 : 2);
      }
    }
    tq += tc;
  }
  /** Ring o: ring i of the bundle, with piece p of it (-1: none). */
  function put(i: number, p: number, part: number): void {
    src[o] = i; starts[o + 1] = v; C[o] = part || (cont ? cont[i] : 0); H[o] = p >= 0 ? got.at[p * 5 + 4] : height[i];
    if (p >= 0) {
      const q = o * ROOF_N, at = got.at, a = p * 5;
      roof[q] = Math.round(height[i] * 100); roof[q + 1] = got.form[p]; roof[q + 2] = Math.round(at[a] * 1000);
      roof[q + 3] = Math.round(at[a + 1] * 1000); roof[q + 4] = Math.round(at[a + 2] * 100); roof[q + 5] = Math.round(at[a + 3] * 100);
    }
    o++;
  }
  const arrays: Record<string, TypedArray> = {};
  for (const [key, a] of Object.entries(A)) {
    if (key === 'positions' || key === 'startIndices' || key === 'walls' || key === 'height' || key === 'cont' || key === 'triangles' || key === 'triangleCount') continue;
    arrays[key] = gathered(a, src, n);
    if (spend) letGo(a);
  }
  Object.assign(arrays, { positions: P, startIndices: starts, height: H, cont: C, roof: roof as unknown as TypedArray, ...(W ? { walls: W } : {}),
    ...(tri ? { triangles: tri.slice(0, tp), triangleCount: tcount } : {}) });
  letGo(tri, rec, src, got.at, got.xy, got.wall, got.ears);
  const replaces: BundleSize = { count: n, vertices: si[n] };
  if (spend) { letGo(...Object.values(b.arrays)); b.arrays = {}; b.count = 0; }
  return { count: rings, arrays, meta: { ...renumbered(b.meta, moved), wholes, replaces }, moved };
}

