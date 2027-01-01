/**
 * The Pennsylvania Academy of the Fine Arts in detail (detail/near.ts): the banded front of rough brownstone, sandstone, and
 * brick on Broad Street, its pointed central arch and window under a mansard, the two wings with their carved panels, and
 * the long brick side on Cherry Street with its blind pointed arches. The plan and the roofs are the City's footprint and
 * 2025 LiDAR (pafa.json); the front's courses and openings are read from a square-on photograph scaled to the LiDAR's
 * heights and compared with the HABS east elevation (PA,51-PHILA,340-13); the side's are by eye
 * (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './pafa.json';
import { at, Builder, face, MAT, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, string } from '../detail/order';

const { pavilion: V, wings: W, body: B, aisle: L } = spec, [C, HV, XV] = V.front, X = W.x;
const STONE: RGB = [206, 190, 160], ROUGH: RGB = [112, 94, 88], BRICK: RGB = [156, 88, 72], BLACK: RGB = [74, 54, 50], PINK: RGB = [176, 134, 122], SLATE: RGB = [122, 124, 132], COPPER: RGB = [140, 172, 158], DARK: RGB = [44, 46, 50], WOOD: RGB = [112, 62, 36], GLASS: RGB = [150, 154, 153], GREEN: RGB = [138, 144, 112], FOOT = -2;
const as = (b: Builder, color: RGB, mat: Builder['mat'], g: () => void) => b.with({ color, mat, ledge: [0, 0] }, g);
const stone = (b: Builder, g: () => void) => as(b, STONE, MAT.plain, g), brick = (b: Builder, g: () => void) => as(b, BRICK, MAT.brick, g), rough = (b: Builder, g: () => void) => as(b, ROUGH, MAT.rustic, g);
type Pointed = { c: number; w: number; z: number; rise: number };

/** A pointed arch's curve from its left springing to its right, grown by `t`. */
function pointed(o: Pointed, t = 0, n = 8): P2[] {
  const a = o.w / 2, r = (o.rise * o.rise + a * a) / (2 * a), top = Math.sqrt((r + t) ** 2 - (r - a) ** 2), end = Math.asin(Math.min(1, top / (r + t))), left = Array.from({ length: n + 1 }, (_, i): P2 => { const q = end * i / n; return [o.c - a + r - (r + t) * Math.cos(q), o.z + (r + t) * Math.sin(q)]; });
  return [...left, ...left.slice(0, -1).reverse().map(([s, z]): P2 => [2 * o.c - s, z])];
}
const open = (o: Pointed, t: number, foot: number): P2[] => [[o.c - o.w / 2 - t, foot], ...pointed(o, t), [o.c + o.w / 2 + t, foot]];
/** A flat piece of wall from s0 to s1 with a pointed opening through it, `th` thick. */
function pierced(b: Builder, f: Face, d: number, th: number, o: Pointed, foot: number, s0: number, s1: number, top: number): void {
  const inner = open(o, 0, foot), n = inner.length, m = (n - 1) / 2;
  const outer = inner.map((_, i): P2 => { const e = i <= m ? s0 : s1, j = i <= m ? i : n - 1 - i; if (j === 0) return [e, foot]; const t = (j - 1) / (m - 1); return t <= 0.5 ? [e, o.z + (top - o.z) * t * 2] : [e + (o.c - e) * (t * 2 - 1), top]; });
  b.band(f, inner, outer, d - th, d);
}
const fill = (b: Builder, f: Face, d: number, o: Pointed, foot: number) => b.extrude(f, open(o, 0, foot).filter((p, i, a) => i === 0 || p !== a[i - 1]).reverse(), d - 0.02, d);
/** Black bricks laid as rows of diamonds in the red. */
function diaper(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, p: number): void {
  const nx = Math.max(1, Math.round((s1 - s0) / p)), nz = Math.max(1, Math.round((z1 - z0) / p)), u = (s1 - s0) / nx, v = (z1 - z0) / nz;
  as(b, BLACK, MAT.plain, () => { for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const c = s0 + (i + 0.5) * u, z = z0 + (j + 0.5) * v, h = 0.48, k = 0.3, out: P2[] = [[c, z - v * h], [c + u * h, z], [c, z + v * h], [c - u * h, z]], inn: P2[] = [[c, z - v * k], [c + u * k, z], [c, z + v * k], [c - u * k, z]]; for (let q = 0; q < 4; q++) { const w = (q + 1) % 4; b.poly([out[q], out[w], inn[w], inn[q]].map(([s, zz]) => at(f, s, d + 0.012, zz))); } b.poly([[c, z - v * 0.13], [c + u * 0.13, z], [c, z + v * 0.13], [c - u * 0.13, z]].map(([s, zz]) => at(f, s, d + 0.012, zz))); } });
}
const shaft = (b: Builder, f: Face, s: number, d: number, z0: number, z1: number, r: number) => {
  const [x, y] = at(f, s, d, 0);
  as(b, PINK, MAT.plain, () => b.lathe(x, y, [[r, z0 + r * 1.6], [r * 0.94, z1 - r * 2.2]], 10)); stone(b, () => { b.lathe(x, y, [[r * 1.5, z0], [r * 1.5, z0 + r * 0.8], [r, z0 + r * 1.7]], 10); b.lathe(x, y, [[r, z1 - r * 2.3], [r * 1.25, z1 - r * 1.6], [r * 1.7, z1 - r * 0.5], [r * 1.7, z1]], 8); });
};
/** Stone brackets carrying a course. */
const brackets = (b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, out: number, pitch: number, w: number) => { const n = Math.max(1, Math.round((s1 - s0) / pitch)); for (let i = 0; i <= n; i++) { const s = s0 + (s1 - s0) * i / n; b.box(f, s - w / 2, s + w / 2, d, d + out * 0.55, z0, (z0 + z1) / 2, { bottom: true }); b.box(f, s - w / 2, s + w / 2, d, d + out, (z0 + z1) / 2, z1, { bottom: true }); } };
/** The banded rough brownstone of the ground storey. */
function boulders(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number): void {
  const n = Math.round((z1 - z0) / 0.62), h = (z1 - z0) / n;
  rough(b, () => { b.rect(f, s0, s1, d, z0, z1); for (let i = 0; i < n; i++) b.box(f, s0, s1, d, d + 0.13, z0 + i * h + 0.07, z0 + (i + 1) * h, { bottom: true, ti: 0.05 }); });
}

