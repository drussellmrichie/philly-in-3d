/**
 * Spatial tiles of the buildings, so the interactive page draws only the buildings in view (reports/jitter.md, fix 1).
 *
 * The bundle is reordered once, by a stable sort on the grid cell of each building's box centre (a building split
 * into parts moves whole, its parts kept in order), so the rings of one tile are contiguous: a tile is a slice of every array (`startIndices` rebased, the rest subarrays), and its layers share
 * the arrays of the whole bundle and its caches. Within a tile the bundle's order is kept. Only the page tiles: a
 * render draws the whole bundle in its own order, so its frames do not change (main.ts).
 */
import type { LayerData, TypedArray } from '../load';
import { liveSort } from './live';
import { letGo } from '../let_go';
import { sharedAttr, type BinAttr } from './gpu_data';
import { indicesOf, reorderTriangles, tileIndices, type Triangles } from './triangles';

/** One tile: rings [i0, i1) and their vertices [v0, v1) of the reordered bundle, the box of those rings in scene
 *  metres [x0, y0, x1, y1], the tallest ring's height in metres, the last end year of its rings (live.ts), and, for a
 *  tile of rings still standing, its cell on the grid [column, row] (a tile of ended rings has none: live.ts). */
export interface Tile { i0: number; i1: number; v0: number; v1: number; box: [number, number, number, number]; top: number; end?: number;
  cell?: [number, number] }
/** A building bundle with its tiles (absent on a bundle that is not tiled), and per ring the year from which it may be
 *  drawn (live.ts; rising within each tile). `moved`: the new index of each ring of the bundle as exported, for data that
 *  names rings by it (the stadiums' seats, terrain.ts addSeatBases). */
export type TiledData = LayerData & { tiles?: Tile[]; live?: Float32Array; moved?: Uint32Array };
/** A slice of another geometry (roofs) by the tiles: polygons [i0, i1) and their vertices [v0, v1). */
export interface Range { i0: number; i1: number; v0: number; v1: number }

/** Side of a tile in metres. Smaller tiles cull closer to the view, at more layers per frame (each kind of building
 *  layer is one layer per tile). # heuristic: about 2 km leaves some 30 tiles in a Center City view at zoom 15. */
export const TILE_M = 2000;

/** The vertices of near-band tile layers never made before that one frame of the page may make (layers.ts admitNear).
 *  # heuristic: about one dense tile, some 40 to 80 ms at the rate below. */
export const TILE_NEW_VERTICES = 400_000;
/** ... and at most this many tiles: each tile's models cost some 30 ms whatever its size (a street-level zoom out made
 *  eight small tiles in one 250 ms frame, reports/frame_work.md change 3). # heuristic */
export const TILE_NEW_MAX = 2;
/** Vertices of tile layers not yet made that one frame on the page may make, hidden, once the scene is whole
 *  (layers.ts SceneOptions.warmTiles). # heuristic: making layers costs about 1 s of script and upload per 5 to 10
 *  million vertices here, so 600k keeps a warm-up frame some 100 ms longer, for a few seconds after load. */
export const TILE_WARM_VERTICES = 600_000;

/** Arrays with one value (or `size` values) per vertex; every other array has them per ring. */
const PER_VERTEX = new Set(['positions', 'walls']);

const INDEXED_META = ['anchors', 'landmark_base', 'landmark_windows', 'surveyed_walls', 'sourced_tops'];

/** Array `a` of `n` rings' values in a new order: ring k's are those of ring order[k]. Copied as whole numbers of its width, so that the loop
 *  meets three kinds of array and not eight. */
export function gathered<T extends TypedArray>(a: T, order: Uint32Array, n: number): T {
  const s = a.length / n, m = order.length, out = new (a.constructor as new (len: number) => T)(m * s);
  const Raw = a.BYTES_PER_ELEMENT === 1 ? Uint8Array : a.BYTES_PER_ELEMENT === 2 ? Uint16Array : a.BYTES_PER_ELEMENT === 4 ? Uint32Array : null;
  const f = Raw ? new Raw(a.buffer as ArrayBuffer, a.byteOffset, a.length) : a, t = Raw ? new Raw(out.buffer as ArrayBuffer, 0, out.length) : out;
  if (s === 1) for (let k = 0; k < m; k++) t[k] = f[order[k]];
  else for (let k = 0, o = 0; k < m; k++) for (let j = order[k] * s, e = j + s; j < e; j++) t[o++] = f[j];
  return out;
}

