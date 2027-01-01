/**
 * The parts the stadiums' near models share (docs/design/landmarks.md, "Stadiums in detail"): banks of seats between two
 * measured lines, solid masses on measured outlines, canopies, signs in plain capitals, and light masts. A stadium's plan
 * (<name>.json, written by tools/make_near_models.py from pipeline/stadium_plans.py) holds what is measured: each deck's
 * front and back line with its heights, each mass's outline and top. The models are closed all round, so the
 * measured blocks they stand for are left out (`sunk`, detail/near.ts).
 */
import { at, face, MAT, norm, cross, type Builder, type Face, type P2, type P3, type RGB } from '../detail/build';
import { flat } from '../detail/film_parts';
import { run } from '../detail/order';

export interface Deck { name: string; closed?: boolean; front: number[][]; back: number[][] }
export interface Mass { name: string; ring: number[][]; z: number; z0?: number }
export interface Plan { place: { origin: number[]; east: number[] }; decks: Deck[]; masses: Mass[] }

export const CONCRETE: RGB = [184, 179, 168], PALE: RGB = [204, 200, 190], STEEL: RGB = [82, 88, 92], DARK: RGB = [52, 56, 60];
const ROW = 0.85, AISLE = 11;   // # heuristic: a row's depth and the sections' width (config.SEATS has the same row)

