import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { BAND_MARGIN, FAR_CELL_TILES, FAR_FROM_M, FAR_MOVING_M, lodSets, simplifyRing, tileBands, unitCounts } from '../src/scene/lod';
import type { Tile, TiledData } from '../src/scene/tiles';

const ring = (pts: [number, number][]) => [...pts, pts[0]];
function bundle(rings: { pts: [number, number][]; height: number; tier?: number; cont?: number }[]): LayerData {
  const si = [0], pos: number[] = [];
  for (const r of rings) { for (const [x, y] of ring(r.pts)) pos.push(x, y); si.push(pos.length / 2); }
  return { count: rings.length, arrays: {
    startIndices: Uint32Array.from(si), positions: Float32Array.from(pos),
    height: Float32Array.from(rings.map(r => r.height)), tier: Uint8Array.from(rings.map(r => r.tier ?? 0)),
    cont: Uint8Array.from(rings.map(r => r.cont ?? 0)),
  } } as unknown as LayerData;
}
// a 6 by 12 m house: a vertex in the middle of one side, and a 0.3 m jog in another
const HOUSE: [number, number][] = [[0, 0], [3, 0], [6, 0], [6, 5], [6.3, 5.2], [6, 5.4], [6, 12], [0, 12]];
// an L with a 4 m notch: nothing within a metre of a straight line
const ELL: [number, number][] = [[0, 0], [10, 0], [10, 4], [6, 4], [6, 10], [0, 10]];

describe('simplifyRing', () => {
  const run = (pts: [number, number][], tol = 1) => {
    const flat = ring(pts).flat(), keep = new Uint8Array(pts.length + 1);
    const kept = simplifyRing(flat, 0, pts.length + 1, tol, keep);
    return { kept, keep: [...keep] };
  };
  it('drops vertices within the tolerance of the outline and keeps the ring closed', () => {
    const r = run(HOUSE);
    expect(r.kept).toBe(5);
    expect(r.keep).toEqual([1, 0, 1, 0, 0, 0, 1, 1, 1]);
  });
  it('keeps every corner that stands off the outline by more than the tolerance', () => {
    expect(run(ELL).kept).toBe(ELL.length + 1);
  });
  it('keeps a ring whole when it would be left with fewer than four vertices', () => {
    const sliver: [number, number][] = [[0, 0], [8, 0.2], [16, 0], [8, -0.2]];
    const r = run(sliver);
    expect(r.kept).toBe(5);
    expect(r.keep).toEqual([1, 1, 1, 1, 1]);
    const dot: [number, number][] = [[0, 0], [0.3, 0], [0.3, 0.3], [0, 0.3]];
    expect(run(dot).keep).toEqual([1, 1, 1, 1, 1]);
  });
  it('marks only its own ring', () => {
    const flat = [...ring(ELL).flat(), ...ring(HOUSE).flat()], keep = new Uint8Array(ELL.length + HOUSE.length + 2).fill(7);
    simplifyRing(flat, ELL.length + 1, ELL.length + HOUSE.length + 2, 1, keep);
    expect([...keep.subarray(0, ELL.length + 1)]).toEqual(Array(ELL.length + 1).fill(7));
  });
});

