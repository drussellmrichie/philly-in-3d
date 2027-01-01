/**
 * The Pennsylvania Convention Center in detail (detail/near.ts): the row of clipped gables along Arch Street over pale stone and
 * brick, the glass front on Broad behind its louvres and trellis, the halls' shallow vaults, the brick and stone of Race Street under
 * the truck deck, the ways 12th and 13th Streets take under it all, and the bridge over Arch. The plan and the heights are measured
 * (convention_center.json, from the City's 2025 LiDAR and 2015 footprints). What each side looks like is read from the photographs named
 * in docs/sources.md ("The Pennsylvania Convention Center's walls"), listed side by side in docs/design/landmarks.md.
 * No photograph in that list shows 11th Street, so its wall is drawn by rule, as Arch Street's.   # heuristic, and every size not in the json
 */
import spec from './convention_center.json';
import { arcPoints, at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { seamed } from '../detail/brick_parts';
import { BRICK_SHADER } from '../detail/brick_shader';
import type { NearModel } from '../detail/near';
import { mass, parapet, plate, run, sash } from '../detail/order';
import { pane, rowsWall } from '../detail/storeys';

const STONE: RGB = [206, 198, 182], STONE2: RGB = [193, 185, 169], GRANITE: RGB = [138, 136, 133], BRICK: RGB = [170, 116, 94], METAL: RGB = [196, 201, 202], ROOF: RGB = [192, 190, 185], GREY: RGB = [158, 164, 168], DARK: RGB = [52, 54, 56];
// the walls' tones are the photographs' (docs/sources.md), each taken against the pale stone beside it, not as the camera gave it (# heuristic).
// the sheet roofs, the brightest near them with the Reading Terminal's in the City's 2025 aerial photograph: the hall's whitest, the
// expansion's a little bluer, the flat roofs greyer, all brought down to the tone the scene draws the Terminal's shed in (# heuristic)
const HALL_ROOF: RGB = [206, 207, 204], SHOW_ROOF: RGB = [196, 199, 201];
// a surface no branch of the shader takes: one even tone, since a noise strong enough for tar reads as clouds on white
const SHEET = MAT.sheet;
const FRAME: RGB = [222, 221, 214], GLASS: RGB = [70, 86, 94], LOUVRE: RGB = [204, 209, 210], SOFFIT: RGB = [150, 146, 138], RED: RGB = [132, 92, 72], BLUE: RGB = [52, 88, 150];
const S = face(0), E = face(90), N = face(180), W = face(270), FOOT = -5;
const [W13, W12] = spec.streets, UNDER = spec.under, DECK = spec.deck.z + spec.lift, EDGE = spec.deck.edge + spec.lift, RACE = spec.deck.y;
const A = spec.gallery, HALL = spec.vaults.hall, SHOW = spec.vaults.show;
const put = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat, ledge: [0, 0] }, f);

/** The ground's height over the model's own, as the page draws it: its rises doubled (terrain.ts GROUND_EXAG). */
export function ground(x: number, y: number): number {
  const g = spec.ground, on = (v: number, ks: number[]): [number, number] => { let i = 0; while (i < ks.length - 2 && v > ks[i + 1]) i++; return [i, Math.max(0, Math.min(1, (v - ks[i]) / (ks[i + 1] - ks[i])))]; };
  const [i, p] = on(x, g.x), [j, q] = on(y, g.y), row = (k: number) => g.z[k][i] * (1 - p) + g.z[k][i + 1] * p;
  return 2 * (row(j) * (1 - q) + row(j + 1) * q - spec.datum);
}
const near = (f: Face, s: number, d: number) => { const p = at(f, s, d, 0); return ground(p[0], p[1]); };

/** A flat roof with its walls from `z0` and a low parapet. */
function flat(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, z0: number, wall: RGB, mat: Builder['mat'] = MAT.plain, open: number[] = []): void {
  put(b, wall, () => { mass(b, x0, y0, x1, y1, z0, z - 0.7, { top: false }); }, mat);
  put(b, STONE, () => parapet(b, x0, y0, x1, y1, z - 0.7, z, 0.4, 0.06, open)); put(b, ROOF, () => plate(b, x0, y0, x1, y1, z - 0.55), SHEET);
}
/** A shallow vault over a hall, x0 to x1, its ridge north to south: a parabola in flat strips, with seams across it and a raised line at each side. */
function vault(b: Builder, x0: number, x1: number, y0: number, y1: number, low: number, high: number, color: RGB, lines: boolean, n = 12): void {
  const pt = (i: number): P2 => { const t = i / n * 2 - 1; return [(x0 + x1) / 2 + t * (x1 - x0) / 2, high - (high - low) * t * t]; };
  const slope = (i: number): P3 => { const t = i / n * 2 - 1, k = -2 * (high - low) * t / ((x1 - x0) / 2), l = Math.hypot(k, 1); return [-k / l, 0, 1 / l]; };
  put(b, color, () => {
    for (let i = 0; i < n; i++) { const [p, z] = pt(i), [q, w] = pt(i + 1), v = [b.vert([p, y0, z], slope(i)), b.vert([q, y0, w], slope(i + 1)), b.vert([q, y1, w], slope(i + 1)), b.vert([p, y1, z], slope(i))]; b.tri(v[0], v[1], v[2]); b.tri(v[0], v[2], v[3]); }
    for (const [f, y] of [[S, y0], [N, y1]] as [Face, number][]) for (let i = 0; i < n; i++) { const [p, z] = pt(i), [q, w] = pt(i + 1), a: P3[] = [[p, y, low - 1.5], [q, y, low - 1.5], [q, y, w], [p, y, z]]; b.poly(f === S ? a : a.reverse()); }
  }, SHEET);
  // seen from the air: a gutter along each side, and across the hall's vaults only (`lines`) two raised joints with a unit at each end
  put(b, GREY, () => {
    if (lines) for (const y of [y0 + (y1 - y0) / 3, y0 + 2 * (y1 - y0) / 3]) for (let i = 0; i < n; i++) { const [p, z] = pt(i), [q, w] = pt(i + 1); b.beam([p, y, z - 0.02], [q, y, w - 0.02], 0.7, 0.12, [0, 0, 1]); }
    for (const x of [x0 + 0.6, x1 - 0.6]) b.beam([x, y0, low + 0.12], [x, y1, low + 0.12], 0.5, 0.25, [0, 0, 1]);
  });
  if (lines) put(b, DARK, () => { for (const y of [y0 + (y1 - y0) / 3, y0 + 2 * (y1 - y0) / 3]) for (const e of [-1, 1]) for (const o of [-1.6, 1.6]) { const x = e < 0 ? x0 + 4 : x1 - 4, t = (x - (x0 + x1) / 2) / ((x1 - x0) / 2), z = high - (high - low) * t * t; mass(b, x - 0.6, y + o - 0.6, x + 0.6, y + o + 0.6, z - 0.1, z + 0.8); } });
}

/** One gable along Arch: a clipped peak of seamed metal over a grid of glass, standing out over the wall at `d`. */
function gable(b: Builder, f: Face, d: number, c: number, w: number, lo: number, hi: number, sill: number, deep: number): void {
  const h = w / 2, k = Math.min(1.6, h * 0.36), o = d + 1.0, i = d - deep, t = 0.62;
  const out: P2[] = [[c - h, lo], [c - k, hi], [c + k, hi], [c + h, lo]], inn: P2[] = [[c - h + 1.15, lo - 0.1], [c - k + 0.12, hi - t], [c + k - 0.12, hi - t], [c + h - 1.15, lo - 0.1]];
  put(b, METAL, () => b.band(f, inn, out, d - 0.1, o));
  seamed(b, at(f, c - h, i, lo + 0.02), at(f, c - h, o, lo + 0.02), at(f, c - k, o, hi + 0.02), at(f, c - k, i, hi + 0.02), METAL, 1.5);
  seamed(b, at(f, c + h, o, lo + 0.02), at(f, c + h, i, lo + 0.02), at(f, c + k, i, hi + 0.02), at(f, c + k, o, hi + 0.02), METAL, 1.5);
  put(b, METAL, () => b.poly([at(f, c - k, o, hi + 0.02), at(f, c + k, o, hi + 0.02), at(f, c + k, i, hi + 0.02), at(f, c - k, i, hi + 0.02)]), MAT.copper);
  // the glass, in white bars: five lights across, three rows up
  const n = 5, l = c - h + 1.0, r = c + h - 1.0, uv = (s: number, z: number): P2 => [(s - l) / (r - l) * n, Math.min(0.999, (z - sill) / (hi - t - sill))], g: P2[] = [[l, sill], [r, sill], [r, lo], [c + k - 0.1, hi - t], [c - k + 0.1, hi - t], [l, lo]];
  b.with({ mat: MAT.pane, ledge: [0, 0], color: [0, 64, Math.round((r - l) / n * 100)] }, () => b.poly(g.map(p => at(f, p[0], d + 0.04, p[1])), g.map(p => uv(...p))));
}
/** A stone bracket under the foot of two gables. */
const bracket = (b: Builder, f: Face, d: number, s: number, z: number) => put(b, STONE2, () => { for (const e of [-0.42, 0.42]) b.box(f, s + e - 0.3, s + e + 0.3, d, d + 1.35, z - 1.5, z + 0.1, { bottom: true, ti: 0.05 }); });