/** One wing's front. `t` runs from the pavilion (0) to the corner (1 is `l` metres on); `e` is -1 for the south wing. */
function wing(b: Builder, f: Face, d: number, inner: number, e: number, l: number): void {
  const k = l / 8.5, S = (t: number) => inner + e * t * k, lo = (a: number, c: number): [number, number] => [Math.min(S(a), S(c)), Math.max(S(a), S(c))], all = lo(0, 8.5), bay = lo(1.05, 6.75);
  rough(b, () => { b.box(f, ...all, d - 0.2, d + 0.28, FOOT, 0.92); });
  boulders(b, f, d, ...lo(0, 1.05), 0.92, 5.85); boulders(b, f, d, ...lo(6.75, 8.5), 0.92, 5.85);
  const c = S(3.95), o: Pointed = { c, w: 2.05, z: 4.0, rise: 1.65 }, r = { ...o, w: 2.6, rise: 1.95 };
  brick(b, () => pierced(b, f, d, 0.45, r, 0.92, ...bay, 6.7));
  stone(b, () => {
    b.box(f, ...bay, d, d + 0.05, 0.92, 1.5); for (const j of [-1, 1]) b.box(f, Math.min(j < 0 ? bay[0] : c + 1.3, j < 0 ? c - 1.3 : bay[1]), Math.max(j < 0 ? bay[0] : c + 1.3, j < 0 ? c - 1.3 : bay[1]), d, d + 0.04, 3.62, 4.0, { bottom: true });
    b.band(f, open(o, 0, 1.5), open(r, 0.42, 1.5), d - 0.2, d + 0.12);
    for (const j of [-1, 1]) b.box(f, c + j * 1.62 - 0.2, c + j * 1.62 + 0.2, d, d + 0.09, 1.5, 2.6);
    b.with({ mat: MAT.carved }, () => fill(b, f, d - 0.24, o, 3.5)); b.box(f, c - 1.02, c + 1.02, d - 0.3, d - 0.1, 3.3, 3.6, { bottom: true }); b.box(f, c - 1.5, c + 1.5, d - 0.3, d + 0.22, 1.34, 1.56, { bottom: true });
    for (let j = -2; j <= 2; j++) b.lathe(...(at(f, c + j * 0.36, d - 0.2, 0).slice(0, 2) as [number, number]), [[0.02, 4.0 + 0.2], [0.13, 4.35 + (2 - Math.abs(j)) * 0.24], [0.02, 4.6 + (2 - Math.abs(j)) * 0.3]], 6);
  });
  as(b, DARK, MAT.glass, () => b.rect(f, c - 1.02, c + 1.02, d - 0.42, 1.5, 3.5)); as(b, WOOD, MAT.plain, () => { for (const j of [-1, 1]) for (const [z0, z1] of [[1.5, 1.6], [2.45, 2.53], [3.2, 3.3]]) b.box(f, c + j * 0.5 - 0.42, c + j * 0.5 + 0.42, d - 0.42, d - 0.37, z0, z1); });
  for (const s of [-1, 0, 1]) shaft(b, f, c + s * 0.93, d - 0.16, 1.55, 3.36, 0.1);
  // the belt over the ground storey, the bands of brick, and the three carved panels
  stone(b, () => { b.box(f, ...all, d - 0.2, d + 0.06, 6.7, 7.5); b.box(f, ...lo(0, 1.05), d - 0.2, d + 0.06, 5.85, 6.7); b.box(f, ...lo(6.75, 8.5), d - 0.2, d + 0.06, 5.85, 6.7); b.with({ ao: 0.8 }, () => brackets(b, f, d + 0.06, bay[0] + 0.3, bay[1] - 0.3, 6.62, 6.95, 0.18, 1.0, 0.62)); });
  brick(b, () => b.rect(f, ...all, d, 7.5, 11.5)); diaper(b, f, d, ...all, 7.62, 8.1, 0.75);
  stone(b, () => {
    b.box(f, ...all, d, d + 0.03, 8.18, 8.62, { bottom: true });
    for (const t of [2.0, 3.95, 6.0]) { const s = S(t); b.box(f, s - 0.76, s + 0.76, d, d + 0.1, 7.5, 8.75, { bottom: true }); for (let j = -3; j <= 3; j++) b.with({ ao: 0.7 }, () => b.box(f, s + j * 0.2 - 0.06, s + j * 0.2 + 0.06, d + 0.1, d + 0.14, 7.6, 8.5)); b.band(f, [[s - 0.66, 8.88], [s - 0.66, 10.18], [s + 0.66, 10.18], [s + 0.66, 8.88]], [[s - 0.78, 8.75], [s - 0.78, 10.32], [s + 0.78, 10.32], [s + 0.78, 8.75]], d, d + 0.14); b.with({ mat: MAT.carved }, () => b.rect(f, s - 0.66, s + 0.66, d + 0.05, 8.75, 10.2)); for (const [j, h] of [[-0.42, 0.95], [-0.1, 1.05], [0.2, 0.85], [0.46, 1.0]]) { const [x, y] = at(f, s + j, d + 0.07, 0); b.lathe(x, y, [[0.13, 8.85], [0.1, 8.85 + h * 0.6], [0.13, 8.85 + h * 0.75], [0.05, 8.85 + h * 0.86], [0.09, 8.85 + h * 0.95], [0.01, 8.85 + h * 1.08]], 6); } }
    b.box(f, ...all, d, d + 0.08, 10.42, 10.62, { bottom: true }); brackets(b, f, d, all[0] + 0.16, all[1] - 0.16, 10.62, 11.5, 0.42, 0.92, 0.2);
    // the gallery: a course, short shafts before dark tiles, and the eaves
    b.box(f, ...all, d - 0.6, d + 0.5, 11.5, 12.15, { bottom: true }); b.box(f, ...all, d - 0.5, d + 0.4, 12.95, 13.2, { bottom: true });
    b.box(f, ...all, d - 0.6, d + 0.62, 13.2, 13.5, { bottom: true });
  });
  as(b, DARK, MAT.plain, () => b.rect(f, ...all, d + 0.12, 12.1, 13)); stone(b, () => { const n = Math.round((all[1] - all[0]) / 0.92); for (let i = 0; i <= n; i++) b.box(f, all[0] + 0.14 + i * (all[1] - all[0] - 0.28) / n - 0.1, all[0] + 0.14 + i * (all[1] - all[0] - 0.28) / n + 0.1, d + 0.1, d + 0.34, 12.15, 12.95); });
}

