/**
 * Christ Church in detail (detail/near.ts): the brick church with its two tiers of arched windows, the balustrade and its
 * urns, the chancel's great three-part window under its pediment, and the brick tower with the white steeple in stages. The plan stands where
 * the City's footprint and 2025 LiDAR put it (christ_church.json); the storeys, openings, and the steeple's stages are read
 * from the measured drawings of 1933 (HABS PA-1071, sheets 3 to 8), whose heights the LiDAR agrees with; colours are from
 * photographs (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './christ_church.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { CREAM, seamed, surround, TRIM, urn, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate } from '../detail/order';

const { walls: [X0, X1, H], chancel: [XC, HC], nave: N, tower: T, steeple: Z } = spec;
const BRICK: RGB = [148, 98, 84], RUBBED: RGB = [156, 97, 80], STONE: RGB = TRIM, WHITE: RGB = CREAM, COPPER: RGB = [156, 172, 162], GOLD: RGB = [222, 180, 84], FIELD: RGB = [176, 168, 152], RUBBLE: RGB = [176, 166, 148];
const rub = { mat: MAT.brick, color: RUBBED };
const white = (b: Builder, g: () => void) => b.with({ color: WHITE, mat: MAT.plain }, g), stone = (b: Builder, g: () => void) => b.with({ color: STONE, mat: MAT.plain }, g), brick = (b: Builder, g: () => void) => b.with({ color: BRICK, mat: MAT.brick }, g), rubbed = (b: Builder, g: () => void) => b.with({ color: RUBBED, mat: MAT.brick }, g);

// heights in metres over the floor line (sheets 6 and 7)
const BELT = [4.82, 5.2], ENT = [8.75, 9.2, 9.55], RAIL = [10.45, 11.35], FOOT = -2.5;
const PIERS = [0.28, 3.49, 6.96, 10.17, 13.39, 16.57, 19.9, 23.0, 26.12], BAYS = PIERS.slice(1).map((p, i) => (p + PIERS[i]) / 2);

/** A flat brick pier through both storeys, with its pedestals and stone caps. */
function pier(b: Builder, f: Face, d: number, s: number, w = 0.53): void {
  const h = w / 2;
  rubbed(b, () => {
    b.box(f, s - h - 0.08, s + h + 0.08, d, d + 0.22, FOOT, 0.42); b.box(f, s - h, s + h, d, d + 0.13, 0.42, BELT[0], { top: false });
    b.box(f, s - h - 0.03, s + h + 0.03, d, d + 0.17, BELT[1], 5.5); b.box(f, s - h, s + h, d, d + 0.13, 5.5, ENT[0], { top: false });
    b.box(f, s - h - 0.06, s + h + 0.06, d + 0.05, d + 0.36, BELT[0] + 0.12, BELT[1] + 0.02, { bottom: true });
  });
  stone(b, () => { for (const [a, c] of [[4.36, 4.55], [8.42, 8.63], [5.5, 5.62]]) b.box(f, s - h - 0.06, s + h + 0.06, d, d + 0.2, a, c, { bottom: true }); });
}
/** A blind arch: the recess laid in brick. */
function blind(b: Builder, f: Face, d: number, o: Opening, fill: { mat: number; color: RGB } = { mat: MAT.brick, color: BRICK }): void {
  const top = arcPoints(o), e = d - (o.depth ?? 0.12);
  b.with({ mat: fill.mat as never, color: fill.color, ao: b.ao * 0.92 }, () => { for (let i = 0; i + 1 < top.length; i++) b.poly([at(f, top[i][0], e, o.z0), at(f, top[i + 1][0], e, o.z0), at(f, top[i + 1][0], e, top[i + 1][1]), at(f, top[i][0], e, top[i][1])]); });
}
/** White double doors under a fanlight. */
function doors(b: Builder, f: Face, d: number, c: number, w: number, z1: number): Opening {
  const o: Opening = { c, w, z0: 0, z1, rise: w / 2, depth: 0.25, fill: 'open' }, e = d - 0.25;
  white(b, () => {
    b.rect(f, c - w / 2, c + w / 2, e, 0, z1 - 0.25); b.box(f, c - w / 2, c + w / 2, e, e + 0.14, z1 - 0.28, z1, { bottom: true });
    for (const k of [-1, 1]) for (const [a, g] of [[0.25, 1.0], [1.15, 1.95], [2.08, z1 - 0.42]]) b.with({ ao: 0.72 }, () => b.box(f, c + k * w / 4 - w * 0.17, c + k * w / 4 + w * 0.17, e, e + 0.04, a, g));
    b.box(f, c - 0.02, c + 0.02, e, e + 0.05, 0, z1 - 0.28);
  });
  window(b, f, d, c, w, z1, z1 + 0.001, { rise: w / 2, lights: 6, bars: 2, depth: 0.25, sill: null });
  stone(b, () => b.box(f, c - w / 2 - 0.3, c + w / 2 + 0.3, d - 0.2, d + 0.5, FOOT, 0));
  return o;
}
const W = 1.92, LOW = { z0: 1.06, z1: 3.35 }, UP = { z0: 5.65, z1: 7.18 };