type Kind = 'hall' | 'show';
/** One bay of the wall under a gable: small paired openings below, two tall windows above, and brick under the gable. */
function bay(b: Builder, f: Face, d: number, c: number, w: number, kind: Kind, top: number, low = true): void {
  const g = near(f, c, d), h = w / 2, wall = kind === 'show' ? BRICK : STONE, mat = kind === 'show' ? MAT.brick : MAT.ashlar, l = c - h, r = c + h, mid = 8.4;
  put(b, GRANITE, () => b.box(f, l, r, d - 0.3, d + 0.12, FOOT, g + 0.9));
  put(b, wall, () => {
    const four: [number, number, number][] = [-2.7, -0.9, 0.9, 2.7].map(s => [c + s - 0.5, c + s + 0.5, 1]);
    if (low) rowsWall(b, f, d, l, r, FOOT, mid, [[g + 1.0, g + 4.1], [g + 4.8, g + 5.8]], four, { bars: 1, depth: 0.4 }); else b.rect(f, l, r, d, FOOT, mid);
    rowsWall(b, f, d, l, r, mid, 16.6, [[mid + 0.7, 16.0]], [[c - 3.0, c - 0.5, 3], [c + 0.5, c + 3.0, 3]], { bars: 6, depth: 0.45 });
  }, mat);
  put(b, BRICK, () => b.rect(f, l, r, d, 16.6, top), MAT.brick);
  put(b, STONE, () => { for (const z of [mid - 0.1, 16.5]) b.box(f, l, r, d, d + 0.12, z, z + 0.35, { bottom: true }); b.box(f, l, r, d, d + 0.18, top - 0.3, top, { bottom: true }); });
}
/** The stone pier between two bays. */
const pier = (b: Builder, f: Face, d: number, s: number, top: number) => { put(b, STONE, () => { b.box(f, s - 0.95, s + 0.95, d, d + 0.42, near(f, s, d) + 1.3, top); }, MAT.ashlar); put(b, GRANITE, () => b.box(f, s - 1.05, s + 1.05, d, d + 0.52, FOOT, near(f, s, d) + 1.3)); };

/** A round bay: glass in white bars over a stone skirt, or, where the survey finds it low, a rounded porch. */
function round(b: Builder, d: number, [c, h, out, top]: number[]): void {
  const n = 7, o: Opening = { c, w: h * 2, z0: 0, z1: 0, rise: out }, ps = arcPoints(o, n).map(([s, z]): P2 => [s, -(d + z)]), g = ground(c, -d), high = top > 12, lo = high ? 7.0 : g + 5.1;
  for (let i = 0; i < n; i++) {
    const { f, l } = run(ps[i], ps[i + 1]);
    put(b, STONE, () => { b.rect(f, 0, l, 0, lo, high ? lo + 1.9 : top); if (high) b.rect(f, 0, l, 0, top - 1.8, top); });
    if (high) { sash(b, f, -0.12, 0, l, lo + 1.9, top - 1.8, { lights: 2, bars: 5 }); put(b, FRAME, () => b.box(f, -0.1, 0.1, -0.12, 0.05, lo + 1.9, top - 1.8)); }
    else { sash(b, f, -1.4, 0, l, g - 1.5, lo, { lights: 2, bars: 3 }); if (i) { const [x, y] = ps[i]; put(b, STONE, () => b.lathe(x, y + 0.3, [[0.3, FOOT], [0.3, lo]], 8)); } }
  }
  const fan = (z: number, down: boolean): void => { const q = ps.map(([x, y]): P3 => [x, y, z]); b.poly(down ? q.reverse() : q); };
  put(b, STONE2, () => { fan(top, false); fan(lo, true); }); put(b, STONE, () => { b.sweep(ps, false, [[0, top - 0.45], [0.22, top - 0.35], [0.22, top - 0.05], [0, top]]); b.sweep(ps, false, [[0, lo], [0.15, lo + 0.05], [0.15, lo + 0.35], [0, lo + 0.45]]); });
}

/** A stone block that stands out on Arch Street, with great windows over pairs of small ones. Its last bay at 12th curves back
 *  over the open corner, three windows wide, with the glazed street storey set in under it. */
function block(b: Builder, [x0, y0, x1, top]: number[], back: number): void {
  const d = -y0, n = Math.round((x1 - x0) / 9.1), w = (x1 - x0) / n, west = x0 < W12[0], a0 = west ? x0 : x0 + w, a1 = west ? x1 - w : x1;
  for (let i = west ? 0 : 1; i < (west ? n - 1 : n); i++) {
    const c = x0 + (i + 0.5) * w, g = ground(c, y0), l = c - w / 2, r = c + w / 2;
    put(b, STONE, () => {
      rowsWall(b, S, d, l, r, FOOT, 8.2, [[g + 1.1, g + 4.6], [g + 5.2, g + 6.3]], [-1, 1].flatMap(e => [-0.75, 0.75].map((s): [number, number, number] => [c + e * 1.95 + s - 0.42, c + e * 1.95 + s + 0.42, 1])), { bars: 1, depth: 0.45 });
      rowsWall(b, S, d, l, r, 8.2, top - 0.6, [[9.0, 15.4]], [-1.5, 1.5].map((s): [number, number, number] => [c + s * 1.25 - 1.35, c + s * 1.25 + 1.35, 3]), { bars: 7, depth: 0.5 });
      b.box(S, l, r, d - 0.4, d + 0.12, top - 0.6, top, { bottom: true, back: true });
    }, MAT.ashlar);
    put(b, GRANITE, () => b.box(S, l, r, d - 0.2, d + 0.1, FOOT, g + 1.0));
    put(b, STONE2, () => b.box(S, l, r, d, d + 0.06, 7.6, 7.85, { bottom: true }));
  }
  // the corner over 12th's sidewalk: a quarter round in three flats, after the survey's edge
  const e0 = west ? a1 : x0, e1 = west ? x1 : a0, z0 = UNDER, q: P2[] = (west ? [[0, 0], [0.36, 0.2], [0.72, 1.1], [1, 2.6]] : [[0, 2.5], [0.27, 1.1], [0.6, 0.2], [1, 0]]).map(([t, o]): P2 => [e0 + t * (e1 - e0), y0 + o]);
  for (let i = 0; i < 3; i++) {
    const { f, l } = run(q[i], q[i + 1]);
    put(b, STONE, () => { rowsWall(b, f, 0, 0, l, z0, top - 0.6, [[9.0, 15.4]], [[0.28, l - 0.28, 3]], { bars: 7, depth: 0.4 }); b.box(f, 0, l, -0.4, 0.12, top - 0.6, top, { bottom: true, back: true }); }, MAT.ashlar);
    put(b, STONE2, () => { for (const z of [z0, 7.6]) b.box(f, 0, l, 0, 0.08, z, z + 0.25, { bottom: true }); });
  }
  const in0 = y0 + 2.9, p0 = west ? e0 : 94.5, p1 = west ? 75.8 : e1, g = ground((p0 + p1) / 2, y0);
  put(b, SOFFIT, () => b.poly([[e0, in0, z0], ...[...q].map(([x, y]): P3 => [x, y, z0]), [e1, in0, z0]].reverse() as P3[]));
  put(b, STONE, () => { b.rect(west ? E : W, west ? y0 : -in0, west ? in0 : -y0, west ? a1 : -a0, FOOT, z0); }, MAT.ashlar); sash(b, S, -in0, p0, p1, g - 1, z0, { lights: 4, bars: 4 });
  put(b, GREY, () => { b.poly([...q.map(([x, y]): P3 => [x, y, top - 0.3]), [e1, back, top - 0.3], [e0, back, top - 0.3]]); }, MAT.roof);
  put(b, STONE, () => { b.rect(W, -back, west ? -y0 : -q[0][1], -x0, west ? FOOT : z0, top); b.rect(E, west ? q[3][1] : y0, back, x1, west ? z0 : FOOT, top); }, MAT.ashlar); put(b, GREY, () => plate(b, a0, y0, a1, back, top - 0.3), MAT.roof);
  pylon(b, west ? 77.6 : 92.6, y0 - 1.6);
}
/** A granite pylon at the curb with a flag mast on it (# heuristic: its place and size by eye). */
function pylon(b: Builder, x: number, y: number): void {
  const g = ground(x, y);
  put(b, GRANITE, () => { b.box(S, x - 1.0, x + 1.0, -y - 1.0, -y + 1.0, FOOT, g + 1.4, { back: true }); b.box(S, x - 0.8, x + 0.8, -y - 0.8, -y + 0.8, g + 1.4, g + 5.4, { back: true, ti: 0.06 }); b.box(S, x - 0.95, x + 0.95, -y - 0.95, -y + 0.95, g + 5.4, g + 5.9, { back: true, bottom: true }); });
  put(b, METAL, () => b.lathe(x + 0.5, y - 0.4, [[0.13, g + 5.9], [0.1, g + 17], [0.01, g + 17.1]], 6));
}

