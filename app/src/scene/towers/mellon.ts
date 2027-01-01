/**
 * The BNY Mellon Center in detail, for the film (detail/film.ts): a pale shaft whose plan is a cross, each arm a tall bay of
 * glass between piers with coursed windows on either side, a cornice that flares out on ribs, a stepped drum, and an open
 * pyramid. Plan, levels, and the pyramid's slope are measured (towers.json "mellon", from the City's 2025 LiDAR); the piers,
 * ribs, courses, and lattice follow photographs in kind and are illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './towers.json';
import { at, Builder, face, MAT, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, plate } from '../detail/order';
import { box, deck, pane, type Skin } from './model';

const M = spec.mellon, PALE: RGB = [206, 206, 204], GLASS: RGB = [84, 104, 128], VOID: RGB = [66, 72, 80];
const K = M.storey, bay: Skin = { mat: MAT.skin, color: GLASS, mod: 1.27, storey: K }, course: Skin = { mat: MAT.ribbon, color: GLASS, mod: 1.6, storey: K, four: true };
const [CX, CY] = M.axis, [OUT, ARM, TOP] = M.shaft, [W2, A2, Z2] = M.drum, [FOOT, ZP, APEX] = M.pyramid, BAY = 9.2;
const pale = (b: Builder, f: () => void) => b.with({ color: PALE, mat: MAT.plain }, f);

/** One arm's front: the bay with its piers, the courses beside it, the flared cornice on its ribs. */
function arm(b: Builder, f: Face): void {
  const flare = TOP - 12.5, lip = OUT + 1.6;
  pane(b, f, OUT, -BAY, BAY, 0, flare, bay);
  for (const e of [-1, 1]) pane(b, f, OUT, e > 0 ? BAY : -ARM, e > 0 ? ARM : -BAY, 0, flare, course);
  pale(b, () => {
    for (let i = 0; i <= 7; i++) { const s = -BAY + i * 2 * BAY / 7; b.box(f, s - 0.36, s + 0.36, OUT - 0.1, OUT + 0.42, 0, flare); }
    for (const s of [-ARM + 0.55, ARM - 0.55]) b.box(f, s - 0.55, s + 0.55, OUT - 0.1, OUT + 0.3, 0, flare);
    for (const z of [flare - 9, flare - 0.8]) b.box(f, -ARM, ARM, OUT - 0.1, OUT + 0.36, z, z + 1, { bottom: true });
  });
  b.with({ color: VOID, mat: MAT.plain }, () => b.rect(f, -ARM, ARM, OUT - 0.5, flare, TOP - 1));
  pale(b, () => {
    const n = 13;
    for (let i = 0; i < n; i++) {
      const s = -ARM + 0.5 + i * (2 * ARM - 1) / (n - 1), q: P2[] = [[OUT - 0.1, flare], [OUT + 0.1, flare + 4.5], [OUT + 0.6, flare + 8.5], [lip - 0.2, TOP - 1.2]];
      for (let j = 0; j < 3; j++) b.beam(at(f, s, q[j][0], q[j][1]), at(f, s, q[j + 1][0], q[j + 1][1] + 0.1), 0.85, 0.9, [f.dx, f.dy, 0]);
    }
    b.box(f, -ARM - 1.2, ARM + 1.2, OUT - 1.5, lip, TOP - 1.3, TOP + 0.4, { bottom: true, back: true });
  });
}

