import { WebMercatorViewport } from '@deck.gl/core';
import { describe, expect, it } from 'vitest';
import { blockBoxes, boxMeets, FLAT_LAYERS, pickRanges, rangeArray, toCommon, viewPlanes } from '../src/scene/flat_cull';

const set = (...k: number[]) => (i: number) => k.includes(i);

describe('pickRanges', () => {
  it('draws nothing when no block meets the view, and all of it in one range when all do', () => {
    expect(pickRanges(5, () => false, 1200, 256)).toEqual([]);
    expect(pickRanges(5, () => true, 1200, 256)).toEqual([0, 1200]);
  });
  it('joins blocks across a short gap and not across a longer one', () => {
    expect(pickRanges(10, set(1, 4), 1000, 100, 2)).toEqual([100, 500]);
    expect(pickRanges(10, set(1, 5), 1000, 100, 2)).toEqual([100, 200, 500, 600]);
  });
  it('stops at the last item of a short last block', () => {
    expect(pickRanges(3, set(2), 250, 100)).toEqual([200, 250]);
  });
  it('brings a start down to its multiple, and never back over the range before', () => {
    expect(pickRanges(20, set(6), 2000, 100, 0, 4)).toEqual([400, 700]);
    expect(pickRanges(20, set(5, 7), 2000, 100, 0, 4)).toEqual([400, 800]);
  });
  it('covers every block in view once, in rising order, for any pattern', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 300; t++) {
      const n = 1 + Math.floor(rnd() * 40), block = 1 + Math.floor(rnd() * 9), total = (n - 1) * block + 1 + Math.floor(rnd() * block);
      const share = rnd(), on = Array.from({ length: n }, () => rnd() < share);
      const r = pickRanges(n, k => on[k], total, block, Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 5));
      const hit = new Uint8Array(total);
      let last = -1;
      for (let i = 0; i < r.length; i += 2) {
        expect(r[i]).toBeGreaterThan(last - 1); expect(r[i + 1]).toBeGreaterThan(r[i]);
        for (let j = r[i]; j < r[i + 1]; j++) hit[j]++;
        last = r[i + 1];
      }
      expect(Math.max(...hit)).toBeLessThanOrEqual(1);
      for (let j = 0; j < total; j++) if (on[Math.floor(j / block)]) expect(hit[j]).toBe(1);
    }
  });
});

describe('blockBoxes', () => {
  const pos = [0, 0, 10, 5, -3, 8, 100, 100, 101, 90];
  it('bounds segments with the vertex each runs to', () => {
    expect([...blockBoxes(pos, 2, 5, 2, 1, null, 1)]).toEqual([-3, 0, 10, 8, -3, 8, 101, 100, 101, 90, 101, 90]);
  });
  it('bounds triangles through their indices', () => {
    expect([...blockBoxes(pos, 2, 2, 1, 3, [0, 1, 2, 2, 3, 4])]).toEqual([-3, 0, 10, 8, -3, 8, 101, 100]);
  });
});

describe('the view test', () => {
  const origin = [-75.16, 39.95], at = (o: object) => new WebMercatorViewport({ longitude: -75.16, latitude: 39.95, zoom: 15, pitch: 60, bearing: 30, width: 1600, height: 900, maxPitch: 85, ...o } as never);
  it('never leaves out a box with a point in the frame', () => {
    let left = 0;
    for (const o of [{}, { pitch: 0 }, { pitch: 80, zoom: 14 }, { zoom: 11, bearing: 200 }, { zoom: 17.5, bearing: 300 }]) {
      const v = at(o), planes = viewPlanes(v.viewProjectionMatrix as number[]), u = v.distanceScales.unitsPerMeter[2];
      let seen = 0, out = 0;
      for (let x = -9000; x < 9000; x += 370) for (let y = -9000; y < 9000; y += 370) {
        const c = toCommon(Float64Array.from([x, y, x + 200, y + 200]), v, origin);
        const meets = boxMeets(planes, c[0], c[1], 0, c[2], c[3], 60 * u);
        if (!meets) out++;
        for (const [dx, dy, z] of [[0, 0, 0], [200, 200, 60], [100, 100, 30], [0, 200, 60]]) {
          const p = v.projectPosition(v.addMetersToLngLat([...origin, 0], [x + dx, y + dy, z])), m = v.viewProjectionMatrix as number[];
          const f = (i: number) => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i], w = f(3);
          if (w > 0 && Math.abs(f(0)) <= w && Math.abs(f(1)) <= w) { seen++; expect(meets).toBe(true); }
        }
      }
      expect(seen).toBeGreaterThan(0);
      if (v.zoom > 12) expect(out).toBeGreaterThan(300);   // the whole county is in view from far out
      left += out;
    }
    expect(left).toBeGreaterThan(5000);
  });
});

describe('rangeArray', () => {
  it('begins only the instanced attributes further in, keeps what it made, and makes it again for new buffers', () => {
    const at: number[][] = [];
    let made = 0, gone = 0;
    const gl = new Proxy({ createVertexArray: () => ({ n: ++made }), deleteVertexArray: () => { gone++; },
      vertexAttribPointer: (i: number, _s: number, _t: number, _n: boolean, _st: number, o: number) => at.push([i, o]) } as Record<string, unknown>, { get: (o, k: string) => o[k] ?? (() => {}) });
    const va = { handle: 'own', indexBuffer: { handle: 'i' }, attributes: [{ handle: 'a' }, { handle: 'b' }, new Float32Array(4), null] as unknown[],
      _getAccessor: (i: number) => ({ size: 2, type: 5126, stride: 8, offset: 4, normalized: false, integer: false, divisor: i }) };
    expect(rangeArray(gl as never, va, 0)).toBe('own');
    const v = rangeArray(gl as never, va, 100);
    expect(at).toEqual([[0, 4], [1, 804]]);
    expect(rangeArray(gl as never, va, 100)).toBe(v);
    va.attributes[1] = { handle: 'c' };
    expect(rangeArray(gl as never, va, 100)).not.toBe(v);
    expect([made, gone]).toEqual([2, 1]);
  });
});

it('leaves the land under everything whole', () => {
  expect(FLAT_LAYERS.has('land-0')).toBe(false);
});
