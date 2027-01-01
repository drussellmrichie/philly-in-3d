/**
 * Arch Street United Methodist Church in detail (detail/near.ts): a Gothic Revival church of pale marble with a tower and a tall
 * stone spire at the corner of Broad and Arch Streets. The plan, roofs, tower, and spire are measured from the City's 2025 LiDAR
 * (arch_street_umc.json); the openings, buttresses, tracery, and parapets are read from photographs scaled to them, and are
 * illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './arch_street_umc.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { cross, slab } from '../detail/classic_parts';
import { gothic, head } from '../detail/gothic_parts';
import type { NearModel } from '../detail/near';
import { sides, string } from '../detail/order';

const [WX, EX, SY, NY, EV, RZ, RX] = spec.nave, [CY, CH, CE, CR, CX] = spec.cross, [TX, TY, TH, PZ, PIN] = spec.tower, [SH, TIP] = spec.spire, [BX, BY, BZ, BR] = spec.bay;
const STONE: RGB = [205, 202, 193], TRIM: RGB = [216, 213, 204], SLATE: RGB = [103, 94, 90], COPPER: RGB = [134, 172, 158], DARK: RGB = [52, 48, 46], DOOR: RGB = [74, 46, 38], STEP: RGB = [178, 176, 170];
const FOOT = -4, K = (RZ - EV) / ((EX + 0.3 - WX + 0.3) / 2), roofAt = (x: number) => RZ - Math.abs(x - RX) * K;
const S = face(0), E = face(90), N = face(180), W = face(270);
const stone = (b: Builder, g: () => void) => b.with({ color: STONE, mat: MAT.ashlar }, g), trim = (b: Builder, g: () => void, color = TRIM) => b.with({ color, mat: MAT.plain, ledge: [0, 0] }, g);
/** A lancet: its middle, width, sill, and point. Its sides are arcs struck from the far side's foot. */
const lancet = (c: number, w: number, z0: number, top: number, fill: Opening['fill'] = 'glass', depth = 0.45): Opening => ({ c, w, z0, z1: top - w * 0.87, rise: w * 0.87, depth, fill });

