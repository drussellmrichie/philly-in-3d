/**
 * Today's buildings for the hosted site, in one file in the entropy coder of entropy.ts (docs/deploy.md, Compression; written by
 * app/tools/pack_site.ts): the arrays of `buildings.json`, building after building, so that what is known of one tells what its next value is
 * likely to be. `walk` is both the writer and the reader. In the order it goes, and what each value is guessed from:
 *
 *  - kind and confidence, from the ring before's; the number of corners, from the two before's; the height and year, from kind and the ring before;
 *  - the outline: a ring's first corner is often one of the ring before's (a shared party wall), and else a step from its first. Each edge
 *    runs along or across the longest edge so far, so it is a length and how far it is off that direction; the last corner but one closes a rectangle;
 *  - the walls' codes, from the two edges before and the edge's length; the surfaces, from the ring before's;
 *  - the roof's cuts (scene/measured.ts), as the numbers they are, heights from the building's height;
 *  - the triangles are not in the file: ears.ts makes them again, and where it would not make the same ones they follow.
 *
 * Every array comes out as the scene has it, but for `start` (packBuildings).
 */
import { clipEars } from './ears';
import { PackStream, PackWriter, type Coder } from './entropy';
import type { ArraySpec, TypedArray } from './load_decode';

/** Rings a chunk: about 150 KB, decoded in some 20 ms. */
const RINGS = 8192;
/** A year from this one on keeps its fraction: the scene fades a building in around its year, and the page with today's city stands at one
 *  moment after the data. An earlier fraction is spread by rule and only ever compared with later years. */
export const WHOLE_BEFORE = 2020;
/** Arrays that are the same value over long runs, as runs of their bits. */
const RUNS = ['end', 'tier', 'rise', 'material', 'cont'] as const;
/** ... and after them the confidence's bits above its lowest two (a mark on a few rings: pipeline/export.py). */
const MARKS = RUNS.length;
/** The arrays a pack holds, all of them needed. */
export const PACKED = ['positions', 'startIndices', 'start', 'height', 'kind', 'conf', 'surf', 'walls', 'roofRing', 'roofCode', 'triangles', 'triangleCount', ...RUNS] as const;

let contexts = 0;
const room = (n: number): number => { const at = contexts; contexts += n; return at; };
const C_KIND = room(64), C_N = room(32 * 16), C_YEAR = room(4 * 8 * 4), C_H = room(8 * 12), C_HL = room(256), C_RUN = room(RUNS.length + 1);
const C_HIT = room(16), C_FX = room(1), C_FY = room(8), C_DIR = room(3 * 4 * 8), C_SIGN = room(2 * 3 * 8 * 8 * 4), C_LEN = room(4), C_CLOSE = room(8), C_OFF = room(2 * 8 * 4);
const C_WALL = room(5 * 5 * 8 * 4 * 4), C_S0 = room(16 * 8 * 4), C_S1 = room(64 * 16), C_TONE = room(4 * 64), C_S2 = room(16);
const C_ROOF = room(2 * 8 * 16), C_EDGE = room(16), C_OP = room(16 * 4 * 8), C_VAL = room(5 * 3), C_CUT = room(2 * 4), C_SLOPE = room(5), C_RIDGE = room(5), C_EARS = room(1), C_TRI = room(1);

const size = (v: number): number => { if (v < 0) v = -v; return v < 2 ? 0 : v < 6 ? 1 : v < 16 ? 2 : v < 40 ? 3 : v < 100 ? 4 : v < 300 ? 5 : 6; };
/** An edge's length (its square, in squared steps), as a wall's code depends on it: too short for a window, a rowhouse's front, ... */
const lengthOf = (d2: number): number => (d2 < 400 ? 0 : d2 < 1600 ? 1 : d2 < 3025 ? 2 : d2 < 6400 ? 3 : d2 < 16900 ? 4 : d2 < 40000 ? 5 : d2 < 160000 ? 6 : 7);
const min = (a: number, b: number): number => (a < b ? a : b);

