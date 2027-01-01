/**
 * The Fairmount Water Works in detail (detail/near.ts): the two mill houses on the river with their stone fronts and the deck
 * on top, and on it the open pavilion, the two small temples at its ends, the entrance houses, and the engine house with its
 * porch. Plans and heights are the landmark's, from the Historic American Engineering Record's measured drawings
 * (water_works.json); the openings, balustrades, and colours from photographs. The dressing is illustrative
 * (docs/design/landmarks.md, "Landmarks in detail"). Heights count from the deck. The page draws the ground's heights doubled,
 * so the river lies twice as far below the deck as it does; the stone fronts are drawn down to it, their openings at true size.
 */
import spec from './water_works.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { doric, slab, surround } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, parapet, plate, run, sides } from '../detail/order';

const CREAM: RGB = [234, 227, 208], STONE: RGB = [182, 178, 168], WET: RGB = [104, 98, 88], TAN: RGB = [202, 187, 158], ROOF: RGB = [150, 160, 162], BRICK: RGB = [166, 128, 112], SLATE: RGB = [142, 140, 134], WHITE: RGB = [240, 238, 230];
const D = spec.deck, LAND = spec.land_edge, PV = spec.pavilion, TEMPLES = spec.temples, HOUSES = spec.houses, EN = spec.engine;
// Rule, by eye from the photographs (# heuristic): how far down the fronts go (below the river as drawn), the wet band's top, and every opening
const FOOT = -20, WETTOP = -16.9, RAIL = 0.86, f0 = face(0), f90 = face(90), f180 = face(180), f270 = face(270);

