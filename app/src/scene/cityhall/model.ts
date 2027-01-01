/**
 * City Hall in detail: its measured plan, story heights, roofs, and tower stages (city_hall.json, written by
 * tools/make_city_hall.py `model` from the City's 2025 LiDAR and HABS's survey and 1888 section) dressed with the
 * building's order by rule (columns, windows, cornices, dormers, sculpture), read from photographs. The dressing is
 * illustrative detail (DESIGN.md 2 rule 8; docs/design/landmarks.md, "City Hall in detail"): with it off, or far away, the
 * scene draws the measured blocks instead.
 */
import spec from './city_hall.json';
import { arcPoints, at, Builder, face, MAT, norm, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { cornice, entablature, string } from '../detail/order';

export const CITY_HALL = spec;

const STONE: RGB = [222, 216, 202], GRANITE: RGB = [190, 187, 180], CREAM: RGB = [226, 212, 184], SLATE: RGB = [103, 105, 108], IRON: RGB = [204, 211, 214];
const BRONZE: RGB = [74, 82, 78], COPPER: RGB = [126, 156, 144], ROOF: RGB = [126, 126, 124];

// Rule, from photographs (# heuristic): how far the wall stands behind the cornice's edge measured from the air, by piece
const BACK = { wing: 0.75, inter: 0.75, side: 1.75, mid: 1.9 };
const L = spec.levels;
const HC = spec.centre.half, HM = spec.centre.mid, HI = spec.inter.half, CW = spec.corner.wall;

interface FacadeSpec { deg: number; ox: number; oy: number; wing: number; inter: number; side: number; mid: number; sL: number; sR: number; interBack: number; centreBack: number; tower: { s: number; d: number }; passage: number }

function facades(): FacadeSpec[] {
  const c = spec.corner, e = spec.edges, r = spec.roofs, ew = spec.centre.ew;
  const mk = (k: 'south' | 'east' | 'north' | 'west', deg: number, ox: number, oy: number, sL: number, sR: number): FacadeSpec => ({
    deg, ox, oy, sL, sR, wing: e[k].wing - BACK.wing, inter: e[k].inter - BACK.inter, side: e[k].side - BACK.side, mid: e[k].mid - BACK.mid,
    interBack: r[k].inter_back, centreBack: r[k].centre_back, tower: { s: 0, d: r[k].turret }, passage: r[k].passage,
  });
  return [mk('south', 0, 0, 0, -c.x, c.x), mk('east', 90, 0, ew, c.south - ew, c.north - ew), mk('north', 180, 0, 0, -c.x, c.x), mk('west', 270, 0, ew, ew - c.north, ew - c.south)];
}

/** One bay of the wings or the intermediate pavilions: windows on every story. */
function bayOpenings(c: number, kind: 'wing' | 'inter' | 'court'): { base: Opening; first: Opening[]; second: Opening[] } {
  const inter = kind === 'inter', court = kind === 'court', w = inter ? 1.75 : 1.7;
  return {
    base: { c, w: 1.7, z0: 1.3, z1: 3.55, rise: 0.4, depth: 0.7 },
    first: [{ c, w, z0: 7.0, z1: inter ? 10.0 : 10.5, rise: inter ? 0.85 : 0, trim: inter ? 'arch' : court ? 'frame' : 'hood' }, { c, w, z0: 12.25, z1: 14.3, trim: 'frame' }],
    second: [{ c, w, z0: 17.75, z1: 20.7, rise: 0, trim: inter ? 'bow' : court ? 'frame' : 'gable' }, { c, w, z0: 22.3, z1: 23.9, rise: inter ? 0.35 : 0, trim: 'frame' }],
  };
}

/** A run of bays between s0 and s1 at `d`: rusticated basement, two tall stories, pilasters between the bays. */
function bays(b: Builder, f: Face, d: number, s0: number, s1: number, n: number, kind: 'wing' | 'inter' | 'court', skip?: (c: number) => boolean): void {
  const p = (s1 - s0) / n, cs = Array.from({ length: n }, (_, i) => s0 + (i + 0.5) * p), all = cs.map(c => (skip?.(c) ? null : bayOpenings(c, kind)));
  const pick = (g: (o: ReturnType<typeof bayOpenings>) => Opening) => all.flatMap(o => (o ? [g(o)] : []));
  const base = d + 0.32;
  b.with({ color: GRANITE, mat: MAT.rustic, ledge: [L.basement - 0.2, 0.5] }, () => {
    b.wall(f, base, s0, s1, 0, L.basement, pick(o => o.base));
    b.with({ mat: MAT.plain }, () => { for (const o of pick(q => q.base)) b.extrude(f, [[o.c - 0.2, o.z1 + 0.2], [o.c + 0.2, o.z1 + 0.2], [o.c + 0.34, o.z1 + 1.05], [o.c - 0.34, o.z1 + 1.05]], base, base + 0.18); });
  });
  b.with({ mat: MAT.ashlar, ledge: [L.first - 1.5, 0.9] }, () => {
    b.wall(f, d, s0, s1, L.basement, 11.4, pick(o => o.first[0]));
    b.wall(f, d, s0, s1, 11.4, L.first, pick(o => o.first[1]));
  });
  b.with({ mat: MAT.ashlar, ledge: [L.second - 1.75, 1.2] }, () => {
    b.wall(f, d, s0, s1, L.first, 21.75, pick(o => o.second[0]));
    b.wall(f, d, s0, s1, 21.75, L.second, pick(o => o.second[1]));
  });
  for (let i = 0; i <= n; i++) {
    // the outer pilasters stand clear of the corner they end at
    const s = Math.min(s1 - 0.62, Math.max(s0 + 0.62, s0 + i * p)), w = kind === 'court' ? 0.7 : 0.85;
    if (skip?.(s)) continue;
    b.with({ ledge: [L.first - 1.5, 0.9] }, () => b.pilaster(f, s, d, L.basement + 0.35, L.first - 1.5, w, 0.32));
    b.with({ ledge: [L.second - 1.75, 1.2] }, () => b.pilaster(f, s, d, L.first + 0.45, L.second - 1.75, w, 0.32));
  }
  for (const c of cs) if (!skip?.(c)) b.with({ mat: MAT.carved, ao: 0.92 }, () => {   // the panels under the windows
    b.box(f, c - 0.95, c + 0.95, d, d + 0.1, 5.95, 6.6); b.box(f, c - 0.95, c + 0.95, d, d + 0.1, 16.75, 17.35);
  });
}

/** The two main cornices and the string courses along a path of wall. */
function courses(b: Builder, path: P2[], closed: boolean): void {
  b.with({ color: GRANITE }, () => b.sweep(path, closed, [[0.62, 0], [0.62, 0.75], [0.3, 0.95]]));
  b.sweep(path, closed, string(L.basement - 0.2, 0.55, 0.62));
  b.sweep(path, closed, entablature(L.first - 1.5, L.first + 0.05, 0.85));
  b.sweep(path, closed, entablature(L.second - 1.75, L.cornice, 1.0));
}

/** A dormer: a stone front with an arched window between small piers, a pediment, and finials, on the roof's slope. */
function dormer(b: Builder, f: Face, s: number, d: number, z: number, w: number, h: number, back: number, kind: 'gable' | 'bow'): void {
  const o: Opening = { c: s, w: w * 0.46, z0: z + h * 0.12, z1: z + h * 0.52, rise: w * 0.16, depth: 0.3 };
  b.with({ ledge: [z + h * 0.72, 0.3] }, () => b.wall(f, d, s - w / 2, s + w / 2, z, z + h * 0.74, [o]));
  b.with({ ao: 0.8 }, () => {
    b.poly([at(f, s + w / 2, d, z), at(f, s + w / 2, d - back, z), at(f, s + w / 2, d - back, z + h * 0.74), at(f, s + w / 2, d, z + h * 0.74)]);
    b.poly([at(f, s - w / 2, d - back, z), at(f, s - w / 2, d, z), at(f, s - w / 2, d, z + h * 0.74), at(f, s - w / 2, d - back, z + h * 0.74)]);
  });
  for (const e of [-1, 1]) {
    b.box(f, s + e * w * 0.38 - w * 0.08, s + e * w * 0.38 + w * 0.08, d, d + 0.2, z, z + h * 0.7);
    // the scrolls that brace it
    b.with({ mat: MAT.carved }, () => { const q: P2[] = [[s + e * w * 0.5, z], [s + e * w * 0.78, z], [s + e * w * 0.74, z + h * 0.14], [s + e * w * 0.58, z + h * 0.24], [s + e * w * 0.5, z + h * 0.5]]; b.extrude(f, e > 0 ? q : q.reverse(), d - 0.35, d - 0.02); });
  }
  b.box(f, s - w * 0.56, s + w * 0.56, d - back, d + 0.32, z + h * 0.7, z + h * 0.78, { bottom: true });
  const top = z + h * 0.78;
  if (kind === 'gable') b.gable(f, d - 0.1, s, top, w * 1.12, h * 0.2, 0.42, 0.16); else b.bow(f, d - 0.1, s, top, w * 1.12, h * 0.2, 0.42, 0.16);
  b.with({ mat: MAT.slate, color: SLATE }, () => {
    const rise = h * 0.18, l = s - w * 0.5, r = s + w * 0.5;
    b.poly([at(f, l, d, top), at(f, s, d, top + rise), at(f, s, d - back, top + rise), at(f, l, d - back, top)]);
    b.poly([at(f, s, d, top + rise), at(f, r, d, top), at(f, r, d - back, top), at(f, s, d - back, top + rise)]);
  });
  const [x, y] = at(f, s, d + 0.1, 0), zt = top + h * 0.19;
  b.lathe(x, y, [[0.09, zt], [0.09, zt + 0.14], [0.2, zt + 0.32], [0.2, zt + 0.46], [0.05, zt + 0.62], [0.001, zt + 0.95]], 8);
}
/** The small copper dormers above. */
function copperDormer(b: Builder, f: Face, s: number, d: number, z: number, back: number): void {
  b.with({ color: COPPER, mat: MAT.copper }, () => {
    const o: Opening = { c: s, w: 0.62, z0: z + 0.3, z1: z + 0.75, rise: 0.3, depth: 0.2, fill: 'dark' };
    b.wall(f, d, s - 0.62, s + 0.62, z, z + 1.1, [o]);
    b.box(f, s - 0.62, s + 0.62, d - back, d - 0.01, z, z + 1.1);
    b.bow(f, d - 0.12, s, z + 1.1, 1.5, 0.42, 0.34, 0.12);
    b.box(f, s - 0.6, s + 0.6, d - back, d - 0.1, z + 1.1, z + 1.36);
  });
}

/** A mansard over a rectangle of a face (s0..s1, back at `d0`, eaves at `d1`): slate slopes on three sides, a white
 *  cornice at the top edge and white ribs up the hips, and the flat roof. `curve` bows the slopes out. */
function mansard(b: Builder, f: Face, s0: number, s1: number, d0: number, d1: number, z0: number, z1: number, inset: number, curve = 0, sideInset = inset): void {
  const n = curve > 0 ? 6 : 1, line = Array.from({ length: n + 1 }, (_, i): P2 => { const t = i / n; return [t ** (1 + curve * 1.6), z0 + (z1 - z0) * t]; });
  const c = ([k, z]: P2): [P3, P3, P3, P3] => [at(f, s0 + sideInset * k, d0, z), at(f, s0 + sideInset * k, d1 - inset * k, z), at(f, s1 - sideInset * k, d1 - inset * k, z), at(f, s1 - sideInset * k, d0, z)];
  b.with({ mat: MAT.slate, color: SLATE, ledge: [z1, 0.6] }, () => {
    for (let i = 0; i < n; i++) { const p = c(line[i]), q = c(line[i + 1]); for (let k = 0; k < 3; k++) b.poly([p[k], p[k + 1], q[k + 1], q[k]]); }
  });
  b.with({ mat: MAT.ashlar }, () => { for (let i = 0; i < n; i++) { const p = c(line[i]), q = c(line[i + 1]); b.poly([p[3], p[0], q[0], q[3]]); } });
  for (const e of [1, 2]) for (let i = 0; i < n; i++) {
    const out = norm([f.dx + f.sx * (e === 1 ? -1 : 1), f.dy + f.sy * (e === 1 ? -1 : 1), 0.4]);
    b.beam(c(line[i])[e], c(line[i + 1])[e], 0.62, 0.16, out);
    const m = (z: number, l: P2) => at(f, (e === 1 ? s0 + sideInset * l[0] + 0.75 : s1 - sideInset * l[0] - 0.75), d1 - inset * l[0], z);
    if (curve > 0) b.beam(m(line[i][1], line[i]), m(line[i + 1][1], line[i + 1]), 0.34, 0.1, norm([f.dx, f.dy, 0.3]));
  }
  const i = sideInset, path = ([[s0 + i, d0], [s0 + i, d1 - inset], [s1 - i, d1 - inset], [s1 - i, d0]] as P2[]).map(p => at(f, p[0], p[1], 0).slice(0, 2) as P2);
  b.sweep(path, false, [[0, z1 - 0.3], ...cornice(z1 - 0.1, 0.75, 0.55).slice(1), [-0.35, z1 + 0.65], [-0.35, z1]]);
  b.blocks(f, s0 + i, s1 - i, d1 - inset, 0.36, z1 + 0.02, z1 + 0.24, 0.8);
  b.with({ mat: MAT.roof, color: ROOF }, () => b.poly([at(f, s0 + i, d1 - inset, z1), at(f, s1 - i, d1 - inset, z1), at(f, s1 - i, d0, z1), at(f, s0 + i, d0, z1)]));
}

/** A tier of columns with their pedestals and the entablature that breaks forward over them, for pairs at `ss`. */
function columnTier(b: Builder, f: Face, d: number, groups: number[][], zf: number, z0: number, z1: number, ze: number, r: number, out: number): void {
  const a = out - r * 1.5;   // the columns' axis from the wall
  for (const g of groups) {
    const s0 = g[0] - r * 1.75, s1 = g[g.length - 1] + r * 1.75;
    b.box(f, s0, s1, d, d + out + r * 0.25, zf, z0);
    b.sweep(b.jut(f, s0, s1, d, out + r * 0.25), false, string(z0 - 0.32, 0.32, 0.14));
    b.sweep(b.jut(f, s0, s1, d, out + r * 0.25), false, [[0.12, zf], [0.12, zf + 0.35], [0, zf + 0.45]]);
    b.with({ ledge: [z1, 1.2] }, () => {
      for (const s of g) b.column(f, s, d + a, z0, z1, r);
      b.with({ ao: 0.72 }, () => { for (const s of g) b.pilaster(f, s, d, z0, z1, r * 1.7, 0.14); });
    });
    const j = b.jut(f, s0, s1, d, out);
    b.box(f, s0, s1, d, d + out, z1, ze - 0.3, { bottom: true });
    b.sweep(j, false, entablature(z1, ze, 0.75, 0.05));
    b.blocks(f, s0, s1, d + out, 0.42, z1 + (ze - z1) * 0.55, z1 + (ze - z1) * 0.76, 0.75);
  }
}

/** The centre pavilion of a side: the great portal, paired columns in three tiers, and the sculptured pediment. */
function centre(b: Builder, f: Face, S: FacadeSpec): void {
  const { side, mid } = S, T = spec.centre.tiers, [t1, t2, t3] = T;
  const P: Opening = { c: 0, w: spec.portal.width, z0: 0, z1: spec.portal.height - spec.portal.width / 2, rise: spec.portal.width / 2, depth: 1.5, fill: 'open' };
  // the middle: portal, the arched window over it, the three arches of the third story
  b.with({ mat: MAT.ashlar, ledge: [t1.top, 1.4] }, () => b.wall(f, mid, -HM, HM, 0, t1.floor, [P]));
  b.band(f, [[-P.w / 2, 0.8], ...arcPoints(P, 18), [P.w / 2, 0.8]], [[-P.w / 2 - 0.7, 0.8], ...arcPoints(P, 18, 0.7), [P.w / 2 + 0.7, 0.8]], mid, mid + 0.3);
  b.with({ mat: MAT.carved }, () => {
    b.extrude(f, [[-0.4, spec.portal.height - 0.15], [0.4, spec.portal.height - 0.15], [0.62, spec.portal.height + 1.25], [-0.62, spec.portal.height + 1.25]], mid, mid + 0.75);
    for (const e of [-1, 1]) { const q: P2[] = [[e * 1.1, spec.portal.height + 0.9], [e * 2.75, spec.portal.height + 0.9], [e * 2.75, spec.portal.height - 1.0], [e * 2.35, spec.portal.height - 0.35]]; b.extrude(f, e < 0 ? q : q.reverse(), mid, mid + 0.22); }
  });
  b.box(f, -2.3, 2.3, mid, mid + 0.18, spec.portal.height + 1.4, t1.top - 0.2);
  b.with({ mat: MAT.ashlar, ledge: [t2.top, 1.4] }, () => {
    b.wall(f, mid, -HM, HM, t1.floor, t2.floor, [
      { c: -1.95, w: 0.75, z0: t1.floor + 1.7, z1: t1.floor + 5.0, trim: 'none' }, { c: 0, w: 2.3, z0: t1.floor + 1.7, z1: t1.floor + 5.2, rise: 1.15, depth: 0.6, trim: 'arch' }, { c: 1.95, w: 0.75, z0: t1.floor + 1.7, z1: t1.floor + 5.0, trim: 'none' }]);
  });
  for (const e of [-1, 1]) for (const s of [1.42, 2.5]) b.column(f, e * s, mid + 0.22, t1.floor + 1.5, t1.floor + 5.0, 0.17, 8);
  for (const e of [-1, 1]) { b.box(f, e > 0 ? 1.25 : -2.7, e > 0 ? 2.7 : -1.25, mid, mid + 0.42, t1.floor + 5.0, t1.floor + 5.35, { bottom: true }); b.with({ mat: MAT.plain }, () => b.figure(f, e * 1.95, mid + 0.3, t1.floor + 5.35, 1.9, 1.35)); }
  b.with({ mat: MAT.ashlar, ledge: [t3.top, 1.2] }, () => b.wall(f, mid, -HM, HM, t2.floor, L.attic, [-1.65, 0, 1.65].map(c => ({ c, w: 1.15, z0: t2.floor + 1.9, z1: t2.floor + 4.6, rise: 0.57, trim: 'arch' as const }))));
  b.balustrade(f, -2.9, 2.9, mid + 0.35, t2.floor + 0.1, 1.2);
  // the sides
  for (const e of [-1, 1]) {
    const s0 = e < 0 ? -HC : HM, s1 = e < 0 ? -HM : HC, c = e * (HM + 2.55);
    b.with({ mat: MAT.ashlar, ledge: [t1.top, 1.4] }, () => { b.wall(f, side, s0, s1, 0, 10.2, [{ c, w: 1.7, z0: 4.2, z1: 8.0, trim: 'gable' }]); b.wall(f, side, s0, s1, 10.2, t1.floor, []); });
    b.with({ mat: MAT.ashlar, ledge: [t2.top, 1.4] }, () => { b.wall(f, side, s0, s1, t1.floor, 22.4, [{ c, w: 1.7, z0: t1.floor + 1.8, z1: t1.floor + 4.4, trim: 'hood' }]); b.wall(f, side, s0, s1, 22.4, t2.floor, []); });
    b.with({ mat: MAT.ashlar, ledge: [t3.top, 1.2] }, () => b.wall(f, side, s0, s1, t2.floor, L.attic, [{ c, w: 1.5, z0: t2.floor + 1.9, z1: t2.floor + 4.2, rise: 0.75, trim: 'arch' }]));
    for (const z of [12.4, 23.5]) b.roundel(f, side, c, z, 0.5, 0.36);
    b.with({ mat: MAT.carved }, () => { b.box(f, c - 1.4, c + 1.4, side, side + 0.12, 13.6, 14.0); b.figure(f, c - e * 1.35, side + 0.45, t2.floor + 1.2, 2.6, 1.3); });
    // the return of the middle and the pavilion's flank
    b.with({ mat: MAT.ashlar }, () => {
      const wall = (s: number, d0: number, d1: number) => { const q = [at(f, s, d1, 0), at(f, s, d0, 0), at(f, s, d0, L.attic), at(f, s, d1, L.attic)]; b.poly(e > 0 ? q : q.reverse()); };
      wall(e * HM, side, mid); wall(e * HC, S.centreBack, side);
    });
  }
  const pathMid = b.jut(f, -HM, HM, mid, 0, 2.2), pathAll = b.jut(f, -HC, HC, side, 0, side - S.centreBack);
  for (const p of [pathAll, pathMid]) {
        b.sweep(p, false, entablature(t1.top, t1.floor, 0.8));
    b.sweep(p, false, entablature(t2.top, t2.floor, 0.95));
    b.sweep(p, false, entablature(t3.top, t3.floor, 0.9));
  }
  for (const e of [-1, 1]) b.with({ color: GRANITE }, () => b.box(f, e < 0 ? -HC - 0.3 : HM, e < 0 ? -HM : HC + 0.3, side - 1, side + 0.3, 0, 1.7));
  const pairs = [[-5.95, -4.2], [4.2, 5.95]], outer = [[-HC + 0.95, -HC + 2.55], [HC - 2.55, HC - 0.95]], tiers = [t1, t2, t3];
  tiers.forEach((t, i) => {
    const zf = i === 0 ? 0 : tiers[i - 1].floor;
    columnTier(b, f, mid, pairs, zf, t.foot, t.top, t.floor, t.r, 1.85 - i * 0.12);
    columnTier(b, f, side, outer, zf, t.foot, t.top, t.floor, t.r * 0.92, 1.65 - i * 0.12);
    columnTier(b, f, side, [[-HM - 0.75], [HM + 0.75]], zf, t.foot, t.top, t.floor, t.r * 0.88, 1.5 - i * 0.12);
  });
  // the bowed pediment with its sculpture, and the attic
  b.bow(f, mid + 0.4, 0, t3.floor, HM * 2 + 0.4, 2.9, 1.7, 0.62);
  b.with({ mat: MAT.plain }, () => { b.figure(f, 0, mid + 1.0, t3.floor + 0.1, 2.0, 1.6); for (const e of [-1, 1]) b.limb([[...at(f, e * 0.8, mid + 1.1, t3.floor + 0.9), 0.5], [...at(f, e * 2.0, mid + 1.1, t3.floor + 0.62), 0.42], [...at(f, e * 3.6, mid + 1.0, t3.floor + 0.3), 0.2]], 7); });
  b.with({ ledge: [L.attic, 0.7] }, () => b.sweep(pathAll, false, [[-0.5, t3.floor], [-0.5, L.attic - 0.9], ...cornice(L.attic - 0.9, 0.95, 0.9).slice(1).map(([a, z]) => [a - 0.5, z] as P2)]));
  mansard(b, f, -HC + 0.7, HC - 0.7, S.centreBack, side - 0.6, L.attic, L.centre_roof, 2.0, 1, 1.9);
  for (const e of [-1, 1]) {   // the round dormers with a ball on top, either side
    const s = e * 9.9, d = side - 0.1, z = L.attic + 0.1;
    b.with({ mat: MAT.carved }, () => b.box(f, s - 0.95, s + 0.95, d - 2.2, d, z, z + 1.2));
    b.wall(f, d, s - 0.95, s + 0.95, z + 1.2, z + 1.35);
    b.wall(f, d, s - 0.95, s + 0.95, z + 1.35, z + 2.7); b.roundel(f, d, s, z + 2.0, 0.45, 0.24); b.box(f, s - 0.95, s + 0.95, d - 2.2, d - 0.35, z + 1.2, z + 2.7);
    b.bow(f, d - 0.2, s, z + 2.7, 2.3, 0.7, 0.45, 0.2);
    const [x, y] = at(f, s, d, 0); b.lathe(x, y, [[0.14, z + 3.35], [0.14, z + 3.6], [0.34, z + 3.85], [0.34, z + 4.1], [0.06, z + 4.4], [0.001, z + 5.0]], 8);
  }
  crown(b, f, S);
  passage(b, f, S, P);
}

/** The great dormer's sill, just over the pediment. HABS: 37 ft tall. */
const t3Top = () => L.attic + 0.7;
/** The steep frustum over a centre pavilion, with its great dormer and caryatids on the outer face. */
function crown(b: Builder, f: Face, S: FacadeSpec): void {
  const C = spec.crown, [x, y] = at(f, 0, S.tower.d, 0), turn = Math.atan2(f.sy, f.sx);
  const h = (z: number) => C.foot + (C.top - C.foot) * (z - L.attic) / (C.cornice - L.attic);
  b.with({ mat: MAT.slate, color: SLATE }, () => b.stack(x, y, 4, [[C.foot, L.attic], [C.top, C.cornice]], turn));
  b.stack(x, y, 4, cornice(C.cornice - 1.1, 1.7, 0.75).map(([a, z]) => [a + C.top, z] as P2), turn);
  b.with({ mat: MAT.slate, color: SLATE }, () => b.stack(x, y, 4, [[C.top + 0.1, C.cornice + 0.65], [0.5, C.peak]], turn));
  b.lathe(x, y, [[0.5, C.peak - 0.1], [0.5, C.peak + 0.2], [0.14, C.peak + 0.5], [0.24, C.peak + 0.9], [0.05, C.peak + 1.2], [0.04, C.peak + 3.4], [0.001, C.peak + 3.5]], 8);
  for (let k = 0; k < 4; k++) {   // each face: white hips, blocks under the cornice, a dormer
    const g = face(Math.round(turn * 180 / Math.PI) + 90 * k, x, y), front = k === 0;
    for (const e of [-1, 1]) b.beam(at(g, e * (h(L.attic) - 0.45), h(L.attic), L.attic), at(g, e * (C.top - 0.45), C.top, C.cornice - 0.9), 0.95, 0.2, norm([g.dx, g.dy, 0.15]));
    b.blocks(g, -C.top, C.top, C.top, 0.55, C.cornice - 0.5, C.cornice - 0.2, 0.8);
    const z0 = front ? t3Top() : L.centre_roof + 0.4;
    if (front) {
      const d = h(z0) + 1.0, w = 5.2, H = 11.2, o: Opening = { c: 0, w: 2.0, z0: z0 + 1.7, z1: z0 + 5.4, rise: 1.0, depth: 0.6, trim: 'arch' };
      b.box(g, -w / 2 - 0.5, w / 2 + 0.5, d - 2.5, d + 0.5, z0 - 0.8, z0 + 0.4);
      b.with({ ledge: [z0 + H * 0.68, 0.6] }, () => b.wall(g, d, -w / 2, w / 2, z0, z0 + H * 0.7, [o]));
      b.box(g, -w / 2, w / 2, d - 4, d - 0.62, z0, z0 + H * 0.7);
      for (const e of [-1, 1]) { b.with({ mat: MAT.plain }, () => b.figure(g, e * 1.85, d + 0.35, z0 + 0.4, 5.9, 0.95)); b.box(g, e * 1.85 - 0.55, e * 1.85 + 0.55, d, d + 0.8, z0 + 6.25, z0 + H * 0.7, { bottom: true }); }
      b.sweep(b.jut(g, -w / 2, w / 2, d, 0.35), false, entablature(z0 + H * 0.62, z0 + H * 0.76, 0.6));
      b.bow(g, d - 0.3, 0, z0 + H * 0.76, w + 1.6, 1.7, 1.1, 0.4);
      b.with({ mat: MAT.plain }, () => { b.figure(g, 0, d + 0.4, z0 + H * 0.9, 1.7, 1.7); for (const e of [-1, 1]) b.limb([[...at(g, e * 0.5, d + 0.3, z0 + H * 0.98), 0.4], [...at(g, e * 1.7, d + 0.3, z0 + H * 0.9), 0.34], [...at(g, e * 2.8, d + 0.2, z0 + H * 0.84), 0.12]], 7); });
      b.with({ mat: MAT.slate, color: SLATE }, () => b.box(g, -w / 2, w / 2, d - 4, d - 0.3, z0 + H * 0.7, z0 + H * 0.84));
    } else dormer(b, g, 0, h(z0) + 0.15, z0, 2.8, 5.0, 2.0, 'bow');
  }
}

/** The way through under a pavilion: a barrel vault to the courtyard. */
function passage(b: Builder, f: Face, S: FacadeSpec, P: Opening): void {
  const d1 = S.mid - 1.5, d0 = S.passage, n = 6, top = arcPoints(P, 12);
  for (let i = 0; i < n; i++) {
    const a = d1 + (d0 - d1) * i / n, c = d1 + (d0 - d1) * (i + 1) / n, shade = (t: number) => 0.62 - 0.36 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
    b.with({ ao: shade((i + 0.5) / n), color: CREAM, mat: MAT.ashlar }, () => {
      const line: P2[] = [[-P.w / 2, 0], ...top, [P.w / 2, 0]];
      for (let k = 0; k + 1 < line.length; k++) b.poly([at(f, line[k][0], c, line[k][1]), at(f, line[k + 1][0], c, line[k + 1][1]), at(f, line[k + 1][0], a, line[k + 1][1]), at(f, line[k][0], a, line[k][1])]);
    });
  }
  if (S.deg === 180) b.with({ mat: MAT.dark, color: [44, 41, 38] }, () => b.rect(f, -P.w / 2, P.w / 2, d0, 0, spec.portal.height));
}

/** One outer face of a corner pavilion, `f` centred on the pavilion's axis. */
function cornerFace(b: Builder, f: Face, exposed: boolean): void {
  const w = CW, pier = 1.75;
  if (!exposed) { b.with({ mat: MAT.ashlar }, () => b.rect(f, -w, w, w, 0, L.second)); return; }
  b.with({ color: GRANITE, mat: MAT.rustic, ledge: [L.basement - 0.2, 0.5] }, () => b.wall(f, w + 0.32, -w - 0.32, w + 0.32, 0, L.basement, [{ c: 0, w: 1.9, z0: 1.3, z1: 3.5, rise: 0.5, depth: 0.8 }]));
  const stories: [number, number, number][] = [[L.basement, L.first, L.first - 1.5], [L.first, L.second, L.second - 1.75]];
  stories.forEach(([z0, z1, zc], i) => {
    b.with({ mat: MAT.ashlar, ledge: [zc, 1.3] }, () => {
      b.wall(f, w, -w + pier, w - pier, z0, z1, [{ c: 0, w: 2.5, z0: z0 + 1.5, z1: z0 + (i ? 5.2 : 6.3), rise: 1.25, depth: 0.75, trim: 'arch' }]);
    });
    for (const e of [-1, 1]) b.with({ mat: MAT.rustic, ledge: [zc, 1.0] }, () => { b.rect(f, e < 0 ? -w : w - pier, e < 0 ? -w + pier : w, w + 0.2, z0, z1); b.rect(face(0), 0, 0, 0, 0, 0); });
    for (const e of [-1, 1]) b.with({ mat: MAT.ashlar }, () => { const s = e * (w - pier), q = [at(f, s, w, z0), at(f, s, w + 0.2, z0), at(f, s, w + 0.2, z1), at(f, s, w, z1)]; b.poly(e < 0 ? q.reverse() : q); });
    columnTier(b, f, w, [[-4.95, -3.35], [3.35, 4.95]], z0, z0 + (i ? 1.0 : 1.3), zc, z1 + (i ? 0.4 : 0), i ? 0.44 : 0.5, 1.4);
    b.with({ mat: MAT.plain }, () => { for (const e of [-1, 1]) b.limb([[...at(f, e * 0.5, w + 0.15, z0 + (i ? 7.0 : 8.1)), 0.26], [...at(f, e * 1.5, w + 0.15, z0 + (i ? 6.6 : 7.7)), 0.24], [...at(f, e * 2.1, w + 0.1, z0 + (i ? 5.7 : 6.8)), 0.12]], 6); });
  });
  b.gable(f, w + 0.2, 0, L.cornice, 12.4, 2.3, 1.7, 0.42);
  // the great dormer
  const M = spec.corner, z = L.cornice + 1.9, h = (q: number) => M.foot + (M.top - M.foot) * (q - L.cornice) / (M.cornice - L.cornice);
  const d = h(z) + 0.55, H = 9.0;
  b.box(f, -2.7, 2.7, d - 1.6, d + 0.35, z - 1.6, z + 0.35);
  b.with({ ledge: [z + H * 0.62, 0.5] }, () => b.wall(f, d, -2.05, 2.05, z, z + H * 0.64, [{ c: 0, w: 1.7, z0: z + 1.0, z1: z + 3.6, rise: 0.85, depth: 0.5, trim: 'arch' }]));
  b.box(f, -2.05, 2.05, d - 3.6, d - 0.52, z, z + H * 0.64);
  for (const e of [-1, 1]) b.with({ mat: MAT.carved }, () => {
    b.figure(f, e * 1.62, d + 0.22, z + 0.35, 4.2, 0.9);
    const q: P2[] = [[e * 2.05, z], [e * 3.2, z], [e * 3.1, z + 1.2], [e * 2.5, z + 1.9], [e * 2.05, z + 4.2]]; b.extrude(f, e > 0 ? q : q.reverse(), d - 0.7, d - 0.05);
  });
  b.sweep(b.jut(f, -2.05, 2.05, d, 0.35), false, entablature(z + H * 0.56, z + H * 0.7, 0.5));
  b.bow(f, d - 0.3, 0, z + H * 0.7, 5.2, 1.4, 1.0, 0.34);
  b.with({ mat: MAT.plain }, () => b.figure(f, 0, d + 0.3, z + H * 0.82, 1.5, 1.6));
  b.with({ mat: MAT.slate, color: SLATE }, () => b.box(f, -2.05, 2.05, d - 3.6, d - 0.3, z + H * 0.64, z + H * 0.8));
}

function corners(b: Builder): void {
  const M = spec.corner;
  for (const [x, y, out] of [[-M.x, M.north, [180, 270]], [M.x, M.north, [90, 180]], [M.x, M.south, [0, 90]], [-M.x, M.south, [270, 0]]] as [number, number, number[]][]) {
    for (const deg of [0, 90, 180, 270]) cornerFace(b, face(deg, x, y), out.includes(deg));
    const sq = ([[-CW, -CW], [CW, -CW], [CW, CW], [-CW, CW]] as P2[]).map(([a, c]) => [x + a, y + c] as P2);
    courses(b, sq, true);
    for (const deg of out) { const f = face(deg, x, y); b.blocks(f, -CW, CW, CW, 0.8, L.cornice - 0.98, L.cornice - 0.6); }
    b.with({ mat: MAT.slate, color: SLATE, ledge: [M.cornice, 0.8] }, () => b.stack(x, y, 4, [[M.foot, L.cornice], [M.top, M.cornice]]));
    b.with({ mat: MAT.roof, color: ROOF }, () => b.stack(x, y, 4, [[CW + 0.4, L.cornice + 0.1], [M.foot - 0.4, L.cornice + 0.1]]));
    b.stack(x, y, 4, cornice(M.cornice - 0.8, 1.8, 0.85).map(([a, z]) => [a + M.top, z] as P2));
    b.with({ mat: MAT.slate, color: SLATE }, () => b.stack(x, y, 4, [[M.top + 0.25, M.cornice + 1.0], [0.35, M.peak]]));
    b.lathe(x, y, [[0.36, M.peak - 0.1], [0.36, M.peak + 0.2], [0.12, M.peak + 0.45], [0.24, M.peak + 0.8], [0.05, M.peak + 1.1], [0.05, M.peak + 6.5], [0.13, M.peak + 6.6], [0.001, M.peak + 6.8]], 8);
    for (const deg of [0, 90, 180, 270]) {
      const f = face(deg, x, y);
      for (const e of [-1, 1]) b.beam(at(f, e * (M.foot - 0.4), M.foot, L.cornice), at(f, e * (M.top - 0.4), M.top, M.cornice - 0.7), 0.85, 0.2, norm([f.dx, f.dy, 0.2]));
      b.blocks(f, -M.top, M.top, M.top, 0.6, M.cornice - 0.2, M.cornice + 0.1, 0.75);
    }
  }
}

/** The wings and intermediate pavilions of a side, and their roofs. */
function wings(b: Builder, f: Face, S: FacadeSpec): void {
  const { wing, inter, sL, sR } = S, a = sL + CW, c = sR - CW;
  bays(b, f, wing, a, -HI, 4, 'wing'); bays(b, f, wing, HI, c, 4, 'wing');
  bays(b, f, inter, -HI, -HC, 3, 'inter'); bays(b, f, inter, HC, HI, 3, 'inter');
  const P = (s: number, d: number) => at(f, s, d, 0).slice(0, 2) as P2;
  for (const path of [[P(a - 0.3, wing), P(-HI, wing), P(-HI, inter), P(-HC + 0.3, inter)], [P(HC - 0.3, inter), P(HI, inter), P(HI, wing), P(c + 0.3, wing)]]) courses(b, path, false);
  for (const e of [-1, 1]) b.with({ mat: MAT.ashlar }, () => { const q = [at(f, e * HI, inter, 0), at(f, e * HI, wing, 0), at(f, e * HI, wing, L.second), at(f, e * HI, inter, L.second)]; b.poly(e > 0 ? q : q.reverse()); });
  for (const [s0, s1, d] of [[a, -HI, wing], [HI, c, wing], [-HI, -HC, inter], [HC, HI, inter]]) b.blocks(f, s0, s1, d, 0.85, L.cornice - 0.98, L.cornice - 0.6);
  // the wings' roof: a straight mansard between the pavilions, with its dormers
  const R = L.wing_roof, z0 = L.cornice + 0.1;
  const slope = (s0: number, s1: number, n: number) => {
    b.with({ mat: MAT.slate, color: SLATE, ledge: [R, 0.6] }, () => b.poly([at(f, s0, wing + 0.1, z0), at(f, s1, wing + 0.1, z0), at(f, s1, wing - 1.9, R), at(f, s0, wing - 1.9, R)]));
    b.sweep([P(s0, wing - 1.9), P(s1, wing - 1.9)], false, [[0, R - 0.3], ...cornice(R - 0.1, 0.75, 0.55).slice(1), [-0.35, R + 0.65], [-0.35, R - 0.5]]);
    b.blocks(f, s0, s1, wing - 1.9, 0.36, R + 0.02, R + 0.24, 0.8);
    b.box(f, s0, s1, wing - 0.2, wing + 0.55, z0, z0 + 0.7);
    const p = (s1 - s0) / n;
    for (let i = 0; i < n; i++) { const s = s0 + (i + 0.5) * p; dormer(b, f, s, wing + 0.12, z0 + 0.55, 2.3, 5.0, 2.0, 'gable'); copperDormer(b, f, s + (i < n - 1 ? p / 2 : -p / 2) * 0, wing - 0.85, R - 2.4, 1.2); }
  };
  slope(a, -HI, 4); slope(HI, c, 4);
  // the intermediate pavilions' taller roof, bowed
  for (const [s0, s1] of [[-HI, -HC], [HC, HI]]) {
    mansard(b, f, s0, s1, S.interBack, inter + 0.1, z0, L.inter_roof, 2.6, 0.7, 1.6);
    b.box(f, s0, s1, inter - 0.2, inter + 0.55, z0, z0 + 0.7);
    const p = (s1 - s0) / 3;
    for (let i = 0; i < 3; i++) { dormer(b, f, s0 + (i + 0.5) * p, inter + 0.5, z0 + 0.55, 2.4, 5.4, 2.3, 'bow'); if (i < 2) copperDormer(b, f, s0 + (i + 1) * p, inter - 0.35, z0 + 6.6, 1.6); }
  }
  // the centre pavilion's back wall
  b.with({ mat: MAT.ashlar }, () => b.poly([at(f, HC, S.centreBack, L.flat - 1), at(f, -HC, S.centreBack, L.flat - 1), at(f, -HC, S.centreBack, L.attic + 0.1), at(f, HC, S.centreBack, L.attic + 0.1)]));
}

/** A flat roof over what `inside` holds, cut at the given lines. */
function flat(b: Builder, xs: number[], ys: number[], z: number, inside: (x: number, y: number) => boolean): void {
  const X = [...new Set(xs)].sort((p, q) => p - q), Y = [...new Set(ys)].sort((p, q) => p - q);
  b.with({ mat: MAT.roof, color: ROOF }, () => {
    for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++) if (inside((X[i] + X[i + 1]) / 2, (Y[j] + Y[j + 1]) / 2)) b.poly([[X[i], Y[j], z], [X[i + 1], Y[j], z], [X[i + 1], Y[j + 1], z], [X[i], Y[j + 1], z]]);
  });
}