/** The arrays as the walk fills them. `h`: each height's place among the pack's heights, least first. `V`: the outlines in whole steps. */
interface Work {
  V: Int32Array; P: Float32Array; si: Uint32Array; year: Float32Array; h: Uint16Array; kind: Uint8Array; conf: Uint8Array; surf: Uint8Array; walls: Uint8Array;
  roofRing: Uint32Array; roofCode: Uint8Array; tri: Uint16Array; tc: Uint16Array; runs: Uint32Array[];
  heights: Float32Array; step: number;
  /** places reached: vertex, roof record, byte of the roofs' code, triangle index */
  v: number; rr: number; rc: number; t: number;
  /** what one ring hands to the next: the direction of its longest edge, and whether it had a measured roof */
  ax: number; ay: number; has: number;
  /** the building's height and the last roof height coded, in 0.1 m */
  top: number; last: number;
}

// the writer's own triangles, to compare
let ownEars = new Uint16Array(1024);
const spare = (n: number): Uint16Array => (ownEars.length < n ? (ownEars = new Uint16Array(n * 2)) : ownEars);

/** The next number of the roofs' code (a LEB128 varint, as the scene has it), and one put there. */
function take(w: Work): number { let v = 0, m = 1; for (;;) { const c = w.roofCode[w.rc++]; v += (c & 127) * m; if (c < 128) return v; m *= 128; } }
function put(w: Work, v: number): void { while (v > 127) { w.roofCode[w.rc++] = v % 128 | 128; v = Math.floor(v / 128); } w.roofCode[w.rc++] = v; }

/** One node of a roof's tree of cuts and what is under it. `from`: 0 the whole outline, 1 to 4 a side of a cut. */
function node(io: Coder, w: Work, from: number, depth: number, N: number, reading: boolean): void {
  const t = reading ? 0 : take(w), op = io.symbol(C_OP + (from * 4 + min(depth, 3)) * 8 + N, t % 8), val = Math.floor(t / 8);
  if (op > 4) {
    const at = io.whole(C_CUT + (op - 5) * 4 + min(depth, 3), val);
    if (reading) put(w, at * 8 + op);
    node(io, w, (op - 5) * 2 + 1, depth + 1, N, reading);
    node(io, w, (op - 5) * 2 + 2, depth + 1, N, reading);
    return;
  }
  const z = w.last + io.signed(C_VAL + op * 3 + (depth ? (w.last === w.top ? 1 : 2) : 0), val - w.last);
  w.last = z;
  if (reading) put(w, z * 8 + op);
  if (op) { const x = io.whole(C_SLOPE + op, reading ? 0 : take(w)); if (reading) put(w, x); }
  if (op > 2) { const x = io.whole(C_RIDGE + op, reading ? 0 : take(w)); if (reading) put(w, x); }
}