/** The end of a street's way under the building: one low arch over the road and both sidewalks. */
function portal(b: Builder, f: Face, d: number, c: number, wide: number, s0: number, s1: number, top: number, rise: number): Opening {
  const o: Opening = { c, w: wide, z0: FOOT, z1: UNDER - 0.1 - rise, rise, depth: 1.2, fill: 'open' };
  put(b, STONE, () => b.wall(f, d, s0, s1, FOOT, top, [o]), MAT.ashlar);
  put(b, STONE2, () => { b.band(f, arcPoints(o), arcPoints(o, 10, 0.6), d, d + 0.16); b.box(f, s0, s1, d, d + 0.14, top - 0.35, top, { bottom: true }); });
  put(b, GRANITE, () => { for (const [l, r] of [[s0, c - wide / 2], [c + wide / 2, s1]]) if (r - l > 0.1) b.box(f, l, r, d - 0.2, d + 0.1, FOOT, near(f, (l + r) / 2, d) + 1.6); });
  return o;
}
/** A name in upright and level strokes for each letter, on a level line at `z`, or `up` over an arch and turned with it. */
function letters(b: Builder, f: Face, d: number, c: number, z: number, h: number, text: string, color: RGB, arch?: Opening, up = 1.0): void {
  const w = h * 0.62, step = h * 0.92, s0 = -(text.length * step - h * 0.3) / 2;
  const bars: Record<string, number[][]> = {   // on a grid 1 wide and 1 high: s0, z0, s1, z1
    P: [[0, 0, 0.2, 1], [0.2, 0.84, 1, 1], [0.2, 0.42, 1, 0.58], [0.8, 0.5, 1, 0.9]], E: [[0, 0, 0.2, 1], [0.2, 0.84, 1, 1], [0.2, 0.42, 0.85, 0.58], [0.2, 0, 1, 0.16]], N: [[0, 0, 0.22, 1], [0.78, 0, 1, 1], [0.22, 0.6, 0.5, 0.9], [0.5, 0.15, 0.78, 0.6]],
    S: [[0, 0.84, 1, 1], [0, 0.5, 0.2, 0.84], [0, 0.42, 1, 0.58], [0.8, 0.16, 1, 0.42], [0, 0, 1, 0.16]], Y: [[0, 0.5, 0.22, 1], [0.78, 0.5, 1, 1], [0, 0.42, 1, 0.58], [0.4, 0, 0.6, 0.42]], L: [[0, 0, 0.2, 1], [0.2, 0, 1, 0.16]],
    V: [[0, 0.35, 0.22, 1], [0.78, 0.35, 1, 1], [0.15, 0.15, 0.4, 0.4], [0.6, 0.15, 0.85, 0.4], [0.38, 0, 0.62, 0.2]], A: [[0, 0, 0.2, 0.85], [0.8, 0, 1, 0.85], [0.1, 0.84, 0.9, 1], [0.2, 0.35, 0.8, 0.5]], I: [[0.4, 0, 0.6, 1]],
    C: [[0, 0, 0.2, 1], [0.2, 0.84, 1, 1], [0.2, 0, 1, 0.16]], O: [[0, 0, 0.2, 1], [0.8, 0, 1, 1], [0.2, 0.84, 0.8, 1], [0.2, 0, 0.8, 0.16]], T: [[0, 0.84, 1, 1], [0.4, 0, 0.6, 0.84]], R: [[0, 0, 0.2, 1], [0.2, 0.84, 1, 1], [0.2, 0.42, 1, 0.58], [0.8, 0.5, 1, 0.9], [0.6, 0, 0.85, 0.42]] };
  const rise = arch?.rise ?? 0, r0 = arch ? (arch.w * arch.w / 4 + rise * rise) / (2 * rise) : 0, r = r0 + up, cz = arch ? arch.z1 + rise - r0 : 0;
  const pt = (m: number, u: number, v: number): P3 => { if (!arch) return at(f, c + m + u, d + 0.05, z + v); const t = m / r, k = r + v; return at(f, c + k * Math.sin(t) + u * Math.cos(t), d + 0.05, cz + k * Math.cos(t) - u * Math.sin(t)); };
  put(b, color, () => [...text].forEach((ch, i) => { const m = s0 + i * step + w / 2; for (const [p, q, e, k] of bars[ch] ?? []) b.poly([pt(m, p * w - w / 2, q * h), pt(m, e * w - w / 2, q * h), pt(m, e * w - w / 2, k * h), pt(m, p * w - w / 2, k * h)]); }));
}
/** Under the building: a shallow vault over the road and level soffits over the sidewalks. 12th has paired ribs and square stone piers at
 *  the curbs; 13th is smooth, with dark joints, and brick piers along its east wall. */
function way(b: Builder, [x0, x1]: number[], y0: number, y1: number, ribs: boolean, road = 10.4): void {
  const c = (x0 + x1) / 2, n = Math.round((y1 - y0) / 7.5), p = (y1 - y0) / n, half = road / 2, low = UNDER - 0.75, m = 6;
  const arc = Array.from({ length: m + 1 }, (_, i): P2 => { const t = i / m * 2 - 1; return [c + t * half, UNDER - 0.05 - 0.7 * t * t]; });
  b.with({ ao: 0.62 }, () => {
    put(b, SOFFIT, () => {
      for (const [a, e] of [[x0, c - half], [c + half, x1]]) plate(b, a, y0, e, y1, low, true);
      for (let i = 0; i < m; i++) { const [a, z] = arc[i], [e, v] = arc[i + 1]; b.poly([[a, y0, z], [a, y1, z], [e, y1, v], [e, y0, v]]); }
    });
    put(b, ribs ? STONE2 : DARK, () => {
      const [w, h, off] = ribs ? [0.38, 0.3, [-0.35, 0.35]] : [0.12, 0.02, [0]], rows = ribs ? n * 2 : n;
      for (let k = 0; k <= rows; k++) for (const o of off) { const y = Math.max(y0 + 0.4, Math.min(y1 - 0.4, y0 + k * (y1 - y0) / rows)) + o; for (let i = 0; i < m; i++) b.beam([arc[i][0], y, arc[i][1]], [arc[i + 1][0], y, arc[i + 1][1]], w, h, [0, 0, -1]); }
      for (const i of ribs ? [1, 3, 5] : [3]) for (const o of off) b.beam([arc[i][0] + o, y0, arc[i][1]], [arc[i][0] + o, y1, arc[i][1]], w, h * 0.8, [0, 0, -1]);
    });
    for (const [f, d, s0, s1] of [[E, x0, y0, y1], [W, -x1, -y1, -y0]] as [Face, number, number, number][]) for (let i = 0; i < n; i++) {
      const s = s0 + i * p, e = s + p, k = (s + e) / 2, g = near(f, k, d);
      put(b, BRICK, () => rowsWall(b, f, d, s, e, FOOT, UNDER, i % 3 === 1 ? [] : [[g + 0.8, Math.min(g + 3.8, low - 0.4)]], [[k - 1.5, k - 0.5, 1], [k + 0.5, k + 1.5, 1]], { bars: 3, depth: 0.25 }), MAT.brick);
      if (ribs) put(b, STONE, () => b.box(f, s - 0.45, s + 0.45, d, d + 0.2, FOOT, low, { top: false })); else if (f === W) put(b, BRICK, () => b.box(f, s - 0.6, s + 0.6, d, d + 0.7, FOOT, low, { top: false }), MAT.brick);
    }
  });
  if (ribs) b.with({ ao: 0.75 }, () => { for (let i = 1; i < n; i++) for (const e of [-1, 1]) { const x = c + e * (half + 0.55), y = y0 + i * p, g = ground(x, y); put(b, GRANITE, () => b.box(S, x - 0.62, x + 0.62, -y - 0.62, -y + 0.62, FOOT, g + 0.8, { back: true })); put(b, STONE, () => b.box(S, x - 0.5, x + 0.5, -y - 0.5, -y + 0.5, g + 0.8, low - 0.35, { back: true, top: false })); put(b, STONE2, () => b.box(S, x - 0.65, x + 0.65, -y - 0.65, -y + 0.65, low - 0.35, low, { back: true, bottom: true, top: false })); } });
}

