/**
 * Citizens Bank Park in detail (detail/near.ts), in place of its bands of roof height: its measured bowl, decks, roofs, and
 * street buildings (cbp.json, from the City's 2025 LiDAR), a diamond laid out by the rule book from the home plate of the
 * City's 2025 aerial, and brick fronts from its sources and photographs (docs/design/landmarks.md, "Stadiums in detail").
 * The dressing is illustrative.
 */
import spec from './cbp.json';
import { at, face, MAT, type Builder, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { run } from '../detail/order';
import { STADIUM_SHADER } from '../stadiums/seat_shader';
import { bar, block, board, ccw, CONCRETE, DARK, deck, flatAux, floors, lamps, lawn, PALE, pane, sign, slab, strip, vault, walls, type Plan } from '../stadiums/kit';

const plan = spec as unknown as Plan & {
  vaults: { ring: number[][]; eave: number; crest: number }[]; roofs: { inner: number[][]; outer: number[][] }[]; lamps: number[][];
  board: { line: number[][]; z: number[]; tower: number[]; top: number }; bell: { at: number[]; z: number[]; w: number }; home: number[]; second: number[];
};
const D = (n: string) => plan.decks.find(d => d.name === n)!, M = (n: string) => plan.masses.find(m => m.name === n)!;
// Colours by eye from photographs (# heuristic)
const SEAT: RGB = [52, 78, 116], BRICK: RGB = [158, 82, 60], GRANITE: RGB = [150, 112, 100], COPPER: RGB = [178, 200, 186], TRUSS: RGB = [92, 58, 54], WALL: RGB = [36, 74, 58], RED: RGB = [178, 36, 48], STONE: RGB = [208, 198, 182];
const DIRT: RGB = [176, 130, 92], TRACK: RGB = [142, 88, 66], GRASS: RGB = [84, 128, 58], WHITE: RGB = [240, 240, 236];
const STREET = 6.7;

/** A brick front: a tall open colonnade on granite feet, pairs of windows over it, and a pale cornice. */
function brick(b: Builder, f: Face, l: number, z0: number, z1: number): void {
  const h = z1 - z0, open = h > 14 ? Math.min(10.5, h * 0.5) : h * 0.62, n = Math.max(1, Math.round(l / 8.5)), w = l / n, top = z0 + open;
  if (l < 5 || h < 5) { b.with({ color: BRICK, mat: MAT.brick }, () => b.rect(f, 0, l, 0, z0, z1)); return; }
  b.with({ color: DARK, mat: MAT.plain, ao: 0.55, ledge: [0, 0] }, () => b.rect(f, 0, l, -1.5, z0, top));
  for (let i = 0; i < n; i++) pane(b, f, i * w + 1.4, (i + 1) * w - 1.4, -1.4, z0 + 0.6, top - 0.6);
  b.with({ color: BRICK, mat: MAT.brick }, () => {
    b.rect(f, 0, l, 0, top, z1); b.with({ ao: 0.5 }, () => b.poly([at(f, 0, -1.5, top), at(f, l, -1.5, top), at(f, l, 0, top), at(f, 0, 0, top)]));
    for (let i = 0; i <= n; i++) { const s = Math.max(1, Math.min(l - 1, i * w)); b.box(f, s - 1, s + 1, -1.5, 0.12, z0, top, { top: false }); }
  });
  b.with({ color: GRANITE, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i <= n; i++) { const s = Math.max(1.1, Math.min(l - 1.1, i * w)); b.box(f, s - 1.1, s + 1.1, -1.5, 0.25, z0, z0 + 3.4); } });
  if (h > 14) for (let z = top + 1.6; z + 4.2 < z1 - 1; z += 6.2) for (let i = 0; i < n; i++) for (const e of [-1, 1]) {
    const c = (i + 0.5) * w + e * w * 0.17, r = w * 0.11;
    pane(b, f, c - r, c + r, 0.05, z, z + 3.9); b.with({ color: STONE, mat: MAT.plain, ledge: [0, 0] }, () => b.box(f, c - r - 0.15, c + r + 0.15, 0, 0.18, z - 0.35, z, { bottom: true }));
  }
  b.with({ color: STONE, mat: MAT.plain, ledge: [0, 0] }, () => { b.box(f, 0, l, 0, 0.35, z1 - 0.9, z1, { bottom: true }); b.box(f, 0, l, 0, 0.15, top, top + 0.5, { bottom: true }); });
}
const bricks = (b: Builder, name: string, roof: RGB = CONCRETE, z0 = STREET - 1) => b.with({ color: BRICK, mat: MAT.brick }, () => block(b, M(name), { z0, roof, wall: (f, l) => brick(b, f, l, z0, M(name).z) }));

