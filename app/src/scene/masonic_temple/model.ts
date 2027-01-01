/**
 * The Masonic Temple in detail (detail/near.ts): the granite hall beside City Hall with its tall corner tower and pinnacles,
 * the eight-sided north tower, the round-arched portal and great window on Broad Street, and the gabled fronts on Filbert,
 * Cuthbert, and Juniper Streets. The plan and every height over the eaves are the City's 2025 LiDAR (masonic_temple.json);
 * the bays along the walls are read from the measured plan (HABS PA,51-PHILA,742-, sheet 3); the openings' shapes and the storeys
 * between the measured heights are by eye from photographs (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './masonic_temple.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, run, string } from '../detail/order';

const { eaves: E, ridge: R, tower: T, north: N, porch: P, attic: A } = spec;
const GRANITE: RGB = [186, 180, 166], TRIM: RGB = [202, 196, 182], ROOF: RGB = [164, 180, 174], DARK: RGB = [58, 58, 56], FRAME: RGB = [214, 212, 204], WOOD: RGB = [92, 66, 48], FOOT = -2.5;
const wallOf = (b: Builder, g: () => void) => b.with({ color: GRANITE, mat: MAT.ashlar }, g), trim = (b: Builder, g: () => void) => b.with({ color: TRIM, mat: MAT.plain }, g);

// ---- the outline, counter-clockwise from the main tower's north turret: one ring for the walls and for the courses round them
const H = 1.75, K = 1.02, WS = -22.0, WN = 20.2, WE = 56.0, WW = -14.3, PIER = 0.6;
const piers = (xs: number[], y: number, out: number, along: (s: number, d: number) => P2, h = 0.75): P2[] => xs.flatMap(x => [along(x - h, y), along(x - h, y + out), along(x + h, y + out), along(x + h, y)]);
const south = (s: number, d: number): P2 => [s, -d], east = (s: number, d: number): P2 => [d, s], north = (s: number, d: number): P2 => [-s, d], west = (s: number, d: number): P2 => [-d, -s];
const [[tx0, ty0], [tx1, ty1]] = T.turrets, tw = tx0 - H + 0.5, ts = ty0 - H + 0.5, g = H - K;
const [nx, ny] = N.at, nh = N.half, nk = 1.6;
const RING: P2[] = [
  [WW, ty1 + H], [tx0 - g, ty1 + H], [tx0 - H, ty1 + g], [tx0 - H, ty1 - g], [tw, ty1 - g - 0.5], [tw, ty0 + g + 0.5], [tx0 - H, ty0 + g], [tx0 - H, ty0 - g], [tx0 - g, ty0 - H], [tx0 + g, ty0 - H], [tx0 + g + 0.5, ts],
  [tx1 - g - 0.5, ts], [tx1 - g, ty0 - H], [tx1 + g, ty0 - H], [tx1 + H, ty0 - g], [tx1 + H, WS],
  ...piers([2.0, 6.8, 12.5], -WS, PIER, south),
  [17.75, WS], [17.75, WS - 2], [19.25, WS - 2], [19.25, WS - 1.3], ...piers([24.5, 32.0], -WS + 1.3, 0.7, south, 0.95), [37.25, WS - 1.3], [37.25, WS - 2], [38.75, WS - 2], [38.75, WS],
  ...piers([43.3, 49.3], -WS, PIER, south), [54.2, WS], [54.2, WS - 0.8], [WE + 0.7, WS - 0.8], [WE + 0.7, -20.3], [WE, -20.3],
  ...piers([-14.4], WE, PIER, east), [WE, -8.6], [WE + 0.9, -8.6], [WE + 0.9, -6.2], [WE + 0.4, -6.2], [WE + 0.4, 4.1], [WE + 0.9, 4.1], [WE + 0.9, 6.5], [WE, 6.5], ...piers([12.6], WE, PIER, east), [WE, 18.6], [WE + 0.6, 18.6], [WE + 0.6, WN + 0.7], [54.4, WN + 0.7], [54.4, WN],
  ...piers([-49.3, -42.5, -35.5, -29.5, -24.1], WN, PIER, north), [20.6, WN], [20.6, WN + 1.3], [18.7, WN + 1.3], [18.7, WN + 0.8], [12.2, WN + 0.8], [12.2, WN + 1.3], [10.3, WN + 1.3], [10.3, WN], ...piers([-6.0, -1.0, 4.2], WN, PIER, north),
  [nx + nh, WN], [nx + nh, ny + nh - nk], [nx + nh - nk, ny + nh], [nx - nh + nk, ny + nh], [nx - nh, ny + nh - nk], [nx - nh, ny - nh + nk], [WW, ny - nh + nk - (WW - nx + nh)],
  [WW, 7.6], [WW - 1.6, 7.6], [WW - 1.6, 5.7], [WW - 1, 5.7], [WW - 1, -7.5], [WW - 1.6, -7.5], [WW - 1.6, -9.4], [WW, -9.4],
];
/** The stretch of wall a spot on the outline lies in, and how far along it. */
function spot(x: number, y: number): { i: number; c: number } {
  let best = { i: 0, c: 0 }, m = 9;
  RING.forEach((p, i) => {
    const q = RING[(i + 1) % RING.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]), u = [(q[0] - p[0]) / l, (q[1] - p[1]) / l], c = (x - p[0]) * u[0] + (y - p[1]) * u[1], d = Math.abs((x - p[0]) * u[1] - (y - p[1]) * u[0]);
    if (c > 0.4 && c < l - 0.4 && d < m) { m = d; best = { i, c }; }
  });
  return best;
}