/** Arch Street: the expansion's brick and the hall's stone under one row of gables, the round bays, the stone blocks, and the ends of 12th and 13th. */
function arch(b: Builder, kind: Kind): void {
  const K = spec.corners[kind], [g0, yf, yb, g1, y1, ridge, back, eave, peak] = A[kind], x0 = kind === 'hall' ? K.roof : g0, x1 = kind === 'show' ? K.roof : g1, d = -yf, mid = (yf + yb) / 2, gs = spec.gables[kind], [bigAt, bigTop] = spec.big, skip: [number, number] | null = kind === 'hall' ? [113.5, 154.5] : null;
  // the long roof behind the gables, and the flat one behind it
  const south = (a: number, c: number) => seamed(b, [a, yf, eave - 0.6], [c, yf, eave - 0.6], [c, mid, ridge], [a, mid, ridge], METAL, 2.4);
  south(x0, x1); put(b, METAL, () => b.poly([[x1, yb, back], [x0, yb, back], [x0, mid, ridge], [x1, mid, ridge]]), MAT.copper);
  put(b, ROOF, () => plate(b, x0, yb, x1, y1, back), SHEET);
  // the roof's ends: at 13th an open gable of two slabs with glass set back in it and a mast at its peak; the far ends the same by rule (# heuristic)
  for (const [f, s, e] of [[W, -x0, -1], [E, x1, 1]] as [Face, number, number][]) {
    const q = ([[yf, eave - 0.4], [mid, ridge + 0.15], [yb, back + 0.15]] as P2[]).map(([y, z]): P2 => [e * y, z]), a = e < 0 ? [...q].reverse() : q, sill = 17.8, in0 = a[0][0] + 0.8, in1 = a[2][0] - 0.8;
    put(b, STONE, () => { b.rect(f, Math.min(e * yf, e * y1), Math.max(e * yf, e * y1), s, FOOT, sill); b.rect(f, Math.min(e * yb, e * y1), Math.max(e * yb, e * y1), s, sill, back); }, MAT.ashlar);
    put(b, METAL, () => b.band(f, a.map(([v, z]): P2 => [v, z - 0.75]), a, s - 1.2, s + 0.7));
    const line: P2[] = [[a[0][0], sill], [a[2][0], sill], [a[2][0], a[2][1] - 0.6], [a[1][0], a[1][1] - 0.6], [a[0][0], a[0][1] - 0.6]], n = 6, zt = a[1][1];
    b.with({ mat: MAT.pane, ledge: [0, 0], color: [0, 96, Math.round((in1 - in0) / n * 100)] }, () => b.poly(line.map(v => at(f, v[0], s - 0.03, v[1])), line.map(([v, z]): P2 => [(v - a[0][0]) / (a[2][0] - a[0][0]) * n, Math.min(0.999, (z - sill) / (zt - sill))])));
    put(b, STONE, () => { b.rect(f, Math.min(a[0][0], a[2][0]), Math.max(a[0][0], a[2][0]), s + 0.02, sill - 0.3, sill); });
  }
  const mast = kind === 'show' ? x1 : x0; put(b, METAL, () => b.lathe(mast, mid, [[0.12, ridge], [0.08, ridge + 6], [0.01, ridge + 6.1]], 6));
  // the gables, each as wide as half the way to its neighbours, and the bays under them
  const ends = (i: number): [number, number] => { const c = gs[i], l = i && c - gs[i - 1] < 14 ? (c + gs[i - 1]) / 2 : c - 4.5, r = i + 1 < gs.length && gs[i + 1] - c < 14 ? (c + gs[i + 1]) / 2 : c + 4.5; return [l, r]; };
  const over = (c: number) => spec.blocks.some(q => c > q[0] && c < q[2]), tall = (c: number) => spec.bays.find(q => Math.abs(q[0] - c) < 4.6);
  let s = x0;
  gs.forEach((c, i) => {
    const [l, r] = ends(i), top = eave - 2.4, m = (l + r) / 2;
    if (l - s > 0.05 && !(kind === 'hall' && l > 78 && s < 92) && !(skip && s > 110 && l < 160)) put(b, kind === 'show' ? BRICK : STONE, () => { b.rect(S, s, l, d, over((s + l) / 2) ? 15 : FOOT, eave - 0.5); }, kind === 'show' ? MAT.brick : MAT.ashlar);
    gable(b, S, d, m, r - l - 0.1, eave, peak, top, 4.6);
    if (over(m)) put(b, BRICK, () => b.rect(S, l, r, d, 16.5, top), MAT.brick); else { bay(b, S, d, m, r - l, kind, top, !tall(m) || tall(m)![3] > 12); }
    if (!over(l)) pier(b, S, d, l, top + 0.2); bracket(b, S, d, l, eave); put(b, STONE, () => b.rect(S, l - 1.4, l + 1.4, d - 0.05, top, eave + 0.05));
    if (i === gs.length - 1 || gs[i + 1] - c > 14) { if (!over(r)) pier(b, S, d, r, top + 0.2); bracket(b, S, d, r, eave); }
    s = r;
  });
  // by the corner of 13th: a blank strip of stone with two small square openings
  if (x1 - s > 0.05) put(b, STONE, () => { const m = (s + x1) / 2, g = near(S, m, d), w = kind === 'show' ? [[m - 0.45, m + 0.45, 1] as [number, number, number]] : []; rowsWall(b, S, d, s, x1, FOOT, eave - 0.5, [[g + 2.6, g + 3.6], [g + 4.8, g + 5.8]], w, { bars: 2, depth: 0.4 }); }, MAT.ashlar); if (x1 - s > 0.05) put(b, GRANITE, () => b.box(S, s, x1, d - 0.2, d + 0.1, FOOT, near(S, (s + x1) / 2, d) + 0.9));
  corner(b, K.line as P2[], K.top, kind === 'hall'); if (kind === 'hall') pylon(b, -31, -95.6);
  for (const q of spec.bays) if (q[0] > x0 && q[0] < x1) round(b, d, q);
  if (kind === 'hall') {
    for (const q of spec.blocks) block(b, q, yf);
    // between the blocks: the way of 12th Street, a great window, and the widest gable
    const c = (W12[0] + W12[1]) / 2, l = 75.8, r = 94.5; gable(b, S, d + 0.5, bigAt, 12.6, eave, bigTop, eave - 3.2, 6);
    put(b, STONE, () => rowsWall(b, S, d + 0.45, l, r, 7.4, eave - 3.1, [[8.4, 12.2], [12.8, 17.4]], [[bigAt - 3.6, bigAt + 3.6, 6]], { bars: 4, depth: 0.5 }), MAT.ashlar);
    portal(b, S, d + 0.45, c, W12[1] - W12[0], l, r, 7.4, 1.7); put(b, STONE, () => { b.rect(S, l, bigAt - 5.2, d + 0.45, eave - 3.1, eave); b.rect(S, bigAt + 5.2, r, d + 0.45, eave - 3.1, eave); b.rect(W, -d, d, -l, 16, eave - 3.1); }, MAT.ashlar);
    // the wall behind the bridge's end
    put(b, BRICK, () => b.rect(S, 113.5, 154.5, d, 16.5, eave - 0.6), MAT.brick);
  }
}
/** A glass bay of flat sides at a corner of 13th and Arch: a tall window over two short ones and a middling one, on granite. The hall's
 *  has level stone fins on its side to 13th. */
