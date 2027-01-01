/**
 * Memorial Hall in detail (detail/near.ts): the entrance hall with its three great arches, the glass and iron dome with
 * Columbia on it, the arcaded galleries, the four corner pavilions, and the carousel's glass house. The plan and heights are
 * measured (memorial_hall.json); the arches, orders, and statues are placed from photographs. The dressing is illustrative
 * (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './memorial_hall.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { slab, surround } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { entablature, mass, plate, run, sides, string } from '../detail/order';

const [HX0, HY0, HX1, HY1, HZ, HP] = spec.hall, PZ = spec.pavilion_top, [GY0, GY1, GZ, GP] = spec.gallery, [LY0, LY1, LE, LR] = spec.loft, [EY0, EY1, EE, ER] = spec.end, [DX, DY, DH, DZ] = spec.dome, SEC = spec.section as P2[], [S0, S1] = spec.statue;
const STONE: RGB = [203, 199, 190], GREEN: RGB = [130, 172, 156], SEAM: RGB = [100, 140, 127], GLASS: RGB = [92, 112, 116], DOOR: RGB = [46, 60, 62], DARK: RGB = [78, 80, 86], WHITE: RGB = [206, 206, 203], MARBLE: RGB = [226, 224, 218], BRONZE: RGB = [54, 60, 56], ROOF: RGB = [70, 88, 84];
// Rule, from the photographs scaled to the measured cornice (# heuristic): the main floor, the arches' spacing, springing, and
// widths, the galleries' arches, and how far each cornice stands out
const FOOT = -5, FLOOR = 2.3, C = (HX0 + HX1) / 2, STEP = 6.8, SPRING = 10.7, ARCH = 5.3, DEEP = 2.8, O = 1.0, X0 = HX0 + O, X1 = HX1 - O, Y0 = HY0 + O, Y1 = HY1 - O;
const f0 = face(0), f90 = face(90), f180 = face(180), f270 = face(270);
const ring = (x0: number, y0: number, x1: number, y1: number): P2[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const metal = (b: Builder, g: () => void) => b.with({ color: GREEN, mat: MAT.plain, ledge: [0, 0] }, g);

/** A rail of balusters between posts, along a run of a face. */
function rail(b: Builder, f: Face, s0: number, s1: number, d: number, z0: number, z1: number, bay: number): void {
  const n = Math.max(1, Math.round((s1 - s0) / bay)), p = (s1 - s0) / n;
  for (let i = 0; i <= n; i++) { const s = s0 + i * p; b.box(f, s - 0.45, s + 0.45, d - 0.35, d + 0.35, z0, z1 + 0.08, { back: true }); if (i < n) b.balustrade(f, s + 0.45, s + p - 0.45, d, z0, z1 - z0, 0.5); }
}
/** A wall of arched windows between flat pilasters, on a channelled base, with its cornice and rail. */
function arcade(b: Builder, f: Face, d: number, s0: number, s1: number, n: number, zc: number, zr: number, o: { w?: number; spring?: number; sill?: number } = {}): void {
  const p = (s1 - s0) / n, w = o.w ?? 2.9, sp = o.spring ?? 7.2, ops = Array.from({ length: n }, (_, i): Opening => ({ c: s0 + (i + 0.5) * p, w, z0: o.sill ?? 3.3, z1: sp, rise: w / 2, depth: 0.7, fill: 'glass' }));
  b.with({ mat: MAT.rustic }, () => b.rect(f, s0 - 0.3, s1 + 0.3, d + 0.2, FOOT, FLOOR)); b.box(f, s0 - 0.3, s1 + 0.3, d, d + 0.32, FLOOR, FLOOR + 0.3);
  b.with({ mat: MAT.ashlar, ledge: [zc - 1.5, 0.5] }, () => b.wall(f, d, s0, s1, FLOOR, zc - 1.5, ops));
  for (const q of ops) { surround(b, f, d, { ...q, z0: sp }, 0.36, 0.14); b.box(f, q.c - 0.2, q.c + 0.2, d, d + 0.3, sp + w / 2 - 0.05, sp + w / 2 + 0.6, { bottom: true }); for (const e of [-1, 1]) b.box(f, q.c + e * (w / 2 + 0.2) - 0.24, q.c + e * (w / 2 + 0.2) + 0.24, d, d + 0.17, sp - 0.3, sp, { bottom: true }); }
  for (let i = 0; i <= n; i++) { const s = s0 + i * p; b.box(f, s - 0.36, s + 0.36, d, d + 0.24, FLOOR + 0.3, zc - 1.9, { top: false }); b.box(f, s - 0.46, s + 0.46, d, d + 0.36, zc - 1.9, zc - 1.5, { bottom: true }); }
  if (zr > zc) rail(b, f, s0, s1, d + 0.05, zc, zr, p);
}

