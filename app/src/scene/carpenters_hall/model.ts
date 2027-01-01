/**
 * Carpenters' Hall in detail (detail/near.ts): a brick cross with a gable on each arm, three tall round-headed windows over
 * balusters on the north front, a pedimented doorway up six steps, and an eight-sided cupola with a dome and a gilded vane.
 * The plan and the openings are a drawing of about 1898 in the Historic American Buildings Survey, set on the City's
 * footprint and the 2025 LiDAR's roof (carpenters_hall.json); docs/design/landmarks.md, "Landmarks in detail".
 */
import spec from './carpenters_hall.json';
import { arcPoints, at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { shutters, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, run, string } from '../detail/order';

const { arms: [X, Y, XN, YN], base: BASE, belt: BELT, eave: E, ridge: R, stacks: [SX, SY, SZ], cupola: C } = spec;
const BRICK: RGB = [142, 78, 64], TRIM: RGB = [232, 225, 204], STONE: RGB = [188, 184, 172], WOOD: RGB = [118, 109, 98], LEAD: RGB = [168, 180, 186], GILT: RGB = [196, 156, 70], FOOT = -0.8, O = 0.62;
const brick = (b: Builder, g: () => void) => b.with({ color: BRICK, mat: MAT.brick }, g), white = (b: Builder, g: () => void) => b.with({ color: TRIM, mat: MAT.plain }, g), stone = (b: Builder, g: () => void) => b.with({ color: STONE, mat: MAT.plain }, g);
const RING: P2[] = [[-XN, -YN], [XN, -YN], [XN, -Y], [X, -Y], [X, Y], [XN, Y], [XN, YN], [-XN, YN], [-XN, Y], [-X, Y], [-X, -Y], [-XN, -Y]];
const LOW = [2.05, 3.95], TOP = [6.85, 8.75], PANES = { lights: 4, bars: 6, depth: 0.14, frame: TRIM, sill: STONE } as const;

/** A flat-headed window in a wide wooden frame with a keystone; downstairs with its shutters folded back or closed. */
function plain(b: Builder, f: Face, d: number, c: number, [z0, z1]: number[], shut: 'none' | 'open' | 'closed'): Opening {
  const w = 1.12, o = window(b, f, d, c, w, z0, z1, PANES), t = 0.16;
  white(b, () => { b.band(f, [[c - w / 2, z0], [c - w / 2, z1], [c + w / 2, z1], [c + w / 2, z0]], [[c - w / 2 - t, z0], [c - w / 2 - t, z1 + t + 0.06], [c + w / 2 + t, z1 + t + 0.06], [c + w / 2 + t, z0]], d, d + 0.06); b.extrude(f, [[c - 0.08, z1], [c + 0.08, z1], [c + 0.13, z1 + 0.34], [c - 0.13, z1 + 0.34]], d, d + 0.1); });
  if (shut === 'open') shutters(b, f, d + 0.02, c, w + 2 * t, z0, z1 + 0.1, TRIM); else if (shut === 'closed') shutters(b, f, d + 0.05, c, w + 0.1, z0, z1, TRIM, true);
  return o;
}
/** A wall in two storeys over the basement; `door` is the gap in the basement's face, its half width and its sill. */
const wall = (b: Builder, f: Face, d: number, s0: number, s1: number, lo: Opening[], hi: Opening[], door?: [number, number]): void => brick(b, () => { if (door) { b.rect(f, s0, -door[0], d + 0.1, FOOT, BASE); b.rect(f, door[0], s1, d + 0.1, FOOT, BASE); b.rect(f, -door[0], door[0], d + 0.1, FOOT, door[1]); } else b.rect(f, s0, s1, d + 0.1, FOOT, BASE); if (lo.length) b.wall(f, d, s0, s1, BASE, BELT, lo); b.with({ ledge: [E - 0.6, 0.5] }, () => b.wall(f, d, s0, s1, BELT, E - 0.3, hi)); });
const between = (a: number, e: number, cuts: Opening[], g: (p: number, q: number) => void) => { const c = [a, ...cuts.flatMap(o => [o.c - o.w / 2 - 0.2, o.c + o.w / 2 + 0.2]).sort((p, q) => p - q), e]; for (let i = 0; i < c.length; i += 2) if (c[i + 1] > c[i]) g(c[i], c[i + 1]); };

/** The gable of an arm: brick within a dentilled raking cornice. `h` is the arm's half width, `d` its wall. */
function gable(b: Builder, f: Face, d: number, h: number): void {
  const w = h + O, k = (R - E) / w, zi = R - 0.1;
  brick(b, () => b.extrude(f, [[-h, E - 0.32], [h, E - 0.32], [h, R - k * h - 0.12], [0, zi - 0.02], [-h, R - k * h - 0.12]], d - 0.3, d));
  white(b, () => { b.band(f, [[-w + 0.95, E], [0, R - 0.95 * k], [w - 0.95, E]], [[-w, E], [0, R], [w, E]], d, d + 0.3); b.band(f, [[-w + 0.42, E], [0, R - 0.42 * k], [w - 0.42, E]], [[-w, E], [0, R], [w, E]], d + 0.3, d + O); });
  white(b, () => { const l = Math.hypot(w, R - E), n = Math.floor(l / 0.3); for (const s of [-1, 1]) for (let i = 3; i < n - 1; i++) { const t = i / n, q = s * w * (1 - t), z = E + (R - E) * t - 0.62; b.box(f, q - 0.07, q + 0.07, d + 0.3, d + 0.4, z, z + 0.14, { bottom: true }); } });
}
function north(b: Builder): void {
  const f = face(180), d = YN, lo = [-3.06, 3.06].map(c => plain(b, f, d, c, LOW, c < 0 ? 'open' : 'closed')), door: Opening = { c: 0, w: 1.4, z0: 1.05, z1: 3.3, rise: 0.7, depth: 0.32, fill: 'open' }, w = 1.12, r = w / 2;
  const hi = [-3.02, 0, 3.02].map(c => window(b, f, d, c, w, 6.8, 8.35, { ...PANES, rise: r, bars: 8, sill: null }));
  wall(b, f, d, -XN, XN, [...lo, door], hi, [0.7, 1.05]);
  white(b, () => {
    for (const o of hi) {
      const t = 0.24, l = o.c - r, e = o.c + r; b.band(f, [[l, 6.7], ...arcPoints(o), [e, 6.7]], [[l - t, 6.7], ...arcPoints(o, 10, t), [e + t, 6.7]], d, d + 0.1);
      b.extrude(f, [[o.c - 0.08, 8.35 + r], [o.c + 0.08, 8.35 + r], [o.c + 0.14, 8.72 + r], [o.c - 0.14, 8.72 + r]], d, d + 0.17);
      for (const s of [-1, 1]) b.box(f, o.c + s * (r + 0.12) - 0.14, o.c + s * (r + 0.12) + 0.14, d, d + 0.26, 5.85, 6.7);
      b.box(f, l - t - 0.04, e + t + 0.04, d, d + 0.3, 6.66, 6.8, { bottom: true });
      for (let i = 0; i < 5; i++) { const [x, y] = at(f, l + 0.12 + i * (w - 0.24) / 4, d + 0.15, 0); b.lathe(x, y, [[0.05, 5.88], [0.09, 6.05], [0.075, 6.2], [0.04, 6.42], [0.07, 6.55], [0.07, 6.66]], 6, [1, 1], 0, true); }
    }
    between(-XN, XN, hi, (p, q) => b.box(f, p, q, d, d + 0.06, 6.68, 6.8, { bottom: true }));
    b.sweep([[XN, YN - 0.02], [-XN, YN - 0.02]], false, [[0, 5.4], [0.1, 5.44], [0.16, 5.56], [0.34, 5.62], [0.36, 5.8], [0, 5.86]]);
  });
  b.with({ color: [104, 58, 50], mat: MAT.plain }, () => { for (const o of hi) b.rect(f, o.c - r, o.c + r, d + 0.012, 5.86, 6.66); });
  // the round bosses in the wall
  b.with({ color: [58, 52, 50], mat: MAT.iron }, () => { for (const s of [-4.45, -1.5, 1.5, 4.45]) b.extrude(f, Array.from({ length: 8 }, (_, i): P2 => [s + 0.17 * Math.cos(i * Math.PI / 4), 8.45 + 0.17 * Math.sin(i * Math.PI / 4)]), d, d + 0.05); });
  // the doorway: a pair of leaves under a fan, in a pedimented case with half columns
  const e = d - 0.32;
  b.with({ color: [0, 0, 100], mat: MAT.pane }, () => { const q = arcPoints(door); for (let i = 0; i + 1 < q.length; i++) b.poly([at(f, q[i][0], e, 3.3), at(f, q[i + 1][0], e, 3.3), at(f, q[i + 1][0], e, q[i + 1][1]), at(f, q[i][0], e, q[i][1])], [[1.1, 0.6], [1.9, 0.6], [1.9, 0.9], [1.1, 0.9]]); });
  white(b, () => {
    b.rect(f, -0.7, 0.7, e, 1.05, 3.3); b.box(f, -0.7, 0.7, e, e + 0.1, 3.22, 3.34, { bottom: true }); for (let k = 1; k < 6; k++) { const a = k * Math.PI / 6; b.beam(at(f, 0.14 * Math.cos(a), e + 0.02, 3.32 + 0.14 * Math.sin(a)), at(f, 0.68 * Math.cos(a), e + 0.02, 3.3 + 0.68 * Math.sin(a)), 0.035, 0.035, [f.dx, f.dy, 0]); }
    b.with({ ao: 0.76 }, () => { b.rect(f, -0.012, 0.012, e + 0.012, 1.1, 3.2); for (const s of [-1, 1]) for (const [p, q] of [[1.2, 1.75], [1.9, 2.6], [2.72, 3.08]]) b.rect(f, s * 0.35 - 0.22, s * 0.35 + 0.22, e + 0.01, p, q); });
    const g = 1.42; b.wall(f, d + 0.12, -g, g, 1.05, 4.5, [{ ...door, depth: 0.14 }]); b.band(f, [[-0.7, 1.05], ...arcPoints(door), [0.7, 1.05]], [[-0.88, 1.05], ...arcPoints(door, 10, 0.18), [0.88, 1.05]], d + 0.12, d + 0.2); b.box(f, -0.1, 0.1, d + 0.12, d + 0.28, 3.98, 4.35, { bottom: true });
    for (const s of [-1, 1]) { const [x, y] = at(f, s * 1.3, d + 0.3, 0); b.box(f, s * 1.3 - 0.21, s * 1.3 + 0.21, d + 0.09, d + 0.51, 1.05, 1.35); b.lathe(x, y, [[0.19, 1.35], [0.16, 1.45], [0.155, 2.4], [0.13, 4.05], [0.17, 4.1], [0.19, 4.2]], 12); b.box(f, s * 1.3 - 0.2, s * 1.3 + 0.2, d + 0.1, d + 0.5, 4.2, 4.5, { bottom: true }); }
    b.box(f, -1.52, 1.52, d, d + 0.52, 4.42, 4.56, { bottom: true }); b.box(f, -1.68, 1.68, d, d + 0.66, 4.56, 4.68, { bottom: true });
    b.extrude(f, [[-1.45, 4.68], [1.45, 4.68], [0, 5.35]], d, d + 0.4); b.band(f, [[-1.45, 4.68], [0, 5.3], [1.45, 4.68]], [[-1.75, 4.68], [0, 5.46], [1.75, 4.68]], d, d + 0.68);
  });
  stone(b, () => { for (let i = 0; i < 6; i++) b.box(f, -1.8, 1.8, d, d + 0.75 + (5 - i) * 0.3, FOOT, (i + 1) * 0.175); });
  b.with({ color: [40, 40, 42], mat: MAT.iron }, () => { for (const s of [-1.6, 1.6]) { b.beam(at(f, s, d + 0.7, 1.95), at(f, s, d + 2.25, 1.1), 0.05, 0.05, [0, 0, 1]); for (const [q, z] of [[0.7, 1.95], [2.25, 1.1]]) b.box(f, s - 0.025, s + 0.025, d + q - 0.025, d + q + 0.025, 0, z, { back: true }); } });
}
function south(b: Builder): void {
  const f = face(0), d = YN, door: Opening = { c: 0, w: 1.3, z0: 0.95, z1: 3.1, depth: 0.25, fill: 'open' }, fan = window(b, f, d, 0, 2.5, 3.3, 3.32, { rise: 1.25, lights: 6, bars: 2, depth: 0.16, frame: TRIM, sill: null });
  wall(b, f, d, -XN, XN, [], [-3.0, 0, 3.0].map(c => plain(b, f, d, c, TOP, 'none')), [0.65, 0.95]);
  brick(b, () => { b.wall(f, d, -XN, -1.5, BASE, BELT, [plain(b, f, d, -3, LOW, 'open')]); b.wall(f, d, 1.5, XN, BASE, BELT, [plain(b, f, d, 3, LOW, 'open')]); b.wall(f, d, -1.5, 1.5, 0.95, 3.2, [door]); b.wall(f, d, -1.5, 1.5, 3.2, BELT, [fan]); });
  white(b, () => { b.rect(f, -0.65, 0.65, d - 0.25, 0.95, 3.1); b.with({ ao: 0.76 }, () => { b.rect(f, -0.012, 0.012, d - 0.238, 1.0, 3.05); for (const s of [-1, 1]) for (const [p, q] of [[1.1, 1.65], [1.8, 2.4], [2.52, 2.95]]) b.rect(f, s * 0.32 - 0.21, s * 0.32 + 0.21, d - 0.24, p, q); }); b.band(f, [[-1.25, 3.32], ...arcPoints(fan), [1.25, 3.32]], [[-1.45, 3.32], ...arcPoints(fan, 10, 0.2), [1.45, 3.32]], d, d + 0.1); b.box(f, -1.6, 1.6, d, d + 0.2, 3.1, 3.32, { bottom: true }); for (const s of [-1, 1]) b.box(f, s * 0.85 - 0.18, s * 0.85 + 0.18, d, d + 0.14, 0.95, 3.1); for (const c of [-3, 0, 3]) { b.box(f, c - 0.85, c + 0.85, d, d + 0.24, 9.02, 9.16, { bottom: true }); } });
  white(b, () => { const o = (r: number): P2[] => Array.from({ length: 21 }, (_, i) => [-r * Math.cos(i * Math.PI / 10), 11.05 + r * Math.sin(i * Math.PI / 10)]); b.band(f, o(0.45), o(0.62), d, d + 0.08); b.with({ color: [0, 0, 100], mat: MAT.pane }, () => { const q = o(0.45).slice(0, 20).reverse(); b.poly(q.map(p => at(f, p[0], d + 0.02, p[1])), q.map(p => [1 + p[0], (p[1] - 10.6) * 1.1])); }); });
  stone(b, () => { for (let i = 0; i < 5; i++) b.box(f, -1.5, 1.5, d, d + 0.6 + (4 - i) * 0.3, FOOT, (i + 1) * 0.19); });
}
/** The short walls: beside the two fronts, on the four sides of the long arms, and the two ends. */
function rest(b: Builder): void {
  for (const deg of [0, 180]) { const f = face(deg), m = (X + XN) / 2; for (const [a, e] of [[-X, -XN], [XN, X]]) { const c = a < 0 ? -m : m; wall(b, f, Y, a, e, [plain(b, f, Y, c, LOW, deg === 180 ? (c < 0 ? 'open' : 'closed') : 'open')], [plain(b, f, Y, c, TOP, 'none')]); b.with({ color: [50, 48, 48], mat: MAT.plain }, () => b.rect(f, c - 0.5, c + 0.5, Y + 0.11, 0.35, 0.85)); } }
  for (const deg of [90, 270]) {
    const f = face(deg); wall(b, f, X, -Y, Y, [-3.3, 3.3].map(c => plain(b, f, X, c, LOW, 'open')), [-3.3, 3.3].map(c => plain(b, f, X, c, TOP, 'none'))); gable(b, f, X, Y);
    for (const [a, e] of [[-YN, -Y], [Y, YN]]) wall(b, f, XN, a, e, [plain(b, f, XN, (a + e) / 2, LOW, 'open')], [plain(b, f, XN, (a + e) / 2, TOP, 'none')]);
  }
}
function trims(b: Builder): void {
  stone(b, () => { for (const p of [[[1.03, -YN], ...RING.slice(1, 7), [1.42, YN]], [[-1.42, YN], ...RING.slice(7), RING[0], [-1.03, -YN]]] as P2[][]) b.sweep(p, false, [[0.1, BASE - 0.12], [0.12, BASE - 0.1], [0.12, BASE], [-0.05, BASE + 0.08]]); });
  brick(b, () => { for (const p of [[[-X, Y], [-X, -Y], [-XN, -Y], [-XN, -YN], [XN, -YN], [XN, -Y], [X, -Y], [X, Y]]] as P2[][]) b.sweep(p, false, string(5.5, 0.3, 0.08)); });
  white(b, () => { b.sweep(RING, true, [[0, E - 0.75], [0.06, E - 0.74], [0.06, E - 0.5], ...cornice(E - 0.55, 0.42, O - 0.02).slice(1)]); RING.forEach((p, i) => { const { f, l } = run(p, RING[(i + 1) % RING.length]); b.blocks(f, 0.05, l - 0.05, 0.05, 0.11, E - 0.5, E - 0.34, 0.27, 0.5); }); });
}
function roofs(b: Builder): void {
  b.with({ color: WOOD, mat: MAT.slate }, () => { const h = X + O, q = Y + O, v = YN + O, p = XN + O; b.poly([[-h, -q, E], [h, -q, E], [h, 0, R], [-h, 0, R]]); b.poly([[h, q, E], [-h, q, E], [-h, 0, R], [h, 0, R]]); b.poly([[p, -v, E], [p, v, E], [0, v, R], [0, -v, R]]); b.poly([[-p, v, E], [-p, -v, E], [0, -v, R], [0, v, R]]); });
  brick(b, () => { for (const s of [-1, 1]) { mass(b, s * SX - 0.38, SY - 0.65, s * SX + 0.38, SY + 0.65, 11, SZ - 0.45); mass(b, s * SX - 0.45, SY - 0.72, s * SX + 0.45, SY + 0.72, SZ - 0.45, SZ - 0.12, { bottom: true }); mass(b, s * SX - 0.38, SY - 0.65, s * SX + 0.38, SY + 0.65, SZ - 0.12, SZ); } });
}
/** The cupola: a square foot, eight louvred arches, a cornice, a lead dome, a small lantern, and the vane. */
function cupola(b: Builder): void {
  const [cx, r, sill, spring, top, dome, lamp, tip, ball, vane, end] = C, t = Math.tan(Math.PI / 8), h = r * t;
  white(b, () => { mass(b, cx - r - 0.12, -r - 0.12, cx + r + 0.12, r + 0.12, 11.6, sill - 0.65); b.stack(cx, 0, 8, [[r + 0.12, sill - 0.65], [r + 0.1, sill - 0.5], [r, sill - 0.48], [r, sill - 0.1], [r + 0.1, sill - 0.05], [r + 0.1, sill], [r, sill + 0.02]]); });
  for (let i = 0; i < 8; i++) {
    const f = face(45 * i, cx, 0), o: Opening = { c: 0, w: 0.52, z0: sill + 0.05, z1: spring, rise: 0.26, depth: 0.12, fill: 'louver' };
    white(b, () => { b.wall(f, r, -h, h, sill, top - 0.55, [o]); b.band(f, arcPoints(o), arcPoints(o, 10, 0.11), r, r + 0.06); b.box(f, -h, -0.27, r, r + 0.07, spring - 0.1, spring, { bottom: true }); b.box(f, 0.27, h, r, r + 0.07, spring - 0.1, spring, { bottom: true }); });
  }
  white(b, () => b.stack(cx, 0, 8, [[r, top - 0.6], [r + 0.05, top - 0.55], [r + 0.05, top - 0.4], [r + 0.12, top - 0.35], [r + 0.3, top - 0.1], [r + 0.32, top], [r - 0.05, top + 0.05], [r - 0.05, top + 0.2]]));
  const k = r - 0.05, n = 6; b.with({ color: LEAD, mat: MAT.metal }, () => b.stack(cx, 0, 8, Array.from({ length: n + 1 }, (_, i): P2 => { const a = i / n * 1.25; return [k * Math.cos(a), top + 0.2 + (dome - top - 0.2) * Math.sin(a) / Math.sin(1.25)]; })));
  white(b, () => { b.stack(cx, 0, 8, [[0.42, dome - 0.08], [0.42, dome + 0.1], [0.33, dome + 0.18], [0.33, lamp - 0.12], [0.43, lamp - 0.05], [0.43, lamp], [0.24, lamp + 0.12], [0.1, tip - 0.1], [0.14, tip], [0.05, tip + 0.1]]); for (let i = 0; i < 8; i++) b.with({ ao: 0.6 }, () => b.rect(face(45 * i, cx, 0), -0.08, 0.08, 0.335, dome + 0.25, lamp - 0.2)); });
  b.with({ color: GILT, mat: MAT.metal }, () => {
    b.lathe(cx, 0, [[0.001, ball - 0.23], [0.16, ball - 0.16], [0.23, ball], [0.16, ball + 0.16], [0.001, ball + 0.23]], 10, [1, 1], 0, true); b.lathe(cx, 0, [[0.03, ball], [0.03, end]], 5);
    for (const s of [1, -1]) { const p = (q: [number, number][]) => { const v = q.map(([x, z]) => [cx + x, 0, z] as P3); b.poly(s > 0 ? v : v.reverse()); }; p([[-0.75, vane - 0.22], [0.2, vane - 0.22], [0.2, vane + 0.22], [-0.75, vane + 0.22]]); p([[0.2, vane - 0.05], [0.7, vane - 0.05], [0.7, vane + 0.05], [0.2, vane + 0.05]]); p([[0.7, vane - 0.16], [1.0, vane], [0.7, vane + 0.16]]); }
    b.beam([cx - 0.3, 0, end], [cx, 0, end - 0.45], 0.05, 0.05, [0, 1, 0]); b.beam([cx + 0.3, 0, end], [cx, 0, end - 0.45], 0.05, 0.05, [0, 1, 0]);
  });
}

export const CARPENTERS_NEAR: NearModel = {
  id: 'carpenters-hall-near', place: spec.place as NearModel['place'], square: [-12, -12, 12, 12], roofs: 'carpenters-hall', reach: 15, height: 24, stands: spec.stands as [number, number], near: 1200, make: 2000,
  steps: b => [() => north(b), () => south(b), () => rest(b), () => { gable(b, face(180), YN, XN); gable(b, face(0), YN, XN); }, () => trims(b), () => roofs(b), () => cupola(b)],
  boxes: () => [[-X + 0.4, -Y + 0.4, X - 0.4, Y - 0.4, E - 0.2], [-XN + 0.4, -YN + 0.4, XN - 0.4, YN - 0.4, E - 0.2], [-X + 0.4, -2.6, X - 0.4, 2.6, E + 1.3], [-2.5, -YN + 0.4, 2.5, YN - 0.4, E + 1.3], [C[0] - 1, -1, C[0] + 1, 1, C[5] - 0.4]],
};
