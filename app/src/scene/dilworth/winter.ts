/**
 * Dilworth Park in winter (docs/design/landmarks.md, "Dilworth Park in winter"): the ice rink over the fountain with its
 * boards, trusses, and lights, the white tents round it, and the garden in its planters on the lawn, as one mesh in City
 * Hall's own axes (detail/build.ts), drawn by City Hall's layer. Illustrative detail: the rink's size is sourced, the look
 * of each part is read from photographs of the rink's seasons, and the rest is by rule (config.DILWORTH_WINTER). The
 * market's stalls are not drawn: they close on 1 January and the rink stays.
 */
import spec from './dilworth.json';
import { at, Builder, face, MAT, type Face, type Mesh, type P2, type P3, type RGB } from '../detail/build';

export const WINTER = spec;
/** The ground's height at a point of the plaza over the scene's base there (m). */
export type Ground = (x: number, y: number) => number;
/** The ice over the ground under the rink's highest corner (m). */
export const ICE_M = 0.3;
/** The paving's joints over the ground (m): clear of the flat pieces the scene drapes there, whose corners alone follow it. */
export const PAVING_M = 0.1;

const TIMBER: RGB = [176, 140, 98], DARK_TIMBER: RGB = [104, 78, 58], WHITE: RGB = [240, 243, 246], NAVY: RGB = [30, 52, 124], BLUE: RGB = [38, 130, 210], RED: RGB = [200, 44, 58], YELLOW: RGB = [240, 200, 62], SNOW: RGB = [196, 218, 236],
  GOLD: RGB = [255, 204, 108], PALE: RGB = [255, 222, 160], RUBBER: RGB = [70, 74, 84], ALLOY: RGB = [176, 182, 188], FIR: RGB = [40, 104, 60], ICE: RGB = [216, 234, 244], PAVED: RGB = [198, 194, 186], GRANITE: RGB = [148, 152, 158],
  CHIPS: RGB = [150, 122, 96], MOSS: RGB = [98, 124, 48], STRAW: RGB = [204, 176, 124], LEAF: RGB = [54, 108, 52], SEAT: RGB = [76, 114, 144], BENCH: RGB = [190, 188, 182], GRAVEL: RGB = [198, 190, 174], WIRE: RGB = [92, 84, 74], BARK: RGB = [112, 88, 66], LIT: RGB = [240, 188, 118], IRON: RGB = [40, 43, 48];
const hash = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };

/** A rounded rectangle's points, counter-clockwise, `grow` metres outside its line. */
export function rounded(x: number, y: number, w: number, l: number, r: number, grow = 0, n = 8): P2[] {
  const out: P2[] = [], hx = w / 2 - r, hy = l / 2 - r;
  for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
    for (let i = 0; i <= n; i++) { const a = (a0 + 90 * i / n) * Math.PI / 180; out.push([x + sx * hx + (r + grow) * Math.cos(a), y + sy * hy + (r + grow) * Math.sin(a)]); }
  return out;
}
/** The highest ground under the rink. */
export function rinkGround(g: Ground): number {
  const R = spec.rink;
  return Math.max(...rounded(R.x, R.y, R.w, R.l, R.corner, R.deck, 2).map(p => g(p[0], p[1])));
}

function ring(b: Builder, a: P2[], za: number, c: P2[], zc: number): void {
  for (let i = 0; i < a.length; i++) { const j = (i + 1) % a.length; b.poly([[...a[i], za], [...a[j], za], [...c[j], zc], [...c[i], zc]] as P3[]); }
}
const fan = (b: Builder, p: P2[], z: number) => { for (let i = 1; i + 1 < p.length; i++) b.poly([[...p[0], z], [...p[i], z], [...p[i + 1], z]] as P3[]); };
function cube(b: Builder, x: number, y: number, z: number, s: number, h = s): void { b.box(face(0, x, y), -s / 2, s / 2, -s / 2, s / 2, z - h / 2, z + h / 2, { bottom: true, back: true, top: true }); }
/** A lamp's bulb, `s` across: eight faces, and rounder where it is large enough to see its shape. */
function bulb(b: Builder, x: number, y: number, z: number, s: number): void { const r = s / 2; if (s < 0.15) b.lathe(x, y, [[0, z - r], [r, z], [0, z + r]], 4); else b.lathe(x, y, [[0, z - r], [r * 0.85, z - r * 0.5], [r * 0.85, z + r * 0.4], [0, z + r]], 6); }
/** A box standing on the ground at (x, y), along `f`. */
function solid(b: Builder, f: Face, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number): void { b.box(f, s0, s1, d0, d1, z0, z1, { back: true, top: true, bottom: true }); }

/** A drop shadow on the ground: the outline's own patch and its throw, `h` high. */
function shade(b: Builder, g: Ground, sun: P2, x0: number, y0: number, x1: number, y1: number, h: number): void {
  const dx = sun[0] * h, dy = sun[1] * h, c: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const all = [...c, ...c.map(([x, y]) => [x + dx, y + dy] as P2)].sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o: P2, p: P2, q: P2) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  const half = (ps: P2[]) => { const o: P2[] = []; for (const p of ps) { while (o.length > 1 && turn(o[o.length - 2], o[o.length - 1], p) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
  const hull = [...half(all), ...half([...all].reverse())];
  b.with({ mat: MAT.shade }, () => b.poly(hull.map(([x, y]) => [x, y, g(x, y) + PAVING_M + 0.02] as P3), hull.map(() => [0, 0] as P2)));
}
function shadeRound(b: Builder, g: Ground, sun: P2, x: number, y: number, r: number, h: number): void {
  const l = Math.hypot(...sun) || 1, u: P2 = [sun[0] / l, sun[1] / l], reach = l * h;
  const p = (a: number, c: number): P3 => { const q: P2 = [x + u[0] * a - u[1] * c, y + u[1] * a + u[0] * c]; return [q[0], q[1], g(q[0], q[1]) + PAVING_M + 0.02]; };
  b.with({ mat: MAT.shade }, () => b.poly([p(-r, -r), p(reach, -r), p(reach, r), p(-r, r)], [[-1, -1], [1, -1], [1, 1], [-1, 1]]));
}

/** The plaza's paving, on a grid that follows the ground: a wash over the fountains, then the slabs' joints over all of it. */
function paving(b: Builder, g: Ground): void {
  const { slab, blocks, fountains } = spec.paving, step = 3;
  const patch = (c: number[][], z: number, aux: (x: number, y: number) => P2) => {
    const n = Math.ceil(Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) / step), m = Math.ceil(Math.hypot(c[3][0] - c[0][0], c[3][1] - c[0][1]) / step);
    const p = (i: number, j: number): P2 => { const u = i / n, v = j / m, f = (k: number) => (c[0][k] * (1 - u) + c[1][k] * u) * (1 - v) + (c[3][k] * (1 - u) + c[2][k] * u) * v; return [f(0), f(1)]; };
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
      const q = [p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)];
      b.poly(q.map(([x, y]) => [x, y, g(x, y) + z] as P3), q.map(([x, y]) => aux(x, y)));
    }
  };
  b.with({ mat: MAT.paving, color: PAVED }, () => { for (const z of [0.045, 0.03]) fountains.forEach(c => patch(c, PAVING_M - z, () => [1, 1])); });
  // the plaza's grey granite, over the scene's warmer paving
  b.with({ mat: MAT.paving, color: GRANITE }, () => blocks.forEach(([x0, y0, x1, y1]) => patch([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], PAVING_M - 0.06, x => [0.5 * Math.min(1, Math.max(0, (x + 108) / 6)), 1])));
  b.with({ mat: MAT.paving, color: [slab[0] * 100, slab[1] * 100, 0] }, () => blocks.forEach(([x0, y0, x1, y1]) =>
    patch([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], PAVING_M, x => [Math.min(1, Math.max(0, (x + 108) / 6)), 0])));
}

