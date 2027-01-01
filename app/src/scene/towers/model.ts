/**
 * Four glass towers in detail (detail/near.ts): One and Two Liberty Place, the Comcast Center, and the Comcast Technology
 * Center. Their plans, setbacks, and roofs are measured (towers.json, written by tools/make_near_models.py); the walls'
 * courses, fins, joints, and braces follow photographs in kind and are illustrative detail (DESIGN.md 2 rule 8;
 * docs/design/landmarks.md, "Landmarks in detail"). The glass is drawn by rule in the shader, so a wall is a few triangles.
 */
import spec from './towers.json';
import { at, Builder, face, MAT, type Face, type Mat, type P2, type P3, type RGB } from '../detail/build';
import { flat } from '../detail/film_parts';
import type { NearModel } from '../detail/near';
import { mass, plate, run, sides } from '../detail/order';

const BLUE: RGB = [78, 98, 122], SILVER: RGB = [124, 152, 176], CLEAR: RGB = [206, 222, 230], STEELY: RGB = [88, 112, 136], PALE: RGB = [206, 218, 224];
const STEEL: RGB = [206, 212, 216], ROOF: RGB = [158, 160, 160], EDGE: RGB = [160, 166, 172], CORE: RGB = [62, 74, 88], STONE: RGB = [186, 184, 180], DARK: RGB = [58, 62, 66], RECESS: RGB = [78, 90, 104];

/** The glass of a wall: its kind, colour, a module's width (m; # heuristic but for the Technology Center's 5 ft), a storey's height,
 *  and whether its heavier bands come every fourth storey. */
export interface Skin { mat: Mat; color: RGB; mod: number; storey: number; four?: boolean }
/** A flat piece of glass on a face, its outline (s, z) counter-clockwise from outside; modules counted from `c`. */
function glaze(b: Builder, f: Face, d: number, ps: P2[], k: Skin, c = 0): void {
  b.with({ mat: k.mat, color: k.color, ledge: [0, 0] }, () => b.poly(ps.map(([s, z]) => at(f, s, d, z)), ps.map(([s, z]): P2 => [((s - c) / k.mod + 200) * (k.four ? -1 : 1), z / k.storey])));
}
export const pane = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, k: Skin, c = (s0 + s1) / 2) => { if (s1 > s0 && z1 > z0) glaze(b, f, d, [[s0, z0], [s1, z0], [s1, z1], [s0, z1]], k, c); };
/** The four walls of a rectangle in glass. */
export const box = (b: Builder, q: readonly number[], z0: number, z1: number, k: Skin) => { for (const { f, s0, s1, d } of sides(q[0], q[1], q[2], q[3])) pane(b, f, d, s0, s1, z0, z1, k); };
const steel = (b: Builder, f: () => void, color = STEEL) => b.with({ color, mat: MAT.plain }, f);
/** A flat roof with a low steel parapet. */
export function deck(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, h = 1.0): void {
  b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, z));
  steel(b, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) b.box(f, s0, s1, d - 0.35, d + 0.08, z - 0.5, z + h, { back: true, bottom: true }); });
}

// ---- One and Two Liberty Place ----

const liberty = (storey: number) => ({ ribbon: { mat: MAT.ribbon, color: BLUE, mod: 1.5, storey } as Skin, bay: { mat: MAT.curtain, color: BLUE, mod: 1.5, storey, four: true } as Skin, roof: { mat: MAT.curtain, color: BLUE, mod: 1.6, storey: 1.6, four: true } as Skin });
/**
 * A stage under four gables: x and y half-widths `hx`, `hy`, its roof's height `apex` - |x| - |y|, each wall a bay of glass
 * between fins under the gable, with coursed stone and glass on either side, and steel along the gable's edges.
 */