describe('lodSets', () => {
  const b = bundle([
    { pts: HOUSE, height: 9 },
    { pts: ELL, height: 40 },                      // tall: kept in full
    { pts: HOUSE, height: 12, tier: 1 },           // a landmark part: drawn by its own layer
    { pts: HOUSE, height: 8 },                     // a tower's podium, low itself
    { pts: ELL, height: 60, cont: 1 },             // and its tower: the building is tall
    { pts: ELL, height: 14.9 },
  ]);
  const { low, tall } = lodSets(b);
  it('puts each ring in one set, by its building\'s height, and leaves landmark parts out', () => {
    expect([...new Set(low.owner)]).toEqual([0, 5]);
    expect([...new Set(tall.owner)]).toEqual([1, 3, 4]);
    expect(low.count).toBe(2);
    expect(tall.count).toBe(3);
  });
  it('simplifies the low set and keeps the tall set\'s outlines', () => {
    expect([...low.startIndices]).toEqual([0, 5, 5 + ELL.length + 1]);
    expect([...tall.startIndices]).toEqual([0, ELL.length + 1, ELL.length + 1 + HOUSE.length + 1, 2 * ELL.length + HOUSE.length + 3]);
    expect([...low.positions.subarray(0, 10)]).toEqual([0, 0, 6, 0, 6, 12, 0, 12, 0, 0]);
  });
  it('gives each polygon one ring of the bundle, rising, and each vertex its own', () => {
    const si = b.arrays.startIndices as Uint32Array, pos = b.arrays.positions as Float32Array;
    for (const s of [low, tall]) {
      let last = -1;
      for (let p = 0; p < s.count; p++) {
        const o = s.owner[s.startIndices[p]];
        expect(o).toBeGreaterThan(last);
        last = o;
        for (let v = s.startIndices[p]; v < s.startIndices[p + 1]; v++) {
          expect(s.owner[v]).toBe(o);
          expect(s.vfrom[v]).toBeGreaterThanOrEqual(si[o]);
          expect(s.vfrom[v]).toBeLessThan(si[o + 1]);
          expect(s.positions[v * 2]).toBe(pos[s.vfrom[v] * 2]);
          expect(s.positions[v * 2 + 1]).toBe(pos[s.vfrom[v] * 2 + 1]);
        }
      }
    }
  });
  it('names each polygon\'s ring and tile, and works its arrays out again once let go', () => {
    const s = lodSets({ ...b }).low, was = { positions: s.positions, owner: s.owner.slice(), vfrom: s.vfrom.slice(), slot: s.slot.slice() };
    for (let p = 0; p < s.count; p++) { expect(s.ring[p]).toBe(s.owner[s.startIndices[p]]); expect(s.ringSlot[p]).toBe(s.slot[s.startIndices[p]]); }
    s.release();
    expect(s.positions).not.toBe(was.positions);
    expect({ positions: s.positions, owner: s.owner, vfrom: s.vfrom, slot: s.slot }).toEqual(was);
    expect(s.positions).toBe(s.positions);
  });
  it('is cached per bundle', () => { expect(lodSets(b)).toBe(lodSets(b)); });
});