/** A string of bulbs between two points, hanging `sag` in the middle. */
function string(b: Builder, a: P3, c: P3, sag: number, pitch = 0.8, colors: RGB[] = [PALE], size = 0.16): void {
  const n = Math.max(2, Math.round(Math.hypot(c[0] - a[0], c[1] - a[1], c[2] - a[2]) / pitch));
  const p = (t: number): P3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t - sag * 4 * t * (1 - t)];
  const m = Math.min(n, 8);
  b.with({ color: WIRE, mat: MAT.plain }, () => { for (let i = 0; i < m; i++) b.beam(p(i / m), p((i + 1) / m), 0.02, 0.02, [0, 0, 1]); });
  b.with({ mat: MAT.glow }, () => { for (let i = 1; i < n; i++) { const q = p(i / n); b.color = colors[i % colors.length]; bulb(b, q[0], q[1], q[2] - size * 0.5, size); } });
}

/** The boards' line in pieces about 3 m long, `grow` metres outside the ice: the same pieces whatever the growth, each with its panel's number. */
function pieces(grow: number): { p: P2[]; panel: number[] } {
  const R = spec.rink, q = rounded(R.x, R.y, R.w, R.l, R.corner, grow), p: P2[] = [], panel: number[] = []; let at = 0;
  for (let i = 0; i < q.length; i++) {
    const a = q[i], c = q[(i + 1) % q.length], corner = i % 9 !== 8, n = corner ? 1 : i === 17 || i === 35 ? 9 : 3;
    for (let k = 0; k < n; k++) { p.push([a[0] + (c[0] - a[0]) * k / n, a[1] + (c[1] - a[1]) * k / n]); panel.push(corner ? at + (i % 9 >> 2) : at + k); }
    at += corner ? (i % 9 === 7 ? 2 : 0) : n;
  }
  return { p, panel };
}
/** A band of the boards between two heights, its outside or its inside, in each panel's colour. */
function boards(b: Builder, grow: number, z0: number, z1: number, out: boolean, tone: (panel: number) => RGB): void {
  const { p, panel } = pieces(grow);
  p.forEach((a, i) => { const c = p[(i + 1) % p.length], [u, v] = out ? [a, c] : [c, a]; b.with({ color: tone(panel[i]), mat: MAT.plain, ao: out ? 0.92 : 1 }, () => b.poly([[...u, z0], [...v, z0], [...v, z1], [...u, z1]] as P3[])); });
}
/** A square lattice truss of light alloy between two points at one height. */
function truss(b: Builder, a: P2, c: P2, z: number, w = 0.36): void {
  const l = Math.hypot(c[0] - a[0], c[1] - a[1]), u: P2 = [(c[0] - a[0]) / l, (c[1] - a[1]) / l], n = Math.round(l / 0.8), p = (t: number, side: number, up: number): P3 => [a[0] + u[0] * t - u[1] * side * w / 2, a[1] + u[1] * t + u[0] * side * w / 2, z + up * w];
  b.with({ color: ALLOY, mat: MAT.plain }, () => {
    for (const e of [-1, 1]) for (const h of [0, 1]) b.beam(p(0, e, h), p(l, e, h), 0.06, 0.06, [-u[1] * e, u[0] * e, 0]);
    for (let i = 0; i < n; i++) { for (const e of [-1, 1]) b.beam(p(i * l / n, e, i % 2), p((i + 1) * l / n, e, 1 - i % 2), 0.035, 0.035, [-u[1] * e, u[0] * e, 0]); b.beam(p(i * l / n, i % 2 ? 1 : -1, 1), p((i + 1) * l / n, i % 2 ? -1 : 1, 1), 0.035, 0.035, [0, 0, 1]); }
  });
}

function rink(b: Builder, g: Ground): void {
  const R = spec.rink, z = rinkGround(g), low = Math.min(...rounded(R.x, R.y, R.w, R.l, R.corner, R.deck, 2).map(p => g(p[0], p[1]))) - 0.3;
  const P = (grow: number) => rounded(R.x, R.y, R.w, R.l, R.corner, grow);
  const top = z + 0.2, ice = z + ICE_M, rail = ice + R.boards;
  b.with({ color: RUBBER, mat: MAT.plain }, () => { ring(b, P(R.deck), low, P(R.deck), top); ring(b, P(R.deck), top, P(0.12), top); });
  b.with({ color: ICE, mat: MAT.ice }, () => fan(b, P(0), ice));
  // the boards: outside, navy panels over a pale foot; inside, panels in their colours over a yellow strip; a broad white cap
  const panels = [NAVY, BLUE, WHITE, RED, WHITE, BLUE, WHITE];
  boards(b, 0.12, top, top + 0.24, true, () => SNOW); boards(b, 0.12, top + 0.24, rail - 0.06, true, i => (i % 4 === 2 ? BLUE : NAVY));
  boards(b, 0, ice, ice + 0.2, false, () => YELLOW); boards(b, 0, ice + 0.2, rail - 0.06, false, i => panels[i % 7]);
  b.with({ color: WHITE, mat: MAT.plain }, () => { ring(b, P(0.22), rail - 0.08, P(0.22), rail); ring(b, P(0.22), rail, P(-0.08), rail); ring(b, P(-0.08), rail, P(-0.08), rail - 0.08); });
  // navy posts on dark plinths at the corners and along the sides, with trusses between them
  const hx = R.w / 2 + 1.3, hy = R.l / 2 + 1.3, h = top + 3.9, line = (a: P2, c: P2, n: number): P2[] => Array.from({ length: n }, (_, i) => [a[0] + (c[0] - a[0]) * i / n, a[1] + (c[1] - a[1]) * i / n]);
  const c: P2[] = [[R.x - hx, R.y - hy], [R.x + hx, R.y - hy], [R.x + hx, R.y + hy], [R.x - hx, R.y + hy]], posts = [...line(c[0], c[1], 1), ...line(c[1], c[2], 3), ...line(c[2], c[3], 3), ...line(c[3], c[0], 3)];
  posts.forEach(([x, y], i) => {
    const corner = c.some(q => Math.hypot(q[0] - x, q[1] - y) < 0.1), foot = Math.min(g(x, y), top) - 0.3;
    if (corner) b.with({ color: [44, 48, 66], mat: MAT.plain }, () => solid(b, face(0, x, y), -0.95, 0.95, -0.7, 0.7, foot, top + 0.35));
    b.with({ color: NAVY, mat: MAT.plain }, () => cube(b, x, y, (foot + h) / 2, 0.42, h - foot));
    b.with({ color: ALLOY, mat: MAT.plain }, () => cube(b, x, y, h + 0.18, 0.46, 0.4));
    truss(b, [x, y], posts[(i + 1) % posts.length], h);
  });
  // tall black floodlight masts down both sides, and strings of bulbs across from one to another
  const xs = [R.x - R.w / 2 - 1.85, R.x + R.w / 2 + 1.85], ys = [-0.36, 0, 0.36].map(t => R.y + t * R.l), up = top + 6.6;
  for (const x of xs) for (const y of ys) {
    b.with({ color: IRON, mat: MAT.plain }, () => { const q = g(x, y); b.lathe(x, y, [[0.16, q - 0.2], [0.16, q + 0.9], [0.09, q + 1.1], [0.07, top + 9.4], [0, top + 9.45]], 8); for (let k = 0; k < 5; k++) { const s = k % 2 ? 0.34 : -0.34, w = top + 9.1 - k * 0.5; solid(b, face(90, x, y), s - 0.2, s + 0.2, -0.14, 0.14, w - 0.2, w + 0.2); } });
    b.with({ color: [250, 240, 214], mat: MAT.glow }, () => { for (let k = 0; k < 5; k++) { const s = k % 2 ? 0.34 : -0.34, w = top + 9.1 - k * 0.5, e = x < R.x ? 1 : -1; cube(b, x + e * 0.13, y + s, w, 0.28); } });
  }
  // a banner on either side of each mast, plain
  xs.forEach((x, k) => ys.forEach((y, i) => banners(b, x, y, top + 4.5, 1.7, 0.72, (i + k) % 2 ? [RED, WHITE] : [NAVY, BLUE], 90)));
  ys.forEach((y, i) => { string(b, [xs[0], y, up], [xs[1], y, up], 1.1, 0.7); if (i) { string(b, [xs[0], ys[i - 1], up], [xs[1], y, up], 1.3, 0.7); string(b, [xs[1], ys[i - 1], up], [xs[0], y, up], 1.3, 0.7); } });
  for (const [y, e] of [[ys[0], -1], [ys[2], 1]]) for (const x of xs) string(b, [x, y, up], [R.x + (x < R.x ? -1 : 1) * hx, R.y + e * hy, h + 0.4], 0.5, 0.7);
}