/** The courtyard's walls, its turrets, the light wells, the roofs between, and the blocks that stand on them. */
function inside(b: Builder, S: FacadeSpec[]): void {
  const C = spec.court, W = spec.wells, w = spec.portal.width / 2 + 0.9;
  const line = (f: Face, d: number, s0: number, s1: number, n: number, portal?: number) => {
    const near = (c: number) => portal !== undefined && Math.abs(c - portal) < w + 1.6;
    if (portal === undefined) bays(b, f, d, s0, s1, n, 'court');
    else {
      const l = portal - w - 1.7, r = portal + w + 1.7, k = Math.max(1, Math.round((l - s0) / 5)), m = Math.max(1, Math.round((s1 - r) / 5));
      if (l - s0 > 2) bays(b, f, d, s0, l, k, 'court', near); if (s1 - r > 2) bays(b, f, d, r, s1, m, 'court', near);
      const P: Opening = { c: portal, w: spec.portal.width, z0: 0, z1: spec.portal.height - spec.portal.width / 2, rise: spec.portal.width / 2, depth: 0.6, fill: 'open' };
      b.with({ mat: MAT.ashlar, ledge: [L.first - 1.4, 0.8] }, () => b.wall(f, d + 0.1, l, r, 0, L.first, [P]));
      b.band(f, [[P.c - P.w / 2, 0.6], ...arcPoints(P, 16), [P.c + P.w / 2, 0.6]], [[P.c - P.w / 2 - 0.6, 0.6], ...arcPoints(P, 16, 0.6), [P.c + P.w / 2 + 0.6, 0.6]], d + 0.1, d + 0.45);
      b.with({ mat: MAT.ashlar, ledge: [L.second - 1.75, 1.2] }, () => b.wall(f, d, l, r, L.first, L.second, [{ c: portal - 2.6, w: 1.5, z0: 18, z1: 21.6, rise: 0.75, trim: 'arch' }, { c: portal, w: 1.9, z0: 18, z1: 21.6, rise: 0.95, trim: 'arch' }, { c: portal + 2.6, w: 1.5, z0: 18, z1: 21.6, rise: 0.75, trim: 'arch' }]));
      for (const e of [-1, 1]) for (const [z0, z1] of [[0.3, L.first - 1.5], [L.first + 0.45, L.second - 1.75]]) b.pilaster(f, portal + e * (w + 0.75), d + 0.1, z0, z1, 0.95, 0.4);
    }
  };
  b.with({ color: CREAM }, () => {
    const wF = face(90, 0, 0), eF = face(270, 0, 0), sF = face(180, 0, 0), nF = face(0, 0, 0), ew = spec.centre.ew;
    // the west range's courtyard wall faces east, and so on round
    line(wF, -C.x, C.south, C.north, 0, ew); line(eF, -C.x, -C.north, -C.south, 0, -ew);
    line(sF, C.south, -C.x, -C.recess.half, 5); line(sF, C.south, C.recess.half, C.x, 5);
    line(sF, C.recess.south, -C.recess.half, C.recess.half, 1, 0);
    line(wF, -C.recess.half, C.recess.south, C.south, 3); line(eF, -C.recess.half, -C.south, -C.recess.south, 3);
    line(nF, -C.north, -C.x, -spec.tower.half + 0.5, 4); line(nF, -C.north, spec.tower.half + 1, C.x, 4);
    const ring: P2[] = [[-C.x, C.north], [C.x, C.north], [C.x, C.south], [C.recess.half, C.south], [C.recess.half, C.recess.south], [-C.recess.half, C.recess.south], [-C.recess.half, C.south], [-C.x, C.south]];
    courses2(b, ring);
    // its mansard, set back over the cornice
    b.with({ mat: MAT.slate, color: SLATE }, () => b.sweep(ring, true, [[-0.1, L.cornice + 0.1], [-2.1, L.wing_roof - 0.4]]));
    b.with({ color: STONE }, () => b.sweep(ring, true, [[-2.1, L.wing_roof - 0.5], [-1.6, L.wing_roof - 0.1], [-1.6, L.wing_roof + 0.4], [-2.4, L.wing_roof + 0.45], [-2.4, L.flat]]));
    for (const [f, d, s0, s1, n] of [[wF, -C.x, C.south + 2.5, spec.block.south - 0.8, 1], [wF, -C.x, spec.block.north + 0.8, C.north - 2.5, 5], [eF, -C.x, -C.north + 2.5, -spec.block.north - 0.8, 5], [eF, -C.x, -spec.block.south + 0.8, -C.south - 2.5, 1], [sF, C.south, -C.x + 3, -C.recess.half - 4.5, 4], [sF, C.south, C.recess.half + 4.5, C.x - 3, 4], [nF, -C.north, -C.x + 3, -spec.tower.half - 2, 3], [nF, -C.north, spec.tower.half + 2, C.x - 3, 3]] as [Face, number, number, number, number][]) {
      for (let i = 0; i < n; i++) dormer(b, f, s0 + (i + 0.5) * (s1 - s0) / n, d - 0.1, L.cornice + 0.4, 2.1, 4.6, 2.0, i % 2 ? 'bow' : 'gable');
    }
    for (const x of C.turrets.x) {   // the round stair turrets with their slate cones
      const r = C.turrets.r, y = C.turrets.y;
      b.with({ mat: MAT.ashlar, ledge: [L.second, 0.8] }, () => b.lathe(x, y, [[r + 0.25, 0], [r + 0.25, L.basement], [r, L.basement + 0.2], [r, C.turrets.eaves]], 28));
      for (const z of [L.basement, L.first, L.second - 0.6]) b.lathe(x, y, [[r, z - 0.5], [r + 0.25, z - 0.35], [r + 0.55, z], [r + 0.55, z + 0.25], [r, z + 0.4]], 28);
      b.lathe(x, y, cornice(C.turrets.eaves - 0.8, 1.2, 0.6).map(([a, z]) => [a + r, z] as P2), 28);
      b.with({ mat: MAT.slate, color: SLATE }, () => b.lathe(x, y, [[r + 0.45, C.turrets.eaves + 0.4], [r * 0.55, C.turrets.eaves + (C.turrets.peak - C.turrets.eaves) * 0.5], [0.12, C.turrets.peak]], 28));
      b.lathe(x, y, [[0.14, C.turrets.peak - 0.2], [0.26, C.turrets.peak + 0.2], [0.05, C.turrets.peak + 0.5], [0.001, C.turrets.peak + 2]], 8);
      for (let k = 0; k < 5; k++) for (const [i, z] of [7.2, 12, 18, 22.4].entries()) {
        const a = 180 + (x < 0 ? -30 : 30) + (k - 2) * 38, g = face(a, x, y);
        b.wall(g, r + 0.06, -0.62, 0.62, z - 0.2, z + 3.1, [{ c: 0, w: 0.8, z0: z, z1: z + (i % 2 ? 1.7 : 2.4), depth: 0.05, trim: 'frame' }]);
      }
    }
  });
  // light wells
  for (const q of W) {
    const [x0, y0, x1, y1] = q;
    for (const [f, d, s0, s1] of [[face(90), -x0, y0, y1], [face(270), -(-x1), -y1, -y0], [face(0), y1 * -1, x0, x1], [face(180), y0, -x1, -x0]] as [Face, number, number, number][]) {
      const dd = f.dx > 0 ? x0 : f.dx < 0 ? -x1 : f.dy < 0 ? -y1 : y0, n = Math.round((s1 - s0) / 4);
      void d;
      b.with({ color: CREAM, mat: MAT.ashlar, ao: 0.62 }, () => { for (const [z0, z1] of [[0, 5.6], [5.6, 11.4], [11.4, 16.4], [16.4, 21.8], [21.8, 28.6], [28.6, L.flat]]) b.wall(f, dd, s0, s1, z0, z1, Array.from({ length: n }, (_, i) => ({ c: s0 + (i + 0.5) * (s1 - s0) / n, w: 1.5, z0: z0 + 1.4, z1: z0 + 3.9, depth: 0.3 }))); });
    }
    b.sweep([[x0, y1], [x1, y1], [x1, y0], [x0, y0]], true, [[0, L.flat - 0.4], [0.3, L.flat], [0.3, L.flat + 0.6], [-0.5, L.flat + 0.6], [-0.5, L.flat]]);
  }
  // the flat roofs
  const x0 = -S[3].wing + 1.9, x1 = S[1].wing - 1.9, y0 = -S[0].wing + 1.9, y1 = S[2].wing - 1.9, cx = C.x + 2.1, cs = C.south - 2.1, cn = C.north + 2.1, rh = C.recess.half + 2.1, rs = C.recess.south - 2.1;
  const inW = (x: number, y: number) => W.some(q => x > q[0] && x < q[2] && y > q[1] && y < q[3]);
  flat(b, [x0, x1, -cx, cx, -rh, rh, ...W.flatMap(q => [q[0], q[2]])], [y0, y1, cs, cn, rs, ...W.flatMap(q => [q[1], q[3]])], L.flat, (x, y) => !(Math.abs(x) < cx && y > cs && y < cn) && !(Math.abs(x) < rh && y > rs && y < cn) && !inW(x, y));
  // the lower blocks behind the east and west pavilions, their pinnacles, and the stair heads on the roof
  const B = spec.block;
  for (const e of [-1, 1]) {
    const f = face(e < 0 ? 90 : 270), sN = e < 0 ? B.north : -B.south, sS = e < 0 ? B.south : -B.north, d = -B.inner;
    b.with({ color: CREAM }, () => {
      b.with({ mat: MAT.ashlar, ledge: [B.top - 0.6, 0.6] }, () => {
        const n = 4, p = (sN - sS) / n;
        b.wall(f, d, sS, sN, L.cornice, 34, Array.from({ length: n }, (_, i) => ({ c: sS + (i + 0.5) * p, w: 1.7, z0: 28.6, z1: 31.4, rise: 0.85, trim: 'arch' as const })));
        b.wall(f, d, sS, sN, 34, B.top, Array.from({ length: n }, (_, i) => ({ c: sS + (i + 0.5) * p, w: 1.7, z0: 36.2, z1: 39.4, rise: 0.4, trim: 'bow' as const })));
      });
      for (const s of [sS, sN]) { const sg = s === sN ? 1 : -1, q = [at(f, s, d, L.flat - 9), at(f, s, d - 13, L.flat - 9), at(f, s, d - 13, B.top), at(f, s, d, B.top)]; b.with({ mat: MAT.ashlar }, () => b.poly(sg > 0 ? q : q.reverse())); }
      const path = ([[sS, d - 13], [sS, d], [sN, d], [sN, d - 13]] as P2[]).map(p => at(f, p[0], p[1], 0).slice(0, 2) as P2);
      b.sweep(path, false, string(34, 0.5, 0.4)); b.sweep(path, false, entablature(B.top - 1.6, B.top + 0.3, 0.7));
      for (const s of [sS + 0.6, sN - 0.6]) {
        const [x, y] = at(f, s, d - 0.4, 0);
        b.with({ mat: MAT.ashlar }, () => b.stack(x, y, 4, [[1.25, L.cornice], [1.25, B.pinnacle - 2.4]]));
        b.stack(x, y, 4, cornice(B.pinnacle - 2.6, 0.7, 0.4).map(([a, z]) => [a + 1.25, z] as P2));
        b.with({ mat: MAT.slate, color: SLATE }, () => b.stack(x, y, 4, [[1.3, B.pinnacle - 1.85], [0.1, B.pinnacle + 0.6]]));
      }
    });
    b.with({ mat: MAT.roof, color: ROOF }, () => b.poly([at(f, sS, d, B.top), at(f, sN, d, B.top), at(f, sN, d - 13, B.top), at(f, sS, d - 13, B.top)]));
  }
  for (const [bx0, by0, bx1, by1, z] of spec.stairs) {
    const path: P2[] = [[bx0, by0], [bx1, by0], [bx1, by1], [bx0, by1]];
    b.with({ mat: MAT.slate, color: SLATE }, () => b.sweep(path, true, [[0, L.flat], [-0.35, z - 0.5]]));
    b.sweep(path, true, cornice(z - 0.6, 0.8, 0.4).map(([a, q]) => [a - 0.35, q] as P2));
    b.with({ mat: MAT.roof, color: ROOF }, () => b.poly([[bx0, by0, z], [bx1, by0, z], [bx1, by1, z], [bx0, by1, z]]));
  }
}
/** The courtyard's courses: the same levels, plainer. `ring` runs with the courtyard on its right. */
function courses2(b: Builder, ring: P2[]): void {
  b.sweep(ring, true, string(L.basement - 0.2, 0.5, 0.45));
  b.sweep(ring, true, entablature(L.first - 1.4, L.first, 0.6));
  b.sweep(ring, true, entablature(L.second - 1.75, L.cornice, 0.9));
}

