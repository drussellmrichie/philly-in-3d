/**
 * The buildings' tiles drawn only where they meet the view (reports/building_draw.md).
 * On the interactive page only: a render draws no tiles (scene/tiles.ts).
 *
 * A tile is 2 km wide, and close to the ground most of a tile in view is out of it. So a tile's outlines are taken in
 * blocks of consecutive ones, each with the box round it, its ground, and its tops, and a draw is cut to the blocks
 * that meet the view, as a few ranges of the same buffers. The buildings standing at the scene's first year are in order
 * of place within a tile (live.ts liveSort), so a block is a few streets.
 *
 * The walls are one instanced draw, a wall an instance, and WebGL 2 cannot start one part way: each range has a vertex
 * array whose instanced attributes begin at its first wall. The roofs are ranges of one index buffer.
 *
 * The cut changes no pixel. A tile is drawn whole where its boxes were not made.
 *
 * `cull` (`?bcut=cut` turns it off) also drops the walls that face away. A building is closed: its roof and the walls toward the
 * camera cover those, which were shaded first and then covered. Every outline runs clockwise (deck.gl's own order, which
 * the walls' normals already rest on; test/outlines_clockwise.test.ts checks the export's), so they are the
 * GPU's back faces, and it drops them before their pixels. The shadows and the contact shading lay the walls on the ground,
 * where they have no such side, so they are only cut. It changes the picture in places: where two
 * buildings' walls lie in one plane, the wall facing away can be the one drawn, with its own light, and without it the wall
 * facing the camera shows.
 *
 * Neither changes a uniform, a shader, or a layer's props.
 */
import type { Layer, Viewport } from '@deck.gl/core';
import { drawFarRoofs, drawFarWalls, farBlocks, farTops, farWalls, keepForFarWalls, noteFarWalls, splitRanges } from './far_walls';
import { AO_MAX_M, SHADOW_MAX_M } from './palette';

export const buildingCut = {
  on: true,
  /** Walls facing away dropped too. */
  cull: false,
  /** Counts for the checks since they were last zeroed: draws cut, tiles passed over, ranges, walls drawn and left out. */
  stats: { cut: 0, empty: 0, whole: 0, ranges: 0, drawn: 0, skipped: 0, arrays: 0 },
};
/** Outline vertices in a block, at least (it ends with a building's part). # heuristic: smaller blocks fit the view
 *  closer and cost more tests and ranges. */
export const BLOCK_VERTICES = 512;
/** Blocks out of view between two in view that are drawn all the same, to make one range of two. # heuristic: a range costs
 *  two draw calls on the page's thread, some 0.01 ms; a block costs the GPU about as much. */
export const GAP = 2;
/** A range starts at a multiple of this many blocks, so that a turn of the camera goes back to vertex arrays it has
 *  made. # heuristic */
export const START = 2;
/** The frame's margin in half frames, and metres round a box, for rounding. */
const MARGIN = 1.01, SLACK_M = 1;
/** The tile kinds cut, with the metres their shapes reach past the outlines. A kind not here is drawn whole. */
const REACH: Record<string, number> = { buildings: 0, tall: 0, roofs: 1, shadows: SHADOW_MAX_M, 'contact-shade': AO_MAX_M };
/** The kinds whose walls stand, so that those facing away are hidden. */
const STANDING = new Set(['buildings', 'tall']);

/** The blocks of a tile's outlines: the first outline of each (and the count at the end), and six numbers each,
 *  [x0, y0, z0, x1, y1, z1] in metres from the scene's origin. */
export interface Blocks { first: Uint32Array; boxes: Float64Array; common?: Float64Array }
export function blocksOf(n: number, starts: ArrayLike<number>, pos: ArrayLike<number>, size: number,
  height: ArrayLike<number> | null, base: ArrayLike<number> | null, least = BLOCK_VERTICES, room = 0): Blocks {
  const first: number[] = [], box: number[] = [];
  for (let p = 0; p < n;) {
    first.push(p);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const from = starts[p];
    for (; p < n && starts[p] - from < least; p++) for (let v = starts[p]; v < starts[p + 1]; v++) {
      const x = pos[v * size], y = pos[v * size + 1], b = base ? base[v] : 0, t = b + (size > 2 ? pos[v * size + 2] : 0) + (height ? height[v] : 0);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (b < z0) z0 = b; if (t > z1) z1 = t;
    }
    box.push(x0, y0, z0, x1, y1, z1 + room);
  }
  first.push(n);
  return { first: Uint32Array.from(first), boxes: Float64Array.from(box) };
}