const mix = (a: number[], b: number[], t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const dist = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const up = (p: number[], z: number): P3 => [p[0], p[1], z];

export interface DeckLook {
  seat: RGB | ((i: number) => RGB); sect?: number;
  /** How far down the wall under the front row goes, and its colour. */
  foot?: number; wall?: RGB; wallMat?: number;
  /** The front rail's height, the back wall's, and how much darker the back rows are (under a deck above). */
  rail?: number; rim?: number; shade?: number;
  /** The outside of the wall behind the last row, down to this height (to `foot` without it), and its material. */
  behind?: number; behindMat?: number; behindColor?: RGB;
  /** Gangways through the seats: how far up the bank, in one of every so many sections. */
  gang?: [number, number];
  /** The ends' walls go down to this height, and what faces them outside (the wall's own colour without it). */
  ends?: number; endWall?: { color: RGB; mat: number };
}
/** A bank of seats: one flat surface to a section, its rows and aisles drawn on it (seat_shader.ts), with the wall under its
 *  first row, the rail over it, the wall behind its last, and its two ends. */
export function deck(b: Builder, d: Deck, look: DeckLook): void {
  const n = d.front.length, m = d.closed ? n : n - 1, foot = look.foot ?? -2, wall = look.wall ?? CONCRETE, sect = look.sect ?? AISLE;
  let count = 0;
  for (let i = 0; i < m; i++) {
    const j = (i + 1) % n, f0 = d.front[i], f1 = d.front[j], b0 = d.back[i], b1 = d.back[j];
    const parts = Math.max(1, Math.round((dist(f0, f1) + dist(b0, b1)) / 2 / sect)), rows = Math.max(2, Math.round(depth(f0, f1, b0, b1) / ROW));
    const seat = typeof look.seat === 'function' ? look.seat(i) : look.seat;
    for (let k = 0; k < parts; k++) {
      const t0 = k / parts, t1 = (k + 1) / parts, p = [mix(f0, f1, t0), mix(f0, f1, t1), mix(b0, b1, t1), mix(b0, b1, t0)];
      const nn = norm(cross([p[1][0] - p[3][0], p[1][1] - p[3][1], p[1][2] - p[3][2]], [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]]));
      const s = nn[2] < 0 ? -1 : 1, nv: P3 = [nn[0] * s, nn[1] * s, nn[2] * s], id: number[] = [], back = 1 - (look.shade ?? 0.1);
      b.with({ mat: MAT.seat, color: seat, ledge: [0, 0] }, () => {
        ([[p[0], k, 0, 1], [p[1], k + 1, 0, 1], [p[2], k + 1, rows, back], [p[3], k, rows, back]] as [P3, number, number, number][])
          .forEach(([q, u, v, ao]) => b.with({ ao }, () => id.push(b.vert(q, nv, [u, v]))));
      });
      if (s > 0) { b.tri(id[0], id[1], id[2]); b.tri(id[0], id[2], id[3]); } else { b.tri(id[0], id[2], id[1]); b.tri(id[0], id[3], id[2]); }
      count++;
      if (look.gang && count % look.gang[1] === 0) gangway(b, mix(p[0], p[3], look.gang[0]), mix(p[1], p[2], look.gang[0]), mix(p[0], p[3], look.gang[0] + 2.6 / Math.max(6, dist(p[0], p[3]))));
    }
    const rail = look.rail ?? 0.9, inward = side(f0, f1, b0);
    b.with({ color: wall, mat: (look.wallMat ?? MAT.plain) as never, ledge: [0, 0] }, () => {
      strip(b, f0, f1, foot, rail, inward);                                    // the wall under the first row, up to its rail
      strip(b, b0, b1, null, look.rim ?? 1.1, inward);                          // the inside of the wall behind the last
    });
    b.with({ color: look.behindColor ?? wall, mat: (look.behindMat ?? MAT.plain) as never, ledge: [0, 0] }, () => strip(b, b0, b1, look.behind ?? foot, look.rim ?? 1.1, -inward, -0.35));
    b.with({ color: wall, mat: MAT.plain }, () => {
      cap(b, f0, f1, rail, 0.25, -inward); cap(b, b0, b1, look.rim ?? 1.1, 0.35, -inward);
      strip(b, up(f0, f0[2]), up(f1, f1[2]), null, rail, -inward, -0.25);
    });
  }
  if (d.closed) return;
  // the ends: a wall that follows the rake, a step above it, facing out from the bank (only front faces are drawn)
  for (const [e, o] of [[0, 1], [n - 1, n - 2]]) {
    const f = d.front[e], k = d.back[e], s = side(f, k, d.front[o]);
    b.with({ color: wall, mat: MAT.plain, ledge: [0, 0] }, () => {
      b.with(look.endWall ? { color: look.endWall.color, mat: look.endWall.mat as never } : {}, () => strip(b, f, k, look.ends ?? foot, 1.0, s, -0.3)); strip(b, f, k, null, 1.0, -s); cap(b, f, k, 1.0, 0.3, s);
      for (const [p, q] of [[f, k], [k, f]]) edge(b, p, q, look.ends ?? foot, 1.0, 0.3, p === f ? s : -s);
    });
  }
}
function depth(f0: number[], f1: number[], b0: number[], b1: number[]): number {
  const m = mix(f0, f1, 0.5), k = mix(b0, b1, 0.5), l = dist(f0, f1) || 1;
  return Math.abs((f1[0] - f0[0]) * (k[1] - m[1]) - (f1[1] - f0[1]) * (k[0] - m[0])) / l;
}
/** The narrow end of a wall `w` thick at `p`, facing away from `q`; the wall's thickness lies to the right of p to q for `way` 1. */
function edge(b: Builder, p: number[], q: number[], z0: number, over: number, w: number, way: number): void {
  const l = dist(p, q) || 1, o = [p[0] + (q[1] - p[1]) / l * way * w, p[1] - (q[0] - p[0]) / l * way * w, p[2]];
  strip(b, p, o, z0, over, way);
}
/** 1 where `p` is on the left of the way from a to b, else -1. */
const side = (a: number[], b: number[], p: number[]) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0 ? 1 : -1);
/** A wall over a line whose height varies: from `z0` (or the line itself) to `over` above it, facing right of a to b for
 *  `way` 1 and left for -1; `off` metres toward the way it does not face. */