/** The tower: square stages, the iron clock stage, the dome, and William Penn. */
function tower(b: Builder): void {
  const T = spec.tower, { x, y } = T, ft = (v: number) => v * 0.3048;
  const stack = (prof: [number, number][]) => b.stack(x, y, 4, prof.map(([h, z]) => [h, z] as P2));
  const ring = (h: number, z: number, hh: number, p: number) => stack(cornice(z, hh, p).map(([a, q]) => [a + h, q]));
  const [a, bb, c, d, e] = T.stages;   // half-widths of the walls, and the tops and bottoms, measured
  const F = [0, 90, 180, 270].map(q => face(q, x, y));
  b.with({ mat: MAT.ashlar }, () => stack([[T.half, 0], [T.half, ft(112)]]));
  for (const f of F) {
    // the small windows over the roofs, the first tall stage with its three windows under one arch
    b.with({ mat: MAT.ashlar, ledge: [ft(122), 0.7] }, () => b.wall(f, T.half, -T.half, T.half, ft(112), ft(123), [-2.4, 0, 2.4].map(s => ({ c: s, w: 1.0, z0: ft(114), z1: ft(120.5), trim: 'frame' as const }))));
    const tri = (h: number, z0: number, z1: number, zl: number, zt: number, w: number, top: number, foot: number, half: number) => {
      const g = w * 0.27;
      b.with({ mat: MAT.ashlar, ledge: [top - 0.8, 1.3] }, () => {
        b.wall(f, h - 0.5, -w / 2 - 0.5, w / 2 + 0.5, foot, z1 + 0.3, [-1, 0, 1].map(i => ({ c: i * w * 0.35, w: g, z0, z1, depth: 0.6 })));
        b.wall(f, h - 0.5, -w / 2 - 0.5, w / 2 + 0.5, z1 + 0.3, top, [{ c: 0, w, z0: zl, z1: zl + 0.02, rise: zt - zl, depth: 0.6, trim: 'none' }]);
        for (const i of [-1, 1]) b.rect(f, i < 0 ? -half : w / 2 + 0.5, i < 0 ? -w / 2 - 0.5 : half, h, foot, top);
        for (const i of [-1, 1]) { const s = i * (w / 2 + 0.5), q = [at(f, s, h - 0.5, foot), at(f, s, h, foot), at(f, s, h, top), at(f, s, h - 0.5, top)]; b.poly(i > 0 ? q : q.reverse()); }
      });
      const O: Opening = { c: 0, w: w + 0.2, z0, z1: zl, rise: (w + 0.2) / 2 };
      b.band(f, [[-w / 2 - 0.1, z0 - 0.4], ...arcPoints(O, 16), [w / 2 + 0.1, z0 - 0.4]], [[-w / 2 - 0.85, z0 - 0.4], ...arcPoints(O, 16, 0.75), [w / 2 + 0.85, z0 - 0.4]], h - 0.5, h + 0.28);
      for (const i of [-0.5, 0.5]) b.column(f, i * w * 0.35, h - 0.3, z0, z1, 0.2, 8);
      b.box(f, -w / 2 - 0.1, w / 2 + 0.1, h - 0.5, h - 0.1, z1, zl, { bottom: true });
      b.box(f, -w / 2 - 1.1, w / 2 + 1.1, h - 0.4, h + 0.55, z0 - 0.85, z0 - 0.4, { bottom: true });
      for (const i of [-1, 1]) for (const s of [half - 0.9, half - 2.7]) b.pilaster(f, i * s, h, foot + 0.2, top - 2.0, 1.15, 0.3);
    };
    tri(a.half, ft(139), ft(158), ft(161), ft(174), 5.8, ft(178), ft(134), a.half);
    b.with({ mat: MAT.ashlar, ledge: [ft(216), 1.4] }, () => b.wall(f, bb.half, -bb.half, bb.half, ft(203), ft(217), [-2.2, 2.2].map(s => ({ c: s, w: 1.3, z0: ft(204.5), z1: ft(214), trim: 'hood' as const }))));
    b.with({ mat: MAT.ashlar, ledge: [ft(233), 0.9] }, () => b.wall(f, bb.half, -bb.half, bb.half, ft(217), ft(236), [-2.0, 0, 2.0].map(s => ({ c: s, w: 1.15, z0: ft(220), z1: ft(227.5), rise: 0.57, trim: 'arch' as const }))));
    for (const i of [-1, 1]) b.with({ mat: MAT.rustic }, () => b.box(f, i > 0 ? bb.half - 2.1 : -bb.half, i > 0 ? bb.half : -bb.half + 2.1, bb.half, bb.half + 0.22, ft(203), ft(234), { top: false }));
    // the balcony on its brackets
    const g = T.balcony - 0.35;
    b.box(f, -g, g, bb.half - 0.5, T.balcony, ft(216.5), ft(218), { bottom: true });
    for (let i = -4; i <= 4; i++) b.extrude(f, [[i * 2.5 - 0.22, ft(211)], [i * 2.5 + 0.22, ft(211)], [i * 2.5 + 0.22, ft(216.5)], [i * 2.5 - 0.22, ft(216.5)]], bb.half, bb.half + 1.25);
    b.balustrade(f, -g, g, T.balcony - 0.25, ft(218), 1.1, 0.5);
    tri(c.half, ft(250), ft(264), ft(266), ft(278), 5.0, ft(281), ft(248), c.half);
    // the belfry: an arch between paired columns at the corners
    b.with({ mat: MAT.ashlar, ledge: [ft(329), 1.6] }, () => b.wall(f, d.half, -d.half, d.half, ft(300), ft(331), [{ c: 0, w: 3.5, z0: ft(303.5), z1: ft(317), rise: 1.75, depth: 1.0, fill: 'louver', trim: 'arch' }]));
    b.balustrade(f, -2.6, 2.6, d.half + 0.5, ft(300.5), 1.15, 0.45);
    columnTier(b, f, d.half, [[-d.half + 0.75, -d.half + 2.65], [d.half - 2.65, d.half - 0.75]], ft(299), ft(303), ft(328), ft(338), 0.52, 1.7);
    b.with({ mat: MAT.plain }, () => { for (const i of [-1, 1]) b.figure(f, i * 3.1, d.half + 0.45, ft(304), 4.6, 1.0); });
  }
  ring(T.half - 0.2, ft(122), ft(12), 0.75); stack([[T.half + 0.4, ft(134)], [a.half, ft(136)]]);
  ring(a.half, ft(177), ft(17), 1.35);
  b.with({ mat: MAT.ashlar }, () => stack([[a.half + 0.4, ft(194)], [a.half + 0.4, ft(196)], [bb.half + 0.5, ft(203)], [bb.half, ft(203.5)]]));
  ring(bb.half, ft(233), ft(14), 1.0); stack([[bb.half + 0.5, ft(247)], [c.half, ft(249)]]);
  ring(c.half, ft(280), ft(12), 1.35);
  stack([[c.half + 1.2, ft(292)], [c.half + 1.2, ft(294)], [d.half + 1.7, ft(294.5)], [d.half + 1.7, ft(299)], [d.half, ft(299.2)]]);
  for (const [h, z, o] of [[a.half, 186, 0.85], [c.half, 285, 0.9]]) for (const f of F) b.blocks(f, -h, h, h, o, ft(z), ft(z + 3.2), 1.0);
  ring(d.half + 0.5, ft(330), ft(15), 1.4); stack([[d.half + 1.8, ft(345)], [e.half, ft(345.2)]]);
  for (const f of F) b.blocks(f, -d.half - 0.5, d.half + 0.5, d.half + 0.5, 0.95, ft(337), ft(340), 0.9);
  // above 337 ft the tower is iron, painted
  b.with({ color: IRON, mat: MAT.iron }, () => {
    const cut = e.half * T.chamfer, w = e.half - cut * 0.55, z0 = ft(345), z1 = ft(381);
    for (const f of F) {
      b.with({ ledge: [z1, 1.2] }, () => b.rect(f, -w, w, e.half, z0, z1));
      columnTier(b, f, e.half, [[-w + 0.65, -w + 2.0], [w - 2.0, w - 0.65]], z0, ft(356), ft(376), ft(384), 0.42, 1.25);
      // the clock: its dial, the ring round it, and the bowed hood over it
      const cz = ft(T.clock.centre_ft), R = T.clock.radius, dd = e.half + 0.42, circle = (r: number, n = 40) => Array.from({ length: n + 1 }, (_, i) => [-r * Math.cos(2 * Math.PI * i / n), cz + r * Math.sin(2 * Math.PI * i / n)] as P2);
      b.with({ mat: MAT.clock, color: [226, 230, 205] }, () => {
        const q = circle(R);
        for (let i = 0; i + 1 < q.length; i++) b.poly([at(f, 0, dd, cz), at(f, q[i + 1][0], dd, q[i + 1][1]), at(f, q[i][0], dd, q[i][1])], [[0, 0], [q[i + 1][0] / R, (q[i + 1][1] - cz) / R], [q[i][0] / R, (q[i][1] - cz) / R]]);
      });
      b.with({ mat: MAT.plain }, () => { b.band(f, circle(R), circle(R + 0.55), e.half, dd + 0.5); b.band(f, circle(R + 0.55), circle(R + 0.85), e.half, dd + 0.2); });
      const O: Opening = { c: 0, w: 2 * (w - 2.3), z0: ft(384), z1: ft(384), rise: 3.0 }, top = arcPoints(O, 16);
      b.with({ mat: MAT.carved, ao: 0.85 }, () => { for (let i = 0; i + 1 < top.length; i++) b.poly([at(f, top[i][0], e.half + 0.5, ft(383)), at(f, top[i + 1][0], e.half + 0.5, ft(383)), at(f, top[i + 1][0], e.half + 0.5, top[i + 1][1]), at(f, top[i][0], e.half + 0.5, top[i][1])]); });
      b.with({ mat: MAT.plain }, () => b.band(f, arcPoints({ ...O, w: O.w - 1.6, rise: 2.35 }, 16), top, e.half - 2.5, e.half + 1.5));
      b.with({ mat: MAT.plain }, () => b.sweep(b.jut(f, -w, w, e.half, 0, 1), false, cornice(ft(379), ft(6), 1.0)));
    }
    // the cut corners
    for (const f of [45, 135, 225, 315].map(q => face(q, x, y))) {
      const dc = (w + e.half) * Math.SQRT1_2, hw = (e.half - w) * Math.SQRT1_2;
      b.rect(f, -hw, hw, dc, z0, z1);
      b.with({ mat: MAT.plain }, () => { b.box(f, -hw - 0.3, hw + 0.3, dc - 1.5, dc + 0.9, ft(379), ft(385), { bottom: true }); b.pilaster(f, 0, dc, ft(347), ft(379), 1.2, 0.35); });
    }
    b.with({ mat: MAT.plain }, () => {
      b.stack(x, y, 8, [[e.half - 1.0, ft(384.5)], [e.half - 1.0, ft(396)], [e.half - 0.3, ft(398)], [e.half - 0.1, ft(401)], [e.half - 0.6, ft(403)], [T.dome[0][0] / 3.2808 + 0.3, ft(403.5)]]);
      b.stack(x, y, 4, [[e.half, ft(385)], [e.half - 1.4, ft(386)]]);
    });
    // the dome: eight panelled sides, their ribs, its dormers, its balcony, and the cupola
    const dome = T.dome.map(([h, z]) => [ft(h), ft(z)] as P2);
    b.with({ mat: MAT.louver }, () => b.stack(x, y, 8, dome));
    b.with({ mat: MAT.plain }, () => {
      const k = 1 / Math.cos(Math.PI / 8);
      for (let i = 0; i < 8; i++) {
        const q = (i + 0.5) * Math.PI / 4, o: P3 = norm([Math.cos(q), Math.sin(q), 0.25]);
        for (let j = 0; j + 1 < dome.length; j++) b.beam([x + dome[j][0] * k * Math.cos(q), y + dome[j][0] * k * Math.sin(q), dome[j][1]], [x + dome[j + 1][0] * k * Math.cos(q), y + dome[j + 1][0] * k * Math.sin(q), dome[j + 1][1]], 0.95, 0.28, o);
        const g = face(i * 45, x, y);   // small round dormers in two rows
        for (const [zf, r] of [[437, 0.55], [470, 0.42]]) {
          const z = ft(zf), h = lerp(dome, z) + 0.75;
          b.box(g, -r * 1.7, r * 1.7, h - 1.6, h - 0.27, z - r * 1.5, z + r * 1.5, { bottom: true });
          b.wall(g, h, -r * 1.7, r * 1.7, z - r * 1.5, z + r * 1.5, [{ c: 0, w: r * 1.8, z0: z - 0.02, z1: z, rise: r * 0.9, depth: 0.25, fill: 'dark' }]);
          b.bow(g, h - 0.6, 0, z + r * 1.5, r * 4, r * 0.9, 0.85, 0.16);
        }
      }
      for (const zf of [404, 451, 466]) { const h = lerp(dome, ft(zf)); b.stack(x, y, 8, string(ft(zf), 0.7, 0.45).map(([p, z]) => [p + h, z] as P2)); }
      const B = ft(T.lantern.balcony_ft), R = ft(T.lantern.balcony_half_ft);
      b.lathe(x, y, [[ft(16), ft(467)], [ft(15.2), ft(474)], [ft(11), ft(476)], [ft(10.4), ft(480)], [R * 0.9, B - 0.5], [R, B - 0.35], [R, B], [ft(8), B]], 32);
      b.lathe(x, y, [[R - 0.1, B + 1.0], [R + 0.08, B + 1.0], [R + 0.08, B + 1.18], [R - 0.12, B + 1.18]], 32);
      for (let i = 0; i < 40; i++) { const g = face(i * 9, x, y); b.box(g, -0.06, 0.06, R - 0.14, R, B, B + 1.0, { back: true, top: false }); }
      b.lathe(x, y, [[ft(8.6), B], [ft(8.2), ft(489)], [ft(9.2), ft(491)], [ft(9.2), ft(492)], [ft(7.4), ft(493)], [ft(5.6), ft(501)], [ft(6.4), ft(503)], [ft(6.4), ft(504)], [ft(4.6), ft(505)], [ft(4.2), ft(509)], [ft(5), ft(510)], [ft(5), ft(511)], [0.001, ft(511)]], 24);
      for (let i = 0; i < 8; i++) { const g = face(i * 45 + 22.5, x, y); b.box(g, -0.2, 0.2, 1.4, ft(9.4), B, ft(491), { ti: 0.05 }); }
    });
  });
  // the bronzes at the dome's foot: four groups at the corners, an eagle over each clock
  b.with({ color: BRONZE, mat: MAT.metal }, () => {
    for (const q of [45, 135, 225, 315]) {
      const f = face(q, x, y), r = e.half + 0.15, z = ft(398);
      b.box(f, -1.5, 1.5, r - 1.6, r + 0.9, z - 0.6, z + 0.5, { back: true });
      b.figure(f, 0, r - 0.2, z + 0.5, 6.6, 1.0); b.figure(f, 1.35, r + 0.1, z + 0.5, 4.6, 1.1); b.figure(f, -1.3, r + 0.2, z + 0.5, 3.8, 1.15);
    }
    for (const f of F) {
      const r = e.half + 0.2, z = ft(397.5);
      b.limb([[...at(f, 0, r - 0.5, z), 0.3], [...at(f, 0, r, z + 0.9), 0.52], [...at(f, 0, r + 0.25, z + 1.7), 0.34], [...at(f, 0, r + 0.6, z + 1.95), 0.16], [...at(f, 0, r + 0.8, z + 1.85), 0.03]], 8);
      for (const i of [-1, 1]) for (const [k, t] of [[0, 0], [0.35, -0.3], [0.7, -0.65]]) b.limb([[...at(f, i * 0.35, r, z + 1.25 + t * 0.3), 0.24], [...at(f, i * 1.1, r + 0.1, z + 1.75 + t), 0.2], [...at(f, i * (1.95 - k * 0.4), r, z + 1.55 + t), 0.03]], 5);
    }
  });
  penn(b, x, y, ft(T.statue.base_ft), ft(T.statue.top_ft - T.statue.base_ft), T.statue.facing);
}
/** Half-width of a (half, z) profile at a height. */
function lerp(p: P2[], z: number): number {
  for (let i = 0; i + 1 < p.length; i++) if (z <= p[i + 1][1]) { const t = Math.max(0, (z - p[i][1]) / (p[i + 1][1] - p[i][1])); return p[i][0] + (p[i + 1][0] - p[i][0]) * t; }
  return p[p.length - 1][0];
}

