/**
 * Logan Circle's pair in detail, for the film (detail/film.ts): the Parkway Central Library and its twin, the former Family
 * Court. Both are one design, a palace front of two pedimented pavilions with a colonnade between them over an arcaded ground
 * storey, so both are drawn by one model on their own places. Plan, cornice, parapet, copper roofs, and what stands on each
 * roof are measured (logan_pair.json, from the City's 2025 LiDAR); the order, its count, the arches, windows, and niches are
 * read from photographs of the library's front and are illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './logan_pair.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { entablature, mass, plate, plateWith, sash, sides, string } from '../detail/order';

const P = spec.plan, STONE: RGB = [216, 209, 194], BASE: RGB = [204, 198, 184], COPPER: RGB = [116, 160, 142], ROOF: RGB = [150, 149, 145], LEAF: RGB = [206, 198, 180], DOOR: RGB = [84, 90, 86];
// Rule, from photographs (# heuristic): the walls stand behind the cornice's measured edge; the ground storey's top; the
// columns' cap; the columns' radius; how deep the colonnade is; the bays of the colonnade, of a side, and of the back
const OUT = 1.1, FLOOR = 9.0, CAP = 19.7, R = 0.56, DEEP = 4.4, BAYS = 12, FOOT = -7;
const X = P.half - OUT, IN = P.inner + OUT, YS = P.front + OUT, YM = P.mid + OUT, YB = P.back - OUT;

type Row = { f: Face; d: number; s: number[]; w: number };
const arches = (q: Row, trim: Opening['trim'] = 'arch'): Opening[] => q.s.map(c => ({ c, w: q.w, z0: 0.6, z1: 4.6, rise: q.w / 2, depth: 0.7, fill: 'glass', trim }));
/** The ground storey of a front, in channelled stone with arched windows, and the string course over it. */
function ground(b: Builder, q: Row, s0: number, s1: number): void {
  b.with({ mat: MAT.rustic, color: BASE }, () => b.wall(q.f, q.d, s0, s1, 0, 7.9, arches(q)));
  b.with({ color: BASE }, () => b.rect(q.f, s0, s1, q.d + 0.2, FOOT, 0.9));
}
/** Tall windows in the storey behind the order, each with a small one under it. */
function tall(b: Builder, f: Face, d: number, s: number[], s0: number, s1: number, w: number): void {
  b.with({ mat: MAT.ashlar }, () => b.rect(f, s0, s1, d, 7.9, CAP));
  for (const c of s) { sash(b, f, d + 0.05, c - w / 2, c + w / 2, 11.0, 17.6, { lights: 3, bars: 2 }); b.with({ color: STONE }, () => { for (const e of [-1, 1]) b.box(f, c + e * (w / 2 + 0.14) - 0.14, c + e * (w / 2 + 0.14) + 0.14, d, d + 0.16, 10.8, 17.9); b.box(f, c - w / 2 - 0.4, c + w / 2 + 0.4, d, d + 0.3, 17.6, 18.0, { bottom: true }); }); }
}
const spread = (a: number, c: number, n: number) => Array.from({ length: n }, (_, i) => a + (c - a) * (i + 0.5) / n);

/** A pavilion's front, `e` -1 the west one: three bays between four columns under a pediment, a niche and roundel on either side. */
function pavilion(b: Builder, cx: number, e: number): void {
  const f = face(0), d = -YS, c = cx + e * P.wing[0], half = X - P.wing[0], s0 = c - half, s1 = c + half, ax = [-1.5, -0.5, 0.5, 1.5].map(i => c + i * 4.0), back = d - 1.5, w = 6.0 + R + 0.5;
  ground(b, { f, d, s: [c - 4, c, c + 4], w: 2.1 }, s0, s1);
  b.with({ mat: MAT.ashlar }, () => { b.box(f, s0, c - w, back, d, 7.9, CAP); b.box(f, c + w, s1, back, d, 7.9, CAP); });
  tall(b, f, back, [c - 4, c, c + 4], c - w, c + w, 2.5);
  b.with({ color: STONE, ao: 0.6 }, () => b.poly([at(f, c - w, back, CAP), at(f, c + w, back, CAP), at(f, c + w, d, CAP), at(f, c - w, d, CAP)]));
  b.with({ color: BASE }, () => b.box(f, c - w, c + w, back - 0.1, d, 7.9, FLOOR));
  for (const s of ax) b.column(f, s, d - R - 0.1, FLOOR, CAP, R, 18, LEAF);
  for (const k of [-1, 1]) {
    const m = c + k * (w + half) / 2;
    b.with({ color: [150, 146, 138], ao: 0.7 }, () => b.rect(f, m - 0.7, m + 0.7, d + 0.04, 10.6, 13.4)); b.bow(f, d, m, 13.6, 2.1, 0.7, 0.3); b.box(f, m - 1.05, m + 1.05, d, d + 0.35, 10.2, 10.6, { bottom: true });
    b.roundel(f, d + 0.05, m, 16.6, 0.85, 0.25);
  }
  // the pediment: a sunk field with figures, and its raking cornice
  const h = P.wing[3] - P.cornice, u = 8.7, z = P.cornice + 0.1, line = (t: number): P2[] => [[c - u + t * u / h, z], [c, z + h - t], [c + u - t * u / h, z]], dF = d + 0.1;
  b.with({ ao: 0.8 }, () => b.poly(line(0.62).map(([s, q]) => at(f, s, dF, q)).reverse()));
  b.band(f, line(0.62), line(0), dF - 1.2, d + OUT);
  for (let i = -4; i <= 4; i++) { const t = (h - 0.75) * (1 - Math.abs(i) * 0.2); if (t > 0.35) b.figure(f, c + i * 1.35, dF + 0.2, z, t, 1.3); }
}