function corner(b: Builder, line: P2[], top: number, fins: boolean): void {
  const n = line.length - 1, g = ground(line[1][0], line[1][1]), rows: [number, number][] = [[g + 1.7, g + 4.6], [g + 5.0, g + 6.2], [g + 6.6, g + 7.6], [g + 8.1, top - 2.0]];
  for (let i = 0; i < n; i++) {
    const { f, l } = run(line[i], line[i + 1]), blank = fins ? i === n - 1 : i === 0;
    put(b, STONE, () => { if (blank) b.rect(f, 0, l, 0, FOOT, top - 0.4); else { let z = FOOT; for (const [a, c] of [...rows, [top - 0.4, top - 0.4]]) { b.rect(f, 0, l, 0, z, a); b.rect(f, 0, 0.25, 0, a, c); b.rect(f, l - 0.25, l, 0, a, c); z = c; } } b.box(f, 0, l, -0.5, 0.15, top - 0.4, top, { bottom: true, back: true }); }, MAT.ashlar);
    if (!blank) for (const [a, c] of rows) pane(b, f, 0, 0.25, l - 0.25, a, c, { lights: Math.max(2, Math.round(l / 1.1)), bars: c - a > 4 ? 6 : c - a > 2 ? 3 : 1, depth: 0.3 });
    put(b, GRANITE, () => b.box(f, -0.05, l + 0.05, -0.2, 0.15, FOOT, g + 1.4));
    if (fins && i === 0) put(b, STONE2, () => { for (let z = g + 6.6; z < top - 1.6; z += 1.1) b.box(f, 0.2, l, 0, 0.7, z, z + 0.3, { bottom: true }); });
  }
  const [a, e] = [line[0], line[n]], inner: P2 = fins ? [e[0], a[1]] : [a[0], e[1]];
  put(b, ROOF, () => b.poly([...line, inner].map(([x, y]): P3 => [x, y, top - 0.35])), SHEET);
}
/** The front over 13th Street at Arch, set back between the two glass bays, and the low end toward Broad. */
function recess(b: Builder): void {
  const [x0, y0, x1, z] = spec.recess, c = (W13[0] + W13[1]) / 2, y1 = A.show[4];
  const o = portal(b, S, -y0, c, W13[1] - W13[0], x0, x1, 8.6, 1.9); letters(b, S, -y0 + 0.02, c, 0, 0.46, 'PENNSYLVANIA CONVENTION CENTER', DARK, o, 1.0);
  put(b, STONE, () => { rowsWall(b, S, -y0, x0, x1, 8.6, z - 0.5, [[9.4, 15.6]], [[c - 7.8, c - 6.5, 1], [c - 5.4, c + 5.4, 9], [c + 6.5, c + 7.8, 1]], { bars: 6, depth: 0.5 }); b.box(S, x0, W13[0] - 0.1, -y0, -y0 + 0.3, FOOT, z - 0.5); }, MAT.ashlar);
  put(b, STONE2, () => b.box(S, x0, x1, -y0 - 0.5, -y0 + 0.25, z - 0.5, z, { bottom: true, back: true })); put(b, ROOF, () => plate(b, x0, y0, x1, y1, z - 0.3), SHEET);
  put(b, STONE, () => { b.rect(N, -x1, -x0, y1, z - 1, 21); });
  const [ax, ay, bx, h] = spec.west; flat(b, ax, ay, bx, y1, h, FOOT, STONE, MAT.ashlar); put(b, STONE, () => { for (const s of [-191, -187.8, -184.6]) pane(b, S, -ay + 0.45, s - 0.9, s + 0.9, 8.8, 14.6, { lights: 2, bars: 6, depth: 0.4 }); });
}
/** The bridge over Arch: a band of stone, white trusses behind glass, and a ribbed underside. */
function bridge(b: Builder): void {
  const [x0, x1, top, end] = spec.bridge, y1 = -94, g = ground(134, -106), lo = g + 6.3, z0 = lo + 1.9, z1 = top - 1.7, n = 5;
  for (const [f, d, s0, s1] of [[W, -x0, -y1, -end], [E, x1, end, y1]] as [Face, number, number, number][]) {
    put(b, STONE, () => { b.rect(f, s0, s1, d, lo, z0); b.rect(f, s0, s1, d, z1, top); }, MAT.ashlar); put(b, STONE2, () => { b.box(f, s0, s1, d - 0.3, d + 0.15, top - 0.3, top, { bottom: true, back: true }); for (const z of [z0 - 0.25, z1]) b.box(f, s0, s1, d, d + 0.14, z, z + 0.25, { bottom: true }); });
    const m = Math.round((s1 - s0) / 1.15); sash(b, f, d - 0.1, s0, s1, z0, z1, { lights: m, bars: 5 });
    put(b, FRAME, () => { const p = (s1 - s0) / 3; for (let i = 0; i < 3; i++) { const a = s0 + i * p, e = a + p, out: P3 = [f.dx, f.dy, 0]; b.beam(at(f, a, d - 0.02, z0), at(f, e, d - 0.02, z1), 0.45, 0.08, out); b.beam(at(f, a, d - 0.02, z1), at(f, e, d - 0.02, z0), 0.45, 0.08, out); b.box(f, a - 0.14, a + 0.14, d - 0.1, d + 0.06, z0, z1); } });
  }
  put(b, GREY, () => plate(b, x0, end, x1, y1, top - 0.1), MAT.roof);
  b.with({ ao: 0.6 }, () => put(b, SOFFIT, () => { plate(b, x0, end, x1, y1, lo + 0.7, true); for (let i = 0; i <= 8; i++) { const x = x0 + 0.4 + i * (x1 - x0 - 0.8) / 8; b.box(E, end, y1, x - 0.35, x + 0.35, lo, lo + 0.7, { bottom: true, back: true, top: false }); } for (let i = 0; i <= n; i++) { const y = end + 0.5 + i * (y1 - end - 1) / n; b.box(S, x0, x1, -y - 0.25, -y + 0.25, lo + 0.15, lo + 0.7, { bottom: true, back: true, top: false }); } }));
}

/** Broad Street: a bowed wall of glass behind level louvres that runs on round the corner to Race, round metal columns, three tilted
 *  canopies over the doors, a trellis of fins at its head, a stone tower at its south end, and a stone box and an end wall at its north. */
