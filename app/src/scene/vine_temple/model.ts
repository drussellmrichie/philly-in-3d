/**
 * The Philadelphia Pennsylvania Temple on Vine Street in detail, for the film (detail/film.ts): its measured body, end blocks,
 * and the stages of its two spires (vine_temple.json, from the City's 2025 LiDAR), dressed with the order, windows, and
 * gilded statue read from its sources and photographs (docs/design/landmarks.md, "Landmarks in detail"). The dressing is
 * illustrative.
 */
import spec from './vine_temple.json';
import { at, Builder, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { cornice, entablature, mass, plate, sides, string } from '../detail/order';

const STONE: RGB = [204, 206, 204], BASE: RGB = [194, 196, 195], ROOF: RGB = [160, 160, 158], GILT: RGB = [226, 182, 84], PANE: RGB = [104, 120, 132];
// Rule, from photographs (# heuristic): the walls behind the cornice's measured edge, the ground storey's top, the pilasters' cap
const OUT = 0.9, FLOOR = 6.4, CAP = 21.8, FOOT = -5, [HX, HY] = spec.half, E = spec.ends;
const BODY = [-HX + OUT, -HY + OUT, HX - OUT, HY - OUT], STEP = [E.step[0] + OUT, -E.step[2] + OUT, E.step[1] - OUT, E.step[2] - OUT], END = [E.block[0] + OUT, -E.block[2] + OUT, E.block[1] - OUT, E.block[2] - OUT];

const glass = (c: number, w: number, z0: number, z1: number, rise = 0, trim: Opening['trim'] = 'frame'): Opening => ({ c, w, z0, z1, rise, depth: 0.35, fill: 'glass', trim });
/** A wall in its two parts, the channelled ground storey and the ashlar over it, with their openings. */
function wall(b: Builder, f: Face, d: number, s0: number, s1: number, low: Opening[], high: Opening[]): void {
  b.with({ mat: MAT.ashlar, color: BASE }, () => { b.rect(f, s0, s1, d + 0.15, FOOT, 0.8); b.wall(f, d + 0.15, s0, s1, 0.8, FLOOR, low); });
  b.with({ mat: MAT.ashlar }, () => b.wall(f, d, s0, s1, FLOOR, CAP, high));
}
function order(b: Builder, f: Face, d: number, s: number, w = 1.15): void {
  b.pilaster(f, s, d, FLOOR + 0.6, CAP, w, 0.3);
  b.with({ mat: MAT.carved }, () => b.box(f, s - w * 0.62, s + w * 0.62, d, d + 0.5, CAP - 1.5, CAP - 0.02, { bottom: true, top: false }));
}
function long(b: Builder, f: Face, d: number, s0: number, s1: number): void {
  const bay = 3.75, mid = [-2, -1, 0, 1, 2].map(i => i * bay), corner = [-1, 1].map(e => e * (mid[4] + bay / 2 + (s1 - mid[4] - bay / 2) / 2 + 0.3));
  wall(b, f, d, s0, s1, [...mid.map(c => glass(c, 1.8, 1.0, 3.9, 0.9, 'arch')), ...corner.map(c => glass(c, 1.4, 1.0, 4.4))].sort((p, q) => p.c - q.c),
    []);
  // (windows one over another in a bay, each set in the wall's face)
  const pane = (c: number, w: number, z0: number, z1: number) => { b.with({ color: PANE, mat: MAT.plain }, () => b.rect(f, c - w / 2, c + w / 2, d + 0.03, z0, z1)); for (const e of [-1, 1]) b.box(f, c + e * (w / 2 + 0.12) - 0.12, c + e * (w / 2 + 0.12) + 0.12, d, d + 0.16, z0 - 0.2, z1 + 0.2); b.box(f, c - w / 2 - 0.35, c + w / 2 + 0.35, d, d + 0.28, z1 + 0.1, z1 + 0.42, { bottom: true }); b.box(f, c - w / 2 - 0.3, c + w / 2 + 0.3, d, d + 0.24, z0 - 0.35, z0 - 0.1, { bottom: true }); };
  for (const c of mid) { pane(c, 1.35, 7.6, 9.4); pane(c, 1.5, 11.0, 15.2); b.gable(f, d, c, 15.7, 2.5, 0.75, 0.35); b.roundel(f, d + 0.05, c, 19.2, 0.75, 0.22); }
  for (const c of corner) { pane(c, 1.25, 7.6, 9.6); pane(c, 1.4, 11.2, 15.0); pane(c, 1.25, 17.4, 19.4); }
  for (let i = 0; i <= 5; i++) order(b, f, d, (i - 2.5) * bay, 0.95);
}
function end(b: Builder, f: Face, d: number, s0: number, s1: number): void {
  const m = (s0 + s1) / 2, h = (s1 - s0) / 2;
  wall(b, f, d, s0, s1, [glass(m, 1.7, 1.0, 4.6)], [glass(m, 2.6, 10.6, 17.2, 1.3, 'arch')]);
  for (const e of [-1, 1]) for (const k of [0.62, 2.1]) order(b, f, d, m + e * (h - k), 1.05);
}

const oct = (r: number) => r / Math.cos(Math.PI / 8);
/** A spire: a square stage, a low octagon, a belfry of eight openings, a drum, and the spire, each under its cornice. */
function spire(b: Builder, [x, y, z1, z2, z3, z4, z5]: number[], statue: boolean): void {
  const h = 3.9, z0 = spec.roof - 0.2, sq: P2[] = [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]];
  b.with({ mat: MAT.ashlar }, () => mass(b, x - h, y - h, x + h, y + h, z0, z1 - 0.9));
  b.sweep(sq, true, cornice(z1 - 0.9, 0.9, 0.75)); plate(b, x - h, y - h, x + h, y + h, z1 + 0.1);
  for (const { f, s0, s1, d } of sides(x - h, y - h, x + h, y + h)) { for (const s of [s0 + 0.55, s0 + 1.6, s1 - 1.6, s1 - 0.55]) b.pilaster(f, s, d, z0 + 0.8, z1 - 0.9, 0.7, 0.2); b.box(f, (s0 + s1) / 2 - 1.3, (s0 + s1) / 2 + 1.3, d, d + 0.12, z0 + 1.6, z1 - 1.9, { bottom: true }); }
  const t = Math.PI / 8;
  b.stack(x, y, 8, [[oct(3.7), z1], [oct(3.55), z1 + 0.5], [oct(3.45), z2 - 0.8], [oct(3.7), z2 - 0.6], [oct(4.05), z2 - 0.2], [oct(4.05), z2], [oct(2.7), z2 + 0.12]], t);
  // the belfry: a dark core behind eight piers
  b.with({ color: PANE, mat: MAT.plain }, () => b.stack(x, y, 8, [[oct(2.15), z2], [oct(2.15), z3 - 0.9]], t));
  b.with({}, () => b.stack(x, y, 8, [[oct(2.7), z2], [oct(2.7), z2 + 1.1], [oct(2.2), z2 + 1.15]], t));
  for (let i = 0; i < 8; i++) { const a = t + i * Math.PI / 4, r = oct(2.45); b.lathe(x + r * Math.cos(a), y + r * Math.sin(a), [[0.42, z2 + 1.0], [0.36, z2 + 1.4], [0.34, z3 - 1.3], [0.46, z3 - 0.9]], 8); }
  b.stack(x, y, 8, [[oct(2.1), z3 - 1.0], [oct(2.75), z3 - 0.95], [oct(2.8), z3 - 0.5], [oct(3.2), z3 - 0.2], [oct(3.2), z3], [oct(1.9), z3 + 0.15], [oct(1.7), z3 + 0.6], [oct(1.65), z4 - 0.7], [oct(1.95), z4 - 0.35], [oct(1.95), z4 - 0.1], [oct(1.25), z4]], t);
  b.stack(x, y, 8, [[oct(1.25), z4], [oct(0.98), z4 + 0.7], [oct(0.26), z5 - 0.3], [oct(0.4), z5 - 0.15], [oct(0.12), z5]], t);
  if (!statue) { b.lathe(x, y, [[0.24, z5 - 0.05], [0.3, z5 + 0.25], [0.06, z5 + 0.6], [0.001, z5 + 1.8]], 8); return; }
  // the statue, gilded: a robed figure on a ball, facing east, a trumpet raised
  const k = (spec.top - z5) / 6.4, p = (u: number, v: number, w: number): P3 => [x + u * k, y + v * k, z5 + w * k];
  b.with({ color: GILT }, () => {
    b.lathe(x, y, [[0.1, z5 - 0.1], [0.45 * k, z5 + 0.4 * k], [0.12, z5 + 0.85 * k], [0.62 * k, z5 + 0.95 * k], [0.46 * k, z5 + 2.6 * k], [0.55 * k, z5 + 4.3 * k], [0.18 * k, z5 + 4.9 * k]], 10, [1, 1], 0, true);
    b.lathe(x, y, [[0.14 * k, z5 + 4.85 * k], [0.34 * k, z5 + 5.2 * k], [0.3 * k, z5 + 5.6 * k], [0.001, z5 + 5.85 * k]], 9, [1, 1], 0, true);
    b.limb([[...p(0, -0.5, 4.4), 0.2 * k], [...p(0.6, -0.55, 4.7), 0.16 * k], [...p(0.9, -0.15, 5.3), 0.11 * k]], 6); b.limb([[...p(0, 0.5, 4.4), 0.2 * k], [...p(0.1, 0.7, 3.6), 0.15 * k], [...p(0.4, 0.55, 3.1), 0.1 * k]], 6);
    b.limb([[...p(0.36, 0, 5.35), 0.05 * k], [...p(1.7, -0.1, 5.95), 0.07 * k], [...p(2.05, -0.12, 6.25), 0.2 * k]], 6);
  });
}

