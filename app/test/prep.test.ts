/**
 * What the preparation worker makes (scene/prep_job.ts), as the page receives it, against what the page makes itself,
 * byte for byte: on a small bundle made here, and on the exported scene's buildings and parks when one is on disk
 * ($SCENE_DIR or app/public/scene). And the page's side (scene/prep.ts) where the worker does not start or fails.
 */
import { measureRoofs } from '../src/scene/measured';
import { describe, expect, it, vi } from 'vitest';
import type { LayerData, TypedArray } from '../src/load';
import { fringeJob } from '../src/scene/layers';
import { lodSets } from '../src/scene/lod';
import { parkFringe } from '../src/scene/look/canopy';
import * as materials from '../src/scene/look/materials';
import * as roofs from '../src/scene/look/roofs';
import * as tops from '../src/scene/look/rooftops';
import { buildingLookArrays, fringeOf, gableRoofs, PrepWorker, rooftops, surfaceArrays, takePrepared } from '../src/scene/prep';
import { answerPrep, halfWorker, prepWorker, type Half, type PrepAnswer, type PrepAsk, type PrepJob, type PrepOptions } from '../src/scene/prep_job';
import { packGrid } from '../src/scene/terrain_data';
import { ringBases, terrainState, type TerrainData } from '../src/scene/terrain';
import { mergeGeometries, TILE_M, tiled, type TiledData } from '../src/scene/tiles';
import { Scene, sceneDir } from './scene_files';

