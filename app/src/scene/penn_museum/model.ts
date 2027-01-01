/**
 * The Penn Museum in detail (docs/design/landmarks.md, "Landmarks in detail"): the brick courtyard of 1899, the Harrison Rotunda,
 * the Coxe and Sharpe Wings, the Academic Wing, and the Mainwaring Wing; with the garden's wall, gate, and pool, and the forecourt's
 * fountain, each as a model of its own since the ground falls between them.
 * Measured (penn_museum.json, from the City's 2025 LiDAR): every roof, wall line, and height, the main door's round-topped porch,
 * and the bays. From the City's 2025 aerial photograph: the chimneys, the stones on the gables, the skylights, the pool, the
 * fountain, and the tones of all that faces up. From photographs on Wikimedia Commons (docs/sources.md), with the cameras of the
 * Historic American Buildings Survey's fitted to the LiDAR: the forecourt front's arches, doors, and gallery, the garden's galleries,
 * arches, and gabled ends, the main door, the rotunda's windows, and the tones of the walls. Windows no photograph shows are by rule.
 */
import spec from './penn_museum.json';
import { arcPoints, at, cross, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, plate, run } from '../detail/order';
import { rowsWall } from '../detail/storeys';

/** What faces up: the City's aerial photograph, brightened to the sun. Walls: the photographs, brightened and warmed to the scene's sun (# heuristic). */
const BRICK: RGB = [152, 110, 92], DEEP: RGB = [124, 88, 74], TILE: RGB = [118, 99, 88], NEW_TILE: RGB = [178, 104, 86], MARBLE: RGB = [230, 227, 214], COPPER: RGB = [156, 182, 170],
  PALE: RGB = [206, 202, 190], WOOD: RGB = [92, 78, 68], TAR: RGB = [84, 78, 76], POOL: RGB = [58, 62, 60], BASIN: RGB = [196, 222, 220], DOOR: RGB = [104, 66, 62], FRIEZE: RGB = [172, 154, 124], SLIT: RGB = [48, 46, 48], FRAME: RGB = [220, 218, 208];
/** # heuristic, the windows' rule: a storey of 4.2 m (the Academic Wing's height over its five storeys), a window every 3.2 m. */
const STOREY = 4.2, PITCH = 3.2, WIDE = 1.2, TALL = 2.1, SILL = 1.1;
/** How the page draws the ground, doubled: its height over the model's 0 by the garden, the forecourt, the yard, and the back. */
const GARDEN = 4.6, COURT = -2.2, YARD = 0.4, FOOT = -7;
const OVER = 0.55, SOUTH = face(0), EAST = face(90), NORTH = face(180), WEST = face(270);
const R = spec.roofs as unknown as Record<string, [number, number, number, number, string, number, number]>, L = spec.leans;
const [CX, CY] = spec.rotunda;

const paint = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat, ledge: [0, 0] }, f);
const brick = (b: Builder, f: () => void, color = BRICK) => paint(b, color, f, MAT.brick);
/** A polygon turned so that it faces `to`. */
function toward(b: Builder, ps: P3[], to: P3): void {
  const e = (p: P3): P3 => [p[0] - ps[0][0], p[1] - ps[0][1], p[2] - ps[0][2]]; let n: P3 = [0, 0, 0];
  for (let i = 1; i + 1 < ps.length; i++) { const q = cross(e(ps[i]), e(ps[i + 1])); n = [n[0] + q[0], n[1] + q[1], n[2] + q[2]]; }
  b.poly(n[0] * to[0] + n[1] * to[1] + n[2] * to[2] < 0 ? [...ps].reverse() : ps);
}
const UP: P3 = [0, 0, 1], DOWN: P3 = [0, 0, -1];
/** A tiled slope from its eave's two ends to its top's, carried past the wall by the eaves, with their edge and underside. */
function slope(b: Builder, eave: [P2, P2], ze: number, top: P2[], zt: number, color: RGB, out: P2, o = OVER, edge = WOOD): void {
  const far = Math.abs((top[0][0] - eave[0][0]) * out[0] + (top[0][1] - eave[0][1]) * out[1]), z = ze - o * (zt - ze) / Math.max(far, 0.1);
  const lip = eave.map((p): P2 => [p[0] + out[0] * o, p[1] + out[1] * o]), lift = 0.22;
  paint(b, color, () => toward(b, [...lip.map((p): P3 => [...p, z + lift]), ...top.map((p): P3 => [...p, zt + lift])], UP), MAT.tile);
  if (o <= 0) return;
  paint(b, edge, () => {
    toward(b, [[...lip[0], z - 0.1], [...lip[1], z - 0.1], [...lip[1], z + lift], [...lip[0], z + lift]], [out[0], out[1], 0]);
    b.with({ ao: 0.6 }, () => toward(b, [[...lip[0], z - 0.1], [...lip[1], z - 0.1], [...eave[1], z - 0.1], [...eave[0], z - 0.1]], DOWN));
  });
}
/** A roof with its ridge along a box (`x`, `y`) or up to a point (`o`). `hips`: how far in the ridge starts at each end, 0 a gable. */
function roof(b: Builder, key: string, hips: P2 = [0, 0], color = TILE, coped: [boolean, boolean] = [true, true]): void {
  const [x0, x1, y0, y1, way, ze, zr] = R[key];
  if (way === 'o') { const m: P2 = [(x0 + x1) / 2, (y0 + y1) / 2], c: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], n: P2[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    // mitred at the corners: each slope is widened by the eaves at both ends
    c.forEach((p, i) => { const q = c[(i + 1) % 4], k: P2 = [Math.sign(q[0] - p[0]) * OVER, Math.sign(q[1] - p[1]) * OVER]; slope(b, [[p[0] - k[0], p[1] - k[1]], [q[0] + k[0], q[1] + k[1]]], ze, [m], zr, color, n[i]); });
    return; }
  const along = way === 'x', a0 = along ? x0 : y0, a1 = along ? x1 : y1, c0 = along ? y0 : x0, c1 = along ? y1 : x1, m = (c0 + c1) / 2, P = (a: number, c: number): P2 => (along ? [a, c] : [c, a]), N = (a: number, c: number): P2 => (along ? [a, c] : [c, a]);
  const e0 = hips[0] ? OVER : 0, e1 = hips[1] ? OVER : 0;
  for (const [c, s] of [[c0, -1], [c1, 1]] as P2[]) slope(b, [P(a0 - e0, c), P(a1 + e1, c)], ze, [P(a1 - hips[1], m), P(a0 + hips[0], m)], zr, color, N(0, s));
  ([[a0, hips[0], -1, coped[0]], [a1, hips[1], 1, coped[1]]] as [number, number, number, boolean][]).forEach(([a, h, s, cope]) => {
    if (h) { slope(b, [P(a, c0 - OVER), P(a, c1 + OVER)], ze, [P(a - s * h, m)], zr, color, N(s, 0)); return; }
    brick(b, () => toward(b, [[...P(a, c0), ze - 0.6], [...P(a, c1), ze - 0.6], [...P(a, c1), ze], [...P(a, m), zr], [...P(a, c0), ze]], [...N(s, 0), 0]));
    if (cope) for (const c of [c0 - 0.3, c1 + 0.3]) paint(b, TILE, () => {   // a raised verge of tiles up the gable, with a stone at its top
      const k = (zr - ze) / (m - c0), z = ze - 0.3 * k + 0.15, w = 0.7, g = 0.5, p = P(a + s * 0.12, c), q = P(a + s * 0.12, m), r = P(a - s * w, m), t = P(a - s * w, c);
      toward(b, [[...p, z + g], [...q, zr + 0.15 + g], [...r, zr + 0.15 + g], [...t, z + g]], UP);
      toward(b, [[...p, z - 0.1], [...q, zr + 0.05], [...q, zr + 0.15 + g], [...p, z + g]], [...N(s, 0), 0]); toward(b, [[...t, z - 0.1], [...r, zr + 0.05], [...r, zr + 0.15 + g], [...t, z + g]], [...N(-s, 0), 0]);
      toward(b, [[...p, z - 0.1], [...t, z - 0.1], [...t, z + g], [...p, z + g]], [...N(0, c < m ? -1 : 1), 0]);
    });
    if (cope) { const [x, y] = P(a - s * 0.25, m); paint(b, MARBLE, () => { mass(b, x - 0.55, y - 0.55, x + 0.55, y + 0.55, zr + 0.2, zr + 1.3); b.stack(x, y, 4, [[0.35, zr + 1.3], [0.3, zr + 1.6], [0.55, zr + 2.2], [0.05, zr + 2.4]]); }); }
  });
}
/** A lean-to: its high edge at y0 and its low one at y1, either way. */
function lean(b: Builder, q: number[], color: RGB, edge = WOOD): void {
  const [x0, x1, y0, y1, zt, ze] = q; slope(b, [[x0, y1], [x1, y1]], ze, [[x1, y0], [x0, y0]], zt, color, [0, Math.sign(y1 - y0)], OVER, edge);
}
/** A chimney, corbelled out at its top. */
function chimney(b: Builder, x: number, y: number, z0: number, z1: number): void {
  brick(b, () => { mass(b, x - 0.75, y - 0.5, x + 0.75, y + 0.5, z0, z1 - 0.5, { top: false }); mass(b, x - 0.95, y - 0.7, x + 0.95, y + 0.7, z1 - 0.5, z1, { bottom: true }); });
}

