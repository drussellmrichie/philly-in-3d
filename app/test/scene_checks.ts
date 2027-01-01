/**
 * Browser-free checks of an exported scene: the properties of the data that a drawn frame shows only as a missing
 * layer, spikes to the origin, or a console error, read straight from the files instead (scene_data.test.ts runs them
 * on the real scene; scene_checks.test.ts proves each one fails on broken data). Each returns its problems as
 * sentences, empty when the scene passes.
 */
import { DTYPE_BYTES, PER_VERTEX, type Scene } from './scene_files';

type Problems = string[];
const MAX_LISTED = 5;
/** Push at most a few of a kind, then a count. */
function lister(out: Problems) {
  const seen = new Map<string, number>();
  return (kind: string, msg: string) => {
    const n = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, n);
    if (n <= MAX_LISTED) out.push(msg);
    else if (n === MAX_LISTED + 1) out.push(`${kind}: more than ${MAX_LISTED}, the rest not listed`);
  };
}

/** Files the page fetches beside a layer's JSON that the JSON does not name (src/main.ts, scene/trees.ts, parked.ts). */
const COMPANIONS: Record<string, string[]> = {
  treetops: ['treetops.bin', 'treetops_mask.webp'],
  parked_cars: ['parked_cars.bin'],
  ground_near: ['ground_near.webp'],
  canopy_near: ['canopy_near.webp'],
  park_map: ['park_map_atlas.webp', 'park_map_coarse.webp', 'park_map_index.webp'],
  hillshade: ['hillshade.webp'],
  landcover: ['landcover.webp'],
};

/** Every layer and content file the manifest names exists, and so does every file their JSON names. */
export function checkFiles(s: Scene): Problems {
  const out: Problems = [];
  for (const n of [...s.manifest.layers, ...s.manifest.content]) if (!s.has(`${n}.json`)) out.push(`manifest names ${n}, but ${n}.json is missing`);
  // terrain and the relief are loaded by name, not listed in the manifest
  const names = [...s.manifest.layers, ...['terrain', 'hillshade', 'landcover'].filter(n => s.has(`${n}.json`))];
  for (const n of names) {
    if (!s.has(`${n}.json`)) continue;
    const j = s.json<Record<string, unknown>>(n);
    const files = new Set<string>(COMPANIONS[n] ?? []);
    if (typeof j.file === 'string') files.add(j.file);
    const arrays = (j.arrays ?? {}) as Record<string, { file?: string; parts?: string[] }>;
    for (const a of Object.values(arrays)) for (const f of a.parts ?? (a.file ? [a.file] : [])) files.add(f);
    for (const f of files) if (!s.has(f)) out.push(`${n}: ${f} is missing`);
  }
  return out;
}

/** Each binary layer's arrays match its JSON: bytes against `length`, and `length` against the count. `startIndices`
 *  holds count + 1, the per-vertex arrays one per vertex, every other array one per feature (DESIGN.md 14.1: a
 *  per-feature array the size of the vertices, or the reverse, draws spikes to the origin). */