const FT = 0.3048, home = plan.home, u = plan.second, v = [u[1], -u[0]];   // v: toward first base's side
/** A point of the diamond: metres from home plate toward second base, and toward first base's side. */
const F = (a: number, c: number): P2 => [home[0] + u[0] * a + v[0] * c, home[1] + u[1] * a + v[1] * c];
const ring = (a: number, c: number, r: number, n = 28): P2[] => Array.from({ length: n }, (_, i) => F(a + r * Math.cos(i / n * 2 * Math.PI), c + r * Math.sin(i / n * 2 * Math.PI)));

/** The field: the warning track, the grass, and the diamond by the Official Baseball Rules (90 ft square, the plate to the
 *  rubber 60 ft 6 in, the infield's 95 ft arc about the rubber, the mound's 18 ft circle centred 59 ft from the plate). */
function field(b: Builder): void {
  const edge = ccw([...D('lower').front, ...D('right-field').front, [34, 54], [24, 57], [0, 64], ...D('left-field').front]);
  const flatly = (r: number[][], z: number, color: RGB) => lawn(b, r, z, color);
  flatly(edge, 0, TRACK);
  // the grass keeps clear of the walls by the width of the track, about 15 ft  # heuristic (by eye from the aerial)
  const c = [-6, -8], inner = edge.map(p => { const d = Math.hypot(p[0] - c[0], p[1] - c[1]), k = (d - 5.4) / d; return [c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k] as P2; });
  b.with({ color: GRASS, mat: MAT.turf, ledge: [0, 0] }, () => flatAux(b, inner, 0.12, p => [40 + ((p[0] - home[0]) * v[0] + (p[1] - home[1]) * v[1]) / 5.5, 0]));
  const R = 95 * FT, P = 60.5 * FT, s = Math.SQRT1_2, arc: P2[] = [];
  // where the arc meets the foul lines, a step outside them
  const off = 1.0, hit = (() => { let t = 30; for (let i = 0; i < 40; i++) { const a = t * s, k = t * s + off * 1.41; t += (R - Math.hypot(a - P, k)) * 0.8; } return t; })();
  const a0 = Math.atan2(hit * s + off * 1.41, hit * s - P);
  for (let i = 0; i <= 28; i++) { const t = a0 - 2 * a0 * i / 28; arc.push(F(P + R * Math.cos(t), R * Math.sin(t))); }
  flatly([F(-off * 1.41, 0), ...arc], 0.24, DIRT); flatly(ring(0, 0, 13 * FT), 0.25, DIRT);
  // the infield's grass: the square inside the base paths, its corners cut round the bases
  const B = 90 * FT, k = B * s, g: P2[] = [], cut = 13 * FT, i0 = 1.2;
  const corners: [number, number][] = [[0, 0], [k, k], [2 * k, 0], [k, -k]];
  corners.forEach(([a, e], i) => {
    const nx = corners[(i + 1) % 4], pv = corners[(i + 3) % 4], dn = [(nx[0] - a) / B, (nx[1] - e) / B], dp = [(pv[0] - a) / B, (pv[1] - e) / B];
    for (let j = 0; j <= 6; j++) { const t = j / 6 * Math.PI / 2, p = [Math.cos(t), Math.sin(t)]; g.push(F(a + dn[0] * i0 + dp[0] * i0 + (dp[0] * p[0] + dn[0] * p[1]) * cut, e + dn[1] * i0 + dp[1] * i0 + (dp[1] * p[0] + dn[1] * p[1]) * cut)); }
  });
  flatly(g, 0.36, GRASS); flatly(ring(59 * FT, 0, 9 * FT), 0.46, DIRT);
  const mark = (p: [number, number], q: [number, number], w: number, z: number) => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]), n = [-(q[1] - p[1]) / l * w / 2, (q[0] - p[0]) / l * w / 2]; flatly([F(p[0] - n[0], p[1] - n[1]), F(q[0] - n[0], q[1] - n[1]), F(q[0] + n[0], q[1] + n[1]), F(p[0] + n[0], p[1] + n[1])], z, WHITE); };
  mark([1.4, 1.4], [330 * FT * s, 330 * FT * s], 0.14, 0.42); mark([1.4, -1.4], [326 * FT * s, -326 * FT * s], 0.14, 0.42);
  mark([P - 0.08, -0.3], [P - 0.08, 0.3], 0.16, 0.6);
  for (const [a, e] of corners.slice(1)) mark([a - 0.24, e], [a + 0.24, e], 0.48, 0.5);
  mark([-0.2, 0], [0.24, 0], 0.44, 0.5);
}
/** The bell over right-center: its shape in lit panels on a frame, facing the field. */
function bell(b: Builder): void {
  const { at: [x, y], z: [z0, z1], w } = plan.bell, h = z1 - z0, P = [[0, 0.5], [0.05, 0.5], [0.12, 0.44], [0.22, 0.39], [0.36, 0.355], [0.52, 0.335], [0.64, 0.32], [0.71, 0.285], [0.76, 0.2], [0.8, 0.08]];
  const half = (t: number) => { const i = Math.min(P.length - 2, Math.max(0, P.findIndex(p => p[0] > t) - 1)); return t >= 0.8 ? 0.08 * w : (P[i][1] + (P[i + 1][1] - P[i][1]) * (t - P[i][0]) / (P[i + 1][0] - P[i][0])) * w; };
  const f = face(180, 0), o: Face = { ...f, ox: x, oy: y }, n = 20, T = Array.from({ length: n + 1 }, (_, i) => i / n * 0.8);
  b.with({ color: [146, 78, 62], mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < n; i++) for (const q of [o, { ...o, sx: -o.sx, sy: -o.sy, dx: -o.dx, dy: -o.dy }] as Face[]) b.poly([at(q, -half(T[i]), 0.5, z0 + T[i] * h), at(q, half(T[i]), 0.5, z0 + T[i] * h), at(q, half(T[i + 1]), 0.5, z0 + T[i + 1] * h), at(q, -half(T[i + 1]), 0.5, z0 + T[i + 1] * h)]);
    for (let i = 0; i < n; i++) for (const e of [-1, 1]) { const p = (t: number, d: number) => at(o, e * half(t), d, z0 + t * h), q = [p(T[i], 0.5), p(T[i], -0.5), p(T[i + 1], -0.5), p(T[i + 1], 0.5)]; b.poly(e > 0 ? q : q.reverse()); }
  });
  b.with({ color: [110, 72, 50], mat: MAT.plain, ledge: [0, 0] }, () => { b.box(o, -0.42 * w, 0.42 * w, -0.55, 0.55, z0 + 0.82 * h, z1 - 0.4, { back: true, bottom: true }); b.box(o, -1, 1, -0.4, 0.4, z0 + 0.76 * h, z0 + 0.84 * h, { back: true }); });
  b.with({ color: TRUSS, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (const e of [-1, 1]) for (const g of [-0.9, 0]) bar(b, at(o, e * 4.6, g - 0.6, 12), at(o, e * 4.6, g - 0.6, z1), 0.35);
    for (const z of [16, 20, z0]) bar(b, at(o, -4.6, -0.6, z), at(o, 4.6, -0.6, z), 0.3); for (const e of [-1, 1]) { bar(b, at(o, -4.6 * e, -0.6, 12), at(o, 4.6 * e, -0.6, 20), 0.22); }
  });
}
/** Left field's video board on its frame, the club's name over it, and the lamp tower at its side. */
function scoreboard(b: Builder): void {
  const [p, q] = plan.board.line, [z0, z1] = plan.board.z, { f, l } = run([p[0], p[1]], [q[0], q[1]]), [t0, t1] = plan.board.tower;
  board(b, f, 0.6, t0 - 0.8, 1.4, z0, z1 - 0.6, [[0, 0.2, [96, 44, 48]], [0.205, 0.995, [44, 52, 74]]]);
  b.with({ color: [30, 33, 36], mat: MAT.plain, ledge: [0, 0] }, () => { b.box(f, 0.2, l, -3.4, 1.4, z1 - 0.8, z1, { back: true, bottom: true }); b.box(f, 0.2, t0 - 0.4, -0.2, 1.4, z0, z1, { back: true, bottom: true }); });
  b.with({ color: [190, 196, 204], mat: MAT.glow, ledge: [0, 0] }, () => { b.rect(f, 8, 30, 2.1, 27, 38); });
  b.with({ color: [214, 206, 180], mat: MAT.glow, ledge: [0, 0] }, () => { for (let i = 0; i < 6; i++) b.rect(f, 8.5, 8.5 + [14, 18, 12, 20, 16, 19][i], 2.1, 40.2 + i * 1.5, 40.9 + i * 1.5); });
  // the name's height over the board is the survey's; its letters here are plain capitals
  b.with({ color: RED, mat: MAT.glow, ledge: [0, 0] }, () => sign(b, 'PHILLIES', f, 17.5, 0.6, 55.4, 25, 6.4));
  b.with({ color: TRUSS, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (let i = 0; i <= 5; i++) { const s = 1.5 + i * 6; bar(b, at(f, s, -1.6, 20.6), at(f, s, -1.6, 57), 0.4); bar(b, at(f, s, -3.2, 20.6), at(f, s, -3.2, z1), 0.4); if (i < 5) { bar(b, at(f, s, -3.2, 21), at(f, s + 6, -3.2, 35), 0.25); bar(b, at(f, s + 6, -3.2, 35), at(f, s, -3.2, 49), 0.25); } }
    bar(b, at(f, 1.5, -1.6, 52), at(f, 31.5, -1.6, 52), 0.4);
  });
  lamps(b, f, (t0 + t1) / 2, 0.4, 15, plan.board.top, t1 - t0 - 2, 6, TRUSS);
  const ad: RGB[] = [[40, 74, 128], [196, 60, 54], [58, 62, 68], [40, 92, 78]];
  ad.forEach((color, i) => b.with({ color, mat: MAT.plain, ledge: [0, 0] }, () => b.box(f, t0 + 1.6, t1 - 1.6, 0.6, 1, 27 + i * 6, 31.6 + i * 6, { back: true, bottom: true })));
}
const lerp = (a: number[], c: number[], t: number): P3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
/** A roof over the back rows on raking steel posts. */
function roof(b: Builder, r: { inner: number[][]; outer: number[][] }, foot: number): void {
  b.with({ color: COPPER, mat: MAT.iron, ledge: [0, 0] }, () => slab(b, r.inner, r.outer, 0.7, [120, 104, 98]));
  b.with({ color: TRUSS, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (let i = 0; i + 1 < r.inner.length; i++) {
      const L = Math.hypot(r.inner[i + 1][0] - r.inner[i][0], r.inner[i + 1][1] - r.inner[i][1]), n = Math.max(2, Math.round(L / 9));
      for (let j = i ? 1 : 0; j <= n; j++) {
        const a = lerp(r.inner[i], r.inner[i + 1], j / n), o = lerp(r.outer[i], r.outer[i + 1], j / n), m = lerp(a, o, 0.75);
        bar(b, [o[0], o[1], foot], [o[0], o[1], o[2] - 0.7], 0.45); bar(b, [m[0], m[1], foot + 4], [a[0], a[1], a[2] - 1.2], 0.35); bar(b, [a[0], a[1], a[2] - 1.1], [o[0], o[1], o[2] - 1.1], 0.4);
      }
    }
  });
}