// ---- openings ----

/** A round-arched window by its middle, width, sill, and the top of its arch. */
interface Hole { c: number; w: number; z0: number; z1: number }
function hole(b: Builder, f: Face, d: number, h: Hole): Opening {
  const rise = h.w / 2, spring = h.z1 - rise, o: Opening = { c: h.c, w: h.w, z0: h.z0, z1: spring, rise, depth: 0.4, fill: 'open' }, top = arcPoints(o, 6), e = d - 0.38;
  const uv = (p: number, z: number): P2 => [(p - h.c + rise) / h.w * 2, Math.min(0.999, (z - h.z0) / (h.z1 - h.z0))];
  b.with({ mat: MAT.sash, ledge: [0, 0], ao: 0.85, color: [0, 64, Math.min(255, Math.round(h.w / 2 * 100))] }, () => { const q: P2[] = [[h.c - rise, h.z0], [h.c + rise, h.z0], ...[...top].reverse()]; b.poly(q.map(p => at(f, p[0], e, p[1])), q.map(p => uv(...p))); });
  return o;
}
/** A wall with arched openings cut in it, six sides to an arch, and their reveals. */
function cut(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, ops: Opening[]): void {
  let s = s0;
  for (const o of [...ops].sort((p, q) => p.c - q.c)) {
    const l = o.c - o.w / 2, r = o.c + o.w / 2, top = arcPoints(o, 6), e = d - (o.depth ?? 0.4);
    b.rect(f, s, l, d, z0, z1); b.rect(f, l, r, d, z0, o.z0); s = r;
    for (let i = 0; i < 6; i++) b.poly([at(f, top[i][0], d, top[i][1]), at(f, top[i + 1][0], d, top[i + 1][1]), at(f, top[i + 1][0], d, z1), at(f, top[i][0], d, z1)]);
    b.with({ ao: b.ao * 0.7, mat: MAT.plain }, () => {
      b.poly([at(f, l, d, o.z0), at(f, l, e, o.z0), at(f, l, e, o.z1), at(f, l, d, o.z1)]); b.poly([at(f, r, e, o.z0), at(f, r, d, o.z0), at(f, r, d, o.z1), at(f, r, e, o.z1)]);
      for (let i = 0; i < 6; i++) b.poly([at(f, top[i][0], e, top[i][1]), at(f, top[i + 1][0], e, top[i + 1][1]), at(f, top[i + 1][0], d, top[i + 1][1]), at(f, top[i][0], d, top[i][1])]);
      b.poly([at(f, l, d, o.z0), at(f, r, d, o.z0), at(f, r, e, o.z0), at(f, l, e, o.z0)]);
    });
  }
  b.rect(f, s, s1, d, z0, z1);
}
/** A brick wall from `z0` up to `z1`, with the rule's windows in every storey over `from`; none where `from` is left out. */
function wall(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, from?: number): void {
  const rows: P2[] = [], n = Math.floor((s1 - s0 - 1) / PITCH), step = (s1 - s0) / Math.max(1, n);
  if (from !== undefined && n > 0) for (let z = from + SILL; z + TALL < z1 - 0.5; z += STOREY) rows.push([z, z + TALL]);
  brick(b, () => rowsWall(b, f, d, s0, s1, z0, z1, rows, rows.length ? Array.from({ length: n }, (_, i): [number, number, number] => { const c = s0 + (i + 0.5) * step; return [c - WIDE / 2, c + WIDE / 2, 2]; }) : [], { depth: 0.3, dark: true }));
}
/** A thin course standing out of a wall. */
const course = (b: Builder, f: Face, d: number, s0: number, s1: number, z: number, h = 0.16, color = MARBLE, out = 0.08) => paint(b, color, () => b.box(f, s0, s1, d, d + out, z, z + h, { bottom: true }));

/** A row of round-arched windows in a band of brick: each a middle and a width. */
const arches = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, at: P2[], sill: number, top: number) => brick(b, () => cut(b, f, d, s0, s1, z0, z1, at.map(([c, w]) => hole(b, f, d, { c, w, z0: sill, z1: top }))));
/** A flat pane, a hair out of what is behind it. */
const pane = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number) => b.with({ mat: MAT.sash, color: [0, 64, Math.min(255, Math.round((s1 - s0) * 60))], ao: 0.85, ledge: [0, 0] }, () => b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)], [[0, 0], [2, 0], [2, 1], [0, 1]]));
/** A ring of brick standing out round an arch, `r` to `r + w` from (c, z), with marble blocks under its feet if asked. */
function hood(b: Builder, f: Face, d: number, c: number, z: number, r: number, w: number, color = DEEP): void {
  const arc = (q: number) => Array.from({ length: 11 }, (_, i): P2 => { const t = Math.PI * (1 - i / 10); return [c + q * Math.cos(t), z + q * Math.sin(t)]; }); brick(b, () => b.band(f, arc(r), arc(r + w), d, d + 0.1), color);
}
/** A round or oval stone on a wall. */
const stone = (b: Builder, f: Face, d: number, c: number, z: number, w: number, h: number, color = MARBLE) => paint(b, color, () => b.poly(Array.from({ length: 12 }, (_, i): P3 => { const t = i * Math.PI / 6; return at(f, c + w * Math.cos(t), d + 0.07, z + h * Math.sin(t)); })));
/** The arcade under the eaves: a bay to each letter of `kinds`, `w` a window and `b` blind brick, brick piers between, and terracotta over the arches. */
function gallery(b: Builder, f: Face, d: number, s0: number, s1: number, from: number, pitch: number, kinds: string, sill: number, spring: number, top: number): void {
  const r = pitch * 0.37, e = d - 0.3; let s = s0;
  [...kinds].forEach((k, i) => {
    const c = from + (i + 0.5) * pitch, l = c - r, g = c + r, q = arcPoints({ c, w: 2 * r, z0: sill, z1: spring, rise: r }, 6);
    brick(b, () => {
      b.rect(f, s, l, d, sill, spring); b.with({ ao: 0.75 }, () => b.poly([at(f, l, e, sill), at(f, g, e, sill), ...[...q].reverse().map(p => at(f, p[0], e, p[1]))]));
      b.with({ ao: 0.6 }, () => { b.poly([at(f, l, d, sill), at(f, l, e, sill), at(f, l, e, spring), at(f, l, d, spring)]); b.poly([at(f, g, e, sill), at(f, g, d, sill), at(f, g, d, spring), at(f, g, e, spring)]); b.poly([at(f, l, d, sill), at(f, g, d, sill), at(f, g, e, sill), at(f, l, e, sill)]); });
    });
    paint(b, FRIEZE, () => {
      b.rect(f, s, l, d, spring, top); for (let j = 0; j < 6; j++) { b.poly([at(f, q[j][0], d, q[j][1]), at(f, q[j + 1][0], d, q[j + 1][1]), at(f, q[j + 1][0], d, top), at(f, q[j][0], d, top)]); b.with({ ao: 0.6 }, () => b.poly([at(f, q[j][0], e, q[j][1]), at(f, q[j + 1][0], e, q[j + 1][1]), at(f, q[j + 1][0], d, q[j + 1][1]), at(f, q[j][0], d, q[j][1])])); }
    });
    if (k === 'w') pane(b, f, e + 0.04, l + 0.08, g - 0.08, sill + 0.05, spring - 0.3); s = g;
  });
  brick(b, () => b.rect(f, s, s1, d, sill, spring)); paint(b, FRIEZE, () => b.rect(f, s, s1, d, spring, top));
}
/** A tall wall of the first building away from the garden: a window, a pair, and a window in each of two storeys, as the photograph of 1918 has the corner pavilion. */
function tall(b: Builder, f: Face, d: number, s0: number, s1: number, z1: number, low: number, high = low + 4.8): void {
  const m = (s0 + s1) / 2, k = (s1 - s0) / 18, at4 = [-5.2, -1.1, 1.1, 5.2].map((v): P2 => [m + v * (Math.abs(v) < 2 ? 1 : k), 1.3]), mid = low + 3.6;
  brick(b, () => b.rect(f, s0, s1, d, FOOT, low)); arches(b, f, d, s0, s1, low, mid, at4, low + 0.5, low + 3.1); arches(b, f, d, s0, s1, mid, z1, at4, high, high + 3.2);
}

