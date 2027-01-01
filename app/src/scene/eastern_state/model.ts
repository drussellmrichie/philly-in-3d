/**
 * Eastern State Penitentiary's front on Fairmount Avenue in detail (detail/near.ts): the gatehouse with its two square towers
 * and the octagonal one behind the gate, and the wall round the prison with its corner towers. The cellblocks inside stay the
 * landmark's measured blocks. Plans and heights are read from the City's 2025 LiDAR roof grid (eastern_state.json); the
 * battlements, lancets, and buttresses from photographs. The dressing is illustrative (docs/design/landmarks.md,
 * "Landmarks in detail"). The wall's four sides are four models, since a model stands for the blocks in one rectangle; the two at the sides bring the front's corner towers.
 */
import spec from './eastern_state.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { gothic, head } from '../detail/gothic_parts';
import type { NearModel } from '../detail/near';
import { mass, plate, run, sides } from '../detail/order';

const STONE: RGB = [150, 145, 135], PALE: RGB = [172, 165, 150], CAP: RGB = [116, 112, 106], ROOF: RGB = [84, 84, 86], GREEN: RGB = [128, 160, 146], PORCH: RGB = [158, 152, 142];
const [X0, Y0, X1, Y1, RZ, PZ] = spec.range, T = spec.towers, TZ = spec.tower_top, [OX, OY, OH, OZ] = spec.octagon, [GX0, GY, GX1, GZ] = spec.porch;
const [WX0, WY0, WX1, WY1, WT] = spec.wall, [WZ0, WZ1] = spec.wall_top, C = OX;
// Rule, by eye from the photographs scaled to the measured tops (# heuristic): the base course, the corbels under the towers'
// battlements, the sizes of the merlons, and every opening
const FOOT = -9, BASE = 2.4, CORB = TZ - 4.4, OUT = 0.55, f0 = face(0);

/** A battlement along a run of a face: a parapet, merlons from end to end, and a coping on each. */
function crenels(b: Builder, f: Face, s0: number, s1: number, d: number, t: number, z0: number, z1: number, m = 1.9, g = 0.85): void {
  const n = Math.max(2, Math.round((s1 - s0 + g) / (m + g))), k = (s1 - s0 - g * (n - 1)) / n, zs = z1 - 1.15;
  b.with({ mat: MAT.ashlar, ledge: [0, 0] }, () => b.box(f, s0, s1, d - t, d, z0, zs, { back: true }));
  for (let i = 0; i < n; i++) {
    const a = s0 + i * (k + g), e = a + k; b.with({ mat: MAT.ashlar, ledge: [0, 0] }, () => b.box(f, a, e, d - t, d, zs, z1 - 0.28, { back: true, top: false }));
    b.with({ color: CAP, mat: MAT.plain }, () => b.box(f, a - 0.09, e + 0.09, d - t - 0.09, d + 0.12, z1 - 0.28, z1, { back: true, bottom: true, ti: 0.07 }));
    if (i + 1 < n) b.with({ color: CAP, mat: MAT.plain }, () => b.box(f, e, e + g, d - t - 0.06, d + 0.1, zs - 0.02, zs + 0.14, { back: true, bottom: true }));
  }
}
/** The row of pointed corbel arches that carries a battlement `out` beyond its wall. */
function corbels(b: Builder, f: Face, s0: number, s1: number, d: number, out: number, z0: number, z1: number, n: number): void {
  const p = (s1 - s0) / n, w = p * 0.66;
  gothic(b, f, d + out, s0, s1, z0, z1, Array.from({ length: n }, (_, i) => ({ c: s0 + (i + 0.5) * p, w, z0, z1: z0 + 0.45, rise: Math.max(w * 0.75, 0.6), depth: out, fill: 'open' as const })));
}
/** A course of stone that stands out from a wall, with a sloping top. */
const course = (b: Builder, path: P2[], closed: boolean, z: number, out = 0.16): void => b.with({ color: CAP, mat: MAT.plain }, () => b.sweep(path, closed, [[0, z - 0.2], [out, z - 0.14], [out, z + 0.06], [0, z + 0.26]]));
const lancet = (c: number, w: number, z0: number, z1: number, fill: Opening['fill'] = 'glass'): Opening => ({ c, w, z0, z1, rise: w * 1.05, depth: 0.5, fill });