/** The entrance: three arches on paired columns before a deep recess, with the doors behind. */
function entrance(b: Builder): void {
  const f = f0, d = -Y0, back = d - DEEP, ops = [-1, 0, 1].map((i): Opening => ({ c: C + i * STEP, w: ARCH, z0: FLOOR, z1: SPRING, rise: ARCH / 2, depth: DEEP, fill: 'open' }));
  b.with({ mat: MAT.ashlar, ledge: [HZ - 2.9, 0.9] }, () => b.wall(f, d, X0, X1, FLOOR, HZ - 2.9, ops)); b.with({ mat: MAT.rustic }, () => mass(b, X0 - 0.3, Y0 - 0.3, X1 + 0.3, -20, FOOT, FLOOR));
  b.with({ mat: MAT.ashlar, ao: 0.6 }, () => b.rect(f, C - STEP - ARCH, C + STEP + ARCH, back, FLOOR, SPRING + 3.4)); b.with({ mat: MAT.plain, ao: 0.8 }, () => plate(b, C - STEP - ARCH / 2, Y0, C + STEP + ARCH / 2, Y0 + DEEP, FLOOR + 0.01));
  for (const o of ops) {
    // the door, panelled, under its lintel, and the grille of the half-round over it
    b.with({ color: DOOR, mat: MAT.plain, ao: 0.75, ledge: [SPRING, 2] }, () => {
      b.box(f, o.c - 2.15, o.c + 2.15, back, back + 0.15, FLOOR, 9.3); for (let i = 0; i <= 4; i++) { const s = o.c - 2.05 + i * 1.025; b.box(f, s - 0.1, s + 0.1, back, back + 0.3, FLOOR, 9.3); } for (const z of [FLOOR + 0.1, 4.9, 5.3, 7.2, 9.2]) b.box(f, o.c - 2.15, o.c + 2.15, back, back + 0.28, z - 0.1, z + 0.1);
      const n = 14, r = 2.1, pt = (q: number, i: number): P2 => [o.c - q * Math.cos(Math.PI * i / n), SPRING - 0.2 + q * Math.sin(Math.PI * i / n)], line = (q: number) => Array.from({ length: n + 1 }, (_, i) => pt(q, i));
      b.with({ color: [30, 34, 36] }, () => b.extrude(f, [...line(r)].reverse(), back, back + 0.06)); b.band(f, line(1.2), line(1.32), back, back + 0.2); for (const i of [2, 5, 7, 9, 12]) { const [p, q] = [pt(0.1, i), pt(r, i)]; b.beam(at(f, p[0], back + 0.12, p[1]), at(f, q[0], back + 0.12, q[1]), 0.1, 0.1, [f.dx, f.dy, 0]); }
    });
    b.with({ ao: 0.75 }, () => b.box(f, o.c - ARCH / 2, o.c + ARCH / 2, back, back + 0.5, 9.3, SPRING - 0.2, { bottom: true }));
    // the arch's mouldings and its carved keystone
    surround(b, f, d, { ...o, z0: SPRING }, 0.34, 0.16); surround(b, f, d, { ...o, w: ARCH + 0.68, rise: ARCH / 2 + 0.34, z0: SPRING }, 0.3, 0.3);
    b.with({ mat: MAT.carved }, () => b.box(f, o.c - 0.42, o.c + 0.42, d - 0.4, d + 0.62, SPRING + ARCH / 2 - 0.35, SPRING + ARCH / 2 + 1.1, { bottom: true, ti: 0.06 }));
  }
  // the piers: a high plinth, two columns, and the block of entablature that the arches spring from
  for (const [i, s] of [-1.5, -0.5, 0.5, 1.5].entries()) {
    const c = C + s * STEP, e = i === 0 ? 0.35 : i === 3 ? -0.35 : 0;
    b.box(f, c - 1.28, c + 1.28, d - 1, d + 1.05, FOOT, FLOOR + 1.05, { back: true }); b.box(f, c - 1.36, c + 1.36, d - 1, d + 1.13, FLOOR + 0.9, FLOOR + 1.1, { bottom: true });
    for (const q of [-0.68, 0.68]) { b.column(f, c + q + e * 0, d + 0.5, FLOOR + 1.1, SPRING - 1.35, 0.37, 14); b.box(f, c + q - 0.4, c + q + 0.4, d - 0.1, d + 0.1, FLOOR + 1.1, SPRING - 1.35, { top: false }); }
    b.box(f, c - 1.2, c + 1.2, d - 1, d + 0.98, SPRING - 1.35, SPRING - 0.55, { back: true, bottom: true }); b.box(f, c - 1.4, c + 1.4, d - 1, d + 1.22, SPRING - 0.55, SPRING - 0.3, { back: true, bottom: true }); b.box(f, c - 1.52, c + 1.52, d - 1, d + 1.34, SPRING - 0.3, SPRING, { back: true, bottom: true });
  }
  // the broad corner piers, banded to the springing
  for (const e of [-1, 1]) { const a = C + e * (HX1 - C - O), q = a - e * 2.6, s0 = Math.min(a, q), s1 = Math.max(a, q); const w0 = e < 0 ? s0 - 0.3 : s0, w1 = e > 0 ? s1 + 0.3 : s1; b.with({ mat: MAT.ashlar }, () => b.box(f, w0, w1, d, d + 0.3, FLOOR, SPRING - 0.6, { top: false })); b.box(f, w0 - 0.06, w1 + 0.06, d, d + 0.45, SPRING - 0.6, SPRING, { bottom: true }); b.with({ mat: MAT.ashlar }, () => b.box(f, w0, w1, d, d + 0.3, SPRING, HZ - 3.5, { top: false })); b.box(f, s0 - 0.06, s1 + 0.06, d, d + 0.42, HZ - 3.5, HZ - 2.9, { bottom: true }); }
  // the landing and the broad steps
  b.box(f, C - 12.2, C + 12.2, d, d + 5, FOOT, FLOOR); for (let i = 0; i < 12; i++) b.box(f, C - 11, C + 11, d + 4.9, d + 5 + (i + 1) * 0.38, FLOOR - (i + 2) * 0.19, FLOOR - (i + 1) * 0.19);
  b.box(f, C - 11, C + 11, d + 4.9, d + 9.6, FOOT, FLOOR - 13 * 0.19 + 0.1);
  for (const e of [-1, 1]) { b.with({ mat: MAT.ashlar }, () => b.box(f, C + e * 12.2 - 1.2, C + e * 12.2 + 1.2, d + 0.2, d + 9.8, FOOT, FLOOR)); b.box(f, C + e * 12.2 - 1.3, C + e * 12.2 + 1.3, d + 0.2, d + 9.9, FLOOR, FLOOR + 0.28, { bottom: true }); }
}
/** The hall's sides and back over the galleries, its cornice, its rail, and the two marble groups on its corners. */
function hall(b: Builder): void {
  b.with({ mat: MAT.ashlar, ledge: [HZ - 2.9, 0.9] }, () => { b.rect(f90, Y0, Y1, X1, FOOT, HZ - 2.9); b.rect(f270, -Y1, -Y0, -X0, FOOT, HZ - 2.9); b.rect(f180, -X1, -X0, Y1, FOOT, HZ - 2.9); });
  for (const [f, s, d] of [[f90, Y0, X1], [f270, -Y0, -X0]] as [Face, number, number][]) { const e = f === f90 ? 1 : -1; b.with({ mat: MAT.ashlar }, () => b.box(f, Math.min(s, s + e * 2.6), Math.max(s, s + e * 2.6), d, d + 0.3, FLOOR, SPRING - 0.6, { top: false })); b.with({ mat: MAT.ashlar }, () => b.box(f, Math.min(s, s + e * 2.6), Math.max(s, s + e * 2.6), d, d + 0.3, SPRING, HZ - 2.9, { top: false })); }
  const r = ring(X0, Y0, X1, Y1); b.sweep(r, true, entablature(HZ - 2.9, HZ, O, 0.12)); b.sweep([[X0, Y1], [X0, Y0 + 2.6]], false, string(SPRING - 0.6, 0.6, 0.25)); b.sweep([[X1, Y0 + 2.6], [X1, Y1]], false, string(SPRING - 0.6, 0.6, 0.25));
  for (const { f, s0, s1, d } of sides(X0, Y0, X1, Y1)) { b.blocks(f, s0, s1, d + 0.15, 0.62, HZ - 0.95, HZ - 0.6, 0.9, 0.45); rail(b, f, s0 + 1.2, s1 - 1.2, d - 0.1, HZ, HP, 5.2); }
  for (const x of [X0, X1]) for (const y of [Y0, Y1]) mass(b, x - 0.5 - (x > C ? 1.4 : 0), y - 0.5 - (y > 0 ? 1.4 : 0), x + 0.5 + (x < C ? 1.4 : 0), y + 0.5 + (y < 0 ? 1.4 : 0), HZ, HP + 0.35);
  b.with({ color: WHITE, mat: MAT.plain }, () => plate(b, X0, Y0, X1, Y1, HZ + 0.02));
  // a seated figure and a child beside it on each front corner
  b.with({ color: MARBLE, mat: MAT.plain, ledge: [0, 0] }, () => { for (const e of [-1, 1]) { const s = C + e * (X1 - C - 0.7), d = -Y0 - 0.7, z = HP + 0.35; b.box(f0, s - 0.95, s + 0.95, d - 0.85, d + 0.85, z, z + 1.1, { ti: 0.2, back: true }); b.figure(f0, s, d, z + 0.5, 3.6, 1.35); b.figure(f0, s - e * 0.75, d + 0.45, z, 2.1, 1.2); } });
}