/** A pair of plain banners on a post, their feet at `z`, each with a pale band across it: colours, and no name or mark. */
function banners(b: Builder, x: number, y: number, z: number, h: number, w: number, tones: RGB[], turn: number): void {
  const f = face(turn, x, y);
  [-1, 1].forEach((e, i) => {
    const s0 = Math.min(e * 0.12, e * (0.12 + w)), tone = tones[i % tones.length];
    b.with({ color: IRON, mat: MAT.plain }, () => { for (const q of [z, z + h]) b.beam(at(f, 0, 0, q), at(f, e * (0.16 + w), 0, q), 0.04, 0.04, [0, 0, 1]); });
    b.with({ mat: MAT.plain }, () => { b.color = tone; solid(b, f, s0, s0 + w, -0.015, 0.015, z + 0.04, z + h - 0.02); b.color = tone === WHITE ? BLUE : WHITE; solid(b, f, s0, s0 + w, -0.02, 0.02, z + h * 0.16, z + h * 0.24); });
  });
}
/** A swag of evergreen along a tent's eaves, with lights in it. */
function garland(b: Builder, f: Face, w: number, e: number, d: number): void {
  const n = Math.max(2, Math.round(w / 2.1)), m = 5, p = (t: number): P3 => at(f, (t - 0.5) * w, d, e - 0.1 - 0.24 * Math.sin(Math.PI * (t * n % 1)));
  b.with({ color: FIR, mat: MAT.plain }, () => { for (let i = 0; i < n * m; i++) b.beam(p(i / n / m), p(Math.min((i + 0.999) / n / m, 1)), 0.17, 0.15, [f.dx, f.dy, 0]); });
  b.with({ color: GOLD, mat: MAT.glow }, () => { for (let i = 0; i < n * m; i += 1) { const q = p((i + 0.5) / n / m); bulb(b, q[0] + f.dx * 0.17, q[1] + f.dy * 0.17, q[2], 0.11); } });
}
/** A white frame tent: a shallow gable over a rectangle, its canvas in bays with a seam at each frame, and a deep valance.
 *  `front` draws the open or glazed side at that wall's plane. */