/** The line of a pointed arch `g` outside an opening, from foot to foot. */
function line(o: Opening, g: number, n = 7): P2[] {
  const h = o.w / 2, rise = o.rise ?? h, r = (h * h + rise * rise) / (2 * h), k = r - h, R = r + g, top = Math.acos(k / R), l = Array.from({ length: n + 1 }, (_, i): P2 => { const t = top * i / n; return [k - R * Math.cos(t), o.z1 + R * Math.sin(t)]; });
  return [[o.c - h - g, o.z0], ...l.map(([x, z]) => [o.c + x, z] as P2), ...l.slice(0, -1).reverse().map(([x, z]) => [o.c - x, z] as P2), [o.c + h + g, o.z0]];
}
/** Mouldings round a pointed opening, each step standing farther out. */
const mould = (b: Builder, f: Face, d: number, o: Opening, w: number, out: number, n = 1): void => trim(b, () => { for (let i = 0; i < n; i++) b.band(f, line(o, w * i / n), line(o, w * (i + 1) / n), d, d + out * (i + 1) / n); });
/** The hood over a lancet's head only. */
const hood = (b: Builder, f: Face, d: number, o: Opening, w = 0.2, out = 0.16): void => trim(b, () => b.band(f, line(o, 0.1).slice(1, -1), line(o, 0.1 + w).slice(1, -1), d, d + out));
const disc = (c: number, z: number, r: number, n = 10): P2[] => Array.from({ length: n }, (_, i) => [c + r * Math.cos(i * 2 * Math.PI / n), z + r * Math.sin(i * 2 * Math.PI / n)]);
const flat = (b: Builder, f: Face, d: number, ps: P2[]): void => b.poly(ps.map(([s, z]) => at(f, s, d, z)));
/** A thin bar of tracery through points on a face. */
const bar = (b: Builder, f: Face, d: number, ps: P2[], w = 0.13): void => { for (let i = 0; i + 1 < ps.length; i++) b.beam(at(f, ps[i][0], d, ps[i][1]), at(f, ps[i + 1][0], d, ps[i + 1][1]), w, 0.14, [f.dx, f.dy, 0]); };
/** A quatrefoil pierced through a wall, in a round moulding. */
function foil(b: Builder, f: Face, d: number, c: number, z: number, r: number): void {
  trim(b, () => { const a = disc(c, z, r, 16), o = disc(c, z, r * 1.25, 16); b.band(f, [...a, a[0]].reverse(), [...o, o[0]].reverse(), d, d + 0.14); });
  b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => { for (const [u, v] of [[0.42, 0], [-0.42, 0], [0, 0.42], [0, -0.42]]) flat(b, f, d + 0.03, disc(c + u * r, z + v * r, r * 0.44, 8)); });
}
/** A great window's tracery: `n` lights with pointed heads, and a wheel in the arch over them. */
function tracery(b: Builder, f: Face, d: number, o: Opening, n: number): void {
  const p = o.w / n, l = o.c - o.w / 2, zs = o.z1 - p * 0.4, r = o.w * 0.22, zc = o.z1 + (o.rise ?? 0) * 0.42;
  trim(b, () => {
    for (let i = 1; i < n; i++) bar(b, f, d, [[l + i * p, o.z0], [l + i * p, zs + p * 0.35]], 0.16);
    for (let i = 0; i < n; i++) bar(b, f, d, line({ c: l + (i + 0.5) * p, w: p - 0.1, z0: zs, z1: zs, rise: p * 0.8 }, 0, 3).slice(1, -1), 0.11);
    const w = disc(o.c, zc, r, 16); bar(b, f, d, [...w, w[0]], 0.17);
    for (let i = 0; i < 6; i++) { const a = (i + 0.5) * Math.PI / 3, e = disc(o.c + r * 0.56 * Math.cos(a), zc + r * 0.56 * Math.sin(a), r * 0.3, 7); bar(b, f, d, [...e, e[0]], 0.1); }
    for (const e of [-1, 1]) { const q = disc(o.c + e * o.w * 0.29, o.z1 + p * 0.62, p * 0.32, 8); bar(b, f, d, [...q, q[0]], 0.1); }
  });
}
/** A buttress against a face, in tiers of (top, out); each ends in a slope. */
function buttress(b: Builder, f: Face, s0: number, s1: number, d: number, tiers: P2[]): void {
  let z0 = FOOT;
  tiers.forEach(([z1, out], i) => {
    const n = tiers[i + 1]?.[1] ?? 0, z2 = z1 + (out - n) * 1.5;
    stone(b, () => b.box(f, s0, s1, d, d + out, z0, z1, { top: false }));
    trim(b, () => { b.poly([at(f, s0, d + out, z1), at(f, s1, d + out, z1), at(f, s1, d + n, z2), at(f, s0, d + n, z2)]); for (const s of [s0, s1]) b.poly(s === s1 ? [at(f, s, d + out, z1), at(f, s, d + n, z1), at(f, s, d + n, z2)] : [at(f, s, d + n, z1), at(f, s, d + out, z1), at(f, s, d + n, z2)]); });
    z0 = z1;
  });
}
/** A pinnacle: a square or eight-sided shaft with small gables, a pointed cap, and a knob. */
function pinnacle(b: Builder, x: number, y: number, h: number, z0: number, z1: number, n = 4): void {
  const zc = z0 + (z1 - z0) * 0.5, t = n === 8 ? Math.PI / 8 * 0 : 0;
  stone(b, () => b.stack(x, y, n, [[h, z0], [h, zc]], t));
  trim(b, () => { b.stack(x, y, n, [[h, zc - 0.16], [h * 1.2, zc - 0.08], [h * 1.2, zc + 0.06], [h * 0.86, zc + 0.14], [h * 0.12, z1 - 0.25], [h * 0.3, z1 - 0.16], [h * 0.3, z1 - 0.04], [0.01, z1]], t); if (h > 0.4) for (const { f, s0, s1, d } of sides(x - h, y - h, x + h, y + h)) { const m = (s0 + s1) / 2; b.extrude(f, [[m - h * 0.85, zc], [m + h * 0.85, zc], [m, zc + h * 1.9]], d - 0.3, d + 0.07); } });
}
/** A steep gable over a doorway: its coping with leaves on its back, and a pierced trefoil. */
function canopy(b: Builder, f: Face, d: number, c: number, half: number, z0: number, z1: number, out: number, under: Opening): void {
  const t = 0.34, k = t * (z1 - z0) / half, l = line(under, 0.5).slice(1, -1), roof = (s: number) => z1 - k - Math.abs(s - c) * (z1 - z0) / half;
  // the field between the arch and the coping
  stone(b, () => { for (let i = 0; i + 1 < l.length; i++) { const p = l[i], q = l[i + 1]; if (roof(p[0]) > p[1] && roof(q[0]) > q[1]) flat(b, f, d + out * 0.55, [p, q, [q[0], roof(q[0])], [p[0], roof(p[0])]]); } });
  trim(b, () => {
    b.band(f, [[c - half + t, z0], [c, z1 - k], [c + half - t, z0]], [[c - half, z0], [c, z1], [c + half, z0]], d, d + out);
    for (const e of [-1, 1]) for (let i = 1; i < 7; i++) { const s = c + e * half * i / 7, z = z1 - (z1 - z0) * i / 7; b.box(f, s - 0.09, s + 0.09, d + out * 0.3, d + out * 0.8, z, z + 0.24, { ti: 0.04, back: true }); }
    b.box(f, c - 0.1, c + 0.1, d + out * 0.3, d + out * 0.8, z1 - 0.1, z1 + 0.6, { back: true }); b.box(f, c - 0.24, c + 0.24, d + out * 0.35, d + out * 0.75, z1 + 0.25, z1 + 0.42, { back: true, bottom: true });
    for (const e of [-1, 1]) b.box(f, c + e * (half - 0.15) - 0.24, c + e * (half - 0.15) + 0.24, d, d + out + 0.06, z0 - 0.4, z0 + 0.05, { bottom: true });
  });
  const z = under.z1 + (under.rise ?? 0) + (z1 - k - under.z1 - (under.rise ?? 0)) * 0.42, r = (z1 - z0) * 0.055;
  b.with({ color: [122, 119, 113], mat: MAT.plain, ledge: [0, 0] }, () => { for (const [u, v] of [[0, 1], [-0.9, -0.5], [0.9, -0.5]]) flat(b, f, d + out * 0.55 + 0.03, disc(c + u * r, z + v * r, r * 0.85, 8)); });
}
/** A pair of doors at the back of a pointed doorway, and the steps before it, with four more for ground that falls away. */
function doors(b: Builder, f: Face, d: number, o: Opening, steps: number, out = 1.0, color = DOOR): void {
  const e = d - (o.depth ?? 0.45), ps = line(o, 0);
  b.with({ color, mat: MAT.plain, ao: 0.75, ledge: [0, 0] }, () => { flat(b, f, e + 0.02, ps.slice().reverse()); });
  b.with({ color: [color[0] * 0.6, color[1] * 0.6, color[2] * 0.6], mat: MAT.plain, ledge: [0, 0] }, () => { b.rect(f, o.c - 0.03, o.c + 0.03, e + 0.05, o.z0, o.z1); b.rect(f, o.c - o.w / 2, o.c + o.w / 2, e + 0.05, o.z1 - 0.12, o.z1); for (const t of [-0.25, 0.25]) for (const z of [0.3, 0.66]) b.band(f, [[o.c + (t - 0.16) * o.w, o.z0 + (o.z1 - o.z0) * (z - 0.13)], [o.c + (t - 0.16) * o.w, o.z0 + (o.z1 - o.z0) * (z + 0.13)], [o.c + (t + 0.16) * o.w, o.z0 + (o.z1 - o.z0) * (z + 0.13)], [o.c + (t + 0.16) * o.w, o.z0 + (o.z1 - o.z0) * (z - 0.13)]], [[o.c + (t - 0.19) * o.w, o.z0 + (o.z1 - o.z0) * (z - 0.15)], [o.c + (t - 0.19) * o.w, o.z0 + (o.z1 - o.z0) * (z + 0.15)], [o.c + (t + 0.19) * o.w, o.z0 + (o.z1 - o.z0) * (z + 0.15)], [o.c + (t + 0.19) * o.w, o.z0 + (o.z1 - o.z0) * (z - 0.15)]], e + 0.03, e + 0.07); });
  trim(b, () => { const h = o.z0 / steps; for (let i = 0; i < steps + 4; i++) b.box(f, o.c - o.w / 2 - 0.5 - i * 0.12, o.c + o.w / 2 + 0.5 + i * 0.12, e, d + out + i * 0.32, i === steps + 3 ? FOOT : o.z0 - (i + 1) * h, o.z0 - i * h); }, STEP);
}
/** A wall under a gable, its great window cut through the line of the eaves. */
function gableWall(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, top: (s: number) => number, o: Opening, peak: number): void {
  const l = o.c - o.w / 2, r = o.c + o.w / 2, e = d - (o.depth ?? 0.6), h = head(o, 7), up = (a: number, c: number, za: number, zc: number) => { const cut = a < peak && c > peak ? [a, peak, c] : [a, c]; for (let i = 0; i + 1 < cut.length; i++) flat(b, f, d, [[cut[i], i ? zc : za], [cut[i + 1], zc], [cut[i + 1], top(cut[i + 1])], [cut[i], top(cut[i])]]); };
  stone(b, () => { up(s0, l, z0, z0); up(r, s1, z0, z0); b.rect(f, l, r, d, z0, o.z0); for (let i = 0; i + 1 < h.length; i++) flat(b, f, d, [h[i], h[i + 1], [h[i + 1][0], top(h[i + 1][0])], [h[i][0], top(h[i][0])]]); });
  trim(b, () => b.with({ ao: 0.7 }, () => { const p: P2[] = [[l, o.z0], ...h, [r, o.z0], [l, o.z0]]; for (let i = 0; i + 1 < p.length; i++) b.poly([at(f, p[i][0], e, p[i][1]), at(f, p[i + 1][0], e, p[i + 1][1]), at(f, p[i + 1][0], d, p[i + 1][1]), at(f, p[i][0], d, p[i][1])]); }), STONE);
  const ps: P2[] = [[l, o.z0], [r, o.z0], ...h.slice().reverse()];
  b.with({ mat: MAT.dark, color: [54, 58, 66], ledge: [0, 0] }, () => b.poly(ps.map(p => at(f, p[0], e, p[1])), ps.map(p => [p[0] - o.c, p[1] - o.z0] as P2)));
}
/** The coping on a gable, from (s, z) to its peak and down. */
const coping = (b: Builder, f: Face, d: number, ps: P2[], t: number, color = TRIM, deep = 0.6): void => trim(b, () => b.band(f, ps.map(([s, z]) => [s, z - t] as P2), ps, d - deep, d + 0.16), color);

