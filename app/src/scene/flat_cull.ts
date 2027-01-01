/**
 * The flat ground layers drawn only where they meet the view (reports/flat_layers.md), on the interactive page only.
 *
 * Each flat layer (parks, water, parking lots, roads, markings, ...) is one buffer of the whole county, and deck.gl
 * draws all of it in every frame. Here the buffer is taken in blocks of consecutive triangles (a polygon layer) or
 * segments (a path layer), in the order they already have, each with the box round it. At each draw the blocks whose
 * box meets the view are drawn, as a few ranges of the same buffer, and the rest are passed over. Nothing is sorted,
 * so what is drawn on top of what does not change; there is one layer, one program, and one set of uniforms, as before.
 * The export already stores the polygon layers near ones together (pipeline/mesh_layers.py), and the lines are near
 * enough in order for this to leave out most of what is out of view.
 *
 * How the draw is cut: deck.gl's layer runs its own draw, and the one `drawElements` or `drawElementsInstanced` in it is
 * passed on as several. WebGL 2 cannot start an instanced draw at an instance other than the first, so each range of
 * segments has a vertex array of its own whose instanced attributes begin that many rows in (`rangeArray`), and a
 * draped path's shader is told its first segment (`tg_first`, scene/terrain.ts), as it looks its ground up by
 * `gl_InstanceID`.
 *
 * A layer is drawn whole when anything is not as expected: data whose arrays are no longer on the page, a count that is
 * not the one the boxes were made for, an extruded layer. `?flatcull=0` turns all of it off.
 */
import type { Layer, Viewport } from '@deck.gl/core';
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';

/** The layers cut, by id. Not the land under everything (a few very large triangles) or the county line (few). */
export const FLAT_LAYERS = new Set(['ground', 'ground-tint', 'park-fringe', 'parks', 'water', 'park-areas', 'airfields', 'airfield-paint', 'parking-lots',
  'rail-yard-ground', 'cemeteries', 'streams', 'park-paths', 'ground-drives', 'shoreline', 'sidewalks', 'bridges', 'roads', 'markings', 'rail', 'rail-yards']);
/** Triangles, and segments, in a block. # heuristic: smaller blocks fit the view closer and cost more tests. */
export const BLOCK_TRIANGLES = 256, BLOCK_SEGMENTS = 256;
/** Blocks out of view between two in view that are drawn all the same, to make one draw of two. # heuristic: a draw call
 *  costs about as much as a few hundred triangles that miss the view. */
export const GAP = 2;
/** A range of segments starts at a multiple of this many blocks, so that a turn of the camera goes back to vertex arrays
 *  it has made. # heuristic */
export const PATH_START = 4;
/** The frame's margin, in half frames: for the lines' least widths, which are in pixels. */
const MARGIN = 1.02;
/** Metres added to the ground's lowest and highest: bridges and raised lines stand over it, tunnels lie under. # heuristic */
const BELOW_M = 40, ABOVE_M = 90;
/** A line's box is widened by this times its width: a mitred corner reaches past half of it. */
const MITRE = 2;

export const flatCull = {
  on: false,
  /** The lowest and highest ground in metres as drawn (main.ts sets it with the terrain). */
  ground: [0, 0] as [number, number],
  /** Counts for the checks: layers cut and whole, ranges and elements drawn and passed over, since they were last zeroed. */
  stats: { cut: 0, whole: 0, ranges: 0, drawn: 0, skipped: 0, arrays: 0 },
};

/** The boxes of the blocks of `block` consecutive items (`per` entries of `index` each, or, without one, vertices), four
 *  numbers each [x0, y0, x1, y1]; `reach`: how many vertices past its last a block's items touch (a segment runs to the next vertex). */