const ALL: PrepOptions = { measured: true, size: TILE_M, lod: true, look: true, roofs: true };
const bytes = (a: ArrayBufferView) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
/** Everything in `a` and `b` alike: arrays by type and bytes, the rest by value; functions are left out. */
function same(a: unknown, b: unknown, at = ''): void {
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    expect(a.constructor, at).toBe(b.constructor);
    expect((a as TypedArray).length, at).toBe((b as TypedArray).length);
    expect(bytes(a).equals(bytes(b)), at).toBe(true);
  } else if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = (o: object) => Object.entries(o).filter(([, v]) => v !== undefined && typeof v !== 'function').map(([k]) => k).sort();
    expect(keys(a), at).toEqual(keys(b));
    for (const k of keys(a)) same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`);
  } else expect(a, at).toEqual(b);
}
const copy = (d: LayerData): LayerData => structuredClone(d);
/** The worker's answer as postMessage hands it over, both ways: cloned, with its buffers moved. */
function through(ask: PrepJob): PrepAnswer {
  const { msg, transfer } = answerPrep(ask);
  const got = structuredClone(msg, { transfer });
  for (const b of transfer) expect(b.byteLength).toBe(0);   // moved, not copied
  return got;
}

/** Three made of `n` square buildings each: row houses, towers, and houses by the river, some of them long gone, and one in two parts. */
function bundle(n = 60): LayerData {
  const count = n * 3, positions = new Float32Array(count * 10), startIndices = new Uint32Array(count + 1), walls = new Uint8Array(count * 5);
  const start = new Float32Array(count), end = new Float32Array(count).fill(9999), height = new Float32Array(count), rise = new Float32Array(count);
  const kind = new Uint8Array(count), tier = new Uint8Array(count), cont = new Uint8Array(count), surf = new Uint8Array(count * 3);
  const triangles = new Uint16Array(count * 6), triangleCount = new Uint16Array(count).fill(2);
  for (let i = 0; i < count; i++) {
    const g = i % 3, w = g === 1 ? 45 : 8, x = ((i * 733) % 9000) - 4500, y = ((i * 1291) % 9000) - 4500;
    positions.set([x, y, x, y + w, x + w + 3, y + w, x + w + 3, y, x, y], i * 10);
    startIndices[i + 1] = (i + 1) * 5;
    start[i] = 1790 + ((i * 7) % 230); height[i] = g === 1 ? 20 + i : 8; kind[i] = 1 + (i % 7);
    if (i % 11 === 0) end[i] = 1960;
    if (i % 17 === 0) rise[i] = start[i] - 2;
    if (i % 29 === 0) tier[i] = 1;
    surf.set([i % 14, i % 8, 0], i * 3); walls.fill(i % 3, i * 5, i * 5 + 5);
    triangles.set([0, 1, 2, 0, 2, 3], i * 6);
  }
  cont[5] = 1;
  return { count, arrays: { positions, startIndices, start, end, height, rise, kind, tier, cont, surf, walls, triangles, triangleCount },
    meta: { anchors: [[4, [1, 2, 3, 4, 5, 6]]], landmark_base: [[29, 3]] } };
}

/** What the page reads of a tiled bundle, made on the page, and as taken from the worker. */
/** Hilly ground under the whole scene, some of it dated (terrain.ts TerrainData), packed as the page has it. */
function ground(): TerrainData {
  const nx = 640, ny = 640, rg = new Uint16Array(nx * ny * 2);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const i = (r * nx + c) * 2;
    rg[i] = 4000 + Math.round(1500 * Math.sin(c / 9) * Math.cos(r / 7));
    if ((c * 7 + r * 3) % 11 === 0) rg[i + 1] = ((250 + (c % 100)) << 7) | ((c + r) % 128);
  }
  return { x0: -32000, y0: -32000, nx, ny, cell_m: 100, rg: null, pack: packGrid(rg, nx, ny) };
}
/** The buildings' answer of a worker told of the ground as the page tells it: `late`, while it is at the buildings. */
async function withGround(b: LayerData, t: TerrainData, late: boolean): Promise<TiledData> {
  const got: PrepAnswer[] = [], take = prepWorker((m, transfer) => { got.push(structuredClone(m, { transfer })); });
  const tell = { ground: { t: structuredClone(t), exag: terrainState.exag } };
  if (!late) await take(tell);
  const done = take({ buildings: copy(b), options: ALL });
  if (late) await take(tell);
  await done;
  const a = got[0];
  if (!('buildings' in a)) throw new Error('no buildings in the answer');
  expect(a.buildings.bases).toBeDefined();
  const d = takePrepared(a.buildings, b.meta);
  expect(ringBases(t, d)).toBe(a.buildings.bases);   // found, not made again
  return d;
}
async function checkBases(b: LayerData, late: boolean): Promise<void> {
  const t = ground(), got = await withGround(b, t, late);
  const here = ringBases(t, tiled(measureRoofs(copy(b), true, true), TILE_M, true));
  same(ringBases(t, got), here, 'bases');
  expect(new Set(here).size).toBeGreaterThan(10);
}

/** The two workers wired as the page wires them, against one worker's answer. */
async function checkHalf(b: LayerData, late: boolean): Promise<void> {
  const t = ground(), one = await withGround(b, t, false), tell = { ground: { t: structuredClone(t), exag: terrainState.exag } };
  const line = new MessageChannel(), got: PrepAnswer[] = [];
  let done: (h: Half) => void = () => {}; const half = new Promise<Half>(r => { done = r; });
  const second = halfWorker((m, transfer) => { if ('half' in m) done(structuredClone(m, { transfer }).half); else throw new Error(JSON.stringify(m)); });
  if (!late) second(tell);
  second({ from: line.port2 });
  await prepWorker((m, transfer) => { got.push(structuredClone(m, { transfer })); })({ buildings: copy(b), options: ALL, awaitGround: true, half: line.port1 });
  if (late) second(tell);
  const a = got[0], h = await half;
  line.port1.close();
  if (!('buildings' in a)) throw new Error('no buildings in the answer');
  expect(a.buildings.sets ?? a.buildings.bases).toBeUndefined();   // left to the second
  const two = takePrepared({ ...a.buildings, ...h }, b.meta);
  same(two, one, 'bundle'); same(lodSets(two), lodSets(one), 'sets'); same(ringBases(t, two), ringBases(t, one), 'bases');
}

function check(b: LayerData): void {
  const here = tiled(measureRoofs(copy(b), true, true), TILE_M, true);
  const input = copy(b), a = through({ buildings: input, options: ALL });
  if (!('buildings' in a)) throw new Error('no buildings in the answer');
  const got = takePrepared(a.buildings, b.meta);
  same(got, here, 'bundle');
  same(lodSets(got), lodSets(here), 'sets');
  same(surfaceArrays(got), materials.surfaceArrays(here), 'surface');
  same(buildingLookArrays(got), materials.buildingLookArrays(here), 'look');
  const r = roofs.gableRoofs(here), t = tops.rooftops(here);
  same(mergeGeometries(gableRoofs(got), rooftops(got)), mergeGeometries(r, t), 'merged');
  const bare = <T extends object>(g: T) => ({ ...g, positions: null, colors: null });
  same(bare(gableRoofs(got)), bare(r), 'roofs');
  same(bare(rooftops(got)), bare(t), 'tops');
  // found, not made again
  expect(lodSets(got).low.positions).toBe(a.buildings.sets!.low.positions);
  expect(mergeGeometries(gableRoofs(got), rooftops(got))).toBe(a.buildings.both);
  // the flat tones, with illustrative detail off, are still the page's own
  same(surfaceArrays(got, false), materials.surfaceArrays(here, false), 'flat');
  // the sets can still be worked out again after they let go (lod.ts release)
  const s = lodSets(got), was = lodSets(here).low.positions.slice();
  s.low.release();
  same(s.low.positions, was, 'released');
}

describe('the preparation worker against the page', () => {
  it('makes the same of a small bundle', () => check(bundle()));
  it('stands the buildings on the ground as the page does', async () => { await checkBases(bundle(), false); await checkBases(bundle(), true); });
  it('answers without bases where no ground came', async () => {
    const got: PrepAnswer[] = [];
    await prepWorker(m => { got.push(m); })({ buildings: bundle(), options: ALL });
    expect('buildings' in got[0] && got[0].buildings.bases).toBe(undefined);
  });
  it('makes only what is asked', () => {
    const a = through({ buildings: bundle(), options: { measured: true, size: TILE_M, lod: false, look: false, roofs: false } });
    expect('buildings' in a && Object.entries(a.buildings).filter(([, v]) => v !== undefined).map(([k]) => k).sort()).toEqual(['arrays', 'count', 'live', 'moved', 'tiles']);
  });
  it('makes the same with a second worker, the ground before or after', async () => {
    for (const late of [false, true]) await checkHalf(bundle(), late);
  });
  const dir = sceneDir();
  it.skipIf(!dir)('makes the same of the scene on disk', async () => {
    const s = new Scene(dir!);
    check(s.layer('buildings') as LayerData);
    await checkBases(s.layer('buildings') as LayerData, true);
    await checkHalf(s.layer('buildings') as LayerData, true);
    const parks = s.layer('parks') as LayerData, j = fringeJob(parks), a = through({ fringe: structuredClone(j) });
    same('fringe' in a ? a.fringe : null, parkFringe(j.positions, j.starts, j.filter), 'fringe');
  }, 120000);
});

/** A stand-in for the worker, whose answers come a task later; `mode`: how it fails. */
function fake(mode: 'ok' | 'silent' | 'dies' | 'dies-late' | 'throws'): Worker & { ended: boolean } {
  const w = { ended: false, onmessage: null as ((e: unknown) => void) | null, onerror: null as ((e: unknown) => void) | null,
    terminate() { w.ended = true; },
    postMessage(m: PrepAsk, transfer: Transferable[]) {
      const ask = structuredClone(m, { transfer });
      setTimeout(() => {
        if (mode === 'dies-late') { w.onerror?.({ message: 'out of memory', preventDefault() {} }); return; }
        w.onmessage?.({ data: mode === 'throws' ? { error: 'bad', of: 'fringe' in ask ? 'fringe' : 'buildings' } : answerPrep(ask as PrepJob).msg });
      }, 0);
    } };
  setTimeout(() => { if (mode === 'dies') w.onerror?.({ message: 'no script', preventDefault() {} }); else if (mode !== 'silent') w.onmessage?.({ data: { ready: true } }); }, 0);
  return w as unknown as Worker & { ended: boolean };
}
// The look's files import each other in a ring, which starts only when entered in one order: each file below is the first
// one loaded, as in the worker and as main.ts loads the page's side.
describe('the files load from cold', () => {
  it('the worker starts and says it is ready', async () => {
    vi.resetModules();
    const said: unknown[] = [];
    vi.stubGlobal('self', { postMessage: (m: unknown) => said.push(m) });
    await import('../src/scene/prep_worker');
    expect(said).toEqual([{ ready: true }]);
    vi.unstubAllGlobals();
  });
  it('the page side loads first', async () => {
    vi.resetModules();
    expect(typeof (await import('../src/scene/prep')).PrepWorker).toBe('function');
    await import('../src/scene/layers');
  });
});
describe('the page with the preparation worker', () => {
  const quiet = () => vi.spyOn(console, 'warn').mockImplementation(() => {});
  it('hands the arrays over and takes the tiled bundle, and ends the worker', async () => {
    const w = fake('ok'), p = new PrepWorker(() => w), b = bundle(), again = vi.fn();
    const got = await p.buildings(b, ALL, again) as TiledData;
    expect(b.arrays.positions.length).toBe(0);
    same(got, tiled(bundle(), TILE_M), 'bundle');
    expect(again).not.toHaveBeenCalled();
    expect(w.ended).toBe(true);
  });
  it.each(['silent', 'dies'] as const)('keeps the arrays when the worker is %s at the start', async mode => {
    const warn = quiet(), p = new PrepWorker(() => fake(mode)), b = bundle(), again = vi.fn();
    expect(await p.buildings(b, ALL, again)).toBe(b);
    same(b, bundle());
    expect(again).not.toHaveBeenCalled();
    warn.mockRestore();
  });
  it('keeps the arrays when no worker can be made', async () => {
    const p = new PrepWorker(() => { throw new Error('no workers'); }), b = bundle();
    expect(await p.buildings(b, ALL, async () => bundle())).toBe(b);
  });
  it.each(['dies-late', 'throws'] as const)('loads the buildings again when the worker %s with them', async mode => {
    const warn = quiet(), p = new PrepWorker(() => fake(mode)), fresh = bundle();
    expect(await p.buildings(bundle(), ALL, async () => fresh)).toBe(fresh);
    warn.mockRestore();
  });
  it('finds the parks’ edge once it is made, and nothing where the worker failed', async () => {
    const warn = quiet(), parks: LayerData = { count: 1, arrays: { positions: new Float32Array([0, 0, 0, 50, 50, 0]), startIndices: new Uint32Array([0, 3]), start: new Float32Array([1900]), end: new Float32Array([9999]) }, meta: {} };
    await new PrepWorker(() => fake('throws')).fringe(parks, fringeJob(parks));
    expect(fringeOf(parks)).toBeUndefined();
    await new PrepWorker(() => fake('ok')).fringe(parks, fringeJob(parks));
    const j = fringeJob(parks);
    same(fringeOf(parks), parkFringe(j.positions, j.starts, j.filter));
    warn.mockRestore();
  });
});