/** A pane or door set back in a wall. */
const op = (c: number, w: number, z0: number, z1: number, fill: Opening['fill'] = 'glass', rise = 0, depth = 0.35): Opening => ({ c, w, z0, z1, rise, depth, fill });
/** A balustrade between pedestals. */
function rail(b: Builder, f: Face, s0: number, s1: number, d: number, z: number, post = 3.4): void {
  const n = Math.max(1, Math.round((s1 - s0) / post)), p = (s1 - s0) / n;
  b.with({ color: WHITE, mat: MAT.plain }, () => {
    for (let i = 0; i < n; i++) b.balustrade(f, s0 + i * p + 0.2, s0 + (i + 1) * p - 0.2, d - 0.22, z, RAIL, 0.38);
    for (let i = 0; i <= n; i++) { const s = Math.max(s0 + 0.21, Math.min(s1 - 0.21, s0 + i * p)); b.box(f, s - 0.21, s + 0.21, d - 0.43, d - 0.01, z, z + RAIL + 0.03, { back: true }); b.box(f, s - 0.26, s + 0.26, d - 0.48, d + 0.04, z + RAIL + 0.03, z + RAIL + 0.13, { back: true, bottom: true }); }
  });
}
/** A stone front from the deck down into the river: `up` its small openings, and the wide arch of the race at its foot. */
function front(b: Builder, f: Face, d: number, s0: number, s1: number, up: Opening[], race: number, z = 0, stone: RGB = STONE): void {
  const c = (s0 + s1) / 2, a = op(c, race, FOOT, -14.6, 'dark', race * 0.3, 1.6), mid = -10;
  b.with({ color: stone, mat: MAT.ashlar, ledge: [z - 0.5, 0.5] }, () => b.wall(f, d, s0, s1, mid, z, up));
  b.with({ color: stone, mat: MAT.ashlar, ledge: [0, 0] }, () => b.wall(f, d, s0, s1, WETTOP, mid, race ? [{ ...a, z0: WETTOP }] : []));
  b.with({ color: WET, mat: MAT.ashlar, ledge: [0, 0] }, () => { if (!race) b.box(f, s0, s1, d - 0.2, d + 0.12, FOOT, WETTOP); else { b.box(f, s0, c - race / 2, d - 0.2, d + 0.12, FOOT, WETTOP); b.box(f, c + race / 2, s1, d - 0.2, d + 0.12, FOOT, WETTOP); b.with({ mat: MAT.dark, color: [44, 42, 40] }, () => b.rect(f, c - race / 2, c + race / 2, d - 1.6, FOOT, WETTOP)); } });
  if (race) b.with({ color: [178, 174, 164], mat: MAT.plain }, () => surround(b, f, d, { ...a, z0: WETTOP }, 0.55, 0.1));
  for (const o of up) b.with({ color: WHITE, mat: MAT.plain }, () => { surround(b, f, d, o, 0.16, 0.1); b.box(f, o.c - o.w / 2 - 0.25, o.c + o.w / 2 + 0.25, d, d + 0.22, o.z0 - 0.22, o.z0, { bottom: true }); });
}
const fan = (c: number): Opening => op(c, 2.1, -3.7, -3.66, 'glass', 1.05, 0.4);
/** The mill house: its fronts stand out and back by turns, with a balcony before the door in each recess. */
function mill(b: Builder): void {
  for (const [i, [y0, y1, x]] of D.entries()) {
    const c = -(y0 + y1) / 2, w = y1 - y0, deep = i % 2 === 1;
    if (deep) {
      const o = op(c, 1.5, -7.6, -4.4, 'louver', 0.75, 0.4); front(b, f270, -x, -y1, -y0, [o], 0);
      b.with({ color: [178, 174, 164], mat: MAT.plain }, () => { for (const e of [-1, 1]) b.box(f270, c + e * 1.1 - 0.17, c + e * 1.1 + 0.17, -x, -x + 0.24, -7.6, -4.4); b.box(f270, c - 1.6, c + 1.6, -x, -x + 1.35, -8.1, -7.6, { bottom: true }); for (const e of [-1, 1]) b.box(f270, c + e * 1.2 - 0.15, c + e * 1.2 + 0.15, -x, -x + 1.0, -8.8, -8.1, { bottom: true }); });
      rail(b, f270, c - 1.6, c + 1.6, -x + 1.35, -7.6, 3.2);
      for (const [f, s] of [[f0, -(y0 + y1) / 2], [f180, (y0 + y1) / 2]] as [Face, number][]) b.with({ color: WHITE, mat: MAT.plain }, () => b.balustrade(f, f === f0 ? x - 1.1 : -x, f === f0 ? x : -x + 1.1, s + 1.4, -7.6, RAIL, 0.38));
    } else {
      front(b, f270, -x, -y1, -y0, w > 9 ? [fan(c - w * 0.24), fan(c + w * 0.24)] : [], w > 9 ? w * 0.4 : 3);
      if (w > 9) b.with({ color: [84, 58, 48], mat: MAT.plain }, () => { for (const s of [-1, 1]) for (const z of [-5.4, -7.2]) b.box(f270, c + s * 1.3 - 0.28, c + s * 1.3 + 0.28, -x, -x + 0.07, z, z + 0.42, { bottom: true }); });
      // the returns beside the recesses, and at the two ends
      const s = (n?: number[]) => (n ? n[2] : 4);   // at the ends, on under the deck
      b.with({ color: STONE, mat: MAT.ashlar, ledge: [-0.5, 0.5] }, () => { b.rect(f0, x, s(D[i + 1]), -y0, FOOT, 0); b.rect(f180, -s(D[i - 1]), -x, y1, FOOT, 0); });
    }
    b.with({ color: BRICK, mat: MAT.plain, ledge: [0, 0] }, () => plate(b, x, y0, LAND, y1, 0));
  }
  // the coping and the balustrade follow the fronts
  const line: P2[] = D.flatMap(([y0, y1, x]) => [[x, y1], [x, y0]] as P2[]);
  b.with({ color: [190, 186, 176], mat: MAT.plain }, () => b.sweep(line, false, [...cornice(-0.62, 0.5, 0.3), [-0.5, 0.03]]));
  for (const [i, [y0, y1, x]] of D.entries()) {
    rail(b, f270, -y1, -y0, -x, 0.02); if (i % 2) continue;
    if (D[i + 1]) rail(b, f0, x + 0.42, D[i + 1][2], -y0, 0.02); if (D[i - 1]) rail(b, f180, -D[i - 1][2], -x - 0.42, y1, 0.02);
  }
  const s0 = D[D.length - 1][0], s1 = D[0][1];
  b.with({ color: STONE, mat: MAT.ashlar }, () => { b.rect(f90, s0, s1, LAND, -5, 0); b.rect(f0, 4, LAND, -s0, -5, 0); b.rect(f180, -LAND, -4, s1, -5, 0); }); rail(b, f90, s0, s1, LAND, 0);
}
/** Seams on a slope of a metal roof, from its ridge to its eave. */
function seams(b: Builder, r0: P3, r1: P3, e0: P3, e1: P3, up: P3, pitch = 0.95): void {
  const n = Math.round(Math.hypot(r1[0] - r0[0], r1[1] - r0[1]) / pitch), m = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  b.with({ color: [172, 180, 180], mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 1; i < n; i++) b.beam(m(r0, r1, i / n), m(e0, e1, i / n), 0.07, 0.06, up); });
}
/** A temple's top: its entablature, a gable at the river and at the land, and the metal roof between. */
function top(b: Builder, x0: number, x1: number, y0: number, y1: number, z0: number, ze: number, zr: number): void {
  const o = 0.42, c = (y0 + y1) / 2, half = (y1 - y0) / 2, ring: P2[] = [[x0 + o, y0 + o], [x1 - o, y0 + o], [x1 - o, y1 - o], [x0 + o, y1 - o]], h = ze - z0, k = 0.26;
  b.sweep(ring, true, [[-0.5, z0], [0, z0], [0, z0 + h * 0.3], [0.05, z0 + h * 0.32], [0.05, z0 + h * 0.38], [0, z0 + h * 0.4], [0, z0 + h * 0.62], [0.12, z0 + h * 0.7], [0.36, z0 + h * 0.74], [o, z0 + h * 0.95], [o, ze], [-0.2, ze + 0.03]]);
  for (const [f, d] of [[f270, -x0], [f90, x1]] as [Face, number][]) {
    const m = f === f90 ? c : -c, rise = zr - ze, i = k * half / rise;
    b.with({ ao: 0.86, mat: MAT.plain, ledge: [zr - k, 0.5] }, () => b.poly([at(f, m - half, d - o, ze), at(f, m + half, d - o, ze), at(f, m, d - o, zr)]));
    b.band(f, [[m - half + i, ze], [m, zr - k], [m + half - i, ze]], [[m - half, ze], [m, zr], [m + half, ze]], d - o - 0.2, d);
    if (half > 5) b.with({ color: [120, 112, 98], mat: MAT.louver }, () => b.extrude(f, Array.from({ length: 12 }, (_, j) => { const a = j * Math.PI / 6; return [m + 0.34 * Math.cos(a), ze + rise * 0.48 + 0.34 * Math.sin(a)] as P2; }), d - o, d - o + 0.08));
  }
  b.with({ color: ROOF, mat: MAT.roof, ledge: [0, 0] }, () => { slab(b, [[x0, c, zr + 0.03], [x1, c, zr + 0.03], [x1, y0 - 0.05, ze + 0.02], [x0, y0 - 0.05, ze + 0.02]]); slab(b, [[x0, c, zr + 0.03], [x1, c, zr + 0.03], [x1, y1 + 0.05, ze + 0.02], [x0, y1 + 0.05, ze + 0.02]]); });
  for (const y of [y0, y1]) seams(b, [x0, c, zr + 0.03], [x1, c, zr + 0.03], [x0, y, ze + 0.02], [x1, y, ze + 0.02], [0, (y - c) * 0.3, 1]);
}
/** The open pavilion: columns all round, and nothing within. */
function pavilion(b: Builder): void {
  const { roof: [x0, y0, x1, y1, ze, zr], head, r, cols } = PV;
  for (const [x, y] of cols) doric(b, f0, x, -y, 0, head, r, false);
  b.with({ ao: 0.62, mat: MAT.plain }, () => plate(b, x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5, head + 0.12, true)); top(b, x0, x1, y0, y1, head, ze, zr);
}
/** The two small temples at the ends of the mill house: a porch of four columns to the river, and a room behind. */
function temples(b: Builder): void {
  for (const [i, t] of TEMPLES.entries()) {
    const [x0, y0, x1, y1] = t.room, [a, c, p, q, ze, zr] = t.roof, z = t.head, blank = (m: number, w = 1.5): Opening => ({ c: m, w, z0: 0.75, z1: 2.55, rise: 0.4, depth: 0.12, fill: 'open' });
    for (const [x, y] of t.cols) doric(b, f0, x, -y, 0, z, 0.27, false);
    b.with({ ao: 0.62, mat: MAT.plain }, () => plate(b, a + 0.4, c + 0.4, x0 + 0.1, q - 0.4, z + 0.05, true));
    for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) {
      const l = s1 - s0, end = f.dx * f.dx > 0.5, ms = end ? [(s0 + s1) / 2] : [0.17, 0.5, 0.83].map(u => s0 + l * u), river = f.dx < -0.5;
      const ops = ms.map((m, j): Opening => (end ? op(m, 1.4, 0.12, 2.7, river ? 'dark' : 'glass', river ? 0 : 0.35) : j === 1 ? op(m, 1.35, 0.8, 2.5, 'glass', 0.35) : blank(m)));
      b.with({ mat: MAT.plain, ledge: [z, 0.5] }, () => b.wall(f, d, s0, s1, -0.5, z + 0.1, ops)); for (const o of ops) { if (o.fill === 'open') b.with({ ao: 0.9 }, () => b.rect(f, o.c - o.w / 2 - 0.05, o.c + o.w / 2 + 0.05, d - 0.12, o.z0 - 0.05, o.z1 + 0.45)); surround(b, f, d, o, 0.14, 0.07); }
      b.box(f, s0, s1, d, d + 0.1, -0.5, 0.42);
    }
    top(b, a, p, c, q, z, ze, zr);
    if (i === 0) {   // the lantern on the caretaker's house
      const [m, n, u, v, z0, z1] = spec.lantern; mass(b, m, n, u, v, z0 - 0.6, z0 + 0.5); for (const { f, s0, s1, d } of sides(m + 0.15, n + 0.15, u - 0.15, v - 0.15)) { b.with({ mat: MAT.louver, color: [150, 150, 142] }, () => b.rect(f, s0 + 0.2, s1 - 0.2, d - 0.06, z0 + 0.5, z1 - 0.65)); for (const s of [s0 + 0.12, (s0 + s1) / 2, s1 - 0.12]) b.box(f, s - 0.12, s + 0.12, d - 0.2, d + 0.02, z0 + 0.5, z1 - 0.65, { top: false }); }
      mass(b, m - 0.15, n - 0.15, u + 0.15, v + 0.15, z1 - 0.65, z1 - 0.4, { bottom: true }); const e: P3[] = [[m - 0.15, n - 0.15, z1 - 0.4], [u + 0.15, n - 0.15, z1 - 0.4], [u + 0.15, v + 0.15, z1 - 0.4], [m - 0.15, v + 0.15, z1 - 0.4]]; b.with({ color: ROOF, mat: MAT.roof }, () => { for (let j = 0; j < 4; j++) b.poly([e[j], e[(j + 1) % 4], [(m + u) / 2, (n + v) / 2, z1]]); });
    }
    const cx = i ? -1.5 : 1.2, cy = (y0 + y1) / 2 + 1.1; b.with({ mat: MAT.plain }, () => { mass(b, cx - 0.4, cy - 0.6, cx + 0.4, cy + 0.6, ze, zr + 0.9); mass(b, cx - 0.48, cy - 0.68, cx + 0.48, cy + 0.68, zr + 0.75, zr + 0.95, { bottom: true }); });
  }
}
/** The two entrance houses, each with a doorway to the land and a river figure lying on top of it. */
function houses(b: Builder): void {
  for (const { body: [x0, y0, x1, y1, ze, zr], door: [p, q, u, v, zt] } of HOUSES) {
    const cx = (x0 + x1) / 2, m = (q + v) / 2;
    for (const [i, { f, s0, s1, d }] of sides(x0, y0, x1, y1).entries()) {   // small windows: five to the river, four beside the doorway, one at each end
      const ps = i === 1 ? [0.09, 0.26, 0.74, 0.91] : i === 3 ? [0.1, 0.3, 0.5, 0.7, 0.9] : [0.5];
      b.with({ mat: MAT.plain, ledge: [ze - 0.35, 0.3] }, () => b.wall(f, d, s0, s1, -0.5, ze - 0.3, ps.map(t => op(s0 + (s1 - s0) * t, 0.85, 0.75, 1.75))));
    }
    b.sweep([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, [[0, ze - 0.4], [0.08, ze - 0.36], [0.12, ze - 0.16], [0.32, ze - 0.1], [0.32, ze], [-0.2, ze + 0.02]]);
    b.with({ color: ROOF, mat: MAT.roof }, () => { for (const x of [x0 - 0.3, x1 + 0.3]) slab(b, [[cx, y0 - 0.3, zr], [cx, y1 + 0.3, zr], [x, y1 + 0.3, ze], [x, y0 - 0.3, ze]]); }); for (const [f, y, s] of [[f0, -y0, cx], [f180, y1, -cx]] as [Face, number, number][]) b.poly([at(f, s - 2.2, y + 0.25, ze), at(f, s + 2.2, y + 0.25, ze), at(f, s, y + 0.25, zr)]);
    for (const x of [x0 - 0.3, x1 + 0.3]) seams(b, [cx, y0, zr], [cx, y1, zr], [x, y0, ze], [x, y1, ze], [(x - cx) * 0.3, 0, 1]);
    // the doorway: two flat posts, a sunk door, a heavy cornice, and the figure on its block
    b.with({ mat: MAT.plain }, () => { b.wall(f90, u, q, v, -0.5, zt - 1.3, [op(m, 1.5, 0.12, 2.6, 'glass', 0, 0.45)]); b.rect(f0, p, u, -q, -0.5, zt - 1.3); b.rect(f180, -u, -p, v, -0.5, zt - 1.3); for (const e of [-1, 1]) b.box(f90, m + e * 1.45 - 0.3, m + e * 1.45 + 0.3, u, u + 0.14, -0.4, zt - 1.75); });
    b.with({ mat: MAT.plain }, () => { b.rect(f270, -v, -q, -p, ze - 0.5, zt - 1.3); b.sweep([[p, q], [u, q], [u, v], [p, v]], true, [[0, zt - 1.75], [0.12, zt - 1.7], [0.14, zt - 1.35], [0.4, zt - 1.25], [0.42, zt - 1.05], [-0.4, zt - 1.0]]); mass(b, p + 0.2, q + 0.5, u - 0.2, v - 0.5, zt - 1.1, zt - 0.55); plate(b, p, q, u, v, zt - 1.02); });
    const g = (s: number, w: number, r: number): [number, number, number, number] => [(p + u) / 2 + 0.05, m + s, zt - 0.55 + w, r];
    b.with({ color: WHITE, mat: MAT.plain, ledge: [0, 0] }, () => { b.limb([g(-1.15, 0.16, 0.14), g(-0.5, 0.3, 0.24), g(0.25, 0.3, 0.3), g(0.6, 0.62, 0.32), g(0.72, 1.0, 0.24)], 9); b.limb([g(0.76, 1.3, 0.17), g(0.78, 1.42, 0.17)], 9); b.limb([g(0.7, 0.98, 0.12), g(1.12, 0.62, 0.1), g(1.0, 0.14, 0.09)], 7); b.limb([g(-0.1, 0.4, 0.2), g(-0.45, 0.78, 0.15), g(-0.8, 0.16, 0.12)], 7); });
  }
}
// ---- the engine house, on axes of its own ----
const [EX, EY, ET] = EN.at, [EU, EV] = EN.half, [E0, EE, ER, EC] = EN.z, [W0, WE, WR, WP] = EN.wing, ef = (a: number): Face => face(a + ET, EX, EY), RAD = ET * Math.PI / 180;
const E = (u: number, v: number, z = 0): P3 => [EX + u * Math.cos(RAD) - v * Math.sin(RAD), EY + u * Math.sin(RAD) + v * Math.cos(RAD), z];
function engine(b: Builder): void {
  const G = E0 - 1.4, river = ef(270), land = ef(90), S = EV / 3 * 2;
  for (const [f, isLand] of [[river, false], [land, true]] as [Face, boolean][]) {
    const c = [-S, 0, S], low = c.map((s, i) => (isLand && i === 1 ? op(s, 2.2, E0, E0 + 2.9) : op(s, 1.15, E0 + 0.7, E0 + 2.7))), mid = c.map(s => op(s, 1.25, E0 + 4.3, E0 + 6.2, 'glass', 0, 0.22)), hi = c.map(s => op(s, 1.2, E0 + 8.1, E0 + 9.2));
    b.with({ mat: MAT.plain, ledge: [E0 + 7.4, 0.3] }, () => { b.wall(f, EU, -EV, EV, G, E0 + 3.5, low); b.wall(f, EU, -EV, EV, E0 + 3.5, E0 + 7.4, mid); });
    b.with({ mat: MAT.plain, ledge: [EE - 0.4, 0.4] }, () => b.wall(f, EU, -EV, EV, E0 + 7.4, EE, hi)); for (const o of [...low, ...mid, ...hi]) { surround(b, f, EU, o, 0.13, 0.07); b.box(f, o.c - o.w / 2 - 0.2, o.c + o.w / 2 + 0.2, EU, EU + 0.16, o.z0 - 0.16, o.z0, { bottom: true }); }
    for (const s of c) surround(b, f, EU, op(s, 2.0, E0 + 4.0, E0 + 6.3, 'glass', 0.45), 0.12, 0.08);   // the shallow arch round each main window
    b.box(f, -EV, EV, EU, EU + 0.14, E0 + 7.3, E0 + 7.55, { bottom: true }); b.box(f, -EV, EV, EU, EU + 0.14, E0 + 3.4, E0 + 3.6, { bottom: true });
    b.box(f, -EV - 0.05, EV + 0.05, EU, EU + 0.45, EE - 0.3, EE, { bottom: true });
  }
  b.with({ color: ROOF, mat: MAT.roof }, () => { for (const e of [-1, 1]) slab(b, [E(0, -EV, ER), E(0, EV, ER), E(e * (EU + 0.45), EV, EE), E(e * (EU + 0.45), -EV, EE)]); });
  for (const e of [-1, 1]) seams(b, E(0, -EV, ER), E(0, EV, ER), E(e * (EU + 0.45), -EV, EE), E(e * (EU + 0.45), EV, EE), [e * 0.4, 0, 1], 0.8);
  // the gable ends: a wall that rises past the roof to a level top between two chimneys
  const K = EN.stack, up = (u: number) => EE + (ER - EE) * (1 - u / EU) + 0.25;
  for (const f of [ef(0), ef(180)]) {
    for (const [d, flip] of [[EV + 0.02, false], [EV - 0.55, true]] as [number, boolean][]) for (const ps of [[[-EU, flip ? EE - 1 : WE], [EU, flip ? EE - 1 : WE], [EU, EE + 0.25], [K, up(K)], [-K, up(K)], [-EU, EE + 0.25]], [[-K, up(K)], [K, up(K)], [K, EC - 0.55], [-K, EC - 0.55]]] as P2[][]) { const q = ps.map(p => at(f, p[0], d, p[1])); b.with({ mat: MAT.plain }, () => b.poly(flip ? q.reverse() : q)); }
    const cap = (p: P2, q: P2) => b.poly([at(f, p[0], EV + 0.1, p[1]), at(f, q[0], EV + 0.1, q[1]), at(f, q[0], EV - 0.6, q[1]), at(f, p[0], EV - 0.6, p[1])]); cap([-EU, EE + 0.27], [-K, up(K) + 0.02]); cap([K, up(K) + 0.02], [EU, EE + 0.27]); b.box(f, -K, K, EV - 0.62, EV + 0.1, EC - 0.6, EC - 0.4, { back: true, bottom: true });
    for (const e of [-1, 1]) { b.with({ mat: MAT.plain }, () => b.box(f, e * K - 0.85, e * K + 0.85, EV - 1.4, EV + 0.06, EE + 0.5, EC, { back: true })); b.box(f, e * K - 0.95, e * K + 0.95, EV - 1.5, EV + 0.16, EC - 0.24, EC, { back: true, bottom: true }); }
    for (const s of [-2.2, 2.2]) b.with({ mat: MAT.plain }, () => { const o = op(s, 1.0, E0 + 8.1, E0 + 9.2); surround(b, f, EV + 0.02, o, 0.13, 0.08); b.with({ mat: MAT.dark, color: [60, 62, 64] }, () => b.rect(f, s - 0.5, s + 0.5, EV + 0.05, o.z0, o.z1)); });
    // the low wing on this side, its walls to the river and the land carried up past its roof
    const end = EV + W0;
    b.with({ mat: MAT.plain, ledge: [WE - 0.3, 0.3] }, () => b.wall(f, end, -EU, EU, G, WE, [-4.7, -1.6, 1.6, 4.7].map(s => op(s, 1.15, E0 + 0.9, E0 + 2.9)))); b.box(f, -EU, EU, end, end + 0.25, WE - 0.25, WE, { bottom: true });
    b.with({ color: [120, 128, 130], mat: MAT.roof }, () => b.poly([at(f, -EU, end, WE), at(f, EU, end, WE), at(f, EU, EV, WR), at(f, -EU, EV, WR)]));
  }
  for (const [f, isLand] of [[river, false], [land, true]] as [Face, boolean][]) for (const e of [-1, 1]) {
    const m = e * (EV + W0 / 2), a = m - W0 / 2, z = m + W0 / 2, o = op(m, 2.0, E0 + 4.5, E0 + 4.55, 'glass', 0.95);
    b.with({ mat: MAT.plain, ledge: [WP, 0.3] }, () => { b.wall(f, EU, a, z, G, E0 + 3.5, [op(m, 1.5, E0, E0 + 2.7, isLand ? 'dark' : 'glass')]); b.wall(f, EU, a, z, E0 + 3.5, WP - 0.2, [o]); b.rect(f === river ? land : river, -z, -a, -EU + 0.35, WE - 0.6, WP - 0.2); }); surround(b, f, EU, o, 0.16, 0.08); surround(b, f, EU, op(m, 1.5, E0, E0 + 2.7), 0.16, 0.08);
    b.box(f, a - 0.1, z + 0.1, EU - 0.42, EU + 0.1, WP - 0.2, WP, { back: true, bottom: true }); b.box(f, a, z, EU, EU + 0.14, E0 + 3.4, E0 + 3.6, { bottom: true }); for (const s of [a, z]) b.box(f, s - 0.02, s + 0.02, EU - 0.35, EU, WE - 0.3, WP - 0.2, { back: true });
    if (isLand) { b.with({ color: [58, 54, 52], mat: MAT.plain }, () => b.extrude(f, [[m - 1.4, E0 + 2.75], [m + 1.4, E0 + 2.75], [m + 1.2, E0 + 3.2], [m, E0 + 3.45], [m - 1.2, E0 + 3.2]], EU, EU + 2.2)); }
  }
}
/** The terrace before the engine house over the river, its porch, and the striped awning outside it. */
function terrace(b: Builder): void {
  const r = EN.terrace as P2[], n = r.length;
  for (let i = 0; i < n; i++) {
    const { f, l } = run(r[i], r[(i + 1) % n]); if (i > 3) continue;
    const lights = i === 1 ? [0.12, 0.3, 0.5, 0.7, 0.88].map((t, j) => (j === 2 ? op(l * t, 1.0, -4.7, -2.5, 'dark', 0.5) : op(l * t, 1.3, -2.7, -2.65, 'glass', 0.6, 0.3))) : [];
    b.with({ color: TAN, mat: MAT.plain, ledge: [E0 - 0.6, 0.5] }, () => b.wall(f, 0, 0, l, -10, E0, lights)); b.with({ color: STONE, mat: MAT.ashlar }, () => b.box(f, 0, l, -0.5, 0.3, FOOT, -10)); for (const o of lights) b.with({ color: WHITE }, () => surround(b, f, 0, o, 0.14, 0.08));
    b.with({ color: [212, 202, 180], mat: MAT.plain }, () => { b.box(f, 0, l, -0.3, 0.2, E0 - 0.35, E0, { bottom: true }); if (l > 9) for (const s of [0.25, l - 0.25]) b.box(f, s - 0.25, s + 0.25, 0, 0.16, -10, E0 - 0.35); });
    if (i < 3) rail(b, f, 0.1, l - 0.1, 0.05, E0);
  }
  b.with({ color: BRICK, mat: MAT.plain, ledge: [0, 0] }, () => b.poly(r.map(p => [p[0], p[1], E0 + 0.01] as P3)));
  const [z0, z1, zt] = EN.porch_z, q = EN.porch as P2[]; for (const [x, y] of EN.porch_cols) doric(b, f0, x, -y, E0, z0, 0.22, false);
  for (let i = 0; i < 4; i++) { const { f, l } = run(q[i], q[(i + 1) % 4]); b.box(f, -0.1, l + 0.1, -0.3, 0.1, z0, z1, { bottom: true }); } b.with({ color: ROOF, mat: MAT.roof }, () => b.poly(q.map(p => [p[0], p[1], z1] as P3))); b.with({ ao: 0.6 }, () => b.poly([...q].reverse().map(p => [p[0], p[1], z0 + 0.02] as P3)));
  // the awning: stripes from the porch's edge out to a slim rail over the balustrade
  const { f, l } = run(q[0], q[1]), k = 34, w = l / k, out = EN.awning;
  for (let i = 0; i < k; i++) b.with({ color: i % 2 ? [226, 226, 220] : [128, 138, 146], mat: MAT.plain, ledge: [0, 0] }, () => { const s = i * w, e = s + w, up = [at(f, s, out, zt), at(f, e, out, zt), at(f, e, 0.1, z1), at(f, s, 0.1, z1)]; b.poly(up); b.with({ ao: 0.6 }, () => b.poly(up.map(p => [p[0], p[1], p[2] - 0.04] as P3).reverse())); b.box(f, s, e, out - 0.03, out, zt - 0.32, zt, { back: true, bottom: true }); });
  b.with({ color: [90, 92, 94], mat: MAT.plain }, () => { for (let i = 0; i <= 8; i++) b.box(f, l * i / 8 - 0.05, l * i / 8 + 0.05, out - 0.14, out - 0.04, E0, zt, { back: true, top: false }); });
  const [a, c, p, u, h] = spec.passage; b.with({ mat: MAT.plain }, () => { mass(b, a, c, p, u, -1, h, { top: false }); parapet(b, a, c, p, u, h - 0.4, h, 0.3); }); b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, a, c, p, u, h - 0.3));
}
/** The later mill house beside the dam, a deck on stone walls. */
function newmill(b: Builder): void {
  const r = spec.new_mill as P2[], z = 0.25;
  for (let i = 0; i < r.length; i++) {
    const { f, l } = run(r[i], r[(i + 1) % r.length]), river = i === 0, dam = i === r.length - 1, n = 5;
    const ops = river ? Array.from({ length: n }, (_, j) => (j % 2 ? op(l * (j + 0.5) / n, 1.5, -4.6, -2.9, 'glass', 0.75) : op(l * (j + 0.5) / n, 1.5, -4.6, -2.5))) : dam ? [op(l * 0.2, 0.6, -4.4, -2.8, 'glass', 0.3), op(l * 0.26, 0.6, -4.4, -2.8, 'glass', 0.3), op(l * 0.85, 0.7, -8.2, -2.4, 'glass'), op(l * 0.92, 0.7, -8.2, -2.4, 'glass')] : [];
    b.with({ color: STONE, mat: MAT.ashlar, ledge: [z - 0.5, 0.5] }, () => { b.wall(f, 0, 0, l, -10, z, ops); if (river || dam) b.wall(f, 0, 0, l, FOOT, -10, dam ? [op(l * 0.52, 3.8, FOOT, -13.4, 'dark', 1.9, 0.8)] : Array.from({ length: 5 }, (_, j) => op(l * (j + 0.5) / 5, 4.0, FOOT, -14.6, 'dark', 1.2, 1.2))); else b.rect(f, 0, l, 0, FOOT, -10); });
    for (const o of ops) b.with({ color: WHITE }, () => surround(b, f, 0, o, 0.15, 0.08));
    b.with({ color: [190, 186, 176], mat: MAT.plain }, () => b.box(f, -0.1, l + 0.1, -0.4, 0.25, z - 0.4, z, { bottom: true })); if (river || dam) rail(b, f, 0.1, l - 0.1, 0.05, z);
  }
  // the deck, in two convex pieces
  b.with({ color: SLATE, mat: MAT.plain, ledge: [0, 0] }, () => { for (const k of [[0, 1, 2, 6], [2, 3, 4, 5, 6]]) b.poly(k.map(i => [r[i][0], r[i][1], z] as P3)); });
}

