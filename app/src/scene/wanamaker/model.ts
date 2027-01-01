/**
 * The Wanamaker Building in detail (detail/near.ts): a limestone palazzo filling its block, with two storeys of shop windows between giant
 * piers, seven storeys of paired windows whose top row is half-round, a tall arcade, and a deep bracketed cornice. The cornice's
 * edge, the roofs, the glass over the light court, and the plant on the roof are the City's 2025 LiDAR (wanamaker.json); the bays and
 * the storeys follow photographs and are illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './wanamaker.json';
import { arcPoints, at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { doric, slab } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, plateWith, sides } from '../detail/order';
import { rowsWall, sheet, sheetRect } from '../detail/storeys';

const [CX, CY, CZ] = spec.cornice, [WX, WY] = spec.walls, RZ = spec.roof;
const STONE: RGB = [196, 188, 173], PALE: RGB = [205, 198, 184], GRANITE: RGB = [178, 174, 166], GREEN: RGB = [44, 66, 58], RED: RGB = [168, 46, 38], ROOF: RGB = [150, 147, 141], WHITE: RGB = [206, 206, 201], PLANT: RGB = [172, 170, 164], PENT: RGB = [178, 162, 140], GLASS: RGB = [104, 124, 130], DARK: RGB = [40, 42, 44];
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
// # heuristic: the storeys' levels, read on the photographs against the measured cornice, and the bays, counted on them (one window, then
// 19 or 9 pairs, then one window) and spread evenly
const FOOT = -2.2, BASE = 15.2, BELT = 17.7, SHAFT = 54.9, ARCADE = 56.1, FRIEZE = 69.0, END = 7.0, WIN = 1.95, OFF = 1.6, PIER = 2.3;
const ROWS = [20.0, 24.8, 29.6, 34.4, 39.2, 44.0].map((z): [number, number] => [z - 1.55, z + 1.55]), LUNE = 47.3, LR = 2.45;
interface Side { f: Face; d: number; half: number; n: number }
const SIDES: Side[] = [{ f: face(0), d: WY, half: WX, n: 9 }, { f: face(90), d: WX, half: WY, n: 19 }, { f: face(180), d: WY, half: WX, n: 9 }, { f: face(270), d: WX, half: WY, n: 19 }];
const middles = ({ half, n }: Side) => { const p = (2 * half - 2 * END) / n; return Array.from({ length: n }, (_, i) => -half + END + (i + 0.5) * p); };

/** A metal sash in an opening: its glass set back, a frame round it, and bars. */
function light(b: Builder, f: Face, d: number, o: Opening, up: number, across: number): void {
  const e = d - (o.depth ?? 0.3) + 0.02, top = arcPoints(o), l = o.c - o.w / 2, r = o.c + o.w / 2, h = o.z1 + (o.rise ?? 0), t = 0.12;
  sheet(b, f, e, [[l, o.z0], [r, o.z0], ...[...top].reverse()]);
  set(b, GREEN, () => {
    if (o.rise) b.band(f, [[l + t, o.z0], ...arcPoints(o, 10, -t), [r - t, o.z0]], [[l, o.z0], ...top, [r, o.z0]], e, e + 0.1); else for (const [a, c] of [[l, l + t], [r - t, r]]) b.box(f, a, c, e, e + 0.1, o.z0, o.z1);
    b.box(f, l, r, e, e + 0.1, o.z0, o.z0 + t); for (let i = 1; i < up; i++) { const z = o.z0 + (h - o.z0) * i / up; if (z < o.z1 + 0.1) b.box(f, l, r, e, e + 0.07, z - 0.05, z + 0.05, { bottom: true }); }
    const y = (s: number) => { for (let i = 0; i + 1 < top.length; i++) if (s >= top[i][0] && s <= top[i + 1][0]) { const q = (s - top[i][0]) / (top[i + 1][0] - top[i][0] || 1); return top[i][1] + (top[i + 1][1] - top[i][1]) * q; } return o.z1; };
    for (let i = 1; i < across; i++) { const s = l + o.w * i / across; b.box(f, s - 0.045, s + 0.045, e, e + 0.07, o.z0, y(s) - 0.02, { top: false }); }
  });
}
/** The long stones round an arch, as lines cut between them. */
function voussoirs(b: Builder, f: Face, d: number, c: number, z: number, r0: number, r1: number, n: number): void {
  const ring = (r: number): P2[] => Array.from({ length: n + 1 }, (_, i) => [c - r * Math.cos(i * Math.PI / n), z + r * Math.sin(i * Math.PI / n)]), a = ring(r0), e = ring(r1);
  for (let i = 0; i < n; i++) b.with({ color: i % 2 ? STONE : PALE, mat: MAT.plain, ao: i % 2 ? 0.93 : 1 }, () => b.poly([a[i], a[i + 1], e[i + 1], e[i]].map(q => at(f, q[0], d + 0.03, q[1]))));
}
function base(b: Builder, q: Side): void {
  const { f, d, half, n } = q, cs = middles(q), p = (2 * half - 2 * END) / n, ends = [-1, 1].map(e => e * (half - 2.1 - (END - 2.1 - PIER / 2) / 2)), mid = (n - 1) / 2, door = (i: number) => Math.abs(i - mid) <= 1, w = p - PIER, back = d - 0.75;
  // the shop fronts and the storey over them, between the piers
  const bay = (c: number, w: number) => {
    set(b, GREEN, () => { b.rect(f, c - w / 2, c + w / 2, back, FOOT, 8.7); });
    for (let i = 0; i < 3; i++) { const l = w / 3, a = c - w / 2 + i * l + 0.1; sheetRect(b, f, back + 0.03, a, a + l - 0.2, 0.7, 5.2); sheetRect(b, f, back + 0.03, a, a + l - 0.2, 6.3, 8.5); }
    set(b, GREEN, () => { b.box(f, c - w / 2, c + w / 2, back, back + 0.25, 5.3, 6.2, { bottom: true }); b.box(f, c - w / 2, c + w / 2, back, back + 0.2, FOOT, 0.65); });
    set(b, STONE, () => { b.rect(f, c - w / 2, c + w / 2, d - 0.35, 8.7, 10.9); b.poly([at(f, c - w / 2, back, 8.7), at(f, c + w / 2, back, 8.7), at(f, c + w / 2, d - 0.35, 8.7), at(f, c - w / 2, d - 0.35, 8.7)]); b.box(f, c - w / 2, c + w / 2, back, d - 0.2, 10.75, 10.95, { bottom: true }); });
    set(b, GREEN, () => { b.rect(f, c - w / 2, c + w / 2, back, 10.9, BASE); for (const e of [-1, 0, 1]) b.box(f, c + e * w / 6 * 1.9 - 0.07, c + e * w / 6 * 1.9 + 0.07, back, back + 0.12, 10.95, BASE, { top: false }); b.box(f, c - w / 2, c + w / 2, back, back + 0.12, 13.6, 13.75, { bottom: true }); });
    for (let i = 0; i < 2; i++) { const a = c - w / 2 + i * w / 2 + 0.1; sheetRect(b, f, back + 0.03, a, a + w / 2 - 0.2, 11.05, 13.6); sheetRect(b, f, back + 0.03, a, a + w / 2 - 0.2, 13.75, BASE - 0.1); }
  };
  cs.forEach((c, i) => { if (!door(i)) bay(c, w); }); for (const c of ends) bay(c, END - 2.1 - PIER / 2);
  // the red boards at the corners' shop windows
  set(b, RED, () => { for (const [i, c] of cs.entries()) if (i < 2 || i > n - 3) b.band(f, [[c - 1.4, 0.8], [c - 1.4, 2.5], [c + 1.4, 2.5], [c + 1.4, 0.8]], [[c - 1.9, 0.8], [c - 1.9, 3.0], [c + 1.9, 3.0], [c + 1.9, 0.8]], back + 0.04, back + 0.2); });
  // the way in: a porch behind four Doric columns
  const g0 = cs[mid - 1] - p / 2, g1 = cs[mid + 1] + p / 2, deep = d - 3.2;
  set(b, GREEN, () => b.rect(f, g0, g1, deep, 0, BASE)); for (let i = 0; i < 9; i++) { const l = (g1 - g0 - 1) / 9, a = g0 + 0.5 + i * l; for (const [z0, z1] of [[0.4, 4.2], [4.6, 8.4], [9.2, 14.6]]) sheetRect(b, f, deep + 0.03, a + 0.12, a + l - 0.12, z0, z1); }
  b.with({ color: STONE, mat: MAT.plain, ao: 0.7 }, () => { b.poly([at(f, g0, deep, BASE), at(f, g1, deep, BASE), at(f, g1, d, BASE), at(f, g0, d, BASE)]); });
  set(b, GRANITE, () => b.box(f, g0, g1, deep, d + 0.3, FOOT, 0.35));
  // the piers, and the columns before the porch
  const piers = [-half + 1.05, ...Array.from({ length: n + 1 }, (_, i) => -half + END + i * p), half - 1.05];
  piers.forEach((s, i) => {
    const inner = i - 1 === mid || i - 1 === mid + 1, pw = i === 0 || i === piers.length - 1 ? 2.1 : PIER, s0 = i === 0 ? -half : s - pw / 2, s1 = i === piers.length - 1 ? half : s + pw / 2;
    if (inner) { set(b, STONE, () => { doric(b, f, s, d - 0.95, 0.35, BASE, 0.98); }); return; }
    const out = d + 0.12; set(b, STONE, () => { b.box(f, s0, s1, deep, out, FOOT, BASE, { top: false }); }, MAT.rustic);
    set(b, PALE, () => { b.box(f, s0 - 0.12, s1 + 0.12, d - 0.5, out + 0.14, BASE - 0.9, BASE - 0.65, { bottom: true }); b.box(f, s0 - 0.05, s1 + 0.05, d - 0.5, out + 0.06, BASE - 0.65, BASE - 0.4); b.box(f, s0 - 0.2, s1 + 0.2, d - 0.5, out + 0.24, BASE - 0.4, BASE, { bottom: true }); });
    set(b, GRANITE, () => b.box(f, s0 - 0.08, s1 + 0.08, d - 0.5, out + 0.1, FOOT, 0.9));
  });
  set(b, STONE, () => { b.rect(f, -half, half, d + 0.12, BASE, BELT); b.poly([at(f, -half, d - 0.8, BASE), at(f, half, d - 0.8, BASE), at(f, half, d + 0.12, BASE), at(f, -half, d + 0.12, BASE)]); });
}
/** Seven storeys of paired windows, the seventh a half-round under long stones, and one window at each end. */
function shaft(b: Builder, q: Side): void {
  const { f, d, half } = q, cs = middles(q), e = half - END / 2, H = WIN / 2, sp = [...[-e, e], ...cs.flatMap(c => [c - OFF, c + OFF])].sort((p, r) => p - r).map((c): [number, number, number] => [c - H, c + H, 2]);
  set(b, STONE, () => {
    rowsWall(b, f, d, -half, half, BELT, 46.6, ROWS, sp, { bars: 2, depth: 0.38, dark: true });
    b.wall(f, d, -half, half, 46.6, SHAFT, [{ c: -e, w: WIN, z0: 47.4, z1: 50.5, depth: 0.38, fill: 'open' }, ...cs.map((c): Opening => ({ c, w: 2 * LR, z0: LUNE, z1: LUNE + 0.35, rise: LR, depth: 0.45, fill: 'open' })), { c: e, w: WIN, z0: 47.4, z1: 50.5, depth: 0.38, fill: 'open' }]);
  }, MAT.rustic);
  for (const c of cs) { light(b, f, d, { c, w: 2 * LR, z0: LUNE, z1: LUNE + 0.35, rise: LR, depth: 0.45 }, 3, 4); voussoirs(b, f, d, c, LUNE + 0.35, LR, LR + 0.95, 21); }
  set(b, PALE, () => { for (const c of cs) b.box(f, c - LR - 0.12, c + LR + 0.12, d - 0.44, d + 0.1, LUNE - 0.26, LUNE + 0.01, { bottom: true }); for (const c of [-e, e]) b.box(f, c - H - 0.1, c + H + 0.1, d - 0.37, d + 0.09, 47.16, 47.41, { bottom: true }); });
  for (const c of [-e, e]) light(b, f, d, { c, w: WIN, z0: 47.4, z1: 50.5, depth: 0.38 }, 2, 2);
  // green frames in the pairs, and their sills
  set(b, GREEN, () => { for (const [s0, s1] of sp) for (const [z0, z1] of ROWS) { const y = d - 0.37; b.box(f, s0, s0 + 0.1, y, y + 0.08, z0, z1, { top: false }); b.box(f, s1 - 0.1, s1, y, y + 0.08, z0, z1, { top: false }); b.box(f, s0, s1, y, y + 0.1, z1 - 0.12, z1, { bottom: true, top: false }); b.box(f, s0, s1, y, y + 0.08, (z0 + z1) / 2 - 0.05, (z0 + z1) / 2 + 0.05); } });
  set(b, PALE, () => { for (const c of cs) for (const [z0] of ROWS) b.box(f, c - OFF - H - 0.1, c + OFF + H + 0.1, d, d + 0.09, z0 - 0.24, z0, { bottom: true }); });
}
/** The arcade: pairs of tall arches with a small column between them, each pair under one ring of long stones. */
function arcade(b: Builder, q: Side): void {
  const { f, d, half } = q, cs = middles(q), e = half - END / 2, z0 = 57.0, z1 = 62.4, off = 1.32, w = 1.9, up = (c: number): Opening => ({ c, w, z0, z1, rise: w / 2, depth: 0.55, fill: 'open' }), one = (c: number): Opening => ({ c, w: WIN, z0: 61.0, z1: 63.0, rise: WIN / 2, depth: 0.4, fill: 'open' }), low = (c: number): Opening => ({ c, w: WIN, z0: 57.0, z1: 59.4, depth: 0.4, fill: 'open' });
  const pairs = cs.flatMap(c => [up(c - off), up(c + off)]);
  set(b, STONE, () => { b.rect(f, -half, half, d, SHAFT, z0); b.wall(f, d, -half + END, half - END, z0, FRIEZE, pairs); for (const s of [-1, 1]) { const [a, c] = s < 0 ? [-half, -half + END] : [half - END, half]; b.wall(f, d, a, c, z0, 60.2, [low(s * e)]); b.wall(f, d, a, c, 60.2, FRIEZE, [one(s * e)]); } }, MAT.ashlar);
  for (const o of pairs) { light(b, f, d, o, 5, 2); set(b, GREEN, () => b.box(f, o.c - w / 2, o.c + w / 2, d - 0.53, d - 0.36, 59.5, 60.7, { bottom: true })); }
  set(b, PALE, () => { for (const o of [...pairs, one(e), one(-e), low(e), low(-e)]) b.box(f, o.c - o.w / 2 - 0.08, o.c + o.w / 2 + 0.08, d - 0.54, d + 0.1, o.z0 - 0.22, o.z0 + 0.01, { bottom: true }); });
  for (const s of [-1, 1]) { light(b, f, d, one(s * e), 2, 2); light(b, f, d, low(s * e), 2, 2); voussoirs(b, f, d, s * e, 63.0, WIN / 2, WIN / 2 + 0.9, 13); }
  for (const c of cs) {
    voussoirs(b, f, d, c, z1, off + w / 2 + 0.12, off + w / 2 + 1.12, 21); const [x, y] = at(f, c, d + 0.02, 0);
    set(b, PALE, () => { b.lathe(x, y, [[0.36, z0], [0.36, z0 + 0.25], [0.27, z0 + 0.4], [0.24, z1 - 0.65], [0.38, z1 - 0.2]], 10); b.box(f, c - 0.42, c + 0.42, d - 0.3, d + 0.42, z1 - 0.2, z1 + 0.02, { bottom: true }); b.extrude(f, [[c - 0.28, z1 + off + w / 2 + 0.1], [c + 0.28, z1 + off + w / 2 + 0.1], [c + 0.4, z1 + off + w / 2 + 1.2], [c - 0.4, z1 + off + w / 2 + 1.2]], d, d + 0.14); });
  }
  const p = (2 * half - 2 * END) / q.n; b.with({ color: DARK, mat: MAT.louver }, () => { for (let i = 0; i <= q.n; i++) { const s = -half + END + i * p; b.rect(f, s - 0.5, s + 0.5, d + 0.015, 66.9, 67.8); } });
}
/** The belts, and the great cornice with its teeth and brackets. */
function courses(b: Builder): void {
  const ring: P2[] = [[-WX, -WY], [WX, -WY], [WX, WY], [-WX, WY]], P = CX - WX;
  set(b, PALE, () => {
    b.sweep(ring, true, [[0.12, BASE + 0.7], [0.2, BASE + 0.75], [0.2, BASE + 0.95], [0.12, BASE + 1.0]]); b.sweep(ring, true, cornice(BELT - 1.2, 1.3, 1.0)); b.sweep(ring, true, cornice(SHAFT - 0.3, ARCADE - SHAFT + 0.3, 0.85));
    b.sweep(ring, true, [[0, 68.1], [0.16, 68.2], [0.16, 68.5], [0, 68.55]]);
    b.sweep(ring, true, [[0, FRIEZE], [0.2, FRIEZE + 0.15], [0.3, FRIEZE + 0.7], [0.62, FRIEZE + 1.0], [0.62, FRIEZE + 1.9], [0.95, FRIEZE + 2.2], [0.95, FRIEZE + 3.1], [P - 0.35, FRIEZE + 3.2], [P - 0.32, FRIEZE + 4.3], [P - 0.15, FRIEZE + 4.7], [P, FRIEZE + 5.5], [P, CZ - 0.05], [P - 0.1, CZ], [-0.6, CZ - 0.5], [-0.6, RZ]]);
    for (const { f, d, half } of SIDES) {
      b.blocks(f, -half - 0.5, half + 0.5, d + 0.55, 0.36, FRIEZE + 1.15, FRIEZE + 1.85, 0.72, 0.55); b.blocks(f, -half - 0.4, half + 0.4, d + 0.1, 0.85, BELT - 0.9, BELT - 0.5, 0.6, 0.5);
      const n = Math.round((2 * half + 2) / 1.85), g = (2 * half + 2) / n; for (let i = 0; i <= n; i++) { const s = -half - 1 + i * g; b.box(f, s - 0.36, s + 0.36, d + 0.8, d + P - 0.65, FRIEZE + 2.35, FRIEZE + 3.2, { bottom: true, top: false }); b.box(f, s - 0.3, s + 0.3, d + 0.7, d + 1.35, FRIEZE + 1.95, FRIEZE + 2.4, { bottom: true, top: false }); }
    }
  });
}
/** A hipped roof from a rectangle to a flat ridge. */
function hip(b: Builder, [x0, y0, x1, y1]: number[], z0: number, z1: number, run: number, flat: number): P3[] {
  const c = (y0 + y1) / 2, l: P3[] = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], u: P3[] = [[x0 + run, c - flat, z1], [x1 - run, c - flat, z1], [x1 - run, c + flat, z1], [x0 + run, c + flat, z1]];
  for (let i = 0; i < 4; i++) slab(b, [l[i], l[(i + 1) % 4], u[(i + 1) % 4], u[i]]); slab(b, u); return u;
}
function roof(b: Builder): void {
  const [g0, h0, g1, h1, gz, gt] = spec.glass;
  set(b, ROOF, () => plateWith(b, -WX + 0.6, -WY + 0.6, WX - 0.6, WY - 0.6, RZ, [spec.glass.slice(0, 4)]), MAT.roof);
  for (const [x0, y0, x1, y1, z] of spec.hips) {
    set(b, WHITE, () => { mass(b, x0, y0, x1, y1, RZ, 75.1, { top: false }); hip(b, [x0, y0, x1, y1], 75.1, z - 0.4, 9.5, 1.2); }, MAT.roof);
    const c = (y0 + y1) / 2; set(b, WHITE, () => mass(b, x0 + 9.5, c - 1.3, x1 - 9.5, c + 1.3, z - 0.6, z - 0.1)); set(b, GLASS, () => { for (const e of [-1, 1]) slab(b, [[x0 + 9.7, c, z + 0.35], [x1 - 9.7, c, z + 0.35], [x1 - 9.7, c + e * 1.2, z - 0.08], [x0 + 9.7, c + e * 1.2, z - 0.08]]); });
  }
  // the glass over the light court: four slopes from a curb, with their bars
  set(b, PLANT, () => mass(b, g0, h0, g1, h1, RZ, gz, { top: false }));
  const m = (g0 + g1) / 2, r = 8.0, u: P3 = [m, h0 + r, gt], v: P3 = [m, h1 - r, gt], c: P3[] = [[g0, h0, gz], [g1, h0, gz], [g1, h1, gz], [g0, h1, gz]];
  set(b, GLASS, () => { slab(b, [c[0], c[1], u]); slab(b, [c[1], c[2], v, u]); slab(b, [c[2], c[3], v]); slab(b, [c[3], c[0], u, v]); });
  set(b, WHITE, () => {
    for (const [p, q] of [[c[0], u], [c[1], u], [c[2], v], [c[3], v], [u, v]]) b.beam(p, q, 0.3, 0.16, [0, 0, 1]);
    const top = (y: number): number => Math.min(1, (y - h0) / r, (h1 - y) / r);
    for (let y = h0 + 1.25; y < h1 - 0.5; y += 1.25) for (const e of [g0, g1]) { const t = top(y); b.beam([e, y, gz], [e + (m - e) * t, y, gz + (gt - gz) * t], 0.12, 0.1, [e < m ? -0.4 : 0.4, 0, 0.9]); }
    for (let x = g0 + 1.25; x < g1 - 0.5; x += 1.25) for (const [y, s] of [[h0, 1], [h1, -1]]) { const t = 1 - Math.abs(x - m) / (m - g0); b.beam([x, y, gz], [x, y + s * r * t, gz + (gt - gz) * t], 0.12, 0.1, [0, -s * 0.5, 0.85]); }
  });
}
function plant(b: Builder): void {
  for (const [x0, y0, x1, y1, z, m0, m1, t] of spec.monitors) {
    set(b, PLANT, () => { mass(b, x0, y0, x1, y1, RZ, z); mass(b, m0, y0 + 0.1, m1, y1 - 0.1, z, t); }, MAT.louver); set(b, WHITE, () => { for (const [a, c, e, g, h] of [[x0, y0, x1, y1, z], [m0, y0 + 0.1, m1, y1 - 0.1, t]]) mass(b, a - 0.1, c - 0.1, e + 0.1, g + 0.1, h - 0.05, h + 0.12); });
  }
  spec.houses.forEach(([x0, y0, x1, y1, z], i) => {
    const stone = i < 6; set(b, stone ? PENT : PLANT, () => mass(b, x0, y0, x1, y1, i === 2 || i === 3 ? 78 : RZ, z), stone ? MAT.ashlar : MAT.louver); set(b, stone ? PALE : WHITE, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) b.box(f, s0 - 0.1, s1 + 0.1, d - 0.3, d + 0.12, z - 0.35, z + 0.15, { back: true, bottom: true }); });
    if (z - RZ > 12) for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) for (const y of [81, 84.6]) if (s1 - s0 > 6 && y < z - 3) for (let k = 0, n = Math.floor((s1 - s0) / 3.2); k < n; k++) { const c = s0 + (k + 0.5) * (s1 - s0) / n; set(b, GREEN, () => b.box(f, c - 0.65, c + 0.65, d, d + 0.05, y - 0.1, y + 2.1)); sheetRect(b, f, d + 0.06, c - 0.55, c + 0.55, y, y + 2.0); }
  });
}
export const WANAMAKER_NEAR: NearModel = {
  id: 'wanamaker-near', place: spec.place as NearModel['place'], square: [-44, -80, 43, 82], reach: 90, height: 91, near: 3600, make: 6500, stands: [39, 0], clear: 0.1, sunk: true, over: 6,
  steps: b => [...SIDES.flatMap(q => [() => base(b, q), () => shaft(b, q), () => arcade(b, q)]), () => courses(b), () => roof(b), () => plant(b)],
  boxes: () => [[-WX + 0.6, -WY + 0.6, WX - 0.6, WY - 0.6, RZ - 0.5, BELT], [-WX + 3.6, -WY + 3.6, WX - 3.6, WY - 3.6, BELT + 1], [-CX + 0.3, -CY + 0.3, CX - 0.3, CY - 0.3, CZ - 0.5, FRIEZE + 4], ...spec.hips.map(([x0, y0, x1, y1]) => [x0 + 4, y0 + 4, x1 - 4, y1 - 4, 76.2]), [-6, -12, 6, 12, 78.4],
    ...spec.monitors.flatMap(([x0, y0, x1, y1, z, m0, m1, t]) => [[x0 + 0.3, y0 + 0.3, x1 - 0.3, y1 - 0.3, z - 0.3], [m0 + 0.3, y0 + 0.4, m1 - 0.3, y1 - 0.4, t - 0.3]]), ...spec.houses.map(([x0, y0, x1, y1, z]) => [x0 + 0.3, y0 + 0.3, x1 - 0.3, y1 - 0.3, z - 0.3])],
};