function mellon(b: Builder): (() => void)[] {
  const F = [0, 90, 180, 270].map(d => face(d, CX, CY));
  return [
    () => {   // the base, and the low blocks in the shaft's corners
      const [x0, y0, x1, y1, z] = M.base, wall: Skin = { mat: MAT.curtain, color: GLASS, mod: 3, storey: z / 6 };
      box(b, [x0, y0, x1, y1], 0, z, wall); deck(b, x0, y0, x1, y1, z);
      pale(b, () => mass(b, x0 - 0.05, y0 - 0.05, x1 + 0.05, y1 + 0.05, -4, 0.8, { top: false }));
      for (const [a, c, d, e, h] of M.corners) { box(b, [a, c, d, e], 0, h, course); deck(b, a, c, d, e, h, 0.8); }
    },
    () => {
      for (const f of F) {
        arm(b, f);
        // the re-entrant corners: the next arms' flanks
        for (const e of [-1, 1]) {
          pane(b, f, ARM, e > 0 ? ARM : -OUT, e > 0 ? OUT : -ARM, 0, TOP - 1, course);
          pale(b, () => b.box(f, e > 0 ? OUT - 0.9 : -OUT, e > 0 ? OUT : -OUT + 0.9, ARM - 0.1, ARM + 0.25, 0, TOP - 1));
        }
      }
      pale(b, () => { plate(b, CX - OUT - 0.2, CY - ARM, CX + OUT + 0.2, CY + ARM, TOP + 0.02); for (const e of [-1, 1]) plate(b, CX - ARM, CY + (e > 0 ? ARM : -OUT - 0.2), CX + ARM, CY + (e > 0 ? OUT + 0.2 : -ARM), TOP + 0.02); });
    },
    () => {   // the drum, a smaller cross, with a row of tall windows in each front
      for (const f of F) {
        pale(b, () => {
          b.rect(f, -A2, A2, W2, TOP, Z2); for (const e of [-1, 1]) b.rect(f, e > 0 ? A2 : -W2, e > 0 ? W2 : -A2, A2, TOP, Z2);
          b.box(f, -A2 - 0.3, A2 + 0.3, W2 - 0.4, W2 + 0.35, Z2 - 0.8, Z2 + 0.3, { bottom: true, back: true });
        });
        b.with({ color: VOID, mat: MAT.plain }, () => { for (let i = 0; i < 5; i++) { const s = (i - 2) * 3.1; b.rect(f, s - 0.95, s + 0.95, W2 + 0.04, TOP + 2.2, Z2 - 2); } });
      }
      pale(b, () => { plate(b, CX - W2, CY - A2, CX + W2, CY + A2, Z2); for (const e of [-1, 1]) plate(b, CX - A2, CY + (e > 0 ? A2 : -W2), CX + A2, CY + (e > 0 ? W2 : -A2), Z2); });
      pale(b, () => mass(b, CX - FOOT - 0.6, CY - FOOT - 0.6, CX + FOOT + 0.6, CY + FOOT + 0.6, Z2, ZP));
    },
    () => {   // the pyramid: a lattice standing off a dark inside
      const h = APEX - ZP, half = (z: number) => FOOT * (APEX - z) / h, rows = 9, cell = 2 * FOOT / 10;
      for (const f of F) {
        const p = (s: number, z: number, off = 0): P3 => at(f, s, half(z) + off, z), up: P3 = [f.dx * h, f.dy * h, FOOT].map(v => v / Math.hypot(h, FOOT)) as P3;
        b.with({ color: VOID, mat: MAT.plain }, () => b.poly([p(-FOOT, ZP, -0.5), p(FOOT, ZP, -0.5), p(0, APEX, -0.5)]));
        pale(b, () => {
          b.beam(p(-FOOT, ZP), p(0, APEX), 0.95, 0.7, up); b.beam(p(FOOT, ZP), p(0, APEX), 0.95, 0.7, up);
          for (let i = 0; i < rows; i++) { const z = ZP + 0.3 + i * h / (rows + 0.6), s = half(z); b.beam(p(-s, z), p(s, z), 0.55, 0.45, up); }
          for (let i = -4; i <= 4; i++) { const s = i * cell, z = APEX - Math.abs(s) * h / FOOT; b.beam(p(s, ZP), p(s, Math.min(z, APEX - 1)), 0.55, 0.42, up); }
        });
      }
    },
  ];
}
/** Where a block of the ordinary building goes, and how high, so as to stand inside the walls. */
function inside(x: number, y: number, h: number): P3 {
  const cl = (v: number, m: number, c: number) => Math.max(c - m, Math.min(c + m, v)), [x0, y0, x1, y1, z] = M.base;
  if (h <= z + 3) return [Math.max(x0 + 0.4, Math.min(x1 - 0.4, x)), Math.max(y0 + 0.4, Math.min(y1 - 0.4, y)), z - 0.5];
  if (h <= TOP + 3) return Math.abs(x - CX) > Math.abs(y - CY) ? [cl(x, OUT - 0.8, CX), cl(y, ARM - 0.8, CY), TOP - 2] : [cl(x, ARM - 0.8, CX), cl(y, OUT - 0.8, CY), TOP - 2];
  return [cl(x, A2 - 0.8, CX), cl(y, A2 - 0.8, CY), Z2 - 0.5];
}
const at4 = (hx: number, hy: number, z: number) => [CX - hx + 0.4, CY - hy + 0.4, CX + hx - 0.4, CY + hy - 0.4, z - 0.6];
export const MELLON_NEAR: NearModel = {
  id: 'mellon-center-near', place: M.place, square: [-29, -38, 29, 39], reach: 60, height: 244, stands: [0, -37], near: 9000, make: 14000, within: inside, steps: mellon,
  boxes: () => [[M.base[0] + 0.4, M.base[1] + 0.4, M.base[2] - 0.4, M.base[3] - 0.4, M.base[4] - 0.6], at4(OUT, ARM, TOP), at4(ARM, OUT, TOP), at4(W2, A2, Z2), at4(A2, W2, Z2),
    ...[0.8, 0.5, 0.25].map(t => at4(FOOT * t, FOOT * t, APEX - (APEX - ZP) * t))],
};
