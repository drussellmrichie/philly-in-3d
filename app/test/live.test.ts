import { SolidPolygonLayer } from '@deck.gl/layers';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { LayerData } from '../src/load';
import { hilbert, LIVE_MARGIN, liveOrder, livePolygons, liveRings, PrefixPolygonLayer, setPassFade } from '../src/scene/live';
import { tiled, tileRanges } from '../src/scene/tiles';

/** Squares of side 10 m at the given lower-left corners, with [start, end, tier] per ring. */
function bundle(rows: [number, number, number, number, number][]): LayerData {
  const n = rows.length;
  const positions = new Float32Array(n * 8), startIndices = new Uint32Array(n + 1);
  const start = new Float32Array(n), end = new Float32Array(n), tier = new Uint8Array(n), height = new Float32Array(n);
  rows.forEach(([x, y, s, e, t], i) => {
    positions.set([x, y, x, y + 10, x + 10, y + 10, x + 10, y], i * 8);
    startIndices[i + 1] = (i + 1) * 4;
    start[i] = s; end[i] = e; tier[i] = t; height[i] = i;   // height: the ring's old index
  });
  return { count: n, arrays: { positions, startIndices, start, end, tier, height }, meta: {} };
}

describe('live order within the tiles', () => {
  // the order by year alone
  const { placedTo } = liveOrder;
  liveOrder.placedTo = -Infinity;
  beforeAll(() => { liveOrder.placedTo = -Infinity; });
  afterAll(() => { liveOrder.placedTo = placedTo; });
  // one 100 m cell: standing rings out of start order, ended rings in two END_BUCKETS groups, a landmark part
  const b = bundle([
    [0, 0, 1900, 9999, 0],   // 0
    [20, 0, 1800, 9999, 0],  // 1
    [40, 0, 1850, 1940, 2],  // 2: ends in (1900, 1950]
    [60, 0, 1700, 1890, 3],  // 3: ends by 1900
    [0, 20, 1500, 9999, 0],  // 4: before the scene's first year: always
    [20, 20, 1820, 1930, 2], // 5: ends in (1900, 1950]
    [40, 20, 1750, 9999, 1], // 6: a landmark part, never drawn by the tiled layers
    [60, 20, 2030, 9999, 0], // 7
  ]);
  const t = tiled(b, 100);
  const old = Array.from(t.arrays.height);

  it('puts the standing rings first, then the ended ones by the year they end, each by start', () => {
    expect(old).toEqual([4, 1, 0, 7, 6, 3, 5, 2]);
    expect(t.tiles!.map(x => [x.i0, x.i1, x.end])).toEqual([[0, 5, 9999], [5, 6, 1890], [6, 8, 1940]]);
  });
  it('keeps for each ring the year it may first be drawn, never after its start', () => {
    expect(Array.from(t.live!)).toEqual([-Infinity, 1800, 1900, 2030, Infinity, 1700, 1820, 1850]);
  });
  it('draws the prefix that has started, and nothing of a tile past its last end', () => {
    expect(Array.from(liveRings(t.live!, t.tiles!, 1600))).toEqual([1, 0, 0]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 1800))).toEqual([2, 1, 0]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 1890))).toEqual([2, 1, 2]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 1890 + LIVE_MARGIN * 2))).toEqual([2, 0, 2]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 1900))).toEqual([3, 0, 2]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 2026))).toEqual([3, 0, 0]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 2050))).toEqual([4, 0, 0]);
  });
  it('never leaves out a ring the filter would draw', () => {
    for (let y = 1600; y <= 2100; y += 0.25) {
      const n = liveRings(t.live!, t.tiles!, y);
      t.tiles!.forEach((tile, k) => {
        for (let i = tile.i0; i < tile.i1; i++) {
          const s = t.arrays.start[i], e = t.arrays.end[i], shown = (s <= 1600 || s <= y) && y <= e && t.arrays.tier[i] !== 1;
          if (shown) expect(i - tile.i0).toBeLessThan(n[k]);
        }
      });
    }
  });
  it('uses a sourced construction start when it is earlier', () => {
    const r = bundle([[0, 0, 1900, 9999, 0], [20, 0, 1880, 9999, 0]]);
    r.arrays.rise = new Float32Array([1870, 0]);
    const u = tiled(r, 100);
    expect(Array.from(u.arrays.height)).toEqual([0, 1]);
    expect(Array.from(liveRings(u.live!, u.tiles!, 1875))).toEqual([1]);
  });
  it('moves a building split into parts whole, at its earliest part', () => {
    const r = bundle([[0, 0, 1900, 9999, 0], [20, 0, 1950, 9999, 0], [40, 0, 1800, 9999, 0]]);
    r.arrays.cont = new Uint8Array([0, 1, 0]);
    const u = tiled(r, 100);
    expect(Array.from(u.arrays.height)).toEqual([2, 0, 1]);
    expect(Array.from(u.live!)).toEqual([1800, 1900, 1900]);
  });
  it('tiles ended rings by larger cells than standing ones', () => {
    // two standing and two ended rings in cells 0 and 1 of a 100 m grid: two standing tiles, one ended tile
    const r = bundle([[0, 0, 1900, 9999, 0], [150, 0, 1900, 9999, 0], [10, 10, 1850, 1940, 2], [160, 10, 1800, 1930, 2]]);
    const u = tiled(r, 100);
    expect(Array.from(u.arrays.height)).toEqual([0, 1, 3, 2]);
    expect(u.tiles!.map(x => [x.i0, x.i1, x.end])).toEqual([[0, 1, 9999], [1, 2, 9999], [2, 4, 1940]]);
  });
  it('carries the prefix to a geometry made in the bundle order', () => {
    // roof polygons (three vertices each): two for ring 1, one for ring 2, one for ring 6
    const owner = new Uint32Array([1, 1, 2, 6]);
    const g = { count: 4, startIndices: new Uint32Array([0, 3, 6, 9, 12]), owner };
    const ranges = tileRanges(g, t.tiles!);
    expect(ranges.map(r => [r.i0, r.i1])).toEqual([[0, 3], [3, 3], [3, 4]]);
    expect(Array.from(livePolygons(g, t.tiles!, ranges, liveRings(t.live!, t.tiles!, 1800)))).toEqual([2, 0, 0]);
    expect(Array.from(livePolygons(g, t.tiles!, ranges, liveRings(t.live!, t.tiles!, 1900)))).toEqual([3, 0, 1]);
  });
});