/** The range between the towers, with three lancets on each side of the gate, and its plain back. */
function range(b: Builder): void {
  const d = -Y0, in0 = C - 5.7, in1 = C + 5.7, set = (a: number, e: number) => [0.22, 0.5, 0.78].map(t => lancet(a + (e - a) * t, 1.05, 3.5, 8.2));
  b.with({ mat: MAT.ashlar, ledge: [PZ - 1.9, 0.3] }, () => { gothic(b, f0, d, X0, in0, BASE, PZ - 1.9, set(X0, in0)); gothic(b, f0, d, in1, X1, BASE, PZ - 1.9, set(in1, X1)); });
  b.with({ mat: MAT.ashlar }, () => b.rect(f0, X0, X1, d + 0.2, FOOT, BASE)); course(b, [[X0, Y0 - 0.02], [X1, Y0 - 0.02]], false, BASE, 0.28); course(b, [[X0, Y0], [X1, Y0]], false, PZ - 1.9, 0.22);
  crenels(b, f0, X0, X1, d, 0.8, PZ - 1.9, PZ, 2.5, 0.8);
  b.with({ color: ROOF, mat: MAT.roof }, () => b.poly([[X0, Y0 + 0.5, RZ + 0.4], [X1, Y0 + 0.5, RZ + 0.4], [X1, Y1, RZ - 0.5], [X0, Y1, RZ - 0.5]]));
  const w = (c: number, z: number): Opening => ({ c, w: 0.95, z0: z, z1: z + 1.9, depth: 0.35, fill: 'glass' }), f = face(180);
  for (const [a, e] of [[-X1, -C - OH], [-C + OH, -X0]]) b.with({ mat: MAT.ashlar, ledge: [RZ - 0.5, 0.3] }, () => b.wall(f, Y1, a, e, FOOT, RZ - 0.5, [0.2, 0.5, 0.8].map(t => w(a + (e - a) * t, 6.4))));
  // the gate: a buttress with a steep gable on each side, and between them a sunk panel with the arch over the way in
  for (const e of [-1, 1]) { const s = C + e * 5.0; b.with({ mat: MAT.ashlar }, () => { b.box(f0, s - 0.75, s + 0.75, d - 0.3, d + 1.5, FOOT, 9.6, { top: false }); b.box(f0, s - 0.6, s + 0.6, d - 0.3, d + 1.2, 9.6, 11.2, { top: false });
    b.extrude(f0, [[s - 0.6, 11.2], [s + 0.6, 11.2], [s, 13.6]], d - 0.6, d + 1.2); }); b.with({ color: CAP, mat: MAT.plain }, () => { b.box(f0, s - 0.85, s + 0.85, d - 0.1, d + 1.62, 9.45, 9.7, { bottom: true, ti: 0.1 }); for (const k of [-1, 1]) b.beam([...at(f0, s + k * 0.68, d + 0.3, 11.1)] as P3, [...at(f0, s, d + 0.3, 13.72)] as P3, 1.95, 0.12, [k * 0.9, 0, 0.42]); }); }
  b.with({ mat: MAT.ashlar, ledge: [PZ - 1.9, 0.7] }, () => { b.rect(f0, in0, C - 4.25, d, BASE, PZ - 1.9); b.rect(f0, C + 4.25, in1, d, BASE, PZ - 1.9); b.rect(f0, C - 4.25, C + 4.25, d, 10.0, PZ - 1.9); });
  b.with({ mat: MAT.ashlar, ao: 0.85, ledge: [10, 0.6] }, () => b.wall(f0, d - 0.6, C - 4.25, C + 4.25, BASE, 10.0, [{ c: C, w: 4.6, z0: BASE + 0.1, z1: 6.9, rise: 1.9, depth: 0.3, fill: 'glass', trim: 'arch' }]));
  b.with({ mat: MAT.ashlar, ao: 0.7 }, () => { b.rect(face(90), -d, 0.6 - d, C - 4.25, BASE, 10.0); b.rect(face(270), d - 0.6, d, -C - 4.25, BASE, 10.0); });   // the panel's sides
  b.box(f0, C - 4.4, C + 4.4, d - 0.6, d + 0.18, 9.95, 10.2, { bottom: true });
}
/** The porch before the gate, in rougher stone: a wide way in and a small one. */
function porch(b: Builder): void {
  const dark = (c: number, w: number, z: number): Opening => ({ c, w, z0: 0.02, z1: z, depth: 0.9, fill: 'dark' });
  b.with({ color: PORCH, mat: MAT.ashlar }, () => {
    b.wall(f0, -GY, GX0, GX1, FOOT, GZ - 0.25, [dark(C - 0.7, 2.7, 4.2), dark(C + 2.7, 1.1, 2.4)]);
    for (const [f, s0, s1, d] of [[face(90), GY, Y0, GX1], [face(270), -Y0, -GY, -GX0]] as [Face, number, number, number][]) b.rect(f, s0, s1, d, FOOT, GZ - 0.25);
    b.with({ mat: MAT.plain }, () => { b.box(f0, C - 2.4, C + 1.0, -GY, -GY + 0.12, 4.2, 4.6, { bottom: true }); b.box(f0, C + 2.0, C + 3.4, -GY, -GY + 0.12, 2.4, 2.7, { bottom: true }); });
  });
  b.with({ color: CAP, mat: MAT.plain }, () => { mass(b, GX0 - 0.12, GY - 0.12, GX1 + 0.12, Y0 + 0.2, GZ - 0.25, GZ, { bottom: true }); });
  b.with({ color: [214, 208, 194], mat: MAT.louver }, () => { for (const s of [C - 3.6, C + 2.7]) b.box(f0, s - 0.38, s + 0.38, -GY, -GY + 0.08, 4.9, 5.5); });
}
/** A square tower: three lancets under a square hood, slits over them, and a battlement on pointed corbels. */
function tower(b: Builder, [x0, y0, x1, y1]: number[]): void {
  const c = (x0 + x1) / 2, top = TZ - 2.6;
  for (const [i, { f, s0, s1, d }] of sides(x0, y0, x1, y1).entries()) {
    const m = (s0 + s1) / 2, rear = i === 2, win = (k: number, z: number): Opening => ({ c: m + k * 1.7 - 1.6, w: 1.0, z0: z, z1: z + 1.9, depth: 0.35, fill: 'glass' });
    b.with({ mat: MAT.ashlar, ledge: rear ? [top, 0.3] : [0, 0] }, () => {
      if (i === 0) gothic(b, f, d, s0, s1, BASE, top, [-1.45, 0, 1.45].map(k => lancet(m + k, 0.85, 3.4, 8.0)));
      else if (rear) { b.rect(f, s0, s1, d, FOOT, 5); b.wall(f, d, s0, s1, 5, 9.2, [win(-1, 6.2), win(0, 6.2), win(1, 6.2)]); b.wall(f, d, s0, s1, 9.2, top, [win(-1, 10.2), win(0, 10.2), win(1, 10.2)]); }
      else b.rect(f, s0, s1, d, BASE, top);
      if (!rear) b.rect(f, s0 - 0.22, s1 + (i === 1 ? 0 : 0.22), d + 0.22, FOOT, BASE);
    });
    if (rear) { b.with({ color: CAP, mat: MAT.plain }, () => b.box(f, s0, s1, d - 0.1, d + 0.3, top - 0.2, top + 0.05, { bottom: true })); continue; }
    if (i === 0) {
      b.with({ color: CAP, mat: MAT.plain }, () => { b.box(f, m - 2.6, m + 2.6, d, d + 0.3, 9.5, 9.85, { bottom: true }); for (const e of [-1, 1]) { b.box(f, m + e * 2.45 - 0.17, m + e * 2.45 + 0.17, d, d + 0.3, 7.9, 9.5, { bottom: true, top: false }); b.box(f, m + e * 2.6 - 0.32, m + e * 2.6 + 0.32, d, d + 0.34, 7.7, 7.95, { bottom: true }); } });
      b.with({ mat: MAT.dark, color: [44, 42, 40], ledge: [0, 0] }, () => { for (const k of [-1.1, 0, 1.1]) b.rect(f, m + k - 0.09, m + k + 0.09, d + 0.02, 10.5, 11.9); });
    }
    const a0 = s0 - OUT, a1 = s1 + OUT, n = i === 0 ? 8 : 7;
    b.with({ mat: MAT.ashlar, ao: 0.92, ledge: [0, 0] }, () => { corbels(b, f, a0, a1, d, OUT, CORB, CORB + 1.65, n); b.poly([at(f, a0, d + OUT, CORB + 1.65), at(f, a1, d + OUT, CORB + 1.65), at(f, a1, d, CORB + 1.65), at(f, a0, d, CORB + 1.65)].reverse()); });
    b.with({ ao: 0.6, mat: MAT.ashlar }, () => b.rect(f, s0, s1, d + 0.03, CORB, CORB + 1.65));
    crenels(b, f, i === 1 ? a0 + 0.9 : a0, i === 3 ? a1 - 0.9 : a1, d + OUT, 0.9, CORB + 1.65, TZ, 1.65, 0.8);
  }
  course(b, [[x0, y1], [x0, y0], [x1, y0], [x1, y1]], false, BASE, 0.3);
  b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0 - 0.2, y0 - 0.2, x1 + 0.2, y1, top)); void c;
}
/** An eight-sided tower: its shaft, a lancet in some of its faces, and a battlement that stands out, its merlons on the corners. */
function eight(b: Builder, cx: number, cy: number, h: number, foot: number, top: number, turn: number, lancets: (i: number) => Opening | null, roof: RGB, flare = 0): void {
  const k = Math.tan(Math.PI / 8), neck = top - 3.6, out = h * 0.13;
  for (let i = 0; i < 8; i++) {
    const f = face(i * 45 + turn, cx, cy), l = h * k, o = lancets(i), L = (h + out) * k;
    b.with({ mat: MAT.ashlar, ledge: [0, 0] }, () => { o ? gothic(b, f, h, -l, l, foot, neck, [o]) : b.rect(f, -l, l, h, foot, neck);
      b.poly([at(f, -l, h, neck), at(f, l, h, neck), at(f, L, h + out, neck + 1.1), at(f, -L, h + out, neck + 1.1)]); b.rect(f, -L, L, h + out, neck + 1.1, top - 1.2);
      if (flare) b.poly([at(f, -(h + flare) * k, h + flare, foot), at(f, (h + flare) * k, h + flare, foot), at(f, l, h, 3.2), at(f, -l, h, 3.2)]);
      // the parapet's inner face and top, and a half merlon at each end
      const q = h + out - 0.7, Q = q * k; b.with({ ao: 0.8 }, () => b.poly([at(f, Q, q, top - 2.2), at(f, -Q, q, top - 2.2), at(f, -Q, q, top - 1.2), at(f, Q, q, top - 1.2)])); b.poly([at(f, -L, h + out, top - 1.2), at(f, L, h + out, top - 1.2), at(f, Q, q, top - 1.2), at(f, -Q, q, top - 1.2)]);
      const g = Math.min(0.5, L * 0.3);
      for (const e of [-1, 1]) {
        const quad = (z: number, r = 0): P3[] => [at(f, e * (g - r), h + out + r, z), at(f, e * (L + r * k), h + out + r, z), at(f, e * (Q - r * k), q - r, z), at(f, e * (g - r), q - r, z)], ring = (z0: number, z1: number, r: number) => { const u = quad(z0, r), v = quad(z1, r); for (let j = 0; j < 4; j++) { if (j === 1) continue; const n = (j + 1) % 4, p = [u[j], u[n], v[n], v[j]]; b.poly(e > 0 ? p : p.reverse()); } b.poly(e > 0 ? v : v.slice().reverse()); if (r) b.poly(e > 0 ? u.slice().reverse() : u); };
        ring(top - 1.2, top - 0.26, 0); b.with({ color: CAP, mat: MAT.plain }, () => ring(top - 0.26, top, 0.1));
      }
    });
    b.with({ color: CAP, mat: MAT.plain }, () => b.box(f, -L - 0.03, L + 0.03, h + out - 0.05, h + out + 0.1, neck + 1.0, neck + 1.22, { bottom: true }));
    b.with({ color: roof, mat: MAT.roof }, () => b.poly([at(f, -L, h + out - 0.4, top - 2.1), at(f, L, h + out - 0.4, top - 2.1), [cx, cy, top - 1.7]]));
  }
}
/** The low buildings behind the gatehouse, plain. */
function rear(b: Builder): void {
  for (const [x0, y0, x1, y1, z] of spec.rear) { b.with({ mat: MAT.ashlar, color: PALE }, () => mass(b, x0, y0, x1, y1, FOOT, z, { top: false })); b.with({ color: [176, 174, 168], mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, z)); }
}
/** One side of the great wall, from one point to another with its outside on the right: its base, slits, and coping. */
function wall(b: Builder, p: P2, q: P2, z0: number, z1: number, slits: boolean): void {
  const { f, l } = run(p, q), top = (s: number) => z0 + (z1 - z0) * s / l, t = WT, n = Math.round(l / 9.5), lift = (s: number) => top(s) - WZ0;
  b.with({ color: PALE, mat: MAT.ashlar }, () => {
    b.poly([at(f, 0, 0, FOOT), at(f, l, 0, FOOT), at(f, l, 0, z1), at(f, 0, 0, z0)]); b.poly([at(f, l, -t, FOOT), at(f, 0, -t, FOOT), at(f, 0, -t, z0), at(f, l, -t, z1)]);
    b.poly([at(f, 0, 0.18, FOOT), at(f, l, 0.18, FOOT), at(f, l, 0.18, BASE + lift(l)), at(f, 0, 0.18, BASE + lift(0))]);
  });
  const strip = (d0: number, d1: number, u: number, h: number, h1 = h) => { const c = (s: number, d: number, z: number) => at(f, s, d, top(s) + z);
    b.poly([c(0, d1, u), c(l, d1, u), c(l, d1, u + h), c(0, d1, u + h)]); b.poly([c(l, d0, u), c(0, d0, u), c(0, d0, u + h1), c(l, d0, u + h1)]); b.poly([c(0, d0, u), c(l, d0, u), c(l, d1, u), c(0, d1, u)].reverse()); };
  b.with({ color: CAP, mat: MAT.plain }, () => {
    const a = (s: number, d: number, z: number) => at(f, s, d, top(s) + z), m = -t / 2; strip(-t - 0.2, 0.2, -0.1, 0.28);
    b.poly([a(0, 0.2, 0.18), a(l, 0.2, 0.18), a(l, m, 0.5), a(0, m, 0.5)]); b.poly([a(l, -t - 0.2, 0.18), a(0, -t - 0.2, 0.18), a(0, m, 0.5), a(l, m, 0.5)]);
    const w = (s: number, d: number, z: number) => at(f, s, d, BASE + lift(s) + z); b.poly([w(0, 0.3, -0.2), w(l, 0.3, -0.2), w(l, 0.3, 0), w(0, 0.3, 0)]); b.poly([w(0, 0.3, 0), w(l, 0.3, 0), w(l, 0, 0.25), w(0, 0, 0.25)]);
  });
  if (slits) for (let i = 1; i < n; i++) {
    const s = l * i / n, z = lift(s) + 4.6, o = lancet(s, 0.42, z, z + 2.6, 'dark'), ps = [[s - 0.21, z], [s + 0.21, z], ...head(o).reverse()] as P2[];
    b.with({ mat: MAT.dark, color: [52, 49, 46], ledge: [0, 0] }, () => b.poly(ps.map(v => at(f, v[0], 0.03, v[1])))); b.with({ color: CAP, mat: MAT.plain }, () => b.box(f, s - 0.3, s + 0.3, 0, 0.14, z - 0.16, z, { bottom: true }));
  }
}