export function strip(b: Builder, a: number[], c: number[], z0: number | null, over: number, way: number, off = 0): void {
  const l = dist(a, c) || 1, nx = (c[1] - a[1]) / l * way, ny = -(c[0] - a[0]) / l * way, s = (p: number[]): number[] => [p[0] - nx * off, p[1] - ny * off, p[2]];
  const [p, q] = way > 0 ? [s(a), s(c)] : [s(c), s(a)];
  b.poly([up(p, z0 ?? p[2] - 0.15), up(q, z0 ?? q[2] - 0.15), up(q, q[2] + over), up(p, p[2] + over)]);
}
function cap(b: Builder, a: number[], c: number[], over: number, w: number, way: number): void {
  const l = dist(a, c) || 1, nx = (c[1] - a[1]) / l * way * w, ny = -(c[0] - a[0]) / l * way * w;
  const q: P3[] = [[a[0], a[1], a[2] + over], [c[0], c[1], c[2] + over], [c[0] + nx, c[1] + ny, c[2] + over], [a[0] + nx, a[1] + ny, a[2] + over]];
  b.poly(way > 0 ? q.reverse() : q);
}
/** The mouth of a gangway in a bank: three low walls round a dark opening. */
function gangway(b: Builder, l: P3, r: P3, back: P3): void {
  const c = mix(l, r, 0.5), len = dist(l, r) || 1, u = [(r[0] - l[0]) / len, (r[1] - l[1]) / len], v = [back[0] - l[0], back[1] - l[1]], h = 1.15, z1 = Math.max(back[2], l[2]) + 0.7;
  const p = (s: number, t: number, z: number): P3 => [c[0] + u[0] * s * h + v[0] * t, c[1] + u[1] * s * h + v[1] * t, z];
  const ccw = u[0] * v[1] - u[1] * v[0] > 0, put = (q: P3[]) => b.poly(ccw ? q : q.reverse()), z0 = Math.min(l[2], back[2]) - 0.3;
  b.with({ color: PALE, mat: MAT.plain, ledge: [0, 0], ao: 0.95 }, () => {
    put([p(-1, 1, z1), p(-1, 0, z1), p(-1, 0, z0), p(-1, 1, z0)]); put([p(1, 0, z1), p(1, 1, z1), p(1, 1, z0), p(1, 0, z0)]);
    put([p(-1.25, 1, z1), p(-1.25, 0, z1), p(-0.8, 0, z1), p(-0.8, 0.82, z1), p(-1.25, 1, z1)].slice(0, 4)); put([p(0.8, 0, z1), p(1.25, 0, z1), p(1.25, 1, z1), p(0.8, 0.82, z1)]);
    put([p(-0.8, 0.82, z1), p(0.8, 0.82, z1), p(1.25, 1, z1), p(-1.25, 1, z1)]);
  });
  b.with({ color: DARK, mat: MAT.dark, ao: 0.4 }, () => { put([p(-0.8, 0.02, z1 - 0.12), p(0.8, 0.02, z1 - 0.12), p(0.8, 0.82, z1 - 0.12), p(-0.8, 0.82, z1 - 0.12)]); put([p(-1, 0, z0), p(1, 0, z0), p(1, 0, z1 - 0.12), p(-1, 0, z1 - 0.12)]); });
}

