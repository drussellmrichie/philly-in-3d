/**
 * Washington Square's near model: the brick walls with their piers and stone balls, the fountain, the Tomb of the Unknown
 * Revolutionary War Soldier with its flags, the clipped hedges, the prisoners' memorial, and the lion trough. The two guard houses are
 * models of their own (guard_houses.ts), and only their shade is here.
 * Places and sizes are the measured plan's (data/manual/squares/washington.yaml, by tools/make_squares.py); the ground, trees,
 * benches, and lamps are the scene's own layers. # heuristic: profiles and colours, by eye from the photographs in docs/sources.md.
 */
import { arc } from '../detail/classic_parts';
import { at, face, MAT, type Mesh, type P2, type RGB } from '../detail/build';
import { across, BRONZE, COPING, fine, GRANITE, hash, hedge, IRON, leaf, LIMESTONE, run, SquareBuilder, throwShade, type Ground } from './parts';
import spec from './washington.json';

const BRICK: RGB = [128, 74, 60], CAP: RGB = [112, 66, 55], BROWNSTONE: RGB = [150, 138, 122], TOMB: RGB = [190, 178, 150], WATER: RGB = [104, 134, 122], SPRAY: RGB = [224, 232, 232],
  POLE: RGB = [186, 190, 190], FLAME: RGB = [240, 150, 50];
/** The flags' fields and a band across each. # heuristic: the thirteen colonies' flags and the nation's, as colours, not as their arms */
const FLAGS: [RGB, RGB][] = [[[40, 58, 110], [226, 222, 210]], [[236, 232, 222], [70, 110, 76]], [[44, 66, 120], [206, 170, 80]], [[208, 176, 84], [40, 40, 44]], [[36, 52, 96], [200, 170, 90]], [[222, 214, 196], [48, 70, 130]], [[168, 44, 48], [232, 228, 218]]];
const L = (l: number[][]): P2[] => l.map(p => [p[0], p[1]]);