/** One of the church's two long sides: eight bays, doors in the second and seventh (sheet 7; the north side is taken as the south's twin). */
function side(b: Builder, f: Face, k: number): void {
  const x = (s: number) => k * (X0 + s), lo: Opening[] = [], up: Opening[] = [], a = Math.min(k * X0, k * X1), c = Math.max(k * X0, k * X1);
  BAYS.forEach((m, i) => {
    const s = x(m), u: Opening = { c: s, w: W, ...UP, rise: W / 2, depth: 0.12, fill: 'open' }, l: Opening = { c: s, w: W, ...LOW, rise: W / 2, depth: 0.12, fill: 'open' };
    if (i === 0 || i === 7) { up.push(u); blind(b, f, H, u); stone(b, () => b.box(f, s - W / 2 - 0.12, s + W / 2 + 0.12, H - 0.1, H + 0.12, UP.z0 - 0.14, UP.z0, { bottom: true })); } else up.push(window(b, f, H, s, W, UP.z0, UP.z1, { rise: W / 2, lights: 6, bars: 6 }));
    surround(b, f, H, u, 0.42, rub, STONE);
    if (i === 0) { lo.push(l); blind(b, f, H, l); surround(b, f, H, l, 0.42, rub, STONE); stone(b, () => b.box(f, s - W / 2 - 0.12, s + W / 2 + 0.12, H - 0.1, H + 0.12, LOW.z0 - 0.14, LOW.z0, { bottom: true })); }
    else if (i === 1 || i === 6) { const o = doors(b, f, H, s, W + 0.1, 3.3); lo.push(o); surround(b, f, H, o, 0.36, rub, STONE, 0); }
    else { lo.push(window(b, f, H, s, W, LOW.z0, LOW.z1, { rise: W / 2, lights: 6, bars: 7 })); surround(b, f, H, l, 0.42, rub, STONE); }
  });
  brick(b, () => { b.wall(f, H, a, c, 0, BELT[0], lo); b.with({ ledge: [ENT[0] + 0.3, 0.5] }, () => b.wall(f, H, a, c, BELT[0], ENT[0], up)); b.rect(f, a, c, H, FOOT, 0); });
  for (const p of PIERS) pier(b, f, H, x(p));
  // the balustrade: brick piers with urns, open balusters between them, a panel at either end
  const dr = H - 0.12, z = ENT[2];
  white(b, () => {
    b.box(f, a, c, dr - 0.32, dr, z, RAIL[0], { back: true });
    PIERS.slice(1).forEach((p, i) => {
      const q = PIERS[i], s0 = Math.min(x(p), x(q)) + 0.27, s1 = Math.max(x(p), x(q)) - 0.27;
      if (i === 0 || i === 7) { b.box(f, s0, s1, dr - 0.3, dr - 0.04, RAIL[0], RAIL[1], { back: true }); b.with({ ao: 0.8 }, () => b.box(f, s0 + 0.35, s1 - 0.35, dr - 0.04, dr, RAIL[0] + 0.2, RAIL[1] - 0.25, { bottom: true })); return; }
      const m = (s1 - s0 - 1.62) / 2;
      b.box(f, s0, s0 + m, dr - 0.28, dr - 0.04, RAIL[0], RAIL[1] - 0.12, { back: true }); b.box(f, s1 - m, s1, dr - 0.28, dr - 0.04, RAIL[0], RAIL[1] - 0.12, { back: true });
      for (let j = 0; j < 7; j++) { const v = s0 + m + (j + 0.5) * 1.62 / 7, [px, py] = at(f, v, dr - 0.16, 0); b.lathe(px, py, [[0.09, RAIL[0]], [0.06, RAIL[0] + 0.12], [0.1, RAIL[0] + 0.3], [0.05, RAIL[0] + 0.55], [0.09, RAIL[1] - 0.12]], 6); }
      b.box(f, s0, s1, dr - 0.34, dr + 0.04, RAIL[1] - 0.12, RAIL[1], { back: true, bottom: true });
    });
  });
  for (const p of PIERS) {
    const s = x(p), [px, py] = at(f, s, dr - 0.16, 0);
    rubbed(b, () => b.box(f, s - 0.27, s + 0.27, dr - 0.42, dr + 0.08, z, RAIL[1] - 0.05, { back: true }));
    white(b, () => { b.box(f, s - 0.34, s + 0.34, dr - 0.48, dr + 0.14, RAIL[1] - 0.05, RAIL[1] + 0.1, { back: true, bottom: true }); urn(b, px, py, RAIL[1] + 0.1, 1.2); });
  }
}

