/**
 * Where a road goes on at another width, the wider roadway eases into the narrower one (pipeline/width_tapers.py; DESIGN.md
 * 7). The roads layer's meta holds the runs, `tapers`, one row each: the narrower road's index, which of its ends, the run's
 * length, how far the wider road's edge lies from its line on the left and on the right as the run leaves the joint, and
 * the wider road's sidewalk, in metres. `withTapers` adds a strip of road along each side that widens, after the last road,
 * so the roads keep their indices; the narrower road's sidewalk, drawn from the same roads, runs along the strip. A road with
 * heights of its own (a bridge, a ramp: pipeline/terrain.py `profiles`) gives them to its strips (`taperProfiles`).
 * The meta's `closes` rows say how far a road is drawn past its end, so that a bend opens no crack where two pieces meet
 * (`meetEnds`, `meetProfileEnds`).
 */
import type { LayerData } from '../load';

/** A side that widens by less than this is left as it is (metres). */
const LEAST_M = 0.1;
/** How far the strip along a widening side reaches into the narrower road, so that no crack shows between them (metres). */
const LAP_M = 0.5;

type Row = [road: number, end: number, length: number, left: number, right: number, walk: number];

/** The point at `s` metres along the line, and the unit normal to its left there. */
function at(line: number[][], dist: number[], s: number): [number, number, number, number] {
  let k = 1;
  while (k < line.length - 1 && dist[k] < s) k++;
  const [ax, ay] = line[k - 1], [bx, by] = line[k], L = dist[k] - dist[k - 1] || 1, f = (s - dist[k - 1]) / L;
  return [ax + (bx - ax) * f, ay + (by - ay) * f, -(by - ay) / L, (bx - ax) / L];
}

type Close = [road: number, end: number, metres: number];
/** A profile's end this near its road's end is that end, and moves with it (metres). */
const SAME_M = 0.5;

/** Moves the vertex at an end of a line `by` metres on along its last stretch. */
function runOn(p: Float32Array, a: number, b: number, end: number, by: number): void {
  const v = end ? b - 1 : a, w = end ? b - 2 : a + 1, dx = p[v * 2] - p[w * 2], dy = p[v * 2 + 1] - p[w * 2 + 1], L = Math.hypot(dx, dy);
  if (L > 1e-3) { p[v * 2] += dx / L * by; p[v * 2 + 1] += dy / L * by; }
}

/** The roads with each end in `closes` drawn on past its node. */
export function meetEnds(d: LayerData): LayerData {
  const rows = (d.meta as { closes?: Close[] }).closes;
  if (!rows?.length) return d;
  const si = d.arrays.startIndices as Uint32Array, positions = (d.arrays.positions as Float32Array).slice();
  for (const [road, end, by] of rows) if (road < d.count) runOn(positions, si[road], si[road + 1], end, by);
  return { ...d, arrays: { ...d.arrays, positions } };
}

/** The same for the roads' profiles; `d` is the roads as loaded, whose ends tell which of a profile's ends is which. */
export function meetProfileEnds(d: LayerData, prof: LayerData): LayerData {
  const rows = (d.meta as { closes?: Close[] }).closes;
  if (!rows?.length) return prof;
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const psi = prof.arrays.startIndices as Uint32Array, positions = (prof.arrays.positions as Float32Array).slice();
  const src = prof.arrays.src as Uint32Array, which = prof.arrays.which as Uint8Array, of = new Map<number, Close[]>();
  for (const r of rows) of.set(r[0], [...of.get(r[0]) ?? [], r]);
  for (let k = 0; k < prof.count; k++) {
    if (which[k] !== 0 || psi[k + 1] - psi[k] < 2) continue;
    for (const [road, end, by] of of.get(src[k]) ?? []) {
      const v = end ? si[road + 1] - 1 : si[road], w = end ? psi[k + 1] - 1 : psi[k];
      if (Math.hypot(pos[v * 2] - positions[w * 2], pos[v * 2 + 1] - positions[w * 2 + 1]) < SAME_M) runOn(positions, psi[k], psi[k + 1], end, by);
    }
  }
  return { ...prof, arrays: { ...prof.arrays, positions } };
}