function helm(b: Builder, [cx, cy]: readonly number[], hx: number, hy: number, apex: number, z0: number, bay: number, k: ReturnType<typeof liberty>, only?: 'x' | 'y'): void {
  for (const [deg, d, h] of [[0, hy, hx], [90, hx, hy], [180, hy, hx], [270, hx, hy]] as const) {
    if (only && (only === 'x') !== (deg % 180 === 90)) continue;
    const f = face(deg, cx, cy), top = (s: number) => apex - d - Math.abs(s);
    glaze(b, f, d, [[-bay, z0], [bay, z0], [bay, top(bay)], [0, top(0)], [-bay, top(bay)]], k.bay);
    for (const e of [-1, 1]) {
      const q: P2[] = [[bay, z0], [h, z0], [h, top(h)], [bay, top(bay)]];
      glaze(b, f, d, e > 0 ? q : q.map(([s, z]): P2 => [-s, z]).reverse(), k.ribbon);
      // the gable's edge, and the bay's
      steel(b, () => {
        const q0: P2[] = [[h, top(h)], [0, top(0)]];
        b.beam(at(f, e * q0[0][0], d - 0.25, q0[0][1]), at(f, 0, d - 0.25, q0[1][1]), 0.6, 0.45, [f.dx, f.dy, 0]);
        for (const [drop, wide] of [[h * 0.3, 0.4], [h * 0.6, 0.3]]) b.beam(at(f, e * h, d - 0.05, top(h) - drop), at(f, 0, d - 0.05, top(0) - drop), wide, 0.2, [f.dx, f.dy, 0]);   // the gable's line again, twice, in the glass below it
        b.beam(at(f, e * bay, d - 0.05, z0), at(f, e * bay, d - 0.05, top(bay)), 0.35, 0.25, [f.dx, f.dy, 0]);
        b.beam(at(f, e * h, d - 0.25, z0), at(f, e * h, d - 0.25, top(h)), 0.4, 0.3, [f.dx, f.dy, 0]);
      }, EDGE);
    }
    steel(b, () => b.beam([cx, cy, apex - 0.1], at(f, 0, d, top(0) - 0.1), 0.4, 0.22, [0, 0, 1]), EDGE);
  }
  for (const [i, j] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    const p: P3[] = [[cx, cy, apex], [cx + i * hx, cy, apex - hx], [cx + i * hx, cy + j * hy, apex - hx - hy], [cx, cy + j * hy, apex - hy]], a: P2[] = p.map(([x, y]): P2 => [-(200 + (Math.abs(x - cx) - Math.abs(y - cy)) / k.roof.mod), (Math.abs(x - cx) + Math.abs(y - cy)) / k.roof.storey]);
    b.with({ mat: k.roof.mat, color: k.roof.color }, () => { if (i * j > 0) b.poly(p, a); else b.poly(p.slice().reverse(), a.slice().reverse()); });
  }
}
/** Three storeys of shops and lobby along an outline, in stone and glass. */
function base(b: Builder, ring: number[][], top: number, color: RGB = BLUE): void {
  ring.forEach((p, i) => {
    const { f, l } = run(p as P2, ring[(i + 1) % ring.length] as P2);
    pane(b, f, 0, 0, l, 0, top - 1.4, { mat: MAT.curtain, color, mod: 3, storey: (top - 1.4) / 3 }, l / 2);
    b.with({ color: STONE }, () => { b.rect(f, 0, l, 0, -4, 0); b.box(f, 0, l, -0.4, 0.12, top - 1.4, top + 0.6, { back: true, bottom: true }); });
  });
  b.with({ color: ROOF, mat: MAT.roof }, () => flat(b, ring.map(p => [p[0], p[1]] as P2), top));
}