/** Rings [r0, r1) written from `w` or read into it. */
function walk(io: Coder, w: Work, r0: number, r1: number, reading: boolean): void {
  const { V, P, si, year, h, kind, conf, surf, walls, roofRing, roofCode, tri, tc, heights, step } = w;
  for (let k = 0; k < w.runs.length; k++) {
    const a = w.runs[k];
    for (let r = r0; r < r1;) {
      let n = 1;
      if (!reading) while (r + n < r1 && a[r + n] === a[r]) n++;
      n = io.whole(C_RUN + k, n);
      const x = io.bits(a[r], 32);
      for (let i = 0; i < n; i++) a[r + i] = x;
      r += n;
    }
  }
  for (let r = r0; r < r1; r++) {
    const pk = r ? kind[r - 1] : 0, pc = r ? conf[r - 1] & 3 : 0, pn = r ? si[r] - si[r - 1] - 1 : 0, ppn = r > 1 ? si[r - 1] - si[r - 2] - 1 : 0;
    const kc = io.symbol(C_KIND + pk * 4 + pc, kind[r] * 4 + (conf[r] & 3)), kd = kc >> 2, cf = kc & 3;
    kind[r] = kd; conf[r] = w.runs[MARKS][r] << 2 | cf;
    const n = 3 + io.whole(C_N + min(pn, 31) * 16 + min(ppn, 15), si[r + 1] - si[r] - 4);   // corners, without the closing one
    si[r + 1] = si[r] + n + 1;
    // the year, and its fraction where it has one
    const y0 = Math.floor(year[r]), py = r ? Math.floor(year[r - 1]) : 1900;
    const y = py + io.signed(C_YEAR + (cf * 4 + pc) * 8 + kd, y0 - py);
    year[r] = y + (y >= WHOLE_BEFORE ? io.bits((year[r] - y0) * 128, 7) / 128 : 0);
    const top = io.symbol(C_H + kd * 12 + min(n - 3, 11), h[r] >> 4);
    h[r] = top << 4 | io.symbol(C_HL + top, h[r] & 15);

    // the outline
    const j = w.v, N = min(n, 9) - 2, pj = j - pn - 1;
    let hit = 0;
    if (!reading) for (let k = 0; k < pn && k < 14 && !hit; k++) if (V[(pj + k) * 2] === V[j * 2] && V[(pj + k) * 2 + 1] === V[j * 2 + 1]) hit = k + 1;
    hit = io.symbol(C_HIT + min(pn, 15), hit);
    if (hit) { V[j * 2] = V[(pj + hit - 1) * 2]; V[j * 2 + 1] = V[(pj + hit - 1) * 2 + 1]; }
    else {
      const fx = pn ? V[pj * 2] : 0, fy = pn ? V[pj * 2 + 1] : 0, dx = io.signed(C_FX, V[j * 2] - fx);
      V[j * 2] = fx + dx; V[j * 2 + 1] = fy + io.signed(C_FY + size(dx), V[j * 2 + 1] - fy);
    }
    let ax = w.ax, ay = w.ay, longest = 0, was = 2, s1 = 0, s2 = 0;
    for (let k = 1; k < n; k++) {
      const i = (j + k) * 2, dx = V[i] - V[i - 2], dy = V[i + 1] - V[i - 1];
      const across = io.symbol(C_DIR + (was * 4 + min(k, 3)) * 8 + N, Math.abs(dy * ax - dx * ay) > Math.abs(dx * ax + dy * ay) ? 1 : 0);
      const bx = across ? -ay : ax, by = across ? ax : ay, hor = Math.abs(bx) >= Math.abs(by), bm = hor ? bx : by, bo = hor ? by : bx;
      let main = hor ? dx : dy, sign = 0;
      if (k === n - 1 && n > 3) {
        const guess = Math.round(((V[j * 2] - V[i - 2]) * bx + (V[j * 2 + 1] - V[i - 1]) * by) / (bx * bx + by * by) * bm);
        main = guess + io.signed(C_CLOSE + (n <= 4 ? 0 : n <= 6 ? 2 : 4) + (was !== across ? 1 : 0), main - guess);
      } else {
        sign = io.symbol(C_SIGN + (((across * 3 + was) * 8 + min(k, 5)) * 8 + N) * 4 + s1 * 2 + s2, main < 0 !== bm < 0 ? 1 : 0);
        const len = io.whole(C_LEN + min(k, 2), Math.abs(main));
        main = (bm < 0) !== (sign === 1) ? -len : len;
        s2 = s1; s1 = sign;
      }
      const off = Math.round(main * bo / bm);
      const other = off + io.signed(C_OFF + ((k === 1 ? 0 : 1) * 8 + size(main)) * 4 + (longest === 0 ? 3 : longest > 160000 ? 2 : longest > 10000 ? 1 : 0), (hor ? dy : dx) - off);
      const ex = hor ? main : other, ey = hor ? other : main, l2 = ex * ex + ey * ey;
      V[i] = V[i - 2] + ex; V[i + 1] = V[i - 1] + ey;
      was = across;
      if (l2 > longest) { longest = l2; ax = ex; ay = ey; was = 0; }
    }
    w.ax = ax; w.ay = ay;
    V[(j + n) * 2] = V[j * 2]; V[(j + n) * 2 + 1] = V[j * 2 + 1];
    if (reading) for (let i = j * 2; i < (j + n + 1) * 2; i++) P[i] = V[i] * step;

    // the walls: 0 on the closing vertex
    for (let k = 0, p = 0, q = 0, seen = 0; k < n; k++) {
      const i = (j + k) * 2, dx = V[i + 2] - V[i], dy = V[i + 3] - V[i + 1];
      const x = walls[j + k] = io.symbol(C_WALL + (((p * 5 + q) * 8 + lengthOf(dx * dx + dy * dy)) * 4 + (n === 4 ? 0 : n === 6 ? 1 : n === 8 ? 2 : 3)) * 4 + seen, walls[j + k]);
      if (x === 1 || x === 2) seen |= x;
      q = p; p = min(x, 4);
    }
    walls[j + n] = 0;

    // the surfaces
    const s = r * 3, a0 = r ? surf[s - 3] : 0, a1 = r ? surf[s - 2] : 0, a2 = r ? surf[s - 1] : 0;
    const b0 = surf[s] = io.symbol(C_S0 + ((a0 & 15) * 8 + kd) * 4 + cf, surf[s]);
    const low = io.symbol(C_S1 + (a1 & 63) * 16 + (b0 & 15), surf[s + 1] & 63), tone = io.symbol(C_TONE + (a1 >> 6) * 64 + low, surf[s + 1] >> 6);
    surf[s + 1] = tone << 6 | low;
    surf[s + 2] = io.symbol(C_S2 + ((b0 >> 4 & 3) * 2 + ((low & 7) !== low >> 3 ? 1 : 0)) * 2 + (a2 ? 1 : 0), surf[s + 2]);

    // the roof
    w.has = io.symbol(C_ROOF + (w.has * 8 + kd) * 16 + min(n, 15), w.rr < roofRing.length && roofRing[w.rr] === r ? 1 : 0);
    if (w.has) {
      if (reading && w.rr >= roofRing.length) throw new Error('buildings pack: more roofs than buildings.json says');
      roofRing[w.rr++] = r;
      const edge = io.whole(C_EDGE + min(n, 15), reading ? 0 : take(w));
      if (reading) put(w, edge);
      w.last = w.top = Math.round(heights[h[r]] * 10);
      node(io, w, 0, 0, N, reading);
    }

    // the triangles, where they are not the ones ears.ts makes
    const most = 3 * (n - 1), made = clipEars(P, j, n + 1, reading ? tri : spare(most + 3), reading ? w.t : 0);
    let same = 1;
    if (!reading) { same = made === tc[r] ? 1 : 0; for (let i = 0; i < made && same; i++) if (ownEars[i] !== tri[w.t + i]) same = 0; }
    if (io.symbol(C_EARS, same)) tc[r] = made;
    else { tc[r] = io.bits(tc[r], 16); for (let i = 0; i < tc[r]; i++) tri[w.t + i] = io.whole(C_TRI, tri[w.t + i]); }
    w.t += tc[r];
    w.v = j + n + 1;
  }
}