/** An aisle's end wall, `e` -1 the south one. */
function aisleEnd(b: Builder, f: Face, d: number, e: number, west: boolean): void {
  const inner = west ? T.stages[0] - 0.2 : HC, s0 = e < 0 ? -H : inner, s1 = e < 0 ? -inner : H, m = west ? e * 6.8 : e * 6.88, lo: Opening[] = [], up: Opening[] = [];
  if (west) {
    lo.push(window(b, f, d, m, 2.1, 1.2, 3.3, { rise: 1.05, lights: 7, bars: 7 })); surround(b, f, d, lo[0], 0.38, rub, STONE);
    const u: Opening = { c: m, w: 1.9, z0: 5.5, z1: 7.75, rise: 0.95, depth: 0.1, fill: 'open' }; up.push(u); blind(b, f, d, u); surround(b, f, d, u, 0.36, rub, STONE);
    window(b, f, d, m, 1.35, 5.55, 7.25, { lights: 5, bars: 6, depth: 0.06 }); white(b, () => b.roundel(f, d - 0.1, m, 8.0, 0.36, 0.13));
  } else {
    const n: Opening = { c: m, w: 1.25, z0: 1.3, z1: 3.62, rise: 0.62, depth: 0.14, fill: 'open' }; lo.push(n); blind(b, f, d, n, { mat: MAT.plain, color: FIELD }); surround(b, f, d, n, 0.32, rub, STONE, 0.3);
    stone(b, () => { b.box(f, m - 1.0, m + 1.0, d, d + 0.14, 1.14, 1.3, { bottom: true }); b.with({ color: FIELD }, () => b.box(f, m - 0.55, m + 0.55, d, d + 0.03, 0.45, 0.9)); });
    up.push(window(b, f, d, m, 0.86, 5.72, 7.46, { rise: 0.43, lights: 4, bars: 6 })); surround(b, f, d, up[0], 0.22, rub, STONE);
    rubbed(b, () => { for (const k of [-1, 1]) b.box(f, m + k * 0.82 - 0.13, m + k * 0.82 + 0.13, d, d + 0.14, 5.6, 8.0); b.gable(f, d, m, 8.0, 2.25, 0.66, 0.3); });
    stone(b, () => b.box(f, m - 1.0, m + 1.0, d, d + 0.2, 5.45, 5.6, { bottom: true }));
  }
  brick(b, () => {
    b.wall(f, d, s0, s1, 0, BELT[0], lo); b.with({ ledge: west ? [0, 0] : [ENT[0] + 0.3, 0.5] }, () => b.wall(f, d, s0, s1, BELT[0], west ? ENT[2] : ENT[0], up)); b.rect(f, s0, s1, d, FOOT, 0);
    // the parapet, swept up to the tower on the west
    const z = RAIL[1] - 0.05, line: P2[] = west ? [[H, ENT[2]], [H, z], [6.1, z], [5.7, z + 0.25], [5.35, z + 0.95], [4.85, z + 1.5], [inner, z + 1.6], [inner, ENT[2]]] : [[H, ENT[2]], [H, z], [inner, z], [inner, ENT[2]]];
    const parts: P2[][] = west ? [[line[0], line[1], line[2], [6.1, ENT[2]]], [[6.1, ENT[2]], line[2], line[3], line[4], line[5], line[6], line[7]]] : [line];
    for (const p of parts) { const q = p.map(([s, h]): P2 => [e * s, h]); if (e < 0) q.reverse(); b.extrude(f, q, d - 0.4, d - 0.08); b.extrude(face(f.dx > 0 ? 270 : 90), q.map(([s, h]): P2 => [-s, h]).reverse(), -(d - 0.08), -(d - 0.4)); }
    white(b, () => { for (let i = 1; i + 2 < line.length; i++) { const [p, q] = [line[i], line[i + 1]], a = at(f, e * p[0], d - 0.24, p[1]), c = at(f, e * q[0], d - 0.24, q[1]); b.beam(a, c, 0.5, 0.12, [0, 0, 1]); } });
    if (!west) white(b, () => b.box(f, e * 7.0 - 1.45, e * 7.0 + 1.45, d - 0.1, d - 0.03, 10.4, 10.95));
  });
  pier(b, f, d, e * (H - 0.27)); if (!west) pier(b, f, d, e * (HC + 0.2), 0.36);
}