/** Arrays `tiled` still reads after it has copied them (the roof triangles and their counts: triangles.ts). */
const READ_LATER = new Set(['height', 'triangleCount', 'startIndices', 'triangles']);

const cache = new WeakMap<LayerData, TiledData>();
/** The bundle reordered into tiles of `size` metres, with its tiles. Cached per bundle. `spend`: the bundle is not read
 *  again, so each of its arrays goes once it has been copied, and it is left empty. */
export function tiled(b: LayerData, size = TILE_M, spend = false): TiledData {
  if ((b as TiledData).tiles) return b;   // already tiled (a kept copy of a tiled bundle: main.ts remerge)
  const hit = cache.get(b);
  if (hit) return hit;
  const n = b.count;
  if (!n) return b;
  const si = b.arrays.startIndices as Uint32Array, pos = b.arrays.positions as Float32Array;
  const height = b.arrays.height as Float32Array | undefined;
  const nv = si[n];
  // each ring's box
  const bx = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = si[i]; v < si[i + 1]; v++) {
      const x = pos[v * 2], y = pos[v * 2 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (si[i + 1] === si[i]) { x0 = x1 = y0 = y1 = 0; }
    bx[i * 4] = x0; bx[i * 4 + 1] = y0; bx[i * 4 + 2] = x1; bx[i * 4 + 3] = y1;
  }
  // a building split into parts is a run of rings (`cont`: the ring continues the one before; look/materials.ts
  // groupsOf), so whole runs move, placed by the centre of their joint box
  const cont = b.arrays.cont as Uint8Array | undefined;
  const runs: number[] = [];   // the first ring of each run, and n at the end
  for (let i = 0; i < n; i++) if (i === 0 || !cont || !cont[i]) runs.push(i);
  runs.push(n);
  const nr = runs.length - 1;
  const rcx = new Float64Array(nr), rcy = new Float64Array(nr);
  let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
  for (let r = 0; r < nr; r++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = runs[r]; i < runs[r + 1]; i++) {
      x0 = Math.min(x0, bx[i * 4]); y0 = Math.min(y0, bx[i * 4 + 1]); x1 = Math.max(x1, bx[i * 4 + 2]); y1 = Math.max(y1, bx[i * 4 + 3]);
    }
    const cx = (rcx[r] = (x0 + x1) / 2), cy = (rcy[r] = (y0 + y1) / 2);
    if (cx < gx0) gx0 = cx; if (cx > gx1) gx1 = cx; if (cy < gy0) gy0 = cy; if (cy > gy1) gy1 = cy;
  }
  const nx = Math.max(1, Math.floor((gx1 - gx0) / size) + 1), ny = Math.max(1, Math.floor((gy1 - gy0) / size) + 1);
  const cell = new Uint32Array(nr);
  for (let r = 0; r < nr; r++) {
    const gx = Math.min(nx - 1, Math.floor((rcx[r] - gx0) / size)), gy = Math.min(ny - 1, Math.floor((rcy[r] - gy0) / size));
    cell[r] = gy * nx + gx;
  }
  // the rings still standing in a tile per cell, the ended ones in tiles per larger cell and the years they end, each
  // tile ordered by the year its rings appear (live.ts), so that the rings drawn at a year are a prefix of it
  const ls = liveSort(b, runs, cell, nx, ny), nb = ls.buckets;
  const counts = new Uint32Array(nb + 1);
  for (let r = 0; r < nr; r++) counts[ls.bucket[r] + 1] += runs[r + 1] - runs[r];
  for (let c = 1; c <= nb; c++) counts[c] += counts[c - 1];
  // a stable counting sort of the runs, visited in the order of their keys: order[k] is the old index of the k-th
  // ring, moved[i] the new index of ring i
  const order = new Uint32Array(n), moved = new Uint32Array(n), next = counts.slice(0, nb), live = new Float32Array(n);
  for (const r of ls.runOrder) for (let i = runs[r]; i < runs[r + 1]; i++) { const k = next[ls.bucket[r]]++; order[k] = i; moved[i] = k; live[k] = ls.key[r]; }

  const startIndices = new Uint32Array(n + 1);
  for (let k = 0; k < n; k++) { const i = order[k]; startIndices[k + 1] = startIndices[k] + si[i + 1] - si[i]; }
  const arrays: LayerData['arrays'] = { startIndices };
  for (const [key, a] of Object.entries(b.arrays)) {
    if (key === 'startIndices' || key === 'triangles') continue;
    if (PER_VERTEX.has(key)) {
      const s = a.length / nv, out = new (a.constructor as new (len: number) => typeof a)(a.length);
      for (let k = 0; k < n; k++) {
        const i = order[k];
        for (let j = si[i] * s, o = startIndices[k] * s, e = si[i + 1] * s; j < e; j++, o++) out[o] = a[j];
      }
      arrays[key] = out;
    } else arrays[key] = gathered(a, order, n);
    if (spend && !READ_LATER.has(key)) letGo(a);
  }
  // each ring's roof triangles move with it (scene/triangles.ts; local to the ring, so unchanged)
  const tri = reorderTriangles(b, order);
  if (tri) arrays.triangles = tri;
  else delete arrays.triangleCount;
  const tiles: Tile[] = [];
  const bucketEnd = new Float32Array(nb).fill(-Infinity);
  for (let r = 0; r < nr; r++) bucketEnd[ls.bucket[r]] = Math.max(bucketEnd[ls.bucket[r]], ls.end[r]);
  for (let c = 0; c < nb; c++) {
    const i0 = counts[c], i1 = counts[c + 1];
    if (i1 === i0) continue;
    const box: Tile['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    let top = 0;
    for (let k = i0; k < i1; k++) {
      const i = order[k];
      box[0] = Math.min(box[0], bx[i * 4]); box[1] = Math.min(box[1], bx[i * 4 + 1]);
      box[2] = Math.max(box[2], bx[i * 4 + 2]); box[3] = Math.max(box[3], bx[i * 4 + 3]);
      if (height && height[i] > top) top = height[i];
    }
    tiles.push({ i0, i1, v0: startIndices[i0], v1: startIndices[i1], box, top, end: bucketEnd[c],
      cell: c < nx * ny ? [c % nx, Math.floor(c / nx)] : undefined });
  }
  // a bundle whose rings had moved before (scene/measured.ts): from the exported ring to the one here
  const before = (b as TiledData).moved;
  const out: TiledData = { count: n, arrays, meta: renumbered(b.meta, moved), tiles, live, moved: before ? before.map(i => moved[i]) : moved };
  letGo(bx, rcx, rcy, cell);
  if (spend) { letGo(...Object.values(b.arrays)); b.arrays = {}; b.count = 0; } else cache.set(b, out);
  return out;
}