export const CBP_NEAR: NearModel = {
  id: 'citizens-bank-park', place: spec.place, square: [-139, -158, 148, 106], reach: 160, height: 76, near: 4200, make: 6500, stands: [-6, -30], clear: 0.4, over: 0.5, extra: STADIUM_SHADER,
  sunk: true, spare: [[-140, 66, -90, 110]],
  boxes: () => [
    [-109, -34, -96, 10, 40, 39], [-103, -58, -92, -36, 40, 39], [-88, -82, -74, -60, 40, 39], [-68, -110, -56, -86, 40, 39], [-46, -124, 8, -114, 40, 39], [12, -122, 36, -106, 40, 39], [40, -104, 60, -86, 40, 39], [62, -90, 80, -76, 40, 39],
    [97, -50, 104, 8, 35, 34], [80, 22, 97, 38, 35, 34],
    [-128, -42, -106, 18, 28], [-100, -40, -92, 10, 28], [-70, -134, 28, -116, 28], [-84, -132, -70, -112, 28], [-40, -116, 6, -108, 28],
    [94, -50, 130, 34, 18], [106, 42, 140, 70, 11.5], [100, -128, 112, -76, 20], [-84, 62, -56, 80, 20], [-78, 60, -52, 78, 50, 25], [73, 70, 83, 85, 21.5], [-117, 21, -110, 64, 20], [88, -48, 96, 4, 25],
  ],
  steps: b => [
    () => field(b),
    () => {
      deck(b, D('lower'), { seat: SEAT, foot: -1, wall: WALL, rail: 0.95, rim: 0.6, shade: 0.4, sect: 9, ends: -1 });
      deck(b, D('right-field'), { seat: SEAT, foot: -1, wall: WALL, rail: 0.9, shade: 0.35, sect: 9, ends: -1 }); deck(b, D('left-field'), { seat: SEAT, foot: -1, wall: WALL, rail: 0.7, shade: 0.02, sect: 9, ends: -1 });
      // the dugouts' roofs in front of the seats behind them
      for (const [p, q] of [[[-40, -44], [-23.5, -66.5]], [[6, -69.5], [26, -56.5]]] as P2[][]) { const { f, l } = run(p, q), g: Face = p[0] < 0 ? f : f; b.with({ color: [226, 226, 222], mat: MAT.plain, ledge: [0, 0] }, () => b.box(g, 0, l, -1.2, 1.2, 0, 1.3, { back: true })); }
    },
    () => {
      const o = { seat: SEAT, foot: 4, wall: STONE, shade: 0.55, sect: 9, ends: 4 };
      deck(b, D('club-infield'), o); deck(b, D('club-right'), o);
      for (const [n, z0, z1] of [['terrace-infield', 16, 20.4], ['terrace-right', 16, 20]] as const) { const f = D(n).front, k = D(n).back; b.with({ color: [58, 70, 78], mat: MAT.metal, ledge: [0, 0], ao: 0.6 }, () => { for (let i = 0; i + 1 < f.length; i++) { const way = (f[i + 1][0] - f[i][0]) * (k[i][1] - f[i][1]) - (f[i + 1][1] - f[i][1]) * (k[i][0] - f[i][0]) > 0 ? 1 : -1; strip(b, [f[i][0], f[i][1], z1], [f[i + 1][0], f[i + 1][1], z1], z0, 0, way, -0.12); } }); }
    },
    () => {
      const o = { seat: SEAT, foot: 14, wall: STONE, shade: 0.2, sect: 9, ends: 7 };
      deck(b, D('terrace-infield'), { ...o, rim: 0.2 }); deck(b, D('terrace-right'), { ...o, shade: 0.45, gang: [0.4, 2], behind: 18, behindMat: MAT.brick, wall: STONE });
      b.with({ color: CONCRETE, mat: MAT.plain, ledge: [0, 0] }, () => block(b, M('walk-infield'), { z0: 24, lip: 0 }));
      deck(b, D('deck-infield'), { ...o, foot: 24, shade: 0.5, gang: [0.3, 2], behind: 24 });
    },
    () => {
      plan.roofs.forEach((r, i) => roof(b, r, i ? 18.4 : 24.6));
      for (const [x, y, dx, dy, z0, z1] of plan.lamps) lamps(b, { ox: x, oy: y, sx: -dy, sy: dx, dx, dy } as Face, 0, 0, z0, z1, 12.5, 6, TRUSS);
    },
    () => { scoreboard(b); bell(b); },
    () => {
      b.with({ color: STONE, mat: MAT.plain }, () => { block(b, M('plaza'), { lip: 0, roof: [186, 172, 158], z0: 3 }); b.with({ color: WALL }, () => block(b, M('bullpens'), { lip: 0, roof: GRASS, roofMat: MAT.turf })); });
      // center field: the green wall, and the ivy in steps behind it
      const w = [[-1, 63], [0, 64], [24, 57], [34, 54], [37, 51]], t = [[0, 69], [1, 69.5], [27, 61]];
      b.with({ color: WALL, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i + 1 < w.length; i++) { const h = i < 2 ? 1.9 : 3.6; strip(b, [...w[i], h], [...w[i + 1], h], -1, 0, 1); strip(b, [...w[i], h], [...w[i + 1], h], -1, 0, -1, -0.3); } });
      b.with({ color: [52, 86, 48], mat: MAT.turf, ledge: [0, 0] }, () => { b.poly([[0, 64, 1.9], [24, 57, 1.9], [27, 61, 7.1], [1, 69.5, 7.1]], [[-1, 0], [-1, 0], [-1, 0], [-1, 0]]); });
      // the poles on the foul lines  # heuristic (their height by eye from photographs)
      b.with({ color: [240, 206, 60], mat: MAT.plain, ledge: [0, 0] }, () => { for (const p of [F(326 * FT * Math.SQRT1_2, -326 * FT * Math.SQRT1_2), F(330 * FT * Math.SQRT1_2, 330 * FT * Math.SQRT1_2)]) bar(b, [p[0], p[1], 0], [p[0], p[1], 21], 0.4); });
    },
    () => { for (const n of ['concourse-west', 'concourse-south', 'platform-west', 'platform-corner', 'platform-south']) bricks(b, n); },
    () => { for (const n of ['wing-southwest', 'wing-southeast', 'wing-west', 'platform-east', 'building-north', 'building-center', 'tower-northeast', 'stair-1', 'stair-2', 'stair-3', 'stair-4', 'stair-5', 'stair-6', 'stair-7', 'stair-8', 'stair-east', 'scoreboard-base', 'scoreboard-house']) bricks(b, n, n.startsWith('stair') || n.startsWith('tower') ? [92, 92, 92] : n === 'building-north' ? [226, 226, 222] : CONCRETE); },
    () => {
      // the street buildings: brick to their curved roofs; between them, halls of glass
      for (const { ring: r, eave, crest } of plan.vaults) {
        for (const { f, l } of walls(r)) brick(b, f, l, STREET - 1, eave);
        vault(b, r, eave, crest, COPPER, BRICK, MAT.brick);
      }
      for (const n of ['glass-west', 'glass-south', 'glass-east']) b.with({ color: DARK, mat: MAT.plain }, () => block(b, M(n), { z0: STREET - 1, roof: [92, 92, 92], wall: (f, l) => {
        const z = M(n).z, k = Math.max(1, Math.round(l / 2.6)); b.rect(f, 0, l, 0, STREET - 1, z);
        for (let q = STREET; q + 3.6 < z; q += 3.9) for (let i = 0; i < k; i++) pane(b, f, i * l / k + 0.12, (i + 1) * l / k - 0.12, 0.05, q, q + 3.7);
      } }));
    },
    () => {
      for (const n of ['ramp-south', 'ramp-northwest', 'cafe-northwest']) b.with({ color: CONCRETE, mat: MAT.plain }, () => block(b, M(n), { z0: STREET - 1, wall: (f, l) => floors(b, f, l, STREET - 1, M(n).z, 4.2, { post: BRICK, every: 8 }) }));
      for (const n of ['bridge-south', 'bridge-northeast']) b.with({ color: CONCRETE, mat: MAT.plain }, () => { const m = M(n), r = ccw(m.ring); block(b, m); b.with({ ao: 0.6 }, () => b.poly(r.map(p => [p[0], p[1], m.z0!] as P3).reverse())); for (const p of r) bar(b, [p[0], p[1], STREET - 1], [p[0], p[1], m.z0!], 0.9); });
      void PALE;
    },
  ],
};