/** The chancel on Second Street: a stone foot, the three-part window between two great piers, the cornice, attic, and pediment. */
function chancel(b: Builder): void {
  const f = face(90), d = XC, zs = 1.98, zi = 7.07, cap = 10.3, zc = 11.9, za = 14.65, top = 16.95, back = X1 - 1.8, wide = 2.2;
  b.with({ color: RUBBLE, mat: MAT.ashlar }, () => { mass(b, back, -HC - 0.08, d + 0.12, HC + 0.08, FOOT, zs); b.with({ color: FIELD, mat: MAT.plain }, () => b.box(f, -1.35, 1.35, d + 0.12, d + 0.15, 0, 1.45)); });
  stone(b, () => { b.extrude(f, [[-1.2, 1.45], [1.2, 1.45], [1.55, 1.95], [-1.55, 1.95]], d + 0.12, d + 0.2); b.box(f, -HC - 0.12, HC + 0.12, d - 0.2, d + 0.2, zs - 0.12, zs + 0.04, { bottom: true }); });
  const mid = window(b, f, d, 0, wide, 2.3, zi, { rise: wide / 2, lights: 8, bars: 7, depth: 0.3 }), lows = [-1, 1].map(e => window(b, f, d, e * 2.13, 0.82, 2.3, 6.0, { lights: 3, bars: 7, depth: 0.3 }));
  brick(b, () => { b.wall(f, d, -HC, HC, zs, 6.4, [{ ...mid, z1: 6.4, rise: undefined }, ...lows].map(o => ({ ...o, fill: 'open' as const }))); b.wall(f, d, -HC, HC, 6.4, cap + 0.3, [{ ...mid, z0: 6.4 }]);
    for (const [g, q, s] of [[face(0), HC, [back, d]], [face(180), HC, [-d, -back]]] as [Face, number, number[]][]) b.rect(g, s[0], s[1], q, zs, za); b.rect(face(270), -HC, HC, -back, ENT[2], za); });
  rubbed(b, () => { for (const e of [-1, 1]) { b.box(f, e * 3.98 - 0.66, e * 3.98 + 0.66, d, d + 0.3, zs, zs + 0.5); b.box(f, e * 3.98 - 0.52, e * 3.98 + 0.52, d, d + 0.2, zs + 0.5, cap - 0.4); } });
  stone(b, () => {
    for (const e of [-1, 1]) {
      b.box(f, e * 3.98 - 0.66, e * 3.98 + 0.66, d, d + 0.34, cap - 0.45, cap, { bottom: true });
      for (const s of [1.42, 2.82]) { b.box(f, e * s - 0.24, e * s + 0.24, d, d + 0.16, 2.2, 5.85); b.box(f, e * s - 0.31, e * s + 0.31, d, d + 0.24, 2.05, 2.35); b.box(f, e * s - 0.31, e * s + 0.31, d, d + 0.24, 5.8, 6.05, { bottom: true }); }
      b.box(f, e * 2.12 - 0.98, e * 2.12 + 0.98, d - 0.3, d + 0.22, 6.02, 6.72, { bottom: true }); b.box(f, e * 2.12 - 1.2, e * 2.12 + 1.2, d - 0.3, d + 0.46, 6.72, zi, { bottom: true }); b.blocks(f, e * 2.12 - 1.05, e * 2.12 + 1.05, d + 0.2, 0.12, 6.58, 6.72, 0.16, 0.5);
    }
    const o: Opening = { c: 0, w: wide, z0: zi, z1: zi, rise: wide / 2 }; b.band(f, arcPoints(o), arcPoints(o, 10, 0.5), d, d + 0.16); b.band(f, arcPoints(o, 10, 0.3), arcPoints(o, 10, 0.5), d + 0.1, d + 0.24);
    b.extrude(f, [[-0.2, zi + 1.05], [0.2, zi + 1.05], [0.32, zi + 1.95], [-0.32, zi + 1.95]], d, d + 0.36);
    b.with({ mat: MAT.carved }, () => { b.lathe(d + 0.14, 0, [[0.05, 9.0], [0.3, 9.25], [0.4, 9.65], [0.32, 10.05], [0.12, 10.2]], 10, [0.45, 1], 0, true); });
  });
  // the panels sunk either side of the arch
  rubbed(b, () => { for (const e of [-1, 1]) { const q: P2[] = [[3.0, 7.72], [3.0, 9.9], [0.62, 9.9], [0.62, 9.3], [1.35, 8.9], [1.9, 8.3], [2.2, 7.72]], p = q.map(([s, z]): P2 => [e * s, z]); for (let i = 0; i < p.length; i++) { const u = p[i], v = p[(i + 1) % p.length]; b.beam(at(f, u[0], d, u[1]), at(f, v[0], d, v[1]), 0.09, 0.05, [f.dx, f.dy, 0]); } } });
  const ring = (y: number): P2[] => [[back, -y], [d + 0.1, -y], [d + 0.1, y], [back, y]];
  white(b, () => {
    b.sweep(ring(HC), false, [[0, cap], [0.14, cap + 0.03], [0.14, cap + 0.32], [0.06, cap + 0.34], [0.06, zc - 0.62], ...cornice(zc - 0.62, 0.62, 0.72).slice(1)]);
    b.blocks(f, -HC, HC, d + 0.2, 0.42, zc - 0.55, zc - 0.33, 0.36, 0.5); for (const g of [face(0), face(180)]) { const s = g.sx > 0 ? [back, d] : [-d, -back]; b.blocks(g, s[0], s[1], HC + 0.1, 0.42, zc - 0.55, zc - 0.33, 0.36, 0.5); }
  });
  // the attic: brick piers and panels, the carved tablet, scrolls against its sides
  brick(b, () => b.with({ ledge: [za - 0.3, 0.3] }, () => b.rect(f, -HC + 0.05, HC - 0.05, d - 0.02, zc, za)));
  rubbed(b, () => { for (const e of [-1, 1]) { b.box(f, e * 4.1 - 0.5, e * 4.1 + 0.5, d - 0.05, d + 0.12, zc, za - 0.3); b.box(f, e * 2.55 - 0.5, e * 2.55 + 0.5, d - 0.05, d + 0.04, zc + 0.7, za - 0.65, { bottom: true }); } });
  stone(b, () => { b.box(f, -1.05, 1.05, d, d + 0.14, 12.75, 13.75, { bottom: true }); b.with({ mat: MAT.carved }, () => { b.box(f, -0.9, 0.9, d + 0.14, d + 0.2, 12.95, 13.55, { bottom: true }); for (const z of [12.45, 13.75]) b.extrude(f, (z < 13 ? [[-0.8, z + 0.3], [-0.35, z], [0.35, z], [0.8, z + 0.3]] : [[-0.8, z], [0.8, z], [0.35, z + 0.32], [-0.35, z + 0.32]]) as P2[], d, d + 0.14); }); });
  white(b, () => {
    b.sweep(ring(HC), false, cornice(za - 0.35, 0.4, 0.38));
    b.gable(f, d + 0.1, 0, za + 0.02, 2 * HC + 0.76, top - za - 0.05, 0.4);
    b.roundel(f, d + 0.24, 0, 15.45, 0.42, 0.16);
  });
  brick(b, () => b.extrude(f, [[-3.6, za + 0.28], [3.6, za + 0.28], [0, top - 0.55]], d + 0.1, d + 0.28));
  for (const k of [-1, 1]) { const q: P3[] = [[back, k * (HC + 0.4), za], [d + 0.5, k * (HC + 0.4), za], [d + 0.5, 0, top + 0.02], [back, 0, top + 0.02]]; if (k < 0) seamed(b, q[0], q[1], q[2], q[3], COPPER, 0.8); else seamed(b, q[1], q[0], q[3], q[2], COPPER, 0.8); }
  brick(b, () => b.poly([[back, HC, za], [back, -HC, za], [back, 0, top]]));
  for (const x of [d - 0.15, d - 1.4]) for (const [y, z] of [[-4.17, 15.0], [4.17, 15.0], [0, 16.9]]) { rubbed(b, () => mass(b, x - 0.27, y - 0.27, x + 0.27, y + 0.27, z - 0.5, z + 0.62)); white(b, () => { mass(b, x - 0.33, y - 0.33, x + 0.33, y + 0.33, z + 0.62, z + 0.74, { bottom: true }); urn(b, x, y, z + 0.74, 1.3); }); }
  // the scrolls
  stone(b, () => { for (const e of [-1, 1]) { const u = (s: number, z: number, r: number) => b.extrude(f, Array.from({ length: 12 }, (_, i): P2 => [e * s + r * Math.cos(i * Math.PI / 6), z + r * Math.sin(i * Math.PI / 6)]), d - 0.75, d - 0.35); u(5.12, 12.6, 0.42); u(6.35, 11.65, 0.32); u(4.78, 13.95, 0.16);
    const q: P2[] = [[4.6, 11.4], [5.4, 11.4], [5.45, 12.4], [4.95, 13.1], [4.88, 14.0], [4.6, 14.0]], p = q.map(([s, z]): P2 => [e * s, z]); b.extrude(f, e > 0 ? p : p.reverse(), d - 0.72, d - 0.4); b.box(f, Math.min(e * 5.0, e * 6.4), Math.max(e * 5.0, e * 6.4), d - 0.72, d - 0.4, 11.3, 11.55, { back: true }); } });
}