/** The nave: five tall lancets to Broad Street between buttresses, the roof with its triangular vents, and the plain east wall. */
function nave(b: Builder): void {
  const d = -WX, south = CY + CH, north = TY - TH, bays = [8.2, 3.9, -0.4, -4.7, -9.0], ops = bays.map(y => lancet(-y, 1.5, 2.3, 7.9));
  b.with({ ledge: [EV - 0.2, 0.4] }, () => stone(b, () => gothic(b, W, d, -north - 0.5, -south, 1.2, EV, ops))); ops.forEach(o => { hood(b, W, d, o); trim(b, () => { bar(b, W, d - 0.42, [[o.c, o.z0], [o.c, o.z1 + 0.5]], 0.1); b.box(W, o.c - 0.95, o.c + 0.95, d - 0.1, d + 0.14, o.z0 - 0.22, o.z0, { bottom: true, ti: 0.06 }); }); });
  stone(b, () => b.box(W, -north - 0.5, -south, d - 0.5, d + 0.14, FOOT, 1.2, { ti: 0.1 }));
  for (const y of [6.05, 1.75, -2.55, -6.85, -11.2]) buttress(b, W, -y - 0.36, -y + 0.36, d, [[3.2, 1.0], [7.2, 0.72]]);
  trim(b, () => { b.box(W, -north - 0.5, -south, d - 0.3, d + 0.24, EV - 0.42, EV - 0.12, { bottom: true }); });
  stone(b, () => { b.rect(E, SY, NY, EX, FOOT, EV + 0.2); b.rect(W, CH - CY - 0.1, -SY, d, FOOT, EV); });
  const x0 = WX - 0.42, x1 = EX + 0.15, y0 = SY + 0.15, y1 = NY - 0.3, ridge: [P3, P3] = [[RX, y0, RZ], [RX, y1, RZ]];
  b.with({ color: SLATE, mat: MAT.slate, ledge: [0, 0] }, () => { slab(b, [[x0, y0, roofAt(x0)], [x0, y1, roofAt(x0)], ridge[1], ridge[0]]); slab(b, [[x1, y0, roofAt(x1)], [x1, y1, roofAt(x1)], ridge[1], ridge[0]]); });
  b.with({ color: [92, 98, 96], mat: MAT.plain, ledge: [0, 0] }, () => b.box(W, -y1, -y0, -x0 - 0.3, -x0 + 0.05, roofAt(x0) - 0.14, roofAt(x0) + 0.06, { bottom: true }));
  b.with({ color: COPPER, mat: MAT.plain, ledge: [0, 0] }, () => b.beam(ridge[0], ridge[1], 0.42, 0.12, [0, 0, 1]));
  stone(b, () => b.box(S, RX - 0.45, RX + 0.45, 10.8, 11.7, RZ - 0.8, RZ + 1.3, { back: true }));
  // the triangular vents, three to a slope
  for (const [f, sx] of [[W, -1], [E, 1]] as [Face, number][]) for (const y of [8.7, -0.9, -10.6]) {
    const s = sx * y, z = 16.0, d1 = sx * (RX + sx * (RZ - z) / K), h = 1.7, back = d1 - h / K, a = at(f, s - 0.85, d1, z), c = at(f, s + 0.85, d1, z), p = at(f, s, d1 - 0.1, z + h), q = at(f, s, back, z + h);
    b.with({ color: [176, 176, 170], mat: MAT.louver, ledge: [0, 0] }, () => b.poly([a, c, p], [[0, 0], [1.7, 0], [0.85, h]])); b.with({ color: SLATE, mat: MAT.slate, ledge: [0, 0] }, () => { b.poly([c, q, p]); b.poly([a, p, q]); });
    trim(b, () => { b.beam(a, p, 0.14, 0.1, [f.dx, f.dy, 0]); b.beam(p, c, 0.14, 0.1, [f.dx, f.dy, 0]); }, [168, 170, 164]);
  }
}
/** The two gables across the nave near its south end: the west one has a great window over three doors. */
function crossing(b: Builder): void {
  const d = -CX, m = -CY, top = (s: number) => CR + 0.35 - Math.abs(s - m) * (CR - CE) / CH, o: Opening = { c: m, w: 3.4, z0: 6.0, z1: 10.6, rise: 3.2, depth: 0.6 };
  const mid = lancet(m, 1.7, 0.6, 4.6, 'open', 0.8), low = [m - 3.1, m + 3.1].map(c => lancet(c, 1.25, 0.6, 3.6, 'open', 0.6));
  stone(b, () => gothic(b, W, d, m - CH, m + CH, FOOT, 5.0, [low[0], mid, low[1]].map(q => ({ ...q }))));
  gableWall(b, W, d, m - CH, m + CH, 5.0, top, o, m); mould(b, W, d, o, 0.5, 0.2, 2); tracery(b, W, d - 0.55, o, 4); foil(b, W, d, m, 15.7, 0.5);
  for (const q of low) { doors(b, W, d, q, 2, 0.3); hood(b, W, d, q); }
  doors(b, W, d, mid, 2, 0.5); mould(b, W, d, mid, 0.45, 0.45, 2); canopy(b, W, d, m, 1.75, 3.2, 7.4, 0.6, mid);
  for (const s of [m - CH, m + CH - 0.9]) buttress(b, W, s, s + 0.9, d, [[2.6, 0.75], [6.6, 0.5]]);
  for (const c of [m - 2.9, m + 2.9]) { const q = lancet(c, 0.42, 6.6, 9.2); b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => flat(b, W, d + 0.03, line(q, 0, 3).slice().reverse())); mould(b, W, d, q, 0.14, 0.08); }
  coping(b, W, d, [[m - CH - 0.15, top(m - CH - 0.15)], [m, top(m)], [m + CH + 0.15, top(m + CH + 0.15)]], 0.4);
  const back = RX - (RZ - CE) / K, meet = RX - (RZ - CR) / K;
  stone(b, () => { for (const [f, k] of [[S, 1], [N, -1]] as [Face, number][]) { const q = -k * CY + CH, a = k > 0 ? CX : -WX, c = k > 0 ? WX : -CX; b.rect(f, a, c, q, FOOT, CE + 0.1); } });
  const run = (x: number, bx: number, mx: number) => {
    b.with({ color: SLATE, mat: MAT.slate, ledge: [0, 0] }, () => { for (const e of [-1, 1]) slab(b, [[x, CY + e * (CH + 0.15), CE - 0.1], [bx, CY + e * (CH + 0.15), CE - 0.1], [mx, CY, CR], [x, CY, CR]]); });
    b.with({ color: COPPER, mat: MAT.plain, ledge: [0, 0] }, () => { b.beam([x, CY, CR], [mx, CY, CR], 0.36, 0.1, [0, 0, 1]); for (const e of [-1, 1]) b.beam([bx, CY + e * CH, CE], [mx, CY, CR], 0.4, 0.1, [0, 0, 1]); });
  };
  run(CX + 0.4, back, meet); run(EX - 0.1, 2 * RX - back, 2 * RX - meet);
  stone(b, () => flat(b, E, EX, [[CY - CH, EV], [CY + CH, EV], [CY + CH, CE], [CY, CR + 0.2], [CY - CH, CE]]));
}
/** The south gable, close to the Masonic Temple: rubble, copper on its edges, and a few plain windows. */
function south(b: Builder): void {
  const d = -SY, o = lancet(RX, 2.6, 11.2, 17.4), top = (s: number) => roofAt(s) + 0.35, row = [-9.3, -5.3, 2.5, 6.3];
  stone(b, () => { b.wall(S, d, WX, EX, FOOT, 4.4, row.map(c => ({ c, w: 1.3, z0: 1.4, z1: 3.4, depth: 0.3, fill: 'glass' as const }))); gothic(b, S, d, WX, EX, 4.4, 9.4, row.map(c => lancet(c, 1.2, 5.4, 8.8))); });
  row.forEach(c => hood(b, S, d, lancet(c, 1.2, 5.4, 8.8)));
  gableWall(b, S, d, WX, EX, 9.4, top, o, RX); mould(b, S, d, o, 0.36, 0.14); tracery(b, S, d - 0.42, o, 3);
  coping(b, S, d, [[WX - 0.4, top(WX - 0.4)], [RX, top(RX)], [EX, top(EX)]], 0.24, COPPER, 0.22);
}
/** The front to Arch Street: the nave's gable with its great window, the door under it, and the lower bay at the east corner. */
function north(b: Builder): void {
  const d = NY, a = -BX, c = -TX - TH, m = -RX, top = (s: number) => roofAt(-s) + 0.4, o: Opening = { c: m + 0.1, w: 5.0, z0: 7.7, z1: 12.7, rise: 4.4, depth: 0.7 }, door = lancet(m + 0.1, 2.0, 0.8, 5.0, 'open', 1.0);
  stone(b, () => gothic(b, N, d, a, c, FOOT, 7.0, [door])); gableWall(b, N, d, a, c, 7.0, top, o, m);
  mould(b, N, d, o, 0.7, 0.3, 3); tracery(b, N, d - 0.65, o, 5); foil(b, N, d, m, 20.3, 0.72);
  mould(b, N, d, door, 0.75, 0.5, 3); doors(b, N, d, door, 4, 0.5); canopy(b, N, d, door.c, 2.1, 3.4, 7.3, 0.6, door);
  trim(b, () => b.box(N, a, c, d - 0.1, d + 0.2, 7.3, 7.55, { bottom: true }));
  coping(b, N, d, [[a, top(a)], [m, top(m)], [c, top(c)]], 0.45);
  // the little gabled turret at the peak
  stone(b, () => { for (const e of [-1, 1]) b.box(N, m + e * 0.38 - 0.14, m + e * 0.38 + 0.14, d - 0.5, d + 0.1, RZ, RZ + 1.7, { back: true }); });
  trim(b, () => { b.box(N, m - 0.62, m + 0.62, d - 0.6, d + 0.2, RZ - 0.1, RZ + 0.4, { back: true, bottom: true }); b.extrude(N, [[m - 0.66, RZ + 1.6], [m + 0.66, RZ + 1.6], [m, RZ + 2.7]], d - 0.6, d + 0.2); b.poly([at(N, m + 0.66, d - 0.6, RZ + 1.6), at(N, m - 0.66, d - 0.6, RZ + 1.6), at(N, m, d - 0.6, RZ + 2.7)]); });
  // the bay
  const p = (BX + EX) / 2, h = (EX - BX) / 2, q = -p, ops = [lancet(q - 0.75, 0.95, 8.4, 12.6), lancet(q + 0.75, 0.95, 8.4, 12.6)], lower = [lancet(q, 1.4, 1.6, 5.6)];
  b.with({ ledge: [BZ - 0.4, 0.2] }, () => stone(b, () => { gothic(b, N, d + 0.15, q - h, q + h, FOOT, 7.0, lower); gothic(b, N, d + 0.15, q - h, q + h, 7.0, BZ, ops); }));
  for (const w of [...ops, ...lower]) hood(b, N, d + 0.15, w);
  trim(b, () => { b.box(N, q - h, q + h, d, d + 0.35, 7.0, 7.25, { bottom: true }); b.box(N, q - h, q + h, d - 0.4, d + 0.35, 13.9, 14.15, { bottom: true }); b.box(N, q - h, q + h, d - 0.4, d + 0.35, BZ - 0.35, BZ, { bottom: true, back: true }); });
  b.with({ color: [150, 147, 140], mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < 6; i++) { const w = lancet(q - h + (i + 0.5) * h / 3, 0.5, 14.5, 15.7); flat(b, N, d + 0.18, line(w, 0, 3).slice().reverse()); } });
  stone(b, () => b.extrude(N, [[q - 1.7, BZ], [q + 1.7, BZ], [q, BR + 0.2]], d - 0.4, d + 0.15)); coping(b, N, d + 0.15, [[q - 1.85, BZ], [q, BR + 0.5], [q + 1.85, BZ]], 0.4); foil(b, N, d + 0.15, q, BZ + 1.05, 0.34);
  stone(b, () => { b.rect(E, BY, NY + 0.15, EX, EV, BZ); b.rect(S, BX, EX, -BY, roofAt(EX), BZ); b.rect(W, -NY, -BY, -BX, roofAt(BX) - 1, BZ + 0.4); b.rect(W, -NY - 0.15, -NY, -BX, FOOT, BZ); b.rect(E, NY - 0.5, NY + 0.15, EX, FOOT, BZ); });
  b.with({ color: SLATE, mat: MAT.slate, ledge: [0, 0] }, () => { const z = BZ - 0.05, r: P3[] = [[p, NY - 0.3, BR], [p, BY + 2.2, BR]]; slab(b, [[BX, BY, z], [BX, NY - 0.3, z], r[0], r[1]]); slab(b, [[EX, NY - 0.3, z], [EX, BY, z], r[1], r[0]]); slab(b, [[BX, BY, z], [EX, BY, z], r[1]]); });
  for (const s of [q - h + 0.45, q + h - 0.45]) { buttress(b, N, s - 0.45, s + 0.45, d + 0.15, [[6.4, 1.0], [12.4, 0.6]]); const [x, y] = at(N, s, d - 0.2, 0); pinnacle(b, x, y, 0.42, BZ - 1.2, BR + 1.6); }
}