/** The dome's stage, its square of curved glass between copper ribs, the platform, and Columbia. */
function dome(b: Builder): void {
  const box = (h: number): P2[] => ring(DX - h, DY - h, DX + h, DY + h), H = DH - 0.8;
  b.with({ mat: MAT.ashlar }, () => mass(b, DX - H - 0.5, DY - H - 0.5, DX + H + 0.5, DY + H + 0.5, HZ, HZ + 1.6)); b.with({ mat: MAT.ashlar, ledge: [DZ - 0.7, 0.6] }, () => mass(b, DX - H, DY - H, DX + H, DY + H, HZ + 1.6, DZ, { top: false }));
  b.sweep(box(H), true, [[0, DZ - 3.4], [0.14, DZ - 3.3], [0.14, DZ - 3.1], [0, DZ - 3.0]]); b.sweep(box(H), true, [[0, DZ - 1.1], [0.15, DZ - 1.0], [0.2, DZ - 0.7], [0.75, DZ - 0.5], [0.8, DZ - 0.1], [0, DZ]]); plate(b, DX - H, DY - H, DX + H, DY + H, DZ);
  // the swags of the frieze, and the copper cresting at the glass's foot
  for (const { f, s0, s1, d } of sides(DX - H, DY - H, DX + H, DY + H)) {
    b.blocks(f, s0, s1, d + 0.1, 0.5, DZ - 0.8, DZ - 0.52, 0.8, 0.45);
    const n = 8, p = (s1 - s0) / n; b.with({ mat: MAT.carved }, () => { for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * p, arcs = (r: number, k: number): P2[] => Array.from({ length: 9 }, (_, j) => { const t = Math.PI * j / 8; return [c - r * Math.cos(t), DZ - 1.45 - k * Math.sin(t)]; }); b.band(f, arcs(p * 0.42, 1.25), arcs(p * 0.42, 0.75), d, d + 0.16); } });
    metal(b, () => { b.box(f, s0 + 0.7, s1 - 0.7, d - 1.0, d - 0.55, DZ, DZ + 0.35, { back: true }); for (let s = s0 + 1.8; s < s1 - 1.5; s += 0.72) b.box(f, s - 0.25, s + 0.25, d - 0.9, d - 0.7, DZ + 0.35, DZ + 1.0, { back: true, ti: 0.08 }); });
  }
  // the glass: four curved sides, and a broad copper hip at each cut corner between them
  const cut = 0.2, lev = SEC.length, slope = SEC.map((_, j): P2 => { const p = SEC[Math.max(0, j - 1)], q = SEC[Math.min(lev - 1, j + 1)], l = Math.hypot(q[1] - p[1], q[0] - p[0]); return [(q[1] - p[1]) / l, (p[0] - q[0]) / l]; });
  const strip = (f: Face, s: (h: number) => number, d: (h: number) => number) => { const id = SEC.map(([h, z], j) => [-1, 1].map(e => b.vert(at(f, e * s(h), d(h), z), [f.dx * slope[j][0], f.dy * slope[j][0], slope[j][1]]))); for (let j = 0; j + 1 < lev; j++) { b.tri(id[j][0], id[j][1], id[j + 1][1]); b.tri(id[j][0], id[j + 1][1], id[j + 1][0]); } };
  for (let i = 0; i < 4; i++) {
    const f = face(i * 90, DX, DY), g = face(i * 90 + 45, DX, DY), k = (h: number) => h * (1 - cut);
    b.with({ color: GLASS, mat: MAT.plain, ledge: [0, 0] }, () => strip(f, k, h => h)); metal(b, () => strip(g, h => h * cut * Math.SQRT1_2 + 0.02, h => (2 - cut) * h * Math.SQRT1_2 + 0.02));
    const n = 14, pt = (t: number, j: number, out = 0): P3 => at(f, t * k(SEC[j][0]), SEC[j][0] + out * slope[j][0], SEC[j][1] + out * slope[j][1]);
    metal(b, () => { for (let r = 0; r <= n; r++) { const t = -1 + 2 * r / n, w = r % n === 0 ? 0.5 : r % 2 ? 0.13 : 0.24; for (let j = 0; j + 1 < lev; j++) b.beam(pt(t, j), pt(t, j + 1), w, r % 2 ? 0.08 : 0.16, [f.dx * slope[j][0], f.dy * slope[j][0], slope[j][1]]); } });
    b.with({ color: SEAM, mat: MAT.plain, ledge: [0, 0] }, () => { for (let j = 1; j + 1 < lev; j++) b.beam(pt(-1, j), pt(1, j), 0.09, 0.05, [f.dx * slope[j][0], f.dy * slope[j][0], slope[j][1]]); });
  }
  const top = SEC[lev - 1], oct = (h: number, c = cut): P2[] => { const k = h * (1 - c); return [[k, -h], [h, -k], [h, k], [k, h], [-k, h], [-h, k], [-h, -k], [-k, -h]].map(([x, y]) => [DX + x, DY + y] as P2); }, z = top[1];
  metal(b, () => {
    b.sweep(oct(top[0]), true, [[0, z - 0.3], [0.35, z - 0.15], [0.35, z + 0.15], [0.1, z + 0.3], [0.15, z + 0.6], [0.55, z + 0.85], [0.95, z + 0.95], [0.95, z + 1.3], [0.2, z + 1.4], [-0.4, z + 1.4]]); slab(b, oct(top[0] + 0.1).map(([x, y]) => [x, y, z + 1.38] as P3));
    b.sweep(oct(3.7), true, [[0, z + 1.3], [0.1, z + 1.9], [0.35, z + 2.05], [0.35, z + 2.2], [-0.5, z + 2.35]]); slab(b, oct(3.7).map(([x, y]) => [x, y, z + 2.25] as P3));
    b.lathe(DX, DY, [[2.6, z + 2.2], [2.2, z + 2.45], [1.3, z + 2.65], [0.95, z + 2.9], [1.15, S0 - 0.2], [1.15, S0], [0.01, S0]], 20);
    for (const { f, s0, s1, d } of sides(DX - top[0], DY - top[0], DX + top[0], DY + top[0])) b.blocks(f, s0 + 1.1, s1 - 1.1, d + 0.12, 0.6, z + 0.62, z + 0.9, 0.55, 0.45);
    columbia(b, f0, DX, -DY, S0, (S1 - S0) * 0.88);
    for (const e of [-1, 1]) for (const g of [-1, 1]) { const x = DX + e * (H - 0.9), y = DY + g * (H - 0.9); mass(b, x - 0.9, y - 0.9, x + 0.9, y + 0.9, DZ, DZ + 0.9); b.figure(g < 0 ? f0 : f180, g < 0 ? x : -x, g < 0 ? -y : y, DZ + 0.9, 3.3, 1.15); }
  });
}
/** Columbia: a robed figure with one arm raised, holding out a branch. */
function columbia(b: Builder, f: Face, s: number, d: number, z: number, h: number): void {
  const [x, y] = at(f, s, d, 0), p = (u: number, v: number, w: number, r: number): [number, number, number, number] => [...at(f, s + u * h, d + v * h, z + w * h), r * h];
  b.lathe(x, y, [[h * 0.14, z], [h * 0.13, z + h * 0.12], [h * 0.105, z + h * 0.45], [h * 0.085, z + h * 0.6], [h * 0.12, z + h * 0.76], [h * 0.1, z + h * 0.82], [h * 0.035, z + h * 0.86]], 12, [1, 0.8], 0, true);
  b.lathe(x, y, [[0.001, z + h * 0.85], [h * 0.055, z + h * 0.88], [h * 0.06, z + h * 0.94], [h * 0.04, z + h * 0.99], [0.001, z + h]], 10, [1, 1], 0, true);
  b.limb([p(-0.1, 0, 0.79, 0.042), p(-0.2, 0.03, 0.9, 0.035), p(-0.17, 0.05, 1.08, 0.026)], 7); b.limb([p(-0.17, 0.05, 1.05, 0.02), p(-0.2, 0.06, 1.15, 0.045), p(-0.24, 0.06, 1.22, 0.01)], 6);
  b.limb([p(0.1, 0, 0.79, 0.042), p(0.19, 0.03, 0.62, 0.036), p(0.21, 0.09, 0.5, 0.026)], 7);
}

