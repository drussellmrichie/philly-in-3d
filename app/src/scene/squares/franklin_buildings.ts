/**
 * Franklin Square's buildings as one near model of its own (detail/page_models.ts): the glass PATCO station house, the snack bar
 * and its canopy, the restroom of 2025 with the brick store behind it, the two golf houses, the party pavilion, and the carousel's tent. The City's
 * footprints have most of them as plain blocks, which stand as measured from far off and with illustrative detail off, and give way to
 * these near by (`sunk`: detail/sink.ts).
 * Places and sizes: data/manual/squares/franklin.yaml. # heuristic: windows, posts, and colours, by eye from photographs.
 */
import { BRICK_SHADER } from '../detail/brick_shader';
import { type Builder, at, face, MAT, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { both, hash } from './parts';
import spec from './franklin.json';

const S = spec.buildings, BLUE: RGB = [58, 104, 168], RED: RGB = [158, 40, 44], GOLD: RGB = [204, 164, 74], GREEN: RGB = [138, 164, 146], WHITE: RGB = [232, 230, 220], FRAME: RGB = [176, 180, 180], DARK: RGB = [52, 60, 64], CEDAR: RGB = [172, 134, 96], PALE: RGB = [206, 212, 212];
const edges = (r: number[][]): { f: Face; h: number; a: P2; c: P2 }[] => r.map((a, i) => { const c = r[(i + 1) % r.length]; return { f: face(Math.atan2(c[1] - a[1], c[0] - a[0]) * 180 / Math.PI, (a[0] + c[0]) / 2, (a[1] + c[1]) / 2), h: Math.hypot(c[0] - a[0], c[1] - a[1]) / 2, a: a as P2, c: c as P2 }; });
/** A four-cornered outline moved out by `d` along both its sides. */
function grow(r: number[][], d: number): P2[] {
  const e = edges(r), n = r.length;
  return r.map((p, i): P2 => { const a = e[(i + n - 1) % n].f, c = e[i].f, k = d / (1 + a.dx * c.dx + a.dy * c.dy); return [p[0] + (a.dx + c.dx) * k, p[1] + (a.dy + c.dy) * k]; });
}
/** A hipped roof over a four-cornered outline: metal with standing seams, its ridge along the long side. */
function hip(b: Builder, r: P2[], z: number, top: number, color: RGB): void {
  const l = (i: number) => Math.hypot(r[(i + 1) % 4][0] - r[i][0], r[(i + 1) % 4][1] - r[i][1]), long = l(0) + l(2) > l(1) + l(3) ? 0 : 1, q = [0, 1, 2, 3].map(i => r[(i + long) % 4]), A = Math.max(l(0), l(1)), B = Math.min(l(0), l(1));
  const mid = (a: P2, c: P2): P2 => [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2], m0 = mid(q[3], q[0]), m1 = mid(q[1], q[2]), k = Math.min(0.5, B / 2 / A), R = (t: number): P3 => [m0[0] + (m1[0] - m0[0]) * t, m0[1] + (m1[1] - m0[1]) * t, top], P = (p: P2): P3 => [p[0], p[1], z], [r0, r1] = [R(k), R(1 - k)];
  const planes: P3[][] = k > 0.499 ? q.map((p, i) => [P(p), P(q[(i + 1) % 4]), r0]) : [[P(q[0]), P(q[1]), r1, r0], [P(q[1]), P(q[2]), r1], [P(q[2]), P(q[3]), r0, r1], [P(q[3]), P(q[0]), r0]];
  for (const pl of planes) {
    b.with({ color, mat: MAT.plain }, () => b.poly(pl));
    // the seams: thin raised lines from the eaves up to the ridge or a hip
    const [a, c] = pl, len = Math.hypot(c[0] - a[0], c[1] - a[1]), t: P2 = [(c[0] - a[0]) / len, (c[1] - a[1]) / len], up: P2 = [-t[1], t[0]], tops = pl.slice(2).map(p => ({ s: (p[0] - a[0]) * t[0] + (p[1] - a[1]) * t[1], d: (p[0] - a[0]) * up[0] + (p[1] - a[1]) * up[1] }));
    const hi = Math.max(...tops.map(p => p.s)), lo = Math.min(...tops.map(p => p.s)), run = tops[0].d;
    b.with({ color: color.map(v => v * 0.82) as unknown as RGB, mat: MAT.plain }, () => { for (let s = 0.55; s < len - 0.3; s += 0.55) { const g = s < lo ? s / lo : s > hi ? (len - s) / (len - hi) : 1, d = run * g, w = 0.022, E = (x: number, y: number, o: number): P3 => [a[0] + t[0] * x + up[0] * y, a[1] + t[1] * x + up[1] * y, z + (top - z) * y / run + o]; b.poly([E(s - w, 0, 0.03), E(s + w, 0, 0.03), E(s + w, d, 0.03), E(s - w, d, 0.03)]); } });
  }
  b.with({ color: [120, 116, 104], mat: MAT.plain }, () => { b.poly(r.map((p): P3 => [p[0], p[1], z - 0.14]).reverse()); });
  for (const e of edges(r)) b.with({ color: WHITE }, () => b.rect(e.f, -e.h, e.h, 0, z - 0.14, z));
}
const windows = (b: Builder, f: Face, h: number, z0: number, z1: number, pitch: number, frame: RGB, d = 0.02) => {
  const n = Math.max(1, Math.round((2 * h - 0.6) / pitch)), w = (2 * h - 0.6) / n;
  for (let i = 0; i < n; i++) { const c = -h + 0.3 + (i + 0.5) * w, k = w / 2 - 0.12; b.with({ color: frame }, () => b.box(f, c - k - 0.06, c + k + 0.06, 0, d, z0 - 0.06, z1 + 0.06, { bottom: true })); b.with({ color: DARK, mat: MAT.dark }, () => { b.rect(f, c - k, c - 0.03, d + 0.01, z0, z1); b.rect(f, c + 0.03, c + k, d + 0.01, z0, z1); }); }
};

/** The station house: walls of glass leaning out a little under a tilted roof, planted on top, and a taller box over the lift. */
function station(b: Builder): void {
  const q = S.station, [z0, zu, zv] = q.eave, [u0, v0] = q.from, H = (p: P2) => z0 + zu * (p[0] - u0) + zv * (p[1] - v0), inner = grow(q.ring, -0.9), lean = grow(q.ring, -0.35), n = 4;
  b.with({ color: [120, 122, 120] }, () => { for (const e of edges(grow(q.ring, -0.8))) b.box(e.f, -e.h, e.h, -0.2, 0, -0.4, 0.5, {}); });
  for (let i = 0; i < n; i++) {
    const a = inner[i], c = inner[(i + 1) % n], A = lean[i], C = lean[(i + 1) % n], len = Math.hypot(c[0] - a[0], c[1] - a[1]), m = Math.round(len / 1.5), top = (p: P2) => H(p) - 0.45;
    const X = (t: number, z: number): P3 => { const lo: P2 = [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t], hi: P2 = [A[0] + (C[0] - A[0]) * t, A[1] + (C[1] - A[1]) * t]; return [lo[0] + (hi[0] - lo[0]) * z, lo[1] + (hi[1] - lo[1]) * z, 0.5 + (top(hi) - 0.5) * z]; };
    for (let k = 0; k < m; k++) { b.with({ color: hash(k, i) > 0.6 ? [74, 90, 98] : [62, 76, 84], mat: MAT.dark }, () => b.poly([X(k / m, 0), X((k + 1) / m, 0), X((k + 1) / m, 1), X(k / m, 1)])); }
    b.with({ color: FRAME }, () => {
      const f = face(Math.atan2(c[1] - a[1], c[0] - a[0]) * 180 / Math.PI), o: P3 = [-f.dx, -f.dy, 0];
      for (let k = 0; k <= m; k++) b.beam(X(k / m, 0), X(k / m, 1), 0.06, -0.07, o); for (const z of [0.27, 0.54, 0.8]) b.beam(X(0, z), X(1, z), 0.05, -0.05, o);
    });
  }
  const deck = (r: P2[], up: number, flip = false) => { const ps = r.map((p): P3 => [p[0], p[1], H(p) + up]); b.poly(flip ? ps.reverse() : ps); };
  b.with({ color: [214, 216, 214] }, () => { deck(q.ring as P2[], 0); deck(q.ring as P2[], -0.42, true); q.ring.forEach((p, i) => { const c = q.ring[(i + 1) % n] as P2, a = p as P2; b.poly([[a[0], a[1], H(a) - 0.42], [c[0], c[1], H(c) - 0.42], [c[0], c[1], H(c)], [a[0], a[1], H(a)]]); }); });
  b.with({ color: [124, 108, 84], mat: MAT.carved }, () => deck(grow(q.ring, -0.9), 0.05));
  const [x0, y0, x1, y1, z] = q.room, N = face(0);
  b.with({ color: [196, 200, 200] }, () => b.box(N, x0, x1, -y1, -y0, 5, z, { back: true })); b.with({ color: [150, 154, 154] }, () => b.box(N, x0 + 0.4, x1 - 0.4, -y1 + 0.4, -y0 - 0.4, z, z + 0.02, { back: true }));
  b.with({ color: [158, 184, 190] }, () => { deck([[-57, -46.6], [-41.4, -44.8], [-41, -42.4], [-57, -44.2]], 0.09); });
  // the entrance in the south wall: a pale frame round dark doors, and the red sign of PATCO over it
  const e = edges(grow(q.ring, -0.7))[1], d = q.door;
  b.with({ color: PALE }, () => { b.box(e.f, -3.2, 3.6, -0.3, 1.1, d, d + 0.35, { bottom: true }); for (const s of [-3.2, 3.3]) b.box(e.f, s, s + 0.3, -0.3, 1.1, -0.3, d, {}); });
  b.with({ color: DARK, mat: MAT.dark }, () => b.box(e.f, -2.9, 3.3, -0.2, 0.25, 0, d, {})); b.with({ color: PALE }, () => { for (let i = 0; i <= 6; i++) b.box(e.f, -2.9 + i * 1.03 - 0.04, -2.9 + i * 1.03 + 0.04, 0.25, 0.3, 0, d, {}); });
  b.with({ color: [190, 36, 44] }, () => b.extrude(e.f, [...Array(14).keys()].map((k): P2 => [-4.6 + 0.95 * Math.cos(k / 7 * Math.PI), 4.35 + 0.42 * Math.sin(k / 7 * Math.PI)]), 0.5, 0.62));
  b.with({ color: WHITE }, () => { for (let i = 0; i < 5; i++) b.box(e.f, -3.3 + i * 0.62, -2.88 + i * 0.62, 0.5, 0.6, 4.12, 4.58, { bottom: true }); });
}
/** The snack bar: a white kiosk under a hipped green roof with a small lantern, and the canopy over the tables behind it. */
function snackBar(b: Builder): void {
  const q = S.snack_bar, wall = grow(q.ring, -0.75);
  for (const e of edges(wall)) { b.with({ color: WHITE }, () => { b.rect(e.f, -e.h, e.h, 0, -0.4, q.eaves); for (let z = 0.3; z < 1; z += 0.2) b.box(e.f, -e.h, e.h, 0, 0.015, z, z + 0.02, {}); }); windows(b, e.f, e.h, 1.1, 2.4, 1.5, [128, 96, 68]); }
  hip(b, q.ring as P2[], q.eaves, q.top, GREEN);
  const c: P2 = [q.ring.reduce((s, p) => s + p[0], 0) / 4, q.ring.reduce((s, p) => s + p[1], 0) / 4], f = face(Math.atan2(q.ring[1][1] - q.ring[0][1], q.ring[1][0] - q.ring[0][0]) * 180 / Math.PI, c[0], c[1]), k = 0.55, z = q.top;
  b.with({ color: WHITE }, () => b.box(f, -k, k, -k, k, z - 0.4, z + 0.75, { back: true })); b.with({ color: DARK, mat: MAT.louver }, () => { for (let i = 0; i < 4; i++) b.rect({ ...face(i * 90 + Math.atan2(f.sy, f.sx) * 180 / Math.PI, c[0], c[1]) }, -k + 0.12, k - 0.12, k + 0.01, z + 0.1, z + 0.62); });
  const o = k + 0.2, p = [at(f, -o, o, z + 0.75), at(f, o, o, z + 0.75), at(f, o, -o, z + 0.75), at(f, -o, -o, z + 0.75)], t = at(f, 0, 0, z + 1.3); b.with({ color: GREEN }, () => p.forEach((a, i) => b.poly([a, p[(i + 1) % 4], t]))); b.with({ color: GREEN }, () => b.lathe(t[0], t[1], [[0.04, z + 1.2], [0.03, q.cupola - 0.1], [0.001, q.cupola]], 6));
  // the canopy: two slopes that meet in a valley, on thin posts
  const y = q.canopy, [A, B, C, E] = y.ring, V = (a: number[], c2: number[], m: number, h: number): P3 => [a[0] + (c2[0] - a[0]) * m, a[1] + (c2[1] - a[1]) * m, h], m = 0.42;
  const rows: P3[][] = [[V(A, E, 0, y.low + 0.35), V(B, C, 0, y.low + 0.35)], [V(A, E, m, y.low), V(B, C, m, y.low)], [V(A, E, 1, y.high), V(B, C, 1, y.high)]];
  b.with({ color: [92, 98, 102] }, () => { for (let i = 0; i < 2; i++) { const r = [rows[i][0], rows[i][1], rows[i + 1][1], rows[i + 1][0]]; b.poly(r); b.poly(r.map((s): P3 => [s[0], s[1], s[2] - 0.12]).reverse()); } });
  b.with({ color: [70, 74, 76] }, () => { for (let i = 0; i < 2; i++) for (const j of [0, 1]) { const a = rows[i][j], c2 = rows[i + 1][j], r: P3[] = [[a[0], a[1], a[2] - 0.12], [c2[0], c2[1], c2[2] - 0.12], c2, a]; b.poly(r); b.poly(r.slice().reverse()); } const a = rows[2][1], c2 = rows[2][0]; b.poly([[a[0], a[1], a[2] - 0.12], [c2[0], c2[1], c2[2] - 0.12], c2, a]);
    for (const u of [0.05, 0.5, 0.95]) for (const w of [0.12, 0.92]) { const s0 = V(A, E, w, 0), s1 = V(B, C, w, 0), h = w < m ? y.low + 0.15 : y.low + (y.high - y.low) * (w - m) / (1 - m) - 0.1; b.lathe(s0[0] + (s1[0] - s0[0]) * u, s0[1] + (s1[1] - s0[1]) * u, [[0.06, -0.3], [0.06, h]], 7); } });
}
/** The restroom: pale panels and cedar slats under a wide low roof; the brick store behind it. */
function restroom(b: Builder): void {
  const q = S.restroom, wall = grow(q.ring, -0.95);
  edges(wall).forEach((e, i) => {
    b.with({ color: [92, 96, 98] }, () => b.rect(e.f, -e.h, e.h, 0, -0.4, 0.3)); b.with({ color: PALE }, () => b.rect(e.f, -e.h, e.h, 0, 0.3, 2.35)); b.with({ color: CEDAR }, () => b.rect(e.f, -e.h, e.h, 0, 2.35, q.eaves));
    b.with({ color: [150, 158, 160] }, () => { for (let s = -e.h + 0.9; s < e.h - 0.3; s += 0.9) b.box(e.f, s - 0.015, s + 0.015, 0, 0.012, 0.3, 2.35, {}); });
    if (i) return;                                                      // the side toward the fountain: the way in, between slats
    b.with({ color: CEDAR }, () => { b.box(e.f, -2.6, 2.6, 0, 0.03, 0, 2.35, {}); for (const s of [-2.5, -2.25, -2.0, 1.95, 2.2, 2.45]) b.box(e.f, s - 0.04, s + 0.04, 0.03, 0.28, 0, 2.35, {}); }); b.with({ color: DARK, mat: MAT.dark }, () => { for (const s of [-1.2, 1.2]) b.rect(e.f, s - 0.55, s + 0.55, 0.04, 0, 2.2); });
    b.with({ color: WHITE }, () => { for (let k = 0; k < 9; k++) b.box(e.f, -0.95 + k * 0.215, -0.81 + k * 0.215, 0, 0.05, 2.5, 2.7, {}); });
  });
  hip(b, q.ring as P2[], q.eaves, q.top, [118, 146, 118]);
  const s = S.store;
  for (const e of edges(s.ring)) { b.with({ color: [150, 78, 60], mat: MAT.brick }, () => b.rect(e.f, -e.h, e.h, 0, -0.4, s.height - 0.2)); b.with({ color: [206, 198, 180] }, () => b.box(e.f, -e.h - 0.04, e.h + 0.04, -0.25, 0.05, s.height - 0.2, s.height, { bottom: true })); }
  b.with({ color: [134, 122, 106] }, () => b.poly(s.ring.map((p): P3 => [p[0], p[1], s.height - 0.04])));
}
/** The two golf houses: white, green-roofed, each with a cross gable toward the way in between them. */
function golfHouses(b: Builder): void {
  const g = S.golf_houses, [v0, v1] = g.v, [c0, c1] = g.cross.v, z = g.eaves, w = g.half - 0.35, vm = (c0 + c1) / 2, mid = (g.ridges[0] + g.ridges[1]) / 2;
  for (const r of g.ridges) {
    const way = r < mid ? 1 : -1, x1 = r + way * g.cross.reach, F = face(0, r, 0);
    const wall: P2[] = [[r - w, v0 + 0.35], [r + w, v0 + 0.35], [r + w, v1 - 0.35], [r - w, v1 - 0.35]];
    for (const e of edges(wall)) { b.with({ color: WHITE }, () => { b.rect(e.f, -e.h, e.h, 0, -0.4, z); for (let y = 0.4; y < z; y += 0.4) b.box(e.f, -e.h, e.h, 0, 0.012, y, y + 0.02, {}); }); windows(b, e.f, e.h, 1.1, 2.4, 1.9, [58, 84, 66]); }
    b.with({ color: WHITE }, () => { b.poly([[r - g.half, v0 + 0.35, z], [r + g.half, v0 + 0.35, z], [r, v0 + 0.35, g.top]]); b.poly([[r + g.half, v1 - 0.35, z], [r - g.half, v1 - 0.35, z], [r, v1 - 0.35, g.top]]); });
    b.with({ color: [58, 84, 66], mat: MAT.dark }, () => b.extrude(F, [...Array(12).keys()].map((k): P2 => [0.28 * Math.cos(k / 6 * Math.PI), z + 0.45 + 0.28 * Math.sin(k / 6 * Math.PI)]), -v0 - 0.4, -v0 - 0.32));
    const roof = (a: P3, c: P3, d: P3, e: P3) => { const ps = [a, c, d, e]; b.with({ color: GREEN }, () => b.poly(ps)); b.with({ color: WHITE, ao: 0.7 }, () => b.poly(ps.map((p): P3 => [p[0], p[1], p[2] - 0.12]).reverse())); b.with({ color: [112, 136, 118] }, () => { const n = Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) / 0.55), L = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t + 0.03]; for (let k = 1; k < n; k++) b.poly([L(a, c, k / n - 0.004), L(a, c, k / n + 0.004), L(e, d, k / n + 0.004), L(e, d, k / n - 0.004)]); }); };
    roof([r + g.half, v0, z], [r + g.half, v1, z], [r, v1, g.top], [r, v0, g.top]); roof([r - g.half, v1, z], [r - g.half, v0, z], [r, v0, g.top], [r, v1, g.top]);
    b.with({ color: WHITE }, () => { for (const y of [v0, v1]) for (const e of [-1, 1]) { const q: P3[] = [[r + e * g.half, y, z - 0.16], [r, y, g.top - 0.16], [r, y, g.top + 0.03], [r + e * g.half, y, z + 0.03]]; b.poly(q); b.poly(q.slice().reverse()); } });
    // the cross gable, whose end faces the way in: half of it stands open on posts
    const t = g.cross.top, xs = [r, x1].sort((a, c) => a - c), low = g.eaves - 0.3;
    roof([xs[0], c0, low], [xs[1], c0, low], [xs[1], vm, t], [xs[0], vm, t]); roof([xs[1], c1, low], [xs[0], c1, low], [xs[0], vm, t], [xs[1], vm, t]);
    b.with({ color: WHITE }, () => { const q: P3[] = [[x1, c0, low - 0.1], [x1, c1, low - 0.1], [x1, vm, t]]; b.poly(q); b.poly(q.slice().reverse()); for (const y of [c0 + 0.35, vm - 1.1, vm + 1.1, c1 - 0.35]) b.box(face(0, x1 - way * 0.3, y), -0.09, 0.09, -0.09, 0.09, -0.4, low + (y > c0 + 1 && y < c1 - 1 ? 0.4 : 0), { back: true, top: false }); b.box(face(90, x1 - way * 0.3, vm), -(c1 - c0) / 2 + 0.3, (c1 - c0) / 2 - 0.3, -0.06, 0.06, low - 0.3, low - 0.05, { back: true, bottom: true }); });
  }
  // the beam between the two, with the course's sign
  const a = g.ridges[0] + g.cross.reach, c = g.ridges[1] - g.cross.reach, f = face(0, 0, vm);
  b.with({ color: WHITE }, () => b.box(f, a - 0.3, c + 0.3, -0.1, 0.1, 3.3, 3.55, { back: true, bottom: true })); b.with({ color: [44, 92, 66] }, () => b.box(f, mid - 0.62, mid + 0.62, 0.1, 0.16, 3.05, 3.8, { back: true, bottom: true }));
}
/** The party pavilion: a broad pyramid roof on posts. */
function pavilion(b: Builder): void {
  const p = S.pavilion, [u, v] = p.at, f = face(p.turn, u, v), k = p.half, r = [[-k, k], [k, k], [k, -k], [-k, -k]].map(([s, d]) => at(f, s, d, 0).slice(0, 2) as P2);
  hip(b, r, p.eaves, p.top, [148, 168, 152]);
  b.with({ color: [186, 180, 166] }, () => b.box(f, -k + 0.5, k - 0.5, -k + 0.5, k - 0.5, -0.4, 0.07, { back: true }));
  b.with({ color: WHITE }, () => { for (const s of [-1, -0.34, 0.34, 1]) for (const d of [-1, -0.34, 0.34, 1]) if (Math.max(Math.abs(s), Math.abs(d)) === 1) { const q = at(f, s * (k - 0.8), d * (k - 0.8), 0), g = face(p.turn, q[0], q[1]); b.box(g, -0.12, 0.12, -0.12, 0.12, -0.3, p.eaves - 0.1, { back: true, top: false }); b.box(g, -0.2, 0.2, -0.2, 0.2, 0, 0.7, { back: true }); } });
  b.with({ color: [150, 124, 96] }, () => { for (const s of [-3.6, 0, 3.6]) for (const d of [-3.4, 0, 3.4]) { const q = at(f, s, d, 0), g = face(p.turn, q[0], q[1]); b.box(g, -0.95, 0.95, -0.36, 0.36, 0.7, 0.76, { back: true, bottom: true }); b.box(g, -0.7, 0.7, -0.08, 0.08, 0.07, 0.7, { back: true, top: false }); for (const e of [-0.8, 0.55]) b.box(g, -0.95, 0.95, e, e + 0.25, 0.42, 0.47, { back: true, bottom: true }); } });
}