const ONE = spec.one, TWO = spec.two;
function one(b: Builder): (() => void)[] {
  const k = liberty(ONE.storey), [cx, cy] = ONE.axis, [o, n, zt] = ONE.body, [ad, aw, apex] = ONE.arm, z0 = ONE.base.top;
  return [
    () => base(b, ONE.base.ring, z0),
    () => {
      for (let i = 0; i < 4; i++) {   // the shaft's corners, stepped in plan, either side of each arm
        const f = face(i * 90, cx, cy);
        for (const e of [-1, 1]) {
          const s0 = e > 0 ? aw : -n, s1 = e > 0 ? n : -aw; pane(b, f, o, s0, s1, 0, zt, k.ribbon);
          const r0 = e > 0 ? n : -o, r1 = e > 0 ? o : -n; pane(b, f, n, r0, r1, 0, zt, k.ribbon);
          steel(b, () => b.box(f, e > 0 ? n - 0.4 : -n, e > 0 ? n : -n + 0.4, n, o + 0.06, zt - 0.5, zt + 1, { back: true }));
          steel(b, () => b.box(f, s0, s1, o - 0.35, o + 0.06, zt - 0.5, zt + 1, { back: true }));
        }
        b.with({ color: ROOF, mat: MAT.roof }, () => { const p = at(f, n, o, 0), q = at(f, aw, n, 0), x0 = Math.min(p[0], q[0]), y0 = Math.min(p[1], q[1]), x1 = Math.max(p[0], q[0]), y1 = Math.max(p[1], q[1]); plate(b, x0, y0, x1, y1, zt); const r = at(f, -aw, o, 0), t = at(f, -n, n, 0); plate(b, Math.min(r[0], t[0]), Math.min(r[1], t[1]), Math.max(r[0], t[0]), Math.max(r[1], t[1]), zt); });
      }
      helm(b, ONE.axis, ad, aw, apex, 0, 8.6, k, 'x'); helm(b, ONE.axis, aw, ad, apex, 0, 8.6, k, 'y');
    },
    () => { for (const [h, a, z] of ONE.stages) helm(b, ONE.axis, h, h, a, z, h * 0.5, k); },
    () => {   // the spire: a stem that thins from a flared foot, ringed by its platforms
      const [s0, s1] = ONE.spire, h = s1 - s0;
      steel(b, () => {
        b.stack(cx, cy, 4, [[3.6, s0], [2.2, s0 + 3], [1.35, s0 + h * 0.2], [0.8, s0 + h * 0.45], [0.42, s0 + h * 0.75], [0.12, s1]], Math.PI / 4);
        for (const t of [0.14, 0.3, 0.45, 0.6]) b.stack(cx, cy, 4, [[1.0, s0 + h * t - 0.15], [1.9 - 1.6 * t, s0 + h * t], [1.9 - 1.6 * t, s0 + h * t + 0.35], [0.3, s0 + h * t + 0.4]], Math.PI / 4);
      });
    },
  ];
}
function two(b: Builder): (() => void)[] {
  const k = liberty(TWO.storey), [lx0, ly0, lx1, ly1, lz] = TWO.low, [mx0, my0, mx1, my1, mz] = TWO.mid, [ad, aw, apex] = TWO.arm;
  return [
    () => {
      for (const [f, d] of [[face(90), lx1], [face(270), -lx0]] as [Face, number][]) { const g = f.dx > 0 ? [ly0, ly1] : [-ly1, -ly0]; pane(b, f, d, g[0], -aw, 0, lz, k.ribbon); pane(b, f, d, aw, g[1], 0, lz, k.ribbon); }
      const S = face(0), N = face(180);
      pane(b, S, -ly0, lx0, -8.6, 0, lz, k.ribbon); pane(b, S, -ly0, 8.6, lx1, 0, lz, k.ribbon); pane(b, S, -ly0, -8.6, 8.6, 0, mz, k.bay);
      pane(b, S, -my0, mx0, -8.6, lz, mz, k.ribbon); pane(b, S, -my0, 8.6, mx1, lz, mz, k.ribbon);
      pane(b, N, ly1, -lx1, -8.6, 0, lz, k.ribbon); pane(b, N, ly1, 8.6, -lx0, 0, lz, k.ribbon); pane(b, N, ly1, -8.6, 8.6, 0, lz, k.bay);
      pane(b, N, my1, -mx1, -mx0, lz, mz, k.ribbon);
      for (const [f, d] of [[face(90), mx1], [face(270), -mx0]] as [Face, number][]) pane(b, f, d, my0, my1, lz, mz, k.ribbon);
      deck(b, lx0, my1, lx1, ly1, lz); deck(b, mx0, my0, mx1, my1, mz);
      for (const [x0, x1] of [[lx0, mx0], [mx1, lx1]]) { deck(b, x0, ly0, x1, -aw, lz); deck(b, x0, aw, x1, my1, lz); }
      b.with({ color: STONE }, () => mass(b, lx0 - 0.05, ly0 - 0.05, lx1 + 0.05, ly1 + 0.05, -4, 1.2, { top: false }));
    },
    () => { helm(b, TWO.axis, ad, aw, apex, 0, 8.6, k, 'x'); helm(b, TWO.axis, aw, ad, apex, mz, 8.6, k, 'y'); },
    () => { for (const [h, a, z] of TWO.stages) helm(b, TWO.axis, h, h, a, z, 7.6, k); },
    () => { const [s0, s1] = TWO.spire; steel(b, () => b.stack(0, 0, 4, [[2.6, s0], [1.7, s0 + 2.2], [1.5, s0 + 3], [0.7, s0 + 4.6], [0.08, s1]], Math.PI / 4)); },
  ];
}
/** The nearest point inside Two Liberty Place's walls for a block of height `h`, and how high its roof is there. */
function insideTwo(x: number, y: number, h: number): P3 {
  const [lx0, ly0, lx1, ly1, lz] = TWO.low, [mx0, my0, mx1, my1, mz] = TWO.mid, [ad, aw, apex] = TWO.arm, [st, sa] = TWO.stages[0], in0 = 0.35;
  const cl = (v: number, a: number, c: number) => Math.max(a + in0, Math.min(c - in0, v)), ax = Math.abs(x), ay = Math.abs(y);
  if (h <= lz + 1) return [cl(x, lx0, lx1), cl(y, ly0, ly1), lz - 0.4];
  if (h <= mz + 2) return [cl(x, mx0, mx1), cl(y, my0, my1), mz - 0.4];
  if (h < apex - ad + 1 && (ax > st || ay > st)) { const u = ax > ay ? cl(x, -ad, ad) : cl(x, -aw, aw), v = ax > ay ? cl(y, -aw, aw) : cl(y, -ad, ad); return [u, v, apex - Math.abs(u) - Math.abs(v) - 0.5]; }
  const u = cl(x, -st, st), v = cl(y, -st, st); return [u, v, sa - Math.abs(u) - Math.abs(v) - 0.5];
}

