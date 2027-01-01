/**
 * Logan Circle's near model: the Swann Memorial Fountain with its three river figures, frogs, turtles, and jets, the benches round it,
 * clipped hedges, the kiosk, shrubs, and the floodlight masts.
 * Places and sizes are the measured plan's (data/manual/squares/logan.yaml, by tools/make_squares.py); the ground, trees, and
 * lamps are the scene's own layers. # heuristic: the figures' forms and all colours, by eye from the photographs in docs/sources.md.
 */
import { arc } from '../detail/classic_parts';
import { at, face, MAT, type Mesh, type P2, type P3, type RGB } from '../detail/build';
import { across, both, COPING, fine, frog, hash, hedge, IRON, jet, leaf, run, shape, spout, SquareBuilder, throwShade, along, type Ground } from './parts';
import spec from './logan.json';

const PATINA: RGB = [98, 148, 126], PATINA_DARK: RGB = [78, 124, 106], STONE: RGB = [184, 146, 98], POOL: RGB = [128, 184, 196], WOOD: RGB = [126, 98, 74], COPPER: RGB = [142, 182, 160], SCREEN: RGB = [92, 118, 66];
const L = (l: number[][]): P2[] => l.map(p => [p[0], p[1]]), D = Math.PI / 180;
type V4 = [number, number, number, number];

/** One feather of a wing: a flat blade seen from both sides, `w` wide in the direction `side`. */
function blade(b: SquareBuilder, a: P3, c: P3, w: number, side: P3): void {
  const m = (t: number, k: number): P3 => [a[0] + (c[0] - a[0]) * t + side[0] * k, a[1] + (c[1] - a[1]) * t + side[1] * k, a[2] + (c[2] - a[2]) * t + side[2] * k];
  const q = [m(0, -w * 0.5), m(0, w * 0.5), m(0.7, w * 0.62), m(1, 0.02), m(1, -0.02), m(0.7, -w * 0.62)]; b.poly(q); b.poly(q.slice().reverse());
}
/** A swan's raised wing from its shoulder, on a figure's axes (x outward along its arm, y to its left). */
function wing(b: SquareBuilder, to: (x: number, y: number) => P2, z: number, x: number, y: number, e: number, tall: number): void {
  for (let i = 0; i < 9; i++) {
    const t = i / 8, a: P3 = [...to(x - 0.1 - 0.5 * t, y + e * (0.1 + 0.05 * t)), z + 0.15 * t], ang = 0.15 + 1.05 * t, c: P3 = [...to(x - 0.05 - Math.sin(ang) * tall * 0.62, y + e * (0.28 + 0.34 * (1 - t))), z + Math.cos(ang) * tall];
    b.with({ color: i % 2 ? PATINA : PATINA_DARK }, () => blade(b, a, c, 0.3, [to(1, 0)[0] - to(0, 0)[0], to(1, 0)[1] - to(0, 0)[1], 0.35]));
  }
  b.with({ color: PATINA }, () => b.limb([[...to(x, y + e * 0.1), z, 0.13], [...to(x + 0.05, y + e * 0.24), z + tall * 0.5, 0.09], [...to(x - 0.08, y + e * 0.4), z + tall * 0.92, 0.04]], 7));
}
/** A river's figure lying back on its scroll of granite, legs down to the pool: Delaware with his bow under a leaping fish, Wissahickon and
 *  Schuylkill with their swans. Heights are over the plaza, as measured: the lap at 1.8 m, the head near 3.1, the top near 3.6. */