export function checkArrays(s: Scene, name: string): Problems {
  const out: Problems = [];
  const spec = s.spec(name);
  if (!spec) return [`${name} is not a binary layer`];
  const n = spec.count;
  const pos = spec.arrays.positions;
  // a layer with startIndices has rings; one without (park_marks) has one position per feature
  const nv = spec.arrays.startIndices ? (pos ? pos.length / pos.size : null) : n;
  for (const [k, a] of Object.entries(spec.arrays)) {
    if (!(a.dtype in DTYPE_BYTES)) { out.push(`${name}.${k}: unknown dtype ${a.dtype}`); continue; }
    if (a.length % a.size) out.push(`${name}.${k}: length ${a.length} is not a whole number of size-${a.size} items`);
    let got: ReturnType<Scene['raw']>;
    try { got = s.raw(a, a.closed ? s.raw(spec.arrays.startIndices).values as Uint32Array : undefined); } catch (e) { out.push(`${name}.${k}: ${e instanceof Error ? e.message : e}`); continue; }
    if (!a.codec && got.bytes.byteLength !== a.length * DTYPE_BYTES[a.dtype]) {
      out.push(`${name}.${k}: ${got.bytes.byteLength} bytes, the JSON says ${a.length} ${a.dtype} (${a.length * DTYPE_BYTES[a.dtype]} bytes)`);
    }
    const items = a.length / a.size;
    // the export's triangles (`pipeline/export.py`): three vertex indices per triangle, not one item per feature
    // the measured roofs name the outlines they cut, in a stream of bytes (scene/measured.ts)
    if (k === 'roofRing' || k === 'roofCode') continue;
    if (k === 'triangles' || k === 'indices') { if (items % 3) out.push(`${name}.${k}: ${items} indices, not a whole number of triangles`); continue; }
    const want = k === 'startIndices' ? n + 1 : PER_VERTEX.has(k) ? nv : n;
    const what = k === 'startIndices' ? 'count + 1' : PER_VERTEX.has(k) ? 'one per vertex' : 'one per feature';
    if (want !== null && items !== want) out.push(`${name}.${k}: ${items} items, want ${want} (${what})`);
  }
  return out;
}

/** Rings: startIndices start at 0, never go back, end at the vertex count, and every ring has at least 2 vertices
 *  (paths 2, polygons more; the export has no empty ring). */
export function checkRings(s: Scene, name: string): Problems {
  const out: Problems = [], add = lister(out);
  const d = s.layer(name);
  const si = d.arrays.startIndices as Uint32Array | undefined, pos = d.arrays.positions;
  if (!si || !pos) return out;
  const nv = pos.length / 2;
  if (si[0] !== 0) out.push(`${name}: startIndices[0] is ${si[0]}, not 0`);
  if (si[d.count] !== nv) out.push(`${name}: startIndices ends at ${si[d.count]}, the positions hold ${nv} vertices`);
  for (let i = 0; i < d.count; i++) if (si[i + 1] < si[i] + 2) add('short ring', `${name}: ring ${i} has ${si[i + 1] - si[i]} vertices`);
  return out;
}

/** A mesh layer's triangles (`indices`; pipeline/mesh_layers.py) use only their own run's vertices, run after run, and
 *  every run has some: the page finds a run's triangles by their vertices (scene/ground_bake.ts, parking_mesh.ts). */
export function checkMesh(s: Scene, name: string): Problems {
  const out: Problems = [], add = lister(out);
  const d = s.layer(name), idx = d.arrays.indices, si = d.arrays.startIndices;
  if (!idx) return out;
  let r = 0, used = -1;
  for (let j = 0; j < idx.length; j += 3) {
    while (r < d.count && idx[j] >= si[r + 1]) r++;
    if (r > used + 1) add('empty run', `${name}: run ${used + 1} has no triangle`);
    used = Math.max(used, r);
    for (let c = 0; c < 3; c++) if (!(idx[j + c] >= si[r] && idx[j + c] < si[r + 1])) add('index', `${name}: triangle ${j / 3} uses vertex ${idx[j + c]}, outside its run ${r} (${si[r]} to ${si[r + 1]})`);
  }
  if (used !== d.count - 1) out.push(`${name}: the triangles end in run ${used}, the layer has ${d.count} runs`);
  return out;
}

/** No NaN in any float array (a NaN year or height fails every comparison in the filter and the shaders); positions
 *  finite. Years may be +-Infinity (never / always), positions may not. */
export function checkFinite(s: Scene, name: string): Problems {
  const out: Problems = [], add = lister(out);
  const d = s.layer(name);
  for (const [k, a] of Object.entries(d.arrays)) {
    if (!(a instanceof Float32Array || a instanceof Float64Array)) continue;
    const pos = PER_VERTEX.has(k) || k === 'positions';
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (Number.isNaN(x) || (pos && !Number.isFinite(x))) add(`${name}.${k}`, `${name}.${k}[${i}] is ${x}`);
    }
  }
  return out;
}

