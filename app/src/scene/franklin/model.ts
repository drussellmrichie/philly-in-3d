/**
 * Franklin Field in detail (detail/near.ts), in place of its bands of roof height: the two tiers of its horseshoe and its
 * outer wall as measured (franklin.json, from the City's 2025 LiDAR), and the wall's arcades, stone strips, battlements, and
 * flagpoles from photographs (docs/design/landmarks.md, "Stadiums in detail"). The dressing is illustrative.
 */
import spec from './franklin.json';
import { at, MAT, type Builder, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { run } from '../detail/order';
import { STADIUM_SHADER } from '../stadiums/seat_shader';
import { bar, block, deck, gridiron, lawn, pane, strip, type Plan } from '../stadiums/kit';

const plan = spec as unknown as Plan & { wall: number[][] };
const D = (n: string) => plan.decks.find(d => d.name === n)!;
// Colours by eye from photographs (# heuristic): brown brick, pale cast stone, bare metal benches, a red track on a blue ground
const BRICK: RGB = [156, 116, 86], STONE: RGB = [206, 192, 162], BENCH: RGB = [192, 197, 202], CONCRETE: RGB = [186, 180, 168], TRACK: RGB = [166, 78, 62], ROUND: RGB = [52, 74, 118], NAVY: RGB = [28, 44, 92];
const FOOT = -14.5;    // the wall runs down past the lowest ground drawn beside it, at the river's end

/** A length of the outer wall: tall arches below, a pair of small ones over each, stone strips between every other bay, a
 *  string course, and the battlements. The bays' and arches' sizes are by eye from photographs (# heuristic). */
function arcade(b: Builder, a: number[], c: number[], bays: boolean): void {
  const { f, l } = run([a[0], a[1]], [c[0], c[1]]), top = Math.min(a[2], c[2]) - 0.9, n = Math.max(1, Math.round(l / 10.4)), w = l / n, low: Opening[] = [], high: Opening[] = [];
  if (bays) for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * w, r = Math.min(7, w * 0.68);
    low.push({ c: s, w: r, z0: FOOT, z1: 4.4, rise: r / 2, depth: 2.2, fill: 'dark' });
    for (const e of [-1, 1]) high.push({ c: s + e * w * 0.21, w: Math.min(2.7, w * 0.27), z0: 12.6, z1: 15.4, rise: Math.min(1.35, w * 0.135), depth: 1.2, fill: 'dark' });
  }
  b.with({ color: BRICK, mat: MAT.brick }, () => {
    b.wall(f, 0, 0, l, FOOT, 10.6, low); b.wall(f, 0, 0, l, 10.6, top, high);
    b.rect({ ...f, sx: -f.sx, sy: -f.sy, dx: -f.dx, dy: -f.dy }, -l, 0, 0.5, top - 3, top);
    const k = Math.max(1, Math.round(l / 1.7)), p = l / k;
    for (let i = 0; i < k; i++) b.box(f, i * p, i * p + p * 0.62, -0.5, 0.12, top, top + 0.9, { back: true });
    b.box(f, 0, l, -0.5, 0.12, top - 1.1, top, { bottom: true });
  });
  b.with({ color: STONE, mat: MAT.plain, ledge: [0, 0] }, () => {
    b.box(f, 0, l, 0, 0.14, 12.0, 12.35, { bottom: true }); b.box(f, 0, l, 0, 0.12, top - 1.4, top - 1.1, { bottom: true });
    if (!bays) return;
    for (const o of high) b.box(f, o.c - o.w / 2 - 0.1, o.c + o.w / 2 + 0.1, -1, -0.5, 13.1, 13.9, { back: true });
    for (let i = 0; i <= n; i += 2) if (n > 2 || i === 0) { const s = Math.max(0.6, Math.min(l - 0.6, i * w)); for (let z = -2; z < 12; z += 0.9) b.box(f, s - 0.5, s + 0.5, 0, 0.16, z, z + 0.72, { bottom: true }); b.box(f, s - 0.55, s + 0.55, 0, 0.16, 13.4, 15.6, { bottom: true }); }
  });
  b.with({ color: [226, 226, 222], mat: MAT.plain, ledge: [0, 0] }, () => { const k = Math.max(1, Math.round(l / 11)); for (let i = 0; i < k; i++) { const s = (i + 0.5) * l / k; bar(b, at(f, s, 0.5, top - 3.4), at(f, s, 0.5, top + 8.5), 0.2); } });
}
/** The track's outline at a distance from the middle of its bends, about the field's middle. */
const CX = -12.5, HALF = 36, oval = (r: number, n = 24): P2[] => [1, -1].flatMap(e => Array.from({ length: n + 1 }, (_, i) => { const t = -Math.PI / 2 + Math.PI * i / n; return [CX + e * (HALF + r * Math.cos(t)), e * r * Math.sin(t)] as P2; }));