/** The planes a box is tested against, five of [a, b, c, d]: a point is beyond one where a x + b y + c z + d < 0. From a
 *  column-major view-projection matrix: the sides of the frame with a margin, and the plane through the eye. */
export function viewPlanes(m: ArrayLike<number>, margin = MARGIN): Float64Array {
  const out = new Float64Array(20);
  for (let j = 0; j < 4; j++) {
    const x = m[j * 4], y = m[j * 4 + 1], w = m[j * 4 + 3];
    out[j] = margin * w + x; out[4 + j] = margin * w - x; out[8 + j] = margin * w + y; out[12 + j] = margin * w - y; out[16 + j] = w;
  }
  return out;
}
/** Whether a box meets the view: false only when all of it lies beyond one plane. */
export function boxMeets(p: ArrayLike<number>, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  for (let i = 0; i < 20; i += 4) {
    const a = p[i], b = p[i + 1], c = p[i + 2];
    if ((a > 0 ? a * x1 : a * x0) + (b > 0 ? b * y1 : b * y0) + (c > 0 ? c * z1 : c * z0) + p[i + 3] < 0) return false;
  }
  return true;
}

/** The ranges of outlines [from, to) to draw of the first `n`, flat in one array: the blocks in view, joined across up to
 *  `gap` blocks out of it, each start brought down to a multiple of `start` blocks. They rise and do not overlap. */
export function pickRanges(first: ArrayLike<number>, n: number, meets: (k: number) => boolean, gap = GAP, start = START): number[] {
  const out: number[] = [];
  let end = -1;   // the block after the last range's
  for (let k = 0; k < first.length - 1 && first[k] < n; k++) {
    if (!meets(k)) continue;
    const from = k - (k % start);
    if (end >= 0 && from - end <= gap) end = k + 1;
    else { if (end >= 0) out.push(first[end]); out.push(first[from]); end = k + 1; }
  }
  if (end >= 0) out.push(Math.min(n, first[end]));
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** By the attribute that holds a tile's outlines, which the kinds drawn from the tile share. */
const made = new WeakMap<object, Blocks>();
/** Make a tile's blocks while its arrays are still on the page (live.ts updateGeometry lets them go). */
export function noteBlocks(d: { length: number; startIndices: ArrayLike<number>; attributes: Record<string, any> }, kind: string): void {
  const at = d.attributes, p = at.getPolygon;
  makeBlocks(d, kind);
  if (kind === 'shadows' || kind === 'contact-shade' || kind === 'buildings') keepForFarWalls(d);
  if (kind === 'buildings' && farWalls.allowed) noteFarWalls(d as never, made.get(p)?.first);
}
function makeBlocks(d: { length: number; startIndices: ArrayLike<number>; attributes: Record<string, any> }, kind: string): void {
  const at = d.attributes, p = at.getPolygon;
  if (!(kind in REACH) || !p?.value || made.has(p)) return;
  const height = kind === 'roofs' ? null : at.getElevation?.value, base = at.getTgBase;
  // heights or bases already on the GPU only: no box can be made, and the tile is drawn whole
  if ((kind !== 'roofs' && !height) || (base && !base.value)) return;
  made.set(p, blocksOf(d.length, d.startIndices, p.value, p.size, height ?? null, base?.value ?? null, undefined, base?.room));
}

/** Boxes in deck.gl's common space (its meter offsets are a little wider or narrower to the north, so all four corners are taken). */
function toCommon(boxes: Float64Array, viewport: any, origin: number[]): Float64Array {
  const out = new Float64Array(boxes.length), o = [origin[0], origin[1], 0];
  for (let k = 0; k < boxes.length; k += 6) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let c = 0; c < 4; c++) {
      const p = viewport.projectPosition(viewport.addMetersToLngLat(o, [boxes[k + (c & 1 ? 3 : 0)], boxes[k + (c & 2 ? 4 : 1)], 0]));
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    out[k] = x0; out[k + 1] = y0; out[k + 2] = boxes[k + 2]; out[k + 3] = x1; out[k + 4] = y1; out[k + 5] = boxes[k + 5];
  }
  return out;
}

