/**
 * The Rodin Museum in detail (detail/near.ts), and before it the pool and the gateway on the Parkway with The Thinker. The
 * museum's walls and roofs are as the City's 2025 LiDAR measures them and the garden's plan as its aerial photograph shows it
 * (rodin.json); the order, the niches, and the gateway's heights are read from photographs. The dressing is illustrative
 * (docs/design/landmarks.md, "Landmarks in detail"). The gateway is a model of its own, since the ground falls toward the
 * Parkway and the page draws that fall doubled.
 */
import spec from './rodin.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { arc, arcWall, doric, slab, surround } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { entablature, mass, parapet, plate, sides, string } from '../detail/order';

const [CX0, CY0, CX1, CY1, ZC] = spec.cornice, ZP = spec.parapet, [AH, AZ] = spec.attic, [LX0, LY0, LX1, LY1, LZ, LT] = spec.light;
const STONE: RGB = [212, 204, 188], BRONZE: RGB = [52, 56, 52], DOORS: RGB = [58, 52, 44], ROOF: RGB = [160, 166, 172], GLASS: RGB = [178, 192, 188], BAR: RGB = [120, 132, 128], WATER: RGB = [84, 104, 108], HEDGE: RGB = [98, 124, 78], MARBLE: RGB = [208, 208, 202], IRON: RGB = [40, 42, 42];
// Rule, from the photographs scaled to the measured cornice (# heuristic): the floor, the columns' cap, how far the cornice
// stands out, the recess, and the places of the pilasters and niches along the front, from its middle
const FOOT = -8, FLOOR = 0.2, CAP = 6.75, OUT = 0.6, X0 = CX0 + OUT, X1 = CX1 - OUT, Y0 = CY0 + OUT, Y1 = CY1 - OUT, C = (CX0 + CX1) / 2, HALF = (X1 - X0) / 2, OPEN = 4.1, BACK = 3.6, COL = 1.5, R = 0.42, GROUND = -2.4;
const f0 = face(0), f90 = face(90), f180 = face(180), f270 = face(270);

/** A flat strip of wall with a slight cap. */
function strip(b: Builder, f: Face, s: number, d: number, w: number, z0 = FLOOR + 0.45, z1 = CAP): void {
  b.box(f, s - w / 2, s + w / 2, d, d + 0.14, z0, z1 - 0.3, { top: false }); b.box(f, s - w / 2 - 0.06, s + w / 2 + 0.06, d, d + 0.24, z1 - 0.3, z1, { bottom: true });
}
/** A sunk panel in a wall, `h` deep: its sides come from the wall's opening, and this is the wall at its back. */
const sunk = (b: Builder, f: Face, d: number, o: Opening): void => b.with({ ao: 0.82, mat: MAT.ashlar, ledge: [o.z1, 0.3] }, () => b.rect(f, o.c - o.w / 2, o.c + o.w / 2, d - 0.35, o.z0, o.z1));

