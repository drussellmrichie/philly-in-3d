/**
 * Each check of scene_checks.ts passes on a small, well-formed scene written here, and fails on a copy broken in the
 * way it exists to catch.
 */
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as C from './scene_checks';
import { Scene } from './scene_files';

type Arr = Float32Array | Uint8Array | Uint32Array;
const DT = (a: Arr) => (a instanceof Float32Array ? 'float32' : a instanceof Uint32Array ? 'uint32' : 'uint8');

let dir = '';
const put = (file: string, bytes: Uint8Array | string) => writeFileSync(path.join(dir, file), bytes);
const raw = (a: Arr) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
function layer(name: string, count: number, arrays: Record<string, [Arr, number]>, meta: Record<string, unknown> = {}) {
  const spec: Record<string, unknown> = {};
  for (const [k, [a, size]] of Object.entries(arrays)) {
    put(`${name}.${k}.bin`, raw(a));
    spec[k] = { dtype: DT(a), size, length: a.length, file: `${name}.${k}.bin` };
  }
  put(`${name}.json`, JSON.stringify({ count, arrays: spec, meta }));
}
const editJson = (name: string, f: (j: any) => void) => {
  const j = JSON.parse(readFileSync(path.join(dir, `${name}.json`), 'utf8'));
  f(j);
  put(`${name}.json`, JSON.stringify(j));
};
const f32 = (...v: number[]) => Float32Array.from(v), u8 = (...v: number[]) => Uint8Array.from(v), u32 = (...v: number[]) => Uint32Array.from(v);
const square = (x: number) => [x, 0, x + 1, 0, x + 1, 1, x, 1];

/** Three buildings (the second continues the first), today's ground, roads, rail and a bridge with profiles, trees,
 *  and parked cars. */
function writeScene() {
  const bld = {
    positions: [f32(...square(0), ...square(2), ...square(4), 4, 0.5), 2],
    startIndices: [u32(0, 4, 8, 13), 1],
    start: [f32(1900, 1900, 1950), 1], end: [f32(9999, 9999, 2030), 1], height: [f32(10, 10, 20), 1],
    cont: [u8(0, 1, 0), 1], surf: [u8(1, 2, 3, 1, 2, 3, 1, 2, 3), 3], walls: [new Uint8Array(13), 1],
  } as Record<string, [Arr, number]>;
  layer('buildings', 3, bld, { anchors: [[0, [0, 0, 3, 0, 3, 1, 0, 1]]] });
  layer('roads', 2, { positions: [f32(0, 0, 1, 0, 1, 1, 2, 1), 2], startIndices: [u32(0, 2, 4), 1], start: [f32(1800, 1800), 1], end: [f32(9999, 9999), 1] });
  layer('rail', 1, { positions: [f32(0, 0, 5, 5), 2], startIndices: [u32(0, 2), 1], start: [f32(1850), 1], end: [f32(9999), 1] });
  layer('bridges', 1, { positions: [f32(0, 0, 0, 5), 2], startIndices: [u32(0, 2), 1], start: [f32(1930), 1], end: [f32(9999), 1] });
  layer('terrain_profiles', 2, {
    positions: [f32(0, 0, 1, 0, 0, 0, 0, 5), 2], startIndices: [u32(0, 2, 4), 1], tgz: [f32(1, 2, 3, 4), 1],
    src: [u32(1, 0), 1], which: [u8(0, 2), 1], from: [f32(-1e4, -1e4), 1], until: [f32(1e4, 1e4), 1],
  });
  layer('ground', 1, { positions: [f32(...square(0)), 2], startIndices: [u32(0, 4), 1], start: [f32(1700), 1], end: [f32(9999), 1], block: [f32(0), 1] },
    { blocks: '1:abc' });
  put('treetops.json', JSON.stringify({ tiles: [[0, 0, 2]], count: 2 }));
  put('treetops.bin', new Uint8Array(14));
  put('treetops_mask.webp', new Uint8Array(1));
  put('parked_cars.json', JSON.stringify({ bytes_per_car: 11, tiles: [[0, 0, 1], [1, 0, 2]], count: 3 }));
  put('parked_cars.bin', new Uint8Array(33));
  put('streets_a.json', '{}');
  put('credits.json', '{}');
  put('manifest.json', JSON.stringify({ origin: { lon: 0, lat: 0 }, bbox: [], first_year: 2026, content: ['credits'],
    layers: ['buildings', 'roads', 'rail', 'bridges', 'terrain_profiles', 'ground',
      'treetops', 'parked_cars', 'streets_a'] }));
}
const scene = () => new Scene(dir);
const BINARY = ['buildings', 'roads', 'rail', 'bridges', 'terrain_profiles', 'ground'];

