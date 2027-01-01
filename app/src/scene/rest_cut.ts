/**
 * What is left of the frame's whole-county draws, drawn only where it meets the view (`?restcut=0` turns it off; reports/frame_rate_2.md), on the
 * interactive page only. The buildings (building_cut.ts) and the flat layers (flat_cull.ts) are cut already. Here:
 *
 * - **the raised lines' and bridges' structures** (`rail-deck`, `rail-supports`; layers.ts structureLayers, landmarkBridgeLayers): 17 layers of
 *   boxes for the whole county. Each keeps blocks of consecutive boxes with the rectangle round them, and a layer with no block in
 *   view is not set up at all, which saves its script too;
 * - **the ground's rings** (terrain.ts): most of the outer rings' cells lie behind the camera. A ring's cells are stored in square
 *   blocks of RING_BLOCK a side, and the blocks in view are drawn as ranges.
 *
 * Nothing drawn changes: the order of the layers, their depth offsets, and each block's own triangles stay as they were.
 */
import { SolidPolygonLayer } from '@deck.gl/layers';
import { boxMeets, drawRanges, pickRanges, viewPlanes } from './building_cut';
import { flatCull } from './flat_cull';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const restCut = { on: false, allowed: false, /** The ground's exaggeration (main.ts sets it). */ exag: 1,
  stats: { draws: 0, layers: 0, skipped: 0, boxes: 0, boxesDrawn: 0, rings: 0, cells: 0, cellsDrawn: 0 } };
/** Vertices of boxes in a block. # heuristic: a structure is short in the block's terms, so a finer cut than a tile's */
const BLOCK_VERTICES = 512;
/** Metres round a block, for rounding and for the shift of a structure along its line (elevated.ts). # heuristic */
const PAD_M = 4;
const STRUCTURE = /^rail-(deck|supports)(#|$)/;

interface Blocks { first: Uint32Array; /** x0, y0, x1, y1 a block, in metres, then in deck.gl's common space */ boxes: Float64Array; common: boolean; /** the tallest a box stands over what it stands on, and the highest given height, m */ tall: number; high: number; low: number }
const blocksOf = new WeakMap<object, Blocks>();

/** The blocks of a structure's boxes: `starts` their first vertices, `pos` x, y, z a vertex, `up` each vertex's height over it, `tgZ` its profile's height (terrain.ts; under -5000: none, or a tunnel's code). */
export function structureBlocks(starts: ArrayLike<number>, n: number, pos: ArrayLike<number>, up: ArrayLike<number> | null, tgZ: ArrayLike<number> | null, least = BLOCK_VERTICES): Blocks {
  const first: number[] = [], box: number[] = []; let tall = 0, high = -Infinity, low = Infinity;
  for (let p = 0; p < n;) {
    first.push(p);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const from = starts[p];
    for (; p < n && starts[p] - from < least; p++) for (let v = starts[p]; v < starts[p + 1]; v++) {
      const x = pos[v * 3], y = pos[v * 3 + 1], z = Math.abs(pos[v * 3 + 2]) + (up ? Math.abs(up[v]) : 0), g = tgZ ? tgZ[v] : -9999;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < 9000 && z > tall) tall = z;
      if (g > -5000) { if (g > high) high = g; if (g < low) low = g; }
    }
    box.push(x0, y0, x1, y1);
  }
  first.push(n);
  return { first: Uint32Array.from(first), boxes: Float64Array.from(box), common: false, tall, high, low };
}

function toCommon(boxes: Float64Array, viewport: any, origin: number[]): void {
  const o = [origin[0], origin[1], 0];
  for (let k = 0; k < boxes.length; k += 4) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let c = 0; c < 4; c++) {
      const p = viewport.projectPosition(viewport.addMetersToLngLat(o, [boxes[k + (c & 1 ? 2 : 0)], boxes[k + (c & 2 ? 3 : 1)], 0]));
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    boxes[k] = x0; boxes[k + 1] = y0; boxes[k + 2] = x1; boxes[k + 3] = y1;
  }
}

let planesFor: unknown = null, planes: Float64Array = new Float64Array(20);
const planesOf = (v: any): Float64Array => { if (v !== planesFor) { planesFor = v; planes = viewPlanes(v.viewProjectionMatrix); } return planes; };

/** The structure's boxes to draw, as ranges; null: all of them (its arrays are not on the page, or not as expected). */
function structureRanges(l: any): number[] | null {
  const at = l.props.data?.attributes, p = at?.getPolygon, t = l.state?.polygonTesselator;
  if (!p?.value || p.size !== 3 || !t?.vertexStarts || t.vertexStarts.length - 1 !== l.props.data.length) return null;
  let b = blocksOf.get(p.value);
  const v = l.context.viewport;
  if (!b) {
    if (!at.getElevation?.value) return null;
    blocksOf.set(p.value, b = structureBlocks(l.props.data.startIndices, l.props.data.length, p.value, at.getElevation.value, at.getTgZ?.value ?? null));
  }
  if (!b.common) { toCommon(b.boxes, v, l.props.coordinateOrigin); b.common = true; }
  const u = v.distanceScales.unitsPerMeter as number[], pad = PAD_M * u[0], [g0, g1] = flatCull.ground, ex = Math.max(1, restCut.exag), pl = planesOf(v), x = b.boxes;
  // between the lowest and the highest it can stand at: the ground's or its profile's heights, and its boxes' over them, all as much raised as the ground
  const z0 = (Math.min(g0, b.low * ex, b.low) - b.tall * ex - 40) * u[2], z1 = (Math.max(g1, b.high * ex, b.high) + b.tall * ex + 40) * u[2];
  return pickRanges(b.first, b.first[b.first.length - 1], k => boxMeets(pl, x[k * 4] - pad, x[k * 4 + 1] - pad, z0, x[k * 4 + 2] + pad, x[k * 4 + 3] + pad, z1));
}

