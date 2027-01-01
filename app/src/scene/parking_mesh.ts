/**
 * The flat layers of triangles (water, parks, parking lots, town ground, and so on) as the bundle stores them: indexed
 * meshes whose triangles share their vertices (pipeline/mesh_layers.py; reports/frame_work_2.md 9). A layer's objects are
 * runs of consecutive triangles that carry the same values, `startIndices` bound each run's vertices, and `indices` hold
 * three vertices per triangle, counterclockwise. deck.gl's SolidPolygonLayer is handed the indices
 * (`attributes.indices`), so it tesselates nothing and runs each shared corner through the vertex shader once.
 */
import type { LayerData } from '../load';

/** The page's switch for timing (main.ts reads `?pkmesh=0`): false draws each parking lot triangle as its own polygon. */
export const parkingMeshState = { on: true };

/** A mesh layer's triangles as deck.gl's `indices` attribute, to spread into its binary attributes; nothing for a
 *  layer of polygons. */
export function meshIndices(d: LayerData): { indices?: { value: Uint32Array; size: 1 } } {
  return d.arrays.indices ? { indices: { value: d.arrays.indices as Uint32Array, size: 1 } } : {};
}

/** The runs `from` up to `to` of a mesh layer as a layer of their own. */
export function runsFrom(d: LayerData, from: number, to: number): LayerData {
  const si = d.arrays.startIndices as Uint32Array, v0 = si[from], v1 = si[to];
  const idx = d.arrays.indices as Uint32Array;
  // the runs' triangles are in the runs' order, so theirs are one stretch of the indices
  let a = 0, b = idx.length;
  while (a < b && idx[a] < v0) a += 3;
  while (b > a && idx[b - 3] >= v1) b -= 3;
  const arrays: LayerData['arrays'] = { positions: (d.arrays.positions as Float32Array).slice(v0 * 2, v1 * 2),
    startIndices: si.slice(from, to + 1).map(v => v - v0), indices: idx.slice(a, b).map(v => v - v0) };
  for (const [k, v] of Object.entries(d.arrays)) if (!(k in arrays)) arrays[k] = v.slice(from, to);
  return { count: to - from, arrays, meta: d.meta };
}

/** A mesh layer's triangles as polygons of three vertices, each with its run's values, for what goes triangle by
 *  triangle (the parks' soft edge, look/canopy.ts parkFringe). Its per-vertex arrays but the positions are left out. A
 *  layer of polygons is returned as it is. */
export function meshPolygons(d: LayerData): LayerData {
  const idx = d.arrays.indices as Uint32Array | undefined;
  if (!idx) return d;
  const n = idx.length / 3, si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const positions = new Float32Array(n * 6), startIndices = new Uint32Array(n + 1), run = new Uint32Array(n);
  for (let t = 0, r = 0; t < n; t++) {
    while (idx[t * 3] >= si[r + 1]) r++;   // the runs' triangles are in the runs' order
    run[t] = r;
    for (let c = 0; c < 3; c++) { const v = idx[t * 3 + c]; positions[t * 6 + c * 2] = pos[v * 2]; positions[t * 6 + c * 2 + 1] = pos[v * 2 + 1]; }
    startIndices[t + 1] = (t + 1) * 3;
  }
  const arrays: LayerData['arrays'] = { positions, startIndices };
  for (const [k, a] of Object.entries(d.arrays)) {
    if (k in arrays || k === 'indices' || a.length !== d.count) continue;
    const out = new (a.constructor as new (n: number) => typeof a)(n);
    for (let t = 0; t < n; t++) out[t] = a[run[t]];
    arrays[k] = out;
  }
  return { count: n, arrays, meta: d.meta };
}