interface Plan { cull: boolean; ranges: number[] | null; /** The walls' ranges where some blocks are far (far_walls.ts): those drawn near, and those far blocks. */ walled: { near: number[]; far: number[] } | null; /** The roofs' ranges, likewise, where some blocks' roofs are far. */ topped: { near: number[]; far: number[] } | null; layer: Layer; starts: ArrayLike<number>; indexStarts: ArrayLike<number>; walls: number; indices: number; side: any }
let current: Plan | null = null;
let planesFor: Viewport | null = null, planes: Float64Array = new Float64Array(20);

/** Run a tile layer's draw (`draw`) cut to the view: its first `n` outlines, whose walls are `walls` vertices and whose
 *  roofs are `indices` indices. */
export function drawCut(l: Layer, kind: string, n: number, t: { vertexStarts: ArrayLike<number>; indexStarts: ArrayLike<number>; instanceCount: number; vertexCount: number }, draw: () => void): void {
  const reach = REACH[kind], s = buildingCut.stats;
  if (!buildingCut.on || reach === undefined) { draw(); return; }
  const p = l.props as any, b = made.get(p.data?.attributes?.getPolygon);
  let ranges: number[] | null = null, walled: Plan['walled'] = null, topped: Plan['topped'] = null;
  if (b && b.first[b.first.length - 1] === t.vertexStarts.length - 1) {
    const v = l.context.viewport as any;
    if (v !== planesFor) { planesFor = v; planes = viewPlanes(v.viewProjectionMatrix); }
    const x = b.common ??= toCommon(b.boxes, v, p.coordinateOrigin), u = v.distanceScales.unitsPerMeter as number[];
    const pad = (reach + SLACK_M) * u[0], up = u[2] * (p.elevationScale ?? 1);
    const meets = (k: number): boolean => { const i = k * 6;
      return boxMeets(planes, x[i] - pad, x[i + 1] - pad, (x[i + 2] - SLACK_M) * u[2], x[i + 3] + pad, x[i + 4] + pad, (x[i + 5] + SLACK_M) * up); };
    ranges = pickRanges(b.first, n, meets);
    const far = ranges.length && kind === 'buildings' ? farBlocks(l, p.data, x) : null;
    if (far) walled = splitRanges(b.first, n, meets, far, GAP, START);
    const tops = far ? farTops(p.data) : null;
    if (tops) topped = splitRanges(b.first, n, meets, tops, GAP, START);
    if (!ranges.length) { s.empty++; return; }   // nothing of the tile is in view
  } else s.whole++;
  current = { cull: buildingCut.cull && STANDING.has(kind), ranges, walled, topped, layer: l, starts: t.vertexStarts, indexStarts: t.indexStarts,
    walls: t.instanceCount - 1, indices: t.vertexCount, side: (l.state as any)?.sideModel };
  try { draw(); } finally { current = null; }
}

/** Run a layer's draw for these ranges of its outlines only (rest_cut.ts). `t`: its tesselator. */
export function drawRanges(l: Layer, ranges: number[], t: { vertexStarts: ArrayLike<number>; indexStarts: ArrayLike<number>; instanceCount: number; vertexCount: number }, draw: () => void): void {
  current = { cull: false, ranges, walled: null, topped: null, layer: l, starts: t.vertexStarts, indexStarts: t.indexStarts, walls: t.instanceCount - 1, indices: t.vertexCount, side: (l.state as any)?.sideModel };
  try { draw(); } finally { current = null; }
}

interface Arrays { of: unknown[]; made: Map<number, WebGLVertexArrayObject> }
const arraysOf = new WeakMap<object, Arrays>();
/** The vertex array of a model with its instanced attributes begun `first` rows in, kept until a buffer of the model's own
 *  changes. `va`: luma.gl's vertex array (its `handle`, `attributes`, `_getAccessor`). */
