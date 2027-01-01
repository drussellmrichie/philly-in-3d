/** The parts Boathouse Row's houses are made of: pitched roofs with their eaves and bargeboards, plain bodies under them, windows, boat
 *  bays, dormers, galleries with rails, chimneys, and racks of shells. x runs along the river, y to the street; the river front is face(0). */
import { arcPoints, at, face, MAT, type Builder, type Face, type Mat, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { stroke } from '../detail/storeys';

/** The walls go down this far under the ground (m): the page draws the bank twice as steep as it is. */
export const FOOT = -5;
export type Rect = readonly number[];   // x0, y0, x1, y1
export interface Skin { color: RGB; mat?: Mat }
export const RIVER = face(0), EAST = face(90), STREET = face(180), WEST = face(270);

export const paint = (b: Builder, s: Skin, f: () => void): void => b.with({ color: s.color, mat: s.mat ?? MAT.plain, ledge: [0, 0] }, f);
/** A flat polygon, turned so that it faces `out`. */
export function facing(b: Builder, ps: P3[], out: P3): void {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < ps.length; i++) { const a = ps[i], c = ps[(i + 1) % ps.length]; x += (a[1] - c[1]) * (a[2] + c[2]); y += (a[2] - c[2]) * (a[0] + c[0]); z += (a[0] - c[0]) * (a[1] + c[1]); }
  b.poly(x * out[0] + y * out[1] + z * out[2] < 0 ? [...ps].reverse() : ps);
}
/** The two gable ends of a roof whose ridge runs along y or x: the face, its distance out, and its left and right. */
export function ends(r: Rect, along: 'x' | 'y'): [Face, number, number, number][] {
  return along === 'y' ? [[RIVER, -r[1], r[0], r[2]], [STREET, r[3], -r[2], -r[0]]] : [[EAST, r[2], r[1], r[3]], [WEST, -r[0], -r[3], -r[1]]];
}
export interface Gable { at: Rect; eave: number; ridge: number; along: 'x' | 'y' }
const TH = 0.2;
/** A gabled roof over the outline `at`, with a board along each eave and each sloping edge. `open`: gable ends that die into another roof. */
export function gableRoof(b: Builder, g: Gable, roof: Skin, trim: RGB, o: { barge?: number; open?: number[] } = {}): void {
  const barge = o.barge ?? 0.32;
  ends(g.at, g.along).forEach(([f, d, s0, s1], i) => {
    const m = (s0 + s1) / 2, len = g.along === 'y' ? g.at[3] - g.at[1] : g.at[2] - g.at[0];
    if (i === 0) for (const [s, k] of [[s0, -1], [s1, 1]] as const) {
      const out: P3 = [f.sx * k, f.sy * k, 0];
      paint(b, roof, () => facing(b, [at(f, s, d, g.eave), at(f, m, d, g.ridge), at(f, m, d - len, g.ridge), at(f, s, d - len, g.eave)], [out[0], out[1], 1]));
      paint(b, { color: trim }, () => {
        facing(b, [at(f, s, d, g.eave), at(f, s, d - len, g.eave), at(f, s, d - len, g.eave - TH), at(f, s, d, g.eave - TH)], out);
        b.with({ ao: 0.55 }, () => facing(b, [at(f, s, d, g.eave - TH), at(f, m, d, g.ridge - TH), at(f, m, d - len, g.ridge - TH), at(f, s, d - len, g.eave - TH)], [-out[0], -out[1], -1]));
      });
    }
    if (!o.open?.includes(i)) paint(b, { color: trim }, () => b.band(f, [[s0, g.eave - barge], [m, g.ridge - barge * 1.25], [s1, g.eave - barge]], [[s0, g.eave + 0.03], [m, g.ridge + 0.03], [s1, g.eave + 0.03]], d - 0.12, d + 0.05));
  });
}
/** The walls under a gabled roof, `inset` in from its edges: `low` up to `split`, `high` above. `skip`: faces (0 river, 1 east, 2 street, 3 west) left out below the split. `level`: under a hipped roof, so with no gables. */
export function gableBody(b: Builder, g: Gable, inset: number, low: Skin, high: Skin, split: number, skip: number[] = [], level = false): void {
  const [x0, y0, x1, y1] = g.at, w: Rect = [x0 + inset, y0 + inset, x1 - inset, y1 - inset], along = g.along, half = (along === 'y' ? x1 - x0 : y1 - y0) / 2;
  const side = g.eave + (g.ridge - g.eave) * inset / half - TH, all: [Face, number, number, number][] = [[RIVER, -w[1], w[0], w[2]], [EAST, w[2], w[1], w[3]], [STREET, w[3], -w[2], -w[0]], [WEST, -w[0], -w[3], -w[1]]];
  all.forEach(([f, d, s0, s1], i) => {
    if (!skip.includes(i)) paint(b, low, () => b.rect(f, s0, s1, d, FOOT, split));
    paint(b, high, () => {
      if (level) b.rect(f, s0, s1, d, split, g.eave - TH / 2);
      else if ((i % 2 === 0) === (along === 'y')) b.poly([at(f, s0, d, split), at(f, s1, d, split), at(f, s1, d, side), at(f, (s0 + s1) / 2, d, g.ridge - TH), at(f, s0, d, side)]);
      else b.rect(f, s0, s1, d, split, side);
    });
  });
}
/** A hipped roof over the outline `r`, rising to a ridge along its longer side; `run` is how far in from each end the ridge starts. */
export function hipRoof(b: Builder, r: Rect, eave: number, ridge: number, roof: Skin, trim: RGB, run = Math.min(r[2] - r[0], r[3] - r[1]) / 2): void {
  const [x0, y0, x1, y1] = r, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, long = y1 - y0 >= x1 - x0;
  const a: P3 = long ? [cx, y0 + run, ridge] : [x0 + run, cy, ridge], c: P3 = long ? [cx, y1 - run, ridge] : [x1 - run, cy, ridge];
  const q: P3[] = [[x0, y0, eave], [x1, y0, eave], [x1, y1, eave], [x0, y1, eave]];
  paint(b, roof, () => {
    if (long) { facing(b, [q[0], q[1], a], [0, -1, 1]); facing(b, [q[2], q[3], c], [0, 1, 1]); facing(b, [q[1], q[2], c, a], [1, 0, 1]); facing(b, [q[3], q[0], a, c], [-1, 0, 1]); }
    else { facing(b, [q[3], q[0], a], [-1, 0, 1]); facing(b, [q[1], q[2], c], [1, 0, 1]); facing(b, [q[0], q[1], c, a], [0, -1, 1]); facing(b, [q[2], q[3], a, c], [0, 1, 1]); }
  });
  paint(b, { color: trim }, () => {
    for (const [f, d, s0, s1] of walls(r)) b.rect(f, s0, s1, d, eave - TH, eave);
    b.with({ ao: 0.55 }, () => facing(b, q.map(p => [p[0], p[1], eave - TH] as P3), [0, 0, -1]));
  });
}
/** The four faces of a rectangle: river, east, street, west; each with its distance out, its left, and its right. */
export const walls = ([x0, y0, x1, y1]: Rect): [Face, number, number, number][] => [[RIVER, -y0, x0, x1], [EAST, x1, y0, y1], [STREET, y1, -x1, -x0], [WEST, -x0, -y1, -y0]];
/** A plain block with a flat top. */
export function block(b: Builder, r: Rect, z0: number, z1: number, skin: Skin, top: Skin | null = null, skip: number[] = []): void {
  walls(r).forEach(([f, d, s0, s1], i) => { if (!skip.includes(i)) paint(b, skin, () => b.rect(f, s0, s1, d, z0, z1)); });
  if (top) paint(b, top, () => b.poly([[r[0], r[1], z1], [r[2], r[1], z1], [r[2], r[3], z1], [r[0], r[3], z1]]));
}
export interface Win { rise?: number; lights?: number; bars?: number; frame?: RGB; t?: number }
/** A window laid on a wall, its panes a little back of its frame. */
export function win(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, o: Win = {}): void {
  const n = o.lights ?? Math.max(1, Math.round(w / 0.5)), q: Opening = { c, w, z0, z1, rise: o.rise }, top = arcPoints(q, 6), h = z1 + (o.rise ?? 0) - z0, t = o.t ?? 0.12;
  const uv = (s: number, z: number): P2 => [(s - c + w / 2) / w * n, Math.min(0.999, (z - z0) / h)];
  b.with({ mat: MAT.pane, ledge: [0, 0], ao: 0.9, color: [0, (o.bars ?? 1) * 32, 100] }, () => {
    for (let i = 0; i + 1 < top.length; i++) { const [s0, a] = top[i], [s1, k] = top[i + 1]; b.poly([at(f, s0, d + 0.02, z0), at(f, s1, d + 0.02, z0), at(f, s1, d + 0.02, k), at(f, s0, d + 0.02, a)], [uv(s0, z0), uv(s1, z0), uv(s1, k), uv(s0, a)]); }
  });
  paint(b, { color: o.frame ?? [240, 238, 230] }, () => {
    b.band(f, [[c - w / 2, z0], ...top, [c + w / 2, z0]], [[c - w / 2 - t, z0], ...(o.rise ? arcPoints(q, 6, t) : [[c - w / 2 - t, z1 + t], [c + w / 2 + t, z1 + t]] as P2[]), [c + w / 2 + t, z0]], d, d + 0.09);
    b.box(f, c - w / 2 - t - 0.05, c + w / 2 + t + 0.05, d, d + 0.14, z0 - 0.12, z0 + 0.01, { bottom: true });
  });
}
/** A row of `n` windows from s0 to s1 with a mullion between. */
export function row(b: Builder, f: Face, d: number, s0: number, s1: number, n: number, z0: number, z1: number, o: Win = {}): void {
  const p = (s1 - s0) / n; for (let i = 0; i < n; i++) win(b, f, d, s0 + p * (i + 0.5), p - 0.24, z0, z1, o);
}
export interface Bay { c: number; w: number; h: number; rise?: number; z0?: number; fill: RGB | 'open'; frame?: RGB; t?: number; leaves?: number }
/** What closes a boat bay, and the frame round it: returns the hole to cut for it. */
export function bay(b: Builder, f: Face, d: number, o: Bay): Opening {
  const z0 = o.z0 ?? 0, q: Opening = { c: o.c, w: o.w, z0, z1: o.h, rise: o.rise, depth: o.fill === 'open' ? 1.4 : 0.35, fill: 'open' }, top = arcPoints(q, 8), e = d - q.depth!, l = o.c - o.w / 2, r = o.c + o.w / 2, zt = o.h + (o.rise ?? 0);
  const dark = o.fill === 'open';
  b.with({ color: dark ? [44, 41, 38] : o.fill as RGB, mat: dark ? MAT.dark : MAT.plain, ledge: [0, 0], ao: dark ? 0.6 : 0.9 }, () => {
    for (let i = 0; i + 1 < top.length; i++) b.poly([at(f, top[i][0], e, z0), at(f, top[i + 1][0], e, z0), at(f, top[i + 1][0], e, top[i + 1][1]), at(f, top[i][0], e, top[i][1])]);
    b.poly([at(f, l, d, z0), at(f, r, d, z0), at(f, r, e, z0), at(f, l, e, z0)]);
  });
  if (!dark) {
    const c = (o.fill as RGB).map(v => v * 0.72) as unknown as RGB, n = o.leaves ?? 1;
    paint(b, { color: c }, () => {
      for (let i = 1; i < 4; i++) b.rect(f, l, r, e + 0.015, z0 + (o.h - z0) * i / 4 - 0.025, z0 + (o.h - z0) * i / 4 + 0.025);
      for (let i = 1; i < n; i++) b.rect(f, l + o.w * i / n - 0.03, l + o.w * i / n + 0.03, e + 0.018, z0, i * 2 === n ? zt : o.h);
    });
    b.with({ mat: MAT.pane, ledge: [0, 0], color: [0, 0, 100] }, () => b.poly([at(f, l + 0.25, e + 0.02, o.h * 0.79), at(f, r - 0.25, e + 0.02, o.h * 0.79), at(f, r - 0.25, e + 0.02, o.h * 0.95), at(f, l + 0.25, e + 0.02, o.h * 0.95)], [[0, 0], [Math.round(o.w), 0], [Math.round(o.w), 0.4], [0, 0.4]]));
  }
  const t = o.t ?? 0.18;
  if (o.frame) paint(b, { color: o.frame }, () => b.band(f, [[l, z0], ...arcPoints(q), [r, z0]], [[l - t, z0], ...(o.rise ? arcPoints(q, 10, t) : [[l - t, o.h + t], [r + t, o.h + t]] as P2[]), [r + t, z0]], d, d + 0.07));
  return q;
}
/** A wall with boat bays, from under the ground up to `z1`. */
export function bays(b: Builder, f: Face, d: number, s0: number, s1: number, z1: number, skin: Skin, list: Bay[]): void {
  const ops = list.map(o => bay(b, f, d, o)); paint(b, skin, () => b.wall(f, d, s0, s1, FOOT, z1, ops));
}
/** Timbers on a wall: each a line of points. */
export function timbers(b: Builder, f: Face, d: number, lines: P2[][], color: RGB, w = 0.2): void { paint(b, { color }, () => { for (const l of lines) stroke(b, f, l, w, d, d + 0.05); }); }
/** A rail of posts, balusters, and a hand rail along a line on the ground. */
export function rail(b: Builder, line: P2[], z: number, color: RGB, o: { h?: number; pitch?: number; cross?: boolean } = {}): void {
  const h = o.h ?? 1, pitch = o.pitch ?? 0.28;
  paint(b, { color }, () => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [p, q] = [line[i], line[i + 1]], len = Math.hypot(q[0] - p[0], q[1] - p[1]), f = face(Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, p[0], p[1]);
      b.box(f, 0, len, -0.05, 0.05, z + h - 0.1, z + h, { bottom: true, back: true }); b.box(f, 0, len, -0.04, 0.04, z + 0.12, z + 0.2, { bottom: true, back: true });
      const posts = Math.max(1, Math.round(len / 2.2)), bars = Math.round(len / pitch);
      for (let k = 0; k <= posts; k++) b.box(f, len * k / posts - 0.07, len * k / posts + 0.07, -0.07, 0.07, z, z + h + 0.08, { back: true });
      if (o.cross) for (let k = 0; k < posts; k++) { const a = len * k / posts, c = len * (k + 1) / posts; stroke(b, f, [[a, z + 0.2], [c, z + h - 0.1]], 0.09, -0.03, 0.03); stroke(b, f, [[a, z + h - 0.1], [c, z + 0.2]], 0.09, -0.03, 0.03); }
      else for (let k = 1; k < bars; k++) b.box(f, len * k / bars - 0.03, len * k / bars + 0.03, -0.03, 0.03, z + 0.2, z + h - 0.1, { top: false });
    }
  });
}
/** A gallery along a front from s0 to s1, `out` deep: its floor at `z`, posts under its edge, and its rail. */
export function gallery(b: Builder, f: Face, d: number, s0: number, s1: number, out: number, z: number, o: { floor: RGB; rail: RGB; posts?: number; brackets?: number; post?: RGB; h?: number }): void {
  paint(b, { color: o.floor }, () => b.box(f, s0, s1, d, d + out, z - 0.3, z, { bottom: true }));
  const p = (s: number, e: number): P2 => at(f, s, e, 0).slice(0, 2) as P2;
  rail(b, [p(s0 + 0.06, d), p(s0 + 0.06, d + out - 0.08), p(s1 - 0.06, d + out - 0.08), p(s1 - 0.06, d)], z, o.rail, { h: o.h });
  paint(b, { color: o.post ?? o.rail }, () => {
    if (o.posts) for (let i = 0; i <= o.posts; i++) { const s = s0 + 0.15 + (s1 - s0 - 0.3) * i / o.posts; b.box(f, s - 0.11, s + 0.11, d + out - 0.35, d + out - 0.13, FOOT, z - 0.3, { back: true, top: false }); }
    if (o.brackets) for (let i = 0; i <= o.brackets; i++) { const s = s0 + 0.2 + (s1 - s0 - 0.4) * i / o.brackets, e = d + out * 0.9; b.beam(at(f, s, d, z - 1.7), at(f, s, e, z - 0.3), 0.16, 0.16, [f.dx * 0.3, f.dy * 0.3, 1]); }
  });
}
/** A dormer on a roof: its front `w` wide at `d` out on face `f`, going back `back` m into the roof. */
export function dormer(b: Builder, f: Face, d: number, c: number, w: number, back: number, z0: number, eave: number, top: number, wall: Skin, roof: Skin, trim: RGB, o: { hip?: boolean; shed?: boolean; n?: number; win?: Win; sill?: number } = {}): void {
  const l = c - w / 2, r = c + w / 2, k = 0.22, e = d + 0.3;
  paint(b, wall, () => { b.box(f, l, r, d - back, d, z0, eave, { top: false }); if (!o.hip && !o.shed) b.poly([at(f, l, d, eave), at(f, r, d, eave), at(f, c, d, top - 0.1)]); });
  row(b, f, d, l + 0.15, r - 0.15, o.n ?? Math.max(1, Math.round(w / 1.1)), o.sill ?? z0 + (eave - z0) * 0.25, eave - 0.2, { t: 0.08, ...o.win });
  const L: P3 = at(f, l - k, e, eave - 0.05), R: P3 = at(f, r + k, e, eave - 0.05), Lb: P3 = at(f, l - k, d - back, eave - 0.05), Rb: P3 = at(f, r + k, d - back, eave - 0.05), left: P3 = [-f.sx, -f.sy, 1.2], right: P3 = [f.sx, f.sy, 1.2];
  if (o.shed) {
    const q: P3[] = [L, R, at(f, r + k, d - back, top), at(f, l - k, d - back, top)];
    paint(b, roof, () => facing(b, q, [0, 0, 1])); paint(b, { color: trim }, () => { b.box(f, l - k, r + k, e - 0.1, e + 0.04, eave - 0.25, eave, { bottom: true }); });
    paint(b, wall, () => { for (const [s, out] of [[l, -1], [r, 1]]) facing(b, [at(f, s, d, eave), at(f, s, d - back, eave), at(f, s, d - back, top)], [f.sx * out, f.sy * out, 0]); });
    return;
  }
  const T: P3 = at(f, c, o.hip ? e - (w / 2 + k) * 0.9 : e, top), Tb: P3 = at(f, c, d - back, top);
  paint(b, roof, () => { facing(b, [L, T, Tb, Lb], left); facing(b, [R, Rb, Tb, T], right); if (o.hip) facing(b, [L, R, T], [f.dx, f.dy, 1]); });
  paint(b, { color: trim }, () => { if (!o.hip) b.band(f, [[l - k, eave - 0.24], [c, top - 0.22], [r + k, eave - 0.24]], [[l - k, eave], [c, top + 0.03], [r + k, eave]], e - 0.1, e + 0.03); else b.box(f, l - k, r + k, e - 0.05, e, eave - 0.2, eave - 0.05, { bottom: true }); });
}
export function chimney(b: Builder, x: number, y: number, w: number, l: number, z0: number, z1: number, skin: Skin = { color: [142, 82, 66], mat: MAT.brick }): void {
  block(b, [x - w / 2, y - l / 2, x + w / 2, y + l / 2], z0, z1 - 0.35, skin);
  block(b, [x - w / 2 - 0.09, y - l / 2 - 0.09, x + w / 2 + 0.09, y + l / 2 + 0.09], z1 - 0.35, z1, skin, { color: [70, 62, 58] });
}
export function pole(b: Builder, x: number, y: number, z0: number, z1: number): void {
  paint(b, { color: [236, 236, 232] }, () => { b.lathe(x, y, [[0.08, z0], [0.05, z1]], 6); }); paint(b, { color: [206, 172, 92] }, () => b.lathe(x, y, [[0.01, z1], [0.12, z1 + 0.12], [0.01, z1 + 0.24]], 6));
}
/** # heuristic: the shells' colours, a white hull most often. */
const HULLS: RGB[] = [[238, 238, 234], [238, 238, 234], [240, 214, 92], [232, 232, 228], [196, 62, 54], [236, 236, 232], [70, 104, 156], [238, 238, 234], [226, 206, 150]];
/** A rack of shells, long way to the river: # heuristic, the shelves and the boats on them; its outline and height are surveyed. */
export function rack(b: Builder, [cx, cy, w, l, h]: readonly number[], roof: RGB | null, seed: number): void {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - l / 2, y1 = cy + l / 2, wood: RGB = [112, 96, 80], n = 4, frames = Math.max(2, Math.round(l / 4)), top = roof ? h - 0.7 : h;
  paint(b, { color: wood }, () => {
    for (let i = 0; i <= frames; i++) {
      const y = y0 + 0.2 + (l - 0.4) * i / frames;
      for (const x of [x0, cx, x1]) b.box(RIVER, x - 0.07, x + 0.07, -y - 0.07, -y + 0.07, FOOT, top, { back: true });
      for (let k = 0; k < n; k++) b.box(RIVER, x0 - 0.1, x1 + 0.1, -y - 0.04, -y + 0.04, 0.35 + (top - 0.5) * k / n, 0.45 + (top - 0.5) * k / n, { bottom: true, back: true });
    }
  });
  for (let k = 0; k < n; k++) for (let j = 0; j < 4; j++) {
    const t = seed * 7 + k * 5 + j * 3; if (t % 6 === 0) continue;   // an empty place
    const z = 0.46 + (top - 0.5) * k / n, x = x0 + w * (j + 0.5) / 4, r = 0.24, a = y0 - 0.7 + (t % 4) * 0.3, e = y1 + 0.5 - (t % 3) * 0.4, m = (a + e) / 2, q = (e - a) * 0.22;
    const ring: P2[] = [[x, a], [x + r, m - q], [x + r, m + q], [x, e], [x - r, m + q], [x - r, m - q]];
    paint(b, { color: HULLS[t % HULLS.length] }, () => { b.poly(ring.map(p => [p[0], p[1], z + 0.3] as P3)); for (let i = 0; i < 6; i++) { const p = ring[i], s = ring[(i + 1) % 6]; b.poly([[p[0], p[1], z], [s[0], s[1], z], [s[0], s[1], z + 0.3], [p[0], p[1], z + 0.3]]); } });
  }
  if (roof) gableRoof(b, { at: [x0 - 0.4, y0 - 0.2, x1 + 0.4, y1 + 0.2], eave: h - 0.6, ridge: h, along: 'y' }, { color: roof, mat: MAT.copper }, roof, { barge: 0.15 });
}
/** The boards a house's boats go down on: level from its sill to the bank's lip, then in one plane to a thin edge just over the river. */
export function ramp(b: Builder, [s0, s1, sill, lip, end, z]: number[], color: RGB): void {
  const f = RIVER, top = -0.04, edge = 0.25, foot = z - edge, line: P2[] = lip > sill ? [[sill, top], [lip, top], [end, z]] : [[sill, top], [end, z]];
  paint(b, { color }, () => { for (let i = 0; i + 1 < line.length; i++) { const [o, a] = line[i], [e, k] = line[i + 1]; facing(b, [at(f, s0, o, a), at(f, s1, o, a), at(f, s1, e, k), at(f, s0, e, k)], [0, 0, 1]); } });
  paint(b, { color: [138, 130, 118] }, () => {
    b.rect(f, s0, s1, end, foot, z);
    for (const [s, w] of [[s0, -1], [s1, 1]]) facing(b, [...line.map(([o, a]) => at(f, s, o, a)), at(f, s, end, foot), at(f, s, sill, foot)], [w, 0, 0]);
  });
}