/** The arcaded galleries before and behind, the wide halls between them, and the halls at the ends. */
function galleries(b: Builder): void {
  const y0 = GY0 + 0.6, y1 = GY1 - 0.6, P = spec.pavilions, out = 0.55, line = (path: P2[], z: number, h: number) => b.sweep(path, false, entablature(z - h, z, out, 0.1));
  for (const [f, d, spans] of [[f0, -y0, [[P[0][2], HX0 + O], [HX1 - O, P[1][0]]]], [f180, y1, [[-P[3][0], -7.6], [21.8, -P[2][2]]]]] as [Face, number, number[][]][]) for (const [a, c] of spans) arcade(b, f, d, a, c, 5, GZ, GP);
  arcade(b, f180, y1 + 1, -7.6, 21.8, 5, GZ, GP, { w: 3.6, spring: 6.9, sill: FLOOR + 0.05 }); for (const [f, x] of [[f90, 7.6], [f270, 21.8]] as [Face, number][]) b.with({ mat: MAT.ashlar }, () => f === f90 ? b.rect(f, y1, y1 + 1, x, FOOT, GZ - 1.5) : b.rect(f, -y1 - 1, -y1, x, FOOT, GZ - 1.5));
  line([[P[0][2], y0], [X0, y0]], GZ, 1.5); line([[X1, y0], [P[1][0], y0]], GZ, 1.5); line([[P[3][0], y1], [7.6, y1], [7.6, y1 + 1], [-21.8, y1 + 1], [-21.8, y1], [P[2][2], y1]], GZ, 1.5);
  b.with({ color: DARK, mat: MAT.roof }, () => { plate(b, P[0][2], y0, X0, LY0, GZ - 0.1); plate(b, X1, y0, P[1][0], LY0, GZ - 0.1); plate(b, P[2][2], LY1, P[3][0], y1 + 0.9, GZ - 0.1); });
  // the landing and steps up to the middle of the rear
  b.box(f180, -7.2, 21.4, y1 + 1, y1 + 6, FOOT, FLOOR); for (let i = 0; i < 16; i++) b.box(f180, -6, 20.2, y1 + 5.9, y1 + 6 + (i + 1) * 0.36, i > 12 ? FOOT : FLOOR - (i + 2) * 0.2, FLOOR - (i + 1) * 0.2);
  for (const s of [-6.6, 20.8]) { b.with({ mat: MAT.ashlar }, () => b.box(f180, s - 0.6, s + 0.6, y1 + 1.2, y1 + 11.6, FOOT, FLOOR)); b.box(f180, s - 0.7, s + 0.7, y1 + 1.2, y1 + 11.7, FLOOR, FLOOR + 0.25, { bottom: true }); }
  // the wide halls: a wall with its cornice, and a low roof hipped at the outer end
  for (const [i, [a, c]] of spec.lofts.entries()) {
    const m = (LY0 + LY1) / 2, u = i ? X1 : c, x0 = i ? u : a, x1 = i ? c : X0, tip = i ? x1 - 9 : x0 + 9;
    b.with({ mat: MAT.ashlar, ledge: [LE - 0.9, 0.4] }, () => { b.rect(f0, x0, x1, -LY0 - 0.5, GZ - 0.3, LE); b.rect(f180, -x1, -x0, LY1 - 0.5, GZ - 0.3, LE); });
    b.sweep([[x0, LY0 + 0.5], [x1, LY0 + 0.5]], false, entablature(LE - 1.1, LE, 0.5, 0.08)); b.sweep([[x1, LY1 - 0.5], [x0, LY1 - 0.5]], false, entablature(LE - 1.1, LE, 0.5, 0.08));
    b.with({ color: DARK, mat: MAT.roof }, () => { const r0: P3 = [i ? x0 : tip, m, LR], r1: P3 = [i ? tip : x1, m, LR]; slab(b, [[x0, LY0, LE], [x1, LY0, LE], r1, r0]); slab(b, [[x1, LY1, LE], [x0, LY1, LE], r0, r1]); if (i) slab(b, [[x1, LY0, LE], [x1, LY1, LE], r1]); else slab(b, [[x0, LY1, LE], [x0, LY0, LE], r0]); });
  }
  for (const [i, [a, c]] of spec.ends.entries()) {
    const f = i ? f90 : f270, w = i ? c - 0.6 : a + 0.6, m = (a + c) / 2; arcade(b, f, i ? w : -w, i ? EY0 : -EY1, i ? EY1 : -EY0, 6, EE, EE, { spring: 7.8 });
    b.sweep(i ? [[w, EY0], [w, EY1]] : [[w, EY1], [w, EY0]], false, entablature(EE - 1.5, EE, 0.6, 0.1));
    b.with({ color: DARK, mat: MAT.roof }, () => { slab(b, [[a, EY0, EE], [m, EY0, ER], [m, EY1, ER], [a, EY1, EE]]); slab(b, [[c, EY0, EE], [m, EY0, ER], [m, EY1, ER], [c, EY1, EE]]); });
    b.with({ mat: MAT.ashlar }, () => { const q = i ? a + 0.02 : c - 0.02; b.rect(i ? f270 : f90, i ? -EY1 : EY0, i ? -EY0 : EY1, i ? -q : q, GZ, EE); });
  }
  // the white air plant on the flat roofs
  b.with({ color: [196, 198, 198], mat: MAT.plain }, () => { for (const [x, y, w, l, h] of [[-39, 21, 2.2, 6, 2.2], [-33, 21, 2.2, 6, 2.2], [-27, 21, 2.2, 6, 2.2], [14, 21, 2.2, 6, 2.2], [20, 21, 2.2, 6, 2.2], [26, 21, 2.2, 6, 2.2], [-37, -24, 2.2, 5, 1.8], [-31, -24, 4, 5, 1.8], [17, -24, 2.2, 5, 1.8], [24, -24, 4, 5, 1.8]]) { mass(b, x - w / 2, y - l / 2, x + w / 2, y + l / 2, GZ, GZ + h); mass(b, x - w / 2 - 1.0, y - 0.6, x - w / 2, y + 0.6, GZ, GZ + h * 0.6); } });
}
/** The corner pavilions: an arched window in each open face between broad banded corners. */
function pavilions(b: Builder): void {
  for (const [i, [x0, y0, x1, y1]] of spec.pavilions.entries()) {
    const o = 0.85, a = x0 + o, c = y0 + o, p = x1 - o, q = y1 - o, west = i % 2 === 0, front = i < 2;
    b.with({ mat: MAT.rustic }, () => mass(b, a - 0.4, c - 0.4, p + 0.4, q + 0.4, FOOT, FLOOR)); mass(b, a - 0.46, c - 0.46, p + 0.46, q + 0.46, FLOOR, FLOOR + 0.35, { bottom: true });
    for (const { f, s0, s1, d } of sides(a, c, p, q)) {
      const m = (s0 + s1) / 2, open = f.dx * (west ? -1 : 1) > 0.5 || f.dy * (front ? -1 : 1) > 0.5, ops: Opening[] = open ? [{ c: m, w: 3.4, z0: 4.0, z1: 11.0, rise: 1.7, depth: 0.8, fill: 'glass' }] : [];
      b.with({ mat: MAT.ashlar, ledge: [PZ - 2.5, 0.7] }, () => b.wall(f, d, s0, s1, FLOOR, PZ - 2.5, ops));
      for (const w of ops) { surround(b, f, d, { ...w, z0: w.z0 }, 0.5, 0.2); b.with({ mat: MAT.carved }, () => b.box(f, m - 0.3, m + 0.3, d, d + 0.45, 12.6, 13.6, { bottom: true })); b.box(f, m - 2.4, m + 2.4, d, d + 0.35, 3.6, 4.0, { bottom: true }); for (const e of [-1, 1]) b.box(f, m + e * 1.98 - 0.36, m + e * 1.98 + 0.36, d, d + 0.3, 10.6, 11, { bottom: true }); }
      // the corners stand out, with a cap; the front's and back's boxes close the corner
      for (const e of [-1, 1]) { const u = m + e * ((s1 - s0) / 2 + (Math.abs(f.dy) > 0.5 ? 0.35 : 0)), v = u - e * 3.0, l = Math.min(u, v), r = Math.max(u, v); b.with({ mat: MAT.ashlar }, () => b.box(f, l, r, d, d + 0.35, FLOOR + 0.35, PZ - 3.1, { top: false })); b.box(f, l - 0.08, r + 0.08, d, d + 0.48, PZ - 3.1, PZ - 2.5, { bottom: true }); }
      b.blocks(f, s0, s1, d + 0.12, 0.55, PZ - 0.85, PZ - 0.52, 0.9, 0.45);
    }
    b.sweep(ring(a, c, p, q), true, [...entablature(PZ - 2.5, PZ, o, 0.36), [-0.4, PZ + 0.1], [-0.4, PZ - 0.5]]); b.with({ color: DARK, mat: MAT.roof }, () => plate(b, a + 0.3, c + 0.3, p - 0.3, q - 0.3, PZ - 0.35));
  }
}
/** The carousel's house: glass between slim posts, under a dark metal roof of many slopes. */
function carousel(b: Builder): void {
  const r = [...spec.carousel].reverse() as P2[], [ze, zt, tx, ty1, ty0] = spec.carousel_top;
  const A = r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0), path = A > 0 ? r : [...r].reverse(), tip = (p: P2): P3 => [tx, Math.max(ty0, Math.min(ty1, p[1])), zt];
  for (const [i, p] of path.entries()) {
    const q = path[(i + 1) % path.length], { f, l } = run(p, q), n = Math.max(1, Math.round(l / 2.4));
    b.with({ mat: MAT.ashlar }, () => b.rect(f, 0, l, 0, FOOT, 0.6)); b.with({ color: [122, 144, 150], mat: MAT.plain, ao: 0.95, ledge: [ze, 0.8] }, () => b.rect(f, 0, l, -0.05, 0.6, ze - 0.5));
    b.with({ color: ROOF, mat: MAT.plain }, () => { for (let j = 0; j <= n; j++) b.box(f, l * j / n - 0.09, l * j / n + 0.09, -0.05, 0.08, 0.6, ze - 0.5, { top: false }); for (const z of [3.2, 6.2]) b.box(f, 0, l, -0.05, 0.06, z, z + 0.14, { bottom: true }); });
    const s = tip(p), t = tip(q), up = (u: P2): P3 => [u[0] + (u[0] - tx) * 0.05, u[1], ze - 0.15];
    b.with({ color: ROOF, mat: MAT.plain }, () => { slab(b, Math.hypot(s[0] - t[0], s[1] - t[1]) < 0.05 ? [up(p), up(q), t] : [up(p), up(q), t, s]); b.beam(up(p), s, 0.3, 0.1, [0, 0, 1]); });
  }
  b.with({ color: ROOF, mat: MAT.plain }, () => { b.sweep(path, true, [[-0.3, ze - 0.6], [0.35, ze - 0.55], [0.35, ze - 0.2], [-0.4, ze + 0.02]]); b.beam([tx, ty0, zt], [tx, ty1, zt], 0.5, 0.15, [0, 0, 1]); });
}
/** The two bronze winged horses, each led by a figure, on their pedestals at the head of the walk: shapes, not likenesses. */
function horses(b: Builder): void {
  for (const e of [-1, 1]) {
    const s0 = C + e * 12.2, d0 = 74.5, z = 2.2;
    b.with({ mat: MAT.ashlar }, () => b.box(f0, s0 - 1.9, s0 + 1.9, d0 - 2.6, d0 + 2.6, FOOT, z, { back: true })); b.box(f0, s0 - 2.1, s0 + 2.1, d0 - 2.8, d0 + 2.8, z - 0.35, z, { back: true, bottom: true });
    const p = (u: number, v: number, w: number, r: number): [number, number, number, number] => [...at(f0, s0 + u, d0 + v, z + w), r];
    b.with({ color: BRONZE, mat: MAT.metal, ledge: [0, 0] }, () => {
      b.limb([p(0, -1.6, 1.9, 0.2), p(0, -1.3, 2.05, 0.55), p(0, -0.3, 2.1, 0.55), p(0, 0.7, 2.3, 0.6), p(0, 1.15, 2.7, 0.45), p(0, 1.4, 3.4, 0.3), p(0, 1.6, 3.9, 0.24)], 12); b.limb([p(0, 1.45, 3.95, 0.22), p(0, 1.9, 3.75, 0.2), p(0, 2.25, 3.45, 0.13)], 8);
      for (const k of [-0.3, 0.3]) { b.limb([p(k, -1.2, 1.9, 0.3), p(k, -1.5, 1.0, 0.16), p(k, -1.35, 0.05, 0.12)], 8); b.limb([p(k, 0.8, 1.9, 0.26), p(k, 1.1 + k, 1.05, 0.15), p(k, 1.0, 0.05, 0.12)], 8); b.limb([p(k, 0.4, 2.5, 0.22), p(k * 2.6, -0.3, 3.6, 0.2), p(k * 3, -1.2, 4.1, 0.05)], 7); }
      b.limb([p(0, -1.7, 2.1, 0.14), p(0, -2.1, 1.7, 0.2), p(0, -2.2, 0.9, 0.05)], 7); b.figure(f0, s0 - e * 1.05, d0 + 1.0, z, 3.0, 1.15); b.box(f0, s0 - 1.7, s0 + 1.7, d0 - 2.4, d0 + 2.4, z, z + 0.12, { back: true });
    });
  }
}