/** William Penn: broad hat, long hair, skirted coat, the right hand held out low, the charter at the left hip. Heights
 *  are shares of the figure's, from photographs and HABS PA-1530-29 (config.CITY_HALL_STATUE_BOXES). */
function penn(b: Builder, x: number, y: number, z: number, H: number, facing: number): void {
  // his own axes: X to his right, Y to his front
  const g = facing * Math.PI / 180, fx = Math.cos(g), fy = Math.sin(g);
  const p = (X: number, Y: number, Z: number): P3 => [x + (X * fy + Y * fx) * H, y + (-X * fx + Y * fy) * H, z + Z * H];
  const turn = g - Math.PI / 2, body = (X: number, Y: number, prof: P2[], flat: [number, number], n = 16, soft = true) => { const q = p(X, Y, 0); b.lathe(q[0], q[1], prof.map(([r, k]) => [r * H, z + k * H]), n, flat, turn, soft); };
  const limb = (q: [number, number, number, number][], n = 9) => b.limb(q.map(([X, Y, Z, r]) => [...p(X, Y, Z), r * H] as [number, number, number, number]), n);
  b.with({ color: BRONZE, mat: MAT.metal }, () => {
    for (const e of [-1, 1]) {
      limb([[e * 0.05, -0.03, 0.02, 0.026], [e * 0.054, 0.04, 0.02, 0.03], [e * 0.06, 0.1, 0.014, 0.018]]);
      limb([[e * 0.05, 0, 0.02, 0.024], [e * 0.05, -0.004, 0.13, 0.036], [e * 0.05, 0.002, 0.22, 0.032], [e * 0.05, 0.004, 0.3, 0.048]]);
    }
    body(0, -0.07, [[0.075, 0], [0.06, 0.12], [0.055, 0.3]], [1, 0.6]);
    body(0, -0.005, [[0.02, 0.262], [0.16, 0.262], [0.165, 0.28], [0.15, 0.38], [0.13, 0.48], [0.112, 0.57], [0.114, 0.62], [0.132, 0.7], [0.138, 0.75], [0.115, 0.795], [0.05, 0.825], [0.042, 0.86]], [1, 0.78], 20);
    limb([[0.0, 0.112, 0.28, 0.012], [0.0, 0.1, 0.45, 0.012], [0.0, 0.088, 0.6, 0.014], [0.0, 0.1, 0.74, 0.016], [0, 0.06, 0.82, 0.03]], 6);   // the coat's front edge
    body(0, 0.008, [[0.001, 0.835], [0.038, 0.85], [0.05, 0.885], [0.048, 0.92], [0.03, 0.945]], [0.92, 1]);
    limb([[0, 0.048, 0.905, 0.012], [0, 0.063, 0.885, 0.011], [0, 0.05, 0.872, 0.012]], 7);   // his nose
    limb([[-0.03, 0.045, 0.845, 0.02], [0, 0.058, 0.825, 0.024], [0.03, 0.045, 0.845, 0.02]], 8);   // the neckcloth
    for (const e of [-1, 1]) limb([[e * 0.045, -0.02, 0.925, 0.026], [e * 0.062, -0.022, 0.87, 0.032], [e * 0.066, -0.018, 0.82, 0.03], [e * 0.06, -0.01, 0.785, 0.012]]);
    limb([[0, -0.045, 0.92, 0.035], [0, -0.055, 0.85, 0.042], [0, -0.06, 0.79, 0.025]]);
    body(0, 0, [[0.04, 0.925], [0.11, 0.932], [0.114, 0.938], [0.108, 0.944], [0.064, 0.948], [0.062, 0.975], [0.056, 0.995], [0.001, 1]], [1, 1.02], 22, false);
    limb([[0.115, 0, 0.765, 0.045], [0.168, 0.012, 0.65, 0.04], [0.19, 0.07, 0.565, 0.038], [0.2, 0.135, 0.525, 0.046], [0.202, 0.14, 0.522, 0.02], [0.215, 0.2, 0.505, 0.018], [0.222, 0.24, 0.51, 0.006]]);
    limb([[-0.115, 0, 0.765, 0.045], [-0.165, -0.02, 0.64, 0.04], [-0.17, 0.02, 0.53, 0.038], [-0.165, 0.06, 0.475, 0.045], [-0.163, 0.065, 0.47, 0.02], [-0.16, 0.085, 0.43, 0.02]]);
    const q = (Y: number, Z: number, X: number) => p(X, Y, Z);   // the charter, with its seal
    b.poly([q(0.0, 0.31, -0.19), q(0.0, 0.46, -0.19), q(0.15, 0.46, -0.185), q(0.15, 0.31, -0.185)]); b.poly([q(0.0, 0.31, -0.165), q(0.15, 0.31, -0.165), q(0.15, 0.46, -0.165), q(0.0, 0.46, -0.165)]);
    limb([[-0.178, 0, 0.31, 0.013], [-0.176, 0.15, 0.31, 0.013]], 7); limb([[-0.178, 0, 0.46, 0.013], [-0.176, 0.15, 0.46, 0.013]], 7);
  });
}