function pair(cx: number, tops: number[][], wells: number[][]): (b: Builder) => (() => void)[] {
  return b => {
    const f = face(0), stone = (g: () => void) => b.with({ color: STONE }, g), all: P2[] = [[cx - X, YS], [cx - IN, YS], [cx - IN, YM], [cx + IN, YM], [cx + IN, YS], [cx + X, YS], [cx + X, YB], [cx - X, YB]];
    const m0 = cx - IN, m1 = cx + IN, bay = 2 * IN / BAYS, dM = -YM, wall = dM - DEEP;
    return [
      () => stone(() => {   // the middle: arches below, the colonnade above, the wall and its windows behind
        const mid = spread(m0, m1, BAYS);
        ground(b, { f, d: dM, s: mid, w: 2.1 }, m0, m1);
        b.with({ color: DOOR, mat: MAT.dark }, () => { for (const c of mid.slice(BAYS / 2 - 1, BAYS / 2 + 1)) b.rect(f, c - 0.95, c + 0.95, dM - 0.55, 0.2, 3.6); });
        b.with({ color: BASE }, () => { plate(b, m0, -dM, m1, -wall, FLOOR - 0.05); });
        tall(b, f, wall, mid, m0, m1, 2.3);
        b.with({ ao: 0.5 }, () => b.poly([at(f, m0, wall, CAP), at(f, m1, wall, CAP), at(f, m1, dM, CAP), at(f, m0, dM, CAP)]));
        for (let i = 1; i < BAYS; i++) b.column(f, m0 + i * bay, dM - R - 0.1, FLOOR, CAP, R, 18, LEAF);
        for (const e of [-1, 1]) { const g = face(e < 0 ? 90 : 270), dg = e < 0 ? m0 : -m1, s = e < 0 ? [YM, -wall] : [wall, -YM]; b.with({ mat: MAT.ashlar, ao: 0.7 }, () => b.rect(g, s[0], s[1], dg, FLOOR, CAP)); b.with({ mat: MAT.ashlar }, () => { const r = e < 0 ? [YS, YM] : [-YM, -YS]; b.rect(g, r[0], r[1], dg, FOOT, CAP); }); }
        for (let i = 0; i < BAYS; i++) b.balustrade(f, m0 + i * bay + R + 0.15, m0 + (i + 1) * bay - R - 0.15, dM - R, FLOOR, 1.0, 0.5);
      }),
      () => stone(() => { for (const e of [-1, 1]) pavilion(b, cx, e); }),
      () => stone(() => {   // the two sides and the back: half-columns, or flat pilasters, with a window in every bay
        for (const { f: g, s0, s1, d } of sides(cx - X, YS, cx + X, YB).slice(1)) {
          const side = g.dx !== 0, n = side ? 12 : 20, a = s0 + (side ? 6.2 : 5), c = s1 - (side ? 6.2 : 5), s = spread(a, c, n), step = (c - a) / n;
          ground(b, { f: g, d, s, w: 1.9 }, s0, s1); tall(b, g, d, s, s0, s1, 1.9);
          for (let i = 0; i <= n; i++) if (side) b.column(g, a + i * step, d + 0.12, FLOOR, CAP, R * 0.92, 14, LEAF); else b.pilaster(g, a + i * step, d, FLOOR, CAP, 1.0);
          for (const [p, q] of [[s0, a - 1.2], [c + 1.2, s1]]) b.box(g, p, q, d, d + 0.3, FLOOR, CAP);
        }
      }),
      () => stone(() => {   // the string course, the entablature, and the parapet with its balusters
        b.sweep(all, true, string(7.9, 1.1, 0.42));
        b.sweep(all, true, entablature(CAP, P.cornice, OUT));
        for (const { f: g, s0, s1, d } of sides(cx - X, YS, cx + X, YB).slice(1)) b.blocks(g, s0, s1, d + 0.2, 0.5, P.cornice - 1.15, P.cornice - 0.75, 0.9, 0.5);
        b.blocks(f, m0, m1, dM + 0.2, 0.5, P.cornice - 1.15, P.cornice - 0.75, 0.9, 0.5);
        b.with({ color: ROOF, mat: MAT.roof }, () => { plateWith(b, cx - X + 0.5, YM, cx + X - 0.5, YB, P.roof, []); for (const e of [-1, 1]) { const c = cx + e * P.wing[0]; plate(b, c - (X - P.wing[0]) + 0.3, YS, c + X - P.wing[0] - 0.3, YM, P.roof); } });
        const y1 = YB - 0.4, x = X - 0.7, h = P.parapet;
        for (const { f: g, s0, s1, d } of sides(cx - x, YM + 0.7, cx + x, y1)) {
          if (g.dy < 0) continue;
          b.box(g, s0, s1, d - 0.6, d, P.roof, h, { back: true });
        }
        // the front's: open balusters over the colonnade, solid blocks beside the pediments
        for (let i = 0; i < BAYS; i++) b.balustrade(f, m0 + i * bay + 0.55, m0 + (i + 1) * bay - 0.55, dM - 0.4, P.cornice + 0.55, h - P.cornice - 0.55, 0.5);
        b.box(f, m0, m1, dM - 0.8, dM - 0.1, P.roof, P.cornice + 0.55, { back: true });
        for (let i = 0; i <= BAYS; i++) b.box(f, m0 + i * bay - 0.55, m0 + i * bay + 0.55, dM - 0.75, dM - 0.05, P.cornice, h, { back: true });
        for (const e of [-1, 1]) for (const k of [-1, 1]) { const c = cx + e * P.wing[0] + k * (X - P.wing[0] - 1.7); b.box(f, c - 1.7, c + 1.7, -YS - 2.4, -YS - 0.15, P.roof, h + 0.2, { back: true }); }
      }),
      () => {   // the copper roofs, their front ends the pediments', and what stands on the roof
        for (const e of [-1, 1]) {
          const c = cx + e * P.wing[0], w = P.wing[1], z0 = P.wing[2], z1 = P.wing[3], a = YS + 0.4, y = YB - 0.2;
          b.with({ color: COPPER, mat: MAT.copper }, () => {
            for (const k of [-1, 1]) { const q: P3[] = [[c, a, z1], [c + k * w, a, z0], [c + k * w, y, z0], [c, y, z1]]; b.poly(k > 0 ? q : q.reverse()); }
            for (let t = a + 0.6; t < y; t += 2.0) for (const k of [-1, 1]) b.beam([c + k * w, t, z0 + 0.02], [c, t, z1 + 0.02], 0.12, 0.1, [k * 0.32, 0, 0.95]);
          });
          stone(() => { for (const k of [-1, 1]) { const g = face(k > 0 ? 90 : 270); b.rect(g, k > 0 ? a : -y, k > 0 ? y : -a, k > 0 ? c + w : -(c - w), P.roof, z0); } b.poly([[c + w, y, P.roof], [c - w, y, P.roof], [c - w, y, z0], [c, y, z1], [c + w, y, z0]]); });
        }
        for (const [x0, y0, x1, y1, z] of tops) { stone(() => mass(b, x0, y0, x1, y1, P.roof, z - 0.02, { top: false })); b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, z)); }
        for (const [x0, y0, x1, y1] of wells) { b.with({ color: [112, 108, 100], mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, P.roof + 0.03)); stone(() => { for (const { f: g, s0, s1, d } of sides(x0, y0, x1, y1)) b.box(g, s0, s1, d - 0.3, d, P.roof, P.roof + 0.7, { back: true }); }); }
      },
    ];
  };
}