/** The tower: a gabled doorway on each street, a pair of lancets, five louvred ones over them, and the pierced parapet. */
function tower(b: Builder): void {
  const h = TH - 0.3, w = 1.5, box = sides(TX - h, TY - h, TX + h, TY + h), open = lancet(0, 2.3, 1.0, 6.5, 'open', 1.3);
  for (const { f, s0, s1, d } of box) {
    const c = (s0 + s1) / 2, street = f === W || f === N || Math.abs(f.dx + 1) < 0.01 || Math.abs(f.dy - 1) < 0.01, z = street ? FOOT : EV - 1, o = { ...open, c };
    const two = [-0.95, 0.95].map(e => lancet(c + e, 1.15, 13.9, 19.0)), five = [-2, -1, 0, 1, 2].map(e => lancet(c + e * 0.86, 0.62, 22.9, 27.2, 'louver', 0.4));
    b.with({ ledge: [28.3, 0.25] }, () => stone(b, () => { gothic(b, f, d, s0, s1, z, 12.6, street ? [o] : []); gothic(b, f, d, s0, s1, 12.6, 21.4, street ? two : []); gothic(b, f, d, s0, s1, 21.4, 29.2, five); }));
    if (street) {
      two.forEach(q => { mould(b, f, d, q, 0.26, 0.2, 2); }); mould(b, f, d, o, 0.85, 0.55, 3); doors(b, f, d, o, 5, 0.55); canopy(b, f, d, c, 2.75, 4.0, 11.4, 0.7, o);
      trim(b, () => { for (const e of [-1, 1]) for (const k of [0, 1]) { const [x, y] = at(f, c + e * (1.28 + k * 0.28), d + 0.3 + k * 0.16, 0); b.lathe(x, y, [[0.15, o.z0], [0.1, o.z0 + 0.25], [0.1, o.z1 - 0.35], [0.17, o.z1]], 6); } });
      trim(b, () => b.box(f, c - 1.75, c + 1.75, d - 0.1, d + 0.2, 13.55, 13.85, { bottom: true, ti: 0.05 }));
    }
    five.forEach(q => hood(b, f, d, q, 0.1, 0.1)); trim(b, () => { b.box(f, c - 2.2, c + 2.2, d - 0.1, d + 0.16, 22.6, 22.85, { bottom: true, ti: 0.05 }); });
    // the row of small blind arches under the louvres
    b.with({ color: [158, 155, 147], mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < 6; i++) flat(b, f, d + 0.03, line(lancet(c - 1.95 + i * 0.78, 0.46, 21.55, 22.35), 0, 3).slice().reverse()); });
    // the parapet, pierced with a row of triangles
    const p = d + 0.3, q0 = c - h - 0.3, n = 6, l = (2 * h + 0.6) / n; trim(b, () => { b.box(f, q0, q0 + 2 * h + 0.6, p - 0.35, p, 29.2, 29.75, { back: true, bottom: true }); b.box(f, q0, q0 + 2 * h + 0.6, p - 0.35, p + 0.04, PZ - 0.34, PZ, { back: true, bottom: true }); for (let i = 0; i < n; i++) for (const [a, e] of [[0, 0.5], [0.5, 1]]) b.beam(at(f, q0 + (i + a) * l, p - 0.3, a ? PZ - 0.34 : 29.75), at(f, q0 + (i + e) * l, p - 0.3, a ? 29.75 : PZ - 0.34), 0.2, 0.26, [f.dx, f.dy, 0]); });
    // the corner buttresses on this face, in four tiers; those over the roofs start there
    for (const e of [-1, 1]) buttress(b, f, c + e * (h - w / 2 + 0.02) - w / 2, c + e * (h - w / 2 + 0.02) + w / 2, d, street ? [[4.6, 1.25], [11.6, 0.95], [20.4, 0.6], [28.4, 0.3]] : [[20.4, 0.42], [28.4, 0.3]]);
  }
  const ring = (z: number): void => { const o = TH + 0.02; b.with({ color: TRIM, mat: MAT.plain }, () => b.sweep([[TX - o, TY - o], [TX + o, TY - o], [TX + o, TY + o], [TX - o, TY + o]], true, string(z, 0.3, 0.16))); };
  ring(12.5); ring(20.9); ring(28.9);
  // the pinnacles half way up the corner on the street, and the four at the parapet
  for (const [f, s] of [[W, -TY - h + 0.75], [W, -TY + h - 0.75], [N, -TX - h + 0.75], [N, -TX + h - 0.75]] as [Face, number][]) { const [x, y] = at(f, s, (f === W ? -TX : TY) + h + 0.62, 0); pinnacle(b, x, y, 0.36, 12.8, 18.6); }
  for (const ex of [-1, 1]) for (const ey of [-1, 1]) pinnacle(b, TX + ex * (TH - 0.5), TY + ey * (TH - 0.5), 0.72, 28.6, PIN, 8);
  b.with({ color: [150, 148, 142], mat: MAT.roof }, () => b.poly([[TX - h, TY - h, 29.3], [TX + h, TY - h, 29.3], [TX + h, TY + h, 29.3], [TX - h, TY + h, 29.3]]));
}
/** The spire: eight sides, a gabled opening on each of four, pierced lozenges half way up, and a cross. */
function spire(b: Builder): void {
  const z0 = 29.3, k = SH / (TIP - z0), at0 = (z: number) => (TIP - z) * k;
  stone(b, () => b.stack(TX, TY, 8, [[SH, z0], [at0(TIP - 1.6), TIP - 1.6]]));
  trim(b, () => { for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4, c = 1 / Math.cos(Math.PI / 8), p = (z: number): P3 => [TX + at0(z) * c * Math.cos(a), TY + at0(z) * c * Math.sin(a), z]; b.beam(p(z0), p(TIP - 1.6), 0.13, 0.06, [Math.cos(a), Math.sin(a), 0]); } b.lathe(TX, TY, [[at0(TIP - 1.6), TIP - 1.6], [0.34, TIP - 1.5], [0.34, TIP - 1.25], [0.18, TIP - 1.1], [0.3, TIP - 0.6], [0.12, TIP - 0.2]], 8); cross(b, face(270, TX, TY), 0, 0, TIP - 0.3, TIP + 1.3, 0.5, 0.1); });
  for (let i = 0; i < 4; i++) {
    const f = face(i * 90, TX, TY), d = at0(31.5) + 0.12, o = lancet(0, 1.15, 32.6, 36.6);
    stone(b, () => b.extrude(f, [[-1.02, z0], [1.02, z0], [1.02, 36.2], [0, 40.2], [-1.02, 36.2]], 0.8, d)); b.with({ color: DARK, mat: MAT.louver, ledge: [0, 0] }, () => flat(b, f, d + 0.03, line(o, 0).slice().reverse())); mould(b, f, d, o, 0.24, 0.16);
    trim(b, () => { b.band(f, [[-1.0, 36.0], [0, 39.5], [1.0, 36.0]], [[-1.24, 36.0], [0, 40.6], [1.24, 36.0]], d - 0.5, d + 0.24); for (const e of [-1, 1]) for (let j = 1; j < 6; j++) b.box(f, e * 1.2 * j / 6 - 0.08, e * 1.2 * j / 6 + 0.08, d - 0.1, d + 0.16, 40.55 - 4.5 * j / 6, 40.85 - 4.5 * j / 6, { back: true }); b.box(f, -0.08, 0.08, d - 0.1, d + 0.1, 40.4, 41.3, { back: true }); b.box(f, -0.9, 0.9, d, d + 0.14, 32.3, 32.55, { bottom: true }); });
    b.with({ color: [84, 82, 78], mat: MAT.plain, ledge: [0, 0] }, () => { for (const [s, z] of [[0, 44.2], [-0.3, 45.3], [0.3, 45.3], [0, 46.3], [-0.24, 47.3], [0.24, 47.3], [0, 48.3], [0, 55]]) flat(b, f, at0(z - 0.2) + 0.03, disc(s, z, 0.17, 6)); });
    trim(b, () => bar(b, f, at0(46.3) + 0.02, [[0, 43.4], [-0.62, 46.2], [0, 49.2], [0.62, 46.2], [0, 43.4]].map(([s, z]) => [s, z] as P2), 0.09));
    // the arched braces from the pinnacles
    const a = (i + 0.5) * Math.PI / 2, r = Math.SQRT2 * (TH - 0.5), q = (u: number, z: number): P3 => [TX + u * Math.cos(a), TY + u * Math.sin(a), z]; trim(b, () => { const l = [q(r - 0.5, 32.2), q(r - 1.0, 33.4), q(r - 1.6, 34.3), q(at0(35), 35)]; for (let j = 0; j < 3; j++) b.beam(l[j], l[j + 1], 0.26, 0.3, [Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0.8]); });
  }
}