/** The carousel: horses in three rings under a blue and white striped tent with red panels. */
function carousel(b: Builder): void {
  const c = spec.carousel, [u, v] = c.at, n = 24, ring = (r: number, i: number, z: number): P3 => { const t = i / n * 2 * Math.PI; return [u + r * Math.cos(t), v + r * Math.sin(t), z]; };
  b.with({ color: [150, 116, 82] }, () => b.lathe(u, v, [[c.r - 0.15, -0.3], [c.r - 0.15, 0.24], [0.001, 0.24]], 36));
  // the tent in stripes, a little hollow, and its underside
  for (let i = 0; i < n; i++) {
    b.with({ color: i % 2 ? WHITE : BLUE }, () => { const mid = c.r * 0.52, zm = c.eaves + 0.42 + (c.top - c.eaves - 0.42) * 0.42; b.poly([ring(c.r, i, c.eaves + 0.42), ring(c.r, i + 1, c.eaves + 0.42), ring(mid, i + 1, zm), ring(mid, i, zm)]); b.poly([ring(mid, i, zm), ring(mid, i + 1, zm), ring(0.5, i + 1, c.top - 0.12), ring(0.5, i, c.top - 0.12)]); });
    // the rounding boards: red panels between gold ones
    const s = i % 2 ? RED : [176, 58, 48] as RGB;
    b.with({ color: s }, () => b.poly([ring(c.r - 0.12, i, c.eaves - 0.42), ring(c.r - 0.12, i + 1, c.eaves - 0.42), ring(c.r + 0.06, i + 1, c.eaves + 0.42), ring(c.r + 0.06, i, c.eaves + 0.42)]));
    b.with({ color: i % 2 ? WHITE : GOLD }, () => { const A = (f: number, z: number): P3 => { const p = ring(c.r - 0.12 + 0.18 * z + 0.02, i, 0), q = ring(c.r - 0.12 + 0.18 * z + 0.02, i + 1, 0); return [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, c.eaves - 0.42 + 0.84 * z]; }; b.poly([A(0.24, 0.24), A(0.76, 0.24), A(0.76, 0.78), A(0.24, 0.78)]); });
  }
  b.with({ color: GOLD }, () => { for (const [r, z] of [[c.r - 0.1, c.eaves - 0.44], [c.r + 0.1, c.eaves + 0.44]]) b.lathe(u, v, [[r, z - 0.05], [r + 0.05, z], [r, z + 0.05]], 36); });
  b.with({ color: [120, 82, 60], ao: 0.6 }, () => b.lathe(u, v, [[0.001, c.eaves + 0.1], [c.r - 0.14, c.eaves - 0.3]], 30));
  b.with({ color: BLUE }, () => b.lathe(u, v, [[0.56, c.top - 0.2], [0.56, c.top], [0.3, c.top + 0.2], [0.34, c.top + 0.34], [0.16, c.top + 0.5], [0.05, c.top + 0.9], [0.001, c.tip]], 10, [1, 1], 0, true));
  // the drum in the middle, with its painted panels
  for (let i = 0; i < 12; i++) b.with({ color: i % 3 ? [196, 170, 108] : RED }, () => b.poly([ring(1.5, i * 2, 0.24), ring(1.5, i * 2 + 2, 0.24), ring(1.7, i * 2 + 2, c.eaves), ring(1.7, i * 2, c.eaves)]));
  const coats: RGB[] = [[232, 226, 212], [96, 66, 46], [46, 42, 42], [178, 140, 96], [150, 156, 160], [80, 130, 104]];
  for (const [r, m, k] of [[4.45, 15, 1], [3.55, 12, 0.92], [2.7, 9, 0.84]] as const) for (let i = 0; i < m; i++) {
    const t = (i + r * 0.37) / m * 2 * Math.PI, x = u + r * Math.cos(t), y = v + r * Math.sin(t), z = 0.62 + 0.32 * hash(i, r), hx = -Math.sin(t), hy = Math.cos(t), Q = (a: number, side: number, h: number, w: number): [number, number, number, number] => [x + hx * a * k + Math.cos(t) * side * k, y + hy * a * k + Math.sin(t) * side * k, z + h * k, w * k];
    b.with({ color: GOLD, mat: MAT.metal }, () => b.lathe(x, y, [[0.025, 0.24], [0.025, c.eaves]], 5));
    b.with({ color: coats[Math.floor(hash(i, r, 2) * coats.length)] }, () => {
      b.limb([Q(-0.46, 0, 0.42, 0.17), Q(0, 0, 0.4, 0.19), Q(0.4, 0, 0.46, 0.17)], 7); b.limb([Q(0.42, 0, 0.5, 0.12), Q(0.64, 0, 0.9, 0.08), Q(0.86, 0, 0.8, 0.05)], 6);
      both(e => { b.limb([Q(-0.46, e * 0.1, 0.36, 0.08), Q(-0.66, e * 0.1, 0.06, 0.04), Q(-0.86, e * 0.1, -0.1, 0.04)], 5); b.limb([Q(0.4, e * 0.1, 0.36, 0.07), Q(0.68, e * 0.1, 0.2, 0.04), Q(0.62, e * 0.1, -0.06, 0.04)], 5); });
    });
    b.with({ color: hash(i, r, 3) > 0.5 ? RED : BLUE }, () => b.limb([Q(-0.14, 0, 0.56, 0.12), Q(0.1, 0, 0.55, 0.12)], 6));
  }
}