const corner = (b: Builder, [x, y, h, z]: number[]) => b.with({ color: PALE }, () => eight(b, x, y, h, FOOT, z, 0, i => (i === 0 || i === 1 || i === 7 ? lancet(0, 0.6, 8.2, 9.9, 'dark') : null), GREEN, 0.55));
const front = (b: Builder): void => { wall(b, [WX0, WY0], [T[0][0] + 0.1, WY0], WZ0, WZ0, true); wall(b, [T[1][2] - 0.1, WY0], [WX1, WY0], WZ0, WZ0, true); };
/** The small square turrets on the wall's north corners. */
function turrets(b: Builder): void {
  for (const [x, y, h, z] of spec.turrets) { b.with({ color: PALE }, () => { b.with({ mat: MAT.ashlar }, () => mass(b, x - h, y - h, x + h, y + h, FOOT, z - 1.6, { top: false })); for (const { f, s0, s1, d } of sides(x - h - 0.2, y - h - 0.2, x + h + 0.2, y + h + 0.2)) crenels(b, f, s0, s1, d, 0.5, z - 1.8, z, 1.2, 0.7); }); b.with({ color: GREEN, mat: MAT.roof }, () => plate(b, x - h, y - h, x + h, y + h, z - 1.3)); }
}

const shared = { place: spec.place, stands: [C, -17] as [number, number], near: 3600, make: 6500 }, stone = (b: Builder, list: ((b: Builder) => void)[]) => list.map(g => () => b.with({ color: STONE }, () => g(b)));
const side = (id: string, square: NearModel['square'], reach: number, p: P2, q: P2, z0: number, z1: number, more: ((b: Builder) => void)[] = []): NearModel => ({
  id, ...shared, square, reach, height: 24, steps: b => stone(b, [c => wall(c, p, q, z0, z1, false), ...more]),
  boxes: () => [[Math.min(p[0], q[0]) + 0.1, Math.min(p[1], q[1]) + 0.1, Math.max(p[0], q[0]) + (p[0] === q[0] ? (p[1] > q[1] ? WT - 0.1 : -0.1) : -0.1), Math.max(p[1], q[1]) - 0.1, Math.min(z0, z1) - 0.2].map((v, i) => (i === 0 && p[0] === q[0] && p[1] < q[1] ? v - WT : i === 1 && p[1] === q[1] ? v - WT : v))],
});
export const EASTERN_STATE_NEAR: NearModel[] = [
  {
    id: 'eastern-state-near', ...shared, square: [-70, -16, 75, 9], reach: 112, height: 26, over: 5,
    within: (x, y, h) => { const w = x < X0 ? T[0] : x > X1 ? T[1] : [X0 + 0.5, Y0 + 2.4, X1 - 0.5, Y1 - 0.8]; return [Math.max(w[0] + 0.8, Math.min(w[2] - 0.8, x)), Math.max(w[1] + 0.8, Math.min(w[3] - 0.8, y)), Math.min(h, RZ - 1)]; },
    boxes: () => [[X0, Y0 + 0.5, X1, Y1 - 0.2, RZ - 0.6], [X0, Y0 + 0.1, X1, Y0 + 0.7, PZ - 1.2], ...T.flatMap(([a, c, p, q]) => [[a + 0.2, c + 0.2, p - 0.2, q - 0.2, TZ - 2.8], [a - OUT + 0.1, c - OUT + 0.1, p + OUT - 0.1, c + 0.3, TZ - 1.2, CORB + 1.7]]),
      [OX - OH + 0.6, OY - OH + 0.6, OX + OH - 0.6, OY + OH - 0.6, OZ - 2], [GX0 + 0.1, GY + 0.1, GX1 - 0.1, Y0, GZ - 0.1], ...[-1, 1].map(e => [C + e * 5 - 0.6, Y0 - 1.3, C + e * 5 + 0.6, Y0, 11.5]),
      [WX0, WY0 + 0.1, T[0][0], WY0 + WT - 0.1, WZ0 - 0.2], [T[1][2], WY0 + 0.1, WX1, WY0 + WT - 0.1, WZ0 - 0.2], ...spec.rear.map(([a, c, p, q, z]) => [a + 0.1, c + 0.1, p - 0.1, q - 0.1, z - 0.1])],
    steps: b => stone(b, [range, porch, c => T.forEach(t => tower(c, t)), c => eight(c, OX, OY, OH, 0, OZ, 0, i => lancet(0, 1.0, OZ - 8.2, OZ - 5.6, i === 4 ? 'dark' : 'louver'), ROOF), rear, front]),
  },
  side('eastern-state-west-near', [WX0 - 2, 40, WX0 + 3, 150], 215, [WX0, WY1], [WX0, WY0], WZ1, WZ0, [c => corner(c, spec.corners[0])]),
  side('eastern-state-east-near', [WX1 - 3, 40, WX1 + 2, 150], 215, [WX1, WY0], [WX1, WY1], WZ0, WZ1, [c => corner(c, spec.corners[1])]),
  side('eastern-state-north-near', [-60, WY1 - 3, 60, WY1 + 2], 215, [WX1, WY1], [WX0, WY1], WZ1, WZ1, [turrets]),
];
