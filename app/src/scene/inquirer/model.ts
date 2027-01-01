/**
 * The Inquirer Building (docs/design/landmarks.md, "Landmarks in detail"): the white stepped tower of 400 North Broad Street with its
 * four clocks, its belfry, and its dome, and the printing plant behind it, drawn in code. The masses are measured (inquirer.json); the
 * storeys are counted and spaced on photographs. # heuristic: every figure below that is not in inquirer.json.
 */
import { at, face, MAT, type Builder, type Face, type Mat, type P2, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { pane, rowsWall } from '../detail/storeys';
import spec from './inquirer.json';

const WHITE: RGB = [240, 241, 240], SHADE: RGB = [226, 228, 227], GREY: RGB = [184, 187, 187], PLANT: RGB = [208, 208, 202], ROOF: RGB = [200, 201, 199], IRON: RGB = [52, 50, 48], GOLD: RGB = [172, 138, 78], FOOT = -3;
const S = face(0), E = face(90), N = face(180), W = face(270);
type Q = readonly number[];
const walls = ([x0, y0, x1, y1]: Q): [Face, number, number, number][] => [[S, -y0, x0, x1], [E, x1, y0, y1], [N, y1, -x1, -x0], [W, -x0, -y1, -y0]];
const set = (b: Builder, color: RGB, f: () => void, mat: Mat = MAT.plain): void => b.with({ color, mat, ledge: [0, 0] }, f);
const deck = (b: Builder, [x0, y0, x1, y1]: Q, z: number, color: RGB = ROOF): void => set(b, color, () => b.poly([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]), MAT.roof);
/** A parapet's cap round a block, and the roof behind it. */
function top(b: Builder, q: Q, z: number, h = 0.9, color = WHITE, sides = [0, 1, 2, 3]): void {
  deck(b, q, z);
  walls(q).forEach(([f, d, s0, s1], i) => { if (sides.includes(i)) set(b, color, () => { b.box(f, s0 - 0.12, s1 + 0.12, d - 0.5, d + 0.14, z + h - 0.28, z + h, { bottom: true, back: true }); b.rect(f, s0, s1, d, z - 0.05, z + h - 0.28); b.poly([at(f, s1, d - 0.45, z), at(f, s0, d - 0.45, z), at(f, s0, d - 0.45, z + h - 0.28), at(f, s1, d - 0.45, z + h - 0.28)]); }); });
}
/** `n` windows across a group whose middle is `c`. */
const group = (c: number, n: number, w: number, pitch: number): [number, number, number][] => Array.from({ length: n }, (_, i) => { const m = c + (i - (n - 1) / 2) * pitch; return [m - w / 2, m + w / 2, 1]; });
/** A white wall of windows in groups: slim piers between the windows of a group from the lowest sill to over the highest head, and a
 *  figured frieze between plaques above. */
function front(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, rows: [number, number][], groups: number[], o: { n?: number; w?: number; pitch?: number; frieze?: number; blind?: number[] } = {}): void {
  const n = o.n ?? 4, w = o.w ?? 1.25, pitch = o.pitch ?? 2.12, spans = groups.flatMap((c, i) => o.blind?.includes(i) ? [] : group(c, n, w, pitch)), lo = rows[0][0], hi = rows[rows.length - 1][1];
  set(b, WHITE, () => rowsWall(b, f, d, s0, s1, z0, z1, rows, spans, { bars: 1, depth: 0.35, dark: true }));
  set(b, WHITE, () => { for (const c of groups) {
    for (let i = 1; i < n; i++) { const m = c + (i - n / 2) * pitch; b.box(f, m - 0.24, m + 0.24, d, d + 0.16, lo - 0.7, hi + 0.7, { top: true }); }
    for (const [, z] of rows.slice(0, -1)) b.with({ color: SHADE }, () => b.box(f, c - n * pitch / 2 + 0.3, c + n * pitch / 2 - 0.3, d, d + 0.05, z + 0.45, z + 0.95, { bottom: true }));
  } });
  if (o.frieze) {
    const a = hi + 0.95, e = o.frieze;
    set(b, SHADE, () => b.box(f, s0 + 2.2, s1 - 2.2, d, d + 0.05, a, e, { bottom: true }), MAT.carved);
    set(b, WHITE, () => { b.box(f, s0, s1, d, d + 0.14, a - 0.22, a, { bottom: true }); for (const s of [s0 + 1.1, s1 - 1.1]) { b.box(f, s - 0.55, s + 0.55, d, d + 0.12, a + 0.1, e - 0.1, { bottom: true }); b.with({ color: [204, 206, 204] }, () => b.box(f, s - 0.28, s + 0.28, d + 0.12, d + 0.3, a + 0.25, e - 0.25, { bottom: true, ti: 0.08 })); } });
  }
}
/** The base: a grey ground storey of tall openings, and four storeys of windows over it. */
function base(b: Builder): void {
  const q = spec.base, g = 7.3, rows: [number, number][] = [[8.1, 10.5], [12.2, 14.7], [16.3, 18.8], [20.3, 22.4]], ew = [-19.2, -10.7, -2.2, 6.3, 14.8, 23.2];
  walls(q).forEach(([f, d, s0, s1], i) => {
    const cs = i === 0 ? [-10.4, 0, 10.4] : i === 2 ? [-10.4, 0.4, 11] : i === 1 ? ew : ew.map(v => -v);
    if (i === 3) return;   // against the plant
    front(b, f, d, s0, s1, g, q[4] + 0.6, rows, cs, { w: 1.35, pitch: 1.95, frieze: 24.3 });
    set(b, GREY, () => { const spans = cs.map((c): [number, number, number] => [c - 3.1, c + 3.1, 4]); rowsWall(b, f, d + 0.12, s0 - 0.12, s1 + 0.12, FOOT, g, [[0.5, 5.6]], spans, { bars: 2, depth: 0.7, dark: true }); b.box(f, s0 - 0.12, s1 + 0.12, d, d + 0.3, g - 0.35, g, { bottom: true }); });
    set(b, WHITE, () => b.box(f, s0, s1, d, d + 0.12, 15.35, 15.75, { bottom: true }));
  });
  // Broad Street's door, in the middle bay
  set(b, WHITE, () => { b.box(E, 2.2, 10.4, q[2], q[2] + 0.45, FOOT, 7.2, { bottom: true }); }); set(b, IRON, () => b.box(E, 4.2, 8.4, q[2] + 0.45, q[2] + 0.5, 0, 5.4), MAT.dark); set(b, [176, 150, 92], () => { for (const s of [4.2, 5.6, 7, 8.4]) b.box(E, s - 0.07, s + 0.07, q[2] + 0.5, q[2] + 0.58, 0, 5.4); b.box(E, 4.2, 8.4, q[2] + 0.5, q[2] + 0.58, 3, 3.2); });
  top(b, q, q[4], 0.8, WHITE, [0, 1, 2]);
}
/** The middle: corners of five storeys, and on each side a bay that goes two storeys higher. */
function middle(b: Builder): void {
  const q = spec.mid, [ax0, ax1, ay0, ay1, az] = spec.arms, rows = [27.3, 31.0, 34.7, 38.3, 41.9].map((z): [number, number] => [z, z + 1.95]), more = [...rows, [45.6, 47.55], [49.1, 51.05]] as [number, number][], out = 0.35;
  for (const [f, d, s0, s1] of walls(q)) {
    const ns = f === S || f === N, m = f === N || f === W ? -1 : 1, lo = m > 0 ? (ns ? ax0 : ay0) : -(ns ? ax1 : ay1), hi = m > 0 ? (ns ? ax1 : ay1) : -(ns ? ax0 : ay0), z0 = 24.6;
    front(b, f, d, s0, lo, z0, q[4] + 0.6, rows, [(s0 + lo) / 2 + 0.25], { frieze: 46.4, n: ns ? 4 : 3, pitch: ns ? 2.05 : 2.05 }); front(b, f, d, hi, s1, z0, q[4] + 0.6, rows, [(s1 + hi) / 2 - 0.25], { frieze: 46.4, n: ns ? 4 : 3, pitch: 2.05 });
    front(b, f, d + out, lo, hi, z0, az + 0.6, more, [(lo + hi) / 2], { frieze: 53.7 });
    set(b, WHITE, () => { for (const [s, k] of [[lo, -1], [hi, 1]] as const) { const side = face((Math.atan2(f.sy, f.sx) * 180 / Math.PI + 90 * k + 360) % 360, ...(at(f, s, d + out, 0).slice(0, 2) as P2)); if (k > 0) b.rect(side, 0, out + (ns ? 9 : 8.2), 0, z0, az + 0.6); else b.rect(side, -(out + (ns ? 9 : 8.2)), 0, 0, z0, az + 0.6); } });
    // a round boss over each window at the belt between the fifth and sixth rows
    set(b, SHADE, () => { for (const [a, e] of group((lo + hi) / 2, 4, 1.25, 2.12)) { const c = (a + e) / 2, r = 0.42; b.extrude(f, Array.from({ length: 10 }, (_, i): P2 => [c + r * Math.cos(i * Math.PI / 5), 44.75 + r * Math.sin(i * Math.PI / 5)]), d + out, d + out + 0.12); } });
  }
  const tile: RGB = [178, 132, 112];
  for (const [i, c] of [[q[0], q[1], ax0, ay0], [ax1, q[1], q[2], ay0], [q[0], ay1, ax0, q[3]], [ax1, ay1, q[2], q[3]]].entries()) deck(b, c, q[4], i < 2 ? tile : ROOF);
  for (const [f, d, s0, s1] of walls(q)) set(b, WHITE, () => b.box(f, s0 - 0.12, s1 + 0.12, d - 0.45, d + 0.14, q[4] + 0.6, q[4] + 0.95, { bottom: true, back: true }));
  for (const r of [[ax0, q[1] - out, ax1, q[3] + out], [q[0] - out, ay0, q[2] + out, ay1]]) top(b, r, az, 0.95);
}
const ring = (cz: number, r: number, n = 36): P2[] => Array.from({ length: n + 1 }, (_, i) => [-r * Math.cos(2 * Math.PI * i / n), cz + r * Math.sin(2 * Math.PI * i / n)]);
/** The square tower with a clock on each side, on a block with an urn at each corner. */
function shaft(b: Builder): void {
  const [h, z0] = spec.step, [t, z1] = spec.shaft, q: Q = [-h, -h, h, h], cz = 76.6, R = 2.65, sp = group(0, 4, 1.12, 1.98);
  for (const [f, d, s0, s1] of walls(q)) set(b, WHITE, () => { b.rect(f, s0, s1, d, 50, z0 + 0.6); b.box(f, s0 - 0.1, s1 + 0.1, d, d + 0.14, z0 - 1.9, z0 - 1.65, { bottom: true }); });
  top(b, q, z0, 0.95);
  for (const x of [-1, 1]) for (const y of [-1, 1]) { const [u, zt] = spec.urns, X = x * u, Y = y * u, z = z0 + 0.95;
    set(b, WHITE, () => { b.box(S, X - 1.15, X + 1.15, -Y - 1.15, -Y + 1.15, 56, z + 0.55, { back: true }); b.stack(X, Y, 8, [[0.85, z + 0.55], [0.85, z + 0.85], [0.52, z + 0.95], [0.78, zt - 1.35], [0.95, zt - 1.25], [0.95, zt - 1.05]]); b.lathe(X, Y, [[0.55, zt - 1.05], [1.0, zt - 0.65], [1.25, zt - 0.2], [1.3, zt], [1.1, zt], [0.3, zt - 0.4]], 16); });
  }
  for (const [f, d, s0, s1] of walls([-t, -t, t, t])) {
    const rows: [number, number][] = [[57.6, 59.6], [61.5, 63.5], [65.5, 67.5]];
    set(b, WHITE, () => {
      rowsWall(b, f, d, s0, s1, 56, 69.2, rows, sp, { bars: 1, depth: 0.35, dark: true });
      b.wall(f, d, s0, s1, 69.2, 80, sp.map(([a, e]) => ({ c: (a + e) / 2, w: e - a, z0: 69.3, z1: 71.3, rise: 0.56, depth: 0.35, fill: 'open' as const })));
      b.rect(f, s0, s1, d, 80, z1);
      for (let i = 1; i < 4; i++) { const m = (i - 2) * 1.98; b.box(f, m - 0.2, m + 0.2, d, d + 0.14, 56.6, 72.6); }
      for (const s of [s0, s1 - 2]) { b.box(f, s, s + 2, d, d + 0.12, 73.9, z1); b.box(f, s + 0.5, s + 1.5, d + 0.12, d + 0.24, 80.1, 81.4, { bottom: true, ti: 0.05 }); }
      b.box(f, s0 - 0.08, s1 + 0.08, d, d + 0.2, 73.4, 73.6, { bottom: true }); b.box(f, s0 - 0.08, s1 + 0.08, d, d + 0.16, 73.0, 73.15, { bottom: true });
      b.box(f, s0 - 0.22, s1 + 0.22, d - 0.6, d + 0.3, z1 - 0.3, z1, { bottom: true });
    });
    for (const [a, e] of sp) set(b, WHITE, () => { b.lathe(...(at(f, (a + e) / 2, d + 0.1, 0).slice(0, 2) as P2), [[0.02, 72.3], [0.3, 72.45], [0.32, 72.7], [0.02, 72.95]], 8); });
    for (const [a, e] of sp) { pane(b, f, d + 0.03, a, e, 69.3, 71.9, { lights: 1, bars: 1, depth: 0.36, dark: true }); }
    set(b, SHADE, () => { b.box(f, s0 + 2, s1 - 2, d, d + 0.06, 80.2, 81.5, { bottom: true }); b.box(f, s0 + 2.1, s1 - 2.1, d, d + 0.03, 73.8, 79.9); }, MAT.carved);
    // the dial, in its dark ring and its white one
    set(b, [196, 204, 200], () => { const c = ring(cz, R); for (let i = 0; i + 1 < c.length; i++) b.poly([at(f, 0, d + 0.12, cz), at(f, c[i + 1][0], d + 0.12, c[i + 1][1]), at(f, c[i][0], d + 0.12, c[i][1])], [[0, 0], [c[i + 1][0] / R, (c[i + 1][1] - cz) / R], [c[i][0] / R, (c[i][1] - cz) / R]]); }, MAT.clock);
    set(b, IRON, () => b.band(f, ring(cz, R), ring(cz, R + 0.17), d, d + 0.26)); set(b, WHITE, () => b.band(f, ring(cz, R + 0.17), ring(cz, R + 0.5), d, d + 0.3));
  }
}
/** The belfry, the drum, the dome, and the lantern with its spire. */
function crown(b: Builder): void {
  const [t, z1] = spec.shaft, [cw, cz, ct] = spec.corner, [r, zb] = spec.belfry, m = zb - 1.3;
  deck(b, [-t, -t, t, t], z1);
  for (const x of [-1, 1]) for (const y of [-1, 1]) { const X = x * (t - cw), Y = y * (t - cw); set(b, WHITE, () => { b.box(S, X - cw, X + cw, -Y - cw, -Y + cw, z1 - 0.1, cz, { back: true }); b.lathe(X, Y, [[cw - 0.08, cz], [cw - 0.1, cz + 0.3], [cw * 0.72, cz + 0.85], [0.35, ct + 0.05], [0.02, ct + 0.1]], 14, [1, 1], 0, true); }); }
  set(b, WHITE, () => { b.stack(0, 0, 8, [[r, z1], [r, 84.4], [r + 0.15, 84.4], [r + 0.15, 84.7], [2.9, 84.7]]); });
  set(b, [58, 58, 60], () => b.stack(0, 0, 8, [[r - 1.0, 84.7], [r - 1.0, m]]), MAT.dark);
  const half = r * Math.tan(Math.PI / 8);
  for (let i = 0; i < 8; i++) { const f = face(i * 45);
    set(b, WHITE, () => {
      for (const s of [-half, half - 0.42]) b.box(f, s, s + 0.42, r - 0.7, r, 84.7, m);
      b.rect(f, -half, half, r - 0.02, m - 0.35, m);
      for (const s of [-0.62, 0.62]) { const [x, y] = at(f, s, r - 0.3, 0); b.lathe(x, y, [[0.3, 84.7], [0.24, 84.95], [0.2, m - 0.75], [0.3, m - 0.4], [0.3, m - 0.35]], 8); }
      b.box(f, -0.9, 0.9, r - 0.6, r + 0.02, 84.7, 85.0);
    });
    const [px, py] = at(f, half, r, 0); set(b, WHITE, () => b.lathe(px * 0.97, py * 0.97, [[0.22, zb - 0.1], [0.26, zb + 0.25], [0.02, zb + 0.7]], 6));   // a small ornament at each corner
  }
  set(b, WHITE, () => { b.stack(0, 0, 8, [[r, m], [r + 0.05, m + 0.35], [r + 0.4, m + 0.5], [r + 0.4, m + 0.68], [r + 0.08, m + 0.75], [r + 0.08, zb], [r - 0.3, zb], [r - 0.3, zb - 0.5], [3.2, zb - 0.5]]); b.lathe(0, 0, [[3.4, zb - 0.5], [3.4, zb + 1.0], [3.6, zb + 1.1], [3.6, zb + 1.35], [3.1, zb + 1.5]], 28); });
  set(b, WHITE, () => { for (let i = 0; i < 28; i++) { const a = i * Math.PI / 14; b.box(face(a * 180 / Math.PI), -0.17, 0.17, 3.2, 3.6, zb + 1.35, zb + 1.8, { ti: 0.05, back: true }); } });
  const D = spec.dome as P2[]; set(b, GOLD, () => b.lathe(0, 0, D, 28, [1, 1], 0, true), MAT.copper);
  const z = D[D.length - 1][1]; set(b, IRON, () => {
    b.lathe(0, 0, [[0.9, z - 0.15], [0.95, z + 0.2], [0.7, z + 0.35]], 12); b.lathe(0, 0, [[0.36, z + 0.3], [0.36, z + 1.9]], 8); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; b.lathe(0.66 * Math.cos(a), 0.66 * Math.sin(a), [[0.09, z + 0.3], [0.09, z + 1.9]], 5); }
    b.lathe(0, 0, [[0.98, z + 1.9], [0.98, z + 2.05], [0.6, z + 2.4], [0.24, z + 3.1], [0.12, z + 3.5], [0.28, z + 3.8], [0.1, z + 4.1], [0.07, z + 5.2], [0.2, z + 5.35], [0.05, z + 5.55], [0.03, z + 6.6]], 10);
    b.box(S, -0.45, 0.45, -0.03, 0.03, z + 5.9, z + 6.0, { bottom: true, back: true });
  }, MAT.metal);
}
/** The printing plant behind: grey-white walls with plain windows, saw-tooth roofs, and the lift tower. */
function plant(b: Builder): void {
  const P = spec.plant as Q[], rows: [number, number][] = [[1.6, 4.0], [7.4, 10.2], [12.2, 14.9], [16.3, 18.6]], tall = [...rows.slice(0, 3), [16.6, 19.4]] as [number, number][];
  const run = (f: Face, d: number, s0: number, s1: number, z1: number, rs = rows): void => { const n = Math.max(1, Math.round((s1 - s0) / 7.2)), p = (s1 - s0) / n; set(b, PLANT, () => { rowsWall(b, f, d, s0, s1, FOOT, z1 + 0.6, rs, Array.from({ length: n }, (_, i) => group(s0 + p * (i + 0.5), 3, 1.3, 1.95)).flat(), { bars: 1, depth: 0.3, dark: true }); for (let i = 0; i <= n; i++) { const s = Math.min(s1 - 0.5, Math.max(s0 + 0.5, s0 + p * i)); b.box(f, s - 0.5, s + 0.5, d, d + 0.16, FOOT, z1 - 1.2); } b.box(f, s0, s1, d, d + 0.16, z1 + 0.35, z1 + 0.6, { bottom: true }); b.box(f, s0, s1, d, d + 0.12, z1 - 1.3, z1 - 1.1, { bottom: true }); }); };
  const [A, B, C, , , L, M] = P; run(S, -A[1], A[0], A[2], A[4], tall); run(S, -C[1], C[0], C[2], C[4]); run(S, -L[1], L[0], L[2], L[4]); run(W, -L[0], -L[3], -L[1], L[4]); run(N, L[3], -M[2], -L[0], L[4]); run(N, B[3], -B[2], -M[2], B[4], tall);
  for (const q of P) deck(b, q, q[4]);
  // the walls between a high roof and a lower one
  set(b, PLANT, () => {
    b.rect(W, -A[3], -A[1], -A[0], 20, 25); b.rect(N, -A[2], -A[0], A[3], 20, 25); b.rect(W, -B[3], -B[1], -B[0], 20, 25); b.rect(S, C[0], C[2], -C[3], 20, 25); b.rect(E, C[1], C[3], A[2], 20, 25); b.rect(E, B[3], M[3], M[2], FOOT, M[4] + 0.6);
    b.box(W, -P[4][3], -P[4][1], -P[4][2], -P[4][0], 20, P[4][4]);
  });
  set(b, WHITE, () => { const q = spec.base; b.rect(W, -C[3], -q[1], -q[0], 19, q[4] + 0.6); });   // the base's own west wall over the lower roof
  const { x: [x0, x1], rows: R, z: [lo, hi] } = spec.saws; for (const [y0, y1] of R) { set(b, ROOF, () => b.poly([[x0, y0, lo], [x1, y0, lo], [x1, y1, hi], [x0, y1, hi]]), MAT.roof); set(b, [104, 114, 120], () => b.rect(N, -x1, -x0, y1, lo, hi), MAT.louver); set(b, PLANT, () => { b.poly([[x0, y1, lo], [x0, y0, lo], [x0, y1, hi]]); b.poly([[x1, y0, lo], [x1, y1, lo], [x1, y1, hi]]); }); }
  for (const q of spec.sheds as Q[]) { const big = q[4] > 35; for (const [f, d, s0, s1] of walls(q)) set(b, big ? WHITE : [196, 198, 196], () => b.rect(f, s0, s1, d, 19.5, q[4]), big ? MAT.plain : MAT.louver); if (big) top(b, q, q[4] - 0.7, 0.7); else deck(b, q, q[4]); }
}
export const INQUIRER_NEAR: NearModel = {
  id: 'inquirer-near', place: spec.place, square: [-106, -26, 20, 34], reach: 112, height: 106, stands: [8, -26], sunk: true, over: 1.5, near: 6000, make: 8000,
  boxes: () => { const q = spec.base, m = spec.mid, [ax0, ax1, ay0, ay1, az] = spec.arms, h = spec.step, t = spec.shaft; return [[q[0] + 0.5, q[1] + 0.5, q[2] - 0.5, q[3] - 0.5, 24.2], [m[0] + 0.5, m[1] + 0.5, m[2] - 0.5, m[3] - 0.5, 45.8], [ax0 + 0.5, m[1] + 0.5, ax1 - 0.5, m[3] - 0.5, az - 0.5], [m[0] + 0.5, ay0 + 0.5, m[2] - 0.5, ay1 - 0.5, az - 0.5],
    [-h[0] + 0.4, -h[0] + 0.4, h[0] - 0.4, h[0] - 0.4, h[1] - 0.4], [-t[0] + 0.5, -t[0] + 0.5, t[0] - 0.5, t[0] - 0.5, t[1] - 0.5], [-3.6, -3.6, 3.6, 3.6, 90], [-2.2, -2.2, 2.2, 2.2, 95], ...(spec.plant as Q[]).map(p => [p[0] + 0.5, p[1] + 0.3, p[2] - 0.5, p[3] - 0.3, p[4] - 0.5]), [...spec.sheds[0].slice(0, 4), 37]]; },
  steps: b => [() => base(b), () => middle(b), () => shaft(b), () => crown(b), () => plant(b)],
};