export const TEMPLE_NEAR: NearModel = {
  id: 'vine-temple-near', place: spec.place as NearModel['place'], square: [-28, -14, 31, 14], reach: 45, height: 66, stands: [0, -15], near: 3600, make: 6500, over: 8,
  within: (x, y, h) => [Math.max(BODY[0] + 1.2, Math.min(BODY[2] - 1.2, x)), Math.max(BODY[1] + 1.2, Math.min(BODY[3] - 1.2, y)), Math.min(h, spec.roof - 5)],
  boxes: () => [[BODY[0] + 0.5, BODY[1] + 0.5, BODY[2] - 0.5, BODY[3] - 0.5, spec.parapet - 0.6], [END[0] + 0.5, END[1] + 0.5, END[2] - 0.5, END[3] - 0.5, spec.parapet - 0.6], ...spec.spires.flatMap(([x, y, z1, z2, z3]) => [[x - 3.5, y - 3.5, x + 3.5, y + 3.5, z1 - 0.5], [x - 2.3, y - 2.3, x + 2.3, y + 2.3, z3 - 0.4, z2 - 0.5]])],
  steps: b => {
    const stone = (g: () => void) => b.with({ color: STONE }, g), roofs = [BODY, STEP, END];
    // the plan's outline with its steps, for the courses that run all round
    const [X0, Y0, X1, Y1] = BODY, ring: P2[] = [[X0, Y0], [X1, Y0], [X1, STEP[1]], [STEP[2], STEP[1]], [STEP[2], END[1]], [END[2], END[1]], [END[2], END[3]], [STEP[2], END[3]], [STEP[2], STEP[3]], [X1, STEP[3]], [X1, Y1], [X0, Y1], [X0, STEP[3]], [STEP[0], STEP[3]], [STEP[0], END[3]], [END[0], END[3]], [END[0], END[1]], [STEP[0], END[1]], [STEP[0], STEP[1]], [X0, STEP[1]]];
    return [
      () => stone(() => {
        const [s, e, n, w] = sides(...BODY as [number, number, number, number]), [es, ee, en, ew] = sides(...END as [number, number, number, number]);
        long(b, s.f, s.d, s.s0, s.s1); long(b, n.f, n.d, n.s0, n.s1);
        for (const q of [e, w]) { wall(b, q.f, q.d, q.s0, q.s1, [], [q.s0, q.s1].map((v, i) => glass(v + (i ? -2.6 : 2.6), 1.2, 11.2, 15))); }
        end(b, ee.f, ee.d, ee.s0, ee.s1); end(b, ew.f, ew.d, ew.s0, ew.s1);
        for (const q of [es, en]) wall(b, q.f, q.d, q.s0, q.s1, [], []);
        for (const q of sides(...STEP as [number, number, number, number])) wall(b, q.f, q.d, q.s0, q.s1, [], []);
      }),
      () => stone(() => {
        b.sweep(ring, true, string(FLOOR - 0.1, 0.8, 0.4)); b.sweep(ring, true, entablature(CAP, spec.cornice, OUT));
        for (const [x0, y0, x1, y1] of roofs) b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, spec.roof + (x0 === X0 ? 0 : x0 === STEP[0] ? 0.02 : 0.04)));
        // the parapet, open balusters between solid blocks along the body
        for (const [x0, y0, x1, y1] of [BODY, END]) for (const { f, s0, s1, d } of sides(x0 + 0.35, y0 + 0.35, x1 - 0.35, y1 - 0.35)) {
          const n = Math.max(1, Math.round((s1 - s0) / 5)), l = (s1 - s0) / n;
          for (let i = 0; i <= n; i++) b.box(f, Math.max(s0, s0 + i * l - 0.7), Math.min(s1, s0 + i * l + 0.7), d - 0.55, d, spec.roof, spec.parapet, { back: true });
          for (let i = 0; i < n; i++) { b.box(f, s0 + i * l + 0.7, s0 + (i + 1) * l - 0.7, d - 0.5, d - 0.05, spec.roof, spec.roof + 0.7, { back: true }); b.balustrade(f, s0 + i * l + 0.7, s0 + (i + 1) * l - 0.7, d - 0.28, spec.roof + 0.7, spec.parapet - spec.roof - 0.7, 0.55); }
        }
        for (const q of sides(...END as [number, number, number, number])) b.blocks(q.f, q.s0, q.s1, q.d + 0.2, 0.42, spec.cornice - 1.1, spec.cornice - 0.72, 0.8, 0.5);
        for (const q of [0, 2].map(i => sides(...BODY as [number, number, number, number])[i])) b.blocks(q.f, q.s0, q.s1, q.d + 0.2, 0.42, spec.cornice - 1.1, spec.cornice - 0.72, 0.8, 0.5);
      }),
      () => stone(() => spec.spires.forEach((q, i) => spire(b, q, i === 1))),
    ];
  },
};