// ---- the first building ----

function wings(b: Builder): void {
  for (const [wing, lodge, apse, sign, low] of [['west_wing', 'west_lodge', spec.west_apse, -1, 0], ['east_wing', 'east_lodge', spec.east_apse, 1, COURT]] as [string, string, number[], number, number][]) {
    const [x0, x1, y0, , , ze] = R[wing], [u0, u1, v0, v1, , le] = R[lodge], m = (x0 + x1) / 2, out = sign < 0 ? WEST : EAST, inn = sign < 0 ? EAST : WEST;
    const span = (f: Face, a: number, c: number): P2 => (f === EAST ? [a, c] : [-c, -a]), D = (f: Face, a: number, c: number) => (f === EAST ? c : -a);
    wall(b, out, D(out, x0, x1), ...span(out, y0, v0), FOOT, ze, low);
    // `t` turns a place along the building's y into one along the garden face, the same way for both wings
    const t = (v: number) => (inn === EAST ? v : -v), row = (vs: P2[]): P2[] => vs.map(([v, w]) => [t(v), w]), d = D(inn, x0, x1), e = D(inn, u0, u1), [a, c] = span(inn, y0, v0), [g, h] = span(inn, v0, v1), mid = (v0 + v1) / 2;
    // the wing: three arches on columns with two small windows in each, and square windows in pairs under the eaves
    brick(b, () => { b.rect(inn, a, c, d, FOOT, 4.9); b.rect(inn, a, c, d, 6.9, 7.7); b.rect(inn, a, c, d, 8.7, ze); });
    const twos = [30.95, 34.3, 37.65].flatMap(m => [[m - 0.72, 0.95], [m + 0.72, 0.95]] as P2[]); arches(b, inn, d, a, c, 4.9, 6.9, row([[26.6, 1.1], ...twos]), 5, 6.3);
    for (const m of [30.95, 34.3, 37.65]) hood(b, inn, d, t(m), 5.55, 1.45, 0.25); for (const v of [29.3, 32.62, 35.98, 39.3]) paint(b, MARBLE, () => b.box(inn, t(v) - 0.3, t(v) + 0.3, d, d + 0.16, 5.15, 5.55, { bottom: true })); stone(b, inn, d, t(34.3), 7.45, 0.35, 0.5);
    brick(b, () => rowsWall(b, inn, d, a, c, 7.7, 8.7, [[7.75, 8.6]], [22.4, 25.9, 27.2, 31.4, 33, 34.8, 36.4, 40.5].map((v): [number, number, number] => [t(v) - 0.42, t(v) + 0.42, 1]).sort((p, q) => p[0] - q[0]), { depth: 0.25, dark: true }));
    // the gabled end: three arched windows, the middle one higher, over a door under a tiled hood
    brick(b, () => b.rect(inn, g, h, e, FOOT, 7.7)); brick(b, () => { const o = [[mid - 2.2, 1.1, 9.8], [mid, 1.4, 10.3], [mid + 2.2, 1.1, 9.8]].map(([v, w, top]) => hole(b, inn, e, { c: t(v), w, z0: 7.9, z1: top })); cut(b, inn, e, g, h, 7.7, le, o); });
    for (const [v, r, z] of [[mid - 2.2, 0.6, 9.25], [mid, 0.75, 9.6], [mid + 2.2, 0.6, 9.25]]) hood(b, inn, e, t(v), z, r, 0.35);
    paint(b, DOOR, () => b.rect(inn, t(mid) - 0.7, t(mid) + 0.7, e + 0.05, 3.4, 6)); paint(b, TILE, () => { const w = 1.75, [p, q] = [t(mid) - w, t(mid) + w]; b.poly([at(inn, p, e + 1.5, 6.45), at(inn, q, e + 1.5, 6.45), at(inn, q, e, 7.35), at(inn, p, e, 7.35)]); b.with({ ao: 0.5 }, () => b.poly([at(inn, p, e, 6.3), at(inn, q, e, 6.3), at(inn, q, e + 1.5, 6.3), at(inn, p, e + 1.5, 6.3)])); b.rect(inn, p, q, e + 1.5, 6.3, 6.45); }, MAT.tile);
    paint(b, FRIEZE, () => { for (const s of [-1, 1]) { b.box(inn, t(mid) + s * 4.5 - 1, t(mid) + s * 4.5 + 1, e, e + 0.04, 9.5, 9.95); const k = t(mid) + s * 4.4; b.poly([at(inn, k, e + 0.05, 6.6), at(inn, k + 0.5, e + 0.05, 7.6), at(inn, k - 0.5, e + 0.05, 7.6)]); } });
    wall(b, out, D(out, u0, u1), ...span(out, v0, v1), FOOT, le, low);
    wall(b, NORTH, v1, -u1, -u0, FOOT, le); wall(b, SOUTH, -v0, u0, u1, FOOT, le);
    roof(b, wing); roof(b, lodge);
    // the half-round end toward South Street, in five sides
    const [ax, ay, rx, ry, zt, zw] = apse, pt = (i: number, q = 0): P2 => { const t = Math.PI * i / 5; return [ax + (rx + q) * Math.cos(t), ay + (ry + q) * Math.sin(t)]; };
    for (let i = 0; i < 5; i++) {
      const { f, l: w } = run(pt(i), pt(i + 1)); wall(b, f, 0, 0, w, FOOT, zw);
      paint(b, TILE, () => toward(b, [[...pt(i, OVER), zw + 0.05], [...pt(i + 1, OVER), zw + 0.05], [ax, ay, zt]], UP), MAT.tile);
      paint(b, WOOD, () => { toward(b, [[...pt(i, OVER), zw - 0.2], [...pt(i + 1, OVER), zw - 0.2], [...pt(i + 1, OVER), zw + 0.05], [...pt(i, OVER), zw + 0.05]], [f.dx, f.dy, 0]); });
    }
    chimney(b, m, 46.4, 12.3, 15);
  }
}
function backRange(b: Builder): void {
  for (const [key, corner, sign] of [['back_west', 'west_corner', -1], ['back_east', 'east_corner', 1]] as [string, string, number][]) {
    const [x0, x1, y0, y1, , ze] = R[key], [u0, u1, v0, v1, , ce] = R[corner];
    // to the garden: nine bays of gallery over a wide arch with two windows and a pair at either side
    const a = -x1, c = -x0, m = (a + c) / 2, P = 1.77;
    brick(b, () => { b.rect(NORTH, a, c, y1, FOOT, 4.9); b.rect(NORTH, a, c, y1, 7.2, 8.6); }); arches(b, NORTH, y1, a, c, 4.9, 7.2, [-6.6, -5.05, -0.95, 0.95, 5.05, 6.6].map((v): P2 => [m + v, 1.2]), 5.05, 6.6);
    hood(b, NORTH, y1, m, 5.9, 2, 0.3); stone(b, NORTH, y1, m, 6.95, 0.42, 0.42, FRIEZE); gallery(b, NORTH, y1, a, c, m - 4.5 * P, P, 'wwbwwwbww', 8.6, 11.1, ze); stone(b, NORTH, y1 + 0.04, m, 8.35, 0.42, 0.62);
    tall(b, SOUTH, -y0, x0, x1, ze, YARD + 1);
    // the corner pavilions: blind arches to the garden, tall windows to the back and side
    brick(b, () => b.rect(NORTH, -u1, -u0, v1, FOOT, ce)); for (const v of [u0 + 4.5, (u0 + u1) / 2, u1 - 4.5]) { hood(b, NORTH, v1, -v, 11, 1.5, 0.3); }
    tall(b, SOUTH, -v0, u0, u1, ce, YARD + 1); if (sign < 0) tall(b, WEST, -u0, -v1, -v0, ce, YARD + 1); else brick(b, () => b.rect(WEST, -v1, -v0, -u0, FOOT, ce)); if (sign < 0) brick(b, () => b.rect(EAST, v0, v1, u1, FOOT, ce)); else wall(b, EAST, u1, v0, v1, FOOT, ce);
    roof(b, key, [0, 0], TILE, [false, false]); roof(b, corner);
    chimney(b, sign < 0 ? -66.4 : -17.4, 11.6, 15, 18); chimney(b, sign < 0 ? -47.6 : -35.4, 11.6, 16, 19.2);
  }
}
/** The middle pavilion: the main door's marble porch, round-topped, on a terrace with a stair up to it at either end. */
function pavilion(b: Builder): void {
  const [x0, x1, y0, y1, , ze] = R.pavilion, P = spec.porch, c = -(P.x[0] + P.x[1]) / 2, half = (P.x[1] - P.x[0]) / 2, T = GARDEN + 2.2, [sp, top] = P.z, w = half * 2 - 1.5;   // # heuristic: piers of 0.75 m
  const o: Opening = { c, w, z0: T, z1: sp, rise: w / 2, depth: 0, fill: 'open' }, q = arcPoints(o, 10), shell = Array.from({ length: 11 }, (_, i): P2 => { const t = Math.PI * (1 - i / 10); return [c + half * Math.cos(t), sp + (top - sp) * Math.sin(t)]; });
  roof(b, 'pavilion'); wall(b, NORTH, y1, -x1, -x0, FOOT, ze); wall(b, SOUTH, -y0, x0, x1, FOOT, ze);
  wall(b, WEST, -x0, -y1, -19.3, FOOT, ze); wall(b, WEST, -x0, -19.3, -y0, FOOT, ze); wall(b, EAST, x1, 19.3, y1, FOOT, ze); wall(b, EAST, x1, y0, 19.3, FOOT, ze);
  paint(b, MARBLE, () => {
    const d = y1, out = P.y - y1, l = c - w / 2, e = c + w / 2;
    b.band(NORTH, q, shell, d, d + out); for (const [a, g] of [[c - half, l], [e, c + half]]) b.box(NORTH, a, g, d, d + out, T, sp);
    b.with({ ao: 0.8 }, () => b.poly([[l, T], [e, T], ...[...q].reverse()].map(p => at(NORTH, p[0], d + 0.03, p[1]))));
    for (const v of [l - 0.38, e + 0.38]) b.box(NORTH, v - 0.55, v + 0.55, d, d + out + 0.25, sp - 0.35, sp + 0.05, { bottom: true });
    paint(b, DOOR, () => b.rect(NORTH, c - 1.5, c + 1.5, d + 0.06, T, 10.6)); b.box(NORTH, c - 1.9, c + 1.9, d, d + 0.25, 10.6, 11.2, { bottom: true });
    // before it a brick front with a flat top and a slope to either end, hiding the two stairs, with the lower door in its middle
    const y = spec.terrace[2] + 0.5, w1 = 3, w2 = 7.2, F = T + 0.9, G = 5.5, line: P2[] = [[c - w2, G], [c - w1, F], [c + w1, F], [c + w2, G]];
    brick(b, () => { b.poly([at(NORTH, c - w2, y, FOOT), at(NORTH, c + w2, y, FOOT), ...[...line].reverse().map(p => at(NORTH, p[0], y, p[1]))]); b.rect(EAST, d, y, -(c - w2), FOOT, G); b.rect(WEST, -y, -d, c + w2, FOOT, G); });
    for (let i = 0; i < 3; i++) { const [p, k] = [line[i], line[i + 1]]; b.poly([at(NORTH, p[0], y + 0.05, p[1] + 0.12), at(NORTH, k[0], y + 0.05, k[1] + 0.12), at(NORTH, k[0], y - 0.35, k[1] + 0.12), at(NORTH, p[0], y - 0.35, p[1] + 0.12)]); b.poly([at(NORTH, p[0], y + 0.05, p[1] - 0.05), at(NORTH, k[0], y + 0.05, k[1] - 0.05), at(NORTH, k[0], y + 0.05, k[1] + 0.12), at(NORTH, p[0], y + 0.05, p[1] + 0.12)]);
      const o1 = i === 1 ? T : p[1] - 0.6, o2 = i === 1 ? T : k[1] - 0.6; b.poly([at(NORTH, p[0], y - 0.35, o1), at(NORTH, k[0], y - 0.35, o2), at(NORTH, k[0], d, o2), at(NORTH, p[0], d, o1)]); }
    const door = arcPoints({ c, w: 2, z0: GARDEN, z1: 5.7, rise: 1 }, 8); paint(b, SLIT, () => b.poly([at(NORTH, c - 1, y + 0.03, FOOT), at(NORTH, c + 1, y + 0.03, FOOT), ...[...door].reverse().map(p => at(NORTH, p[0], y + 0.03, p[1]))])); hood(b, NORTH, y, c, 5.7, 1, 0.4);
    // the tiles across the front, the star over the arch
    paint(b, FRIEZE, () => { for (const k of [-1, 1]) { for (const [z, o] of [[13.2, 3], [10.9, 3]]) b.box(NORTH, c + (k < 0 ? -7.4 : o), c + (k < 0 ? -o : 7.4), d, d + 0.04, z - 0.22, z + 0.22); const v = c + k * 4.9; b.poly([at(NORTH, v, d + 0.06, 9.1), at(NORTH, v + 0.65, d + 0.06, 10.7), at(NORTH, v - 0.65, d + 0.06, 10.7)]); } });
    for (const k of [-1, 1]) stone(b, NORTH, d, c + k * 4.9, 11, 0.38, 0.38); stone(b, NORTH, d, c, 17.1, 1.1, 1.1, DEEP); stone(b, NORTH, d + 0.03, c, 17.1, 0.55, 0.55, FRIEZE);
  });
}