/** The nave's roof and clerestory, and the aisles' lean-to roofs behind the balustrades. */
function roofs(b: Builder): void {
  const [hw, eave, ridge] = N, y = hw + 0.45, a = X0, c = X1 - 1.8;
  white(b, () => { for (const [f, s0, s1] of [[face(0), a, c], [face(180), -c, -a]] as [Face, number, number][]) { b.with({ ledge: [eave, 0.45] }, () => b.rect(f, s0, s1, hw, 10, eave)); b.box(f, s0, s1, hw, hw + 0.42, eave - 0.2, eave, { bottom: true }); } });
  seamed(b, [a, -y, eave], [c, -y, eave], [c, 0, ridge], [a, 0, ridge], COPPER); seamed(b, [c, y, eave], [a, y, eave], [a, 0, ridge], [c, 0, ridge], COPPER);
  b.with({ color: COPPER, mat: MAT.copper }, () => b.beam([a, 0, ridge - 0.02], [c, 0, ridge - 0.02], 0.3, 0.1, [0, 0, 1]));
  const o = H - 0.35, z0 = 10.55, z1 = 11.65; seamed(b, [a, -o, z0], [X1, -o, z0], [X1, -hw, z1], [a, -hw, z1], COPPER, 1.0); seamed(b, [X1, o, z0], [a, o, z0], [a, hw, z1], [X1, hw, z1], COPPER, 1.0);
  brick(b, () => { b.poly([[a, y - 0.3, 10], [a, -y + 0.3, 10], [a, -y + 0.3, eave], [a, 0, ridge], [a, y - 0.3, eave]]); });
}