/** The pavilion's front: the portal, the pointed window in its great arch, and the panels either side. */
function centre(b: Builder): void {
  const f = face(90, 0, C), d = XV, D = d + 0.45, w = 3.8;
  for (const e of [-1, 1]) {
    const s = (a: number, c: number): [number, number] => [Math.min(e * a, e * c), Math.max(e * a, e * c)];
    boulders(b, f, d, ...s(w, HV), 0.92, 6.0); rough(b, () => b.box(f, ...s(w, HV), d - 0.2, d + 0.32, FOOT, 0.92));
    stone(b, () => {
      b.box(f, ...s(w, HV), d - 0.2, d + 0.05, 6.0, 7.35); brackets(b, f, d + 0.05, ...(s(w + 0.3, HV - 0.2)), 6.2, 7.0, 0.32, 0.7, 0.24); b.box(f, ...s(w, HV), d - 0.2, d + 0.42, 7.0, 7.35, { bottom: true });
      b.poly([at(f, s(w, HV)[0], d + 0.42, 7.35), at(f, s(w, HV)[1], d + 0.42, 7.35), at(f, s(w, HV)[1], d, 8.45), at(f, s(w, HV)[0], d, 8.45)]);
      b.rect(f, ...s(w, HV), d, 7.35, 12.3); b.with({ mat: MAT.carved, ao: 0.94 }, () => b.box(f, ...s(w + 0.15, HV - 0.95), d, d + 0.09, 8.85, 11.6, { bottom: true }));
      b.box(f, ...s(w, HV), d, d + 0.14, 12.1, 12.42, { bottom: true });
      b.box(f, ...s(HV - 0.75, HV), d, d + 0.1, 12.42, 17.1); b.box(f, ...s(w, HV), d, d + 0.12, 13.25, 13.55, { bottom: true });
    });
    brick(b, () => b.rect(f, ...s(w, HV), d, 12.3, 17.1)); diaper(b, f, d, ...s(w + 0.12, HV - 0.82), 13.62, 16.4, 0.56); diaper(b, f, d, ...s(w + 0.1, HV - 0.8), 12.6, 13.05, 0.45);
    stone(b, () => { b.box(f, ...s(w, HV), d, d + 0.1, 16.5, 17.15, { bottom: true }); });
    as(b, BRICK, MAT.plain, () => { for (let i = 0; i < 6; i++) { const c = e * (w + 0.35 + i * 0.46); b.extrude(f, [[c - 0.15, 16.82], [c, 16.62], [c + 0.15, 16.82], [c, 17.02]], d + 0.1, d + 0.115); } });
    for (const z of [2.75]) { stone(b, () => { b.box(f, e * z - 0.42, e * z + 0.42, D - 0.1, D + 0.55, FOOT, 1.9); b.box(f, e * z - 0.42, e * z + 0.42, D - 0.1, D + 0.5, 4.35, 4.75, { bottom: true }); b.box(f, e * z - 0.34, e * z + 0.34, D - 0.1, D + 0.36, 4.75, 7.6); b.extrude(f, [[e * z - 0.42, 7.6], [e * z + 0.42, 7.6], [e * z, 8.5]], D - 0.1, D + 0.36); }); shaft(b, f, e * z, D + 0.24, 1.9, 4.36, 0.24); }
    for (const [a, r, q] of [[3.3, 0.23, 0.16], [2.45, 0.23, 0.1], [1.98, 0.16, -0.36]] as number[][]) shaft(b, f, e * a, D + q, 8.6, 12.1, r);
    // a lantern on its post
    as(b, DARK, MAT.iron, () => { const [x, y] = at(f, e * 3.45, D + 1.4, 0); b.lathe(x, y, [[0.16, 0], [0.12, 0.7], [0.05, 0.9], [0.05, 2.5], [0.16, 2.6], [0.26, 3.2], [0.1, 3.45], [0.01, 3.7]], 8); });
  }

  stone(b, () => {   // the portal: two doors, a middle shaft, a low arch and the lettered courses over them
    b.box(f, -w, -2.35, D - 1.2, D, FOOT, 7.6); b.box(f, 2.35, w, D - 1.2, D, FOOT, 7.6);
    const low = Array.from({ length: 13 }, (_, i): P2 => { const s = -2.35 + 4.7 * i / 12; return [s, 5.1 + 0.95 * (1 - (s / 2.35) ** 2)]; });
    b.band(f, low, low.map(([s]): P2 => [s, 7.6]), D - 1.2, D); b.band(f, low, low.map(([s, z]): P2 => [s * 1.0, z + 0.5]), D - 0.1, D + 0.14); b.band(f, low.map(([s, z]): P2 => [s, z + 0.12]), low.map(([s, z]): P2 => [s, z + 0.2]), D + 0.1, D + 0.2);
    b.box(f, -w, w, D - 0.1, D + 0.1, 7.3, 7.6, { bottom: true }); b.box(f, -0.34, 0.34, D - 1.1, D + 0.4, FOOT, 1.9); b.box(f, -0.3, 0.3, D - 1.1, D + 0.36, 4.35, 8.7);
    for (const e of [-1, 1]) { const o: Pointed = { c: e * 1.32, w: 1.4, z: 3.55, rise: 0.75 }; pierced(b, f, D - 0.8, 0.2, o, 0.9, e < 0 ? -2.35 : 0.2, e < 0 ? -0.2 : 2.35, 4.6); b.band(f, pointed(o), pointed(o, 0.16), D - 0.82, D - 0.74); }
  });
  shaft(b, f, 0, D + 0.2, 1.9, 4.36, 0.24);
  as(b, DARK, MAT.glass, () => b.rect(f, -2.35, 2.35, D - 1.0, 4.5, 6.2));
  as(b, WOOD, MAT.plain, () => { for (const e of [-1, 1]) { b.rect(f, e * 1.32 - 0.75, e * 1.32 + 0.75, D - 1.02, 0.9, 4.5); for (const j of [-1, 1]) { b.box(f, e * 1.32 + j * 0.34 - 0.25, e * 1.32 + j * 0.34 + 0.25, D - 1.02, D - 0.97, 1.1, 1.8, { bottom: true }); } } }); as(b, DARK, MAT.glass, () => { for (const e of [-1, 1]) for (const j of [-1, 1]) b.rect(f, e * 1.32 + j * 0.34 - 0.24, e * 1.32 + j * 0.34 + 0.24, D - 0.98, 2.0, 3.6); });
  as(b, [128, 108, 100], MAT.plain, () => { for (let i = 0; i < 5; i++) b.box(f, -2.3, 2.3, D - 1.2, D + 0.3 + (4 - i) * 0.33, FOOT, 0.18 * (i + 1)); });
  // the balcony, and the great arch in two orders with the traceried window at its back
  stone(b, () => { b.box(f, -w, w, D - 1.4, D, 7.6, 7.75); b.box(f, -2.0, 2.0, D - 0.5, D + 0.05, 7.75, 8.0); b.balustrade(f, -1.9, -0.3, D - 0.15, 7.95, 0.6, 0.32); b.balustrade(f, 0.3, 1.9, D - 0.15, 7.95, 0.6, 0.32); b.box(f, -2.0, 2.0, D - 0.32, D + 0.08, 8.55, 8.72, { bottom: true, back: true }); });
  const o1: Pointed = { c: 0, w: 4.9, z: 12.3, rise: 3.75 }, o2: Pointed = { c: 0, w: 3.4, z: 12.3, rise: 2.25 }, top = 17.15;
  stone(b, () => {
    pierced(b, f, D, 0.55, o1, 7.7, -w, w, top); b.band(f, pointed(o1), pointed(o1, 0.62), D, D + 0.12); b.band(f, pointed(o1, 0.62), pointed(o1, 0.72), D, D + 0.2);
    pierced(b, f, D - 0.55, 0.5, o2, 7.7, -2.6, 2.6, 16.2); b.band(f, pointed(o2, 0.12), pointed(o2, 0.3), D - 0.55, D - 0.47);
    for (const e of [-1, 1]) { b.box(f, Math.min(e * 1.7, e * w), Math.max(e * 1.7, e * w), D - 0.6, D + 0.08, 12.05, 12.35, { bottom: true }); b.box(f, Math.min(e * 2.15, e * w), Math.max(e * 2.15, e * w), D, D + 0.46, 7.7, 8.6); b.box(f, Math.min(e * 2.15, e * w), Math.max(e * 2.15, e * w), D, D + 0.42, 12.08, 12.4, { bottom: true }); }
  });
  as(b, GREEN, MAT.carved, () => { for (const e of [-1, 1]) { const q: P2[] = [[3.45, 13.9], [3.45, 16.75], [1.15, 16.75], [2.3, 15.75], [2.95, 14.8]].map(([s, z]): P2 => [e * s, z]); b.extrude(f, e > 0 ? q : q.reverse(), D, D + 0.05); } });
  const g = D - 1.0; as(b, [52, 60, 74], MAT.glass, () => fill(b, f, g, o2, 8.2));
  stone(b, () => {
    for (let i = -2; i <= 2; i++) b.box(f, i * 0.66 - 0.06, i * 0.66 + 0.06, g, g + 0.16, 8.2, 11.9); b.box(f, -1.7, 1.7, g, g + 0.14, 10.0, 10.12, { bottom: true }); b.box(f, -1.75, 1.75, g - 0.05, g + 0.5, 7.9, 8.3);
    for (let i = 0; i < 5; i++) { const o: Pointed = { c: (i - 2) * 0.66, w: 0.54, z: 11.75, rise: 0.5 }; b.band(f, pointed(o, 0, 4), pointed(o, 0.09, 4), g, g + 0.14); }
    const ring = (c: number, z: number, r: number, t: number) => { const p = (k: number): P2[] => Array.from({ length: 17 }, (_, i): P2 => [c - k * Math.cos(i * Math.PI / 8), z + k * Math.sin(i * Math.PI / 8)]); b.band(f, p(r), p(r + t), g, g + 0.15); };
    ring(0, 13.25, 0.72, 0.12); for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ring(0.5 * Math.cos(a), 13.25 + 0.5 * Math.sin(a), 0.15, 0.05); } for (const e of [-1, 1]) ring(e * 1.08, 12.6, 0.24, 0.08);
  });
  as(b, [96, 96, 98], MAT.plain, () => { for (let z = 8.7; z < 11.7; z += 0.42) b.box(f, -1.65, 1.65, g, g + 0.03, z, z + 0.03, { bottom: true }); });
}
/** What runs round the pavilion over its walls: the corbelled arcade, the cornice, the pierced cresting, and the mansard. */
function crown(b: Builder): void {
  const y0 = C - HV, y1 = C + HV, x0 = V.back, x1 = XV + 0.12, ring: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z = 17.15, [m0, m1, mz, rz, ry, rx0, rx1] = V.roof;
  stone(b, () => b.sweep(ring, true, [[-0.12, z], [0, z], [0.1, z + 0.1], [0.1, z + 0.35], [0, z + 0.45], [0, 19.0], ...cornice(19.0, 0.75, 0.55).slice(1, -1), [0.4, 19.85], [-0.6, 19.85]]));
  for (const [f, s0, s1, d] of [[face(90), y0, y1, x1], [face(0), x0, x1, -y0], [face(180), -x1, -x0, y1], [face(270), -y1, -y0, -x0]] as [Face, number, number, number][]) {
    const n = Math.round((s1 - s0) / 0.8), p = (s1 - s0) / n;
    as(b, [92, 74, 62], MAT.plain, () => { for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * p; b.extrude(f, [[c - p * 0.3, 18.0], [c + p * 0.3, 18.0], [c + p * 0.3, 18.55], [c + p * 0.18, 18.8], [c - p * 0.18, 18.8], [c - p * 0.3, 18.55]], d, d + 0.015); } });
    stone(b, () => {
      for (let i = 0; i <= n; i++) b.box(f, s0 + i * p - 0.12, s0 + i * p + 0.12, d, d + 0.24, 17.95, 18.9, { bottom: true });
      if (f.dx > 0.5) { b.box(f, C - 3.9, C + 3.9, d, d + 0.34, 17.0, 17.95, { bottom: true }); b.with({ ao: 0.62 }, () => { for (let i = 0; i < 12; i++) { const c = C + (i - 5.5) * 0.63; b.extrude(f, Array.from({ length: 8 }, (_, j): P2 => [c + 0.19 * Math.cos(j * Math.PI / 4), 17.45 + 0.23 * Math.sin(j * Math.PI / 4)]), d + 0.34, d + 0.355); } }); }
      // the cresting: a pierced parapet of leaves
      const e = d + 0.36, k = Math.round((s1 - s0 + 0.7) / 0.85), q = (s1 - s0 + 0.7) / k; b.box(f, s0 - 0.36, s1 + 0.36, e - 0.3, e, 19.85, 20.02, { back: true }); b.box(f, s0 - 0.36, s1 + 0.36, e - 0.26, e - 0.02, 20.42, 20.56, { back: true, bottom: true });
      for (let i = 0; i < k; i++) { const c = s0 - 0.35 + (i + 0.5) * q; for (const j of [-1, 1]) b.beam(at(f, c - j * q * 0.42, e - 0.14, 20.0), at(f, c + j * q * 0.42, e - 0.14, 20.46), 0.13, 0.2, [f.dx, f.dy, 0]); b.extrude(f, [[c - 0.13, 20.55], [c + 0.13, 20.55], [c + 0.24, 20.72], [c + 0.09, 20.8], [c, 21.0], [c - 0.09, 20.8], [c - 0.24, 20.72]], e - 0.22, e - 0.04); }
    });
  }
  // the mansard: slate sides, a copper roll, a low roof of glass over it
  const lo: P2[] = [[x0 + 0.4, y0 + 0.5], [x1 - 0.4, y0 + 0.5], [x1 - 0.4, y1 - 0.5], [x0 + 0.4, y1 - 0.5]], hi: P2[] = [[m0, V.roofY[0]], [m1, V.roofY[0]], [m1, V.roofY[1]], [m0, V.roofY[1]]];
  as(b, SLATE, MAT.slate, () => { for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; b.poly([[...lo[i], 19.8], [...lo[j], 19.8], [...hi[j], mz], [...hi[i], mz]]); } });
  as(b, COPPER, MAT.copper, () => { b.sweep(hi, true, [[-0.05, mz - 0.25], [0.18, mz - 0.2], [0.2, mz + 0.05], [-0.3, mz + 0.15]]); for (let i = 0; i < 4; i++) b.beam([...lo[i], 19.8], [...hi[i], mz], 0.2, 0.1, [(lo[i][0] - m0) > 5 ? 0.6 : -0.6, i > 1 ? 0.6 : -0.6, 0.5]); });
  glazed(b, [hi[0], hi[1], [rx1, ry], [rx0, ry]], mz + 0.1, rz); glazed(b, [hi[2], hi[3], [rx0, ry], [rx1, ry]], mz + 0.1, rz); glazed(b, [hi[1], hi[2], [rx1, ry], [rx1, ry]], mz + 0.1, rz); glazed(b, [hi[3], hi[0], [rx0, ry], [rx0, ry]], mz + 0.1, rz);
}
/** A roof plane of glass in iron bars, from its eave (the first two corners) up to its top. */
function glazed(b: Builder, q: P2[], z0: number, z1: number, pitch = 1.1, color = GLASS): void {
  const [a, c, e, g] = q, p = (u: P2, z: number): P3 => [u[0], u[1], z], l = Math.hypot(c[0] - a[0], c[1] - a[1]), n = Math.round(l / pitch), mix = (u: P2, v: P2, t: number): P2 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  as(b, color, MAT.roof, () => b.poly(e[0] === g[0] && e[1] === g[1] ? [p(a, z0), p(c, z0), p(e, z1)] : [p(a, z0), p(c, z0), p(e, z1), p(g, z1)]));
  as(b, [104, 112, 114], MAT.plain, () => { for (let i = 1; i < n; i++) b.beam(p(mix(a, c, i / n), z0), p(mix(g, e, i / n), z1), 0.07, 0.06, [0, 0, 1]); });
}
/** The body behind: the long side on Cherry Street, the plain sides, and the glass roofs. */
function body(b: Builder): void {
  const [x0, x1, ys, yn] = B.walls, n = face(180), s = face(0), w = face(270), [ax0, ax1, yi, za, zb] = L, ez = B.eave;
  rough(b, () => { b.box(n, -W.back, -x0, yn - 0.2, yn + 0.18, FOOT, 1.9); b.box(s, x0, W.back, -ys - 0.2, -ys + 0.12, FOOT, 1.4); });
  // the low aisle: brick and stone bands and blind pointed arches filled with patterned brick
  const k = 12, p = (ax1 - ax0) / k;
  for (let i = 0; i < k; i++) { const c = -(ax0 + (i + 0.5) * p), o: Pointed = { c, w: 1.35, z: 3.1, rise: 1.0 }; brick(b, () => pierced(b, n, yn, 0.25, o, 1.9, c - p / 2, c + p / 2, za)); brick(b, () => b.rect(n, c - 0.7, c + 0.7, yn - 0.22, 1.9, 4.2)); diaper(b, n, yn - 0.22, c - 0.6, c + 0.6, 3.1, 4.0, 0.3); stone(b, () => { b.band(n, pointed(o), pointed(o, 0.36), yn, yn + 0.05); b.box(n, c - 0.68, c + 0.68, yn - 0.22, yn - 0.1, 2.85, 3.08, { bottom: true }); for (const e of [-1, 1]) b.box(n, c + e * (p / 4 + 0.34) - (p / 4 - 0.34), c + e * (p / 4 + 0.34) + (p / 4 - 0.34), yn, yn + 0.04, 2.8, 3.1, { bottom: true }); }); }
  stone(b, () => b.box(n, -ax1, -ax0, yn, yn + 0.06, 4.45, 4.65, { bottom: true })); brick(b, () => { b.blocks(n, -ax1, -ax0, yn, 0.14, za - 0.5, za - 0.25, 0.34, 0.5); b.box(n, -ax1, -ax0, yn, yn + 0.16, za - 0.25, za, { bottom: true }); }); as(b, COPPER, MAT.copper, () => b.box(n, -ax1, -ax0, yn - 0.2, yn + 0.32, za - 0.02, za + 0.2, { bottom: true }));
  glazed(b, [[ax1, yn], [ax0, yn], [ax0, yi], [ax1, yi]], za + 0.2, zb, 0.95, [112, 126, 130]);
  // the wall over it: the iron truss on patterned brick, a row of brick piers, and a row of small round-headed lights
  brick(b, () => b.rect(n, -ax1, -ax0, yi, zb - 0.3, B.north)); for (let i = 0; i < 4; i++) { const q = (ax1 - ax0) / 4, a = -ax1 + i * q; as(b, [140, 72, 62], MAT.plain, () => { b.box(n, a, a + 0.3, yi, yi + 0.1, zb, 8.3); b.box(n, a, a + q, yi, yi + 0.14, 8.1, 8.35, { bottom: true }); for (let j = 0; j < 8; j++) b.beam(at(n, a + 0.3 + j * (q - 0.3) / 8, yi, j % 2 ? 8.1 : zb + 0.1), at(n, a + 0.3 + (j + 1) * (q - 0.3) / 8, yi, j % 2 ? zb + 0.1 : 8.1), 0.22, 0.09, [n.dx, n.dy, 0]); }); }
  diaper(b, n, yi, -ax1 + 0.3, -ax0 - 0.1, zb + 0.2, 8.0, 0.9);
  stone(b, () => { b.box(n, -ax1, -ax0, yi, yi + 0.12, 8.35, 8.75, { bottom: true }); b.box(n, -ax1, -ax0, yi, yi + 0.1, 11.3, 11.55, { bottom: true }); b.box(n, -ax1, -ax0, yi, yi + 0.08, 12.2, 12.4, { bottom: true }); });
  const m = 40, u = (ax1 - ax0) / m; for (let i = 0; i < m; i++) { const c = -ax1 + (i + 0.5) * u; brick(b, () => b.box(n, c - 0.24, c + 0.24, yi, yi + 0.18, 8.75, 10.2)); stone(b, () => { b.box(n, c - 0.26, c + 0.26, yi, yi + 0.22, 10.2, 10.62, { bottom: true }); b.box(n, c - u / 2 + 0.02, c - u / 2 + 0.36, yi, yi + 0.06, 12.4, 13.2); }); as(b, DARK, MAT.plain, () => b.extrude(n, [[c - 0.12, 12.6], [c + 0.3, 12.6], [c + 0.3, 13.2], [c + 0.09, 13.42], [c - 0.12, 13.2]], yi, yi + 0.012)); }
  // the taller block at the west end of this side, and the plain south and west walls
  const bays = 7, bw = (ax0 - x0) / bays; brick(b, () => { b.rect(n, -ax0, -x0, yn, FOOT, ez); b.rect(face(90), yi, yn, ax0, za, ez); });
  for (let i = 0; i < bays; i++) { const c = -(x0 + (i + 0.5) * bw), o: Pointed = { c, w: 1.7, z: 9.4, rise: 1.0 }; as(b, DARK, MAT.glass, () => fill(b, n, yn + 0.03, o, 6.2)); stone(b, () => { b.band(n, open(o, 0, 6.2), open(o, 0.34, 6.2), yn, yn + 0.1); b.box(n, c - 1.05, c + 1.05, yn, yn + 0.18, 5.95, 6.2, { bottom: true }); for (const j of [0]) b.box(n, c + j - 0.05, c + j + 0.05, yn, yn + 0.08, 6.2, 9.4); }); brick(b, () => b.box(n, c - bw / 2 - 0.3, c - bw / 2 + 0.3, yn, yn + 0.16, 1.9, ez - 1.2)); }
  stone(b, () => { for (const z of [3.6, 5.3, 11.4]) b.box(n, -ax0, -x0, yn, yn + 0.1, z, z + 0.35, { bottom: true }); });
  brick(b, () => { b.rect(s, x0, W.back, -ys, FOOT, ez); b.rect(w, -yn, -ys, -x0, FOOT, ez); });
  as(b, DARK, MAT.glass, () => { for (let x = x0 + 3; x < W.back - 2; x += 4.4) b.rect(s, x - 0.7, x + 0.7, -ys + 0.02, 6.4, 9.0); for (const y of [-10, -5, 0, 5, 10]) b.rect(w, -y - 0.7, -y + 0.7, -x0 + 0.02, 6.4, 9.0); }); stone(b, () => { for (let x = x0 + 3; x < W.back - 2; x += 4.4) { b.box(s, x - 0.9, x + 0.9, -ys, -ys + 0.12, 6.15, 6.4, { bottom: true }); b.box(s, x - 0.9, x + 0.9, -ys, -ys + 0.08, 9.0, 9.35, { bottom: true }); } b.box(s, x0, W.back, -ys, -ys + 0.08, 4.6, 4.9, { bottom: true }); });
  as(b, [150, 150, 142], MAT.plain, () => { b.sweep([[W.back, yi], [ax0, yi]], false, string(B.north - 0.2, 0.45, 0.3)); b.sweep([[ax0, yi], [ax0, yn], [x0, yn], [x0, ys], [W.back, ys]], false, string(ez - 0.35, 0.5, 0.32)); });
  // the roofs: two long slopes of glass up to a raised monitor with its own low gable
  const [m0, m1] = B.monitor, [zl, zm, zr] = B.roof, xe = V.back + 0.3, my = (m0 + m1) / 2;
  glazed(b, [[xe, yi], [ax0, yi], [ax0, m1], [xe, m1]], B.north + 0.1, zl); glazed(b, [[ax0, yn], [x0, yn], [x0 + 6, m1], [ax0, m1]], ez, zl); glazed(b, [[x0, ys], [xe, ys], [xe, m0], [x0 + 6, m0]], ez, zl); glazed(b, [[x0, yn], [x0, ys], [x0 + 6, m0], [x0 + 6, m1]], ez, zl);
  brick(b, () => { mass(b, x0 + 9.8, m0, xe, m1, zl - 1.5, zm, { top: false }); b.poly([[ax0, yi, 14], [ax0, yn, 14], [ax0, yn, ez], [ax0, yi + 0.3, ez + 0.6]]); }); as(b, GLASS, MAT.roof, () => plate(b, x0 + 5.8, m0, x0 + 10, m1, zl));
  glazed(b, [[W.back + 0.4, yi], [xe, yi], [xe, C + HV], [W.back + 0.4, C + HV]], B.north + 0.1, 16.7); glazed(b, [[xe, ys], [W.back + 0.4, ys], [W.back + 0.4, C - HV], [xe, C - HV]], ez, 16.7);   // beside the pavilion
  glazed(b, [[x0 + 9.5, m0 - 0.3], [xe, m0 - 0.3], [xe, my], [x0 + 9.5, my]], zm, zr); glazed(b, [[xe, m1 + 0.3], [x0 + 9.5, m1 + 0.3], [x0 + 9.5, my], [xe, my]], zm, zr); brick(b, () => b.poly([[x0 + 9.8, m1, zm], [x0 + 9.8, m0, zm], [x0 + 9.8, my, zr]]));
  brick(b, () => { for (const [a, c, e, g, t] of B.stacks) mass(b, a, c, e, g, 12, t); }); stone(b, () => { for (const [a, c, e, g, t] of B.stacks) mass(b, a - 0.15, c - 0.15, e + 0.15, g + 0.15, t - 0.4, t, { bottom: true }); });
}