/** The gazebo at the head of the dam: columns in a ring, a beam, and a stepped dome. */
function gazebo(b: Builder): void {
  const { at: [x, y, r], z: [foot, z0, z1, z2, z3], cols } = spec.gazebo;
  b.with({ color: STONE, mat: MAT.ashlar }, () => b.stack(x, y, 12, [[r + 0.7, foot], [r + 0.7, z0], [0, z0 + 0.01]]));
  b.with({ color: WHITE }, () => {
    for (const [u, v] of cols) doric(b, f0, u, -v, z0, z1, 0.2, false);
    b.with({ mat: MAT.plain }, () => { b.lathe(x, y, [[r - 0.4, z1], [r + 0.2, z1], [r + 0.2, z1 + (z2 - z1) * 0.7], [r + 0.5, z2 - 0.1], [r + 0.5, z2]], 24); b.with({ ao: 0.6 }, () => b.lathe(x, y, [[0.01, z1 + 0.02], [r - 0.4, z1]], 24)); });
  });
  b.with({ color: ROOF, mat: MAT.roof }, () => b.lathe(x, y, [[r + 0.5, z2], [r - 0.6, z2 + 0.75], [r - 0.8, z2 + 0.78], [r - 1.6, z2 + 1.25], [0.75, z2 + 1.5]], 24)); b.with({ color: WHITE, mat: MAT.plain }, () => b.lathe(x, y, [[0.75, z2 + 1.4], [0.75, z3 - 0.5], [0.95, z3 - 0.45], [0.5, z3 - 0.1], [0, z3]], 12));
}