function river(b: SquareBuilder, who: string, deg: number): P3 {
  const { limb, to } = shape(b, 0, 0, 0, deg, 1), man = who === 'delaware', w = man ? 1.12 : 1, S = (ps: V4[], n = 8, color: RGB = PATINA) => b.with({ color }, () => limb(ps, n));
  // the trunk leans back toward the middle; a cloth lies over the lap
  S([[2.95, 0, 1.52, 0.36 * w], [2.62, 0, 1.78, 0.33 * w], [2.3, 0, 2.15, 0.37 * w], [2.1, 0, 2.5, 0.34 * w]], 11);
  S([[2.1, 0, 2.6, 0.15], [2.1, 0.02, 2.82, 0.12]], 7); S([[2.12, 0.02, 2.95, 0.19], [2.16, 0.02, 3.1, 0.2]], 9);
  S([[2.0, 0.02, 2.98, 0.2], [2.04, 0.02, 3.2, 0.17]], 8, PATINA_DARK);
  S([[2.7, -0.3, 1.62, 0.17], [3.1, -0.34, 1.66, 0.2], [3.5, -0.3, 1.56, 0.17]], 7, PATINA_DARK); S([[2.7, 0.3, 1.62, 0.17], [3.1, 0.34, 1.6, 0.2], [3.4, 0.3, 1.5, 0.16]], 7, PATINA_DARK);
  // one knee up, the other leg along the stone
  S([[2.95, 0.2, 1.55, 0.27 * w], [3.6, 0.24, 1.8, 0.23 * w], [4.12, 0.2, 1.72, 0.19 * w], [4.55, 0.16, 1.2, 0.17 * w], [5.05, 0.1, 0.72, 0.11], [5.35, 0.08, 0.62, 0.1], [5.65, 0.08, 0.5, 0.07]], 9);
  S([[2.95, -0.2, 1.5, 0.27 * w], [3.7, -0.22, 1.56, 0.22 * w], [4.25, -0.2, 1.42, 0.18 * w], [4.75, -0.12, 0.96, 0.16 * w], [5.2, -0.08, 0.6, 0.11], [5.5, -0.07, 0.48, 0.09], [5.78, -0.06, 0.4, 0.06]], 9);
  if (man) {
    // both arms over his head to the bow; the fish leaps up behind his shoulder
    both(e => S([[2.12, e * 0.4, 2.58, 0.17], [2.2, e * 0.86, 2.92, 0.13], [2.06, e * 0.7, 3.24, 0.1], [1.9, e * 0.3, 3.38, 0.08]], 7));
    b.with({ color: PATINA_DARK }, () => { limb([[2.62, 1.05, 1.7, 0.03], [2.3, 1.12, 2.5, 0.04], [1.96, 0.66, 3.3, 0.04], [1.86, 0.05, 3.5, 0.03]], 5); });
    S([[1.7, 0.75, 1.35, 0.12], [1.55, 0.6, 1.75, 0.27], [1.5, 0.45, 2.35, 0.34], [1.62, 0.26, 2.95, 0.28], [1.78, 0.12, 3.4, 0.17], [1.92, 0.04, 3.64, 0.09]], 9, PATINA_DARK);
    b.with({ color: PATINA_DARK }, () => { const T = (x: number, y: number, z: number): P3 => [...to(x, y), z]; blade(b, T(1.7, 0.76, 1.4), T(1.95, 1.3, 1.2), 0.3, T(0.2, 0.2, 0.7)); blade(b, T(1.3, 0.4, 2.3), T(0.95, 0.35, 2.75), 0.4, [0, 0, 1]); });
    return [...to(1.96, 0.02), 3.7];
  }
  const y = who === 'wissahickon' ? 0 : 0.12;
  S([[1.55, y, 1.45, 0.3], [1.62, y, 1.85, 0.4], [1.72, y, 2.3, 0.3]], 9, PATINA_DARK);                                          // the swan's breast behind her
  both(e => wing(b, to, 2.0, 1.72, y, e, e > 0 === (who === 'wissahickon') ? 1.35 : 1.2));
  if (who === 'wissahickon') {
    S([[1.7, 0.1, 2.5, 0.15], [1.66, 0.16, 2.95, 0.11], [1.9, 0.08, 3.28, 0.12], [2.1, 0.02, 3.36, 0.12], [2.2, 0.0, 3.5, 0.08], [2.16, 0, 3.72, 0.04]], 7, PATINA_DARK);   // the swan over her head
    S([[2.14, -0.36, 2.5, 0.14], [2.5, -0.5, 2.2, 0.11], [2.66, -0.16, 2.28, 0.08]], 7); S([[2.12, 0.36, 2.52, 0.14], [2.36, 0.62, 2.72, 0.11], [2.28, 0.5, 3.2, 0.09], [2.22, 0.42, 3.42, 0.06]], 7);
    return [...to(2.16, 0), 3.76];
  }
  S([[1.7, 0.3, 2.4, 0.15], [1.78, 0.5, 2.85, 0.11], [2.0, 0.42, 3.22, 0.1], [2.2, 0.3, 3.5, 0.08], [2.42, 0.24, 3.66, 0.045]], 7, PATINA_DARK);   // its neck, held beside hers
  S([[2.12, 0.36, 2.54, 0.14], [2.4, 0.66, 2.9, 0.11], [2.16, 0.42, 3.28, 0.08]], 7); S([[2.12, -0.36, 2.54, 0.14], [2.3, -0.74, 2.92, 0.11], [2.12, -0.3, 3.3, 0.09], [2.1, 0.1, 3.34, 0.07]], 7);
  return [...to(2.44, 0.24), 3.7];
}
/** A turtle with its head up. */
function turtle(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): void {
  const { limb } = shape(b, u, v, z, deg, k);
  b.lathe(u, v, [[0.5 * k, z + 0.1 * k], [0.56 * k, z + 0.24 * k], [0.4 * k, z + 0.5 * k], [0.001, z + 0.6 * k]], 11, [1, 0.82], deg * D, true);
  limb([[0.4, 0, 0.3, 0.15], [0.62, 0, 0.6, 0.12], [0.74, 0, 0.84, 0.13], [0.9, 0, 0.95, 0.06]], 8);
  both(e => { limb([[0.32, e * 0.36, 0.22, 0.12], [0.5, e * 0.56, 0.06, 0.09]], 6); limb([[-0.34, e * 0.34, 0.2, 0.12], [-0.52, e * 0.5, 0.05, 0.09]], 6); });
}