/** The tower's half-round bay in the courtyard. */
function apse(b: Builder): void {
  const A = spec.tower.apse, x = spec.tower.x, y = A.y, r = A.r;
  b.with({ color: CREAM }, () => {
    b.with({ mat: MAT.ashlar, ledge: [A.top, 0.9] }, () => b.lathe(x, y, [[r, 0], [r, A.top]], 36));
    for (const [z, h, p] of [[L.basement - 0.2, 0.5, 0.45], [L.first - 1, 1.0, 0.6], [A.top - 1.2, 1.4, 0.9]]) b.lathe(x, y, cornice(z, h, p).map(([a, q]) => [a + r, q] as P2), 36);
    for (let k = -2; k <= 2; k++) {
      const f = face(k * 33, x, y);
      for (const [z, h] of [[6.6, 6.2], [17.6, 4.6]]) b.wall(f, r + 0.12, -1.35, 1.35, z - 0.4, z + h + 1.5, [{ c: 0, w: 1.7, z0: z, z1: z + h - 0.85, rise: 0.85, depth: 0.11, trim: 'arch' }]);
      if (k > -2) { const g = face(k * 33 - 16.5, x, y); b.pilaster(g, 0, r - 0.05, L.basement + 0.4, L.first - 1.1, 0.8); b.pilaster(g, 0, r - 0.05, L.first + 0.3, A.top - 1.4, 0.8); }
    }
    b.with({ mat: MAT.roof, color: ROOF }, () => b.lathe(x, y, [[r + 0.3, A.top + 0.2], [0.001, A.top + 1.0]], 36));
  });
}