/** Counter-clockwise from above. */
export function ccw(ring: number[][]): P2[] {
  let a = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; a += p[0] * q[1] - q[0] * p[1]; });
  const r = ring.map(p => [p[0], p[1]] as P2);
  return a < 0 ? r.reverse() : r;
}
/** The faces of a mass's walls, each with its length, its outside on the right. */
export const walls = (ring: number[][]): { f: Face; l: number }[] => { const r = ccw(ring); return r.map((p, i) => run(p, r[(i + 1) % r.length])); };
/** A mass on its outline: walls (or `wall` for each), a roof, and a parapet over the edge. */
export function block(b: Builder, m: Mass, o: { z0?: number; roof?: RGB; roofMat?: number; lip?: number; wall?: (f: Face, l: number, i: number) => void } = {}): void {
  const z0 = o.z0 ?? m.z0 ?? -2, lip = o.lip ?? 0.8, r = ccw(m.ring);
  walls(m.ring).forEach(({ f, l }, i) => {
    if (o.wall) o.wall(f, l, i); else b.rect(f, 0, l, 0, z0, m.z);
    if (lip > 0) { b.rect(f, 0, l, 0, m.z, m.z + lip); b.with({ ao: b.ao * 0.85 }, () => b.poly([at(f, l, -0.3, m.z), at(f, 0, -0.3, m.z), at(f, 0, -0.3, m.z + lip), at(f, l, -0.3, m.z + lip)])); b.poly([at(f, 0, 0, m.z + lip), at(f, l, 0, m.z + lip), at(f, l, -0.3, m.z + lip), at(f, 0, -0.3, m.z + lip)]); }
  });
  b.with({ color: o.roof ?? CONCRETE, mat: (o.roofMat ?? MAT.roof) as never, ledge: [0, 0] }, () => flat(b, r, m.z));
}
/** An open structure of floors: slabs with their edges, dark between them, and posts. */
export function floors(b: Builder, f: Face, l: number, z0: number, z1: number, storey: number, o: { slab?: RGB; post?: RGB; every?: number; back?: RGB; deep?: number } = {}): void {
  const n = Math.max(1, Math.round((z1 - z0) / storey)), h = (z1 - z0) / n, d = o.deep ?? 0.7;
  b.with({ color: o.back ?? [46, 50, 54], mat: MAT.plain, ao: 0.5, ledge: [0, 0] }, () => b.rect(f, 0, l, -d, z0, z1));
  b.with({ color: o.slab ?? CONCRETE, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 1; i <= n; i++) b.box(f, 0, l, -d, 0.05, z0 + i * h - 1.5, z0 + i * h, { bottom: true }); });
  const k = Math.max(1, Math.round(l / (o.every ?? 9)));
  b.with({ color: o.post ?? STEEL, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i <= k; i++) { const s = Math.max(0.35, Math.min(l - 0.35, i * l / k)); b.box(f, s - 0.35, s + 0.35, -d, 0.2, z0, z1, { top: false }); } });
}
/** A bar from one point to another, square in section, in four faces. */
export function bar(b: Builder, p: P3, q: P3, w: number): void {
  const t = norm([q[0] - p[0], q[1] - p[1], q[2] - p[2]]), u = norm(cross(t, Math.abs(t[2]) > 0.95 ? [1, 0, 0] : [0, 0, 1])), v = cross(u, t), h = w / 2;
  const c = (e: P3, i: number, j: number): P3 => [e[0] + (u[0] * i + v[0] * j) * h, e[1] + (u[1] * i + v[1] * j) * h, e[2] + (u[2] * i + v[2] * j) * h];
  for (const [i0, j0, i1, j1] of [[-1, 1, 1, 1], [1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1]]) b.poly([c(p, i0, j0), c(p, i1, j1), c(q, i1, j1), c(q, i0, j0)]);
}
/** A slab between two lines of points: its top, its underside, and its edges. */
export function slab(b: Builder, p: number[][], q: number[][], th: number, under?: RGB): void {
  const s = side(p[0], p[1], q[0]) > 0, put = (r: P3[], keep: boolean) => b.poly(keep ? r : r.reverse()), lo = (v: number[]): P3 => [v[0], v[1], v[2] - th], hi = (v: number[]): P3 => [v[0], v[1], v[2]];
  for (let i = 0; i + 1 < p.length; i++) {
    put([hi(p[i]), hi(p[i + 1]), hi(q[i + 1]), hi(q[i])], s);
    b.with({ ao: b.ao * 0.7, ...(under ? { color: under } : {}) }, () => put([lo(p[i]), lo(q[i]), lo(q[i + 1]), lo(p[i + 1])], s));
    put([lo(p[i]), lo(p[i + 1]), hi(p[i + 1]), hi(p[i])], s); put([lo(q[i + 1]), lo(q[i]), hi(q[i]), hi(q[i + 1])], s);
  }
  const e = p.length - 1;
  put([lo(q[0]), lo(p[0]), hi(p[0]), hi(q[0])], s); put([lo(p[e]), lo(q[e]), hi(q[e]), hi(p[e])], s);
}