function broad(b: Builder): void {
  const [x, y0, y1, top, back] = spec.broad, [tx, t0, t1, tz] = spec.trellis, g = ground(x, 0), head = spec.frontTop, base = 8.6, edge = spec.front as P2[], deep = 1.6, sr0 = spec.flats[2][2];
  put(b, ROOF, () => plate(b, x, y0, back, y1, top - 0.4), SHEET); put(b, METAL, () => { b.rect(E, y0, y1, back, 30, top); b.rect(W, -y1, -y0, -x, head - 0.5, top); b.rect(N, -back, -x, y1, 30, top); });
  // the louvres' edge is measured; the glass stands `deep` behind it. The front runs from north to south, its outside on the right
  const pts = [...edge].reverse(), glass = pts.map(([px, py]): P2 => [px + deep, py]);
  put(b, ROOF, () => { const q = glass.filter(p => p[1] < y1 + 0.1); b.poly([[x + 0.5, y0, head - 0.3], [x + 0.5, y1, head - 0.3], ...q.map(([px, py]): P3 => [px, py, head - 0.3])]); const r = glass.filter(p => p[1] > y1 - 2.1); b.poly([[spec.fin[0], y1, spec.wingTop], [spec.fin[0], 83, spec.wingTop], ...r.map(([px, py]): P3 => [px, py, spec.wingTop])]); }, SHEET);
  for (let i = 0; i + 1 < glass.length; i++) {
    const { f, l } = run(glass[i], glass[i + 1]), n = Math.max(1, Math.round(l / 2.1)), foot = base, gz = near(f, l / 2, 0);
    sash(b, f, 0, 0, l, foot, head, { lights: n, storeys: 5, spandrel: 0.12, bars: 2 });
    // # heuristic: 24 louvres, counted on a photograph, from the storey over the doors to the head
    put(b, LOUVRE, () => { for (let k = 0; k < 24; k++) { const z = foot + 0.6 + k * (head - foot - 0.75) / 23; b.box(f, 0, l, deep - 0.45, deep, z, z + 0.14, { bottom: true, back: true }); } for (let k = 0; k < n; k += 2) b.box(f, k * l / n - 0.04, k * l / n + 0.04, deep - 0.3, deep - 0.2, foot, head + 0.1, { back: true }); });
    put(b, METAL, () => b.box(f, 0, l, -5, deep - 0.5, foot - 1.1, foot, { bottom: true }));
    // the storey of doors, set back
    sash(b, f, -4.5, 0, l, gz - 2, foot - 1.1, { lights: n, bars: 2 });
  }
  { const e = glass[glass.length - 1]; sash(b, S, -y0, e[0], sr0, base, head, { lights: 2, storeys: 5, spandrel: 0.12, bars: 2 }); put(b, METAL, () => b.box(S, e[0], sr0, -y0 - 1, -y0 + 0.02, base - 1.1, base, { bottom: true })); }
  // round columns from the sidewalk to the head, one to every second fin (# heuristic: read from the photograph)
  const [m, pitch] = spec.fins, mid = (t0 + t1) / 2, at0 = mid - (m - 1) * pitch / 2;
  const line = (y: number) => { let k = 0; while (k < edge.length - 2 && y > edge[k + 1][1]) k++; const [p, q] = [edge[k], edge[k + 1]]; return p[0] + (q[0] - p[0]) * (y - p[1]) / (q[1] - p[1]); };
  put(b, METAL, () => { for (let k = 1; k < m - 1; k += 2) { const y = at0 + k * pitch; b.lathe(line(y) + deep - 0.55, y, [[0.5, FOOT], [0.5, head - 0.2]], 10); } });
  // the canopies, tipped up to the street, and the name over them
  const [cx, cz, ci, cs] = spec.canopies as [number, number, number, number[][]];
  put(b, LOUVRE, () => { for (const [a, e] of cs) { const xi = line((a + e) / 2) + deep + 1, q: P2[] = [[cx, cz - 0.3], [xi, ci - 0.9], [xi, ci], [cx, cz]]; b.extrude(face(0, 0, a), q, -(e - a), 0); b.poly(q.map(([px, pz]): P3 => [px, e, pz]).reverse()); } });
  { const y = (cs[0][0] + cs[2][1]) / 2; letters(b, W, -line(y) + 0.1, -y, base - 1.0, 0.75, 'PENNSYLVANIA CONVENTION CENTER', BLUE); }
  // the trellis: long fins out over the sidewalk, tapering to their ends, tied by tubes
  put(b, METAL, () => {
    for (let i = 0; i < m; i++) { const y = at0 + i * pitch; b.extrude(face(0, 0, y), [[tx, tz - 0.35], [x + 0.5, tz - 1.6], [x + 0.5, tz], [tx, tz]], -0.12, 0.12); b.poly([[tx, y + 0.12, tz - 0.35], [tx, y + 0.12, tz], [x + 0.5, y + 0.12, tz], [x + 0.5, y + 0.12, tz - 1.6]]); }
    for (let k = 0; k < 6; k++) { const q = tx + 0.2 + k * 1.9; b.beam([q, t0, tz - 0.28], [q, t1, tz - 0.28], 0.16, 0.2, [0, 0, 1]); b.beam([q, t1, tz - 0.3], [q, t0, tz - 0.3], 0.16, 0.05, [0, 0, -1]); }
  });
  // the south tower, in level courses
  const joints = (f: Face, s0: number, s1: number, d: number, z0: number, z1: number, step: number) => put(b, STONE2, () => { for (let z = z0; z < z1; z += step) b.box(f, s0, s1, d, d + 0.05, z, z + 0.12, { bottom: true }); });
  const south = spec.flats[2], [sx, sy, sr, st, sz] = south; flat(b, sx, sy, sr, st, sz, FOOT, STONE, MAT.ashlar); joints(W, -st, -sy, -sx, g + 4, sz - 1, 2.4); joints(S, sx, sr, -sy, g + 4, sz - 1, 2.4);
  put(b, DARK, () => b.rect(W, (-st - sy) / 2 - 0.35, (-st - sy) / 2 + 0.35, -sx + 0.06, g + 6, sz - 2));
  // the stone box before the front's north end, over a storey set in under it, with three upright slots to Broad
  const [bx, b0, bi, b1, bz] = spec.box, lo = ground(bx, (b0 + b1) / 2) + 4.6;
  put(b, STONE, () => { mass(b, bx + 1.6, b0 + 0.6, bi, b1 - 0.6, FOOT, lo, { top: false }); mass(b, bx, b0, bi, b1, lo, bz - 0.3, { top: false, bottom: true }); parapet(b, bx, b0, bi, b1, bz - 0.3, bz, 0.4, 0.05); }, MAT.ashlar); put(b, ROOF, () => plate(b, bx, b0, bi, b1, bz - 0.25), SHEET);
  joints(W, -b1, -b0, -bx, lo + 2.2, bz - 1, 2.2); joints(N, -bi, -bx, b1, lo + 2.2, bz - 1, 2.2);
  put(b, DARK, () => { for (const k of [1, 2, 3]) { const s = -b1 + k * (b1 - b0) / 4; b.rect(W, s - 0.35, s + 0.35, -bx + 0.07, lo + 2.5, bz - 1.5); } });
  // the tall end wall, and the roofs behind
  const [f0, fy0, f1, fy1, fz] = spec.fin; put(b, STONE, () => mass(b, f0, fy0, f1, fy1, FOOT, fz), MAT.ashlar); joints(N, -f1, -f0, fy1, g + 4, fz - 1, 2.4); joints(W, -fy1, -83.2, -f0, g + 4, fz - 1, 2.4);
  flat(b, f1, 66, -194.5, 81, 30.5, FOOT, STONE, MAT.ashlar);
}
/** The ballroom's vault and grey metal walls, and the flat roofs round it. */
function top(b: Builder): void {
  const [x0, y0, x1, y1, lo, hi] = spec.ballroom; vault(b, x0, x1, y0, y1, lo, hi, SHOW_ROOF, false, 14);
  put(b, METAL, () => { mass(b, x0, y0, x1, y1, 20, lo, { top: false }); }, MAT.iron);
  put(b, GREY, () => { for (const { f, s0, s1, d } of [{ f: S, s0: x0, s1: x1, d: -y0 }, { f: E, s0: y0, s1: y1, d: x1 }, { f: N, s0: -x1, s1: -x0, d: y1 }, { f: W, s0: -y1, s1: -y0, d: -x0 }]) { for (const z of [33.5, 36, 38.5]) b.box(f, s0, s1, d, d + 0.06, z, z + 0.12, { bottom: true }); b.box(f, s0 - 0.1, s1 + 0.1, d, d + 0.35, lo - 0.45, lo + 0.05, { bottom: true }); } });
  spec.flats.forEach(([a, c, e, f, z], i) => {
    if (i === 2) return;
    const plant = i === 8; if (i === 0) { put(b, ROOF, () => plate(b, a, c, e, f, z), SHEET); return; }
    flat(b, a, c, e, f, z, plant ? 30 : i === 1 || i === 3 || i === 5 || i === 9 ? FOOT : f > 60 && i > 4 ? DECK - 1 : 20, plant ? GREY : i === 9 ? RED : STONE, plant ? MAT.louver : MAT.plain);
  });
  for (const k of [HALL, SHOW]) for (let i = 0; i < k.crown.length; i++) vault(b, k.x[i], k.x[i + 1], k.y[0], k.y[1], k.valley, k.crown[i], k === HALL ? HALL_ROOF : SHOW_ROOF, k === HALL);
}