const box = (r: number[][], inner: number, z: number) => { const c = [0, 1].map(k => r.reduce((s, p) => s + p[k], 0) / r.length); return [c[0] - inner, c[1] - inner, c[0] + inner, c[1] + inner, z]; };
/** One model for each, as each stands on its own ground; `square` holds the middle of its City footprint, and the restroom's that of the store. */
const one = (id: string, stands: P2, square: NearModel['square'], make: (b: Builder) => void, boxes: number[][]): NearModel => ({ id: `franklin-square-${id}`, place: spec.place, square, stands, reach: 85, height: 8, sunk: true, over: 1.5, near: 1000, make: 1700, steps: b => [() => make(b)], boxes: () => boxes });
export const FRANKLIN_SQUARE_NEAR: NearModel[] = [
  one('station', [-46, -63.5], [-56, -61, -40, -44], station, [[-55, -58, -42, -45, 5]]),
  one('snack-bar', [20, 8], [19, 2, 29, 14], snackBar, [box(S.snack_bar.ring, 2.4, 3.2)]),
  { ...one('restroom', [21.5, -11], [26, -20, 35, -10.2], restroom, [box(S.restroom.ring, 2.8, 3)]), extra: BRICK_SHADER },
  one('golf-houses', [0, 28], [-11, 28, 10, 37], golfHouses, S.golf_houses.ridges.map(r => [r - 2.4, 28.2, r + 2.4, 35.8, 3.8])),
  one('carousel', [-26.3, 13.2], [-38, 8, -28, 18], carousel, [[-37, 9.2, -29, 17.2, 3.2]]),
  one('pavilion', [-61.7, 36], [-68, 37, -55, 50], pavilion, [[-65.5, 39.6, -57.9, 47.2, 3]]),
];
export const PAGE = FRANKLIN_SQUARE_NEAR;