/** The front: a panel with a bronze in its niche on each side, and two columns in a recess between. */
function front(b: Builder): void {
  const f = f0, d = -Y0, back = d - BACK, wall: [number, number][] = [[X0, C - OPEN], [C + OPEN, X1]];
  for (const [i, [a, e]] of wall.entries()) {
    const c = C + (i ? 1 : -1) * 8.65, o: Opening = { c, w: 2.7, z0: FLOOR + 0.45, z1: 5.75, depth: 0.35, fill: 'open' };
    b.with({ mat: MAT.ashlar, ledge: [CAP, 0.5] }, () => b.wall(f, d, a, e, FLOOR, CAP, [o])); sunk(b, f, d, o);
    const q = d - 0.35;
    b.with({ mat: MAT.plain, ao: 0.5, ledge: [0, 0] }, () => b.rect(f, c - 0.62, c + 0.62, q + 0.02, 1.75, 4.25)); surround(b, f, q, { c, w: 1.24, z0: 1.75, z1: 4.25 }, 0.16, 0.12);
    b.box(f, c - 0.95, c + 0.95, q, q + 0.3, 4.42, 4.56, { bottom: true }); b.gable(f, q, c, 4.56, 1.9, 0.44, 0.3, 0.12);
    b.box(f, c - 0.6, c + 0.6, q, q + 0.75, FLOOR + 0.45, 1.75);
    b.with({ color: BRONZE, mat: MAT.metal, ledge: [0, 0] }, () => { b.box(f, c - 0.4, c + 0.4, q + 0.02, q + 0.66, 1.75, 1.9); nude(b, f, c, q + 0.36, 1.9, 1.95); });
    for (const s of [4.75, 6.15, 11.15, 12.65]) strip(b, f, C + (i ? 1 : -1) * s, d, 0.85);
  }
  // the recess: its floor, sides, ceiling, back wall, and the Gates of Hell
  b.with({ mat: MAT.ashlar, ao: 0.66, ledge: [CAP, 2.5] }, () => {
    b.rect(f, C - OPEN, C + OPEN, back, FLOOR, CAP); b.rect(f90, -d, -back, C - OPEN, FLOOR, CAP); b.rect(f270, back, d, -C - OPEN, FLOOR, CAP);
  });
  b.with({ mat: MAT.plain, ao: 0.45 }, () => plate(b, C - OPEN, -d, C + OPEN, -back, CAP, true)); b.with({ mat: MAT.plain, ao: 0.85 }, () => plate(b, C - OPEN, -d - 0.3, C + OPEN, -back, FLOOR));
  b.with({ color: DOORS, mat: MAT.carved, ao: 0.8, ledge: [0, 0] }, () => { b.box(f, C - 1.95, C + 1.95, back, back + 0.35, FLOOR, FLOOR + 5.5); for (const s of [-1.75, 0, 1.75]) b.box(f, C + s - 0.2, C + s + 0.2, back, back + 0.6, FLOOR, FLOOR + 3.9); b.box(f, C - 2.1, C + 2.1, back, back + 0.7, FLOOR + 3.8, FLOOR + 4.15, { bottom: true }); b.box(f, C - 2.15, C + 2.15, back, back + 0.75, FLOOR + 5.2, FLOOR + 5.55, { bottom: true }); });
  for (const s of [-COL, COL]) doric(b, f, C + s, d - 0.45, FLOOR, CAP, R);
}
/** A standing bronze, one knee bent and an arm raised: a shape, and no likeness of the one there. */
function nude(b: Builder, f: Face, s: number, d: number, z: number, h: number): void {
  const p = (u: number, v: number, w: number, r: number): [number, number, number, number] => [...at(f, s + u * h, d + v * h, z + w * h), r * h];
  b.limb([p(0.05, 0, 0, 0.035), p(0.05, 0.01, 0.26, 0.045), p(0.03, 0, 0.5, 0.075), p(0, 0, 0.62, 0.075), p(-0.01, 0.01, 0.78, 0.1), p(0, 0.02, 0.85, 0.045)], 8);
  b.limb([p(-0.07, 0.04, 0, 0.033), p(-0.08, 0.1, 0.27, 0.045), p(-0.03, 0.01, 0.5, 0.065)], 8);
  b.limb([p(0.09, 0.01, 0.8, 0.04), p(0.17, 0.05, 0.68, 0.033), p(0.06, 0.12, 0.7, 0.025)], 7); b.limb([p(-0.1, 0.01, 0.8, 0.04), p(-0.16, 0.04, 0.92, 0.033), p(-0.03, 0.08, 0.95, 0.025)], 7);
  const [x, y] = at(f, s, d + 0.03 * h, 0); b.lathe(x, y, [[0.001, z + h * 0.84], [h * 0.055, z + h * 0.88], [h * 0.062, z + h * 0.93], [h * 0.04, z + h * 0.99], [0.001, z + h]], 9, [1, 1], 0, true);
}