const [TX, TY] = T.axis, square = (h: number): P2[] => [[TX - h, TY - h], [TX + h, TY - h], [TX + h, TY + h], [TX - h, TY + h]];
/** The brick tower: four stages with corner piers, a white band and belts between them, and its cornice. */
function tower(b: Builder): void {
  const [g0, g1, g2, g3] = T.stages, F = [0, 90, 180, 270].map(a => face(a, TX, TY)), inn = 3.13, zt = Z.floor;
  for (const f of F) {
    const east = f === F[1], south = f === F[0], ops: Opening[][] = [[], [], [], []];
    if (!east) {
      if (south) { const o = doors(b, f, g0 - 0.12, 0, 1.7, 2.9); ops[0].push(o); surround(b, f, g0 - 0.12, o, 0.36, rub, STONE, 0); }
      else { ops[0].push(window(b, f, g0 - 0.12, 0, 1.25, 1.5, 3.64, { rise: 0.62, lights: 4, bars: 7 })); surround(b, f, g0 - 0.12, ops[0][0], 0.36, rub, STONE); }
      ops[1].push(window(b, f, g1 - 0.12, 0, 1.35, 6.8, 9.16, { rise: 0.67, lights: 4, bars: 7, sill: null })); surround(b, f, g1 - 0.12, ops[1][0], 0.36, rub, STONE);
    }
    const o: Opening = { c: 0, w: 1.55, z0: 18.8, z1: 21.7, rise: 0.77, depth: 0.2, fill: 'open' }; ops[3].push(o); surround(b, f, g3 - 0.12, o, 0.34, rub, STONE);
    b.with({ mat: MAT.louver, color: [206, 202, 190], ledge: [0, 0], ao: 0.85 }, () => b.rect(f, -0.78, 0.78, g3 - 0.31, 18.8, 21.7)); window(b, f, g3 - 0.12, 0, 1.55, 21.7, 21.701, { rise: 0.77, lights: 6, bars: 1, depth: 0.19, sill: null });
    stone(b, () => { for (const [z, h] of [[18.8, g3], [6.8, g1]]) { if (east && z < 10) continue; b.box(f, -1.08, 1.08, h - 0.12, h + 0.1, z - 0.18, z, { bottom: true }); for (const k of [-1, 1]) b.box(f, k * 0.86 - 0.16, k * 0.86 + 0.16, h - 0.12, h + 0.03, z - 0.62, z - 0.18, { bottom: true }); } });
    // the round window with its four stones
    rubbed(b, () => { const p = (r: number): P2[] => Array.from({ length: 21 }, (_, i): P2 => [-r * Math.cos(i * Math.PI / 10), 13.7 + r * Math.sin(i * Math.PI / 10)]); b.band(f, p(0.7), p(1.02), g2 - 0.12, g2 - 0.05); });
    white(b, () => b.roundel(f, g2 - 0.14, 0, 13.7, 0.58, 0.12)); stone(b, () => { for (const [s, z] of [[0, 0.88], [0, -0.88], [0.88, 0], [-0.88, 0]]) b.box(f, s - 0.15, s + 0.15, g2 - 0.12, g2 + 0.05, 13.7 + z - 0.2, 13.7 + z + 0.2, { bottom: true }); });
    brick(b, () => {
      ([[g0, 0, 4.85], [g1, 5.07, 11.35], [g2, 11.65, 15.9], [g3, 16.2, zt - 0.8]] as number[][]).forEach(([h, z0, z1], i) => b.with({ ledge: i === 3 ? [zt - 0.75, 0.7] : [0, 0] }, () => b.wall(f, h - 0.12, -h, h, z0, z1, ops[i])));
      b.rect(f, -g0, g0, g0 - 0.12, FOOT, 0);
    });
    rubbed(b, () => {   // the corner piers, and the frame they make round the top stage
      for (const e of [-1, 1]) for (const [h, z0, z1] of [[g0 + 0.09, FOOT, 1.55], [g0, 1.55, 4.85], [g1, 5.07, 11.35], [g2, 11.65, 17.6], [g3, 17.6, zt - 0.8]]) b.box(f, Math.min(e * inn, e * h), Math.max(e * inn, e * h), h - 0.13, h, z0, z1);
      b.box(f, -inn, inn, g3 - 0.12, g3, 23.2, zt - 0.8, { bottom: true });
    });
  }
  rubbed(b, () => { for (const [z, h] of [[11.35, g1], [15.9, g2]]) b.sweep(square(h), true, [[-0.2, z], [0.03, z], [0.09, z + 0.12], [0.09, z + 0.22], [-0.25, z + 0.32]]); });
  stone(b, () => b.sweep(square(g0), true, [[-0.15, 4.8], [0.03, 4.8], [0.12, 4.92], [0.12, 5.08], [-0.25, 5.16]]));
  white(b, () => { b.sweep(square(g3), true, [[0, zt - 0.95], [0.1, zt - 0.93], ...cornice(zt - 0.82, 0.8, 0.86).slice(1, -1), [0.84, zt]]); for (const f of F) b.blocks(f, -g3 - 0.3, g3 + 0.3, g3 + 0.12, 0.5, zt - 0.62, zt - 0.4, 0.55, 0.5); });
  b.with({ color: [196, 200, 190], mat: MAT.copper }, () => { const o = g3 + 0.84, i = 3.6; F.forEach(f => b.poly([at(f, -o, o, zt), at(f, o, o, zt), at(f, i, i, zt + 0.65), at(f, -i, i, zt + 0.65)])); });
}