/** `start` <= `end` (and the profiles' `from` <= `until`) for every feature. Returns the features that break it. */
export function reversedYears(s: Scene, name: string): number[] {
  const d = s.layer(name);
  const pairs: [string, string][] = [['start', 'end'], ['from', 'until']];
  const bad: number[] = [];
  for (const [a, b] of pairs) {
    const lo = d.arrays[a], hi = d.arrays[b];
    if (!lo || !hi) continue;
    for (let i = 0; i < d.count; i++) if (lo[i] > hi[i]) bad.push(i);
  }
  return bad;
}

const PROFILED = ['roads', 'rail', 'bridges', 'rail_yards'];

/** The profiles name their line by place: `src` into roads (which 0), rail (1), bridges (2), or yard tracks (3) (scene/terrain.ts
 *  applyProfiles skips one out of range, so the line is drawn flat on the ground). */
export function checkProfiles(s: Scene): Problems {
  const out: Problems = [], add = lister(out);
  const p = s.layer('terrain_profiles');
  const targets = PROFILED.map(n => (s.manifest.layers.includes(n) ? s.layer(n).count : 0));
  for (let k = 0; k < p.count; k++) {
    const w = p.arrays.which[k], src = p.arrays.src[k];
    if (w >= targets.length) add('which', `terrain_profiles[${k}]: which ${w} names no layer`);
    else if (src >= targets[w]) add('src', `terrain_profiles[${k}]: src ${src} past ${PROFILED[w]}'s ${targets[w]}`);
  }
  return out;
}

/** The buildings' `anchors` (the whole footprint of a split building, keyed by its first ring: look/materials.ts):
 *  each names a ring in range that starts a building (`cont` 0), with an even, non-empty list of finite coordinates. */
export function checkAnchors(s: Scene): Problems {
  const out: Problems = [], add = lister(out);
  const b = s.layer('buildings');
  const cont = b.arrays.cont;
  for (const [j, ring] of (b.meta.anchors as [number, number[]][] | undefined) ?? []) {
    if (!(Number.isInteger(j) && j >= 0 && j < b.count)) add('range', `buildings anchor ${j}: no such ring (${b.count})`);
    else if (cont && cont[j] !== 0) add('cont', `buildings anchor ${j}: ring continues the one before it (cont ${cont[j]})`);
    if (!ring.length || ring.length % 2 || ring.some(x => !Number.isFinite(x))) add('ring', `buildings anchor ${j}: ${ring.length} coordinates, not an even list of numbers`);
  }
  return out;
}

/** The tiled point bundles: the tile index adds up to the binary's size (scene/trees.ts, scene/parked.ts throw
 *  otherwise, and the layer is not drawn). */
export function checkTiledPoints(s: Scene): Problems {
  const out: Problems = [];
  const bundles: [string, string, (m: Record<string, unknown>) => number][] = [
    ['treetops', 'treetops.bin', m => (m.bytes_per_tree as number) ?? 7],   // scene/trees.ts
    ['parked_cars', 'parked_cars.bin', m => m.bytes_per_car as number],
  ];
  for (const [n, file, per] of bundles) {
    if (!s.manifest.layers.includes(n) || !s.has(file)) continue;
    const m = s.json<Record<string, unknown>>(n);
    const tiles = m.tiles as [number, number, number][];
    const total = tiles.reduce((a, t) => a + t[2], 0);
    const bytes = s.bytes(file).byteLength;
    if (total * per(m) !== bytes) out.push(`${file}: ${bytes} bytes, the tile index ${total} x ${per(m)} = ${total * per(m)}`);
    if (typeof m.count === 'number' && m.count !== total) out.push(`${n}: count ${m.count}, the tiles add up to ${total}`);
  }
  return out;
}