/** The other walls, the entablature, the parapet with its balusters, and the inscribed block over the entrance. */
function walls(b: Builder): void {
  const win = (c: number, w: number, z0: number, z1: number): Opening => ({ c, w, z0, z1, depth: 0.4, fill: 'glass', trim: 'frame' });
  for (const [f, s0, s1, d] of [[f90, Y0, Y1, X1], [f270, -Y1, -Y0, -X0], [f180, -X1, -X0, Y1]] as [Face, number, number, number][]) {
    const m = (s0 + s1) / 2, h = (s1 - s0) / 2, side = f !== f180, ops = side ? [win(m - h + 3.4, 1.35, 2.0, 4.9), win(m + h - 3.4, 1.35, 2.0, 4.9), win(m - 2.6, 1.7, 1.2, 5.6), win(m, 1.7, 1.2, 5.6), win(m + 2.6, 1.7, 1.2, 5.6)] : [win(m - 7.6, 1.5, 2.6, 5.2), win(m, 1.5, 2.6, 5.2), win(m + 7.6, 1.5, 2.6, 5.2)];
    b.with({ mat: MAT.ashlar, ledge: [CAP, 0.5] }, () => b.wall(f, d, s0, s1, FLOOR, CAP, ops));
    for (const e of [-1, 1]) for (const s of side ? [0.55, h - 6.0 + 0.5, h - 4.8 + 0.5] : [0.55, 3.2]) strip(b, f, side && s > 1 ? m + e * s : m + e * (h - s), d, 0.8);
  }
  const ring: P2[] = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1]];
  // the high base with its moulding, cut for the steps
  for (const { f, s0, s1, d } of sides(X0 - 0.25, Y0 - 0.25, X1 + 0.25, Y1 + 0.25)) b.with({ mat: MAT.ashlar }, () => b.rect(f, s0, s1, d, FOOT, FLOOR - 0.1));
  b.sweep([[C + OPEN - 0.3, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [X0, Y0], [C - OPEN + 0.3, Y0]], false, [[0.25, FLOOR - 0.2], [0.4, FLOOR - 0.12], [0.4, FLOOR + 0.05], [0.2, FLOOR + 0.14], [0.2, FLOOR + 0.4], [0, FLOOR + 0.48]]);
  b.sweep(ring, true, entablature(CAP, ZC, OUT, 0.06));
  for (const { f, s0, s1, d } of sides(X0, Y0, X1, Y1)) b.blocks(f, s0, s1, d + 0.1, 0.4, ZC - 0.5, ZC - 0.32, 0.8, 0.5);
  b.with({ mat: MAT.plain }, () => parapet(b, X0 + 0.1, Y0 + 0.1, X1 - 0.1, Y1 - 0.1, ZC, ZP, 0.75, 0.1));
  for (const e of [-1, 1]) { const c = C + e * 10.2, d = -Y0 - 0.1; b.with({ ao: 0.42, mat: MAT.plain }, () => b.rect(f0, c - 1.4, c + 1.4, d + 0.02, ZC + 0.4, ZP - 0.4)); for (let i = 0; i < 7; i++) b.box(f0, c - 1.2 + i * 0.4 - 0.1, c - 1.2 + i * 0.4 + 0.1, d, d + 0.13, ZC + 0.4, ZP - 0.4, { top: false }); }
  b.box(f0, C - AH, C + AH, -Y0 - 1.0, -Y0 + 0.1, ZC, AZ - 0.25, { back: true }); b.box(f0, C - AH - 0.15, C + AH + 0.15, -Y0 - 1.15, -Y0 + 0.25, AZ - 0.25, AZ, { back: true, bottom: true });
  for (const e of [-1, 1]) b.box(f0, C + e * (AH - 0.45) - 0.45, C + e * (AH - 0.45) + 0.45, -Y0, -Y0 + 0.2, ZC, AZ - 0.25);
  // the inscription, as short cut strokes and no words
  b.with({ ao: 0.6, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < 11; i++) if (i !== 5) b.rect(f0, C - 2.3 + i * 0.42, C - 2.06 + i * 0.42, -Y0 + 0.11, 9.45, 9.95); });
}
/** The roof, and the hipped skylight over the main gallery. */
function roof(b: Builder): void {
  b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, X0 + 0.8, Y0 + 0.8, X1 - 0.8, Y1 - 0.8, spec.roof));
  b.with({ color: BAR, mat: MAT.plain }, () => mass(b, LX0, LY0, LX1, LY1, spec.roof, LZ, { top: false }));
  const m = (LY0 + LY1) / 2, k = (LY1 - LY0) / 2, r0: P3 = [LX0 + k, m, LT], r1: P3 = [LX1 - k, m, LT], a: P3[] = [[LX0, LY0, LZ], [LX1, LY0, LZ], [LX1, LY1, LZ], [LX0, LY1, LZ]];
  b.with({ color: GLASS, mat: MAT.plain }, () => { slab(b, [a[0], a[1], r1, r0]); slab(b, [a[2], a[3], r0, r1]); slab(b, [a[1], a[2], r1]); slab(b, [a[3], a[0], r0]); });
  b.with({ color: BAR, mat: MAT.plain }, () => {
    for (const [p, q] of [[r0, r1], [a[0], r0], [a[3], r0], [a[1], r1], [a[2], r1]]) b.beam(p, q, 0.24, 0.14, [0, 0, 1]);
    for (const e of [-1, 1]) for (let x = LX0 + 1.2; x < LX1 - 0.5; x += 1.2) { const t = Math.min(1, (x - LX0) / k, (LX1 - x) / k); b.beam([x, m + e * k, LZ], [x, m + e * k * (1 - t), LZ + (LT - LZ) * t], 0.07, 0.06, [0, e * 0.32, 0.95]); }
    for (const [x, s] of [[LX0, 1], [LX1, -1]]) for (let y = -k + 1.2; y < k - 0.5; y += 1.2) { const t = 1 - Math.abs(y) / k; b.beam([x, m + y, LZ], [x + s * k * t, m + y, LZ + (LT - LZ) * t], 0.07, 0.06, [-s * 0.32, 0, 0.95]); }
  });
}
/** The steps to the entrance, the paved walk before it, and the wall that holds the terrace over the pool. */
function terrace(b: Builder): void {
  const n = 12, h = (FLOOR - GROUND + 0.3) / n, d = -Y0 + 0.2, [x0, x1, y] = spec.terrace;
  b.with({ mat: MAT.plain }, () => { for (let i = 0; i < n; i++) b.box(f0, C - OPEN + 0.2 - i * 0.05, C + OPEN - 0.2 + i * 0.05, d - 1, d + i * 0.32, i > n - 4 ? FOOT : FLOOR - (i + 1) * h, FLOOR - i * h); });
  for (const e of [-1, 1]) { const s = C + e * (OPEN - 1.2), p: P3[] = [[s, -d - 0.1, FLOOR + 0.95], [s, -d - n * 0.32, GROUND + 0.95]]; b.with({ color: IRON, mat: MAT.plain }, () => { b.beam(p[0], p[1], 0.07, 0.07, [0, 0, 1]); for (const q of p) b.box(f0, q[0] - 0.035, q[0] + 0.035, -q[1] - 0.035, -q[1] + 0.035, q[2] - 1.1, q[2], { back: true }); }); }
  b.with({ mat: MAT.ashlar }, () => b.box(f0, x0, x1, -y - 0.5, -y, FOOT, GROUND + 0.45, { back: true, top: false })); b.box(f0, x0 - 0.08, x1 + 0.08, -y - 0.58, -y + 0.08, GROUND + 0.45, GROUND + 0.65, { back: true, bottom: true });
  // clipped hedges along the foot of the front
  b.with({ color: HEDGE, mat: MAT.carved }, () => { for (const e of [-1, 1]) { const a = C + e * (OPEN + 1.2), c = C + e * (HALF + 0.4); b.box(f0, Math.min(a, c), Math.max(a, c), -Y0 + 0.9, -Y0 + 2.0, FOOT, GROUND + 0.95, { back: true }); } });
}