beforeEach(() => { dir = mkdtempSync(path.join(tmpdir(), 'scene-checks-')); writeScene(); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('the well-formed fixture', () => {
  it('passes every check', () => {
    const s = scene();
    expect(s.binaryLayers().sort()).toEqual([...BINARY].sort());
    expect(C.checkFiles(s)).toEqual([]);
    for (const n of BINARY) {
      expect(C.checkArrays(s, n)).toEqual([]);
      expect(C.checkRings(s, n)).toEqual([]);
      expect(C.checkFinite(s, n)).toEqual([]);
      expect(C.reversedYears(s, n)).toEqual([]);
    }
    expect(C.checkProfiles(s)).toEqual([]);
    expect(C.checkAnchors(s)).toEqual([]);
    expect(C.checkTiledPoints(s)).toEqual([]);
  });
});

describe('each check fails on broken data', () => {
  it('files: a binary the JSON names is missing', () => {
    unlinkSync(path.join(dir, 'buildings.height.bin'));
    expect(C.checkFiles(scene())).toEqual(['buildings: buildings.height.bin is missing']);
  });
  it('files: a manifest layer has no JSON, a companion file is missing', () => {
    unlinkSync(path.join(dir, 'streets_a.json'));
    unlinkSync(path.join(dir, 'parked_cars.bin'));
    expect(C.checkFiles(scene())).toEqual(['manifest names streets_a, but streets_a.json is missing', 'parked_cars: parked_cars.bin is missing']);
  });
  it('arrays: a file shorter than the JSON says', () => {
    put('buildings.height.bin', raw(f32(10, 10)));
    expect(C.checkArrays(scene(), 'buildings')[0]).toMatch(/height: 8 bytes, the JSON says 3 float32/);
  });
  it('arrays: a per-feature array written per vertex (spikes to the origin, DESIGN.md 14.1)', () => {
    layer('roads', 2, { positions: [f32(0, 0, 1, 0, 1, 1, 2, 1), 2], startIndices: [u32(0, 2, 4), 1], start: [f32(1800, 1800, 1800, 1800), 1], end: [f32(9999, 9999), 1] });
    expect(C.checkArrays(scene(), 'roads')).toEqual(['roads.start: 4 items, want 2 (one per feature)']);
  });
  it('arrays: a per-vertex array written per feature', () => {
    editJson('buildings', j => { j.arrays.walls.length = 3; });
    put('buildings.walls.bin', new Uint8Array(3));
    expect(C.checkArrays(scene(), 'buildings')).toEqual(['buildings.walls: 3 items, want 13 (one per vertex)']);
  });
  it('rings: startIndices that do not end at the vertex count, and a one-vertex ring', () => {
    put('roads.startIndices.bin', raw(u32(0, 3, 3)));
    const p = C.checkRings(scene(), 'roads');
    expect(p).toContain('roads: startIndices ends at 3, the positions hold 4 vertices');
    expect(p).toContain('roads: ring 1 has 0 vertices');
  });
  it("mesh: a triangle on another run's vertex, and a run with none", () => {
    put('roads.indices.bin', raw(u32(0, 1, 2)));
    editJson('roads', j => { j.arrays.indices = { dtype: 'uint32', size: 1, length: 3, file: 'roads.indices.bin' }; });
    const p = C.checkMesh(scene(), 'roads');
    expect(p[0]).toMatch(/triangle 0 uses vertex 2, outside its run 0/);
    expect(p[1]).toBe('roads: the triangles end in run 0, the layer has 2 runs');
  });
  it('finite: a NaN height and an infinite position', () => {
    put('buildings.height.bin', raw(f32(10, NaN, 20)));
    expect(C.checkFinite(scene(), 'buildings')).toEqual(['buildings.height[1] is NaN']);
    put('rail.positions.bin', raw(f32(0, 0, Infinity, 5)));
    expect(C.checkFinite(scene(), 'rail')).toEqual(['rail.positions[2] is Infinity']);
  });
  it('years: a feature that ends before it starts', () => {
    put('roads.end.bin', raw(f32(9999, 1700)));
    expect(C.reversedYears(scene(), 'roads')).toEqual([1]);
  });
  it('profiles: src past the bridges, and an unknown which', () => {
    put('terrain_profiles.src.bin', raw(u32(1, 1)));
    expect(C.checkProfiles(scene())).toEqual(["terrain_profiles[1]: src 1 past bridges's 1"]);
    put('terrain_profiles.which.bin', u8(0, 4));
    expect(C.checkProfiles(scene())).toEqual(['terrain_profiles[1]: which 4 names no layer']);
  });
  it("anchors: one on a continuing ring, one past the count, one with an odd list", () => {
    editJson('buildings', j => { j.meta.anchors = [[1, [0, 0]], [9, [0, 0]], [2, [0, 0, 1]]]; });
    expect(C.checkAnchors(scene())).toEqual([
      'buildings anchor 1: ring continues the one before it (cont 1)', 'buildings anchor 9: no such ring (3)',
      'buildings anchor 2: 3 coordinates, not an even list of numbers']);
  });
  it("tiled points: a binary one tree short of its index", () => {
    put('treetops.bin', new Uint8Array(7));
    expect(C.checkTiledPoints(scene())).toEqual(['treetops.bin: 7 bytes, the tile index 2 x 7 = 14']);
  });
  it('reader: a gzipped file (an assembled site) reads as the plain one', async () => {
    const { gzipSync } = await import('node:zlib');
    put('buildings.height.bin', gzipSync(raw(f32(10, 10, 20))));
    expect(C.checkArrays(scene(), 'buildings')).toEqual([]);
    expect(Array.from(scene().layer('buildings').arrays.height)).toEqual([10, 10, 20]);
  });
});