// ---- the Harrison Rotunda ----

function rotunda(b: Builder): void {
  const [[r, ze], [ri, zi], [ro, zo], [rl, zl], [rt, zt]] = spec.drum, w = r - 0.5, N = 48;
  // eight threes of arched windows under the low roof: each window is a flat of 11.25 degrees, a flat of brick between the threes
  const Z0 = 21.8, Z1 = 25.5; brick(b, () => { b.lathe(CX, CY, [[w, FOOT], [w, Z0]], N); b.lathe(CX, CY, [[w, Z1 + 0.35], [w, ze]], N); });
  paint(b, FRIEZE, () => b.lathe(CX, CY, [[w, Z0 - 0.35], [w + 0.28, Z0 - 0.25], [w + 0.28, Z0], [w - 0.1, Z0 + 0.02]], N));
  for (let i = 0; i < 32; i++) {
    const p = (k: number): P2 => { const t = (k - 0.5) * Math.PI / 16; return [CX + w * Math.cos(t), CY + w * Math.sin(t)]; }, { f, l } = run(p(i), p(i + 1));
    if ((i + 2) % 4 === 0) brick(b, () => b.rect(f, 0, l, 0, Z0, Z1 + 0.35)); else { arches(b, f, 0, 0, l, Z0, Z1 + 0.35, [[l / 2, 1.7]], Z0 + 0.1, Z1); hood(b, f, 0, l / 2, Z1 - 0.85, 0.87, 0.28); }
  }
  const ring = (p: P2[], color: RGB, mat: Builder['mat'] = MAT.plain) => paint(b, color, () => b.lathe(CX, CY, p, N), mat);
  // the low roof round the drum, the wall above it, and the great roof in sixteen slopes under its lantern
  ring([[w, ze - 0.12], [r + 0.4, ze - 0.12], [r + 0.4, ze + 0.12]], WOOD); paint(b, TILE, () => b.stack(CX, CY, 40, [[r + 0.4, ze + 0.12], [ri, zi]]), MAT.tile);
  brick(b, () => b.stack(CX, CY, 16, [[ri, zi - 0.1], [ri, zo - 0.4], [ro, zo - 0.25]]));
  for (let i = 0; i < 16; i++) { const p = (k: number): P2 => { const t = (k - 0.5) * Math.PI / 8; return [CX + ri * Math.cos(t), CY + ri * Math.sin(t)]; }, { f, l } = run(p(i), p(i + 1)); paint(b, SLIT, () => { for (const v of i % 2 ? [-1.6, 1.6] : [-1.6, 0, 1.6]) { const u = v ? 0.13 : 0.24; b.rect(f, l / 2 + v - u, l / 2 + v + u, 0.04, zi + 0.55, zi + (v ? 0.9 : 1.3)); } }); }
  paint(b, WOOD, () => b.stack(CX, CY, 16, [[ro, zo - 0.25], [ro, zo]])); paint(b, TILE, () => b.stack(CX, CY, 16, [[ro, zo], [rl, zl]]), MAT.tile);
  const s = 1 / Math.cos(Math.PI / 16);
  paint(b, [98, 78, 70], () => { for (let i = 0; i < 16; i++) { const a = (i + 0.5) * Math.PI / 8, c = Math.cos(a), n = Math.sin(a); b.beam([CX + ro * s * c, CY + ro * s * n, zo], [CX + rl * s * c, CY + rl * s * n, zl], 0.28, 0.12, [c * 0.4, n * 0.4, 0.9]); } });
  paint(b, COPPER, () => { b.stack(CX, CY, 16, [[rl + 0.1, zl - 0.1], [rl + 0.1, zl + 0.5], [rl + 0.35, zl + 0.6], [rl + 0.35, zl + 0.8], [1, zt - 0.7], [0.9, zt - 0.3], [rt, zt]]); });
  paint(b, [112, 150, 140], () => { for (let i = 0; i < 16; i++) { const a = (i + 0.5) * Math.PI / 8, c = Math.cos(a), n = Math.sin(a), e = rl + 0.4; b.beam([CX + e * c, CY + e * n, zl + 0.8], [CX + c, CY + n, zt - 0.7], 0.12, 0.1, [c * 0.4, n * 0.4, 0.9]); } });
}
/** The hall that joins the rotunda to the first building, and the porch at its back. */
function neck(b: Builder): void {
  const [x0, x1, y0, y1, , ze] = R.neck, [u0, u1, v0, v1, , pe] = R.south_porch;
  roof(b, 'neck', [0, 0], TILE, [false, true]); wall(b, NORTH, y1, -x1, -x0, 10, ze); wall(b, WEST, -x0, 13, -y0, FOOT, ze); wall(b, EAST, x1, y0, -13, FOOT, ze);
  // a wide arch with a window pair in it between two blind ones, and a small pair above (the photographs of 1918 and 2015)
  for (const [f, d, a, c] of [[WEST, -x0, -y1, 13], [EAST, x1, -13, y1]] as [Face, number, number, number][]) { const m = (a + c) / 2; brick(b, () => { b.rect(f, a, c, d, FOOT, 5.8); b.rect(f, a, c, d, 10.4, 13.4); }); arches(b, f, d, a, c, 5.8, 10.4, [[m - 1.1, 1.5], [m + 1.1, 1.5]], 6.2, 9.8); arches(b, f, d, a, c, 13.4, ze, [[m - 0.8, 0.95], [m + 0.8, 0.95]], 13.8, 15.8); hood(b, f, d, m, 9, 2.1, 0.35); for (const v of [-4.4, 4.4]) hood(b, f, d, m + v, 8.6, 1.1, 0.3); }
  wall(b, WEST, -u0, -v1, -v0, FOOT, pe); wall(b, EAST, u1, v0, v1, FOOT, pe); wall(b, SOUTH, -v0, u0, u1, FOOT, pe); roof(b, 'south_porch', [0, 0], TILE, [true, false]);
}