/** Eight arches round an axis, each face seen from outside and from inside. */
function arcade8(b: Builder, x: number, y: number, r: number, z0: number, z1: number, w: number, spring: number): void {
  const half = r * Math.tan(Math.PI / 8), th = 0.45;
  for (let i = 0; i < 8; i++) {
    const f = face(i * 45, x, y), g = face(i * 45 + 180, x, y), o: Opening = { c: 0, w, z0, z1: spring, rise: w / 2, depth: th, fill: 'open' };
    b.wall(f, r, -half, half, z0, z1, [o]);
    b.with({ ao: 0.55 }, () => b.wall(g, -(r - th), -half * 0.85, half * 0.85, z0, z1, [{ ...o, depth: 0.001 }]));
    b.band(f, arcPoints(o), arcPoints(o, 10, 0.2), r, r + 0.07); b.box(f, -0.1, 0.1, r, r + 0.12, spring + w / 2 - 0.03, spring + w / 2 + 0.3, { bottom: true });
    for (const e of [-1, 1]) b.box(f, Math.min(e * w / 2, e * half), Math.max(e * w / 2, e * half), r - 0.3, r + 0.1, spring - 0.28, spring, { bottom: true });
  }
}
/** The white steeple: the clock stage with its four pediments, a drum, the open belfry, a bell-shaped roof, the spire, and the vane. */
function steeple(b: Builder): (() => void)[] {
  const F = [0, 90, 180, 270].map(a => face(a, TX, TY)), h = Z.clock[0], g = h * 0.585, m = h * 0.88, [z0, z1] = [Z.floor, Z.drum[1]];
  // the clock stage's plan: a square with its corners cut back in a step
  const ring: P2[] = ([[g, -h], [g, -m], [m, -g], [h, -g], [h, g], [m, g], [g, m], [g, h], [-g, h], [-g, m], [-m, g], [-h, g], [-h, -g], [-m, -g], [-g, -m], [-g, -h]] as P2[]).map(([x, y]) => [TX + x, TY + y]);
  return [
    () => white(b, () => {
      b.sweep(ring, true, [[0.12, z0 + 0.2], [0.12, z0 + 0.95], [0, z0 + 1.0], [0, z0 + 2.5], [0.2, z0 + 2.66], [0.24, z0 + 2.8], [0.08, z0 + 2.86], [0.08, z0 + 3.2], [0, z0 + 3.28], [0, z0 + 4.95], [0.08, z0 + 4.98], [0.1, z0 + 5.2], [0.36, z0 + 5.32], [0.46, z0 + 5.5], [0.46, z0 + 5.58], [-0.1, z0 + 5.68], [-0.12, z0 + 6.45], [0.06, z0 + 6.58], [0.08, z0 + 6.7], [-0.9, z0 + 6.85]]);
      for (const f of F) {
        b.gable(f, h, 0, z0 + 5.58, 2 * g + 0.9, 1.0, 0.5);
        const p = (r: number): P2[] => Array.from({ length: 25 }, (_, i): P2 => [-r * Math.cos(i * Math.PI / 12), z0 + 4.55 + r * Math.sin(i * Math.PI / 12)]);
        b.with({ color: [214, 210, 196] }, () => b.extrude(f, p(0.56).slice(0, 24).reverse(), h, h + 0.05)); b.band(f, p(0.56), p(0.74), h, h + 0.16); b.with({ color: [70, 66, 60] }, () => b.box(f, -0.07, 0.07, h + 0.05, h + 0.12, z0 + 4.48, z0 + 4.62, { bottom: true }));
        for (const [s, z] of [[0, 0.68], [0, -0.68], [0.68, 0], [-0.68, 0]]) b.box(f, s - 0.12, s + 0.12, h, h + 0.22, z0 + 4.55 + z - 0.13, z0 + 4.55 + z + 0.13, { bottom: true });
        b.with({ mat: MAT.carved }, () => { for (const e of [-1, 1]) b.box(f, e * 1.5 - 0.18, e * 1.5 + 0.18, h, h + 0.3, z0 + 4.0, z0 + 5.0, { bottom: true, ti: 0.02 }); });
        for (const e of [-1, 1]) b.with({ ao: 0.85 }, () => b.box(f, e * 1.45 - 0.42, e * 1.45 + 0.42, h, h + 0.05, z0 + 1.15, z0 + 2.3, { bottom: true }));
        b.with({ mat: MAT.louver, color: [150, 146, 136] }, () => b.rect(f, -0.35, 0.35, h + 0.02, z0 + 0.95, z0 + 1.95));
        const c = at(f, 3.55, 3.55, 0); mass(b, c[0] - 0.42, c[1] - 0.42, c[0] + 0.42, c[1] + 0.42, z0 + 0.1, z0 + 0.78); urn(b, c[0], c[1], z0 + 0.78, 1.55);
      }
    }),
    () => white(b, () => {
      const [r, zd] = Z.belfry, q = Z.drum[0];
      b.stack(TX, TY, 8, [[q, z0 + 6.6], [q, z1 - 0.35], [q + 0.24, z1 - 0.12], [q + 0.3, z1], [r - 0.5, z1 + 0.05]]);
      arcade8(b, TX, TY, r, z1, zd - 1.0, 1.16, z1 + 2.93);
      b.with({ color: [120, 114, 104], ao: 0.5 }, () => plate(b, TX - 2.4, TY - 2.4, TX + 2.4, TY + 2.4, zd - 1.02, true)); b.with({ color: [150, 146, 136], ao: 0.6 }, () => plate(b, TX - 2.4, TY - 2.4, TX + 2.4, TY + 2.4, z1 + 0.06));
      const D: P2[] = [[3.49, 0], [3.07, 0.4], [2.74, 0.9], [2.54, 1.35], [2.27, 1.8], [1.86, 2.15], [1.55, 2.35]];
      b.stack(TX, TY, 8, [[r, zd - 1.0], [r + 0.1, zd - 0.96], [r + 0.1, zd - 0.76], [r + 0.02, zd - 0.74], [r + 0.02, zd - 0.4], [r + 0.2, zd - 0.34], [r + 0.42, zd - 0.14], [r + 0.48, zd]]);
      b.with({ color: [222, 222, 210] }, () => b.stack(TX, TY, 8, D.map(([a, k]): P2 => [a, zd + k])));
    }),
    () => {
      const s = Z.belfry[1] + 2.35, [r0, zs, r1, ze] = Z.spire;
      white(b, () => {
        b.stack(TX, TY, 8, [[1.55, s - 0.02], [1.55, s + 0.95], [1.7, s + 1.02], [1.84, s + 1.2], [1.84, s + 1.3], [1.62, s + 1.4], [1.66, s + 1.55], [r0, zs], [r1, ze], [0.74, ze + 0.12], [0.8, ze + 0.28], [0.56, ze + 0.5], [0.4, ze + 0.92], [0.42, ze + 1.05], [0.2, ze + 1.3], [0.06, Z.ball - 0.6]]);
        for (let i = 0; i < 8; i++) b.with({ ao: 0.8 }, () => b.box(face(i * 45, TX, TY), -0.42, 0.42, 1.55, 1.59, s + 0.25, s + 0.75, { bottom: true }));
        // the boards' shadow lines
        b.with({ ao: 0.6 }, () => { for (let z = zs + 0.6; z < ze - 0.3; z += 0.6) { const r = r0 + (r1 - r0) * (z - zs) / (ze - zs); b.stack(TX, TY, 8, [[r + 0.012, z], [r + 0.012, z + 0.05]]); } });
      });
      b.with({ color: GOLD, mat: MAT.metal }, () => {
        const y = Z.ball, k = 0.375, t = Z.top; b.lathe(TX, TY, [[0.001, y - k], [k * 0.7, y - k * 0.7], [k, y], [k * 0.7, y + k * 0.7], [0.001, y + k]], 14, [1, 1], 0, true); b.lathe(TX, TY, [[0.05, y], [0.05, t]], 6);
        for (const n of [1, -1]) { const q: P3[] = [[TX - 1.0, TY, y + 1.7], [TX - 0.35, TY, y + 1.4], [TX + 1.3, TY, y + 1.4], [TX + 1.0, TY, y + 1.7], [TX + 1.3, TY, y + 2.02], [TX - 0.35, TY, y + 2.02]]; b.poly(n > 0 ? q : q.reverse()); }
        for (const [u, v] of [[1, 0], [0, 1]]) { b.beam([TX - u * 0.73, TY - v * 0.73, y + 3.05], [TX + u * 0.73, TY + v * 0.73, y + 3.05], 0.05, 0.05, [0, 0, 1]); for (const e of [-1, 1]) b.lathe(TX + e * u * 0.73, TY + e * v * 0.73, [[0.001, y + 2.96], [0.1, y + 3.05], [0.001, y + 3.15]], 6, [1, 1], 0, true); }
        b.lathe(TX, TY, [[0.2, t - 1.15], [0.24, t - 0.8], [0.16, t - 0.45], [0.001, t - 0.3]], 8, [1, 0.5], 0, true);
      });
    },
  ];
}

