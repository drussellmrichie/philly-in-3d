/**
 * The raised lines' decks and supports of an exported scene, as the page builds them (src/main.ts useTerrain), written
 * to a file for pipeline/road_checks.py. Read-only: it draws nothing.
 *
 *   npx vite-node render/road_structures.ts <scene dir> <out file>
 *
 * The file: one line of JSON ({sets: [names], exag, boxes: n}), then a Float32Array of records, one per box:
 *   set, role (0 deck, 1 support), src, lvl, year from, year to, n, then n x (x, y, bottom, top), drawn metres
 *   (the ground's exaggeration in it, terrain.ts terrainState.exag).
 * `src` is the ring of the box's line in its layer (roads: the road's index; rail: the ring after applyProfiles).
 * The years are the line's own, as the page filters its boxes by (layers.ts structureLayers), from a dated cut's year
 * where the box stands over one: a demolished elevated railway's columns are in the file but not in today's scene.
 * Landmark and street-bridge boxes (landmark_bridges.json) are split into decks and supports by whether they stand on
 * the ground, as their own layer has no such flag.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { Scene } from '../test/scene_files';
import { decodeTerrain, decodeTerrainDetail, type TerrainMeta } from '../src/scene/terrain_data';
import { applyProfiles, groundAt, terrainState, TUNNEL_CODE_OFFSET, type TerrainData } from '../src/scene/terrain';
import * as E from '../src/scene/elevated';
import * as LB from '../src/scene/landmarkBridges';
import { landmarkBridgeBoxes, onLandmarkBridge, type LandmarkBridgeData } from '../src/scene/landmarkBridges';

const [dirArg, outArg] = process.argv.slice(2);
if (!dirArg || !outArg) throw new Error('usage: road_structures.ts <scene dir> <out file>');
const dir = path.resolve(dirArg);
const s = new Scene(dir);
const meta = s.json<TerrainMeta & { file: string }>('terrain');
const raw = inflateSync(readFileSync(path.join(dir, meta.file)));
const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
const rg = meta.detail ? decodeTerrainDetail(buf, meta.nx, meta.ny, meta.step_m, meta.detail) : decodeTerrain(buf, meta.nx, meta.ny, meta.step_m);
const t: TerrainData = { x0: meta.x0, y0: meta.y0, nx: meta.nx, ny: meta.ny, cell_m: meta.cell_m, rg };
terrainState.on = true;

const prof = s.layer('terrain_profiles');
const roads = applyProfiles(s.layer('roads'), prof, 0);
const rail = s.has('rail.json') ? applyProfiles(s.layer('rail'), prof, 1) : null;
const bridges = s.has('bridges.json') ? applyProfiles(s.layer('bridges'), prof, 2) : null;
const yards = s.has('rail_yards.json') ? applyProfiles(s.layer('rail_yards'), prof, 3) : null;   // yard tracks on bridges
const water = s.layer('water');
const footbridges = s.has('footbridges.json') ? s.layer('footbridges') : null;
const lb = s.has('landmark_bridges.json') ? s.json<LandmarkBridgeData>('landmark_bridges') : null;
const riverBridges = s.has('rail_river_bridges.json') ? s.json<E.RiverBridge[]>('rail_river_bridges') : null;

// as src/main.ts useTerrain. A test of what a support stands on (`clashTest`), where elevated.ts has one, is passed on;
// a version without it ignores the extra argument.
const onDeck = bridges ? E.onBridgeDeck(bridges) : undefined;
const onLandmark = onLandmarkBridge(lb);
const clashTest = (E as Record<string, unknown>).clashTest as ((...a: unknown[]) => unknown) | undefined;
const lbb = lb ? landmarkBridgeBoxes(lb, t) : null;
// the landmark bridges' measured boxes as solids, where landmarkBridges.ts has them (an older version ignores them)
const solids = ((LB as Record<string, unknown>).landmarkSolids as ((b: unknown) => unknown) | undefined)?.(lbb);
const avoid = clashTest?.(roads, rail, t, solids);
const F = E as unknown as Record<string, (...a: unknown[]) => any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
const railS = rail ? F.railStructures(rail, t, onDeck, (x: number, y: number) => !onLandmark(x, y), { water, bridges: riverBridges, yards }, avoid, prof.meta?.steel_viaducts as number[][] | undefined) : null;
const land = bridges ? E.onLand(water, bridges) : null;
type Set_ = { deck: E.Boxes; supports: E.Boxes } | null;
/** (start, end) per `src`, for each set; null: no dates. */
type Years = Float32Array | null;
function yearsOf(d: { count: number; arrays: Record<string, unknown> } | null): Years {
  const a = d?.arrays.start as ArrayLike<number> | undefined, b = d?.arrays.end as ArrayLike<number> | undefined;
  if (!d || !a || !b) return null;
  const out = new Float32Array(d.count * 2);
  for (let i = 0; i < d.count; i++) { out[i * 2] = a[i]; out[i * 2 + 1] = b[i]; }
  return out;
}
const railYears = yearsOf(rail), roadYears = yearsOf(roads);
const river = railS?.river ? Float32Array.from([...(railYears ?? []), ...railS.river.filter]) : railYears;   // withRiver numbers them after the rail lines
const years: Record<string, Years> = { rail_el: railYears, rail: river, road: roadYears, street: roadYears,
  footbridge: yearsOf(footbridges), delaware: yearsOf(bridges) };