// Plain capitals five wide and seven high, a row to a number, the leftmost cell the highest bit
const GLYPHS: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30], E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 14], H: [17, 17, 17, 31, 17, 17, 17], I: [14, 4, 4, 4, 4, 4, 14], K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31], M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 25, 21, 19, 19, 17], O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  R: [30, 17, 17, 30, 20, 18, 17], S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4], U: [17, 17, 17, 17, 17, 17, 14], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31], 0: [14, 17, 17, 17, 17, 17, 14], 1: [4, 12, 4, 4, 4, 4, 14], 2: [14, 17, 1, 6, 8, 16, 31],
  3: [30, 1, 1, 14, 1, 1, 30], 4: [18, 18, 18, 31, 2, 2, 2], 5: [31, 16, 30, 1, 1, 17, 14],
};
/** Words in plain capitals, centred on `c`, `w` wide or `h` high (whichever is smaller), along `u` with their heads toward `v`. */
export function letters(b: Builder, text: string, c: P3, u: P3, v: P3, w: number, h: number): void {
  const cols = text.length * 6 - 1, k = Math.min(w / cols, h / 7), x0 = -cols * k / 2, y0 = -7 * k / 2;
  const p = (x: number, y: number): P3 => [c[0] + u[0] * x + v[0] * y, c[1] + u[1] * x + v[1] * y, c[2] + u[2] * x + v[2] * y];
  [...text].forEach((ch, i) => {
    const g = GLYPHS[ch]; if (!g) return;
    const open = new Map<string, number>(), done: number[][] = [];   // strokes: runs along a row, joined down the rows they share
    for (let r = 0; r <= 7; r++) {
      const runs = new Set<string>();
      if (r < 7) for (let a = 0; a < 5; a++) if (g[r] & (16 >> a)) { let e = a; while (e < 4 && g[r] & (16 >> (e + 1))) e++; runs.add(`${a},${e + 1}`); a = e; }
      for (const [q, r0] of open) if (!runs.has(q)) { done.push([...q.split(',').map(Number), r0, r]); open.delete(q); }
      for (const q of runs) if (!open.has(q)) open.set(q, r);
    }
    for (const [a, e, r0, r1] of done) { const x = x0 + i * 6 * k; b.poly([p(x + a * k, y0 + (7 - r1) * k), p(x + e * k, y0 + (7 - r1) * k), p(x + e * k, y0 + (7 - r0) * k), p(x + a * k, y0 + (7 - r0) * k)]); }
  });
}
/** Words on a wall's face. */
export const sign = (b: Builder, text: string, f: Face, s: number, d: number, z: number, w: number, h: number) => letters(b, text, at(f, s, d, z), [f.sx, f.sy, 0], [0, 0, 1], w, h);