// ---- the Coxe, Sharpe, and Mainwaring Wings ----

function coxe(b: Builder): void {
  const [x0, x1, y0, y1, , ze] = R.coxe, n = L.coxe_north, s = L.coxe_south;
  wall(b, NORTH, y1, -x1, -x0, FOOT, ze, 15.4); wall(b, SOUTH, -y0, x0, x1, FOOT, ze, 15.4); wall(b, EAST, x1, y0, y1, 15, ze);
  roof(b, 'coxe', [0, 0], TILE, [false, false]); lean(b, n, TILE); lean(b, s, TILE);
  wall(b, NORTH, n[3], -n[1], -n[0], FOOT, n[5], YARD); wall(b, EAST, n[1], n[3] - 6, n[3], FOOT, n[5]); wall(b, SOUTH, -s[3], s[0], s[1], FOOT, s[5], 4.6);
  brick(b, () => toward(b, [[n[1], n[2], n[5] - 0.2], [n[1], n[3], n[5] - 0.2], [n[1], n[2], n[4]]], [1, 0, 0]));
  // skylights in the side roofs, some with red covers: their places from the City's 2025 aerial photograph
  const light = (q: number[], x: number, color: RGB, w = 1.9) => { const t = (v: number) => q[2] + (q[3] - q[2]) * v, z = (v: number) => q[4] + (q[5] - q[4]) * v + 0.42; paint(b, color, () => { toward(b, [[x - w, t(0.2), z(0.2)], [x + w, t(0.2), z(0.2)], [x + w, t(0.72), z(0.72)], [x - w, t(0.72), z(0.72)]], UP); toward(b, [[x - w, t(0.72), z(0.72) - 0.4], [x + w, t(0.72), z(0.72) - 0.4], [x + w, t(0.72), z(0.72)], [x - w, t(0.72), z(0.72)]], [0, Math.sign(q[3] - q[2]), 0]); for (const e of [-1, 1]) toward(b, [[x + e * w, t(0.2), z(0.2) - 0.4], [x + e * w, t(0.72), z(0.72) - 0.4], [x + e * w, t(0.72), z(0.72)], [x + e * w, t(0.2), z(0.2)]], [e, 0, 0]); }); };
  for (const x of [-12, -6, 0]) light(n, x, [150, 84, 82]); light(n, -22, [196, 206, 200], 3.8);
  for (const x of [-24.5, -20, -10.5, -1.5, 8, 12.5]) light(s, x, [150, 84, 82]);
}
/** The front to the forecourt, measured on the Survey's photograph: five deep arches on marble blocks, three with marble doorways, under a gallery of
 * windows in pairs. Past the arches the photograph shows the first arched window and low windows; the rest of that row is by rule. */