/** A brick pier under a stone cap, a neck, and a ball. */
function ballPier(b: SquareBuilder, u: number, v: number, sun: P2): void {
  const { height: h, width: w } = spec.piers, k = w / 2, shaft = h * 0.62, f = face(0, u, v);
  b.stand(u, v, () => {
    b.with({ color: BRICK, mat: MAT.brick }, () => { b.box(f, -k - 0.05, k + 0.05, -k - 0.05, k + 0.05, -0.5, 0.35, { back: true }); b.box(f, -k, k, -k, k, 0.35, shaft, { back: true, top: false }); });
    b.with({ color: BROWNSTONE }, () => {
      b.box(f, -k - 0.1, k + 0.1, -k - 0.1, k + 0.1, shaft, shaft + 0.14, { back: true, bottom: true }); b.box(f, -k, k, -k, k, shaft + 0.14, shaft + 0.3, { back: true, ti: 0.14 });
      const z = shaft + 0.28, r = (h - z) * 0.36;
      b.lathe(u, v, [[0.19, z], [0.12, z + 0.1], [0.16, h - 2 * r - 0.02], [r * 0.75, h - 1.65 * r], [r, h - r], [r * 0.72, h - 0.3 * r], [0.001, h]], 12, [1, 1], 0, true);
    });
  });
  throwShade(b, across(u, v, 0.42, sun), h * 0.9, sun);
}
/** The low brick wall with its rounded course of brick on edge. */
function walls(b: SquareBuilder, sun: P2): void {
  const h = spec.walls.height;
  for (const l of spec.walls.lines) {
    const line = fine(L(l), 4);
    b.with({ color: BRICK, mat: MAT.brick }, () => run(b, line, [[0.17, -0.5], [0.17, h - 0.12], [-0.17, h - 0.12], [-0.17, -0.5]]));
    b.with({ color: CAP }, () => run(b, line, [[0.22, h - 0.13], [0.22, h - 0.04], [0.13, h], [-0.13, h], [-0.22, h - 0.04], [-0.22, h - 0.13]]));
    throwShade(b, line, h, sun);
  }
  for (const [u, v] of spec.piers.at) ballPier(b, u, v, sun);
}
/** The round basin: a moulded stone rim, the water, and its single jet. */
function fountain(b: SquareBuilder, sun: P2): void {
  const q = spec.basin, { outer: R, inner: r, rim } = q, z = Math.max(b.ground(0, 0), ...arc(0, 0, R, 0, 2 * Math.PI, 12).map(p => b.ground(p[0], p[1]))) + 0.06, was = b.foot;
  b.foot = z;
  b.with({ color: BROWNSTONE }, () => b.lathe(0, 0, [[R - 0.1, -0.5], [R - 0.1, rim * 0.5], [R, rim * 0.72], [R, rim * 0.9], [R - 0.06, rim], [r + 0.02, rim], [r, rim - 0.06], [r, 0]], 48));
  b.with({ mat: MAT.water, color: WATER }, () => b.lathe(0, 0, [[r + 0.01, q.water], [r * 0.5, q.water], [0.001, q.water]], 48));
  b.with({ color: BRONZE, mat: MAT.dark }, () => { for (const t of [0, 60, 120]) b.box(face(t), -0.75, 0.75, -0.05, 0.05, q.water, q.water + 0.12, { back: true }); });
  b.with({ color: SPRAY, mat: MAT.plain }, () => {
    b.lathe(0, 0, [[0.07, q.water], [0.1, q.jet * 0.5], [0.17, q.jet * 0.85], [0.11, q.jet * 0.97], [0.001, q.jet]], 7, [1, 1], 0, true);
    for (let i = 0; i < 7; i++) { const t = i * 0.9 + hash(i, 1), d = 0.22 + 0.2 * hash(i, 2), top = q.jet * (0.62 + 0.3 * hash(i, 3)); b.limb([[0, 0, top, 0.05], [Math.cos(t) * d * 0.7, Math.sin(t) * d * 0.7, top * 0.8, 0.055], [Math.cos(t) * d, Math.sin(t) * d, q.water, 0.03]], 5); }
  });
  b.foot = was;
  throwShade(b, arc(0, 0, R, 0, 2 * Math.PI, 32), rim, sun);
}
function hedges(b: SquareBuilder, sun: P2): void {
  const a = spec.hedges.arcs, D = Math.PI / 180;
  for (const [t0, t1] of a.spans) hedge(b, arc(0, 0, a.r, t0 * D, t1 * D, 16), a.width, a.height, sun);
  for (const h of spec.hedges.lines) hedge(b, L(h.line), h.width, h.height, sun);
  for (const [u, v, r, h] of spec.hedges.ends) { b.stand(u, v, () => leaf(b, u, v, 0, r, h, 0, 0, 12)); throwShade(b, across(u, v, r * 0.8, sun), h, sun); }
  for (const [u, v, h] of spec.shrubs_at) b.stand(u, v, () => leaf(b, u + (hash(u, v, 7) - 0.5) * 0.4, v + (hash(u, v, 8) - 0.5) * 0.4, 0, 0.72 + 0.25 * hash(u, v, 3), h, 1));
}
/** The tomb: the inscribed wall with its scrolled top, Houdon's Washington before it, the stone table, the caged flame, and chained posts. */
function tomb(b: SquareBuilder, sun: P2): void {
  const { wall: w, platform: p, table: t, statue: s, flame: f, posts, benches } = spec.tomb, mid = (w.v[0] + w.v[1]) / 2, half = (w.v[1] - w.v[0]) / 2;
  // the survey's heights are over the plaza before it, so all of it stands on the ground there
  const was = b.foot; b.foot = b.ground(-24, 0) + 0.02;
  const F = face(90, w.u[1], mid), depth = w.u[1] - w.u[0];   // looking toward the fountain
  const B = (s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, ti = 0) => b.box(F, s0, s1, d0, d1, z0, z1, { back: true, bottom: true, ti });
  b.with({ color: BROWNSTONE }, () => {
    B(-p.half, p.half, -1.4, p.front - w.u[1] - 1.1, -0.5, p.step);
    // the round step and the round platform on it
    for (const [r, top] of [[p.round_r + 0.45, p.step], [p.round_r, p.top]]) { const c = p.front - r + 0.35, ps = arc(c, mid, r, -Math.PI / 2, Math.PI / 2, 14), back: P2[] = [[w.u[1] - 0.1, mid + r], [w.u[1] - 0.1, mid - r]], ring = [...ps, ...back]; b.poly(ring.map(q => [q[0], q[1], top])); b.sweep([...ps], false, [[0, -0.5], [0, top]]); }
  });
  b.with({ color: TOMB, mat: MAT.ashlar }, () => {
    B(-half - 0.16, half + 0.16, -depth - 0.1, 0.12, -0.3, w.foot + 0.85); B(-half, half, -depth, 0, w.foot + 0.85, w.top - 0.42);
  });
  b.with({ color: TOMB }, () => {
    B(-half - 0.03, half + 0.03, -depth - 0.03, 0.03, w.top - 0.44, w.top - 0.38); B(-half + 0.72, half - 0.72, -depth, 0, w.top - 0.38, w.top);
    // the scrolls at its shoulders
    for (const e of [-1, 1]) { const ps: P2[] = [[half - 0.72, w.top - 0.38], [half - 0.04, w.top - 0.38], [half - 0.12, w.top - 0.26], [half - 0.36, w.top - 0.2], [half - 0.52, w.top - 0.04], [half - 0.72, w.top]]; const q = ps.map(([x, z]): P2 => [x * e, z]); b.extrude(F, e > 0 ? q : q.reverse(), -depth + 0.1, -0.06); }
  });
  // lines of letters, as shallow bands
  b.with({ color: [150, 139, 114] }, () => {
    for (const [z, x0, x1] of [[w.top - 0.68, -0.98, 0.98], [w.top - 0.9, -2.05, 2.05]]) B(x0, x1, 0, 0.004, z, z + 0.1);
    for (let i = 0; i < 6; i++) for (const c of [-1.72, 1.72]) B(c - 0.72 + 0.1 * hash(i, c), c + 0.72 - 0.1 * hash(c, i), 0, 0.004, w.top - 1.72 - i * 0.12, w.top - 1.67 - i * 0.12);
  });
  // the table over the grave
  const T = face(90, (t.u[0] + t.u[1]) / 2, (t.v[0] + t.v[1]) / 2), th = (t.v[1] - t.v[0]) / 2, td = (t.u[1] - t.u[0]) / 2;
  b.with({ color: LIMESTONE }, () => { for (const [s0, d0, z0, z1] of [[th - 0.02, td - 0.02, p.top, p.top + 0.1], [th - 0.18, td - 0.14, p.top + 0.1, t.top - 0.1], [th, td, t.top - 0.1, t.top]]) b.box(T, -s0, s0, -d0, d0, z0, z1, { back: true, bottom: true }); });
  // Washington, a walking stick in his right hand and his left on a bundle of rods
  const S = face(90, s.at[0], s.at[1]), z = s.foot, k = s.height;
  b.with({ color: GRANITE }, () => { b.box(S, -0.72, 0.72, -0.4, 0.42, p.top, z - 0.32, { back: true }); b.box(S, -0.55, 0.55, -0.36, 0.38, z - 0.32, z - 0.09, { back: true }); });
  b.with({ color: [46, 50, 46] }, () => {
    b.box(S, -0.5, 0.5, -0.32, 0.34, z - 0.09, z, { back: true });
    const P = (x: number, d: number, h: number, r: number): [number, number, number, number] => [...at(S, x * k, d * k, z + h * k), r * k];
    for (const e of [-1, 1]) b.limb([P(e * 0.06, 0.02 + e * 0.03, 0.02, 0.04), P(e * 0.055, 0.02, 0.26, 0.038), P(e * 0.045, 0, 0.48, 0.055)], 7);
    b.limb([P(0, 0, 0.45, 0.085), P(0, 0, 0.6, 0.085), P(0, 0, 0.76, 0.1), P(0, 0, 0.83, 0.06), P(0, 0.005, 0.87, 0.035)], 9); b.limb([P(0, 0.005, 0.87, 0.04), P(0, 0.01, 0.93, 0.062), P(0, 0.005, 0.99, 0.035)], 8);
    b.limb([P(-0.02, -0.06, 0.3, 0.05), P(-0.01, -0.05, 0.6, 0.08)], 7);                                       // the coat behind
    b.limb([P(-0.1, 0, 0.8, 0.045), P(-0.17, 0.02, 0.62, 0.035), P(-0.21, 0.07, 0.47, 0.03)], 7); b.limb([P(-0.21, 0.08, 0.48, 0.012), P(-0.17, 0.12, 0.01, 0.01)], 5);
    b.limb([P(0.1, 0, 0.8, 0.045), P(0.19, 0, 0.66, 0.035), P(0.22, 0.05, 0.64, 0.035)], 7);
    b.limb([P(0.22, -0.02, 0, 0.085), P(0.22, -0.02, 0.6, 0.085)], 9); b.limb([P(0.24, -0.02, 0.6, 0.1), P(0.27, -0.03, 0.4, 0.07), P(0.28, -0.03, 0.2, 0.05)], 7);
  });
  // the flame in its iron cage
  b.with({ color: IRON, mat: MAT.dark }, () => {
    const [u, v] = f.at, r = f.r, h = f.height;
    b.lathe(u, v, [[r * 0.72, p.top], [r * 0.6, p.top + 0.16], [r * 0.2, p.top + 0.24], [0.001, p.top + 0.24]], 14, [1, 1], 0, true);
    for (let i = 0; i < 14; i++) { const t2 = i / 14 * 2 * Math.PI, c = Math.cos(t2), q = Math.sin(t2); b.limb([[u + c * r, v + q * r, p.top, 0.014], [u + c * r, v + q * r, p.top + h * 0.5, 0.014], [u + c * r * 0.5, v + q * r * 0.5, p.top + h * 0.86, 0.014], [u + c * r * 0.6, v + q * r * 0.6, p.top + h, 0.014]], 4); }
  });
  b.with({ color: FLAME, mat: MAT.glow }, () => b.lathe(f.at[0], f.at[1], [[0.02, p.top + 0.22], [0.12, p.top + 0.32], [0.06, p.top + 0.46], [0.001, p.top + 0.58]], 7, [1, 1], 0, true));
  b.with({ color: [62, 66, 60], mat: MAT.dark }, () => {
    for (const [u, v] of posts.at) b.lathe(u, v, [[posts.r + 0.03, p.top], [posts.r + 0.03, p.top + 0.08], [posts.r, p.top + 0.1], [posts.r, p.top + posts.height - 0.06], [posts.r + 0.02, p.top + posts.height - 0.04], [0.001, p.top + posts.height]], 9);
    for (let i = 0; i + 1 < posts.at.length; i++) { const [a, c] = [posts.at[i], posts.at[i + 1]], z0 = p.top + posts.height - 0.1; b.limb([0, 0.25, 0.5, 0.75, 1].map((q): [number, number, number, number] => [a[0] + (c[0] - a[0]) * q, a[1] + (c[1] - a[1]) * q, z0 - 0.2 * (1 - (2 * q - 1) ** 2), 0.018]), 4); }
  });
  for (const [u, v] of benches) b.with({ color: TOMB }, () => { const q = face(0, u, v); b.box(q, -1.2, 1.2, -0.35, 0.35, 0.66, 0.8, { back: true, bottom: true, ti: 0.02 }); for (const x of [-0.95, 0, 0.95]) b.box(q, x - 0.12, x + 0.12, -0.27, 0.27, p.step - 0.05, 0.66, { back: true, top: false }); });
  b.foot = was;
  throwShade(b, [[w.u[1], w.v[0]], [w.u[1], w.v[1]]], w.top, sun); throwShade(b, [[t.u[1], t.v[0]], [t.u[1], t.v[1]]], t.top - 0.3, sun);
}
/** The flags along the walk to the tomb: thirteen colonies' and the nation's, hanging nearly still. */
function flags(b: SquareBuilder, sun: P2): void {
  const { height: h, v: rows, u: us } = spec.flagpoles;
  rows.forEach((v, row) => us.forEach((u, i) => {
    b.stand(u, v, () => {
      b.with({ color: POLE, mat: MAT.plain }, () => b.lathe(u, v, [[0.09, -0.1], [0.09, 0.1], [0.05, 0.16], [0.032, h - 0.12], [0.07, h - 0.08], [0.07, h - 0.02], [0.001, h]], 7));
      const us1 = row === 0 && i === us.length - 1, [field, band] = us1 ? [[164, 48, 56], [230, 226, 220]] as [RGB, RGB] : FLAGS[(i * 2 + row * 3) % FLAGS.length], n = 5, wide = 0.5, top = h - 0.18, drop = 1.45, way = 0.6 + 0.5 * hash(u, v);
      const edge = (k: number, z: number): [number, number, number] => { const x = 0.05 + wide * k / n, y = Math.sin(k * 1.7 + u) * 0.07; return [u + Math.cos(way) * x - Math.sin(way) * y, v + Math.sin(way) * x + Math.cos(way) * y, z - x * 0.9]; };
      for (let k = 0; k < n; k++) for (const [z0, z1, col] of [[0, 0.36, us1 ? [44, 56, 104] : field], [0.36, 0.64, band], [0.64, 1, field]] as [number, number, RGB][]) b.with({ color: col, mat: MAT.plain }, () => {
        const q = [edge(k, top - drop * z1), edge(k + 1, top - drop * z1), edge(k + 1, top - drop * z0), edge(k, top - drop * z0)]; b.poly(q); b.poly(q.slice().reverse());
      });
    });
    throwShade(b, across(u, v, 0.05, sun), h, sun);
  }));
}
function stones(b: SquareBuilder, sun: P2): void {
  const { prisoners: p, trough: t } = spec.stones;
  // the rough stone of 1900 with its bronze shield, facing the walk
  b.stand(p.at[0], p.at[1], () => {
    const [w, d, h] = p.size, f = face(45, ...(p.at as P2));
    b.with({ color: [168, 168, 164], mat: MAT.rustic }, () => { b.box(f, -w / 2, w / 2, -d / 2, d / 2, -0.3, h * 0.55, { back: true, ti: 0.04 }); b.box(f, -w / 2 + 0.04, w / 2 - 0.04, -d / 2 + 0.04, d / 2 - 0.04, h * 0.55, h, { back: true, ti: 0.16 }); });
    b.with({ color: [74, 62, 52] }, () => b.extrude(f, [[0, 0.45], [0.26, 0.8], [0.34, 1.35], [-0.34, 1.35], [-0.26, 0.8]], d / 2 - 0.1, d / 2 + 0.02));
  });
  throwShade(b, across(p.at[0], p.at[1], 0.55, sun), p.size[2], sun);
  // the trough: a block with a lion's mask over a half-round bowl, and the horses' trough behind it toward the street
  b.stand(t.at[0], t.at[1], () => {
    const [w, d, h] = t.size, k = w / 2, f = face(180, ...(t.at as P2));
    b.with({ color: [166, 156, 140] }, () => {
      b.box(f, -k, k, -d / 2 - 0.35, d / 2, -0.3, 0.26, { back: true }); b.box(f, -k + 0.05, k - 0.05, -d / 2 - 0.3, 0.12, 0.26, 0.68, { back: true }); b.box(f, -k + 0.05, k - 0.05, -0.35, 0.2, 0.68, h - 0.2, { back: true, top: false }); b.box(f, -k, k, -0.42, 0.3, h - 0.2, h, { back: true, bottom: true });
      b.lathe(...(at(f, 0, 0.22, 0).slice(0, 2) as P2), [[0.12, 0.3], [0.36, 0.5], [0.42, 0.68], [0.34, 0.68]], 12, [1, 1], 0, true); const m = at(f, 0, 0.22, 0); b.lathe(m[0], m[1], [[0.06, 0.8], [0.18, 0.88], [0.2, 1.0], [0.12, 1.12], [0.001, 1.13]], 9, [1, 0.7], 0, true);
    });
  });
  throwShade(b, across(t.at[0], t.at[1], 0.6, sun), t.size[2], sun);
}

/** The square's mesh on the ground `ground` (metres over its middle), with the sun's throw for a metre of height. */
export function washingtonMesh(ground: Ground, sun: P2): Mesh {
  const b = new SquareBuilder(ground);
  walls(b, sun); fountain(b, sun); hedges(b, sun); tomb(b, sun); flags(b, sun); for (const g of spec.guard_houses) throwShade(b, across(g.at[0], g.at[1], Math.max(...g.half), sun), g.top - 0.4, sun); stones(b, sun);
  return b.mesh();
}