function tent(b: Builder, g: Ground, q: number[], eaves: number, ridge: number, bay: number, front: (f: Face, w: number, low: number, z: number, e: number) => void, side: 0 | 270): void {
  const [x0, y0, x1, y1] = q, z = Math.max(g(x0, y0), g(x1, y0), g(x0, y1), g(x1, y1)), low = Math.min(g(x0, y0), g(x1, y0), g(x0, y1), g(x1, y1)) - 0.3, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, along = side === 0;
  const w = along ? x1 - x0 : y1 - y0, l = along ? y1 - y0 : x1 - x0, F = along ? face(0, cx, y0) : face(270, x0, cy), B = along ? face(180, cx, y1) : face(90, x1, cy), e = z + eaves, r = z + ridge, n = Math.max(1, Math.round(w / bay));
  const ends = along ? [face(90, x1, cy), face(270, x0, cy)] : [face(0, cx, y0), face(180, cx, y1)];
  b.with({ color: WHITE, mat: MAT.plain }, () => {
    b.rect(B, -w / 2, w / 2, 0, low, e);
    for (const f of ends) { b.rect(f, -l / 2, l / 2, 0, low, e); b.poly([at(f, -l / 2, 0, e), at(f, l / 2, 0, e), at(f, 0, 0, r)]); }
    for (const f of [F, B]) { b.poly([at(f, -w / 2 - 0.12, 0.15, e - 0.02), at(f, w / 2 + 0.12, 0.15, e - 0.02), at(f, w / 2 + 0.12, -l / 2, r), at(f, -w / 2 - 0.12, -l / 2, r)]); b.box(f, -w / 2 - 0.12, w / 2 + 0.12, 0, 0.17, e - 0.38, e, { bottom: true }); }
  });
  b.with({ color: [176, 182, 190], mat: MAT.plain }, () => { for (const f of [F, B]) for (let i = 0; i <= n; i++) { const s = (i / n - 0.5) * w; b.beam(at(f, s, 0.16, e + 0.01), at(f, s, -l / 2, r + 0.03), 0.13, 0.05, [0, 0, 1]); } });
  front(F, w, low, z, e);
}
function cabin(b: Builder, g: Ground): void {
  const C = spec.cabin, R = spec.rink, cx = (C.x0 + C.x1) / 2;
  tent(b, g, [C.x0, C.y0, C.x1, C.y1], C.eaves, C.ridge, 4.2, (f, w, low, z, e) => {
    // glazed between white uprights, with a timber porch and its board at the door
    const n = 14, s = w / n, y0 = z + 0.15, y1 = e - 0.42;
    b.with({ color: WHITE, mat: MAT.plain }, () => b.wall(f, 0, -w / 2, w / 2, low, e, Array.from({ length: n }, (_, i) => ({ c: (i + 0.5) * s - w / 2, w: s - 0.16, z0: z + 0.15, z1: e - 0.42, depth: 0.12, fill: 'glass' as const, trim: 'none' as const }))));
    // the lit room behind the panes: warm above, tables and people as a darker band below  # heuristic
    b.with({ mat: MAT.glow }, () => { for (let i = 0; i < n; i++) { const c = (i + 0.5) * s - w / 2, q = s / 2 - 0.08, k = 0.86 + 0.14 * hash(i, 11), m = y0 + 0.75 + 0.45 * hash(i, 12); b.color = [LIT[0] * k, LIT[1] * k, LIT[2] * k]; b.rect(f, c - q, c + q, -0.1, m, y1); b.color = [LIT[0] * 0.62 * k, LIT[1] * 0.5 * k, LIT[2] * 0.44 * k]; b.rect(f, c - q, c + q, -0.1, y0, m); } });
    b.with({ color: TIMBER, mat: MAT.louver }, () => { b.box(f, -1.6, 1.6, 0.02, 0.22, e - 0.98, e - 0.3, { bottom: true }); for (const k of [-1, 1]) b.box(f, k * 1.6 - 0.14, k * 1.6 + 0.14, 0.02, 0.22, low, e - 0.98); });
    string(b, at(f, -w / 2, 0.24, e - 0.42), at(f, w / 2, 0.24, e - 0.42), 0, 0.5);
    garland(b, f, w, e, 0.24);
  }, 0);
  // the terrace: fire pits and standing tables between the cabin and the ice, and a cut fir at either end of it
  const ty = (C.y0 + R.y + R.l / 2 + R.deck) / 2;
  for (const x of [C.x0 + 0.6, C.x1 - 0.6]) fir(b, x, C.y0 - 1.1, g(x, C.y0 - 1.1), 2.6, x);
  for (let i = 0; i < 7; i++) {
    const x = cx + (i - 3) * 2.9, q = g(x, ty);
    if (i % 2) { b.with({ color: [120, 116, 112], mat: MAT.plain }, () => b.lathe(x, ty, [[0.55, q - 0.2], [0.55, q + 0.45], [0.38, q + 0.45]], 12)); b.with({ mat: MAT.glow, color: [255, 150, 52] }, () => b.lathe(x, ty, [[0.24, q + 0.4], [0.17, q + 0.58], [0, q + 0.8]], 7)); }
    else b.with({ color: DARK_TIMBER, mat: MAT.plain }, () => { b.lathe(x, ty, [[0.24, q], [0.05, q + 0.06], [0.05, q + 1.02]], 8); b.lathe(x, ty, [[0.36, q + 1.02], [0.36, q + 1.08], [0, q + 1.08]], 12); });
  }
}
/** The skate rental and the small tents beside it, open to the rink between their uprights, with a plain navy board. */
function tents(b: Builder, g: Ground): void {
  for (const [x0, y0, x1, y1, eaves, ridge] of spec.tents) tent(b, g, [x0, y0, x1, y1], eaves, ridge, 4.5, (f, w, low, z, e) => {
    const n = Math.round(w / 4.5) || 1, s = w / n, big = n > 1;
    for (let i = 0; i < n; i++) {
      const a = i * s - w / 2;
      b.with({ color: LIT, mat: MAT.glow }, () => b.rect(f, a, a + s, -0.6, z + 0.9, e));
      b.with({ color: [150, 108, 70], mat: MAT.glow }, () => b.rect(f, a, a + s, -0.6, z - 0.3, z + 0.9));
      // shelves along the back, with the skates on them
      if (big) for (const h of [1.2, 1.55, 1.9]) { b.with({ color: DARK_TIMBER, mat: MAT.plain }, () => b.box(f, a + 0.15, a + s - 0.15, -0.6, -0.42, z + h - 0.05, z + h, { bottom: true, top: true })); for (let k = 0; k < 12; k++) b.with({ color: hash(k, h) < 0.7 ? BLUE : NAVY, mat: MAT.plain }, () => b.box(f, a + 0.3 + k * (s - 0.6) / 12, a + 0.5 + k * (s - 0.6) / 12, -0.58, -0.44, z + h, z + h + 0.2, { top: true })); }
      b.with({ color: WHITE, mat: MAT.plain }, () => { for (const k of [a, a + s]) solid(b, f, k - 0.1, k + 0.1, -0.6, 0.05, low, e - 0.3); if (!big || i === n - 1) solid(b, f, a, a + s * 0.42, -0.1, 0, low, e - 0.3); });
      b.with({ color: TIMBER, mat: MAT.plain }, () => solid(b, f, a + s * (big ? 0.08 : 0.5), a + s * 0.92, -0.5, -0.05, low, z + 1.02));
    }
    garland(b, f, w, e, 0.23);
    b.with({ color: NAVY, mat: MAT.plain }, () => b.box(f, big ? -2.4 : -0.9, big ? 2.4 : 0.9, 0.17, 0.22, e - 0.62, e - 0.06, { bottom: true, top: true }));
  }, 270);
}