/** The fountain: a round pool, three steps of granite in its middle, and on them the three rivers. */
function fountain(b: SquareBuilder, sun: P2): void {
  const f = spec.fountain, [r0, r1, top] = f.coping, was = b.foot, K = f.steps;
  b.foot = Math.max(...arc(0, 0, r1, 0, 2 * Math.PI, 16).map(p => b.ground(p[0], p[1])), ...arc(0, 0, 9, 0, 2 * Math.PI, 8).map(p => b.ground(p[0], p[1]) - 0.2));
  b.with({ color: COPING }, () => b.lathe(0, 0, [[r1 + 0.06, -1.2], [r1 + 0.06, 0.1], [r1 - 0.06, 0.16], [r1 - 0.1, top - 0.16], [r1, top - 0.1], [r1, top - 0.02], [r1 - 0.06, top], [r0 + 0.06, top], [r0, top - 0.05], [r0, f.water - 0.02]], 96));
  b.with({ color: POOL, mat: MAT.water }, () => { const q = [r0 + 0.02, 14, 10.5, 7.5, K[0][0] - 0.05]; for (let i = 0; i + 1 < q.length; i++) b.lathe(0, 0, [[q[i], f.water], [q[i + 1], f.water]], 72); });
  K.forEach(([r, z], i) => {
    const foot = i ? K[i - 1][1] : f.water, next = i + 1 < K.length ? K[i + 1][0] : 0;
    b.with({ color: STONE, mat: MAT.ashlar }, () => b.lathe(0, 0, [[r - 0.03, foot - 0.1], [r - 0.03, z - 0.12]], 60)); b.with({ color: STONE }, () => b.lathe(0, 0, [[r - 0.03, z - 0.12], [r + 0.03, z - 0.09], [r + 0.03, z], [r - 0.28, z], [r - 0.28, z - 0.06]], 60));
    b.with({ color: POOL, mat: MAT.water }, () => b.lathe(0, 0, [[r - 0.27, z - 0.035], [Math.max(0.001, next - 0.04), z - 0.035]], 48));   // each step holds water
  });
  for (const [who, deg] of Object.entries(f.figures)) {
    // the scroll: high under the figure's back, sweeping down to a block in the pool
    const q = f.scroll, F = face(deg, 0, 0), h = q.half, prof: P2[] = [[q.from, 0.4], [q.from, q.high - 0.25], [q.from + 0.18, q.high], [q.from + 0.5, q.high], [2.6, 1.36], [3.1, 1.22], [3.7, 1.12], [4.3, 0.84], [4.75, 0.56], [q.to, 0.42], [q.to, -0.2]];
    b.with({ color: [178, 138, 90] }, () => {
      for (let i = 0; i + 1 < prof.length; i++) { const [s0, z0] = prof[i], [s1, z1] = prof[i + 1]; b.poly([at(F, s0, h, z0), at(F, s1, h, z1), at(F, s1, -h, z1), at(F, s0, -h, z0)]); }
      for (let i = 1; i + 1 < prof.length; i++) { const [s0, z0] = prof[i], [s1, z1] = prof[i + 1]; if (s1 - s0 < 0.01) continue; b.poly([at(F, s0, h, -0.2), at(F, s1, h, -0.2), at(F, s1, h, z1), at(F, s0, h, z0)]); b.poly([at(F, s1, -h, -0.2), at(F, s0, -h, -0.2), at(F, s0, -h, z0), at(F, s1, -h, z1)]); }
    });
    const mouth = river(b, who, deg), out = 7.6, c = Math.cos(deg * D), s = Math.sin(deg * D);
    spout(b, mouth, [out * c, out * s, f.water], 1.9, 0.03);
  }
  f.frogs.forEach(([u, v], i) => {
    const deg = Math.atan2(-v, -u) / D, k = 0.86, r = Math.hypot(u, v), c = -u / r, s = -v / r;
    b.with({ color: STONE }, () => b.lathe(u, v, [[0.62, f.water - 0.05], [0.6, f.water + 0.05], [0.001, f.water + 0.06]], 12));
    b.with({ color: PATINA }, () => (i % 2 ? turtle : frog)(b, u, v, f.water + 0.05, deg, k));
    spout(b, [u + c * 0.42, v + s * 0.42, f.water + 0.88], [u + c * (r - 5.8), v + s * (r - 5.8), f.water], 2.3, 0.032);
  });
  jet(b, 0, 0, K[2][1], f.jets.middle, 0.62);
  for (const [u, v] of f.jets.at) { jet(b, u, v, f.water, f.jets.height, 0.3); b.with({ color: IRON, mat: MAT.dark }, () => b.lathe(u, v, [[0.09, f.water - 0.05], [0.06, f.water + 0.22], [0.001, f.water + 0.22]], 7)); }
  b.foot = was;
  throwShade(b, arc(0, 0, r1, 0, 2 * Math.PI, 60), top, sun);
}
/** A bench without a back: wooden slats on iron legs. */
function seat(b: SquareBuilder, deg: number, sun: P2): void {
  const q = spec.seats, u = q.r * Math.cos(deg * D), v = q.r * Math.sin(deg * D), f = face(deg + 90, u, v), h = q.length / 2;
  b.stand(u, v, () => {
    b.with({ color: WOOD }, () => { for (let i = 0; i < 4; i++) b.box(f, -h, h, -0.25 + i * 0.13, -0.14 + i * 0.13, q.height - 0.05, q.height, { back: true, bottom: true }); });
    b.with({ color: IRON, mat: MAT.dark }, () => { for (const s of [-h + 0.25, -0.03, h - 0.31]) { b.box(f, s, s + 0.06, -0.22, 0.22, q.height - 0.1, q.height - 0.05, { back: true, bottom: true, top: false }); for (const d of [-0.2, 0.14]) b.box(f, s, s + 0.06, d, d + 0.06, -0.1, q.height - 0.1, { back: true, top: false }); } });
  });
  throwShade(b, across(u, v, h * 0.8, sun), q.height, sun);
}
/** A mast with two floodlights turned on the fountain. */
function mast(b: SquareBuilder, u: number, v: number): void {
  const h = spec.masts.height, t = Math.atan2(-v, -u) / D, f = face(t + 90, u, v);
  b.stand(u, v, () => b.with({ color: [42, 46, 44], mat: MAT.dark }, () => {
    b.lathe(u, v, [[0.2, -0.1], [0.2, 0.5], [0.12, 0.62], [0.07, h - 0.7]], 9);
    both(e => { b.limb([[u, v, h - 0.75, 0.035], [...at(f, e * 0.4, 0, 0).slice(0, 2) as P2, h - 0.68, 0.035], [...at(f, e * 0.55, 0, 0).slice(0, 2) as P2, h - 0.35, 0.035]], 5); b.box(f, e * 0.55 - 0.17, e * 0.55 + 0.17, -0.14, 0.16, h - 0.4, h, { back: true, bottom: true }); });
  }));
}
/** The kiosk: a small square stand under a hipped copper roof. */
function kiosk(b: SquareBuilder, sun: P2): void {
  const k = spec.kiosk, [u, v] = k.at, h = k.half, w = h - 0.42;
  b.stand(u, v, () => {
    for (let i = 0; i < 4; i++) {
      const f = face(k.turn + i * 90, u, v);
      b.with({ color: [60, 78, 66] }, () => b.rect(f, -w, w, w, -0.3, k.eaves)); b.with({ color: [78, 98, 84] }, () => { for (const s of [-w, w - 0.12]) b.box(f, s, s + 0.12, w, w + 0.05, 0, k.eaves, {}); b.box(f, -w, w, w, w + 0.08, 0.95, 1.05, { bottom: true }); });
      b.with({ color: [40, 46, 46], mat: MAT.dark }, () => b.rect(f, -w + 0.2, w - 0.2, w + 0.02, 1.08, 2.1)); b.with({ color: [96, 118, 102] }, () => b.rect(f, -w + 0.2, w - 0.2, w + 0.02, 0.15, 0.85));
      b.with({ color: COPPER }, () => { b.poly([at(f, -h, h, k.eaves), at(f, h, h, k.eaves), at(f, 0.12, 0.12, k.top), at(f, -0.12, 0.12, k.top)]); b.rect(f, -h, h, h, k.eaves - 0.12, k.eaves); });
    }
    const f = face(k.turn, u, v), sq = (r: number, z: number): P3[] => [at(f, -r, r, z), at(f, r, r, z), at(f, r, -r, z), at(f, -r, -r, z)];
    b.with({ color: [86, 104, 92] }, () => b.poly(sq(h, k.eaves - 0.12).reverse())); b.with({ color: COPPER }, () => { b.poly(sq(0.12, k.top)); b.lathe(u, v, [[0.1, k.top], [0.12, k.top + 0.12], [0.001, k.top + 0.3]], 7, [1, 1], 0, true); });
  });
  throwShade(b, across(u, v, w, sun), k.top, sun);
}