export const CHRIST_CHURCH_NEAR: NearModel = {
  id: 'christ-church-near', place: spec.place as NearModel['place'], square: [-23, -12, 19, 12], roofs: 'christ-church', reach: 36, height: 62, stands: spec.stands as [number, number], near: 1600, make: 2600,
  steps: b => [
    () => side(b, face(0), 1), () => side(b, face(180), -1),
    () => { for (const e of [-1, 1]) { aisleEnd(b, face(90), X1, e, false); aisleEnd(b, face(270), -X0, e, true); } },
    () => {
      for (const p of [[[X0, -H + 0.5], [X0, -H], [X1, -H], [X1, -HC]], [[X1, HC], [X1, H], [X0, H], [X0, H - 0.5]]] as P2[][]) {
        rubbed(b, () => b.sweep(p, false, [[0, BELT[0]], [0.06, BELT[0] + 0.04], [0.06, BELT[0] + 0.14], [0.24, BELT[0] + 0.26], [0.26, BELT[1] - 0.06], [0, BELT[1]]]));
        white(b, () => b.sweep(p, false, [[0, ENT[0]], [0.08, ENT[0] + 0.02], [0.08, ENT[0] + 0.12], [0.04, ENT[0] + 0.14], [0.04, ENT[1]], ...cornice(ENT[1], 0.36, 0.5).slice(1)]));
      }
      white(b, () => { for (const [f, s0, s1] of [[face(0), X0, X1], [face(180), -X1, -X0]] as [Face, number, number][]) b.blocks(f, s0, s1, H + 0.03, 0.13, ENT[0] + 0.15, ENT[1] + 0.02, 0.5, 0.45); });
    },
    () => roofs(b), () => chancel(b), () => tower(b), ...steeple(b),
  ],
  boxes: () => [[X0 + 0.3, -H + 0.4, X1 - 0.3, H - 0.4, 10.3], [X0 + 0.3, -N[0] + 0.5, X1 - 1, N[0] - 0.5, 14.4], [X1 - 1.6, -HC + 0.4, XC - 0.4, HC - 0.4, 14.6], [TX - 3.9, TY - 3.9, TX + 3.9, TY + 3.9, Z.floor - 0.4], [TX - 3.3, TY - 3.3, TX + 3.3, TY + 3.3, Z.drum[1] - 0.6], [TX - 2.5, TY - 2.5, TX + 2.5, TY + 2.5, Z.belfry[1] + 0.6, Z.belfry[1] - 0.6], [TX - 0.9, TY - 0.9, TX + 0.9, TY + 0.9, 50, Z.belfry[1]]],
};