const P = spec.pool, [BX, BY, BR] = spec.basin, [GX, GY, GH, GF, GP] = spec.gate, [TX, TY] = spec.thinker;
/** The long pool in its stone rim, the round basin at its head, and the hedges beside it. */
function pool(b: Builder): void {
  const [x0, y0, x1, y1] = P, z = 0.4, w = 0.55;
  b.with({ color: WATER, mat: MAT.plain }, () => plate(b, x0, y0, x1, y1, z - 0.18));
  for (const [a, c, p, q] of [[x0 - w, y0 - w, x1 + w, y0], [x0 - w, y1, x1 + w, y1 + w], [x0 - w, y0, x0, y1], [x1, y0, x1 + w, y1]]) mass(b, a, c, p, q, -4, z);
  arcWall(b, BX, BY, BR, -Math.PI, 0, 0, z + 0.35, 24); b.sweep(arc(BX, BY, BR, -Math.PI, 0, 24), false, [[0.08, z + 0.2], [0.08, z + 0.4], [-0.45, z + 0.4], [-0.45, z + 0.1]]);
  b.with({ color: WATER, mat: MAT.plain }, () => slab(b, arc(BX, BY, BR - 0.4, -Math.PI, 0, 24).map(([x, y]) => [x, y, z + 0.18] as P3)));
  b.with({ color: HEDGE, mat: MAT.carved }, () => { for (const [a, p] of [[x0 - w - 1.9, x0 - w - 0.7], [x1 + w + 0.7, x1 + w + 1.9]]) mass(b, a, y0 - 1.6, p, y1 + 0.5, -4, 0.95); for (const [a, p] of [[x0 - w - 1.9, GX - 0.9], [GX + 0.9, x1 + w + 1.9]]) mass(b, a, y0 - 2.6, p, y0 - 1.4, -4, 0.95); });
}
/** The gateway: a wall with an arched opening on each side, a porch of four columns with a carved gable, and balusters over. */
function gate(b: Builder): void {
  const f = f0, d = -GY + 0.45, th = 0.9, fl = 0.45, cap = fl + 5.5, zc = cap + 1.5, wz = 6.3, arch = (c: number): Opening => ({ c, w: 1.65, z0: fl + 0.95, z1: 4.2, rise: 0.82, depth: th, fill: 'open' }), wing = (e: number) => GX + e * 7.2;
  // a smooth base, the wall on both faces, its ends, and the doorway in the middle
  b.with({ mat: MAT.ashlar, ledge: [wz, 0.4] }, () => {
    for (const [g, s, dd] of [[f, 1, d], [f180, -1, GY + 0.45]] as [Face, number, number][]) {
      for (const e of [-1, 1]) { const a = GX + e * GP, c = GX + e * GH, o = { ...arch(wing(e)), depth: s > 0 ? th : 0.02 }; b.wall(g, dd, s > 0 ? Math.min(a, c) : -Math.max(a, c), s > 0 ? Math.max(a, c) : -Math.min(a, c), -4, wz, [{ ...o, c: s * o.c }]); }
      b.wall(g, dd, s * GX - GP, s * GX + GP, -4, cap, [{ c: s * GX, w: 2.2, z0: fl, z1: 5.2, depth: s > 0 ? th : 0.02, fill: 'open' }]);
    }
    b.rect(f90, GY - 0.45, GY + 0.45, GX + GH, -4, wz); b.rect(f270, -GY - 0.45, -GY + 0.45, -GX + GH, -4, wz);
  });
  for (const e of [-1, 1]) {
    const c = wing(e), o = arch(c); surround(b, f, d, { ...o, z0: 3.9 }, 0.32, 0.12); b.box(f, c - 0.2, c + 0.2, d, d + 0.3, 5.0, 5.65, { bottom: true });
    for (const s of [-1.25, 1.25]) b.box(f, c + s - 0.22, c + s + 0.22, d, d + 0.14, 3.65, 3.95, { bottom: true }); b.box(f, c - 1.5, c + 1.5, d, d + 0.16, o.z0 - 0.22, o.z0, { bottom: true });
    b.with({ color: BRONZE, mat: MAT.metal, ledge: [0, 0] }, () => { b.box(f, c - 0.4, c + 0.4, d - 0.8, d - 0.1, o.z0, o.z0 + 0.15, { back: true }); nude(b, f, c, d - 0.45, o.z0 + 0.15, 2.0); });
    // the wing's cornice and balustrade
    const a = GX + e * (GP - 0.2), q = GX + e * GH, s0 = Math.min(a, q), s1 = Math.max(a, q);
    b.box(f, s0 - 0.25, s1 + 0.25, d - th - 0.3, d + 0.3, wz, wz + 0.35, { back: true, bottom: true });
    b.balustrade(f, s0 + 0.8, s1 - 0.8, d - 0.45, wz + 0.35, 1.0, 0.34); for (const t of [s0 + 0.4, s1 - 0.4]) b.box(f, t - 0.45, t + 0.45, d - 0.75, d - 0.15, wz + 0.35, wz + 1.4, { back: true });
  }
  // the porch, its floor and steps toward the Parkway, and the iron gate
  const q = -GF, cols = q - 0.62;
  b.box(f, GX - GP, GX + GP, d - th - 1.4, q, -4, fl, { back: true });
  for (let i = 0; i < 9; i++) b.box(f, GX - GP - 0.7 - i * 0.34, GX + GP + 0.7 + i * 0.34, d, q + 0.15 + i * 0.36, -5, fl - i * 0.3);
  for (const s of [-3.35, -1.75, 1.75, 3.35]) { doric(b, f, GX + s, cols, fl, cap, 0.36, false); strip(b, f, GX + s, d, 0.6, fl, cap); }
  const w = GP - 0.05, path: P2[] = [[GX - w, GY], [GX - w, GF + 0.2], [GX + w, GF + 0.2], [GX + w, GY]];
  b.sweep(path, false, entablature(cap, zc, 0.45, 0.05)); b.with({ mat: MAT.plain, ao: 0.5 }, () => plate(b, GX - w, GF + 0.2, GX + w, GY, cap, true)); plate(b, GX - w - 0.3, GF - 0.1, GX + w + 0.3, GY + 0.5, zc); b.rect(f180, -GX - w, -GX + w, GY + 0.45, cap, zc);
  b.with({ mat: MAT.carved }, () => b.blocks(f, GX - w, GX + w, q - 0.2, 0.08, cap + 0.45, cap + 0.85, 0.95, 0.55));
  b.with({ mat: MAT.plain }, () => b.extrude(f, [[GX - 3.1, zc], [GX + 3.1, zc], [GX + 1.5, zc + 1.0], [GX + 0.45, zc + 1.6], [GX, zc + 1.8], [GX - 0.45, zc + 1.6], [GX - 1.5, zc + 1.0]], q - 1.0, q - 0.25));
  // two reclining figures and a shield between them, in shape only
  b.with({ mat: MAT.plain }, () => {
    b.box(f, GX - 0.42, GX + 0.42, q - 0.4, q, zc + 0.1, zc + 1.4, { ti: 0.1 });
    for (const e of [-1, 1]) { const p = (u: number, w: number, r: number): [number, number, number, number] => [...at(f, GX + e * u, q - 0.2, zc + w), r]; b.limb([p(2.7, 0.14, 0.08), p(2.0, 0.24, 0.15), p(1.4, 0.3, 0.22), p(1.0, 0.75, 0.24), p(0.86, 1.05, 0.12)], 9); b.limb([p(1.9, 0.2, 0.14), p(1.65, 0.62, 0.13), p(1.35, 0.3, 0.16)], 8); b.lathe(p(0.8, 0, 0)[0], p(0.8, 0, 0)[1], [[0.001, zc + 1.08], [0.13, zc + 1.2], [0.001, zc + 1.38]], 9, [1, 1], 0, true); }
  });
  b.with({ color: IRON, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i <= 10; i++) { const s = GX - 1.05 + i * 0.21; b.box(f, s - 0.025, s + 0.025, d - 0.6, d - 0.55, fl, 5.2, { back: true, top: false }); } for (const z of [fl + 0.3, 3.4, 4.0, 5.1]) b.box(f, GX - 1.08, GX + 1.08, d - 0.61, d - 0.53, z, z + 0.07, { back: true, bottom: true }); });
}
/** The Thinker on his block: a seated shape, bent over, chin on hand. */
function thinker(b: Builder): void {
  const f = f0, d = -TY, z = -0.4, p = (u: number, v: number, w: number, r: number): [number, number, number, number] => [...at(f, TX + u, d + v, z + w), r];
  b.with({ color: MARBLE, mat: MAT.plain }, () => { b.box(f, TX - 1.35, TX + 1.35, d - 1.35, d + 1.35, z - 5, z - 1.95, { back: true }); b.box(f, TX - 1.1, TX + 1.1, d - 1.1, d + 1.1, z - 1.95, z, { back: true, ti: 0.12 }); });
  b.with({ color: BRONZE, mat: MAT.metal }, () => {
    b.box(f, TX - 0.62, TX + 0.62, d - 0.75, d + 0.35, z, z + 0.72, { back: true, ti: 0.12 });
    b.limb([p(0, -0.3, 0.72, 0.32), p(0, -0.34, 1.0, 0.3), p(0, -0.18, 1.35, 0.36), p(0, 0.05, 1.6, 0.3), p(0, 0.18, 1.72, 0.14)], 12);
    for (const e of [-1, 1]) { b.limb([p(e * 0.2, -0.3, 0.8, 0.2), p(e * 0.27, 0.42, 0.95, 0.17), p(e * 0.25, 0.4, 0.55, 0.13), p(e * 0.24, 0.3, 0.1, 0.09)], 9); b.limb([p(e * 0.24, 0.3, 0.05, 0.08), p(e * 0.26, 0.62, 0.05, 0.07)], 7); }
    b.limb([p(0.34, 0.0, 1.55, 0.13), p(0.22, 0.42, 1.12, 0.11), p(-0.02, 0.4, 1.62, 0.08)], 8); b.limb([p(-0.34, 0.0, 1.55, 0.13), p(-0.34, 0.3, 1.1, 0.11), p(-0.05, 0.48, 1.02, 0.08)], 8);
    const [x, y] = at(f, TX, d + 0.34, 0); b.lathe(x, y, [[0.001, z + 1.6], [0.14, z + 1.66], [0.19, z + 1.8], [0.17, z + 1.95], [0.001, z + 2.04]], 12, [1, 1], 0, true);
  });
}

