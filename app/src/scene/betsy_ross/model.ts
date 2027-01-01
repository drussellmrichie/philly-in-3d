/**
 * The Betsy Ross House in detail (detail/near.ts): a narrow brick house two and a half storeys high on Arch Street, with a
 * shingled roof steep to the street, a dormer, white shutters, a skirt of shingles over the ground floor, and a stuccoed
 * side to its garden, with a thirteen-star flag on the front. The roofs, the dormers, and the wings behind are the City's 2025 LiDAR (betsy_ross.json); the openings are read
 * from photographs scaled to them (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './betsy_ross.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P3, type RGB } from '../detail/build';
import { shutters, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { mass } from '../detail/order';

const { walls: [X, YF, YB], ridge: [RY, RZ], eaves: [EF, EB, KICK], dormers: [DX, DW, DF, DB, DZ], link: L, ell: W, stack: S } = spec;
const BRICK: RGB = [146, 86, 68], WHITE: RGB = [236, 234, 226], SHINGLE: RGB = [140, 127, 106], STUCCO: RGB = [222, 212, 188], DARK: RGB = [52, 54, 58], FOOT = -0.8;
const brick = (b: Builder, g: () => void) => b.with({ color: BRICK, mat: MAT.brick }, g), white = (b: Builder, g: () => void) => b.with({ color: WHITE, mat: MAT.plain }, g), wood = (b: Builder, g: () => void) => b.with({ color: SHINGLE, mat: MAT.slate }, g), stucco = (b: Builder, g: () => void) => b.with({ color: STUCCO, mat: MAT.plain }, g);

/** A sash window in a white frame, with its shutters folded back. */
function sash(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, shut = true, lights = 4, bars = 6): Opening {
  const o = window(b, f, d, c, w, z0, z1, { lights, bars, depth: 0.09, frame: WHITE, sill: WHITE }), t = 0.09;
  white(b, () => b.band(f, [[c - w / 2, z0], [c - w / 2, z1], [c + w / 2, z1], [c + w / 2, z0]], [[c - w / 2 - t, z0], [c - w / 2 - t, z1 + t], [c + w / 2 + t, z1 + t], [c + w / 2 + t, z0]], d, d + 0.05));
  if (shut) shutters(b, f, d + 0.02, c, w + 2 * t, z0, z1 + 0.05, WHITE);
  return o;
}
function front(b: Builder): void {
  const f = face(0), d = -YF, door: Opening = { c: 1.78, w: 0.95, z0: 0.2, z1: 2.72, depth: 0.12, fill: 'open' };
  brick(b, () => { b.rect(f, -X, X, d, FOOT, 0.2); b.wall(f, d, -X, X, 0.2, 3.3, [sash(b, f, d, -0.75, 1.0, 1.0, 2.65), door]); b.wall(f, d, -X, X, 3.3, EF - 0.1, [sash(b, f, d, -1.42, 0.95, 4.05, 5.6), sash(b, f, d, 0.6, 0.95, 4.05, 5.6)]); });
  white(b, () => {
    const e = d - 0.12; b.rect(f, 1.305, 2.255, e, 0.2, 2.28); b.box(f, 1.305, 2.255, e, e + 0.06, 2.28, 2.36, { bottom: true }); b.band(f, [[1.305, 0.2], [1.305, 2.72], [2.255, 2.72], [2.255, 0.2]], [[1.18, 0.2], [1.18, 2.86], [2.38, 2.86], [2.38, 0.2]], d, d + 0.06);
    b.with({ ao: 0.78 }, () => { for (const s of [-1, 1]) for (const [p, q] of [[0.35, 0.85], [0.97, 1.6], [1.72, 2.16]]) b.rect(f, 1.78 + s * 0.22 - 0.16, 1.78 + s * 0.22 + 0.16, e + 0.01, p, q); });
    // the box under the skirt of shingles, and the cornice under the roof
    b.box(f, -X - 0.05, X + 0.05, d, d + 0.34, 2.98, 3.26, { bottom: true }); b.box(f, -X - 0.05, X + 0.05, d, d + 0.5, 3.26, 3.36, { bottom: true });
    b.box(f, -X - 0.05, X + 0.05, d, d + 0.12, 5.68, 5.82, { bottom: true }); b.extrude(face(90), [[YF - KICK + 0.06, 5.84], [YF, 5.7], [YF, EF], [YF - KICK + 0.06, 5.92]], -X - 0.05, X + 0.05);
  });
  b.with({ color: [0, 0, 100], mat: MAT.pane }, () => b.poly([at(f, 1.36, d - 0.1, 2.38), at(f, 2.2, d - 0.1, 2.38), at(f, 2.2, d - 0.1, 2.68), at(f, 1.36, d - 0.1, 2.68)], [[0, 0], [4, 0], [4, 0.99], [0, 0.99]]));
  wood(b, () => { b.poly([at(f, -X - 0.05, d + 0.52, 3.36), at(f, X + 0.05, d + 0.52, 3.36), at(f, X + 0.05, d, 3.78), at(f, -X - 0.05, d, 3.78)]); for (const s of [-1, 1]) { const q = [at(f, s * (X + 0.05), d, 3.36), at(f, s * (X + 0.05), d + 0.52, 3.36), at(f, s * (X + 0.05), d, 3.78)]; b.poly(s < 0 ? q : q.reverse()); } });
  // the doorstep, and the sloping doors of the cellar
  b.with({ color: [168, 162, 150], mat: MAT.plain }, () => b.box(f, 1.15, 2.4, d, d + 0.45, FOOT, 0.17)); b.with({ color: [150, 158, 162], mat: MAT.plain }, () => { b.poly([at(f, -0.55, d + 0.75, 0.08), at(f, 0.75, d + 0.75, 0.08), at(f, 0.75, d, 0.55), at(f, -0.55, d, 0.55)]); b.poly([at(f, 0.75, d + 0.75, 0.08), at(f, 0.75, d, 0), at(f, 0.75, d, 0.55)]); b.poly([at(f, -0.55, d, 0), at(f, -0.55, d + 0.75, 0.08), at(f, -0.55, d, 0.55)]); });
}
/** The roof, its two dormers, the gable walls, and the chimney. */
function top(b: Builder): void {
  const o = X + 0.08, k = 0.13;
  wood(b, () => { b.poly([[-o, YF, EF], [o, YF, EF], [o, RY, RZ], [-o, RY, RZ]]); b.poly([[-o, YF - KICK, 5.94], [o, YF - KICK, 5.94], [o, YF, EF], [-o, YF, EF]]); b.poly([[o, YB + 0.25, EB], [-o, YB + 0.25, EB], [-o, RY, RZ], [o, RY, RZ]]); b.beam([-o, RY, RZ], [o, RY, RZ], 0.22, 0.1, [0, 0, 1]); });
  const side = (s: number): P3[] => { const x = s * X, q: P3[] = [[x, YF, 0], [x, YB, 0], [x, YB, EB + 0.1], [x, RY, RZ - 0.06], [x, YF, EF - 0.06]]; return s > 0 ? q : q.reverse(); };
  brick(b, () => { b.poly(side(1)); b.rect(face(90), YF, YB, X, FOOT, 0); }); stucco(b, () => { b.poly(side(-1)); b.rect(face(270), -YB, -YF, X, FOOT, 0); }); brick(b, () => b.rect(face(180), -X, X, YB, FOOT, EB));
  white(b, () => { for (const s of [-1, 1]) for (const [y0, z0] of [[YF, EF], [YB + 0.25, EB]]) b.beam([s * (X + 0.05), y0, z0 - 0.09], [s * (X + 0.05), RY, RZ - 0.09], 0.06, 0.2, [s, 0, 0]); b.box(face(180), -o, o, YB, YB + 0.2, EB - 0.12, EB + 0.02, { bottom: true }); });
  for (const [deg, y, zf] of [[0, DF, 7.0], [180, DB, 6.95]]) {
    const f = face(deg), c = deg ? -DX : DX, d = Math.abs(y), h = DW / 2, back = 0.6;
    white(b, () => { b.wall(f, d, c - h, c + h, zf, DZ - k, [window(b, f, d, c, 0.92, zf + 0.12, DZ - 0.32, { lights: 4, bars: 4, depth: 0.05, frame: WHITE, sill: WHITE })]); b.box(f, c - h - 0.12, c + h + 0.12, d - 0.1, d + 0.14, DZ - k, DZ, { bottom: true }); });
    white(b, () => { for (const s of [-1, 1]) { const q = [at(f, c + s * h, d, zf - 0.1), at(f, c + s * h, back, zf - 0.1), at(f, c + s * h, back, DZ + 0.4), at(f, c + s * h, d, DZ - 0.05)]; b.poly(s > 0 ? q : q.reverse()); } });
    wood(b, () => b.poly([at(f, c - h - 0.12, d + 0.14, DZ), at(f, c + h + 0.12, d + 0.14, DZ), at(f, c + h + 0.12, back, DZ + 0.55), at(f, c - h - 0.12, back, DZ + 0.55)]));
  }
  brick(b, () => { const [x, y, hx, hy, z] = S; mass(b, x - hx, y - hy, x + hx, y + hy, 7.5, z - 0.35); mass(b, x - hx - 0.06, y - hy - 0.06, x + hx + 0.06, y + hy + 0.06, z - 0.35, z - 0.12, { bottom: true }); mass(b, x - hx, y - hy, x + hx, y + hy, z - 0.12, z); });
}
/** The narrow link behind, and the wing with a single slope. */
function rear(b: Builder): void {
  const [lx, l1, l2, lz0, lz1] = L, [w0, w1, y0, y1, z0, z1] = W, g = face(90), h = face(270), n = face(180), s = face(0);
  brick(b, () => b.wall(g, lx, l1, l2, FOOT, lz1, [sash(b, g, lx, (l1 + l2) / 2, 0.8, 1.0, 2.5, false)]));
  stucco(b, () => { b.poly([[-X, l2, 0], [-X, l1, 0], [-X, l1, lz0], [-X, l2, lz0]]); b.rect(h, -l2, -l1, X, FOOT, 0); b.poly([[w0, y1, FOOT], [w0, y0, FOOT], [w0, y0, z0], [w0, y1, z0]]); });
  brick(b, () => { const os = (a: number, c: number) => [0.28, 0.72].map(t => sash(b, g, w1, y0 + (y1 - y0) * t, 0.85, a, c, false)); b.wall(g, w1, y0, y1, FOOT, 3, os(1.0, 2.5)); b.wall(g, w1, y0, y1, 3, z1, os(3.9, 5.3)); b.poly([at(s, w0, -y0, FOOT), at(s, w1, -y0, FOOT), at(s, w1, -y0, z1), at(s, w0, -y0, z0)]); b.poly([at(n, -w1, y1, FOOT), at(n, -w0, y1, FOOT), at(n, -w0, y1, z0), at(n, -w1, y1, z1)]); });
  b.with({ color: DARK, mat: MAT.roof }, () => { b.poly([[-X - 0.05, l1, lz0], [lx + 0.15, l1, lz1], [lx + 0.15, l2, lz1], [-X - 0.05, l2, lz0]]); });
  wood(b, () => { b.poly([[w0 - 0.05, y0 - 0.1, z0 + 0.02], [w1 + 0.2, y0 - 0.1, z1 - 0.02], [w1 + 0.2, y1 + 0.1, z1 - 0.02], [w0 - 0.05, y1 + 0.1, z0 + 0.02]]); });
  white(b, () => { b.box(g, y0 - 0.1, y1 + 0.1, w1, w1 + 0.22, z1 - 0.2, z1 - 0.03, { bottom: true }); });
  brick(b, () => mass(b, w0 + 0.02, 7.2, w0 + 0.65, 8.0, 6, z0 + 1.1));
}
/** The thirteen-star flag on its staff over the skirt, and the garden's brick piers and iron fence along the pavement. */
function flag(b: Builder): void {
  const p: P3 = [-0.42, YF, 5.0], q: P3 = [0.12, YF - 1.75, 6.9]; b.with({ color: WHITE, mat: MAT.plain }, () => b.beam(p, q, 0.05, 0.05, [1, 0, 0]));
  // it hangs from the staff: its hoist along the staff's upper part, its stripes falling
  const u = (t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t], drop = 1.9, a = 0.42, e = 0.98;
  const cloth = (s0: number, s1: number, d0: number, d1: number, color: RGB, off = 0) => b.with({ color, mat: MAT.plain }, () => { for (const s of [1, -1]) { const at2 = (t: number, d: number): P3 => { const w = u(a + (e - a) * t); return [w[0] + 0.05 * Math.sin(d * 4 + t * 5) + s * (0.004 + off), w[1], w[2] - 0.03 - d]; }; const n = 4; for (let i = 0; i < n; i++) { const y0 = d0 + (d1 - d0) * i / n, y1 = d0 + (d1 - d0) * (i + 1) / n, r = [at2(s0, y1), at2(s1, y1), at2(s1, y0), at2(s0, y0)]; b.poly(s > 0 ? r.reverse() : r); } } });
  for (let i = 0; i < 13; i++) cloth(i / 13, (i + 1) / 13, 0, drop, i % 2 ? [236, 234, 228] : [172, 38, 48]);
  cloth(6 / 13, 1, 0, drop * 0.4, [38, 48, 92], 0.03);
  const f = face(0), d = -YF - 0.1;
  brick(b, () => { for (const s of [-3.1, -7.2, -11.3, -13.0, -17.0]) { b.box(f, s - 0.27, s + 0.27, d - 0.54, d, FOOT, 1.65, { back: true }); b.box(f, s - 0.33, s + 0.33, d - 0.6, d + 0.06, 1.65, 1.78, { back: true, bottom: true }); } for (const [x0, x1] of [[-7.2, -3.1], [-11.3, -7.2], [-17, -13]]) b.box(f, x0 + 0.27, x1 - 0.27, d - 0.42, d - 0.12, FOOT, 0.42, { back: true }); });
  b.with({ color: [40, 40, 42], mat: MAT.iron }, () => { for (const [x0, x1] of [[-7.2, -3.1], [-11.3, -7.2], [-17, -13]]) { for (const z of [0.55, 1.35]) b.box(f, x0 + 0.27, x1 - 0.27, d - 0.29, d - 0.25, z, z + 0.05, { back: true, bottom: true }); for (let x = x0 + 0.4; x < x1 - 0.3; x += 0.15) b.box(f, x - 0.012, x + 0.012, d - 0.282, d - 0.258, 0.42, 1.5, { back: true }); } });
}

export const BETSY_ROSS_NEAR: NearModel = {
  id: 'betsy-ross-near', place: spec.place as NearModel['place'], square: [-3.6, -6, 3.6, 11.5], over: 5, reach: 18, height: 12, stands: spec.stands as [number, number], near: 900, make: 1700,
  within: (x, y, h) => [Math.max(-2.2, Math.min(1.2, x)), Math.max(-3.4, Math.min(10.4, y)), Math.min(h, 5)],
  steps: b => [() => front(b), () => top(b), () => rear(b), () => flag(b)],
  boxes: () => [[-X + 0.3, YF + 0.3, X - 0.3, YB - 0.3, 5.7], [-X + 0.3, RY - 1.7, X - 0.3, RY + 1.7, 7.7], [W[0] + 0.3, W[2] + 0.3, W[1] - 0.3, W[3] - 0.3, 5.7], [-X + 0.3, L[1], L[0] - 0.3, L[2], 4.9]],
};