export const ARCH_STREET_NEAR: NearModel = {
  id: 'arch-street-umc-near', place: spec.place as NearModel['place'], square: [-16, -26, 11, 21], reach: 46, height: 68, stands: [WX - 2, 0], near: 4000, make: 5000, over: 5,
  within: (x, y, h) => [Math.max(WX + 0.6, Math.min(EX - 0.6, x)), Math.max(SY + 0.6, Math.min(NY - 0.6, y)), Math.min(h, EV - 0.8)],
  steps: b => [() => nave(b), () => crossing(b), () => south(b), () => north(b), () => tower(b), () => spire(b)],
  boxes: () => [
    [WX + 0.1, SY + 0.1, EX - 0.1, NY - 0.1, EV - 0.2], ...[0, 1, 2, 3].map(i => { const z = EV + (i + 1) * (RZ - EV) / 4 - 1.2, h = (RZ - z) / K - 0.3; return [RX - h, SY + 0.3, RX + h, NY - 0.4, z]; }),
    [CX + 0.1, CY - CH + 0.1, WX + 1, CY + CH - 0.1, CE - 0.3], [CX + 0.1, CY - 2.4, -5, CY + 2.4, CR - 3.6], [BX + 0.1, BY + 0.1, EX - 0.1, NY, BZ - 0.2],
    [TX - TH + 0.35, TY - TH + 0.35, TX + TH - 0.35, TY + TH - 0.35, 29.2],
    ...[[29.3, 36], [36, 43], [43, 50], [50, 57], [57, 63]].map(([a, c]) => { const h = (TIP - c) * SH / (TIP - 29.3) * 0.92; return [TX - h, TY - h, TX + h, TY + h, c, a]; }),
  ],
};