/** A cut fir, four tiers, hung with warm lights. */
function fir(b: Builder, x: number, y: number, z: number, h: number, k: number): void {
  b.with({ color: DARK_TIMBER, mat: MAT.plain }, () => b.lathe(x, y, [[0.08, z - 0.1], [0.08, z + h * 0.14]], 6));
  const r = h * 0.25;
  for (let t = 0; t < 4; t++) {
    const lo = z + h * (0.1 + t * 0.2), hi = lo + h * 0.36, w = r * (1 - t * 0.22), c = 1 + t * 0.09;
    b.with({ color: [FIR[0] * c, FIR[1] * c, FIR[2] * c], mat: MAT.plain, ao: 0.8 + t * 0.06 }, () => b.lathe(x, y, [[w * 0.3, lo + 0.08], [w, lo], [w * 0.52, lo + h * 0.16], [0, Math.min(hi, z + h)]], 9, [1, 1], k + t));
  }
  b.with({ mat: MAT.glow, color: GOLD }, () => { const n = Math.round(14 + h * 7); for (let i = 0; i < n; i++) { const t = i / n, a = i * 2.4 + k, w = r * (1 - t) * 1.0 + 0.05; bulb(b, x + w * Math.cos(a), y + w * Math.sin(a), z + h * (0.14 + 0.84 * t), 0.13); } });
}
/** A square timber planter round (x, y), its top at `z`. */
function box(b: Builder, x: number, y: number, low: number, z: number, r: number, tone: RGB): void {
  b.with({ color: tone, mat: MAT.plain }, () => solid(b, face(0, x, y), -r, r, -r, r, low, z));
  b.with({ color: LEAF, mat: MAT.plain, ao: 0.85 }, () => b.lathe(x, y, [[r * 0.86, z], [r * 0.7, z + 0.13], [0, z + 0.2]], 8, [1, 1], 0.4, true));
}
/** A small bare tree, its trunk and boughs wound with warm lights. */
function litTree(b: Builder, x: number, y: number, z: number, h: number, k: number): void {
  type Q = [number, number, number, number];
  const fork = h * 0.36, wood: Q[][] = [[[x, y, z - 0.1, 0.1], [x + 0.03, y, z + fork, 0.075]]], N = 7;
  for (let i = 0; i < N; i++) {
    const a = k + i * 6.2832 / N + 0.5 * (hash(i, k + 1) - 0.5), up = i % 2 ? 1 : 0.8, r = h * (i % 2 ? 0.2 : 0.3), p = (t: number, q: number, w: number, o = 0): Q => [x + r * t * Math.cos(a + o), y + r * t * Math.sin(a + o), z + fork + (h - fork) * up * q, w];
    wood.push([[x, y, z + fork * (0.75 + 0.25 * hash(i, k + 2)), 0.06], p(0.5, 0.36, 0.045), p(0.86, 0.72, 0.03), p(1, 1, 0.012)]);
    for (const o of [-0.55, 0.5]) wood.push([p(0.5, 0.36, 0.03), p(1.05, 0.62, 0.02, o), p(1.2, 0.84, 0.01, o * 1.1)]);
  }
  b.with({ color: BARK, mat: MAT.plain }, () => wood.forEach(w => b.limb(w, 5)));
  b.with({ color: GOLD, mat: MAT.glow }, () => wood.forEach((w, j) => {
    for (let i = 0; i + 1 < w.length; i++) {
      const c = w[i], d = w[i + 1], n = Math.max(1, Math.round(Math.hypot(d[0] - c[0], d[1] - c[1], d[2] - c[2]) / 0.17));
      for (let q = 0; q < n; q++) { const t = (q + 0.5) / n, a = q * 2.1 + j, r = c[3] + (d[3] - c[3]) * t + 0.045; bulb(b, c[0] + (d[0] - c[0]) * t + r * Math.cos(a), c[1] + (d[1] - c[1]) * t + r * Math.sin(a), c[2] + (d[2] - c[2]) * t, 0.1); }
    }
  }));
}
/** The lit trees, the potted evergreens, and the lampposts that stand on the plaza itself. */
function dressing(b: Builder, g: Ground): void {
  spec.lit_trees.forEach(([x, y, h], i) => { const z = g(x, y); box(b, x, y, z - 0.2, z + 0.6, 0.62, TIMBER); litTree(b, x, y, z + 0.55, h - 0.55, i); });
  spec.pots.forEach(([x, y, h], i) => { const z = g(x, y); box(b, x, y, z - 0.2, z + 0.5, 0.34, NAVY); fir(b, x, y, z + 0.42, h - 0.42, i); });
  spec.lamps.forEach(([x, y], i) => {
    const z = g(x, y);
    b.with({ color: IRON, mat: MAT.plain }, () => { b.lathe(x, y, [[0.2, z - 0.2], [0.2, z + 0.5], [0.09, z + 0.8], [0.06, z + 4.1], [0.13, z + 4.2]], 8); b.lathe(x, y, [[0.25, z + 4.72], [0.12, z + 4.9], [0, z + 5.05]], 8); });
    b.with({ color: [255, 232, 186], mat: MAT.glow }, () => b.lathe(x, y, [[0.13, z + 4.2], [0.22, z + 4.72]], 8));
    banners(b, x, y, z + 2.5, 1.35, 0.6, i % 3 === 2 ? [RED, WHITE] : i % 3 ? [BLUE, NAVY] : [NAVY, WHITE], 90);
  });
}
/** The garden's timber planters: four columns of them, a walk down the middle and paths between. */
export function planters(): number[][] {
  const G = spec.garden, mid = (G.x0 + G.x1) / 2, step = (G.y1 - G.y0) / G.rows, out: number[][] = [];
  for (const [a, c] of [[-7.8, -5.0], [-3.7, -1.6], [1.6, 3.7], [5.0, 7.8]]) for (let r = 0; r < G.rows; r++) out.push([mid + a, G.y0 + r * step + 0.6, mid + c, G.y0 + (r + 1) * step - 0.6]);
  return out;
}
/** Where the garden's firs stand, and how tall: two in each outer planter, by hash. */
export function firs(): [number, number, number][] {
  return planters().flatMap(([x0, y0, x1, y1], i) => (x1 - x0 < 2.5 ? [] : [0.24, 0.72].map((t, k): [number, number, number] => [x0 + (x1 - x0) * (0.35 + 0.3 * hash(i, k)), y0 + (y1 - y0) * (t + 0.08 * hash(i, k + 4)), 1.9 + 1.5 * hash(i, k + 8)])));
}
/** Three reindeer of moss, upright as the garden's are, with branches for antlers: x, y, and the way each faces. */
const DEER: [number, number, number][] = [[-89.65, -27.0, 0.2], [-84.35, -38.4, 2.9], [-89.65, -46.4, 0.4]];
function deer(b: Builder, x: number, y: number, z: number, a: number): void {
  const c = Math.cos(a), s = Math.sin(a), p = (f: number, l: number, h: number): P3 => [x + c * f - s * l, y + s * f + c * l, z + h];
  b.with({ color: MOSS, mat: MAT.plain }, () => {
    b.lathe(x, y, [[0.36, z + 0.3], [0.44, z + 0.9], [0.4, z + 1.5], [0.24, z + 1.95], [0.17, z + 2.15]], 10, [1, 1], a, true);
    b.limb([[...p(-0.05, 0, 2.05), 0.2], [...p(0.05, 0, 2.35), 0.24], [...p(0.3, 0, 2.3), 0.17], [...p(0.52, 0, 2.2), 0.11]], 8);
    for (const e of [-1, 1]) { b.limb([[...p(0.02, e * 0.34, 1.65), 0.15], [...p(0.18, e * 0.56, 1.3), 0.12], [...p(0.5, e * 0.5, 1.35), 0.09]], 6); b.limb([[...p(0, e * 0.18, 2.42), 0.1], [...p(0, e * 0.36, 2.56), 0.05]], 5); }
  });
  b.with({ color: [212, 150, 70], mat: MAT.plain }, () => b.limb([[...p(0.36, -0.1, 1.72), 0.12], [...p(0.42, 0.05, 1.35), 0.14], [...p(0.4, 0.1, 1.05), 0.08]], 6));
  b.with({ color: [170, 138, 104], mat: MAT.plain }, () => { for (const e of [-1, 1]) { b.limb([[...p(0, e * 0.1, 2.52), 0.05], [...p(-0.08, e * 0.34, 2.85), 0.045], [...p(0, e * 0.5, 3.25), 0.02]], 5); b.limb([[...p(-0.08, e * 0.34, 2.85), 0.035], [...p(0.18, e * 0.42, 3.05), 0.015]], 4); } });
}
/** A tuft of dry grass: blades from one root, seen from both sides. */
function tuft(b: Builder, x: number, y: number, z: number, h: number, k: number): void {
  b.with({ color: STRAW, mat: MAT.plain }, () => { for (let i = 0; i < 9; i++) { const a = i * 2.4 + k, r = h * (0.18 + 0.3 * hash(i, k)), u = 0.05, q: P3[] = [[x - u * Math.sin(a), y + u * Math.cos(a), z], [x + u * Math.sin(a), y - u * Math.cos(a), z], [x + r * Math.cos(a), y + r * Math.sin(a), z + h * (0.75 + 0.3 * hash(i, k + 1))]]; b.poly(q); b.poly(q.slice().reverse()); } });
}
/** The garden's floor: wood chips over the lawn. */
function chips(b: Builder, g: Ground): void {
  const B = spec.garden.bed, n = 8, m = 14;
  const p = (i: number, j: number): P3 => { const u = i / n, v = j / m, f = (k: number) => (B[0][k] * (1 - u) + B[1][k] * u) * (1 - v) + (B[3][k] * (1 - u) + B[2][k] * u) * v; return [f(0), f(1), g(f(0), f(1)) + PAVING_M - 0.01]; };
  b.with({ color: CHIPS, mat: MAT.plain }, () => { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b.poly([p(i, j), p(i + 1, j), p(i + 1, j + 1), p(i, j + 1)]); });
}
function garden(b: Builder, g: Ground): void {
  const G = spec.garden, mid = (G.x0 + G.x1) / 2;
  planters().forEach(([x0, y0, x1, y1], i) => {
    const z = Math.max(g(x0, y0), g(x1, y0), g(x0, y1), g(x1, y1)), low = Math.min(g(x0, y0), g(x1, y1)) - 0.2, top = z + 0.62, t = 0.09, f = face(0, 0, 0);
    b.with({ color: TIMBER, mat: MAT.plain }, () => { solid(b, f, x0, x1, -y0 - t, -y0, low, top); solid(b, f, x0, x1, -y1, -y1 + t, low, top); solid(b, f, x0, x0 + t, -y1 + t, -y0 - t, low, top); solid(b, f, x1 - t, x1, -y1 + t, -y0 - t, low, top); });
    b.with({ color: i % 2 ? [74, 106, 50] : [92, 116, 56], mat: MAT.plain, ao: 0.85 }, () => b.poly([[x0, y0, top - 0.1], [x1, y0, top - 0.1], [x1, y1, top - 0.1], [x0, y1, top - 0.1]]));
    // shrubs with lights in them, dry grasses, and bare red stems
    for (let k = 0; k < 10; k++) {
      const x = x0 + 0.45 + (x1 - x0 - 0.9) * hash(i, k + 20), y = y0 + 0.5 + (y1 - y0 - 1) * (k + hash(i, k + 30)) / 10, q = top - 0.12;
      if (DEER.some(d => Math.hypot(d[0] - x, d[1] - y) < 0.9)) continue;
      if (k % 3 === 0) {
        const r = 0.42 + 0.3 * hash(i, k + 40), c = 0.85 + 0.45 * hash(i, k + 50);
        b.with({ color: [LEAF[0] * c, LEAF[1] * c, LEAF[2] * c], mat: MAT.plain, ao: 0.9 }, () => b.lathe(x, y, [[r * 0.7, q], [r, q + r * 0.6], [r * 0.75, q + r * 1.35], [0, q + r * 1.75]], 8, [1, 1], k, true));
        b.with({ mat: MAT.glow, color: GOLD }, () => { for (let j = 0; j < 14; j++) { const a = j * 2.4 + k, h = 0.35 + 0.09 * j, w = r * (h < 0.7 ? 1.02 : 1.02 - (h - 0.7) * 0.75); bulb(b, x + w * Math.cos(a), y + w * Math.sin(a), q + r * h, 0.11); } });
      } else if (k % 3 === 1) tuft(b, x, y, q, 0.8 + 0.4 * hash(i, k + 60), i * 7 + k);
      else b.with({ color: [164, 58, 50], mat: MAT.plain }, () => { for (let j = 0; j < 6; j++) { const a = j * 1.05 + k; b.beam([x, y, q], [x + 0.3 * Math.cos(a), y + 0.3 * Math.sin(a), q + 0.9 + 0.3 * hash(j, k)], 0.03, 0.03, [Math.sin(a), -Math.cos(a), 0]); } });
    }
  });
  firs().forEach(([x, y, h], i) => (i % 4 === 1 ? litTree(b, x, y, g(x, y) + 0.5, h + 1.2, i) : fir(b, x, y, g(x, y) + 0.5, h, i)));   // one in four a bare tree wound with lights
  for (const [x, y, a] of DEER) deer(b, x, y, g(x, y) + 0.45, a);
  // a bower of branches over the middle of the walk, hung with lights, and an arch of light at either end of it
  { const y = (G.y0 + G.y1) / 2, z = g(mid, y), w = 1.35; b.with({ color: DARK_TIMBER, mat: MAT.plain }, () => { for (const e of [-1, 1]) for (const d of [-1.5, 1.5]) b.limb([[mid + e * w, y + d, z - 0.1, 0.09], [mid + e * w * 0.96, y + d, z + 1.6, 0.075], [mid + e * w * 1.02, y + d, z + 2.7, 0.07]], 6); for (let i = 0; i < 9; i++) b.beam([mid - w - 0.5, y - 1.9 + i * 0.48, z + 2.7 + 0.1 * hash(i, 1)], [mid + w + 0.5, y - 1.9 + i * 0.48 + 0.3 * (hash(i, 2) - 0.5), z + 2.72 + 0.12 * hash(i, 3)], 0.08, 0.08, [0, 0, 1]); }); for (const e of [-1, 1]) string(b, [mid + e * w * 1.25, y - 1.9, z + 2.66], [mid + e * w * 1.25, y + 1.9, z + 2.66], 0.15, 0.4, [GOLD], 0.08); }
  for (const y of [G.y0 + 0.5, G.y1 - 0.5]) {
    const z = g(mid, y), q = (a: number): P3 => [mid - 1.35 * Math.cos(a), y, z + 1.4 * Math.min(1, Math.sin(a) * 3) + 1.3 * Math.sin(a)];
    for (let k = 0; k < 14; k++) { const a = Math.PI * k / 14, c = q(a); b.with({ color: LEAF, mat: MAT.plain }, () => b.beam(c, q(a + Math.PI / 14), 0.18, 0.18, [0, 1, 0])); b.with({ color: GOLD, mat: MAT.glow }, () => { bulb(b, c[0], c[1] - 0.13, c[2], 0.15); bulb(b, c[0], c[1] + 0.13, c[2], 0.15); }); }
  }
}
/** A chair's face at its table: where it stands and which way its back is. */
const chairAt = (x: number, y: number, i: number, k: number): Face => { const a = k * 90 + 70 * hash(i, 5) + 24 * hash(k, i), t = a * Math.PI / 180; return face(a, x + 0.78 * Math.sin(t), y - 0.78 * Math.cos(t)); };
type Seat = [number, number, number];   // x, y, and the way whoever sits there faces
/** Every chair on the plaza, for whoever sits in it. */
export const seats = (): Seat[] => spec.tables.flatMap(([x, y], i) => [0, 1, 2, 3].map((k): Seat => { const f = chairAt(x, y, i, k); return [f.ox + f.dx * 0.04, f.oy + f.dy * 0.04, Math.atan2(-f.dy, -f.dx)]; }));
/** The curve of the seat round each planted bed, through the bed's own corners. */
export function rims(): P2[][] {
  return spec.beds.map(p => p.slice(1).flatMap((c, i) => {
    const a = p[i], o = p[Math.max(i - 1, 0)], d = p[Math.min(i + 2, p.length - 1)], n = 6;
    return Array.from({ length: i === p.length - 2 ? n + 1 : n }, (_, j): P2 => { const t = j / n, q = (k: number) => 0.5 * (2 * a[k] + (c[k] - o[k]) * t + (2 * o[k] - 5 * a[k] + 4 * c[k] - d[k]) * t * t + (3 * a[k] - o[k] - 3 * c[k] + d[k]) * t * t * t); return [q(0), q(1)]; });
  }));
}
/** The two sides of a band `w` wide along a line. */
function sides(p: P2[], w: number): [P2[], P2[]] {
  const off = (e: number) => p.map((q, i): P2 => { const a = p[Math.max(i - 1, 0)], c = p[Math.min(i + 1, p.length - 1)], l = Math.hypot(c[0] - a[0], c[1] - a[1]); return [q[0] + e * (c[1] - a[1]) / l * w / 2, q[1] - e * (c[0] - a[0]) / l * w / 2]; });
  return [off(1), off(-1)];
}
/** The places on the benches, the beds' seats, and the picnic tables: nobody back to back closer than two people sit. */
export function places(): Seat[] {
  const out: Seat[] = [], gap = 0.64, back = spec.bench.w / 2 - 0.27;
  for (const [x0, y0, x1, y1] of spec.benches) {
    const l = Math.hypot(x1 - x0, y1 - y0), ux = (x1 - x0) / l, uy = (y1 - y0) / l;
    for (const e of [-1, 1]) for (let s = 0.5 + (e > 0 ? gap / 2 : 0); s < l - 0.45; s += gap) out.push([x0 + ux * s + e * uy * back, y0 + uy * s - e * ux * back, Math.atan2(-e * ux, e * uy)]);
  }
  for (const p of rims()) {
    let run = 0.4;   // on the outer side: the curve runs from its north end round by the west, the bed on its left
    for (let i = 0; i + 1 < p.length; i++) {
      const a = p[i], c = p[i + 1], l = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / l, uy = (c[1] - a[1]) / l;
      for (; run < l; run += gap) out.push([a[0] + ux * run + uy * back, a[1] + uy * run - ux * back, Math.atan2(-ux, uy)]);
      run -= l;
    }
  }
  for (const [x, y] of spec.picnic) for (const e of [-1, 1]) for (const s of [-0.62, 0, 0.62]) out.push([x + s, y + e * 0.74, -e * Math.PI / 2]);
  return out;
}
/** A seat of grey granite along a line: a thick pale cap over a foot set back under it. */
function bench(b: Builder, g: Ground, p: P2[], z: number): void {
  const B = spec.bench, top = z + B.h, under = top - B.cap, [r, l] = sides(p, B.w), [fr, fl] = sides(p, B.w - 0.22), n = p.length - 1;
  const strip = (a: P2[], za: number, c: P2[], zc: number) => { for (let i = 0; i < n; i++) b.poly([[...a[i], za], [...a[i + 1], za], [...c[i + 1], zc], [...c[i], zc]] as P3[]); };
  const turn = (q: P2[]) => q.slice().reverse(), end = (i: number, a: P2[], c: P2[], z0: number, z1: number) => b.poly((i ? [[...a[n], z0], [...c[n], z0], [...c[n], z1], [...a[n], z1]] : [[...c[0], z0], [...a[0], z0], [...a[0], z1], [...c[0], z1]]) as P3[]);
  b.with({ color: BENCH, mat: MAT.plain }, () => { strip(r, under, r, top); strip(turn(l), under, turn(l), top); strip(r, top, l, top); for (const i of [0, 1]) end(i, r, l, under, top); });
  const low = Math.min(...p.map(q => g(q[0], q[1]))) - 0.2;
  b.with({ color: [128, 130, 134], mat: MAT.plain, ao: 0.8 }, () => { strip(fr, low, fr, under); strip(turn(fl), low, turn(fl), under); for (const i of [0, 1]) end(i, fr, fl, low, under); });
}
/** The benches, the seats round the planted beds with what grows in them, the round planters, and the grove's floor and tables. */
function seating(b: Builder, g: Ground): void {
  const high = (p: P2[]) => Math.max(...p.map(q => g(q[0], q[1])));
  const plant = (x: number, y: number, z: number, i: number, k: number) => {
    const r = 0.4 + 0.3 * hash(i, k + 1), c = 0.85 + 0.45 * hash(i, k + 2);
    if (i % 3 === 0) tuft(b, x, y, z, 0.7 + 0.3 * hash(i, k), i * 3 + k);
    else if (i % 3 === 1) b.with({ color: [LEAF[0] * c, LEAF[1] * c, LEAF[2] * c], mat: MAT.plain, ao: 0.9 }, () => b.lathe(x, y, [[r * 0.8, z], [r, z + r * 0.6], [r * 0.7, z + r * 1.2], [0, z + r * 1.5]], 8, [1, 1], i, true));
    else b.with({ color: [164, 58, 50], mat: MAT.plain }, () => { for (let j = 0; j < 6; j++) { const a = j * 1.05 + i; b.beam([x, y, z], [x + 0.3 * Math.cos(a), y + 0.3 * Math.sin(a), z + 0.8 + 0.3 * hash(j, i)], 0.035, 0.035, [Math.sin(a), -Math.cos(a), 0]); } });
  };
  for (const [x0, y0, x1, y1] of spec.benches) { const l = Math.hypot(x1 - x0, y1 - y0), n = Math.ceil(l / 2.5); const p = Array.from({ length: n + 1 }, (_, i): P2 => [x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n]); bench(b, g, p, high(p)); }
  rims().forEach((p, k) => {
    const z = high(p), east = p[0][0] + 0.45, fill = z + spec.bench.h - 0.12;
    b.with({ color: [112, 104, 72], mat: MAT.plain, ao: 0.9 }, () => { for (let i = 0; i + 1 < p.length; i++) b.poly([[...p[i], fill], [...p[i + 1], fill], [east, p[i + 1][1], fill], [east, p[i][1], fill]] as P3[]); });
    bench(b, g, p, z);
    for (let i = 0; i < 110; i++) { const q = p[2 + Math.floor(hash(i, k + 70) * (p.length - 4))], t = 0.1 + 0.8 * hash(i, k + 71), x = q[0] + (east - q[0]) * t, y = q[1] + 0.8 * (hash(i, k + 72) - 0.5); if (Math.min(...p.map(o => Math.hypot(o[0] - x, o[1] - y))) > 1.1) plant(x, y, fill, i, k * 9); }
  });
  for (const [x, y, r] of spec.tubs) { const z = g(x, y); b.with({ color: BENCH, mat: MAT.plain }, () => b.lathe(x, y, [[r * 0.86, z - 0.2], [r, z + 0.62], [r * 0.88, z + 0.62], [r * 0.88, z + 0.54]], 16)); b.with({ color: LEAF, mat: MAT.plain, ao: 0.85 }, () => b.lathe(x, y, [[r * 0.88, z + 0.54], [r * 0.7, z + 0.85], [0, z + 0.95]], 12, [1, 1], 0.4, true)); fir(b, x, y, z + 0.6, 2.4, x); }
  { const G = spec.grove, n = 8, m = 3, at = (k: number, t: number): P2 => { const [a, c] = k ? [G[1], G[4]] : [G[0], G[5]], y = a[1] + (c[1] - a[1]) * t; if (!k) return [a[0] + (c[0] - a[0]) * t, y]; const i = y < G[2][1] ? 1 : y < G[3][1] ? 2 : 3, u = (y - G[i][1]) / (G[i + 1][1] - G[i][1]); return [G[i][0] + (G[i + 1][0] - G[i][0]) * u, y]; };
    const q = (i: number, j: number): P3 => { const a = at(0, i / n), c = at(1, i / n), x = a[0] + (c[0] - a[0]) * j / m, y = a[1] + (c[1] - a[1]) * j / m; return [x, y, g(x, y) + PAVING_M]; };
    b.with({ color: GRAVEL, mat: MAT.plain }, () => { for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b.poly([q(i, j), q(i, j + 1), q(i + 1, j + 1), q(i + 1, j)]); }); }
  for (const [x, y] of spec.picnic) {
    const z = g(x, y) + PAVING_M, f = face(0, x, y);
    b.with({ color: TIMBER, mat: MAT.plain }, () => { solid(b, f, -1, 1, -0.38, 0.38, z + 0.69, z + 0.74); for (const e of [-1, 1]) solid(b, f, -1, 1, e * 0.74 - 0.14, e * 0.74 + 0.14, z + 0.41, z + 0.46); });
    b.with({ color: DARK_TIMBER, mat: MAT.plain }, () => { for (const s of [-0.72, 0.72]) { solid(b, f, s - 0.04, s + 0.04, -0.8, 0.8, z + 0.33, z + 0.41); for (const e of [-1, 1]) b.beam(at(f, s, e * 0.6, z), at(f, s, e * 0.2, z + 0.7), 0.08, 0.08, [f.sx, f.sy, 0]); } });
  }
}
/** Slate blue metal tables and chairs, as the City's 2025 aerial shows them. */
function chairs(b: Builder, g: Ground): void {
  spec.tables.forEach(([x, y], i) => b.with({ color: SEAT, mat: MAT.plain }, () => {
    const z = g(x, y) + PAVING_M; b.lathe(x, y, [[0.22, z], [0.03, z + 0.04], [0.03, z + 0.7], [0.36, z + 0.7], [0.36, z + 0.74], [0, z + 0.74]], 12);
    for (let k = 0; k < 4; k++) {
      const f = chairAt(x, y, i, k);
      b.box(f, -0.21, 0.21, -0.2, 0.2, z + 0.42, z + 0.46, { back: true, bottom: true });
      for (const s of [-0.19, 0.19]) { b.beam(at(f, s, -0.2, z), at(f, s, 0.24, z + 0.86), 0.035, 0.035, [f.sx, f.sy, 0]); b.beam(at(f, s, 0.2, z), at(f, s, -0.18, z + 0.44), 0.035, 0.035, [f.sx, f.sy, 0]); }
      for (const h of [0.58, 0.7, 0.82]) b.box(f, -0.19, 0.19, 0.1 + (h - 0.58) * 0.5, 0.13 + (h - 0.58) * 0.5, z + h, z + h + 0.06, { back: true, bottom: true });
    }
  }));
}