/** Boxes that cast the building's own shade (layer.ts): x0, y0, x1, y1 and the top, a little inside the walls. */
export function shadeBoxes(): number[][] {
  const S = facades(), C = spec.court, M = spec.corner, K = spec.crown, T = spec.tower, m = 1.2, out: number[][] = [];
  const add = (x0: number, y0: number, x1: number, y1: number, z: number) => out.push([Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1), z]);
  const rect = (f: Face, s: number, d0: number, d1: number, z: number) => { const p = at(f, -s, d0, 0), q = at(f, s, d1, 0); add(p[0], p[1], q[0], q[1], z); };
  add(T.x - T.half + 0.5, T.y - T.half + 0.5, T.x + T.half - 0.5, T.y + T.half - 0.5, 59); add(T.x - 9.2, T.y - 9.2, T.x + 9.2, T.y + 9.2, 122);
  for (const q of S) {
    const f = face(q.deg, q.ox, q.oy);
    rect(f, HC - 2.4, q.centreBack + m, q.side - 2.4, L.centre_roof - 0.4); rect(f, K.top - 0.4, q.tower.d - K.top + 0.4, q.tower.d + K.top - 0.4, K.cornice);
  }
  for (const [x, y] of [[-M.x, M.north], [M.x, M.north], [M.x, M.south], [-M.x, M.south]]) add(x - M.top, y - M.top, x + M.top, y + M.top, M.cornice);
  const top = L.flat - 0.6;
  add(-S[3].wing + 3, C.south - 0.2, -C.x - 3, C.north, top); add(C.x + 3, C.south, S[1].wing - 3, C.north, top);
  add(-S[3].wing + 3, C.north + 3, S[1].wing - 3, S[2].wing - 3, top); add(-S[3].wing + 3, -S[0].wing + 3, S[1].wing - 3, spec.wells[0][1] - 1, top);
  add(-C.x, spec.wells[0][3] + 1.5, -C.recess.half - 2, C.south - 3, top); add(C.recess.half + 2, spec.wells[0][3] + 1.5, C.x, C.south - 3, top);
  return out;
}

/** The building's parts, in steps of a few hundredths of a second (detail/near.ts). */
export function cityHallSteps(b: Builder): (() => void)[] {
  b.color = STONE;
  const S = facades();
  return [...S.flatMap(q => { const f = face(q.deg, q.ox, q.oy); return [() => wings(b, f, q), () => centre(b, f, q)]; }), () => corners(b), () => inside(b, S), () => { tower(b); apse(b); }];
}