/** A video board on a face: a dark frame, and a lit screen of a few plain panels. */
export function board(b: Builder, f: Face, s0: number, s1: number, d: number, z0: number, z1: number, panels: [number, number, RGB][], words?: string): void {
  b.with({ color: [30, 33, 36], mat: MAT.plain, ledge: [0, 0] }, () => b.box(f, s0 - 0.4, s1 + 0.4, d, d + 0.6, z0 - 0.4, z1 + 0.4, { back: true, bottom: true }));
  for (const [a, e, color] of panels) b.with({ color, mat: MAT.glow, ledge: [0, 0] }, () => b.rect(f, s0 + (s1 - s0) * a, s0 + (s1 - s0) * e, d + 0.66, z0, z1));
  if (words) b.with({ color: [225, 232, 232], mat: MAT.glow, ledge: [0, 0] }, () => sign(b, words, f, (s0 + s1) / 2, d + 0.72, (z0 + z1) / 2, (s1 - s0) * 0.5, (z1 - z0) * 0.55));
}
/** A light mast: a pole and a bank of lamps facing along the face's outside. */
export function mast(b: Builder, f: Face, s: number, d: number, z0: number, z1: number, w: number, h: number): void {
  b.with({ color: STEEL, mat: MAT.plain, ledge: [0, 0] }, () => { b.box(f, s - 0.16, s + 0.16, d - 0.16, d + 0.16, z0, z1, { back: true }); b.box(f, s - w / 2, s + w / 2, d - 0.1, d + 0.35, z1 - h, z1, { back: true, bottom: true }); });
  b.with({ color: [238, 238, 230], mat: MAT.plain }, () => b.rect(f, s - w / 2 + 0.12, s + w / 2 - 0.12, d + 0.38, z1 - h + 0.12, z1 - 0.12));
}
/** A goal: the crossbar 10 ft up and 18 ft 6 in wide, the uprights 35 ft over it, on a post set back along `out`. */
export function goal(b: Builder, [x, y, z]: P3, out: P3, along: P3): void {
  const FT = 0.3048, w = 9.25 * FT, c = z + 10 * FT, t = c + 35 * FT, q = (s: number, d: number, h: number): P3 => [x + along[0] * s + out[0] * d, y + along[1] * s + out[1] * d, h];
  b.with({ color: [236, 200, 60], mat: MAT.plain, ledge: [0, 0] }, () => {
    bar(b, q(0, 2, z), q(0, 2, c - 0.7), 0.3); bar(b, q(0, 2, c - 0.7), q(0, 0, c), 0.3); bar(b, q(-w, 0, c), q(w, 0, c), 0.18);
    for (const e of [-1, 1]) bar(b, q(e * w, 0, c), q(e * w, 0, t), 0.13);
  });
}
/** A level surface of turf or paint. */
export function lawn(b: Builder, ring: number[][], z: number, color: RGB, stripe?: (p: P2) => number): void {
  const r = ccw(ring);
  b.with({ color, mat: MAT.turf, ledge: [0, 0] }, () => {
    flatAux(b, r, z, stripe ? p => [stripe(p), 0] : () => [-1, 0]);
  });
}
/** `flat` with a shader coordinate at each corner. */
export function flatAux(b: Builder, ring: P2[], z: number, aux: (p: P2) => P2): void {
  const put = b.vert.bind(b), own = Object.create(b) as Builder;
  own.vert = (p, n) => put(p, n, aux([p[0], p[1]])); own.tri = b.tri.bind(b);
  flat(own, ring, z);
}
/** A football field with its white border, 120 by 53 1/3 yards about (cx, cy), its length along y, or along x where `turn`. */
export function gridiron(b: Builder, cx: number, cy: number, z: number, ends: RGB, words: [string, string], o: { grass?: RGB; ink?: RGB; turn?: boolean } = {}): void {
  const Y = 0.9144, X = 28.67, t = o.turn, d = (x: number, y: number): P3 => (t ? [y, -x, 0] : [x, y, 0]), p = (x: number, y: number, h = 0): P3 => { const [a, e] = d(x * Y, y * Y); return [cx + a, cy + e, z + h]; };
  const q = (y0: number, y1: number, color: RGB) => b.with({ color, mat: MAT.gridiron, ledge: [0, 0] }, () => b.poly([p(-X, y0), p(X, y0), p(X, y1), p(-X, y1)], [[-X, y0], [X, y0], [X, y1], [-X, y1]]));
  q(-50, 50, o.grass ?? [88, 128, 62]); q(50, 62, ends); q(-62, -50, ends);
  b.with({ color: o.ink ?? [240, 240, 236], mat: MAT.plain, ledge: [0, 0] }, () => { letters(b, words[0], p(0, 55, 0.1), d(-1, 0), d(0, -1), 40 * Y, 6.5 * Y); letters(b, words[1], p(0, -55, 0.1), d(1, 0), d(0, 1), 40 * Y, 6.5 * Y); });
  b.with({ color: [240, 240, 236], mat: MAT.plain, ledge: [0, 0] }, () => { for (const k of [-4, -3, -2, -1, 0, 1, 2, 3, 4]) for (const e of [-1, 1]) letters(b, `${5 - Math.abs(k)} 0`, p(e * 16, k * 10, 0.08), d(0, e), d(-e, 0), 5 * Y, 2 * Y); });
  goal(b, p(0, 60), d(0, 1), d(1, 0)); goal(b, p(0, -60), d(0, -1), d(1, 0));
}

