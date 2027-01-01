import { afterEach, describe, expect, it } from 'vitest';
import { blocksOf, boxMeets, buildingCut, drawCut, hookBuildingDraws, noteBlocks, pickRanges, viewPlanes } from '../src/scene/building_cut';

/** `n` squares of side 10 m in a row along x, 100 m apart, five vertices each. */
function row(n: number) {
  const positions = new Float32Array(n * 10), starts = new Uint32Array(n + 1), height = new Float32Array(n * 5), base = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) {
    const x = i * 100;
    positions.set([x, 0, x, 10, x + 10, 10, x + 10, 0, x, 0], i * 10);
    starts[i + 1] = (i + 1) * 5; height.fill(5 + i, i * 5, i * 5 + 5); base.fill(i, i * 5, i * 5 + 5);
  }
  return { positions, starts, height, base };
}

describe('blocks of outlines', () => {
  it('cover every outline once, with boxes from the ground to the tops', () => {
    const r = row(5), b = blocksOf(5, r.starts, r.positions, 2, r.height, r.base, 10);
    expect(Array.from(b.first)).toEqual([0, 2, 4, 5]);
    expect(Array.from(b.boxes.slice(0, 6))).toEqual([0, 0, 0, 110, 10, 7]);
    expect(Array.from(b.boxes.slice(12))).toEqual([400, 0, 4, 410, 10, 13]);
  });
  it('take the height of a roof in three dimensions from its vertices', () => {
    const b = blocksOf(1, [0, 3], [0, 0, 4, 1, 0, 9, 0, 1, 4], 3, null, [2, 2, 2]);
    expect(Array.from(b.boxes)).toEqual([0, 0, 2, 1, 1, 11]);
  });
});

describe('ranges in view', () => {
  const first = [0, 2, 4, 6, 8, 10, 12];
  const seen = (...ks: number[]) => (k: number) => ks.includes(k);
  it('join near blocks, and stop at the prefix', () => {
    expect(pickRanges(first, 12, seen(1, 3), 1, 1)).toEqual([2, 8]);
    expect(pickRanges(first, 12, seen(0, 5), 1, 1)).toEqual([0, 2, 10, 12]);
    expect(pickRanges(first, 11, seen(5), 1, 1)).toEqual([10, 11]);
    expect(pickRanges(first, 5, seen(2, 5), 1, 1)).toEqual([4, 5]);
    expect(pickRanges(first, 12, seen())).toEqual([]);
  });
  it('start at a multiple, without drawing a block twice', () => {
    expect(pickRanges(first, 12, seen(1, 5), 0, 4)).toEqual([0, 4, 8, 12]);
    expect(pickRanges(first, 12, seen(0, 3), 0, 4)).toEqual([0, 8]);
  });
});

it('a box is out of view only when all of it is beyond one side', () => {
  const p = viewPlanes([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 1);   // the identity: x and y in [-1, 1]
  expect(boxMeets(p, -3, -3, 0, 3, 3, 1)).toBe(true);
  expect(boxMeets(p, 0.9, 0.9, 0, 2, 2, 1)).toBe(true);
  expect(boxMeets(p, 1.1, 0, 0, 2, 1, 1)).toBe(false);
  expect(boxMeets(p, 0, -2, 0, 1, -1.1, 1)).toBe(false);
});

describe('a tile draw', () => {
  const calls: unknown[][] = [];
  const log = (name: string) => (...a: unknown[]) => { calls.push([name, ...a]); };
  const gl = { CULL_FACE: 1, BACK: 2, CCW: 3, ARRAY_BUFFER: 4, enable: log('enable'), disable: log('disable'), cullFace: log('cullFace'), frontFace: log('frontFace'),
    createVertexArray: () => ({ made: true }), bindVertexArray: log('bind'), bindBuffer: () => {}, vertexAttribPointer: log('at'), enableVertexAttribArray: () => {}, vertexAttribDivisor: () => {},
    drawArraysInstanced: log('walls'), drawElements: log('roofs') } as unknown as WebGL2RenderingContext;
  hookBuildingDraws(gl);
  const N = 300, r = row(N), indexStarts = Uint32Array.from({ length: N + 1 }, (_, i) => i * 6);
  const outline = { value: r.positions, size: 2 };
  noteBlocks({ length: N, startIndices: r.starts, attributes: { getPolygon: outline, getElevation: { value: r.height } } }, 'buildings');
  // a view that spans x from `x0` to `x1` metres; one common unit is a metre
  const layer = (x0: number, x1: number, polygon: object = outline) => {
    const s = 2 / (x1 - x0), m = [s, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1e-6, 0, -(x0 + x1) * s / 2, 0, 0, 1];
    return { props: { data: { attributes: { getPolygon: polygon } }, coordinateOrigin: [0, 0] }, state: { sideModel: { vertexArray: { handle: 'own', attributes: [{ handle: 'b' }], _getAccessor: () => ({ size: 1, type: 5126, stride: 4, offset: 0, divisor: 1 }) } } },
      context: { viewport: { viewProjectionMatrix: m, projectPosition: (p: number[]) => p, addMetersToLngLat: (_: number[], p: number[]) => p, distanceScales: { unitsPerMeter: [1, 1, 1] } } } } as never;
  };
  const run = (l: never, kind: string, n = N) => {
    const t = { vertexStarts: r.starts, indexStarts, instanceCount: Math.min(N * 5, r.starts[n] + 1), vertexCount: indexStarts[n] };
    drawCut(l, kind, n, t, () => { gl.drawArraysInstanced(5, 0, 4, t.instanceCount - 1); gl.drawElements(4, t.vertexCount, 5125, 0); });
    const w = calls.filter(c => c[0] === 'walls').map(c => c[4] as number), roofs = calls.filter(c => c[0] === 'roofs').map(c => [c[4], c[2]]), culls = calls.filter(c => c[0] === 'enable').length;
    calls.length = 0;
    return { w, roofs, culls };
  };
  afterEach(() => { buildingCut.on = true; buildingCut.cull = false; });
  it('draws the blocks in view, both sides of their walls', () => {
    const { w, roofs, culls } = run(layer(100, 900), 'buildings');
    expect(w).toEqual([515]);   // two blocks of 103 outlines hold 515 vertices each; the first is in view
    expect(roofs).toEqual([[0, 103 * 6]]);
    expect(culls).toBe(0);
  });
  it('drops the walls facing away when asked', () => {
    buildingCut.cull = true;
    expect(run(layer(100, 900), 'buildings')).toMatchObject({ w: [515], culls: 1 });
    expect(run(layer(0, 30000), 'shadows').culls).toBe(0);
  });
  it('draws nothing of a tile out of view, and all of one with no boxes', () => {
    expect(run(layer(-900, -100), 'buildings').w).toEqual([]);
    expect(run(layer(-900, -100, {}), 'buildings')).toMatchObject({ w: [N * 5 - 1], culls: 0 });
  });
  it('is whole, both sides, when off or of another kind', () => {
    expect(run(layer(100, 900), 'low')).toMatchObject({ w: [N * 5 - 1], culls: 0 });
    buildingCut.on = false;
    expect(run(layer(100, 900), 'buildings')).toMatchObject({ w: [N * 5 - 1], roofs: [[0, N * 6]], culls: 0 });
  });
  it('keeps both sides of a shadow, and never passes the prefix', () => {
    expect(run(layer(0, 30000), 'shadows', 150)).toMatchObject({ w: [150 * 5], culls: 0, roofs: [[0, 150 * 6]] });
  });
});
