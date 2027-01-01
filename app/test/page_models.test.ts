import { describe, expect, it, vi } from 'vitest';
import type { Layer } from '@deck.gl/core';
import type { LayerData } from '../src/load';
import { MAT, type Mesh } from '../src/scene/detail/build';
import { BRICK_SHADER } from '../src/scene/detail/brick_shader';
import { CLEAR_BRICK_SHADER } from '../src/scene/detail/clear_brick_shader';
import { LANDMARK_SHADER } from '../src/scene/detail/landmark_shader';
import { STADIUM_SHADER } from '../src/scene/stadiums/seat_shader';
import { meshOf, placeOf, raisedOf, type NearModel } from '../src/scene/detail/near';
import { distanceTo, PAGE_LANDMARKS, PageModels, type PageLandmark } from '../src/scene/detail/page_models';
import { blocksIn, sinkBlocks, SUNK_M } from '../src/scene/detail/sink';

const ORIGIN = [-75.16, 39.98], all = await Promise.all(PAGE_LANDMARKS.map(async l => ({ l, models: (await l.load()).PAGE })));

describe("the page's landmarks (detail/page_models.ts)", () => {
  it('names each landmark and each model once', () => {
    const ids = all.flatMap(q => q.models.map(m => m.id));
    expect(new Set(ids).size).toBe(ids.length); expect(new Set(PAGE_LANDMARKS.map(l => l.key)).size).toBe(PAGE_LANDMARKS.length);
  });
  it('asks for each before it is drawn, from about where its models stand', () => {
    for (const { l, models } of all) {
      expect(models.length, l.key).toBeGreaterThan(0);
      for (const m of models) {
        const [x, y] = placeOf(m.place, ORIGIN), off = distanceTo(l, [x, y, 0], ORIGIN);
        expect(off, m.id).toBeLessThan(500); expect(l.ask - off, m.id).toBeGreaterThan(l.near + 500);
      }
    }
  });
  it('gives each model a shader program that has all its surfaces, of four programs in all', () => {
    const land = new Set<number>([MAT.tile, MAT.water, MAT.curtain, MAT.ribbon, MAT.skin, MAT.punch]), brick = new Set<number>([MAT.brick, MAT.sash, MAT.pane]);
    for (const { models } of all) for (const m of models) {
      const g: Mesh = meshOf(m), has = new Set<number>(); for (let i = 3; i < g.normals.length; i += 4) has.add(g.normals[i]);
      const need = m.extra === STADIUM_SHADER && ![...has].some(k => land.has(k)) ? STADIUM_SHADER : has.has(MAT.clear) ? CLEAR_BRICK_SHADER : [...has].some(k => land.has(k)) ? LANDMARK_SHADER : [...has].some(k => brick.has(k)) ? BRICK_SHADER : undefined;
      expect(m.extra === need, m.id).toBe(true);
      expect(has.has(MAT.well), m.id).toBe(false);
    }
  });

  const entry = (key: string, load: PageLandmark['load']): PageLandmark => ({ key, at: [ORIGIN[0], ORIGIN[1]], ask: 1000, near: 500, load });
  const model = (id: string) => ({ id, near: 1, make: 2 }) as unknown as NearModel;
  it('asks once, only within reach, and gives the models their distances', async () => {
    const load = vi.fn(async () => ({ PAGE: [model('a'), model('b')] })), p = new PageModels([entry('x', load)], () => 0), ready = vi.fn(), city = p.models;
    p.askNear([0, 0, 1200], ORIGIN, ready); expect(load).not.toHaveBeenCalled();
    p.askNear([0, 0, 900], ORIGIN, ready); p.askNear([0, 0, 800], ORIGIN, ready);
    await vi.waitFor(() => expect(ready).toHaveBeenCalledTimes(1));
    p.askNear([0, 0, 800], ORIGIN, ready); expect(load).toHaveBeenCalledTimes(1);
    expect(p.models.slice(city.length).map(m => [m.id, m.near, m.make])).toEqual([['a', 500, 1000], ['b', 500, 1000]]);
  });
  it('asks again for one that failed, but not at once', async () => {
    let t = 0; const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi.fn(async () => ({ PAGE: [model('a')] })); load.mockRejectedValueOnce(new Error('no network'));
    const p = new PageModels([entry('x', load)], () => t);
    await p.askAll(); await p.askAll(); expect(load).toHaveBeenCalledTimes(1);
    t = 11_000; await p.askAll(); expect(load).toHaveBeenCalledTimes(2); expect(p.models.at(-1)!.id).toBe('a');
    err.mockRestore();
  });
  it("lifts the Museum's terraces as the ground under them is, and all that stands on them by the same", () => {
    const m = all.find(q => q.l.key === 'museum')!.models[0], g = meshOf(m), up = raisedOf(m, 2), T = m.terrace!;
    expect(raisedOf(m, 2)).toBe(up);
    for (let i = 2; i < g.positions.length; i += 999) expect(up.mesh.positions[i]).toBeCloseTo(g.positions[i] + Math.max(0, Math.min(T, g.positions[i])), 3);
    expect(up.boxes[0][4]).toBeCloseTo(m.boxes()[0][4] + T, 6);
  });
});