export function rangeArray(gl: WebGL2RenderingContext, va: any, first: number): WebGLVertexArrayObject {
  if (first === 0) return va.handle;
  const n = va.attributes.length;
  let a = arraysOf.get(va), same = !!a && a.of.length === n;
  for (let i = 0; same && i < n; i++) same = a!.of[i] === (va.attributes[i]?.handle ?? null);
  if (!same) {
    if (a) for (const v of a.made.values()) gl.deleteVertexArray(v);
    a = { of: Array.from({ length: n }, (_, i) => va.attributes[i]?.handle ?? null), made: new Map() };
    arraysOf.set(va, a);
  }
  let v = a!.made.get(first);
  if (v) return v;
  v = gl.createVertexArray()!;
  buildingCut.stats.arrays++;
  gl.bindVertexArray(v);
  for (let i = 0; i < n; i++) {
    const buffer = va.attributes[i]?.handle;
    if (!buffer) continue;   // a constant: a disabled attribute, whose value is the context's own
    const { size, type, stride, offset, normalized, integer, divisor } = va._getAccessor(i);
    const at = offset + (divisor ? first * stride : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (integer) gl.vertexAttribIPointer(i, size, type, stride, at);
    else gl.vertexAttribPointer(i, size, type, normalized, stride, at);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribDivisor(i, divisor);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  a!.made.set(first, v);
  return v;
}

/** Let go of a layer's vertex arrays with its walls' model. */
export function forgetArrays(gl: WebGL2RenderingContext | undefined, side: any): void {
  const a = side?.vertexArray && arraysOf.get(side.vertexArray);
  if (!a || !gl) return;
  for (const v of a.made.values()) gl.deleteVertexArray(v);
  arraysOf.delete(side.vertexArray);
}

let hooked = false;
/** The context's two calls that draw a tile's walls and roofs, passed on as the ranges of the draw under way (drawCut). */
export function hookBuildingDraws(proto: WebGL2RenderingContext = WebGL2RenderingContext.prototype): void {
  if (hooked && typeof WebGL2RenderingContext !== 'undefined' && proto === WebGL2RenderingContext.prototype) return;
  hooked = true;
  const s = buildingCut.stats, instanced = proto.drawArraysInstanced, elements = proto.drawElements;
  proto.drawArraysInstanced = function (this: WebGL2RenderingContext, mode: number, first: number, count: number, n: number): void {
    const c = current;
    if (!c || n !== c.walls) { instanced.call(this, mode, first, count, n); return; }
    if (c.cull) { this.enable(this.CULL_FACE); this.cullFace(this.BACK); this.frontFace(this.CCW); }
    if (!c.ranges) instanced.call(this, mode, first, count, n);
    else {
      const r = c.walled?.near ?? c.ranges, va = c.side.vertexArray;
      let moved = false, drawn = 0;
      for (let i = 0; i < r.length; i += 2) {
        const from = c.starts[r[i]], m = Math.min(n, c.starts[r[i + 1]]) - from;
        if (m <= 0) continue;
        const v = rangeArray(this, va, from);
        if (from || moved) { this.bindVertexArray(v); moved = true; }
        instanced.call(this, mode, first, count, m);
        drawn += m;
      }
      if (moved) this.bindVertexArray(va.handle);
      s.cut++; s.ranges += r.length / 2; s.drawn += drawn; s.skipped += n - drawn;
      if (c.walled?.far.length) { drawFarWalls(this, c.layer, (c.layer.props as any).data, c.walled.far, elements); this.useProgram(c.side.pipeline.handle); this.bindVertexArray(va.handle); }
    }
    if (c.cull) this.disable(this.CULL_FACE);
  };
  proto.drawElements = function (this: WebGL2RenderingContext, mode: number, count: number, type: number, offset: number): void {
    const c = current;
    if (!c?.ranges || count !== c.indices) { elements.call(this, mode, count, type, offset); return; }
    const away = !!c.topped?.far.length && type === 5125, data = away ? (c.layer.props as any).data : null;
    const r = away ? c.topped!.near : c.ranges, bytes = type === 5125 ? 4 : 2;
    for (let i = 0; i < r.length; i += 2) {
      const from = c.indexStarts[r[i]], m = Math.min(count, c.indexStarts[r[i + 1]]) - from;
      if (m > 0) elements.call(this, mode, m, type, offset + from * bytes);
    }
    if (away) { const top = (c.layer.state as any).topModel; drawFarRoofs(this, c.layer, data, c.topped!.far, c.indexStarts, count, elements); this.useProgram(top.pipeline.handle); this.bindVertexArray(top.vertexArray.handle); }
  };
}