const ringOf = (o: Opening, t: number, foot: number, n = 8): P2[] => [[o.c - o.w / 2 - t, foot], ...arcPoints(o, n, t), [o.c + o.w / 2 + t, foot]];
/** A ring of white tracery in a window's head, with short spokes. */
function tracery(b: Builder, f: Face, d: number, c: number, z: number, r: number, t: number): void {
  const n = r > 0.6 ? 16 : 10, p = (k: number, i: number): P3 => at(f, c - k * Math.cos(i * 2 * Math.PI / n), d + 0.08, z + k * Math.sin(i * 2 * Math.PI / n));   // flat: it is a few centimetres thick
  for (let i = 0; i < n; i++) b.poly([p(r, i), p(r, i + 1), p(r + t, i + 1), p(r + t, i)]);
  for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3, u = -Math.sin(a) * t * 0.45, w = Math.cos(a) * t * 0.45, q = (m: number, e: number): P3 => at(f, c + r * m * Math.cos(a) + e * u, d + 0.08, z + r * m * Math.sin(a) + e * w); b.poly([q(0.35, -1), q(1, -1), q(1, 1), q(0.35, 1)]); }
}
/** A round-arched window: a plain stone arch on impost blocks, slim shafts, white sashes, and a pierced head. */
function arched(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, t = 0.42): Opening {
  const o = window(b, f, d, c, w, z0, z1, { rise: w / 2, lights: 2, bars: 4, depth: 0.42, frame: FRAME, sill: TRIM });
  trim(b, () => {
    b.band(f, arcPoints(o, 8), arcPoints(o, 8, t), d, d + 0.1);
    for (const e of [-1, 1]) { b.box(f, c + e * (w / 2 + t / 2) - t / 2 - 0.05, c + e * (w / 2 + t / 2) + t / 2 + 0.05, d, d + 0.17, z1 - 0.26, z1 + 0.02, { bottom: true }); const [x, y] = at(f, c + e * (w / 2 - 0.08), d - 0.1, 0); b.lathe(x, y, [[0.08, z0], [0.07, z1 - 0.2], [0.13, z1 - 0.05]], 4); }
  });
  b.with({ color: FRAME, mat: MAT.plain }, () => { b.box(f, c - w / 2, c + w / 2, d - 0.42, d - 0.3, z1 - 0.12, z1 + 0.04, { bottom: true }); tracery(b, f, d - 0.42, c, z1 + w * 0.2, w * 0.2, w * 0.05); });
  return o;
}
/** Small arched lights side by side, a shaft between each two, on a shared sill. */
function lights(b: Builder, f: Face, d: number, c: number, n: number, w: number, z0: number, z1: number, gap = 0.34, fill: Opening['fill'] = 'glass'): Opening[] {
  const p = w + gap, ops = Array.from({ length: n }, (_, i): Opening => ({ c: c + (i - (n - 1) / 2) * p, w, z0, z1, rise: w / 2, depth: 0.3, fill }));
  trim(b, () => {
    for (const o of ops) b.band(f, arcPoints(o, 5), arcPoints(o, 5, gap * 0.5), d, d + 0.1);
    for (let i = 0; i <= n; i++) { const [x, y] = at(f, c + (i - n / 2) * p, d + 0.04, 0); b.lathe(x, y, [[gap * 0.32, z0], [gap * 0.28, z1 - 0.28], [gap * 0.52, z1 - 0.06], [gap * 0.52, z1]], 4); }
    b.box(f, c - n * p / 2 - 0.2, c + n * p / 2 + 0.2, d, d + 0.2, z0 - 0.2, z0, { bottom: true });
  });
  return ops;
}
/** A row of small sunk slots under a course. */
function slots(b: Builder, f: Face, d: number, s0: number, s1: number, z: number, h: number, pitch = 0.62): void {
  if (s1 - s0 < 1) return;
  b.with({ color: DARK, mat: MAT.plain }, () => { const n = Math.max(1, Math.floor((s1 - s0 - 0.3) / pitch)), a = (s0 + s1 - n * pitch) / 2; for (let i = 0; i < n; i++) b.poly(([[a + (i + 0.28) * pitch, z], [a + (i + 0.72) * pitch, z], [a + (i + 0.72) * pitch, z + h * 0.8], [a + (i + 0.5) * pitch, z + h], [a + (i + 0.28) * pitch, z + h * 0.8]] as P2[]).map(q => at(f, q[0], d + 0.012, q[1]))); });
}
/** An eight-sided turret with a stepped stone cap. `r` is the distance to its faces. */
function turret(b: Builder, x: number, y: number, r: number, z0: number, z1: number, top: number, open = true): void {
  const l = Math.min(3, (z1 - z0) * 0.45), a = z1 - l, u = top - z1;
  wallOf(b, () => b.stack(x, y, 8, [[r * 1.22, z0], [r * 1.22, z0 + 0.5], [r, z0 + 1.1], [r, a - 0.4]]));
  trim(b, () => {
    b.stack(x, y, 8, [[r, a - 0.45], [r * 1.22, a - 0.2], [r * 1.22, a], [r * 0.98, a + 0.12], [r * 0.98, z1 - 0.4], [r * 1.12, z1 - 0.3], [r * 1.32, z1 - 0.05], [r * 1.32, z1 + 0.08], [r * 1.1, z1 + u * 0.18], [r * 1.14, z1 + u * 0.19], [r * 0.82, z1 + u * 0.38], [r * 0.86, z1 + u * 0.39], [r * 0.5, z1 + u * 0.6], [r * 0.54, z1 + u * 0.61], [r * 0.16, z1 + u * 0.82], [r * 0.32, z1 + u * 0.86], [r * 0.1, z1 + u * 0.91], [0.02, top]]);
    if (open) for (let i = 0; i < 8; i++) { const f = face(i * 45, x, y), w = r * 0.4, o: Opening = { c: 0, w, z0: a + 0.35, z1: z1 - 0.75 - w / 2, rise: w / 2 }; b.with({ color: DARK }, () => b.poly(([[-w / 2, o.z0], [w / 2, o.z0], ...arcPoints(o, 5).reverse()] as P2[]).map(q => at(f, q[0], r * 0.98 + 0.015, q[1])))); b.band(f, ringOf(o, 0, o.z0, 5), ringOf(o, r * 0.12, o.z0, 5), r * 0.98, r * 0.98 + 0.07); }
  });
}
/** A steep stone gable standing over the eaves, with a coping and a round or arched light. */
function gablet(b: Builder, f: Face, d: number, c: number, w: number, z0: number, apex: number, th: number, eye = 0): void {
  const p: P2[] = [[c - w / 2, z0], [c + w / 2, z0], [c, apex]];
  wallOf(b, () => { b.extrude(f, p, d - th, d); b.poly([at(f, p[1][0], d - th, z0), at(f, p[0][0], d - th, z0), at(f, c, d - th, apex)]); });
  trim(b, () => {
    for (const e of [-1, 1]) { const q = (s: number): P3 => at(f, c + s * e * (w / 2 + 0.15), d - th / 2, apex + 0.1 - s * (apex - z0)); const m = Math.hypot(apex - z0, w / 2), nx = e * (apex - z0) / m, nz = w / 2 / m; b.beam(q(1.02), q(0), th + 0.35, 0.24, [f.sx * nx, f.sy * nx, nz]); }
    b.box(f, c - 0.2, c + 0.2, d - th - 0.2, d + 0.25, apex - 0.05, apex + 0.42, { back: true, bottom: true });
    if (eye) { b.roundel(f, d, c, z0 + (apex - z0) * 0.32, eye, eye * 0.4); }
  });
}
const balcony = (b: Builder, f: Face, d: number, c: number, w: number) => trim(b, () => {
  b.box(f, c - w / 2, c + w / 2, d, d + 1.05, 9.85, 10.25, { bottom: true }); b.balustrade(f, c - w / 2 + 0.35, c + w / 2 - 0.35, d + 0.85, 10.25, 0.95, 0.42);
  for (const e of [-1, 1]) b.box(f, c + e * (w / 2 - 0.2) - 0.2, c + e * (w / 2 - 0.2) + 0.2, d, d + 1.02, 10.25, 11.15); b.box(f, c - w / 2, c + w / 2, d + 0.68, d + 1.06, 11.12, 11.32, { bottom: true, back: true });
  const n = Math.max(3, Math.round(w / 0.75)); for (let i = 0; i < n; i++) { const s = c - w / 2 + 0.2 + i * (w - 0.4) / (n - 1); b.box(f, s - 0.16, s + 0.16, d, d + 0.85, 9.15, 9.85, { bottom: true }); b.box(f, s - 0.16, s + 0.16, d, d + 0.45, 8.4, 9.15, { bottom: true }); }
});