function sharpe(b: Builder): void {
  const [, x1, y0, y1, , ze] = R.sharpe, x0 = -1.2, C = -29.5, P = 4.33, w = 3.3, sp = 5.6, D = 0.95, a = -x1, c = -x0, foot = COURT + 0.4, SILL2 = 9.7, L = C - 2.5 * P, G = C + 2.5 * P;
  const five = [-2, -1, 0, 1, 2].map(k => C + k * P), g = 1.54, side: P2[] = [15.4, 20, 24.6].flatMap(v => [[C - v, 1.3], [C + v, 1.3]] as P2[]);
  brick(b, () => {
    b.rect(NORTH, a, c, y1, FOOT, foot); b.rect(NORTH, a, c, y1, 7.6, SILL2); cut(b, NORTH, y1, L, G, foot, 7.6, five.map((m): Opening => ({ c: m, w, z0: foot, z1: sp, rise: w / 2, depth: D, fill: 'open' })));
    for (const [p, q] of [[a, L], [G, c]] as P2[]) { rowsWall(b, NORTH, y1, p, q, foot, 1.4, [[0.3, 1.1]], side.filter(v => v[0] > p && v[0] < q).sort((u, v) => u[0] - v[0]).map(([m]): [number, number, number] => [m - 0.9, m + 0.9, 2]), { depth: 0.25, dark: true }); cut(b, NORTH, y1, p, q, 1.4, 7.6, side.filter(v => v[0] > p && v[0] < q).map(([m, v]) => hole(b, NORTH, y1, { c: m, w: v, z0: 3.6, z1: 6.4 }))); }
  });
  five.forEach((m, k) => {
    const d = y1 - D;
    b.with({ ao: 0.8 }, () => brick(b, () => { cut(b, NORTH, d, m - w / 2, m + w / 2, foot, sp + w / 2, [-0.66, 0.66].map(v => hole(b, NORTH, d, { c: m + v, w: 0.95, z0: 4.15, z1: 6.3 }))); }));
    stone(b, NORTH, d, m, 6.75, 0.2, 0.2); hood(b, NORTH, y1, m, sp, w / 2 + 0.08, 0.42);
    if (k > 0 && k < 4) paint(b, MARBLE, () => {
      b.box(NORTH, m - 1.4, m - 1.02, d, d + 0.3, foot, 2.1); b.box(NORTH, m + 1.02, m + 1.4, d, d + 0.3, foot, 2.1); b.box(NORTH, m - 1.4, m + 1.4, d, d + 0.3, 2.1, 2.5); b.box(NORTH, m - 1.6, m + 1.6, d, d + 0.45, 2.5, 2.75, { bottom: true });
      b.extrude(NORTH, [[m - 1.35, 2.75], [m + 1.35, 2.75], [m + 1.2, 3.4], [m + 0.4, 3.95], [m - 0.4, 3.95], [m - 1.2, 3.4]], d, d + 0.25); paint(b, DOOR, () => b.rect(NORTH, m - 1.02, m + 1.02, d + 0.06, foot, 2.1));
    }); else for (const v of [-0.48, 0.48]) pane(b, NORTH, d + 0.04, m + v - 0.4, m + v + 0.4, 0.85, 1.9);
  });
  paint(b, MARBLE, () => {
    for (let k = 0; k < 6; k++) { const m = L + k * P; b.box(NORTH, m - 0.5, m + 0.5, y1, y1 + 0.18, sp - 0.5, sp, { bottom: true }); b.box(NORTH, m - 0.45, m + 0.45, y1, y1 + 0.15, foot, foot + 0.55); }
    b.extrude(NORTH, [[C - 2.6, 8.6], [C - 0.7, 8.6], [C, 8.35], [C + 0.7, 8.6], [C + 2.6, 8.6], [C + 2.3, 9.3], [C + 0.6, 9.4], [C, 9.75], [C - 0.6, 9.4], [C - 2.3, 9.3]], y1, y1 + 0.22);
    for (const v of [-3.3, 3.3]) { mass(b, -(C + v) - 0.45, y1 + 3.2, -(C + v) + 0.45, y1 + 4.6, FOOT, foot + 0.5); mass(b, -(C + v) - 0.3, y1 + 3.4, -(C + v) + 0.3, y1 + 4.3, foot + 0.5, foot + 1.6); }
  });
  for (const v of [-12.63, 12.63]) stone(b, NORTH, y1, C + v, 7.4, 0.42, 0.42); course(b, NORTH, y1, a, c, SILL2 - 0.45, 0.16, DEEP, 0.1);
  const n = 19, bays = Array.from({ length: 2 * n }, (_, i) => { const k = i < n ? n - 1 - i : i - n; return k % 3 ? 'w' : 'b'; }).join('');
  gallery(b, NORTH, y1, a, c, C - n * g, g, bays, SILL2, 11.75, ze);
  roof(b, 'sharpe', [0, 0], TILE, [false, false]); roof(b, 'sharpe_back', [0, 0], TILE, [false, false]); wall(b, EAST, x1, y0, y1, FOOT, ze);
  wall(b, SOUTH, -y0, -0.6, 21, FOOT, ze, YARD); wall(b, SOUTH, -y0, 37, x1, FOOT, ze, YARD);
  const [u0, u1, v0, , , be] = R.sharpe_back; wall(b, SOUTH, -v0, u0, u1, FOOT, be); chimney(b, 57, 16.6, 13.5, 17.6);
  // the two small towers and the raised patio behind
  const [p0, p1, q0, q1, pz] = spec.patio; brick(b, () => mass(b, p0, q0, p1, q1, FOOT, pz + 0.9, { top: false })); paint(b, [190, 170, 144], () => plate(b, p0 + 0.3, q0, p1 - 0.3, q1, pz)); brick(b, () => { b.rect(NORTH, -p1, -p0, q0 + 0.02, pz, pz + 0.9); b.rect(EAST, q0, q1, p0 + 0.3, pz, pz + 0.9); b.rect(WEST, -q1, -q0, -p1 + 0.3, pz, pz + 0.9); plate(b, p0, q0, p0 + 0.3, q1, pz + 0.9); plate(b, p1 - 0.3, q0, p1, q1, pz + 0.9); });
  for (const [a, e, g, h] of spec.patio_towers) { brick(b, () => mass(b, a, g, e, h, FOOT, spec.patio_tower_z, { top: false })); paint(b, TAR, () => plate(b, a, g, e, h, spec.patio_tower_z)); }
}
function mainwaring(b: Builder): void {
  const [x0, x1, y0, y1, , ze] = R.mainwaring;
  roof(b, 'mainwaring', [0, 8.4]);
  wall(b, SOUTH, -y0, x0, x1, FOOT, ze); wall(b, NORTH, y1, -x1, -x0, FOOT, ze); wall(b, EAST, x1, y0, y1, FOOT, ze, 0);
  // white bays, two toward the forecourt and one toward the street: their plans and tops are measured. # heuristic: the panes in them
  const bays: [Face, number, number, number, number, number][] = [...spec.bays.map(([v0, v1, u, z]): [Face, number, number, number, number, number] => [WEST, -x0, -u, -v1, -v0, z]), [NORTH, y1, spec.street_bay[2], -spec.street_bay[1], -spec.street_bay[0], spec.street_bay[3]]];
  let s = -y1; for (const [, , , a, c] of bays.slice(0, 2)) { wall(b, WEST, -x0, s, a, FOOT, ze, 0); wall(b, WEST, -x0, a, c, FOOT, ze); s = c; } wall(b, WEST, -x0, s, -y0, FOOT, ze, 0);
  for (const [f, d, o, a, c, zt] of bays) {
    const n = Math.max(2, Math.round((c - a) / 2.4)), w = (c - a) / n; paint(b, FRAME, () => b.box(f, a, c, d, o, -2.6, zt, { bottom: true }));
    for (let z = -1.4; z + 3 < zt; z += STOREY) for (let i = 0; i < n; i++) { const l = a + i * w + 0.25, e = l + w - 0.5; b.with({ mat: MAT.sash, color: [0, 64, 100], ao: 0.85 }, () => b.poly([at(f, l, o + 0.02, z), at(f, e, o + 0.02, z), at(f, e, o + 0.02, z + 3.2), at(f, l, o + 0.02, z + 3.2)], [[0, 0], [2, 0], [2, 1], [0, 1]])); }
  }
}