/** Strips on the building's axes that fill a rectangle turned to the engine house's, for its shade. */
function strips(v0: number, v1: number, z: number, n: number): number[][] {
  const c = [E(-EU, v0), E(EU, v0), E(EU, v1), E(-EU, v1)], lo = Math.min(...c.map(p => p[1])), hi = Math.max(...c.map(p => p[1])), out: number[][] = [];
  for (let i = 0; i < n; i++) {
    const y0 = lo + (hi - lo) * i / n, y1 = lo + (hi - lo) * (i + 1) / n, y = (y0 + y1) / 2, xs = c.flatMap((p, j) => { const q = c[(j + 1) % 4], t = (y - p[1]) / (q[1] - p[1]); return t >= 0 && t <= 1 ? [p[0] + (q[0] - p[0]) * t] : []; });
    if (xs.length > 1) out.push([Math.min(...xs) + 0.4, y0, Math.max(...xs) - 0.4, y1, z]);
  }
  return out;
}
const TOP = PV.roof;
export const WATER_WORKS_NEAR: NearModel = {
  id: 'water-works-near', place: spec.place, square: [-75, -70, 12.5, 92], roofs: 'fairmount-water-works', reach: 112, height: 22, stands: [6, -16], clear: 0.35, near: 3600, make: 6500,
  boxes: () => [[TOP[0] + 0.4, TOP[1] + 0.4, TOP[2] - 0.4, TOP[3] - 0.4, TOP[4], PV.head + 0.2], [TOP[0] + 0.4, -2.6, TOP[2] - 0.4, 2.6, TOP[5] - 0.9, TOP[4] - 0.1],
    ...TEMPLES.flatMap(t => [[t.room[0] + 0.1, t.room[1] + 0.1, t.room[2] - 0.1, t.room[3] - 0.1, t.roof[4]], [t.roof[0] + 0.4, t.roof[1] + 0.4, t.room[0] + 0.1, t.roof[3] - 0.4, t.roof[4], t.head + 0.2]]),
    ...HOUSES.flatMap(h => [[h.body[0] + 0.1, h.body[1] + 0.1, h.body[2] - 0.1, h.body[3] - 0.1, h.body[4]], [h.door[0], h.door[1] + 0.1, h.door[2] - 0.1, h.door[3] - 0.1, h.door[4] - 1.1]]),
    ...strips(-EV, EV, EE + 0.6, 6), ...strips(EV, EV + W0, WE, 3), ...strips(-EV - W0, -EV, WE, 3)],
  steps: b => [mill, pavilion, temples, houses, engine, terrace, newmill, gazebo].map(g => () => b.with({ color: CREAM }, () => g(b))),
};