/** A bundle's meta once its rings have moved: `moved` is the new index of each. */
export function renumbered(from: LayerData['meta'], moved: Uint32Array): LayerData['meta'] {
  // the lists of the meta whose rows begin with a ring (pipeline/binio.py INDEXED_META): the whole footprints of split
  // buildings (look/materials.ts groupsOf), and the raised parts and windows of landmarks (layers.ts landmarkSubset)
  let meta = from;
  for (const key of INDEXED_META) {
    const rows = from?.[key] as [number, ...unknown[]][] | undefined;
    if (rows) meta = { ...meta, [key]: rows.map(([j, ...rest]) => [moved[j], ...rest]) };
  }
  // the whole outlines of the buildings cut into measured pieces (scene/measured.ts)
  const wholes = from?.wholes as { of: Uint32Array } | undefined;
  if (wholes) meta = { ...meta, wholes: { ...wholes, of: wholes.of.map(i => moved[i]) } };
  return meta;
}


const rangeCache = new WeakMap<object, Range[]>();
/** The polygons of a geometry made from the bundle in its order (gable roofs, rooftops: `owner` is each polygon's ring)
 *  that belong to each tile. Cached per geometry. */
export function tileRanges(g: { count: number; startIndices: Uint32Array; owner: Uint32Array }, tiles: Tile[]): Range[] {
  const hit = rangeCache.get(g);
  if (hit) return hit;
  const ownerOf = (p: number) => (p >= g.count ? Infinity : g.owner[p]);
  // owners rise with the polygon index, so the first polygon of a tile is found by bisection
  const first = (ring: number) => { let lo = 0, hi = g.count; while (lo < hi) { const m = (lo + hi) >> 1; if (ownerOf(m) < ring) lo = m + 1; else hi = m; } return lo; };
  const out = tiles.map(t => { const i0 = first(t.i0), i1 = first(t.i1); return { i0, i1, v0: g.startIndices[i0], v1: g.startIndices[i1] }; });
  rangeCache.set(g, out);
  return out;
}