/** The ice resurfacer, parked off the rink's corner. */
export const RESURFACER: [number, number] = [-101.0, 47.6];
function resurfacer(b: Builder, g: Ground): void {
  const [x, y] = RESURFACER, z = g(x, y), f = face(90, x, y);
  b.with({ color: [30, 32, 36], mat: MAT.plain }, () => { for (const s of [-1.1, 1.1]) for (const d of [-0.85, 0.85]) b.with({}, () => solid(b, f, s - 0.4, s + 0.4, d - 0.16, d + 0.16, z, z + 0.78)); });
  b.with({ color: [232, 168, 38], mat: MAT.plain }, () => { solid(b, f, -1.9, 1.7, -0.9, 0.9, z + 0.4, z + 1.15); solid(b, f, -0.1, 1.7, -0.9, 0.9, z + 1.15, z + 1.95); });
  b.with({ color: WHITE, mat: MAT.plain }, () => { solid(b, f, -0.12, 1.72, -0.92, 0.92, z + 1.0, z + 1.1); });
  b.with({ color: [214, 150, 32], mat: MAT.plain }, () => solid(b, f, -2.5, -1.9, -1.05, 1.05, z + 0.08, z + 0.62));
  b.with({ color: ALLOY, mat: MAT.plain }, () => { for (const h of [1.36, 1.7]) solid(b, f, -0.75, -0.2, -0.75, 0.75, z + h - 0.15, z + h + 0.15); });
  b.with({ color: [40, 42, 48], mat: MAT.plain }, () => { solid(b, f, -1.3, -0.8, -0.3, 0.3, z + 1.15, z + 1.4); solid(b, f, -1.38, -1.25, -0.3, 0.3, z + 1.15, z + 1.85); });
}

