/**
 * The buildings' roof triangles from the export (pipeline/geom.py ring_triangles), handed to deck.gl so that it does
 * not triangulate the city with earcut on the main thread whenever a buildings layer is made (reports/jitter.md: a
 * zoom-gated layer's return, the first pass over 2026).
 *
 * A bundle carries `triangles` (uint16 vertex indices local to their ring, three per triangle, ring after ring) and
 * `triangleCount` (each ring's count of them). Local indices survive reordering (scene/tiles.ts) unchanged. A layer's binary data gets them as deck.gl takes pre-triangulated data
 * (deck.gl 9.4 PolygonTesselator: with `_normalize: false`, an `indices` attribute is used as it is): absolute vertex
 * indices of the layer's own vertices, Uint32, polygon after polygon. `indexStarts` (each polygon's first index) rides
 * along for the tiles' prefix (live.ts PrefixPolygonLayer).
 *
 * A bundle without them (an older export) is drawn as before: deck.gl triangulates it.
 */
import type { LayerData } from '../load';
import type { BinAttr } from './gpu_data';

/** Polygons' triangles: polygon p's are `local[from[p] .. from[p] + n[p])`, indices into its own vertices. */
export interface Triangles { local: Uint16Array; from: Uint32Array; n: ArrayLike<number> }

const bundleCache = new WeakMap<LayerData, Triangles | null>();
/** The triangles of bundle `b`'s rings, or null when it has none (or they do not fit it). Cached per bundle. */
export function bundleTriangles(b: LayerData): Triangles | null {
  const hit = bundleCache.get(b);
  if (hit !== undefined) return hit;
  const out = trianglesOf(b);
  bundleCache.set(b, out);
  return out;
}
function trianglesOf(b: LayerData): Triangles | null {
  const local = b.arrays.triangles as Uint16Array | undefined, n = b.arrays.triangleCount as Uint16Array | undefined;
  let out: Triangles | null = null;
  if (local && n && n.length === b.count) {
    const from = triangleStarts(n);
    if (from[b.count] === local.length) out = { local, from, n };
  }
  return out;
}

/** Each ring's first index (and the total at the end), from the counts. */
export function triangleStarts(n: ArrayLike<number>): Uint32Array {
  const from = new Uint32Array(n.length + 1);
  for (let i = 0; i < n.length; i++) from[i + 1] = from[i] + n[i];
  return from;
}

/** The polygons of a set made of whole rings of bundle `b` (`owner`: each vertex's ring; the set's polygon p is ring
 *  owner[startIndices[p]] with all its vertices, in order: scene/lod.ts the tall set). Null when `b` has none. */
const ownedCache = new WeakMap<object, Triangles | null>();
export function ownedTriangles(b: LayerData, s: { count: number; startIndices: Uint32Array; owner: Uint32Array }): Triangles | null {
  const hit = ownedCache.get(s);
  if (hit !== undefined) return hit;
  const t = bundleTriangles(b);
  if (!t) { ownedCache.set(s, null); return null; }
  const from = new Uint32Array(s.count), n = new Uint16Array(s.count);
  for (let p = 0; p < s.count; p++) {
    const r = s.owner[s.startIndices[p]];
    from[p] = t.from[r]; n[p] = t.n[r];
  }
  const out = { local: t.local, from, n };
  ownedCache.set(s, out);
  return out;
}

/** deck.gl's `indices` for polygons [i0, i1) of data whose vertices start at `startIndices`, rebased so the first
 *  polygon's first vertex is 0; with each polygon's first index. Cached per triangles and range, so the kinds drawn
 *  from one tile (buildings, shadows, contact shading) share one copy. */
const indexCache = new WeakMap<Triangles, Map<string, { indices: Uint32Array; indexStarts: Uint32Array }>>();
export function indicesOf(t: Triangles, startIndices: ArrayLike<number>, i0: number, i1: number): { indices: Uint32Array; indexStarts: Uint32Array } {
  let m = indexCache.get(t);
  if (!m) indexCache.set(t, m = new Map());
  const key = `${i0}:${i1}`;
  const hit = m.get(key);
  if (hit) return hit;
  const out = makeIndices(t, startIndices, i0, i1);
  m.set(key, out);
  return out;
}

const tileCache = new WeakMap<Triangles, Map<string, WeakRef<BinAttr & { indexStarts: Uint32Array }>>>();
/** A tile's `indices` as one attribute for every kind drawn from it, kept only while a layer's data holds it (its array
 *  is let go once it is on the GPU: gpu_data.ts), and each polygon's first index, which the prefix reads (live.ts). */
export function tileIndices(t: Triangles, startIndices: ArrayLike<number>, i0: number, i1: number): { indices: BinAttr; indexStarts: Uint32Array } {
  let m = tileCache.get(t);
  if (!m) tileCache.set(t, m = new Map());
  const key = `${i0}:${i1}`;
  let a = m.get(key)?.deref();
  if (!a) {
    const { indices, indexStarts } = makeIndices(t, startIndices, i0, i1);
    m.set(key, new WeakRef(a = { value: indices, size: 1, indexStarts }));
  }
  return { indices: a, indexStarts: a.indexStarts };
}

function makeIndices(t: Triangles, startIndices: ArrayLike<number>, i0: number, i1: number): { indices: Uint32Array; indexStarts: Uint32Array } {
  const v0 = startIndices[i0];
  let total = 0;
  for (let p = i0; p < i1; p++) total += t.n[p];
  const indices = new Uint32Array(total), indexStarts = new Uint32Array(i1 - i0 + 1);
  let o = 0;
  for (let p = i0; p < i1; p++) {
    indexStarts[p - i0] = o;
    const base = startIndices[p] - v0;
    for (let j = t.from[p], e = j + t.n[p]; j < e; j++) indices[o++] = t.local[j] + base;
  }
  indexStarts[i1 - i0] = o;
  return { indices, indexStarts };
}

/** The arrays of `b` reordered by `order` (the k-th ring of the result is ring order[k]): `triangles` moved with
 *  their rings (scene/tiles.ts; `triangleCount` is per ring and moves with the others). */
export function reorderTriangles(b: LayerData, order: Uint32Array): Uint16Array | null {
  const t = trianglesOf(b);   // not kept: the page lets the bundle as it came go (main.ts)
  if (!t) return null;
  const out = new Uint16Array(t.local.length);
  let o = 0;
  for (let k = 0; k < order.length; k++) {
    const i = order[k];
    for (let j = t.from[i], e = j + t.n[i]; j < e; j++) out[o++] = t.local[j];
  }
  return out;
}