export function blockBoxes(pos: ArrayLike<number>, size: number, total: number, block: number, per = 1, index: ArrayLike<number> | null = null, reach = 0): Float64Array {
  const n = Math.ceil(total / block), out = new Float64Array(n * 4), nv = Math.floor(pos.length / size);
  for (let k = 0; k < n; k++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const b = Math.min(total, (k + 1) * block) * per, e = index ? b : Math.min(nv, b + reach);
    for (let i = k * block * per; i < e; i++) {
      const v = (index ? index[i] : i) * size, x = pos[v], y = pos[v + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    out[k * 4] = x0; out[k * 4 + 1] = y0; out[k * 4 + 2] = x1; out[k * 4 + 3] = y1;
  }
  return out;
}

/** The planes a box is tested against, five of [a, b, c, d]: a point is beyond one where a x + b y + c z + d < 0. From a
 *  column-major view-projection matrix; the sides of the frame with a margin, and the plane through the eye. */
export function viewPlanes(m: ArrayLike<number>, margin = MARGIN): Float64Array {
  const out = new Float64Array(20);
  for (let j = 0; j < 4; j++) {
    const x = m[j * 4], y = m[j * 4 + 1], w = m[j * 4 + 3];
    out[j] = margin * w + x; out[4 + j] = margin * w - x; out[8 + j] = margin * w + y; out[12 + j] = margin * w - y; out[16 + j] = w;
  }
  return out;
}
/** Whether a box meets the view: false only when all of it lies beyond one plane. */
export function boxMeets(p: Float64Array, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  for (let i = 0; i < 20; i += 4) {
    const a = p[i], b = p[i + 1], c = p[i + 2];
    if ((a > 0 ? a * x1 : a * x0) + (b > 0 ? b * y1 : b * y0) + (c > 0 ? c * z1 : c * z0) + p[i + 3] < 0) return false;
  }
  return true;
}

/** The ranges of items [from, to) to draw, flat in one array: the blocks in view, joined across up to `gap` blocks out
 *  of it, each start brought down to a multiple of `start` blocks. They rise and do not overlap. */
export function pickRanges(n: number, meets: (k: number) => boolean, total: number, block: number, gap = GAP, start = 1): number[] {
  const out: number[] = [];
  let end = -1;   // the block after the last range's
  for (let k = 0; k < n; k++) {
    if (!meets(k)) continue;
    const from = k - (k % start);
    if (end >= 0 && from - end <= gap) end = k + 1;
    else { if (end >= 0) out.push(Math.min(total, end * block)); out.push(from * block); end = k + 1; }
  }
  if (end >= 0) out.push(Math.min(total, end * block));
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
interface Blocks { total: number; block: number; boxes: Float64Array }
/** The blocks of a layer's data in deck.gl's common space, by the array of its positions (the sidewalks have the roads'). */
const blocksOf = new WeakMap<object, Blocks>();
/** Blocks are made for one layer at a time, this many ms apart, so no frame waits for all of them. # heuristic: below a frame's time */
const MAKE_EVERY_MS = 8;
let madeAt = -Infinity;

/** Metre boxes from the scene's origin as boxes in deck.gl's common space (its own meter offsets: a little wider or
 *  narrower to the north, so all four corners are taken). */
export function toCommon(boxes: Float64Array, viewport: Viewport, origin: number[]): Float64Array {
  const v = viewport as any, out = new Float64Array(boxes.length), o = [origin[0], origin[1], 0];
  for (let k = 0; k < boxes.length; k += 4) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let c = 0; c < 4; c++) {
      const p = v.projectPosition(v.addMetersToLngLat(o, [boxes[k + (c & 1 ? 2 : 0)], boxes[k + (c & 2 ? 3 : 1)], 0]));
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0]; if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    out[k] = x0; out[k + 1] = y0; out[k + 2] = x1; out[k + 3] = y1;
  }
  return out;
}

const mostWidth = new WeakMap<object, number>();
/** The widest line of a path layer in metres. */
function widthOf(p: any): number {
  const a = p.data?.attributes?.getWidth?.value as ArrayLike<number> | undefined;
  if (!a) return typeof p.getWidth === 'number' && p.widthUnits === 'meters' ? p.getWidth : 0;
  let w = mostWidth.get(a);
  if (w === undefined) { w = 0; for (let i = 0; i < a.length; i++) if (a[i] > w) w = a[i]; mostWidth.set(a, w); }
  return w;
}

interface Plan { path: boolean; total: number; ranges: number[]; model: any }
let current: Plan | null = null;
let planesFor: unknown = null, planes: Float64Array = new Float64Array(20);

function planFor(l: Layer, path: boolean): Plan | null {
  const p = l.props as any, st = l.state as any, at = p.data?.attributes;
  if (!at || p.extruded || (l as any).parent) return null;
  const a = path ? at.getPath : at.getPolygon, pos = a?.value as ArrayLike<number> | undefined;
  const t = path ? st?.pathTesselator : st?.polygonTesselator, model = path ? st?.model : st?.topModel;
  if (!pos?.length || !t || !model || (path ? p._pathType !== 'open' : p._normalize !== false)) return null;
  const viewport = l.context.viewport as any;
  if (viewport !== planesFor) { planesFor = viewport; planes = viewPlanes(viewport.viewProjectionMatrix); }
  let b = blocksOf.get(pos);
  if (!b) {
    if (performance.now() - madeAt < MAKE_EVERY_MS) return null;
    if (path) {
      const total = Math.floor(pos.length / a.size);
      b = { total, block: BLOCK_SEGMENTS, boxes: toCommon(blockBoxes(pos, a.size, total, BLOCK_SEGMENTS, 1, null, 1), viewport, p.coordinateOrigin) };
    } else {
      const idx = (at.indices?.value ?? t.get?.('indices')) as ArrayLike<number> | undefined, total = Math.floor((t.vertexCount ?? 0) / 3);
      if (!idx || !total || idx.length < total * 3) return null;
      b = { total, block: BLOCK_TRIANGLES, boxes: toCommon(blockBoxes(pos, a.size, total, BLOCK_TRIANGLES, 3, idx), viewport, p.coordinateOrigin) };
    }
    blocksOf.set(pos, b);
    madeAt = performance.now();
  }
  const u = viewport.distanceScales.unitsPerMeter as number[], pad = (path ? widthOf(p) * MITRE : 0) * u[0] * 1.01;
  const z0 = (flatCull.ground[0] - BELOW_M) * u[2], z1 = (flatCull.ground[1] + ABOVE_M) * u[2], x = b.boxes;
  const ranges = pickRanges(x.length / 4, k => boxMeets(planes, x[k * 4] - pad, x[k * 4 + 1] - pad, z0, x[k * 4 + 2] + pad, x[k * 4 + 3] + pad, z1),
    b.total, b.block, GAP, path ? PATH_START : 1);
  return { path, total: b.total, ranges, model };
}

interface Arrays { of: unknown[]; index: unknown; made: Map<number, WebGLVertexArrayObject> }
const arraysOf = new WeakMap<object, Arrays>();
/** The vertex array of a model with its instanced attributes begun `first` rows in. Kept until a buffer of the model's
 *  own array changes. `va`: luma.gl's vertex array (its `attributes`, `indexBuffer`, `_getAccessor`). */
export function rangeArray(gl: WebGL2RenderingContext, va: any, first: number): WebGLVertexArrayObject {
  if (first === 0) return va.handle;
  const n = va.attributes.length;
  let a = arraysOf.get(va);
  let same = !!a && a.index === va.indexBuffer?.handle && a.of.length === n;
  for (let i = 0; same && i < n; i++) same = a!.of[i] === (va.attributes[i]?.handle ?? null);
  if (!same) {
    if (a) for (const v of a.made.values()) gl.deleteVertexArray(v);
    a = { of: Array.from({ length: n }, (_, i) => va.attributes[i]?.handle ?? null), index: va.indexBuffer?.handle, made: new Map() };
    arraysOf.set(va, a);
  }
  let v = a!.made.get(first);
  if (v) return v;
  v = gl.createVertexArray()!;
  flatCull.stats.arrays++;
  gl.bindVertexArray(v);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, va.indexBuffer.handle);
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

const firstOf = new WeakMap<WebGLProgram, WebGLUniformLocation | null>();
function firstAt(gl: WebGL2RenderingContext, program: WebGLProgram): WebGLUniformLocation | null {
  let u = firstOf.get(program);
  if (u === undefined) firstOf.set(program, u = gl.getUniformLocation(program, 'tg_first'));
  return u;
}

/** Puts the cut in: the two layer classes' draws note what is to be drawn, and the context's two calls draw it. `lines`: the path layers too. */
export function cullFlatLayers(lines = true, proto: WebGL2RenderingContext = WebGL2RenderingContext.prototype): void {
  if (flatCull.on) return;
  flatCull.on = true;
  for (const [C, path] of [[SolidPolygonLayer, false], ...(lines ? [[PathLayer, true]] : [])] as [any, boolean][]) {
    const draw = C.prototype.draw;
    C.prototype.draw = function (this: Layer, o: unknown) {
      if (!flatCull.on || !FLAT_LAYERS.has(this.id)) { draw.call(this, o); return; }
      current = planFor(this, path);
      if (!current) flatCull.stats.whole++;
      try { draw.call(this, o); } finally { current = null; }
    };
  }
  const s = flatCull.stats, elements = proto.drawElements, instanced = proto.drawElementsInstanced;
  proto.drawElements = function (this: WebGL2RenderingContext, mode: number, count: number, type: number, offset: number): void {
    const c = current;
    if (!c || c.path || count !== c.total * 3) { elements.call(this, mode, count, type, offset); return; }
    const r = c.ranges, bytes = type === 5125 ? 12 : 6;
    let drawn = 0;
    for (let i = 0; i < r.length; i += 2) { elements.call(this, mode, (r[i + 1] - r[i]) * 3, type, offset + r[i] * bytes); drawn += r[i + 1] - r[i]; }
    s.cut++; s.ranges += r.length / 2; s.drawn += drawn; s.skipped += c.total - drawn;
  };
  proto.drawElementsInstanced = function (this: WebGL2RenderingContext, mode: number, count: number, type: number, offset: number, n: number): void {
    const c = current;
    if (!c || !c.path || n > c.total || c.total - n > 1) { instanced.call(this, mode, count, type, offset, n); return; }
    const r = c.ranges, va = c.model.vertexArray, u = firstAt(this, c.model.pipeline.handle);
    let drawn = 0, moved = false;
    for (let i = 0; i < r.length; i += 2) {
      const first = r[i], m = Math.min(n, r[i + 1]) - first;
      if (m <= 0) continue;
      const v = rangeArray(this, va, first);
      if (first || moved) { this.bindVertexArray(v); if (u) this.uniform1i(u, first); moved = true; }
      instanced.call(this, mode, count, type, offset, m);
      drawn += m;
    }
    if (moved) { this.bindVertexArray(va.handle); if (u) this.uniform1i(u, 0); }
    s.cut++; s.ranges += r.length / 2; s.drawn += drawn; s.skipped += c.total - drawn;
  };
}