describe('the ordinary buildings a model stands for (detail/sink.ts)', () => {
  // three squares 2 m wide: one in the model, one low, one 60 m off
  const sq = (x: number) => [x, 0, x, 2, x + 2, 2, x, 0], place = placeOf({ origin: ORIGIN, east: [ORIGIN[0] + 0.001, ORIGIN[1]] }, ORIGIN);
  const m = { id: 'm', square: [-5, -5, 5, 5], reach: 60, within: (x: number, y: number, h: number) => [x, y, h] } as unknown as NearModel;
  const bundle = () => ({ count: 3, arrays: { positions: new Float32Array([...sq(0), ...sq(1), ...sq(60)]), startIndices: new Uint32Array([0, 4, 8, 12]), height: new Float32Array([90, 8, 70]), tier: new Uint8Array(3) } }) as unknown as LayerData;
  const heights = () => new Float32Array([88, 8, 70]);
  const layer = (id: string, data: unknown): Layer => ({ id, props: { data }, clone: (p: { data: unknown }) => layer(id, p.data) }) as unknown as Layer;
  const values = (l: Layer) => [...(l.props as unknown as { data: { attributes: { getElevation: { value: Float32Array } } } }).data.attributes.getElevation.value];
  it('takes in the tall ones inside its square alone', () => expect(blocksIn(bundle(), m, place)).toEqual([0]));
  it('leaves other buildings inside its square', () => expect(blocksIn(bundle(), { ...m, spare: [[-1, -1, 3, 3]] }, place)).toEqual([]));
  it('in a film, those of a model marked for it alone', () => {
    const b = bundle(), l = [layer('buildings', { length: 3, startIndices: b.arrays.startIndices, attributes: { getElevation: { value: new Float32Array(12), size: 1 } } })], o = { buildings: b, heights, film: true };
    expect(sinkBlocks(l, [m], [place], o)[0]).toBe(l[0]); expect(values(sinkBlocks(l, [{ ...m, id: 's', sunk: true }], [place], o)[0])[0]).toBe(-SUNK_M);
  });
  it("gives a render's layer heights of its own, and leaves the bundle's", () => {
    const b = bundle(), value = Float32Array.from([88, 88, 88, 88, 8, 8, 8, 8, 70, 70, 70, 70]);
    const l = [layer('buildings', { length: 3, startIndices: b.arrays.startIndices, attributes: { getElevation: { value, size: 1 } } }), layer('trees', {})];
    const out = sinkBlocks(l, [m], [place], { buildings: b, heights });
    expect(values(out[0])).toEqual([-SUNK_M, -SUNK_M, -SUNK_M, -SUNK_M, 8, 8, 8, 8, 70, 70, 70, 70]); expect(out[1]).toBe(l[1]); expect(value[0]).toBe(88);
    expect(sinkBlocks(l, [m], [place], { buildings: b, heights })[0]).toBe(out[0]);
    expect(sinkBlocks(l, [], [], { buildings: b, heights })[0]).toBe(l[0]);
  });
  it("writes a tile's buffer once each way, and not before it is on the graphics card", () => {
    const b = bundle(), writes: [number, number[]][] = [], at: { buffer?: unknown; value?: unknown; size: number } = { value: new Float32Array(8), size: 1 };
    const l = [layer('buildings#4', { length: 2, startIndices: new Uint32Array([0, 4, 8]), range: { i0: 0, i1: 2, v0: 0, v1: 8 }, attributes: { getElevation: at } })], o = { buildings: b, heights };
    const later = vi.fn(); vi.stubGlobal('requestAnimationFrame', (f: () => void) => f());
    expect(sinkBlocks(l, [m], [place], o, later)[0]).toBe(l[0]); expect(later).toHaveBeenCalledTimes(1);
    at.buffer = { write: (v: Float32Array, off: number) => writes.push([off, [...v]]) }; delete at.value;
    sinkBlocks(l, [m], [place], o, later); sinkBlocks(l, [m], [place], o, later);
    expect(writes).toEqual([[0, [-SUNK_M, -SUNK_M, -SUNK_M, -SUNK_M]]]);
    sinkBlocks(l, [], [], o, later); sinkBlocks(l, [], [], o, later);
    expect(writes.slice(1)).toEqual([[0, [88, 88, 88, 88]]]); expect(later).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