/** A tunnel vertex's height is stored less this, and a draped one's is -9999 (pipeline/terrain.py `profiles`). */
const code = (z: number) => (z < -10000 ? 2 : z <= -9000 ? 1 : 0);

/** The profiles with a row for each strip of `withTapers(d)` whose road has one: the road's own heights at the same distance along
 *  it. Without a row a strip on a bridge would be draped on the ground or the water under it. */
export function taperProfiles(d: LayerData, prof: LayerData): LayerData {
  const t = strips(d);
  if (!t) return prof;
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const psi = prof.arrays.startIndices as Uint32Array, ppos = prof.arrays.positions as Float32Array, ptz = prof.arrays.tgz as Float32Array;
  const pto = prof.arrays.tgo as Float32Array | undefined, src = prof.arrays.src as Uint32Array, which = prof.arrays.which as Uint8Array;
  const rows = new Map<number, number[]>(), wanted = new Set(t.map(q => q.road));
  for (let k = 0; k < prof.count; k++) if (which[k] === 0 && wanted.has(src[k])) rows.set(src[k], [...rows.get(src[k]) ?? [], k]);
  const xy: number[] = [], z: number[] = [], o: number[] = [], ends: number[] = [], from: number[] = [], as: number[] = [];
  const v0 = psi[prof.count];
  t.forEach((q, n) => {
    for (const k of rows.get(q.road) ?? []) {
      const a = psi[k], m = psi[k + 1] - a;
      if (m < 2) continue;
      // the profile runs as its road does; a strip's distances are from the end it leaves
      const v = Array.from({ length: m }, (_, j) => (q.end ? a + m - 1 - j : a + j)), s = [0];
      for (let j = 1; j < m; j++) s.push(s[j - 1] + Math.hypot(ppos[v[j] * 2] - ppos[v[j - 1] * 2], ppos[v[j] * 2 + 1] - ppos[v[j - 1] * 2 + 1]));
      const height = (x: number): [number, number] => {
        let j = 1;
        while (j < m - 1 && s[j] < x) j++;
        const f = Math.max(0, Math.min(1, (x - s[j - 1]) / (s[j] - s[j - 1] || 1))), A = v[j - 1], B = v[j];
        if (code(ptz[A]) !== code(ptz[B])) { const C = f < 0.5 ? A : B; return [ptz[C], pto ? pto[C] : 0]; }
        return [ptz[A] + (ptz[B] - ptz[A]) * f, pto ? pto[A] + (pto[B] - pto[A]) * f : 0];
      };
      const first = q.s[0], last = q.s[q.s.length - 1];
      for (const x of [...new Set([...q.s, ...s.filter(x => x > first && x < last)])].sort((x, y) => x - y)) {
        const [px, py] = q.put(x), [h, over] = height(x);
        xy.push(px, py); z.push(h); o.push(over);
      }
      ends.push(v0 + xy.length / 2); from.push(k); as.push(d.count + n);
    }
  });
  if (!from.length) return prof;
  const arrays: LayerData['arrays'] = {};
  for (const [key, a] of Object.entries(prof.arrays)) {
    if (key === 'positions') arrays[key] = joined(ppos.subarray(0, v0 * 2), xy);
    else if (key === 'startIndices') arrays[key] = joined(psi.subarray(0, prof.count + 1), ends);
    else if (key === 'tgz') arrays[key] = joined(ptz.subarray(0, v0), z);
    else if (key === 'tgo') arrays[key] = joined(pto!.subarray(0, v0), o);
    else if (key === 'src') arrays[key] = joined(src.subarray(0, prof.count), as);
    else arrays[key] = joined((a as Float32Array).subarray(0, prof.count), from.map(k => a[k]));
  }
  return { ...prof, count: prof.count + from.length, arrays };
}