// ---- the Comcast Center ----

const CC = spec.comcast;
function comcast(b: Builder): (() => void)[] {
  const [x0, y0, x1, y1, top] = CC.main, [ex0, ey0, ex1, ey1, ez] = CC.ends, [fx0, fy0, fx1, fy1, fz] = CC.flanks;
  const skin: Skin = { mat: MAT.skin, color: SILVER, mod: 1.52, storey: CC.storey }, clear: Skin = { ...skin, color: CLEAR };
  return [
    () => {
      base(b, CC.base.ring, CC.base.top, SILVER);
      let y = fy0;
      for (const [sx0, sy, sx1, sz] of CC.steps) { box(b, [sx0, sy, sx1, y], 0, sz, { ...skin, mat: sz < 50 ? MAT.curtain : MAT.skin }); deck(b, sx0, sy, sx1, y, sz, 0.8); y = sy; }
    },
    () => {
      box(b, [x0, y0, x1, y1], 0, CC.crown, skin); box(b, [x0, y0, x1, y1], CC.crown, top, clear);
      for (const [q, z] of [[[ex0, ey0, x0, ey1], ez], [[x1, ey0, ex1, ey1], ez]] as [number[], number][]) { box(b, q, 0, z, skin); deck(b, q[0], q[1], q[2], q[3], z, 0.8); }
      // the broad fronts, with the tall opening near the top of each
      const [c0, c1, h0, h1] = CC.cut;
      for (const [f, d, s0, s1, a, c, back] of [[face(0), -fy0, fx0, fx1, c0, c1, -y0], [face(180), fy1, -fx1, -fx0, -c1, -c0, y1]] as [Face, number, number, number, number, number, number][]) {
        const m = (s0 + s1) / 2;
        pane(b, f, d, s0, a, 0, fz, skin, m); pane(b, f, d, c, s1, 0, fz, skin, m); pane(b, f, d, a, c, 0, h0, skin, m); pane(b, f, d, a, c, h1, fz, skin, m);
        pane(b, f, back + 0.4, a, c, h0, h1, { ...skin, mat: MAT.curtain, color: RECESS });
        b.with({ color: RECESS, ao: 0.85 }, () => { b.poly([at(f, a, back, h0), at(f, a, d, h0), at(f, a, d, h1), at(f, a, back, h1)].reverse()); b.poly([at(f, c, back, h0), at(f, c, d, h0), at(f, c, d, h1), at(f, c, back, h1)]); });
        b.with({ color: ROOF }, () => b.poly([at(f, a, d, h0), at(f, c, d, h0), at(f, c, back, h0), at(f, a, back, h0)]));
        steel(b, () => { b.box(f, a - 0.2, c + 0.2, d - 0.1, d + 0.12, h0 - 0.4, h0, { bottom: true }); b.box(f, a - 0.2, c + 0.2, d - 0.1, d + 0.12, h1, h1 + 0.4, { bottom: true }); });
      }
      for (const { f, s0, s1, d } of [...sides(fx0, fy0, fx1, y0), ...sides(fx0, y1, fx1, fy1)]) if (f.dx !== 0) pane(b, f, d, s0, s1, 0, fz, skin);
      deck(b, fx0, fy0, fx1, y0, fz, 0.8); deck(b, fx0, y1, fx1, fy1, fz, 0.8);
    },
    () => {   // the crown: clear glass standing round the roof, its frame, and the cooling towers' fans
      const z = CC.deck;
      b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, z - 0.6));
      steel(b, () => {
        for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) { b.box(f, s0, s1, d - 0.4, d + 0.12, top - 0.5, top + 0.2, { back: true, bottom: true }); b.box(f, s0, s1, d - 0.05, d + 0.12, CC.crown - 0.25, CC.crown + 0.25, { bottom: true }); }
        for (const { f, s0, s1, d } of sides(x0 + 3, y0 + 3, x1 - 3, y1 - 3)) b.box(f, s0, s1, d - 0.5, d, z - 0.6, z + 0.5, { back: true });
      });
      const m = (y0 + y1) / 2;
      for (let i = 0; i < 4; i++) { const x = -9.6 + i * 6.4; b.with({ color: DARK }, () => plate(b, x - 2.8, m - 5, x + 2.8, m + 5, z - 0.5)); b.with({ color: ROOF }, () => b.lathe(x, m, [[2.5, z - 0.5], [2.5, z + 0.3], [2.2, z + 0.3], [2.2, z - 0.1]], 14)); steel(b, () => { for (const a of [0, 60, 120]) { const c = Math.cos(a * Math.PI / 180) * 2.1, s = Math.sin(a * Math.PI / 180) * 2.1; b.beam([x - c, m - s, z - 0.1], [x + c, m + s, z - 0.1], 0.5, 0.1, [0, 0, 1]); } }); }
    },
  ];
}