const P = spec.pavilions;
export const MEMORIAL_HALL_NEAR: NearModel = {
  id: 'memorial-hall-near', place: spec.place, square: [-65, -41, 78, 32], roofs: 'memorial-hall', reach: 84, height: 48, stands: [C, -46], near: 3600, make: 6500,
  boxes: () => [[X0 + 0.2, Y0 + DEEP, X1 - 0.2, Y1 - 0.2, HZ - 0.1], [X0 + 0.2, Y0 + 0.2, X1 - 0.2, Y0 + DEEP, HZ - 0.1, SPRING + 1.8], ...[-1.5, -0.5, 0.5, 1.5].map(s => [C + s * STEP - 0.9, Y0 - 0.6, C + s * STEP + 0.9, Y0 + DEEP, SPRING + 1.8]),
    [DX - DH + 1, DY - DH + 1, DX + DH - 1, DY + DH - 1, DZ - 0.1], [DX - 8, DY - 8, DX + 8, DY + 8, 31], [DX - 5.6, DY - 5.6, DX + 5.6, DY + 5.6, 34], [DX - 3.8, DY - 3.8, DX + 3.8, DY + 3.8, 37], [DX - 0.8, DY - 0.8, DX + 0.8, DY + 0.8, S1 - 1.5],
    ...P.map(([a, c, p, q]) => [a + 1.2, c + 1.2, p - 1.2, q - 1.2, PZ - 0.1]), [P[0][2], GY0 + 0.9, X0, LY0, GZ - 0.2], [X1, GY0 + 0.9, P[1][0], LY0, GZ - 0.2], [P[2][2], LY1, P[3][0], GY1 - 0.9, GZ - 0.2],
    [spec.lofts[0][0], LY0 + 1.5, X0, LY1 - 1.5, LE], [X1, LY0 + 1.5, spec.lofts[1][1], LY1 - 1.5, LE], [spec.ends[0][0] + 1.4, EY0, spec.ends[0][1], EY1, EE - 0.1], [spec.ends[1][0], EY0, spec.ends[1][1] - 1.4, EY1, EE - 0.1], [52, -14, 72, 10, 9.4]],
  steps: b => [entrance, hall, dome, galleries, pavilions, carousel, horses].map(g => () => b.with({ color: STONE }, () => g(b))),
};