describe('a pass faded out while the camera moves', () => {
  afterEach(() => { setPassFade('shadows', 1); vi.restoreAllMocks(); });
  const drawn = (id: string, props = {}) => {
    const base = vi.spyOn(SolidPolygonLayer.prototype as unknown as { _drawLayer(o: unknown): void }, '_drawLayer').mockImplementation(() => {});
    base.mockClear();
    const layer = new PrefixPolygonLayer({ id, data: [], ...props });
    (layer as unknown as { _drawLayer(o: unknown): void })._drawLayer({});
    return { calls: base.mock.calls.length, layer };
  };
  it('does not enter the draw of its tiles at strength 0, and does at any other', () => {
    expect(drawn('shadows#12').calls).toBe(1);
    setPassFade('shadows', 0);
    expect(drawn('shadows#12').calls).toBe(0);
    expect(drawn('shadows').calls).toBe(0);
    setPassFade('shadows', 0.2);
    expect(drawn('shadows#12').calls).toBe(1);
  });
  it('leaves the other passes alone', () => {
    setPassFade('shadows', 0);
    expect(drawn('buildings#12').calls).toBe(1);
    expect(drawn('contact-shade#12').calls).toBe(1);
  });
  it('keeps its layers visible, so they stay in the frame and keep their buffers', () => {
    setPassFade('shadows', 0);
    expect(drawn('shadows#12').layer.props.visible).toBe(true);
  });
});

describe('order by place of what stands from the first year', () => {
  const D = 200;
  const b = bundle([
    [3 * D, 0, 1900, 9999, 0], [0, 0, 2020, 9999, 0], [0, 3 * D, 2040, 9999, 0], [D, 0, 1700, 9999, 0], [2 * D, 0, 2026, 9999, 0], [0, D, 2030, 9999, 0], [10, 0, 1800, 9999, 1],
  ]);
  beforeAll(() => { liveOrder.placedTo = 2026; });
  it('puts neighbours together, then what comes later by its year, landmark parts last', () => {
    const t = tiled(b, 2000);
    expect(Array.from(t.arrays.height).slice(4)).toEqual([5, 2, 6]);
    expect(Array.from(t.live!)).toEqual([-Infinity, -Infinity, -Infinity, -Infinity, 2030, 2040, Infinity]);
    const x = Array.from(t.arrays.height).slice(0, 4).map(i => b.arrays.positions[i * 8]);
    expect(x[0]).toBe(0);
    expect(new Set(x).size).toBe(4);
    expect(Array.from(liveRings(t.live!, t.tiles!, 2026))).toEqual([4]);
    expect(Array.from(liveRings(t.live!, t.tiles!, 2035))).toEqual([5]);
  });
  it('keeps the parts of a building together and in order', () => {
    const r = bundle([[0, 0, 1900, 9999, 0], [900, 0, 1950, 9999, 0], [40, 0, 1800, 9999, 0], [901, 0, 1800, 9999, 0]]);
    r.arrays.cont = new Uint8Array([0, 1, 0, 0]);
    const h = Array.from(tiled(r, 2000).arrays.height);
    expect(h.indexOf(1)).toBe(h.indexOf(0) + 1);
  });
  it('takes every cell once, each next to the one before', () => {
    const at: [number, number][] = [];
    for (let x = 0; x < 16; x++) for (let y = 0; y < 16; y++) at[hilbert(x, y, 4)] = [x, y];
    expect(at.length).toBe(256);
    for (let i = 1; i < 256; i++) expect(Math.abs(at[i][0] - at[i - 1][0]) + Math.abs(at[i][1] - at[i - 1][1])).toBe(1);
  });
});