/** Cells a side of a block of a ring. # heuristic: a tenth of a ring's width or less, and few enough blocks to test in every frame */
export const RING_BLOCK = 16;
/** A ring's blocks: where each one's indices start, in the order they are stored, by rows (terrain.ts ringMesh); then their end. */
export const ringBlockStarts = new WeakMap<object, Uint32Array>();
interface RingBoxes { key: string; /** the common-space y of each line of blocks, and x at its two ends */ y: Float64Array; x0: Float64Array; x1: Float64Array }
const ringBoxes = new Map<string, RingBoxes>();
let ringNow: { count: number; ranges: number[] } | null = null;

/** Run a ring's draw (`draw`) for its blocks in view. `ring`: its origin and its cells' spacing in metres, and cells a side; `indices`: its mesh's. */
export function drawRing(l: any, ring: number[], indices: object, draw: () => void): void {
  const starts = ringBlockStarts.get(indices);
  if (!restCut.on || !starts) { draw(); return; }
  const v = l.context.viewport, [ox, oy, cell, n] = ring, m = n / RING_BLOCK, key = `${ox},${oy},${cell}`, o = [l.props.coordinateOrigin[0], l.props.coordinateOrigin[1], 0];
  let b = ringBoxes.get(l.id);
  if (b?.key !== key) {
    b = { key, y: new Float64Array(m + 1), x0: new Float64Array(m + 1), x1: new Float64Array(m + 1) };
    for (let j = 0; j <= m; j++) for (const e of [0, 1]) {
      const p = v.projectPosition(v.addMetersToLngLat(o, [ox + e * n * cell, oy + j * RING_BLOCK * cell, 0]));
      b.y[j] = p[1]; (e ? b.x1 : b.x0)[j] = p[0];
    }
    ringBoxes.set(l.id, b);
  }
  const pl = planesOf(v), u = v.distanceScales.unitsPerMeter as number[], pad = 2 * cell * u[0], z0 = (flatCull.ground[0] - 40) * u[2], z1 = (flatCull.ground[1] + 40) * u[2];
  const ranges: number[] = [], B = b!; let drawn = 0;
  for (let j = 0; j < m; j++) {
    const y0 = B.y[j] - pad, y1 = B.y[j + 1] + pad;
    for (let i = 0; i < m; i++) {
      const k = j * m + i, from = starts[k], to = starts[k + 1];
      if (from === to) continue;
      const a = i / m, c = (i + 1) / m;
      const x0 = Math.min(B.x0[j] + (B.x1[j] - B.x0[j]) * a, B.x0[j + 1] + (B.x1[j + 1] - B.x0[j + 1]) * a) - pad, x1 = Math.max(B.x0[j] + (B.x1[j] - B.x0[j]) * c, B.x0[j + 1] + (B.x1[j + 1] - B.x0[j + 1]) * c) + pad;
      if (!boxMeets(pl, x0, y0, z0, x1, y1, z1)) continue;
      drawn += to - from;
      if (ranges.length && ranges[ranges.length - 1] === from) ranges[ranges.length - 1] = to; else ranges.push(from, to);
    }
  }
  const s = restCut.stats, count = starts[m * m]; s.draws++; s.rings++; s.cells += count / 6; s.cellsDrawn += drawn / 6;
  if (!ranges.length) return;
  ringNow = { count, ranges };
  try { draw(); } finally { ringNow = null; }
}

/** Puts the cut in: the structures' setup and draw, and the context's call that draws a ring. */
export function cutTheRest(proto: WebGL2RenderingContext = WebGL2RenderingContext.prototype): void {
  if (restCut.allowed) return;
  restCut.allowed = restCut.on = true;
  const P = SolidPolygonLayer.prototype as any, set = P._drawLayer;
  P._drawLayer = function (this: any, opts: unknown): void {
    if (!restCut.on || !STRUCTURE.test(this.id)) { set.call(this, opts); return; }
    const r = structureRanges(this), s = restCut.stats, n = this.props.data?.length ?? 0;
    s.draws++; s.layers++; s.boxes += n;
    if (!r) { s.boxesDrawn += n; set.call(this, opts); return; }
    for (let i = 0; i < r.length; i += 2) s.boxesDrawn += r[i + 1] - r[i];
    if (!r.length) { s.skipped++; return; }
    drawRanges(this, r, this.state.polygonTesselator, () => set.call(this, opts));
  };
  const elements = proto.drawElements;
  proto.drawElements = function (this: WebGL2RenderingContext, mode: number, count: number, type: number, offset: number): void {
    const c = ringNow;
    if (!c || count !== c.count || type !== 5125) { elements.call(this, mode, count, type, offset); return; }
    for (let i = 0; i < c.ranges.length; i += 2) elements.call(this, mode, c.ranges[i + 1] - c.ranges[i], type, offset + c.ranges[i] * 4);
  };
}