// ---- the Comcast Technology Center ----

const CT = spec.technology;
function technology(b: Builder): (() => void)[] {
  const s = CT.storey, wall: Skin = { mat: MAT.curtain, color: STEELY, mod: 1.524, storey: s }, smooth: Skin = { mat: MAT.skin, color: STEELY, mod: 1.524, storey: s };
  const [px0, py0, px1, py1, pz] = CT.podium, [mx0, my0, mx1, my1, mz] = CT.main;
  return [
    () => {
      box(b, CT.podium, 0, pz, { ...wall, mod: 3.05, storey: pz / 4 }); deck(b, px0, py0, px1, py1, pz);
      b.with({ color: STONE }, () => mass(b, px0 - 0.05, py0 - 0.05, px1 + 0.05, py1 + 0.05, -4, 0.6, { top: false }));
    },
    () => {
      box(b, [mx0, my0, mx1, my1], pz, mz, wall); deck(b, mx0, my0, mx1, my1, mz);
      for (const [x0, y0, x1, y1, z] of CT.flanks) {
        for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) {
          const end = f.dx !== 0; pane(b, f, d, s0, s1, pz, z, end ? smooth : wall);
          if (!end) continue;
          // the braces that cross each narrow end from side to side, three storeys to a crossing
          const h = 3 * s, n = Math.floor((z - pz) / h);
          steel(b, () => {
            for (let i = 0; i < n; i++) { const a = i % 2 ? s1 - 0.5 : s0 + 0.5, c = i % 2 ? s0 + 0.5 : s1 - 0.5, za = pz + i * h; b.beam(at(f, a, d, za + 0.3), at(f, c, d, za + h - 0.3), 0.85, 0.4, [f.dx, f.dy, 0]); }
            for (const e of [s0, s1 - 0.7]) b.box(f, e, e + 0.7, d - 0.2, d + 0.35, pz, z + 1, { back: false });
          });
        }
        deck(b, x0, y0, x1, y1, z);
      }
      steel(b, () => { for (const [f, d] of [[face(90), mx1], [face(270), -mx0]] as [Face, number][]) for (const e of f.dx > 0 ? [my0, my1 - 0.7] : [-my1, -my0 - 0.7]) b.box(f, e, e + 0.7, d - 0.2, d + 0.3, pz, mz); });
    },
    () => {   // the core at the west end in pale metal and glass, and the lantern over it
      for (const q of CT.core) { box(b, q, pz, q[4], { mat: MAT.skin, color: CORE, mod: 1.524, storey: s }); deck(b, q[0], q[1], q[2], q[3], q[4]); }
      const [x0, y0, x1, y1, z] = CT.lantern, z0 = CT.core[1][4];
      box(b, CT.lantern, pz, z, { mat: MAT.skin, color: PALE, mod: 1.3, storey: 3.2 });
      steel(b, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) { for (const e of [s0, s1 - 0.35]) b.box(f, e, e + 0.35, d - 0.1, d + 0.1, z0, z); b.box(f, s0, s1, d - 0.3, d + 0.1, z - 0.4, z + 0.1, { back: true }); } });
      b.with({ color: PALE }, () => plate(b, x0, y0, x1, y1, z - 0.2));
    },
  ];
}