/** The part of `buildings.json` that says where a pack is: its file, and the heights that come in it, least first. */
export interface PackSpec { file: string; heights: number[] }

const FLOAT_RUNS = new Set<string>(['end', 'rise']);
const bitsOf = (a: TypedArray): Uint32Array => (a instanceof Float32Array ? new Uint32Array(a.buffer, a.byteOffset, a.length) : Uint32Array.from(a));

/** The arrays (as decodeArrays gives them) as a pack. `start` is written as WHOLE_BEFORE says; everything else comes back to the bit. */
export function packBuildings(a: Record<string, TypedArray>, step: number): { bytes: Uint8Array; heights: number[] } {
  const n = a.kind.length, si = a.startIndices as Uint32Array, P = a.positions as Float32Array, height = a.height as Float32Array;
  if (a.kind.some(k => k > 7)) throw new Error('buildings pack: a kind over 7');
  const heights = [...new Set(height)].sort((x, y) => x - y), place = new Map(heights.map((x, i) => [x, i]));
  if (heights.length > 4096) throw new Error(`buildings pack: ${heights.length} heights`);
  const w: Work = {
    V: Int32Array.from(P, x => Math.round(x / step)), P, si, year: Float32Array.from(a.start), h: Uint16Array.from(height, x => place.get(x) as number),
    kind: Uint8Array.from(a.kind), conf: Uint8Array.from(a.conf), surf: Uint8Array.from(a.surf), walls: Uint8Array.from(a.walls),
    roofRing: a.roofRing as Uint32Array, roofCode: a.roofCode as Uint8Array, tri: a.triangles as Uint16Array, tc: a.triangleCount as Uint16Array,
    runs: [...RUNS.map(k => bitsOf(a[k])), Uint32Array.from(a.conf, x => x >> 2)], heights: Float32Array.from(heights), step, v: 0, rr: 0, rc: 0, t: 0, ax: 1, ay: 0, has: 0, top: 0, last: 0 };
  const io = new PackWriter();
  for (let r = 0; r < n; r += RINGS) { walk(io, w, r, Math.min(n, r + RINGS), false); io.endChunk(); }
  // the shortest number that is the same height in the scene's float32
  return { bytes: io.done(), heights: heights.map(x => (Math.fround(Math.round(x * 100) / 100) === x ? Math.round(x * 100) / 100 : x)) };
}