export const PAFA_NEAR: NearModel = {
  id: 'pafa-near', place: spec.place as NearModel['place'], square: [-37, -18, 48, 16], roofs: 'pafa', reach: 52, height: 29, stands: [50, -2], near: 1600, make: 3000,
  steps: b => {
    const e = face(90), n = face(180), s = face(0), y0 = C - HV, y1 = C + HV, [ws, wn] = W.ends;
    return [
      () => { wing(b, e, X, y1, 1, wn - y1); wing(b, e, X, y0, -1, y0 - ws); },
      () => {   // each wing's return along the side street, by the front's own bands, and its sloped stone roof
        wing(b, n, wn, -X, 1, X - W.back); wing(b, s, -ws, X, -1, X - W.back);
        for (const [a, c] of [[y1, wn], [ws, y0]]) { const o: P2[] = [[W.back, a], [X + 0.6, a], [X + 0.6, c], [W.back, c]], g = 1.6, i: P2[] = [[W.back + 0.3, a + (a === y1 ? 0 : g)], [X - g, a + (a === y1 ? 0 : g)], [X - g, c - (c === y0 ? 0 : g)], [W.back + 0.3, c - (c === y0 ? 0 : g)]]; if (a !== y1) { o[0][1] -= 0.6; o[1][1] -= 0.6; } if (c !== y0) { o[2][1] += 0.6; o[3][1] += 0.6; } stone(b, () => { for (let q = 0; q < 4; q++) { const j = (q + 1) % 4; if (Math.hypot(o[q][0] - i[q][0], o[q][1] - i[q][1]) + Math.hypot(o[j][0] - i[j][0], o[j][1] - i[j][1]) < 1) continue; b.poly([[...o[q], 13.5], [...o[j], 13.5], [...i[j], W.top], [...i[q], W.top]]); const l = Math.hypot(o[j][0] - o[q][0], o[j][1] - o[q][1]), m = Math.round(l / 1.1); for (let r = 0; r <= m; r++) { const t = r / m; b.beam([o[q][0] + (o[j][0] - o[q][0]) * t, o[q][1] + (o[j][1] - o[q][1]) * t, 13.5], [i[q][0] + (i[j][0] - i[q][0]) * t, i[q][1] + (i[j][1] - i[q][1]) * t, W.top], 0.2, 0.14, [0, 0, 1]); } } }); glazed(b, [i[0], i[1], [i[1][0], (i[1][1] + i[2][1]) / 2], [i[0][0], (i[1][1] + i[2][1]) / 2]], W.top, W.top + 0.9); glazed(b, [i[2], i[3], [i[0][0], (i[1][1] + i[2][1]) / 2], [i[1][0], (i[1][1] + i[2][1]) / 2]], W.top, W.top + 0.9); as(b, SLATE, MAT.plain, () => b.poly([[...i[1], W.top], [...i[2], W.top], [i[1][0], (i[1][1] + i[2][1]) / 2, W.top + 0.9]])); }
      },
      () => centre(b),
      () => {   // the pavilion's sides over the wings, and its back
        for (const [f, d, a, c] of [[s, -y0, V.back, XV], [n, y1, -XV, -V.back]] as [Face, number, number, number][]) { brick(b, () => b.rect(f, a, c, d, 12, 17.2)); diaper(b, f, d, a + 0.8, c - 0.8, 14.9, 16.4, 0.75); stone(b, () => { b.box(f, a, c, d, d + 0.1, 16.5, 17.15, { bottom: true }); const x = f === s ? c : a; b.box(f, Math.min(x, x + (f === s ? -0.75 : 0.75)), Math.max(x, x + (f === s ? -0.75 : 0.75)), d, d + 0.1, 6, 17.1); b.rect(f, f === s ? X - 0.1 : -XV, f === s ? XV : -X + 0.1, d, FOOT, 12.1); }); }
        brick(b, () => b.rect(face(270), -y1, -y0, -V.back, 14, 17.2));
      },
      () => crown(b), () => body(b),
    ];
  },
  boxes: () => [[B.walls[0] + 0.5, B.walls[2] + 0.5, W.back, L[2] - 0.4, 14], [B.walls[0] + 0.5, L[2] - 0.4, L[0] - 0.4, B.walls[3] - 0.5, 14], [L[0], L[2] - 0.5, L[1], B.walls[3] - 0.5, 5], [-24, B.monitor[0] + 0.4, V.back, B.monitor[1] - 0.4, 19.4], [W.back - 1, W.ends[0] + 0.6, X - 0.7, W.ends[1] - 0.6, 13], [V.back + 0.5, C - HV + 0.5, XV - 1.2, C + HV - 0.5, 19], [V.roof[0] + 0.5, V.roofY[0] + 0.5, V.roof[1] - 0.5, V.roofY[1] - 0.5, 24]],
};