const shade = (q: readonly number[], z: number, z0?: number) => { const m = 0.4, o = [q[0] + m, q[1] + m, q[2] - m, q[3] - m, z - 0.5]; if (z0 !== undefined) o.push(z0); return o; };
/** The shade of a stage under gables: nested boxes under its roof. */
const helmShade = ([cx, cy]: readonly number[], hx: number, hy: number, apex: number) => [1, 0.62, 0.3].map(t => [cx - hx * t + 0.4, cy - hy * t + 0.4, cx + hx * t - 0.4, cy + hy * t - 0.4, apex - (hx + hy) * t - 0.6]);

const common = { near: 9000, make: 14000 };
export const TOWERS_NEAR: NearModel[] = [
  { ...common, id: 'one-liberty-near', roofs: 'one-liberty-place', place: ONE.place, square: [-28, -30, 28, 28], reach: 52, height: 290, stands: [0, -30], steps: one,
    boxes: () => { const [cx, cy] = ONE.axis, [o, n, z] = ONE.body, [ad, aw, a] = ONE.arm; return [shade([cx - o, cy - n, cx + o, cy + n], z), shade([cx - n, cy - o, cx + n, cy + o], z), ...helmShade(ONE.axis, ad, aw, a), ...helmShade(ONE.axis, aw, ad, a), ...ONE.stages.flatMap(([h, p]) => helmShade(ONE.axis, h, h, p))]; } },
  { ...common, id: 'two-liberty-near', roofs: 'two-liberty-place', place: TWO.place, square: [-26, -25, 20, 45], reach: 50, height: 252, stands: [0, -28], within: insideTwo, steps: two,
    boxes: () => [shade(TWO.low, TWO.low[4]), shade(TWO.mid, TWO.mid[4]), ...helmShade(TWO.axis, TWO.arm[0], TWO.arm[1], TWO.arm[2]), ...helmShade(TWO.axis, TWO.arm[1], TWO.arm[0], TWO.arm[2]), ...TWO.stages.flatMap(([h, p]) => helmShade(TWO.axis, h, h, p))] },
  { ...common, id: 'comcast-center-near', place: CC.place, square: [-34, -48, 34, 26], reach: 64, height: 299, stands: [0, -44], steps: comcast,
    boxes: () => [shade(CC.main, CC.main[4]), shade(CC.ends, CC.ends[4]), shade(CC.flanks, CC.flanks[4]), ...CC.steps.map(([a, c, d, z]) => shade([a, c, d, -19], z))] },
  { ...common, id: 'comcast-technology-near', place: CT.place, square: [-60, -30, 58, 32], reach: 66, height: 344, stands: [0, -30], steps: technology,
    boxes: () => [shade(CT.podium, CT.podium[4]), shade(CT.main, CT.main[4]), ...CT.flanks.map(q => shade(q, q[4])), ...CT.core.map(q => shade(q, q[4])), shade(CT.lantern, CT.lantern[4])] },
];