const model = (id: string, T: { place: NearModel['place']; axis: number; tops: number[][]; wells: number[][] }, more: Partial<NearModel>): NearModel => {
  const cx = T.axis, x0 = cx - X + 0.5, x1 = cx + X - 0.5, clamp = (v: number, a: number, c: number) => Math.max(a, Math.min(c, v));
  return {
    id, place: T.place, square: [cx - 50, -21, cx + 50, 52], reach: 75, height: 34, stands: [cx, -19], near: 3600, make: 6500, steps: pair(cx, T.tops, T.wells),
    boxes: () => [[x0, YM + DEEP + 0.5, x1, YB - 0.5, P.roof - 0.5], ...[-1, 1].map(e => { const c = cx + e * P.wing[0], h = X - P.wing[0] - 0.4; return [c - h, YS + 1.9, c + h, YB - 0.6, P.parapet - 0.5]; }), [cx - IN, YM + 0.2, cx + IN, YM + DEEP, P.parapet - 0.6, CAP + 0.2], ...T.tops.map(([a, c, d, e, z]) => [a + 0.3, c + 0.3, d - 0.3, e - 0.3, z - 0.3])],
    ...more,
    ...(more.within ? { within: (x: number, y: number, h: number): P3 => [clamp(x, x0, x1), clamp(y, YM + DEEP + 0.6, YB - 0.6), Math.min(h, P.roof - 0.5)] } : {}),
  };
};
export const LOGAN_NEAR: NearModel[] = [
  model('central-library-near', spec.library, { roofs: 'parkway-central-library' }),
  model('family-court-near', { ...spec.court }, { within: (x, y, h) => [x, y, h], over: 8 }),
];