/** Two geometries made from the bundle in its order (gable roofs and rooftops: XYZ positions, and each
 *  polygon's RGBA colour and ring in `owner`), merged into one, still ordered by ring (for a ring, the first geometry's polygons first),
 *  so that the page draws a tile's roofs of both kinds as one layer and one prefix (live.ts livePolygons). `from` is
 *  each polygon's index in the two geometries' polygons taken one after the other, for their filter values. */
export interface MergedGeometry { count: number; positions: Float32Array; startIndices: Uint32Array; colors: Uint8Array; owner: Uint32Array; from: Uint32Array }
type RoofLike = { count: number; positions: Float32Array; startIndices: Uint32Array; colors: Uint8Array; owner: Uint32Array };
const mergeCache = new WeakMap<object, WeakMap<object, MergedGeometry>>();
export function mergeGeometries(a: RoofLike, b: RoofLike): MergedGeometry {
  let m = mergeCache.get(a);
  if (!m) mergeCache.set(a, m = new WeakMap());
  const hit = m.get(b);
  if (hit) return hit;
  const na = a.startIndices[a.count], nb = b.startIndices[b.count], nv = na + nb, count = a.count + b.count;
  const positions = new Float32Array(nv * 3), colors = new Uint8Array(count * 4), owner = new Uint32Array(count), from = new Uint32Array(count);
  const startIndices = new Uint32Array(count + 1);
  let i = 0, j = 0, v = 0;
  for (let p = 0; p < count; p++) {
    const takeA = j >= b.count || (i < a.count && a.owner[i] <= b.owner[j]);
    const g = takeA ? a : b, q = takeA ? i++ : j++;
    for (let s = g.startIndices[q]; s < g.startIndices[q + 1]; s++, v++) {
      positions[v * 3] = g.positions[s * 3]; positions[v * 3 + 1] = g.positions[s * 3 + 1]; positions[v * 3 + 2] = g.positions[s * 3 + 2];
    }
    for (let c = 0; c < 4; c++) colors[p * 4 + c] = g.colors[q * 4 + c];
    owner[p] = g.owner[q]; from[p] = (takeA ? 0 : a.count) + q;
    startIndices[p + 1] = v;
  }
  const out = { count, positions, startIndices, colors, owner, from };
  m.set(b, out);
  return out;
}
/** Remember a merge made elsewhere (prep.ts), as mergeGeometries would its own. */
export function seedMerged(a: object, b: object, m: MergedGeometry): void {
  let of = mergeCache.get(a);
  if (!of) mergeCache.set(a, of = new WeakMap());
  of.set(b, m);
}
/** The per-vertex filter values (size 2) of vertices [v0, v1) of the merged geometry, from the per-ring values `fv`: a
 *  gable roof's are its building's (look/roofs.ts roofFilterValues); a rooftop structure's, of the second geometry, whose
 *  polygons come after the first's `na`, are cut to its own years `since` (look/rooftops.ts rooftopFilterValues). */
export function mergedFilterValues(g: MergedGeometry, na: number, fv: Float32Array, since: Float32Array, v0 = 0, v1 = g.startIndices[g.count]): Float32Array {
  const f = new Float32Array((v1 - v0) * 2);
  eachVertex(g, v0, v1, (p, a, b) => {
    const r = g.owner[p] * 2, k = (g.from[p] - na) * 2;
    const s = k < 0 ? fv[r] : Math.max(fv[r], since[k]), e = k < 0 ? fv[r + 1] : Math.min(fv[r + 1], since[k + 1]);
    for (let v = a; v < b; v++) { f[v * 2] = s; f[v * 2 + 1] = e; }
  });
  return f;
}
/** The polygons with vertices in [v0, v1), each with those of its vertices, counted from v0. */
function eachVertex(g: { count: number; startIndices: Uint32Array }, v0: number, v1: number, f: (p: number, a: number, b: number) => void): void {
  let lo = 0, hi = g.count;
  while (lo < hi) { const m = (lo + hi) >> 1; if (g.startIndices[m + 1] <= v0) lo = m + 1; else hi = m; }
  for (let p = lo; p < g.count && g.startIndices[p] < v1; p++) f(p, Math.max(g.startIndices[p], v0) - v0, Math.min(g.startIndices[p + 1], v1) - v0);
}
/** A geometry's colours, one per polygon, as one per vertex: worked out for a tile when its layer wants them. */
export function polygonColors(g: { count: number; startIndices: Uint32Array; colors: Uint8Array }): LazyAttr {
  return { owner: g, key: 'colors', size: 4, normalized: true, of: (v0, v1) => {
    const out = new Uint8Array((v1 - v0) * 4), w = new Uint32Array(out.buffer), c = new Uint32Array(g.colors.buffer, g.colors.byteOffset, g.count);
    eachVertex(g, v0, v1, (p, a, b) => { w.fill(c[p], a, b); });
    return out;
  } };
}

