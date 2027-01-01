/**
 * The cafe on Dilworth Park, north of the rink, for the film (detail/film.ts) and the page near by (dilworth/page_glass.ts). Its white roof, a shallow trough in four bays
 * with its gutter along the middle, is measured (plaza_cafe.json, from the City's 2025 LiDAR and aerial photograph). Its
 * walls are illustrative and by rule: nothing opened shows them, so they are plain glass between light metal posts.
 */
import spec from './plaza_cafe.json';
import { at, Builder, face, MAT, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';

const WHITE: RGB = [226, 229, 232], SEAM: RGB = [198, 203, 208], GUTTER: RGB = [168, 160, 150], POST: RGB = [188, 193, 198], PANEL: RGB = [206, 210, 213], GLASS: RGB = [98, 118, 130], SILL: RGB = [150, 152, 154];
const [X0, Y0, X1, Y1] = spec.roof, [SOUTH, SIDE] = spec.walls, THICK = 0.28;
const W = [X0 + SIDE, Y0 + SOUTH, X1 - SIDE, Y1 - SIDE];
/** The roof's height at a distance from its valley. */
export const roofAt = (y: number): number => spec.valley + spec.curve * y * y;

function roof(b: Builder): void {
  const n = 12, ys = Array.from({ length: n + 1 }, (_, i) => Y0 + (Y1 - Y0) * i / n);
  for (let i = 0; i < n; i++) {
    const a = ys[i], c = ys[i + 1], za = roofAt(a), zc = roofAt(c);
    b.with({ color: WHITE }, () => {
      b.poly([[X0, a, za], [X1, a, za], [X1, c, zc], [X0, c, zc]]);
      b.with({ ao: 0.6 }, () => b.poly([[X0, c, zc - THICK], [X1, c, zc - THICK], [X1, a, za - THICK], [X0, a, za - THICK]]));
      b.poly([[X1, a, za - THICK], [X1, c, zc - THICK], [X1, c, zc], [X1, a, za]]); b.poly([[X0, c, zc - THICK], [X0, a, za - THICK], [X0, a, za], [X0, c, zc]]);
    });
    // the seams between the bays
    b.with({ color: SEAM }, () => { for (let k = 0; k <= spec.bays; k++) { const x = X0 + 0.05 + (X1 - X0 - 0.1) * k / spec.bays; b.beam([x, a, za + 0.03], [x, c, zc + 0.03], 0.1, 0.08, [0, 0, 1]); } });
  }
  b.with({ color: WHITE }, () => { b.rect(face(0, 0, 0), X0, X1, -Y0, roofAt(Y0) - THICK, roofAt(Y0)); b.rect(face(180, 0, 0), -X1, -X0, Y1, roofAt(Y1) - THICK, roofAt(Y1)); });
  // the gutter's stain along the valley, broken at the seams
  const w = (X1 - X0) / spec.bays, z = (y: number) => roofAt(y) + 0.02;
  b.with({ color: GUTTER }, () => { for (let k = 0; k < spec.bays; k++) { const l = X0 + k * w + 0.5, r = X0 + (k + 1) * w - 0.5; b.poly([[l, -0.3, z(0.3)], [r, -0.3, z(0.3)], [r, 0.3, z(0.3)], [l, 0.3, z(0.3)]]); } });
}
function walls(b: Builder): void {
  const [x0, y0, x1, y1] = W, low = -1.2;
  // each wall's head follows the roof: level along the north and south, curved on the two ends
  const sides = [{ f: face(0), s0: x0, s1: x1, d: -y0, y: () => y0, glazed: true }, { f: face(90), s0: y0, s1: y1, d: x1, y: (s: number) => s, glazed: true },
    { f: face(180), s0: -x1, s1: -x0, d: y1, y: () => y1, glazed: false }, { f: face(270), s0: -y1, s1: -y0, d: -x0, y: (s: number) => -s, glazed: true }];
  for (const { f, s0, s1, d, y, glazed } of sides) {
    const n = Math.round((s1 - s0) / 1.55), p = (s1 - s0) / n, head = (s: number) => roofAt(y(s)) - THICK + 0.02;
    b.with({ color: SILL }, () => b.box(f, s0, s1, d - 0.1, d + 0.06, low, 0.3));
    for (let i = 0; i < n; i++) {
      const l = s0 + i * p, r = l + p, solid = !glazed && i % 4 !== 1, q: P3[] = [at(f, l, d, 0.3), at(f, r, d, 0.3), at(f, r, d, head(r)), at(f, l, d, head(l))];
      b.with({ color: solid ? PANEL : GLASS, ao: solid ? 0.95 : 0.9 + 0.1 * ((i * 7) % 3) / 2 }, () => b.poly(q));
    }
    b.with({ color: POST }, () => {
      for (let i = 0; i <= n; i++) { const s = Math.min(s1 - 0.05, Math.max(s0 + 0.05, s0 + i * p)); b.box(f, s - 0.05, s + 0.05, d, d + 0.09, 0.3, head(s), { top: false }); }
      if (glazed) b.box(f, s0, s1, d, d + 0.07, 2.35, 2.45, { bottom: true });
    });
  }
}

export const CAFE_NEAR: NearModel = {
  id: 'plaza-cafe-near', place: spec.place as NearModel['place'], square: [-6, -4, 6, 6], reach: 20, height: 6, stands: [0, 0], near: 1500, make: 2500, over: 3,
  within: (x, y, h) => [Math.max(W[0] + 0.4, Math.min(W[2] - 0.4, x)), Math.max(W[1] + 0.4, Math.min(W[3] - 0.4, y)), Math.min(h, spec.valley - THICK - 0.35)],
  boxes: () => [[W[0] + 0.2, W[1] + 0.2, W[2] - 0.2, W[3] - 0.2, spec.valley - 0.4]],
  steps: b => [() => b.with({ mat: MAT.plain }, () => { roof(b); walls(b); })],
};