/** Reads a pack as its bytes come in: `push` them, `next` decodes a chunk if one is whole, and `arrays` gives everything at the end. */
export class PackedBuildings {
  private readonly from = new PackStream();
  private readonly w: Work;
  private r = 0;
  private readonly n: number;
  constructor(private readonly specs: Record<string, ArraySpec>, pack: PackSpec) {
    for (const k of PACKED) if (!specs[k]) throw new Error(`buildings pack: no ${k} in buildings.json`);
    const len = (k: string): number => specs[k].length, n = this.n = len('kind');
    this.w = {
      V: new Int32Array(len('positions')), P: new Float32Array(len('positions')), si: new Uint32Array(n + 1), year: new Float32Array(n), h: new Uint16Array(n),
      kind: new Uint8Array(n), conf: new Uint8Array(n), surf: new Uint8Array(n * 3), walls: new Uint8Array(len('walls')),
      roofRing: new Uint32Array(len('roofRing')), roofCode: new Uint8Array(len('roofCode')), tri: new Uint16Array(len('triangles')), tc: new Uint16Array(n),
      runs: Array.from({ length: RUNS.length + 1 }, () => new Uint32Array(n)), heights: Float32Array.from(pack.heights), step: specs.positions.step as number,
      v: 0, rr: 0, rc: 0, t: 0, ax: 1, ay: 0, has: 0, top: 0, last: 0 };
  }
  push(b: Uint8Array): void { this.from.push(b); }
  next(): boolean {
    const io = this.r < this.n ? this.from.next() : null;
    if (!io) return false;
    const to = Math.min(this.n, this.r + RINGS);
    walk(io, this.w, this.r, to, true);
    this.r = to;
    return true;
  }
  arrays(): Record<string, TypedArray> {
    const { w, n, specs } = this, len = (k: string): number => specs[k].length;
    if (this.r !== n || this.from.left || w.v * 2 !== len('positions') || w.rr !== len('roofRing') || w.rc !== len('roofCode') || w.t !== len('triangles')) {
      throw new Error(`buildings pack: ${this.r} of ${n} rings, ${w.v * 2} of ${len('positions')} coordinates, ${this.from.left} bytes left`);
    }
    const height = new Float32Array(n);
    for (let r = 0; r < n; r++) height[r] = w.heights[w.h[r]];
    const out: Record<string, TypedArray> = { positions: w.P, startIndices: w.si, start: w.year, height, kind: w.kind, conf: w.conf, surf: w.surf, walls: w.walls,
      roofRing: w.roofRing, roofCode: w.roofCode, triangles: w.tri, triangleCount: w.tc };
    RUNS.forEach((k, i) => { out[k] = FLOAT_RUNS.has(k) ? new Float32Array(w.runs[i].buffer) : Uint8Array.from(w.runs[i]); });
    return Object.fromEntries(Object.keys(specs).map(k => [k, out[k]]));
  }
}