/** Binary layer data in deck.gl's form. `triangles`: the polygons' roof triangles (scene/triangles.ts), made into
 *  deck.gl's `indices` by withIndices and slice; `indexStarts`: each polygon's first index in them (live.ts). */
export interface BinaryData { length: number; startIndices: Uint32Array; attributes: Record<string, BinAttr>;
  triangles?: Triangles | null; indexStarts?: Uint32Array }
/** An attribute worked out for a range of vertices when a tile wants it, not for the whole bundle: one value (or `size`)
 *  per vertex, made by `of`; `owner` and `key` name it, so the kinds drawn from a tile share it (gpu_data.ts). */
export interface LazyAttr { of: (v0: number, v1: number, r: Range) => BinAttr['value']; owner: object; key: string; size: number; normalized?: boolean }
/** Whole-bundle data as layers.ts describes it: BinaryData with some attributes not worked out yet. */
export interface WholeData extends Omit<BinaryData, 'attributes'> { attributes: Record<string, BinAttr | LazyAttr> }
const isLazy = (a: BinAttr | LazyAttr): a is LazyAttr => 'of' in a;
/** Whole binary data with its triangles as deck.gl's `indices` (scene/triangles.ts), so deck.gl does not triangulate it;
 *  as it is when it has none. */
export function withIndices(w: WholeData): BinaryData {
  const all: Range = { i0: 0, i1: w.length, v0: 0, v1: w.startIndices[w.length] };
  const d = (Object.values(w.attributes).some(isLazy) ? { ...w, attributes: Object.fromEntries(Object.entries(w.attributes).map(([k, a]) =>
    [k, isLazy(a) ? { value: a.of(all.v0, all.v1, all), size: a.size, ...(a.normalized ? { normalized: true } : {}) } : a])) } : w) as BinaryData;
  if (!d.triangles || d.attributes.indices) return d;
  const { indices, indexStarts } = indicesOf(d.triangles, d.startIndices, 0, d.length);
  return { ...d, attributes: { ...d.attributes, indices: { value: indices, size: 1 } }, indexStarts };
}
/** A tile's slice of whole-bundle binary data: views of the whole arrays, the attributes worked out per range
 *  (LazyAttr), `startIndices` rebased to the slice, and its triangles' indices (scene/triangles.ts). Each attribute is
 *  one description however many kinds of layer are drawn from the tile (gpu_data.ts sharedAttr). */
export function slice(d: WholeData, r: Range): BinaryData {
  const startIndices = new Uint32Array(r.i1 - r.i0 + 1);
  for (let k = 0; k <= r.i1 - r.i0; k++) startIndices[k] = d.startIndices[r.i0 + k] - r.v0;
  const attributes: BinaryData['attributes'] = {};
  for (const [key, a] of Object.entries(d.attributes)) if (key !== 'indices') {
    const norm = a.normalized ? { normalized: true } : {};
    attributes[key] = isLazy(a) ? sharedAttr(a.owner, `${a.key}|${r.v0}:${r.v1}`, () => ({ value: a.of(r.v0, r.v1, r), size: a.size, own: true, ...norm }))
      : sharedAttr(a.value, `${r.v0}:${r.v1}:${a.size}`, () => ({ value: a.value.subarray(r.v0 * a.size, r.v1 * a.size), size: a.size, ...norm }));
  }
  let indexStarts: Uint32Array | undefined;
  if (d.triangles) { const t = tileIndices(d.triangles, d.startIndices, r.i0, r.i1); attributes.indices = t.indices; indexStarts = t.indexStarts; }
  // the range rides along, so a tile can find its rings in arrays made for the whole bundle (terrain.ts addBases)
  return Object.assign({ length: r.i1 - r.i0, startIndices, attributes, ...(indexStarts ? { indexStarts } : {}) }, { range: r });
}