// ---- the Academic Wing ----

function academic(b: Builder): void {
  const [ox, oy] = spec.ring.outer, [ix, iy] = spec.ring.inner, { x: rx, y: ry, hip, z: [lo, hi] } = spec.ring, [sx, sy] = spec.shelf.outer, [sh, sl] = spec.shelf.z, Z = spec.deck_z, N = L.academic_north, S = L.academic_south, B = L.academic_bay;
  lean(b, N, NEW_TILE, COPPER); lean(b, S, NEW_TILE, COPPER); lean(b, B, NEW_TILE, COPPER);
  wall(b, NORTH, -14, -43, -15.6, FOOT, N[5], YARD);
  brick(b, () => { b.rect(WEST, 14, -S[2], -15.6, FOOT, N[5]); toward(b, [[15.6, N[3], N[5]], [15.6, N[2], N[5]], [15.6, N[2], N[4]]], [-1, 0, 0]); });
  // the slanted wall and its corner
  const D = spec.deck as P2[], at2 = (i: number, j: number) => run(D[i], D[j]);
  for (const e of [at2(4, 5), at2(5, 6)]) { wall(b, e.f, 0, 0, e.l, FOOT, Z + 0.5, YARD); paint(b, PALE, () => b.box(e.f, 0, e.l, -0.35, 0.04, Z + 0.5, Z + 0.7, { back: true, bottom: true })); }
  brick(b, () => { b.rect(WEST, -12.7, -3.6, -60.2, FOOT, Z + 0.5); b.rect(WEST, 14, 26, -43, 16.5, Z + 0.5); });
  paint(b, TAR, () => { for (const t of [[0, 1, 4], [0, 4, 5], [0, 5, 6], [1, 2, 3], [1, 3, 4]]) toward(b, t.map((i): P3 => [...D[i], Z]), UP); plate(b, rx, iy - 1.6, ix, iy, Z); plate(b, ix, iy - 1.6, ix + 1.6, ry, Z); });
  // the top storey's roof falls outward from the wall round the deck
  const tile = (ps: P3[], to: P3 = UP) => paint(b, NEW_TILE, () => toward(b, ps, to), MAT.tile), green = (ps: P3[], to: P3) => paint(b, COPPER, () => toward(b, ps, to));
  const o = 0.5, k = (hi - lo) / (ox - ix), zl = lo - o * k;
  tile([[rx, oy - o, zl], [ox + o, oy - o, zl], [ix, iy, hi], [rx, iy, hi]]); tile([[ox + o, oy - o, zl], [ox + o, ry + o, zl], [ix, hip, hi], [ix, iy, hi]]); tile([[ox + o, ry + o, zl], [ix - 0.3, ry + o, zl], [ix, hip, hi]]);
  green([[rx, oy - o, zl - 0.45], [ox + o, oy - o, zl - 0.45], [ox + o, oy - o, zl], [rx, oy - o, zl]], [0, -1, 0]); green([[ox + o, oy - o, zl - 0.45], [ox + o, ry + o, zl - 0.45], [ox + o, ry + o, zl], [ox + o, oy - o, zl]], [1, 0, 0]); green([[ox + o, ry + o, zl - 0.45], [ix, ry + o, zl - 0.45], [ix, ry + o, zl], [ox + o, ry + o, zl]], [0, 1, 0]);
  green([[rx, iy, hi - 0.5], [ix, iy, hi - 0.5], [ix, iy, hi + 0.05], [rx, iy, hi + 0.05]], [0, 1, 0]); green([[ix, iy, hi - 0.5], [ix, hip, hi - 0.5], [ix, hip, hi + 0.05], [ix, iy, hi + 0.05]], [-1, 0, 0]);
  green([[ix, hip, hi + 0.05], [ix, hip, hi - 0.5], [ix - 0.3, ry + o, zl - 0.5], [ix - 0.3, ry + o, zl]], [-1, 0, 0]);
  brick(b, () => {
    b.with({ ao: 0.6 }, () => { b.rect(NORTH, -ix, -rx, iy - 1.6, Z, hi - 0.4); b.rect(WEST, -ry, -iy, -ix - 1.6, Z, hi - 0.8); });
    b.rect(WEST, -iy, -oy, -rx, 15, lo); toward(b, [[rx, iy, lo], [rx, oy, lo], [rx, iy, hi]], [-1, 0, 0]);
  });
  brick(b, () => { b.rect(EAST, oy, ry, ox, sl, lo); b.rect(SOUTH, rx, ox, -oy, sl, lo); b.rect(NORTH, -ox, -ix, ry, Z - 6, lo); b.rect(SOUTH, S[0], S[1], -S[3], sl, S[5]); });
  // the lower roof round the back and the drive, over brick
  const W = 15.6, top: P2[] = [[W, oy], [ox, oy], [ox, spec.shelf.y]], q = 0.5, zq = sl - q * (sh - sl) / (oy - sy), Y = spec.shelf.y;
  for (const [a, e] of [[W, B[0]], [B[1], sx + q]]) tile([[a, sy - q, zq], [e, sy - q, zq], [Math.min(e, ox), oy, sh], [a, oy, sh]]); tile([[sx + q, sy - q, zq], [sx + q, Y, zq], top[2].concat(sh) as P3, top[1].concat(sh) as P3]);
  green([[W, sy - q, zq - 0.45], [sx + q, sy - q, zq - 0.45], [sx + q, sy - q, zq], [W, sy - q, zq]], [0, -1, 0]); green([[sx + q, sy - q, zq - 0.45], [sx + q, Y, zq - 0.45], [sx + q, Y, zq], [sx + q, sy - q, zq]], [1, 0, 0]);
  wall(b, SOUTH, -sy, W, sx, FOOT, sl + 0.1, YARD - 2); wall(b, EAST, sx, sy, Y, FOOT, sl + 0.1, COURT);
  brick(b, () => { b.rect(NORTH, -sx, -60, Y, FOOT, sl); toward(b, [[ox, Y, sl], [sx, Y, sl], [ox, Y, sh]], [0, 1, 0]); mass(b, B[0], B[3], B[1], B[2], sl, B[5], { top: false }); for (const x of [B[0], B[1]]) toward(b, [[x, B[3], B[5]], [x, B[2], B[5]], [x, B[2], B[4]]], [x === B[0] ? -1 : 1, 0, 0]); });
  // the machine house where the wings meet
  const [m0, m1, n0, n1, mz] = spec.block; brick(b, () => { for (const w of [0, 0.3]) { b.rect(NORTH, -m1 + w, -m0 - w, w ? n0 + w : n1, w ? 16.6 : FOOT, mz); } b.rect(SOUTH, m0, m1, -n0, 13, mz); b.rect(EAST, n0, n1, m1, FOOT, mz); b.rect(WEST, -n1, -n0, -m0, 12, mz); b.rect(SOUTH, m0, m1, -n1 + 0.3, 16.6, mz); b.rect(EAST, n0, n1, m0 + 0.3, 16.6, mz); b.rect(WEST, -n1, -n0, -m1 + 0.3, 16.6, mz); });
  paint(b, PALE, () => { for (const [a, c, e, g] of [[m0 - 0.1, n0 - 0.1, m1 + 0.1, n0 + 0.35], [m0 - 0.1, n1 - 0.35, m1 + 0.1, n1 + 0.1], [m0 - 0.1, n0, m0 + 0.35, n1], [m1 - 0.35, n0, m1 + 0.1, n1]]) mass(b, a, c, e, g, mz, mz + 0.2, { bottom: true }); }); paint(b, TAR, () => plate(b, m0, n0, m1, n1, 16.6)); paint(b, [176, 178, 176], () => { mass(b, 64.6, 14.4, 68.6, 18.6, 16.6, 19.4); mass(b, 70, 14.4, 74, 18.6, 16.6, 19.4); });
  // the light court on the deck: a roof house, and two slopes of glass against it
  const prism = (ps: P2[], z: (p: P2) => number, color: RGB, topMat: Builder['mat'], side: RGB) => { ps.forEach((p, i) => { const e = ps[(i + 1) % ps.length], g = run(p, e).f; paint(b, side, () => toward(b, [[...p, Z], [...e, Z], [...e, z(e)], [...p, z(p)]], [g.dx, g.dy, 0])); }); paint(b, color, () => toward(b, ps.map((p): P3 => [...p, z(p)]), UP), topMat); };
  const [g1, g0] = spec.skylight_z, [h0, h1] = spec.low_skylight_z; prism(spec.penthouse as P2[], () => spec.penthouse_z, TAR, MAT.plain, BRICK);
  prism(spec.skylight as P2[], p => (p[0] < 56 ? g1 : g0), [184, 200, 206], MAT.plain, [168, 182, 188]); prism(spec.low_skylight as P2[], p => (p[1] < -21 ? h0 : h1), [168, 184, 190], MAT.plain, PALE);
  // the bridge across the court to the Sharpe Wing. # heuristic: a storey deep, with no posts drawn
  const [p, e, w, zt, zb] = spec.bridge as [P2, P2, number, number, number], { f, l } = run(p, e);
  brick(b, () => { b.box(f, 0, l, -w, 0, zt - STOREY, zb, { back: true, bottom: true }); for (const g of [-0.3, -w]) b.box(f, 0, l, g, g + 0.3, zb, zt - 0.12, { back: true }); }); paint(b, PALE, () => { for (const g of [-0.33, -w - 0.03]) b.box(f, 0, l, g, g + 0.36, zt - 0.12, zt, { back: true, bottom: true }); });
}