describe('lodSets in units', () => {
  // three tiles of standing rings, two of them in one cell of FAR_CELL_TILES tiles, and a tile of ended rings; each
  // tile's rings are in the order of the year they appear (`live`)
  const rings = [
    { pts: HOUSE, height: 9 }, { pts: ELL, height: 30 }, { pts: HOUSE, height: 8 },                       // tile 0: 1700, 1800, 1900
    { pts: HOUSE, height: 7 }, { pts: HOUSE, height: 8 }, { pts: ELL, height: 50, cont: 1 }, { pts: ELL, height: 9 },   // tile 1: 1750, 1800, 1800, 1950
    { pts: HOUSE, height: 9 },                                                                          // tile 2: 1850
    { pts: HOUSE, height: 9 }, { pts: HOUSE, height: 9 },                                                 // tile 3 (ended): 1700, 1720
  ];
  const b = bundle(rings) as unknown as TiledData;
  const si = b.arrays.startIndices as Uint32Array;
  const tile = (i0: number, i1: number, cell?: [number, number], end?: number): Tile =>
    ({ i0, i1, v0: si[i0], v1: si[i1], box: [0, 0, 1, 1], top: 50, cell, end });
  b.tiles = [tile(0, 3, [0, 0]), tile(3, 7, [FAR_CELL_TILES - 1, 1]), tile(7, 8, [FAR_CELL_TILES, 0]), tile(8, 10, undefined, 1890)];
  b.live = Float32Array.from([1700, 1800, 1900, 1750, 1800, 1800, 1950, 1850, 1700, 1720]);
  const { low, tall, tallRing } = lodSets(b);
  const owners = (s: typeof low, u: number) => { const o = []; for (let p = s.units[u].i0; p < s.units[u].i1; p++) o.push(s.owner[s.startIndices[p]]); return o; };
  it('makes one unit of the standing tiles of a cell, and one of each tile of ended rings', () => {
    expect(low.units.map(u => u.tiles)).toEqual([[0, 1], [2], [3]]);
    expect(tall.units.map(u => u.tiles)).toEqual([[0, 1], [2], [3]]);
    expect(low.units.map(u => u.end)).toEqual([undefined, undefined, 1890]);
  });
  it('orders a unit by the year its rings appear, and keeps the parts of a building together', () => {
    expect(owners(low, 0)).toEqual([0, 3, 2, 6]);
    expect(owners(tall, 0)).toEqual([1, 4, 5]);
    expect(owners(low, 1)).toEqual([7]);
    expect(owners(low, 2)).toEqual([8, 9]);
    expect([...low.key]).toEqual([1700, 1750, 1900, 1950, 1850, 1700, 1720]);
    expect([...tallRing]).toEqual([0, 1, 0, 0, 1, 1, 0, 0, 0, 0]);
  });
  it('gives each vertex the place of its tile in its unit', () => {
    for (const s of [low, tall]) s.units.forEach(u => {
      for (let v = u.v0; v < u.v1; v++) {
        const k = u.tiles[s.slot[v]];
        expect(s.owner[v]).toBeGreaterThanOrEqual(b.tiles![k].i0);
        expect(s.owner[v]).toBeLessThan(b.tiles![k].i1);
      }
    });
  });
  it('covers each set with its units, in order', () => {
    for (const s of [low, tall]) {
      let p = 0, v = 0;
      for (const u of s.units) { expect([u.i0, u.v0]).toEqual([p, v]); p = u.i1; v = u.v1; expect(v).toBe(s.startIndices[p]); }
      expect(p).toBe(s.count);
    }
  });
  it('draws of each unit the polygons that have appeared by the year, and nothing of a unit whose rings have all ended', () => {
    expect([...unitCounts(low, 1690)]).toEqual([0, 0, 0]);
    expect([...unitCounts(low, 1760)]).toEqual([2, 0, 2]);
    expect([...unitCounts(low, 1850)]).toEqual([2, 1, 2]);
    expect([...unitCounts(low, 1891)]).toEqual([2, 1, 0]);
    expect([...unitCounts(low, 2026)]).toEqual([4, 1, 0]);
    expect([...unitCounts(tall, 1800)]).toEqual([3, 0, 0]);
    expect([...unitCounts(tall, 1799)]).toEqual([0, 0, 0]);
  });
});

describe('tileBands', () => {
  const on = { still: 1, pitch: 50 };
  it('bands a tile by its scale and leaves a tile out of view as it was', () => {
    const tiles = {};
    expect([...tileBands(tiles, [0, FAR_FROM_M / 2, FAR_FROM_M * 2, -1], on)]).toEqual([0, 0, 1, 0]);
    expect([...tileBands(tiles, [-1, -1, -1, -1], on)]).toEqual([0, 0, 1, 0]);
  });
  it('changes band only past the limit by the margin', () => {
    const tiles = {};
    const at = (s: number) => tileBands(tiles, [s], on)[0];
    expect(at(FAR_FROM_M * (1 + BAND_MARGIN / 2))).toBe(0);
    expect(at(FAR_FROM_M * (1 + 2 * BAND_MARGIN))).toBe(1);
    expect(at(FAR_FROM_M * (1 - BAND_MARGIN / 2))).toBe(1);
    expect(at(FAR_FROM_M * (1 - 2 * BAND_MARGIN))).toBe(0);
  });
  it('reaches closer with the far band while the camera moves', () => {
    const s = (FAR_FROM_M + FAR_MOVING_M) / 2;
    expect(tileBands({}, [s], on)[0]).toBe(0);
    expect(tileBands({}, [s], { ...on, still: 0 })[0]).toBe(1);
  });
});