/** Race Street: windows between brick piers under the pale edge of the truck deck, which stands out over the sidewalk. */
function race(b: Builder): void {
  const d = RACE - 2.6, [g0, g1, gy] = spec.deck.gate, x9 = spec.north[10][2], stretches: [number, number][] = [[spec.flats[9][2], W13[0]], [W13[1], g0], [g1, x9]];
  for (const [a, c] of stretches) {
    const n = Math.max(1, Math.round((c - a) / 9.1)), w = (c - a) / n;
    for (let i = 0; i < n; i++) {
      const s1 = -(a + i * w), s0 = s1 - w, m = (s0 + s1) / 2, g = near(N, m, d), hi = Math.min(g + 4.3, EDGE - 3.4);
      put(b, BRICK, () => rowsWall(b, N, d, s0, s1, FOOT, hi + 0.3, [[g + 0.9, hi]], [[m - 3.6, m - 0.6, 4], [m + 0.6, m + 3.6, 4]], { bars: 4, depth: 0.3 }), MAT.brick);
      put(b, BRICK, () => { for (const s of [s0, m]) b.box(N, s - 0.6, s + 0.6, d, d + 0.45, FOOT, hi - 0.4); }, MAT.brick); put(b, STONE2, () => { for (const s of [s0, m]) b.box(N, s - 0.68, s + 0.68, d, d + 0.55, hi - 0.4, hi + 0.3, { bottom: true }); });
      // the band: its foot, courses, cope, and a pair of tapering brackets
      const z0 = hi + 0.9; put(b, STONE, () => { b.rect(N, s0, s1, RACE, z0, EDGE - 0.25); b.rect(N, s0, s1, d + 0.02, hi + 0.3, z0); }); put(b, SOFFIT, () => plate(b, -s1, d, -s0, RACE, z0, true));
      put(b, STONE2, () => { b.box(N, s0, s1, RACE - 0.4, RACE + 0.15, EDGE - 0.25, EDGE, { bottom: true, back: true }); b.box(N, s0, s1, RACE, RACE + 0.08, EDGE - 0.75, EDGE - 0.6, { bottom: true }); b.box(N, s0, s1, RACE, RACE + 0.05, z0 + 0.8, z0 + 0.9, { bottom: true }); }); // a tapering bracket over each pier
      put(b, STONE, () => { for (const s of [s0, m]) { const o = RACE, [t, u] = [EDGE + 0.15, Math.max(z0 + 0.2, EDGE - 2.7)]; b.poly([at(N, s - 0.2, o + 0.06, u), at(N, s + 0.2, o + 0.06, u), at(N, s + 0.42, o + 0.55, t), at(N, s - 0.42, o + 0.55, t)]); b.poly([at(N, s - 0.2, o, u), at(N, s - 0.2, o + 0.06, u), at(N, s - 0.42, o + 0.55, t), at(N, s - 0.42, o, t)]); b.poly([at(N, s + 0.2, o + 0.06, u), at(N, s + 0.2, o, u), at(N, s + 0.42, o, t), at(N, s + 0.42, o + 0.55, t)]); b.poly([at(N, s - 0.42, o + 0.55, t), at(N, s + 0.42, o + 0.55, t), at(N, s + 0.42, o, t), at(N, s - 0.42, o, t)]); } });
    }
    put(b, STONE, () => { b.rect(E, d, RACE, c, UNDER - 1.5, EDGE); b.rect(W, -RACE, -d, -a, UNDER - 1.5, EDGE); });
  }
  // the ways out of 13th and 12th
  const c13 = (W13[0] + W13[1]) / 2, c12 = (W12[0] + W12[1]) / 2;
  portal(b, N, RACE, -c13, W13[1] - W13[0], -W13[1], -W13[0], EDGE, 1.2);   // # heuristic: no photograph shows this end of 13th
  const o = portal(b, N, gy, -c12, W12[1] - W12[0], -g1, -g0, EDGE + 0.9, 1.3); letters(b, N, gy + 0.03, -c12, 0, 0.46, 'PENNSYLVANIA CONVENTION CENTER', [88, 92, 95], o, 0.95);
  // its parapet, stepped up to a small grille with a pale peak over it, a mast before it, and a pylon at each side
  const pt = EDGE + 0.9; put(b, STONE, () => { b.box(N, -c12 - 5.6, -c12 + 5.6, gy - 0.6, gy, pt, pt + 0.7, { back: true }); for (const e of [-1, 1]) b.box(N, -c12 + e * 1.9 - 1.0, -c12 + e * 1.9 + 1.0, gy - 0.6, gy + 0.1, pt + 0.7, pt + 2.1, { back: true }); for (const e of [-1, 1]) b.box(N, -c12 + e * 10.2 - 1.2, -c12 + e * 10.2 + 1.2, gy, gy + 0.7, FOOT, pt + 0.3); }, MAT.ashlar);
  put(b, FRAME, () => { for (const z of [pt + 0.75, pt + 1.35, pt + 1.95]) b.box(N, -c12 - 0.9, -c12 + 0.9, gy - 0.2, gy - 0.1, z, z + 0.09, { back: true, bottom: true }); for (const e of [-0.85, 0, 0.85]) b.box(N, -c12 + e - 0.05, -c12 + e + 0.05, gy - 0.2, gy - 0.1, pt + 0.7, pt + 2.0, { back: true }); b.extrude(face(180, 0, 0), [[-c12 - 2.3, pt + 2.1], [-c12 + 2.3, pt + 2.1], [-c12, pt + 4.4]], gy - 0.9, gy - 0.2); b.poly([at(N, -c12 + 2.3, gy - 0.9, pt + 2.1), at(N, -c12 - 2.3, gy - 0.9, pt + 2.1), at(N, -c12, gy - 0.9, pt + 4.4)]); b.box(N, -c12 - 0.08, -c12 + 0.08, gy + 0.15, gy + 0.3, UNDER + 2.4, pt + 8, { bottom: true }); });
  // the deck, its low wall inside, and its lamps
  const [sx, sy] = spec.deck.show, [hx, hy, hr] = spec.deck.hall;
  put(b, [170, 169, 164], () => { plate(b, sx, sy, hx, RACE, DECK); plate(b, hx, hy, g0, RACE, DECK); plate(b, g0, hy, g1, gy, DECK); plate(b, g1, hy, hr, RACE, DECK); }, MAT.roof);
  put(b, STONE2, () => { for (const [a, c, y] of [[sx, g0, RACE], [g0, g1, gy], [g1, hr, RACE]]) b.poly([[a, y - 0.4, DECK], [c, y - 0.4, DECK], [c, y - 0.4, EDGE], [a, y - 0.4, EDGE]]); });
  put(b, METAL, () => { for (const x of [-95, -68, -20, 8, 36, 60, 112, 135, 158, 180]) { b.box(S, x - 0.1, x + 0.1, -RACE + 1.2, -RACE + 1.4, DECK, DECK + 9, { back: true }); b.box(S, x - 0.3, x + 0.3, -RACE + 0.6, -RACE + 2.0, DECK + 9, DECK + 9.25, { back: true, bottom: true }); } });
}
/** What stands behind the truck deck: brick with bands of stone, a row of dock doors, and the block over 12th Street. */
function docks(b: Builder): void {
  const wall = (f: Face, s0: number, s1: number, d: number, z: number, door: boolean, z0 = DECK - 1): void => {
    const n = Math.max(1, Math.round((s1 - s0) / 5.8)), w = (s1 - s0) / n;
    put(b, BRICK, () => b.rect(f, s0, s1, d, z0, z), MAT.brick); if (door) put(b, METAL, () => b.box(f, s0, s1, d, d + 0.25, Math.max(DECK + 5.2, z - 3.6), z - 0.4, { bottom: true })); put(b, STONE, () => { for (const q of door ? [] : [DECK + 5.4, z - 1.6]) if (q > z0 && q < z - 0.5) b.box(f, s0, s1, d, d + 0.08, q, q + 0.4, { bottom: true }); b.box(f, s0, s1, d - 0.4, d + 0.15, z - 0.4, z, { bottom: true, back: true }); });
    for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * w; if (door) put(b, DARK, () => b.rect(f, c - 1.5, c + 1.5, d + 0.03, DECK + 1.1, DECK + 4.4), MAT.louver); put(b, STONE, () => b.box(f, s0 + i * w - 0.35, s0 + i * w + 0.35, d, d + 0.18, z0, z - 0.4)); }
  };
  spec.north.forEach(([x0, y1, x1, z], i) => {
    const y0 = HALL.y[1]; put(b, ROOF, () => plate(b, x0, y0, x1, y1, z - 0.3), SHEET); put(b, STONE, () => b.rect(S, x0, x1, -y0, 19, z));
    if (i === 10) {   // the end by 11th comes down to the street
      wall(W, -y1, -y0, -x0, z, false);
      put(b, BRICK, () => b.rect(N, -x1, -x0, y1, EDGE - 1, z - 0.4), MAT.brick); put(b, STONE, () => b.box(N, -x1, -x0, y1 - 0.4, y1 + 0.15, z - 0.4, z, { bottom: true, back: true }));
      plain(b, x1, y0, y1, z);
      return;
    }
    wall(N, -x1, -x0, y1, z, i !== 4 && i !== 9); const [pl, pr] = [spec.north[i - 1], spec.north[i + 1]];
    if (!pl || pl[3] < z || pl[1] < y1) wall(W, -y1, -y0, -x0, z, false, pl && pl[1] >= y1 ? pl[3] - 0.5 : DECK - 1); if (!pr || pr[3] < z || pr[1] < y1) wall(E, y0, y1, x1, z, false, pr && pr[1] >= y1 ? pr[3] - 0.5 : DECK - 1);
  });
  // the hall's vault ends over the dock: stone, with three small square windows in each
  const hy = HALL.y[1]; put(b, STONE, () => b.rect(N, -HALL.x[7], -HALL.x[0], hy + 0.02, 13, HALL.valley + 0.05));
  HALL.crown.forEach((hi, i) => { const a = HALL.x[i], e = HALL.x[i + 1], c = (a + e) / 2, n = 12, top = (x: number) => hi - (hi - HALL.valley) * (2 * (x - c) / (e - a)) ** 2; put(b, STONE, () => { for (let k = 0; k < n; k++) { const l = a + k * (e - a) / n, r = l + (e - a) / n; b.poly([[r, hy + 0.05, 19.4], [l, hy + 0.05, 19.4], [l, hy + 0.05, top(l)], [r, hy + 0.05, top(r)]]); } }); for (const o of [-5.2, 0, 5.2]) sash(b, N, hy + 0.1, -c + o - 1.15, -c + o + 1.15, hi - 3.2, hi - 1.5, { lights: 2, bars: 2 }); });
  // over 12th: one window of four lights with grilles, and the fans on its roof
  const q = spec.north[4], qc = -(q[0] + q[2]) / 2; put(b, FRAME, () => b.box(N, qc - 2.5, qc + 2.5, q[1], q[1] + 0.12, DECK + 5.2, DECK + 12.6, { bottom: true })); for (let k = 0; k < 4; k++) sash(b, N, q[1] + 0.14, qc - 2.32 + k * 1.19, qc - 1.25 + k * 1.19, DECK + 5.5, DECK + 12.3, { lights: 2, bars: 6 });
  put(b, GREY, () => { for (let i = 0; i < 6; i++) { const x = q[0] + 4 + i * 6.6; mass(b, x - 2.4, 50, x + 2.4, 66, q[3] - 0.3, q[3] + 2.6); } }, MAT.louver); put(b, DARK, () => { for (let i = 0; i < 6; i++) for (const y of [54, 62]) b.lathe(q[0] + 4 + i * 6.6, y, [[1.7, q[3] + 2.6], [1.7, q[3] + 3.0], [0.01, q[3] + 2.9]], 10); });
  const [ax, ay, bx, by, z] = spec.stack; flat(b, ax, ay, bx, by, z, DECK - 1, BRICK, MAT.brick);
  put(b, BRICK, () => b.rect(N, 42.5 - 12.5, 42.5, HALL.y[1] + 10.1, DECK - 1, 30), MAT.brick);
  // the expansion's side of the deck: red-brown walls with level joints, louvred stretches between them, and dark dock doors
  for (const [k, foot, grilles] of [[7, DECK - 1, true], [9, FOOT, false]] as [number, number, boolean][]) {
    const [x0, , x1, y, z] = spec.flats[k]; put(b, RED, () => b.rect(N, -x1, -x0, y + 0.05, foot, z - 0.7));
    put(b, [116, 80, 63], () => { for (let v = Math.max(foot, -1) + 3; v < z - 1; v += 3) { b.rect(N, -x1, -x0, y + 0.07, v, v + 0.1); if (!grilles) b.rect(W, -y, -spec.flats[k][1], -x0 + 0.03, v, v + 0.1); } });
    if (grilles) { put(b, [150, 158, 164], () => { for (const c of [0.2, 0.62]) b.rect(N, -x1 + c * (x1 - x0), -x1 + (c + 0.16) * (x1 - x0), y + 0.1, DECK + 6.5, z - 1.2); }, MAT.louver); put(b, DARK, () => { for (let i = 0; i < 10; i++) b.rect(N, 45 + i * 6.7, 48.4 + i * 6.7, y + 0.1, DECK + 1.1, DECK + 4.6); }, MAT.louver); }
  }
}
/** A wall to 11th Street, of which no photograph in the sources shows anything: Arch Street's bays by rule, stone on granite, two tall windows
 *  over four narrow openings.   # heuristic */