/** The whole scene. `sun` is how far a shadow runs per metre of height, in the building's axes. */
export function winterMesh(g: Ground, sun: P2): Mesh {
  const b = new Builder(), C = spec.cabin, R = spec.rink;
  paving(b, g); chips(b, g);
  // shadows first, so that what stands on them is drawn over them
  shade(b, g, sun, C.x0, C.y0, C.x1, C.y1, C.eaves + 0.8);
  for (const [x0, y0, x1, y1, e] of spec.tents) shade(b, g, sun, x0, y0, x1, y1, e + 0.5);
  { const z = 0.4; shade(b, g, sun, R.x - R.w / 2 - R.deck + 1.2, R.y - R.l / 2 - R.deck + 1.2, R.x + R.w / 2 + R.deck - 1.2, R.y + R.l / 2 + R.deck, z); }
  for (const [x, y, h] of firs()) shadeRound(b, g, sun, x, y, h * 0.24, h);
  for (const [x0, y0, x1, y1] of planters()) shade(b, g, sun, x0, y0, x1, y1, 0.62);
  for (const [x, y, h] of spec.pots) shadeRound(b, g, sun, x, y, h * 0.22, h);
  for (const [x, y] of spec.lit_trees) shade(b, g, sun, x - 0.62, y - 0.62, x + 0.62, y + 0.62, 0.6);
  for (const [x, y] of spec.tables) shadeRound(b, g, sun, x, y, 0.55, 0.74);
  for (const [x0, y0, x1, y1] of spec.benches) shade(b, g, sun, Math.min(x0, x1) - (x0 === x1 ? 0.45 : 0), Math.min(y0, y1) - (y0 === y1 ? 0.45 : 0), Math.max(x0, x1) + (x0 === x1 ? 0.45 : 0), Math.max(y0, y1) + (y0 === y1 ? 0.45 : 0), spec.bench.h);
  for (const [x, y] of spec.picnic) shade(b, g, sun, x - 1, y - 0.85, x + 1, y + 0.85, 0.5);
  for (const [x, y, r] of spec.tubs) shadeRound(b, g, sun, x, y, r, 1.2);
  shade(b, g, sun, RESURFACER[0] - 0.9, RESURFACER[1] - 1.8, RESURFACER[0] + 0.9, RESURFACER[1] + 1.7, 1.5);
  rink(b, g); cabin(b, g); tents(b, g); garden(b, g); chairs(b, g); seating(b, g); dressing(b, g); resurfacer(b, g);
  return b.mesh();
}
/** The tents, which shade the rest. */
export const winterBoxes = (g: Ground): number[][] => { const C = spec.cabin; return [[C.x0 + 0.3, C.y0 + 0.3, C.x1 - 0.3, C.y1 - 0.3, g(C.x0, C.y0) + C.eaves - 0.2], ...spec.tents.map(([a, c, d, e, h]) => [a + 0.9, c + 0.3, d - 0.3, e - 0.3, g(a, c) + h - 0.2])]; };