/** A pane of window glass on a face (the shared glass surface takes metres from its middle and its sill). */
export function pane(b: Builder, f: Face, s0: number, s1: number, d: number, z0: number, z1: number): void {
  const w = (s1 - s0) / 2, h = z1 - z0;
  b.with({ color: [120, 92, 0], mat: MAT.glass, ledge: [0, 0] }, () => b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)], [[-w, 0], [w, 0], [w, h], [-w, h]]));
}
/** A roof curved over a four-cornered block, its crest along the first side; the walls' ends close it. */
export function vault(b: Builder, ring: number[][], eave: number, crest: number, roof: RGB, wall: RGB, wallMat: number): void {
  const [p, q, r, s] = ccw(ring), n = 8, e = 0.5, z = (t: number) => eave + (crest - eave) * (1 - (2 * t - 1) ** 2), l = (u: P2, v: P2, t: number): P2 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t];
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, a = l(p, s, t0), c = l(q, r, t0), d = l(q, r, t1), g = l(p, s, t1);
    b.with({ color: roof, mat: MAT.iron, ledge: [0, 0] }, () => b.poly([[...a, z(t0)], [...c, z(t0)], [...d, z(t1)], [...g, z(t1)]]));
    b.with({ color: wall, mat: wallMat as never, ledge: [0, 0] }, () => { b.poly([[...c, eave - e], [...d, eave - e], [...d, z(t1)], [...c, z(t0)]]); b.poly([[...g, eave - e], [...a, eave - e], [...a, z(t0)], [...g, z(t1)]]); });
  }
}
/** A tower of lamps: two lattice legs with crossed braces between them, and the bank of lamps at the top, facing the face's outside. */
export function lamps(b: Builder, f: Face, s: number, d: number, z0: number, z1: number, w: number, h: number, steel: RGB = STEEL): void {
  const p = (x: number, y: number, z: number) => at(f, s + x, d + y, z);
  b.with({ color: steel, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (const e of [-1, 1]) for (const g of [-1.1, 0]) bar(b, p(e * w / 2, g, z0), p(e * w / 2, g, z1), 0.35);
    const n = Math.max(1, Math.round((z1 - h - z0) / 5)), k = (z1 - h - z0) / n;
    for (let i = 0; i < n; i++) { const a = z0 + i * k, c = a + k; bar(b, p(-w / 2, 0, a), p(w / 2, 0, c), 0.2); bar(b, p(w / 2, 0, a), p(-w / 2, 0, c), 0.2); bar(b, p(-w / 2, 0, c), p(w / 2, 0, c), 0.28); for (const e of [-1, 1]) bar(b, p(e * w / 2, 0, a), p(e * w / 2, -1.1, c), 0.18); }
    b.box({ ...f, ox: p(0, 0, 0)[0], oy: p(0, 0, 0)[1] }, -w / 2, w / 2, -0.3, 0.15, z1 - h, z1, { back: true, bottom: true });
  });
  const rows = 5, cols = Math.round(w / 1.1);
  b.with({ color: [242, 242, 234], mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) { const x = -w / 2 + (i + 0.5) * w / cols, z = z1 - h + (j + 0.5) * h / rows, r = 0.32; b.poly([p(x - r, 0.2, z - r), p(x + r, 0.2, z - r), p(x + r, 0.2, z + r), p(x - r, 0.2, z + r)]); } });
}