export const FRANKLIN_NEAR: NearModel = {
  id: 'franklin-field', place: spec.place, square: [-98, -78, 116, 78], reach: 110, height: 42, near: 4200, make: 6500, stands: [0, 0], clear: 0.25, over: 0.5, extra: STADIUM_SHADER,
  sunk: true,
  boxes: () => [
    [-95, 66, 69, 72, 24], [-95, 61, 67, 66, 19], [-95, -72, 69, -66, 24], [-95, -66, 67, -61, 19], [-37, 68, 22, 72, 30],
    [92, -14, 97, 14, 26], [88, 14, 94, 26, 26], [84, 26, 90, 40, 25], [79, 40, 86, 50, 25], [74, 50, 80, 58, 23], [88, -26, 94, -14, 26], [84, -40, 90, -26, 25], [79, -50, 86, -40, 25], [74, -58, 80, -50, 23],
  ],
  steps: b => [
    () => {
      const inner = D('lower').front;
      lawn(b, inner, 0, ROUND); lawn(b, oval(45), 0.1, TRACK); lawn(b, oval(36.5), 0.2, [84, 124, 60]);
      b.with({ color: [214, 176, 164], mat: MAT.plain, ledge: [0, 0] }, () => {
        for (let k = 0; k <= 8; k += 2) { const r = 36.6 + k * 1.05, p = oval(r - 0.07), q = oval(r + 0.07); p.forEach((_, i) => { const j = (i + 1) % p.length; b.poly([[p[i][0], p[i][1], 0.24], [q[i][0], q[i][1], 0.24], [q[j][0], q[j][1], 0.24], [p[j][0], p[j][1], 0.24]]); }); }
      });
      gridiron(b, CX, 0, 0.34, NAVY, ['PENN', 'PENN'], { turn: true });
    },
    () => {
      deck(b, D('lower'), { seat: BENCH, foot: -1, wall: BRICK, wallMat: MAT.brick, rail: 1.0, rim: 0.2, shade: 0.5, sect: 10, ends: -1, gang: [0.45, 2] });
      deck(b, D('upper'), { seat: BENCH, foot: 12.9, wall: CONCRETE, rail: 1.0, rim: 0.6, shade: 0.06, sect: 10, ends: 12.9, gang: [0.42, 2], behind: 18.5 });
      // between the tiers: the shaded gangway behind the lower one, and the underside of the upper
      const lo = D('lower').back, hi = D('upper').front;
      b.with({ color: [74, 68, 62], mat: MAT.plain, ledge: [0, 0], ao: 0.5 }, () => {
        for (let i = 0; i + 1 < lo.length; i++) for (const e of [-1, 1]) strip(b, [lo[i][0], lo[i][1], 13.2], [lo[i + 1][0], lo[i + 1][1], 13.2], 1, 0, e);
        for (let i = 0; i + 1 < hi.length; i++) { const p = hi[i], q = hi[i + 1], back = (v: number[]): P3 => { const d = Math.hypot(v[0] - Math.min(54, Math.max(-95, v[0])), v[1]) || 1, m = Math.min(54, Math.max(-95, v[0])); return [v[0] + (v[0] - m) / d * 9, v[1] + v[1] / d * 9, 12.9]; }; b.poly([[p[0], p[1], 12.9], [q[0], q[1], 12.9], back(q), back(p)]); b.poly([back(p), back(q), [q[0], q[1], 12.9], [p[0], p[1], 12.9]]); }
      });
    },
    () => {
      const w = plan.wall;
      for (let i = 0; i + 1 < w.length; i++) arcade(b, w[i + 1], w[i], Math.hypot(w[i + 1][0] - w[i][0], w[i + 1][1] - w[i][1]) > 9);
      // the two ends at Weightman Hall: brick under the rake of the seats
      b.with({ color: BRICK, mat: MAT.brick, ledge: [0, 0] }, () => { for (const e of [1, -1]) { const p: P3[] = [[-95.3, e * 72.2, FOOT], [-95.3, e * 54, FOOT], [-95.3, e * 54, 15], [-95.3, e * 71, 25.6], [-95.3, e * 72.2, 25.6]]; b.poly(e > 0 ? p : [...p].reverse()); b.poly(e > 0 ? [...p].reverse() : p); strip(b, [-95.3, e * 54, 14.2], [-92, e * 54, 14.2], FOOT, 0, e); } });
    },
    () => b.with({ color: BRICK, mat: MAT.brick }, () => {
      const m = plan.masses[0];
      block(b, m, { roof: CONCRETE, lip: 0.3, wall: (f, l) => { b.rect(f, 0, l, 0, m.z0!, m.z); if (f.dy < -0.5) { const n = Math.round(l / 3); for (let i = 0; i < n; i++) pane(b, f, i * l / n + 0.15, (i + 1) * l / n - 0.15, 0.06, 26.4, 29.4); } } });
    }),
  ],
};