const sets: [string, Set_][] = [
  ['rail_el', railS?.recorded ?? null],
  ['rail', railS?.river ? E.withRiver(railS.runs, railS.river, rail!.count) : railS?.runs ?? null],
  ['road', F.roadStructure(roads, t, onDeck, avoid, (x: number, y: number) => !onLandmark(x, y))],
  ['street', F.streetStructure(roads, t, (x: number, y: number) => !!onDeck?.(x, y) || onLandmark(x, y), avoid)],
  ['footbridge', footbridges ? F.footbridgeStructure(footbridges, t, avoid) : null],
  ['delaware', bridges && land ? F.bridgeStructure(bridges, t, (x: number, y: number) => land(x, y) && !onLandmark(x, y), avoid) : null],
];
const ex = terrainState.exag;
const names = [...sets.map(([n]) => n), 'landmark'];
const out: number[] = [];
let boxes = 0;
function emit(b: E.Boxes, set: number, role: number, lvl: number, filter?: Float32Array, life?: Years): void {
  for (let i = 0; i < b.count; i++) {
    const a = b.startIndices[i], e = b.startIndices[i + 1] - 1;   // the ring repeats its first corner
    const rec: number[] = [];
    let zb = Infinity, zt = -Infinity;
    for (let v = a; v < e; v++) {
      const x = b.positions[v * 2], y = b.positions[v * 2 + 1], z = b.tgZ[v];
      let base: number;
      if (z <= -9998 && z > -10000) base = Math.max(groundAt(t, x, y, 9999), groundAt(t, x, y, 0));
      else if (z === E.ON_GROUND_OF_YEAR) base = groundAt(t, x, y, 2026);
      else if (z < -TUNNEL_CODE_OFFSET / 2) base = (z + TUNNEL_CODE_OFFSET) * ex;
      else base = z * ex;
      const top = base + b.elevation[v];
      // a solid side's foot is under the ground (elevated.ts SOLID_BURY_M): what stands is from the ground up
      if (role === 1 && z > -9000) base = Math.min(top, Math.max(base, groundAt(t, x, y, 2026)));
      rec.push(x, y, base, top);
      zb = Math.min(zb, base); zt = Math.max(zt, base + b.elevation[v]);
    }
    let r = role;
    if (r < 0) {   // landmark boxes: on the ground, a pier or a tower; else a deck or a member
      const g = Math.max(groundAt(t, rec[0], rec[1], 9999), groundAt(t, rec[0], rec[1], 0));
      r = zb <= g + 0.5 ? 1 : 0;
      if (zt - zb < 1.5 && r === 1) continue;
    }
    const k = b.src[a];
    const cut = b.from?.[a] ?? 0;
    const from = filter ? filter[i * 2] : life ? Math.max(life[k * 2], cut || -1e4) : -1e4;
    const to = filter ? filter[i * 2 + 1] : life ? life[k * 2 + 1] : 1e4;
    out.push(set, r, k, lvl, from, to, e - a, ...rec);
    boxes++;
  }
}
sets.forEach(([n, st], k) => { if (st) { emit(st.deck, k, 0, 0, undefined, years[n]); emit(st.supports, k, 1, 0, undefined, years[n]); } });
if (lbb) for (const lv of [0, 1] as const) {
  // the landmark filter is per vertex: (start, end) repeated; take each box's first
  const b = lbb.levels[lv], f = lbb.filter[lv];
  const per = new Float32Array(b.count * 2);
  for (let i = 0; i < b.count; i++) { per[i * 2] = f[b.startIndices[i] * 2]; per[i * 2 + 1] = f[b.startIndices[i] * 2 + 1]; }
  emit(b, names.length - 1, -1, lv, per);
}

const head = Buffer.from(JSON.stringify({ sets: names, exag: ex, boxes }) + '\n');
writeFileSync(outArg, Buffer.concat([head, Buffer.from(Float32Array.from(out).buffer)]));
console.log(`road_structures: ${boxes} boxes`);