/** The bays: where the windows stand, on the outline. */
const BAYS: { x: number; y: number; balcony?: number; top?: number; tall?: number; low?: false }[] = [
  { x: tw, y: T.window[1], balcony: 4.2, top: 0, tall: 1.75 }, { x: T.window[0], y: ts, balcony: 4.6, top: 0, tall: 1.75 },
  { x: WW, y: -11.1, balcony: 2.6 }, { x: WW, y: 10.7, balcony: 2.8 }, { x: nx - nh, y: ny, balcony: 3.4 }, { x: nx, y: ny + nh },
  { x: -0.9, y: WS, low: false }, ...[4.4, 9.65, 15.1, 40.9, 46.3, 51.8].map(x => ({ x, y: WS })), ...[21.4, 35.1].map(x => ({ x, y: WS - 1.3 })), ...[27.0, 29.5].map(x => ({ x, y: WS - 1.3, top: 0 })),
  ...[-17.8, -11.4, 9.5, 15.8].map(y => ({ x: WE, y })), ...[-4.0, 1.9].map(y => ({ x: WE + 0.4, y })), ...[51.8, 45.9, 39.0, 32.5, 26.8, 8.2, 3.5, -1.6, -6.4].map(x => ({ x, y: WN })), ...[13.9, 17.0].map(x => ({ x, y: WN + 0.8 })),
];
function walls(b: Builder, part: number): void {
  const low = new Map<number, Opening[]>(), up = new Map<number, Opening[]>(), put = (m: Map<number, Opening[]>, i: number, o: Opening[]) => m.set(i, [...(m.get(i) ?? []), ...o]), segs = RING.map((p, i) => run(p, RING[(i + 1) % RING.length]));
  for (const { x, y, balcony: wide, top, tall, low: ground } of BAYS) {
    const { i, c } = spot(x, y); if (i % 2 !== part) continue;
    const f = segs[i].f, w = tall ?? 1.6;
    if (ground !== false) put(low, i, [arched(b, f, 0, c, w * 0.98, 1.95, 5.6)]);
    put(up, i, [arched(b, f, 0, c, w, 11.55, 16.6 + (tall ? 0.1 : 0))]);
    if (wide) balcony(b, f, 0, c, wide);
    if (top === undefined) put(up, i, lights(b, f, 0, c, 2, 0.62, 20.5, 22.0));
    else if (tall) { const r = 1.0; trim(b, () => { const p = (k: number): P2[] => Array.from({ length: 25 }, (_, j): P2 => [c - k * Math.cos(j * Math.PI / 12), 21.9 + k * Math.sin(j * Math.PI / 12)]); b.band(f, p(r), p(r + 0.55), 0, 0.12); b.with({ color: DARK }, () => b.extrude(f, p(r).slice(0, 24).reverse(), 0, 0.02)); b.with({ color: FRAME }, () => { for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; b.beam(at(f, c, 0.05, 21.9), at(f, c + r * Math.cos(a), 0.05, 21.9 + r * Math.sin(a)), 0.09, 0.06, [f.dx, f.dy, 0]); } b.roundel(f, 0.02, c, 21.9, 0.2, 0.1); }); }); }
  }
  if (part === 0) { const { i, c } = spot(28.25, WS - 1.3); if (i % 2 === 0) put(up, i, lights(b, segs[i].f, 0, c, 4, 0.62, 20.5, 22.0)); } else { const { i, c } = spot(28.25, WS - 1.3); if (i % 2 === 1) put(up, i, lights(b, segs[i].f, 0, c, 4, 0.62, 20.5, 22.0)); }
  segs.forEach(({ f, l }, i) => {
    if (i % 2 !== part) return;
    const big = spot(WW - 1, A.y).i === i;
    wallOf(b, () => { b.rect(f, 0, l, 0, FOOT, 0); b.wall(f, 0, 0, l, 0, 9.6, low.get(i) ?? []); const o = up.get(i) ?? []; if (big) { b.wall(f, 0, 0, l, 9.6, E - 1.3, great(b, f, l / 2)); return; } b.wall(f, 0, 0, l, 9.6, 19.4, o.filter(q => q.z0 < 19)); b.with({ ledge: [E - 1.6, 0.6] }, () => b.wall(f, 0, 0, l, 19.4, E - 1.3, o.filter(q => q.z0 > 19))); });
    slots(b, f, 0.1, 0.15, l - 0.15, E - 1.95, 0.55); if (l > 2.4) slots(b, f, 0, 0.5, l - 0.5, E - 3.35, 0.7, 0.5);
  });
}
/** The great arched window over the portal, set back in rings of carved stone. */
function great(b: Builder, f: Face, c: number): Opening[] {
  const zs = 17.8, foot = 10.2, o: Opening = { c, w: 7.2, z0: foot, z1: zs, rise: 3.6, depth: 0.5, fill: 'open' }, n = 4, r0 = 3.6, r1 = 1.65;
  trim(b, () => { b.band(f, arcPoints(o, 20), arcPoints(o, 20, 0.95), 0, 0.14); b.with({ mat: MAT.carved }, () => b.band(f, arcPoints(o, 20), arcPoints(o, 20, 0.42), 0.1, 0.24)); for (const e of [-1, 1]) b.box(f, c + e * 4.05 - 0.6, c + e * 4.05 + 0.6, 0, 0.3, zs - 0.4, zs, { bottom: true }); });
  rings(b, f, c, foot, zs, r0, r1, n, 0, 0.38);
  window(b, f, -n * 0.38 + 0.3, c, r1 * 2, foot + 1.2, zs, { rise: r1, lights: 3, bars: 6, depth: 0.3, frame: FRAME });
  b.with({ color: FRAME, mat: MAT.plain }, () => { const d = -n * 0.38; tracery(b, f, d, c, zs + 0.35, 0.95, 0.14); b.box(f, c - r1, c + r1, d, d + 0.14, zs - 0.75, zs - 0.55, { bottom: true }); });
  return [o];
}
/** Orders of a round arch stepping back into a wall, each on its own shaft. */
function rings(b: Builder, f: Face, c: number, foot: number, zs: number, r0: number, r1: number, n: number, d: number, step: number): void {
  const t = (r0 - r1) / n, o = (r: number): Opening => ({ c, w: 2 * r, z0: foot, z1: zs, rise: r });
  for (let i = 0; i < n; i++) {
    const a = r0 - i * t, e = d - (i + 1) * step;
    b.with({ color: i % 2 ? TRIM : [194, 187, 172], mat: MAT.carved, ao: 1 - 0.09 * i, ledge: [0, 0] }, () => {
      b.band(f, ringOf(o(a - t), 0, foot, 12).slice(1, -1), ringOf(o(a), 0, foot, 12).slice(1, -1), e, e + step);
      for (const k of [-1, 1]) { b.box(f, Math.min(c + k * (a - t), c + k * a), Math.max(c + k * (a - t), c + k * a), e, e + step * 0.35, foot, zs); const [x, y] = at(f, c + k * (a - t * 0.5), e + step * 0.6, 0), r = t * 0.36; b.lathe(x, y, [[r * 1.5, foot], [r * 1.5, foot + 0.35], [r, foot + 0.5], [r, zs - 0.65], [r * 1.55, zs - 0.15], [r * 1.6, zs]], 8); }
    });
  }
}
/** The portal: a deep porch with a carved front, its arch in seven rings, a terrace with a balustrade over it. */
function porch(b: Builder): void {
  const [out, half, cy] = P, f = face(270, 0, cy), d = -out, zs = 3.9, r = 4.0, top = 9.5, o: Opening = { c: 0, w: 2 * r, z0: 0, z1: zs, rise: r, depth: 0.4, fill: 'open' }, n = 6, inner = 1.35, st = 0.5;
  wallOf(b, () => b.wall(f, d, -half, half, FOOT, top, [{ ...o, z0: 0 }]));
  trim(b, () => {
    b.with({ mat: MAT.carved }, () => b.band(f, arcPoints(o, 20), arcPoints(o, 20, 0.2), d, d + 0.16));
    // the lattice over the arch
    const s = 0.62, free = (u: number, z: number) => Math.abs(u) < half - 0.2 && z < top - 0.15 && (z < zs ? false : Math.hypot(u, z - zs) > r + 0.25);
    for (const e of [-1, 1]) for (let k = -24; k <= 24; k++) { let a: P2 | null = null, q: P2 | null = null; for (let z = zs; z < top; z += 0.12) { const u = e * (z - zs) + k * s; if (free(u, z)) { a ??= [u, z]; q = [u, z]; } else if (a && q) { if (q[1] - a[1] > 0.3) b.beam(at(f, a[0], d, a[1]), at(f, q[0], d, q[1]), 0.1, 0.08, [f.dx, f.dy, 0]); a = q = null; } } if (a && q && q[1] - a[1] > 0.3) b.beam(at(f, a[0], d, a[1]), at(f, q[0], d, q[1]), 0.1, 0.08, [f.dx, f.dy, 0]); }
    for (const e of [-1, 1]) b.box(f, e * (half - 0.1) - 0.1, e * (half - 0.1) + 0.1, d, d + 0.12, 0, top);
  });
  rings(b, f, 0, 0, zs, r, inner, n, d, st);
  b.with({ color: WOOD, mat: MAT.plain, ao: 0.6 }, () => { const e = d - n * st + 0.02; b.rect(f, -inner, inner, e, 0, zs + inner); for (const k of [-1, 1]) for (const [a, h] of [[0.3, 1.5], [1.7, 3.5]]) b.box(f, k * 0.66 - 0.42, k * 0.66 + 0.42, e, e + 0.06, a, h, { bottom: true }); });
  trim(b, () => { b.box(f, -inner, inner, d - n * st, d - n * st + 0.2, zs - 0.25, zs, { bottom: true }); for (let i = 0; i < 3; i++) b.box(f, -r + 0.2, r - 0.2, d - 2.4, d + 0.3 + (2 - i) * 0.35, FOOT, 0.05 + i * 0.001 - (2 - i) * 0.17); });
  // its two short sides, each with a blind arch
  for (const [g2, s] of [[face(0), 1], [face(180), -1]] as [Face, number][]) {
    const q = half - s * cy, s0 = s > 0 ? out : -(WW - 1), s1 = s > 0 ? WW - 1 : -out, m = (s0 + s1) / 2, a: Opening = { c: m, w: 1.5, z0: 1.0, z1: 3.9, rise: 0.75, depth: 0.3, fill: 'dark' };
    wallOf(b, () => b.wall(g2, q, s0, s1, FOOT, top, [a])); trim(b, () => b.with({ mat: MAT.carved }, () => b.band(g2, ringOf(a, 0, 1.0), ringOf(a, 0.45, 1.0), q, q + 0.12)));
  }
  const y0 = cy - half, y1 = cy + half, ring: P2[] = [[WW - 1, y1], [out, y1], [out, y0], [WW - 1, y0]];
  trim(b, () => {
    b.sweep(ring, false, cornice(top - 0.1, 0.7, 0.45)); plate(b, out, y0, WW - 1, y1, 10.12);
    b.sweep(ring, false, [[0.2, 10.1], [0.2, 10.4], [0, 10.4], [-0.3, 10.4]]);
    for (const [g2, a, c, q] of [[f, -half, half, d], [face(0), out, WW - 1, half - cy], [face(180), 1 - WW, -out, half + cy]] as [Face, number, number, number][]) { b.balustrade(g2, a + 0.6, c - 0.6, q - 0.15, 10.4, 0.7, 0.45); b.box(g2, a, c, q - 0.36, q + 0.08, 11.1, 11.32, { bottom: true, back: true }); for (const s of [a + 0.35, c - 0.35]) b.box(g2, s - 0.35, s + 0.35, q - 0.4, q + 0.1, 10.1, 11.4, { back: true }); }
  });
}
/** The door on Filbert Street under its steep gable, and the plain one on Juniper Street. */
function doors(b: Builder): void {
  for (const [f, d, c, w] of [[face(0), -WS + 0.75, -0.9, 3.7], [face(90), WE + 0.9, -1.05, 4.2]] as [Face, number, number, number][]) {
    const o: Opening = { c, w: 2.4, z0: 0, z1: 4.0, rise: 1.2, depth: 0.7, fill: 'open' };
    wallOf(b, () => { b.wall(f, d, c - w / 2, c + w / 2, FOOT, 6.0, [o]); for (const e of [-1, 1]) b.box(f, c + e * w / 2 - 0.02, c + e * w / 2 + 0.02, d - 0.8, d, FOOT, 6.0, { back: true }); });
    gablet(b, f, d, c, w + 0.3, 6.0, 9.3, 0.8); rings(b, f, c, 0, 4.0, 1.2, 0.8, 2, d, 0.3);
    b.with({ color: WOOD, mat: MAT.plain, ao: 0.7 }, () => b.rect(f, c - 0.8, c + 0.8, d - 0.6, 0, 3.8)); b.with({ color: DARK, mat: MAT.glass }, () => b.rect(f, c - 0.8, c + 0.8, d - 0.6, 3.8, 4.8));
    trim(b, () => { b.band(f, arcPoints(o, 14), arcPoints(o, 14, 0.4), d, d + 0.08); b.box(f, c - 1.6, c + 1.6, d - 0.6, d + 0.7, FOOT, 0); });
  }
}
/** The hipped copper roof, its cross roofs, and what stands on it. */
function roofs(b: Builder): void {
  const y0 = -22.3, y1 = 20.6, x1 = 56.4, x0 = -13.6, ym = R.y, z = E - 0.05, h = R.z, [ra, rc] = R.x, seam = (p: P3, q: P3, n: P3) => b.beam(p, q, 0.07, 0.07, n);
  b.with({ color: ROOF, mat: MAT.roof }, () => {
    b.poly([[x0, y0, z], [x1, y0, z], [rc, ym, h], [ra, ym, h]]); b.poly([[x1, y1, z], [x0, y1, z], [ra, ym, h], [rc, ym, h]]); b.poly([[x1, y0, z], [x1, y1, z], [rc, ym, h]]); b.poly([[x0, y1, z], [x0, y0, z], [ra, ym, h]]);
    b.with({ color: [138, 156, 150] }, () => {
      const t = (x: number) => Math.min(1, (x - x0) / (ra - x0), (x1 - x) / (x1 - rc));
      for (let x = x0 + 0.9; x < x1; x += 0.95) for (const y of [y0, y1]) seam([x, y, z], [x, y + (ym - y) * t(x), z + (h - z) * t(x)], [0, y === y0 ? -0.43 : 0.43, 0.9]);
      for (let y = y0 + 0.9; y < y1; y += 0.95) { const u = Math.min(1, y < ym ? (y - y0) / (ym - y0) : (y1 - y) / (y1 - ym)); seam([x1, y, z], [x1 + (rc - x1) * u, y, z + (h - z) * u], [0.43, 0, 0.9]); if (y > 7 && y < 14) seam([x0, y, z], [x0 + (ra - x0) * u, y, z + (h - z) * u], [-0.43, 0, 0.9]); }
      b.beam([ra, ym, h], [rc, ym, h], 0.35, 0.12, [0, 0, 1]);
    });
    // the cross roofs behind the south, north, and east gables, and the attic's own over Broad Street
    const cross = (a: P2, c: P2, half: number, top: number, foot: number) => { const u = [c[0] - a[0], c[1] - a[1]], l = Math.hypot(u[0], u[1]), n = [-u[1] / l * half, u[0] / l * half]; b.poly([[a[0] - n[0], a[1] - n[1], foot], [c[0] - n[0], c[1] - n[1], foot], [c[0], c[1], top], [a[0], a[1], top]]); b.poly([[c[0] + n[0], c[1] + n[1], foot], [a[0] + n[0], a[1] + n[1], foot], [a[0], a[1], top], [c[0], c[1], top]]); };
    cross([28.25, -23], [28.25, -6], 4.4, 34.9, 28.2); cross([15.6, 20.8], [15.6, 8], 3.4, 33.6, 28.4); cross([56.6, -1.05], [36, -1.05], 5.0, 35.4, 27.6); cross([-13.5, A.y], [8, A.y], 7.2, 37.0, 33.4);
  });
  trim(b, () => { for (const [a, c, e, g2, t] of spec.stacks) { mass(b, a, c, e, g2, t - 5, t - 0.3); mass(b, a - 0.15, c - 0.15, e + 0.15, g2 + 0.15, t - 0.3, t, { bottom: true }); } });
}
/** The attic over the portal: five arched windows, corner piers with small gabled caps, and the tall gable in the middle. */
function attic(b: Builder): void {
  const f = face(270, 0, A.y), d = -WW + 0.75, h = A.half, z = E, zc = 33.2, zt = 34.2;
  wallOf(b, () => { b.with({ ledge: [zc, 0.5] }, () => b.wall(f, d, -h, h, z, zc, lights(b, f, d, 0, 5, 1.2, 28.9, 31.0, 1.0))); for (const [g2, q] of [[face(0), h - A.y], [face(180), h + A.y]] as [Face, number][]) b.rect(g2, g2.sx > 0 ? -d : 2, g2.sx > 0 ? -2 : d, q, z, zc); b.rect(face(90), A.y - h, A.y + h, -2, z, zc); });
  wallOf(b, () => { for (const e of [-1, 1]) { b.box(f, e * h - 0.95, e * h + 0.95, d - 1.4, d + 0.55, z, 30.2, { back: true }); b.box(f, e * h - 0.8, e * h + 0.8, d - 1.4, d + 0.4, 30.2, zc, { back: true }); } });
  const path: P2[] = [[-2, A.y + h], [-d, A.y + h], [-d, A.y - h], [-2, A.y - h]];
  trim(b, () => {
    b.sweep(path, false, cornice(zc, zt - zc, 0.55)); plate(b, -d, A.y - h, -2, A.y + h, zt - 0.8);
    for (const e of [-1, 1]) b.box(f, e * h - 1.15, e * h + 1.15, d - 1.6, d + 0.8, zc + 0.3, zt + 0.02, { back: true, bottom: true });
    b.box(f, -h, h, d - 0.5, d + 0.05, zt - 0.1, zt + 0.15, { back: true }); for (const e of [-1, 1]) b.balustrade(f, Math.min(e * 3.3, e * (h - 0.8)), Math.max(e * 3.3, e * (h - 0.8)), d - 0.2, zt + 0.15, 0.75, 0.55); b.box(f, -h, h, d - 0.45, d + 0.08, zt + 0.9, zt + 1.12, { back: true, bottom: true });
  });
  // the middle: a tall open arch under a steep gable, a lower arch either side
  const mid: Opening = { c: 0, w: 1.5, z0: zt + 0.4, z1: 37.4, rise: 0.75, depth: 1.0, fill: 'dark' }, low = [-1, 1].map((e): Opening => ({ c: e * 2.3, w: 0.8, z0: zt + 0.4, z1: 35.7, rise: 0.4, depth: 1.0, fill: 'dark' }));
  wallOf(b, () => { b.box(f, -3.2, 3.2, d - 1.6, d - 0.021, zt - 0.1, 37.2, { back: true }); b.wall(f, d, -3.2, 3.2, zt, 37.2, [{ ...mid, z1: 37.2, rise: undefined }, ...low]); b.box(f, -1.5, 1.5, d - 1.8, d + 0.12, 37.2, 38.2, { back: true }); for (const e of [-1, 1]) b.box(f, e * 1.13 - 0.37, e * 1.13 + 0.37, d - 1.8, d + 0.15, zt, 38.2, { back: true }); });
  trim(b, () => { for (const e of [-1, 1]) b.box(f, Math.min(e * 1.5, e * 3.45), Math.max(e * 1.5, e * 3.45), d - 1.8, d + 0.25, 37.1, 37.5, { back: true, bottom: true }); b.with({ color: DARK }, () => b.extrude(f, [[-0.75, 37.2], [0.75, 37.2], ...arcPoints(mid, 10).reverse()], d + 0.12, d + 0.135)); b.with({ mat: MAT.carved }, () => b.band(f, arcPoints(mid, 10), arcPoints(mid, 10, 0.38), d + 0.12, d + 0.26)); for (const e of [-1, 1]) { const [x, y] = at(f, e * 0.93, d + 0.2, 0); b.lathe(x, y, [[0.22, zt + 0.2], [0.16, zt + 0.5], [0.16, 37.0], [0.28, 37.35]], 8); } for (const o of low) b.band(f, arcPoints(o, 8), arcPoints(o, 8, 0.25), d, d + 0.1); });
  gablet(b, f, d + 0.15, 0, 3.4, 38.2, 40.8, 1.9);
  for (const e of [-1, 1]) { const c = e * h; wallOf(b, () => { for (const k of [-1, 1]) for (const j of [0, 1]) b.box(f, c + k * 0.62 - 0.14, c + k * 0.62 + 0.14, d - 1.25 + j * 1.3, d - 0.95 + j * 1.3, zt, 35.5, { back: true }); }); b.with({ color: DARK, mat: MAT.plain }, () => b.box(f, c - 0.4, c + 0.4, d - 0.9, d + 0.02, zt, 35.5, { back: true })); gablet(b, f, d + 0.45, c, 1.8, 35.5, 36.9, 1.9); }
}
/** The main tower over the eaves: a set-back shaft, a blind arcade, the belfry with its great windows, four corner turrets, and pinnacles. */
function tower(b: Builder): (() => void)[] {
  const [cx, cy, h] = T.shaft, F = [0, 90, 180, 270].map(a => face(a, cx, cy)), sq = (q: number): P2[] => [[cx - q, cy - q], [cx + q, cy - q], [cx + q, cy + q], [cx - q, cy + q]], [nwx, nwy] = [tx0 + 0.15, ty1];
  return [() => {
    for (const f of F) {
      const three = lights(b, f, h, 0, 3, 0.95, 32.4, 34.3, 0.55), w = arched(b, f, h - 0.25, 0, 2.3, 47.0, 51.4, 0.75);
      wallOf(b, () => { b.box(f, -h, h, h, h + 0.35, E - 0.2, 29.2); b.wall(f, h, -h, h, E - 0.2, 37.2, three); b.rect(f, -h, h, h - 0.25, 37.2, 45.2); b.with({ ledge: [56.7, 0.6] }, () => b.wall(f, h - 0.25, -h + 0.25, h - 0.25, 45.6, 56.8, [w])); });
      slots(b, f, h + 0.35, -2.8, 2.8, 28.1, 0.6); slots(b, f, h - 0.25, -1.9, 1.9, 54.6, 0.8, 0.75);
      trim(b, () => {   // the blind arcade, shafts carrying small arches
        const n = 7, p = 2 * (h - 0.6) / n; for (let i = 0; i <= n; i++) { const [x, y] = at(f, -h + 0.6 + i * p, h - 0.1, 0); b.lathe(x, y, [[0.17, 37.9], [0.1, 38.2], [0.1, 42.6], [0.2, 43.0]], 6); }
        for (let i = 0; i < n; i++) { const o: Opening = { c: -h + 0.6 + (i + 0.5) * p, w: p - 0.24, z0: 38, z1: 43.0, rise: (p - 0.24) / 2 }; b.band(f, arcPoints(o, 8), arcPoints(o, 8, 0.13), h - 0.25, h + 0.02); b.with({ color: DARK }, () => { if (i > 0 && i < n - 1) b.box(f, o.c - 0.16, o.c + 0.16, h - 0.25, h - 0.235, 40.4 - Math.abs(i - 3) * 0.1, 42.2); }); }
        b.box(f, -h, h, h - 0.25, h + 0.05, 43.75, 45.2, { bottom: true });
        // the parapet
        b.box(f, -h, h, h - 0.55, h - 0.05, 57.9, 58.4, { back: true }); b.box(f, -h, h, h - 0.6, h, 59.2, 59.5, { back: true, bottom: true }); for (let i = 0; i < 9; i++) b.box(f, -3 + i * 0.75 - 0.2, -3 + i * 0.75 + 0.2, h - 0.5, h - 0.1, 58.4, 59.2, { back: true });
      });
    }
    trim(b, () => { b.sweep(sq(h), true, string(37.0, 0.75, 0.32)); b.sweep(sq(h), true, [...cornice(45.0, 0.9, 0.45).slice(0, -1), [-0.28, 46.3]]); b.sweep(sq(h - 0.25), true, cornice(56.7, 1.1, 0.6)); b.sweep(sq(h + 0.35), true, [[0, 28.9], [0.18, 29.0], [0.18, 29.25], [-0.36, 29.75]]); });
    b.with({ color: ROOF, mat: MAT.roof }, () => { plate(b, cx - h + 0.4, cy - h + 0.4, cx + h - 0.4, cy + h - 0.4, 58.2); mass(b, cx - 0.4, cy - 1.8, cx + 2.4, cy + 0.6, 58.2, 59.7); });
  }, () => {
    // three lower turrets, and the one at the north-west that climbs past the tower's top
    turret(b, tx0 + 0.1, ty0 + 0.1, 1.28, E, 36.2, 40.0); turret(b, tx1, ty0 + 0.1, 1.28, E, 36.2, 40.0); turret(b, tx1, ty1 + 0.1, 1.28, E, 41.0, 45.0);
    const r = 1.32, y = (z: number): P2[] => [[r, z - 0.5], [r * 1.25, z - 0.15], [r * 1.25, z + 0.15], [r, z + 0.55]];
    wallOf(b, () => b.stack(nwx, nwy, 8, [[r * 1.25, E], [r * 1.25, E + 1.6], [r, E + 2.4], ...y(37.3), ...y(45.4), ...y(52.6), ...y(57.3), [r * 0.95, 60.6]]));
    trim(b, () => {
      for (const [z0, z1] of [[34.4, 36.5], [42.6, 44.6], [53.4, 56.5]]) for (let i = 0; i < 8; i++) { const f = face(i * 45, nwx, nwy), w = 0.5, o: Opening = { c: 0, w, z0, z1: z1 - 0.25, rise: 0.25 }; b.with({ color: DARK }, () => b.extrude(f, [[-w / 2, z0], [w / 2, z0], ...arcPoints(o, 6).reverse()], r, r + 0.015)); b.band(f, ringOf(o, 0, z0), ringOf(o, 0.16, z0), r, r + 0.09); }
      b.stack(nwx, nwy, 8, [[r, 60.2], [r * 1.2, 60.45], [r * 1.2, 60.7], [0.62, 60.8], [0.62, 63.4], [r * 1.05, 63.5], [r * 1.3, 63.8], [r * 1.3, 63.95], [r, 64.7], [r * 1.04, 64.75], [r * 0.74, 65.5], [r * 0.78, 65.55], [r * 0.48, 66.4], [r * 0.52, 66.45], [0.2, 67.6], [0.36, 67.85], [0.12, 68.2], [0.03, T.top]]);
      for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4, q = r / Math.cos(Math.PI / 8) * 0.88; b.lathe(nwx + q * Math.cos(a), nwy + q * Math.sin(a), [[0.17, 60.7], [0.11, 60.95], [0.11, 63.0], [0.2, 63.5]], 6); }
      // the other three corners: square piers corbelled out by the great windows' heads, each under a pinnacle
      for (const [ex, ey] of [[-1, -1], [1, -1], [1, 1]]) {
        const px = cx + ex * (h - 0.85), py = cy + ey * (h - 0.85), pier: P2[] = [[px - 1.15, py - 1.15], [px + 1.15, py - 1.15], [px + 1.15, py + 1.15], [px - 1.15, py + 1.15]];
        b.sweep(pier, true, [[-0.35, 50.6], [0, 51.3], [0.12, 51.5], [0.12, 51.9], [0, 52.0], [0, 56.7], ...cornice(56.7, 1.1, 0.42).slice(1, -1), [0, 58.1], [0, 60.6], [0.14, 60.75], [0.14, 60.95], [-0.2, 61.1]]);
        for (const f of F) { if ((f.dx * ex + f.dy * ey) < 0.5) continue; const e2 = Math.abs(f.dx) > 0.5 ? py - cy : px - cx, c = e2 * (Math.abs(f.dx) > 0.5 ? f.sy : f.sx), o: Opening = { c, w: 0.85, z0: 52.6, z1: 55.2, rise: 0.42 }; b.band(f, ringOf(o, 0, 52.6), ringOf(o, 0.24, 52.6), h + 0.3, h + 0.42); }
        b.stack(px, py, 8, [[1.0, 61.0], [1.0, 61.6], [1.2, 61.75], [1.2, 61.9], [0.92, 62.5], [0.96, 62.55], [0.6, 63.3], [0.64, 63.35], [0.17, 64.2], [0.32, 64.4], [0.1, 64.65], [0.02, T.pinnacle]]);
      }
    });
  }];
}
/** The eight-sided north tower: a pierced band, an arcade, the belfry's windows, and a parapet with four small gabled caps. */
function northTower(b: Builder): void {
  const oct = (h: number, k: number): P2[] => [[nx - h + k, ny - h], [nx + h - k, ny - h], [nx + h, ny - h + k], [nx + h, ny + h - k], [nx + h - k, ny + h], [nx - h + k, ny + h], [nx - h, ny + h - k], [nx - h, ny - h + k]], q = nh - 0.55, k = 1.75, base = oct(q, k);
  wallOf(b, () => b.sweep(base, true, [[0.5, E - 0.1], [0.32, 28.6], [0.32, 30.2], [0.12, 30.6], [0.06, 32.9]]));
  trim(b, () => { b.sweep(base, true, [[0.32, 28.5], [0.55, 28.75], [0.55, 28.95], [0.36, 29.0], [0.36, 29.9], [0.5, 30.0], [0.5, 30.2], [0.1, 30.5]]); b.sweep(base, true, [...cornice(32.8, 0.8, 0.45).slice(0, -1), [0, 34.0]]); b.sweep(base, true, cornice(39.7, 1.0, 0.55)); });
  base.forEach((p, i) => {
    const { f, l } = run(p, base[(i + 1) % 8]), c = l / 2;
    slots(b, f, 0.36, 0.2, l - 0.2, 29.2, 0.5, 0.62);
    if (i % 2 === 0) { const w = arched(b, f, 0, c, 1.35, 34.6, 37.2, 0.36); wallOf(b, () => b.wall(f, 0, 0, l, 33.6, 39.8, [w])); trim(b, () => { for (let j = 0; j < 4; j++) { const o: Opening = { c: c + (j - 1.5) * 0.62, w: 0.42, z0: 31.0, z1: 32.2, rise: 0.21 }; b.with({ color: DARK }, () => b.extrude(f, [[o.c - 0.21, 31.0], [o.c + 0.21, 31.0], ...arcPoints(o, 6).reverse()], 0.13, 0.14)); b.band(f, ringOf(o, 0, 31), ringOf(o, 0.1, 31), 0.1, 0.2); } b.balustrade(f, 0.2, l - 0.2, -0.2, 41.2, 0.95, 0.42); }); }
    else {
      wallOf(b, () => b.rect(f, 0, l, 0, 33.6, 39.8)); trim(b, () => { const o: Opening = { c, w: 0.7, z0: 36.2, z1: 37.4, rise: 0.35 }; b.with({ ao: 0.6 }, () => b.extrude(f, [[c - 0.35, 36.2], [c + 0.35, 36.2], ...arcPoints(o, 8).reverse()], 0, 0.02)); b.band(f, ringOf(o, 0, 36.2), ringOf(o, 0.2, 36.2), 0, 0.12); b.box(f, c - 0.75, c + 0.75, 0, 0.2, 35.9, 36.2, { bottom: true }); });
      wallOf(b, () => { for (const e of [-1, 1]) b.box(f, c + e * 0.55 - 0.2, c + e * 0.55 + 0.2, -0.5, 0.15, 40.7, 42.4, { back: true }); }); b.with({ color: DARK, mat: MAT.plain }, () => b.box(f, c - 0.36, c + 0.36, -0.4, 0.0, 40.7, 42.4, { back: true })); gablet(b, f, 0.25, c, 1.6, 42.3, 43.8, 0.9);
    }
    trim(b, () => { b.box(f, 0, l, -0.45, 0.05, 40.6, 41.2, { back: true }); b.box(f, 0, l, -0.45, 0.08, 42.2, 42.5, { back: true, bottom: true }); });
  });
  b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, nx - q + 0.9, ny - q + 0.9, nx + q - 0.9, ny + q - 0.9, 41.2));
}
/** The gables and turrets that stand over the eaves on the other three streets. */
function gables(b: Builder): void {
  const rose = (f: Face, d: number, c: number, z: number, r: number) => { const p = (k: number): P2[] => Array.from({ length: 25 }, (_, j): P2 => [c - k * Math.cos(j * Math.PI / 12), z + k * Math.sin(j * Math.PI / 12)]); b.with({ color: DARK, mat: MAT.plain }, () => b.extrude(f, p(r).slice(0, 24).reverse(), d, d + 0.02)); trim(b, () => { b.band(f, p(r), p(r + 0.4), d, d + 0.16); for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; b.beam(at(f, c, d + 0.04, z), at(f, c + r * Math.cos(a), d + 0.04, z + r * Math.sin(a)), 0.08, 0.05, [f.dx, f.dy, 0]); } }); };
  const s = face(0), n = face(180), e = face(90), ds = -WS + 1.3;
  gablet(b, s, ds, 28.25, 7.0, E, 35.4, 1.0); rose(s, ds, 28.25, 29.3, 0.95);
  for (const x of [21.6, 34.9]) { gablet(b, s, ds, x, 4.6, E, 31.0, 0.9); rose(s, ds, x, 28.3, 0.42); }
  for (const x of [24.5, 32.0]) turret(b, x, WS - 1.35, 0.85, E - 0.3, 31.6, 34.4); for (const x of [18.5, 38.0]) turret(b, x, WS - 1.2, 0.5, E - 0.2, 29.0, 31.2, false);
  turret(b, WE - 0.55, WS + 0.5, 0.85, E - 0.2, 28.9, 31.6);
  gablet(b, n, WN + 0.8, -15.45, 6.4, E, 34.6, 0.9); rose(n, WN + 0.8, -15.45, 29.0, 0.8); for (const x of [11.25, 19.65]) turret(b, x, WN + 0.45, 0.85, E - 0.2, 31.0, 34.0);
  gablet(b, e, WE + 0.4, -1.05, 10.0, E, 36.4, 1.0); rose(e, WE + 0.4, -1.05, 30.0, 1.2); for (const y of [-7.4, 5.3]) turret(b, WE - 0.1, y, 1.05, E - 0.3, 37.0, 40.6);
  gablet(b, face(270), -WW + 0.35, -10.6, 3.6, E, 32.7, 1.4); rose(face(270), -WW + 0.35, -10.6, 29.0, 0.55);
}