function plain(b: Builder, d: number, y0: number, y1: number, top: number): void {
  const n = Math.max(1, Math.round((y1 - y0) / 9.2)), w = (y1 - y0) / n, hi = Math.min(16, top - 1.2);
  for (let k = 0; k < n; k++) {
    const s0 = y0 + k * w, s1 = s0 + w, m = (s0 + s1) / 2, g = near(E, m, d), t = Math.min(1, w / 9);
    put(b, STONE, () => { rowsWall(b, E, d, s0, s1, FOOT, 8.4, [[g + 1.0, g + 4.1], [g + 4.8, g + 5.8]], [-2.7, -0.9, 0.9, 2.7].map((s): [number, number, number] => [m + s * t - 0.5 * t, m + s * t + 0.5 * t, 1]), { bars: 1, depth: 0.4 }); rowsWall(b, E, d, s0, s1, 8.4, top - 0.4, [[9.1, hi]], [[m - 3 * t, m - 0.5 * t, 3], [m + 0.5 * t, m + 3 * t, 3]], { bars: 6, depth: 0.45 }); }, MAT.ashlar);
    put(b, GRANITE, () => b.box(E, s0, s1, d - 0.2, d + 0.1, FOOT, g + 0.9));
  }
  put(b, STONE2, () => { b.box(E, y0, y1, d, d + 0.12, 8.3, 8.65, { bottom: true }); b.box(E, y0, y1, d - 0.4, d + 0.15, top - 0.4, top, { bottom: true, back: true }); });
}
/** 11th Street: the walls by rule between the survey's six half-round piers. */
function eleventh(b: Builder): void {
  const e = spec.east, d = e.x - 0.2, y0 = HALL.y[0], y1 = HALL.y[1], cuts = [y0, ...[...e.piers].reverse(), y1];
  for (let i = 0; i + 1 < cuts.length; i++) plain(b, d, cuts[i] + (i ? 1.75 : 0), cuts[i + 1] - (i + 2 < cuts.length ? 1.75 : 0), e.top);
  put(b, STONE, () => { for (const y of e.piers) b.rect(E, y - 1.75, y + 1.75, d, FOOT, e.top); }, MAT.ashlar);
  put(b, STONE, () => { for (const y of e.piers) b.lathe(d - 0.3, y, [[1.75, FOOT], [1.75, e.pier - 0.5], [1.95, e.pier - 0.4], [1.95, e.pier], [0.01, e.pier]], 16); });
  put(b, ROOF, () => plate(b, HALL.x[7], y0, d, y1, e.top - 0.3), SHEET); put(b, STONE, () => { b.rect(S, HALL.x[7] - 3, d, -y0, 15, e.top - 0.1); b.rect(N, -d, -HALL.x[7], y1, 13, e.top - 0.1); }, MAT.ashlar);
  const [cx, cy, cz] = e.corner; flat(b, A.hall[3], cy, cx, y0, cz, FOOT, STONE, MAT.ashlar);
}

/** The hall's and the expansion's walls that meet the ways of 12th and 13th, closed down to the street behind the fronts. */
function inside(b: Builder): void {
  way(b, W13, spec.recess[1] + 0.1, RACE - 0.1, false); way(b, W12, A.hall[1] + 0.3, spec.deck.gate[2] - 0.1, true);
}

export const CONVENTION_NEAR: NearModel = {
  id: 'convention-center-near', place: spec.place as NearModel['place'], square: [-232, -111.5, 222, 98], roofs: 'convention-center', reach: 240, height: 48, stands: [-50, 60], near: 5000, make: 6500, extra: BRICK_SHADER,
  steps: b => [() => arch(b, 'show'), () => arch(b, 'hall'), () => { recess(b); bridge(b); inside(b); }, () => broad(b), () => top(b), () => race(b), () => { docks(b); eleventh(b); }],
  boxes: () => {
    const [bx, b0, b1, bz, bb] = spec.broad, q = spec.ballroom, u = UNDER + 0.3, i = 0.5;
    return [[HALL.x[0], HALL.y[0], HALL.x[7], HALL.y[1], HALL.valley - 0.3, u], [SHOW.x[0], SHOW.y[0], HALL.x[0], SHOW.y[1], 21.4, u], [A.show[0] + i, A.show[1] + i, spec.corners.show.roof - i, A.show[4], 17.4, u], [spec.corners.hall.roof + i, A.hall[1] + i, A.hall[3] - i, A.hall[4], 17.4, u],
      [q[0] + i, q[1] + i, q[2] - i, q[3] - i, q[4] - 0.4], [bx + i, b0, bb, b1, bz - 0.9], [spec.flats[1][0] + i, spec.flats[1][1] + i, spec.flats[1][2] - i, spec.flats[1][3], 30], [-204.8, 40, -194.5, 80.5, 29.8], [-211.5, 40.5, -204.8, 58, 29.8, 9], [spec.box[0] + 2, 39.2, -212.5, 65.2, 26.4], [-194.5, 66, -112, 80.5, 29.6], [-127, 44, -43, 75.5, 29.6, DECK + 0.3], [-186.7, 80.5, -113.5, 90.1, 23.6],
      [66.5, 44, 106.5, 73, 24, DECK + 0.2], [-29.5, 44, 66, 57, 13.6, DECK - 1], [107, 44, 174, 57, 13.6, DECK - 1], [174.5, 44, 186.5, 72.5, 20], [187.5, 44, 212.2, 90, 14.2], [spec.blocks[0][0] + i, -93.6, 71.5, -91, 16.4], [99.2, -93.6, spec.blocks[1][2] - i, -91, 16.4], [spec.bridge[0] + i, spec.bridge[3], spec.bridge[1] - i, -94, spec.bridge[2] - 0.4, 7.6], [-112, 76, 187, RACE - 2.8, DECK - 0.3, UNDER + 0.1], [spec.trellis[0] + 1, spec.trellis[1], bx, spec.trellis[2], spec.trellis[3] - 0.3, spec.trellis[3] - 1.0]];
  },
};