/** The circle's mesh on the ground `ground` (metres over its middle), with the sun's throw for a metre of height. */
export function loganMesh(ground: Ground, sun: P2): Mesh {
  const b = new SquareBuilder(ground);
  fountain(b, sun); kiosk(b, sun);
  for (const t of spec.seats.at) seat(b, t, sun);
  for (const [u, v] of spec.masts.at) mast(b, u, v);
  for (const h of spec.hedges) hedge(b, L(h.line), h.width, h.height, sun);
  for (const r of spec.rows) {
    // a screen of clipped small trees: leaves from about 1.3 m up, on many thin stems
    const q = fine(L(r.line), 2), w = r.width / 2, z = 1.3, h = r.height;
    b.with({ mat: MAT.carved, color: SCREEN }, () => run(b, q, [[w - 0.3, z], [w, z + 0.3], [w, h - 0.4], [w - 0.4, h], [-w + 0.4, h], [-w, h - 0.4], [-w, z + 0.3], [-w + 0.3, z]]));
    b.with({ color: [112, 94, 78] }, () => { for (const [x, y, t] of along(q, 1.15)) both(e => { const u = x - Math.sin(t) * e * 0.5, v = y + Math.cos(t) * e * 0.5; b.stand(u, v, () => b.limb([[u, v, -0.1, 0.05], [u + 0.1 * e, v, z + 0.2, 0.035]], 5)); }); });
    throwShade(b, q, h, sun);
  }
  for (const [u, v, h] of spec.shrubs_at) b.stand(u, v, () => leaf(b, u + (hash(u, v, 7) - 0.5) * 0.6, v + (hash(u, v, 8) - 0.5) * 0.6, 0, 0.5 + 0.3 * hash(u, v, 3), Math.max(0.5, h * (0.6 + 0.4 * hash(u, v, 9))), 1, 0.12));
  return b.mesh();
}