const stone = (b: Builder, list: ((b: Builder) => void)[]) => list.map(g => () => b.with({ color: STONE }, () => g(b)));
export const RODIN_NEAR: NearModel[] = [
  {
    // its height 0 stands above the walk before it, so that the ground behind, drawn at twice its rise, does not cover the base
    id: 'rodin-near', place: spec.place, square: [-13, -11, 13, 10], reach: 26, height: 14, stands: [C, -16], clear: -GROUND, near: 3600, make: 6500, over: 1,
    within: (x, y, h) => [Math.max(X0 + 0.9, Math.min(X1 - 0.9, x)), Math.max(Y0 + BACK + 0.4, Math.min(Y1 - 0.9, y)), Math.min(h, 6)],
    boxes: () => [[X0, Y0 + BACK, X1, Y1, ZC], [X0, Y0, C - OPEN, Y0 + BACK, ZC], [C + OPEN, Y0, X1, Y0 + BACK, ZC], [C - OPEN, Y0 + 0.1, C + OPEN, Y0 + BACK, ZC, CAP + 0.05], ...[-COL, COL].map(s => [C + s - 0.3, Y0 + 0.2, C + s + 0.3, Y0 + 0.75, CAP]), [X0 + 0.2, Y0 + 0.2, X0 + 0.7, Y1 - 0.2, ZP - 0.1], [X1 - 0.7, Y0 + 0.2, X1 - 0.2, Y1 - 0.2, ZP - 0.1], [C - AH, Y0 + 0.1, C + AH, Y0 + 0.9, AZ - 0.1], [LX0 + 1.5, LY0 + 1.5, LX1 - 1.5, LY1 - 1.5, LZ + 0.4]],
    steps: b => stone(b, [front, walls, roof, terrace]),
  },
  {
    id: 'rodin-gate-near', place: spec.place, square: [-13, -70, 14, -18], reach: 50, height: 10, stands: [GX, -48], near: 3600, make: 6500, over: 1e9,
    within: (x, y, h) => [x, y, h],
    boxes: () => [[GX - GH, GY - 0.35, GX - GP, GY + 0.35, 6.3, 5.1], [GX + GP, GY - 0.35, GX + GH, GY + 0.35, 6.3, 5.1], ...[-1, 1].flatMap(e => [[GX + e * 7.2 - 3.2, GY - 0.35, GX + e * 7.2 - 0.9, GY + 0.35, 5.1], [GX + e * 7.2 + 0.9, GY - 0.35, GX + e * 7.2 + 3.1, GY + 0.35, 5.1]]), [GX - GP + 0.2, GF + 0.3, GX + GP - 0.2, GY + 0.35, 7.4, 6], [GX - GP + 0.2, GY - 0.3, GX - 1.1, GY + 0.35, 6], [GX + 1.1, GY - 0.3, GX + GP - 0.2, GY + 0.35, 6]],
    steps: b => stone(b, [pool, gate, thinker]),
  },
];