/** The profiled roads without their strips, which come last: what decks and piers are built from. */
export function withoutTapers(profiled: LayerData, d: LayerData): LayerData {
  const n = strips(d)?.length ?? 0;
  return n ? { ...profiled, count: profiled.count - n } : profiled;
}

const joined = <T extends Float32Array | Uint32Array | Uint8Array>(a: T, b: number[]): T => {
  const c = new (a.constructor as new (len: number) => T)(a.length + b.length);
  c.set(a); c.set(b, a.length);
  return c;
};

/** One strip: its road, the end it leaves, its width, the distances along the road of its vertices, and the place at a distance. */
interface Strip { road: number; end: number; wide: number; s: number[]; put: (s: number) => [number, number] }

function strips(d: LayerData): Strip[] | null {
  const rows = (d.meta as { tapers?: Row[] }).tapers;
  if (!rows?.length) return null;
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const width = d.arrays.width as Float32Array, out: Strip[] = [];
  for (const [road, end, length, left, right] of rows) {
    if (road >= d.count) continue;
    const line: number[][] = [];
    for (let v = si[road]; v < si[road + 1]; v++) line.push([pos[v * 2], pos[v * 2 + 1]]);
    if (end) line.reverse();
    const dist = [0];
    for (let v = 1; v < line.length; v++) dist.push(dist[v - 1] + Math.hypot(line[v][0] - line[v - 1][0], line[v][1] - line[v - 1][1]));
    const half = width[road] / 2;
    // each side that widens is one strip: its outer edge runs straight from the wider road's corner to the narrower road's
    // edge, and its inner edge lies inside the narrower road
    for (const [side, edge] of [[1, left], [-1, right]]) {
      const over = edge - half;
      if (over < LEAST_M) continue;
      const wide = over + LAP_M, slope = Math.hypot(1, over / length);
      const inset = wide / 2 * slope;                              // half the strip, measured across the road
      const put = (s: number): [number, number] => {
        const [x, y, nx, ny] = at(line, dist, s), off = side * (edge - over * Math.min(1, s / length) - inset);
        return [x + nx * off, y + ny * off];
      };
      // its end is square to the slant: back until its outer corner is at the joint
      out.push({ road, end, wide, put, s: [-wide / 2 * over / length / slope, ...dist.slice(1, -1).filter(s => s > 0 && s < length), Math.min(length, dist[dist.length - 1])] });
    }
  }
  return out.length ? out : null;
}

export function withTapers(d: LayerData): LayerData {
  const t = strips(d);
  if (!t) return d;
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const width = d.arrays.width as Float32Array, walk = d.arrays.walk as Float32Array | undefined;
  const v0 = si[d.count], xy: number[] = [], starts: number[] = [], of = t.map(q => q.road);
  for (const q of t) { starts.push(v0 + xy.length / 2); for (const s of q.s) xy.push(...q.put(s)); }
  const n = of.length, out: LayerData['arrays'] = {};
  for (const [key, a] of Object.entries(d.arrays)) {
    if (key === 'positions') out[key] = joined(pos.subarray(0, v0 * 2), xy);
    else if (key === 'startIndices') out[key] = joined(si.subarray(0, d.count), [...starts, v0 + xy.length / 2]);
    else if (key === 'width') out[key] = joined(width, t.map(q => q.wide));
    else if (key === 'walk') out[key] = joined(walk!, of.map(road => walk![road]));
    else {      // every other array has one value or a few per road: a piece takes its road's
      const size = a.length / d.count;
      if (!Number.isInteger(size) || size < 1) { out[key] = a; continue; }
      const c = new (a.constructor as new (len: number) => typeof a)((d.count + n) * size);
      c.set(a as never);
      of.forEach((road, i) => { for (let q = 0; q < size; q++) c[(d.count + i) * size + q] = a[road * size + q]; });
      out[key] = c;
    }
  }
  return { ...d, count: d.count + n, arrays: out };
}