export const MASONIC_NEAR: NearModel = {
  id: 'masonic-temple-near', place: spec.place as NearModel['place'], square: [-21, -26, 58, 23], reach: 62, height: 70, stands: [28, -27], near: 2600, make: 4800, over: 5,
  within: (x, y, h) => [Math.max(-12, Math.min(54, x)), Math.max(-20, Math.min(18, y)), Math.min(h, E - 2)],
  boxes: () => [[-13.6, -21.4, 55.4, 19.6, E - 0.6], [2, -9, 42, 7, 32.4], [-13.6, A.y - A.half + 0.5, 2, A.y + A.half - 0.5, 33], [tx0 - 1, ty0 - 1, tx1 + 1, ty1 + 1, 29], [T.shaft[0] - 4, T.shaft[1] - 4, T.shaft[0] + 4, T.shaft[1] + 4, 57.5, 29], [nx - 3, ny - 3, nx + 3, ny + 3, 40.4], [P[0] + 0.7, P[2] - P[1] + 0.4, WW, P[2] + P[1] - 0.4, 9.9, 7.9]],
  steps: b => [
    () => walls(b, 0), () => walls(b, 1),
    () => trim(b, () => {
      b.sweep(RING, true, [[0, 0.9], [0.22, 0.9], [0.22, 1.35], [0, 1.65]]); b.sweep(RING, true, [[0.22, FOOT], [0.22, 0.95]]); b.sweep(RING, true, [...string(9.5, 0.75, 0.32), [0, 10.25]]); b.sweep(RING, true, string(11.05, 0.32, 0.16));
      b.sweep(RING, true, [[0, E - 2.25], [0.1, E - 2.2], [0.1, E - 1.3], ...cornice(E - 1.3, 1.25, 0.62).slice(1, -1), [-0.6, E + 0.12]]);
    }),
    () => porch(b), () => { doors(b); roofs(b); }, () => attic(b), ...tower(b), () => northTower(b), () => gables(b),
  ],
};