// ---- the garden and the forecourt, each over its own ground ----

function garden(b: Builder): void {
  const [x0, x1, y0, y1, ze, zr] = spec.gate, m = (y0 + y1) / 2, [p0, p1, q0, q1] = spec.pool, W = 62.4;
  // the wall along South Street, and the covered gate in it
  for (const [a, c] of [[-65, x0], [x1, -17]]) { brick(b, () => mass(b, a, W - 0.3, c, W + 0.3, -7, 0.9, { top: false })); paint(b, MARBLE, () => mass(b, a, W - 0.4, c, W + 0.4, 0.9, 1.1, { bottom: true })); }
  brick(b, () => { for (const x of [x0, x1 - 1.4]) mass(b, x, y0 + 0.5, x + 1.4, y1 - 0.5, -7, ze); });
  paint(b, WOOD, () => { for (const y of [y0 + 0.7, y1 - 0.7]) b.box(SOUTH, x0 + 1.4, x1 - 1.4, -y - 0.2, -y + 0.2, ze - 0.7, ze, { back: true, bottom: true }); for (const s of [0.35, 0.65]) { const x = x0 + (x1 - x0) * s; mass(b, x - 0.18, y1 - 0.9, x + 0.18, y1 - 0.5, -4, ze - 0.7); mass(b, x - 0.18, y0 + 0.5, x + 0.18, y0 + 0.9, -0.5, ze - 0.7); } });
  for (const s of [-1, 1]) { slope(b, [[x0 - 0.6, s < 0 ? y0 : y1], [x1 + 0.6, s < 0 ? y0 : y1]], ze, [[x1 + 0.6, m], [x0 - 0.6, m]], zr, [98, 122, 110], [0, s], 0.5); brick(b, () => { const x = s < 0 ? x0 : x1; toward(b, [[x, y0, ze], [x, y1, ze], [x, m, zr]], [s, 0, 0]); }); }
  // white posts across the garden before the pool, where the City's 2025 aerial photograph shows them. # heuristic: their height
  paint(b, MARBLE, () => { for (const x of [-65.3, -58.5, -54.5, -32.5, -23.8]) b.lathe(x, 36.7, [[0.32, -2], [0.32, 1], [0.42, 1.05], [0.42, 1.2], [0.02, 1.4]], 10); });
  // the pool in its marble rim
  paint(b, MARBLE, () => { for (const [a, c, e, g] of [[p0, q0, p1, q0 + 0.8], [p0, q1 - 0.8, p1, q1], [p0, q0 + 0.8, p0 + 0.8, q1 - 0.8], [p1 - 0.8, q0 + 0.8, p1, q1 - 0.8]]) mass(b, a, c, e, g, -2, 0.75); });
  paint(b, POOL, () => plate(b, p0 + 0.8, q0 + 0.8, p1 - 0.8, q1 - 0.8, 0.5), MAT.water); paint(b, [214, 226, 226], () => b.lathe((p0 + p1) / 2, (q0 + q1) / 2, [[0.12, 0.45], [0.06, 1.6], [0.01, 2.1]], 6));
}
function fountain(b: Builder): void {
  const [x, y, r, h] = spec.fountain;
  paint(b, MARBLE, () => { b.lathe(x, y, [[r, -2], [r, h], [r - 0.45, h], [r - 0.45, 0.2]], 28); b.lathe(x, y, [[1.5, 0.2], [1.5, 0.9], [0.4, 1], [0.35, 1.7], [1.25, 2.1], [1.3, 2.3], [0.2, 2.2], [0.05, 2.8]], 18); });
  paint(b, BASIN, () => b.poly(Array.from({ length: 28 }, (_, i): P3 => [x + (r - 0.4) * Math.cos(i * Math.PI / 14), y + (r - 0.4) * Math.sin(i * Math.PI / 14), h - 0.25])), MAT.water);
}

const box = (k: string, dz = 0.5): number[] => { const [x0, x1, y0, y1, , ze] = R[k]; return [x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, ze - dz]; };
const place = spec.place as NearModel['place'], AT = { near: 2600, make: 4200 };
export const PENN_MUSEUM_NEAR: NearModel[] = [
  {
    id: 'penn-museum-near', place, square: [-90, -50, 86, 60], reach: 105, height: 42, stands: spec.stands as [number, number], roofs: 'penn-museum', ...AT,
    steps: b => [wings, backRange, pavilion, rotunda, neck, coxe, sharpe, mainwaring, academic].map(f => () => f(b)),
    // the parts' boxes up to their eaves, and the rotunda's as a cross: as many as the shader holds
    boxes: () => [...Object.keys(R).filter(k => !['south_porch', 'sharpe_back'].includes(k)).map(k => box(k)), [CX - 10.2, CY - 10.2, CX + 10.2, CY + 10.2, 29], [CX - 13.6, CY - 5.5, CX + 13.6, CY + 5.5, 26.5], [CX - 5.5, CY - 13.6, CX + 5.5, CY + 13.6, 26.5], [CX - 6, CY - 6, CX + 6, CY + 6, 34],
      [-30, -38.5, 15, -33, 13.5], [-30, -19, 2.6, -13.5, 13.5], [16, -32, 42.6, -14.5, 17], [16, -38.5, 76.6, -33, 13.4], [43.4, -32.5, 62.4, -15, 18.4], [62.8, -32.5, 70.6, 12, 20.8], [60.6, 13, 75.6, 20, 19]],
  },
  { id: 'penn-museum-garden-near', place, square: [-48, 60.1, -35, 67], reach: 85, height: 8, stands: [-52.0, 46.0], ...AT, steps: b => [() => garden(b)], boxes: () => [[spec.gate[0], spec.gate[2] + 0.6, spec.gate[1], spec.gate[3] - 0.6, spec.gate[4], spec.gate[4] - 0.6]] },
  { id: 'penn-museum-fountain-near', place, square: [22, 60.1, 35, 60.2], reach: 62, height: 5, stands: [28.5, 42.0], within: (x, y, h) => [x, y, h], over: 1e9, ...AT, steps: b => [() => fountain(b)], boxes: () => [] },
];
