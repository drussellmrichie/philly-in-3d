/**
 * The buildings' tiles drawn directly (`?directbuildings=1`, off by default; reports/live_building_layers.md).
 *
 * The page draws each kind of building layer (walls, roofs, shadows, ...) as one deck.gl layer a tile, and deck.gl sets each up
 * anew in every frame, though every tile of a kind has the same shader, uniforms, and extensions. Here the tile layers of a
 * kind, as the page has finished them, are taken out of its layer list and one layer stands for them (`combineTiles`). deck.gl
 * sets that one up, with the page's own look, and at its one draw of the walls and its one of the roofs every tile in view is
 * drawn from its own buffers.
 *
 * The one layer is a tile's layer in full, made from one of the tiles (`lead`), so the shaders, the attributes, and their
 * layout are deck.gl's and the look's own. The other tiles' buffers are bound in the places the lead's have. The page's tile
 * layers are never given to deck.gl: they only say what each tile is.
 *
 * Kept as they are: which tiles are made, shown, and let go (layers.ts), the year filter and each tile's prefix (live.ts), the cut to the
 * view (the ranges of building_cut.ts), and the upload (gpu_data.ts). `low` (lod.ts) is left to deck.gl: each of its units has a
 * mask of its own in its uniforms, and most of them are painted into the ground (far_paint.ts).
 */
import { Layer } from '@deck.gl/core';
import { blocksOf, boxMeets, buildingCut, GAP, pickRanges, START, viewPlanes, type Blocks } from '../building_cut';
import { drawFarRoofs, drawFarWalls, farBlocks, farTops, farWalls, keepForFarWalls, noteFarWalls, splitRanges } from '../far_walls';
import { PrefixPolygonLayer, tileFrame, type TileCount } from '../live';
import { usable } from '../same_layers';
import { AO_MAX_M, SHADOW_MAX_M } from '../palette';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** `on`: whether the page's tiles are combined; `allowed`: whether the page was opened for it, so that a check can switch `on`;
 *  `drawing`: the kind being drawn, for a check that records the draws. */
export const directTiles = { on: false, allowed: false, drawing: null as string | null, stats: { draws: 0, tiles: 0, ranges: 0, arrays: 0 } };
/** The kinds combined, with the metres their shapes reach past the outlines (as building_cut.ts REACH). */
export const DIRECT_KINDS: Record<string, number> = { shadows: SHADOW_MAX_M, 'contact-shade': AO_MAX_M, buildings: 0, tall: 0, roofs: 1 };
/** `?depthfirst=1`: the tall buildings' walls near enough to look large are drawn twice, first for their depth alone, so that a wall behind another is
 *  not shaded (reports/frame_rate_2.md). The same shader places both, so the picture is the same. `withinM`: only the blocks whose nearest corner has
 *  no more metres than this to a CSS pixel, since a small wall costs as much to draw again as it saves. # heuristic: timed at five views */
export const depthFirst = { on: false, withinM: 1.2, stats: { draws: 0 } };
/** The kinds whose walls stand, so that those facing away can be dropped (building_cut.ts `cull`). */
const STANDING = new Set(['buildings', 'tall']);
/** Metres round a box, for rounding (as building_cut.ts). */
const SLACK_M = 1;

interface Data { length: number; startIndices: Uint32Array; indexStarts?: ArrayLike<number>; attributes: Record<string, any> }
/** A tile's geometry once it is on the GPU, by its data: the tesselator's counts and starts (live.ts updateGeometry), and its blocks. */
interface Ready { vertexStarts: ArrayLike<number>; indexStarts: ArrayLike<number>; instanceCount: number; vertexCount: number; blocks: Blocks | null }
const ready = new WeakMap<object, Ready>();
/** Blocks by the attribute that holds the outlines: the kinds drawn from one tile share it, and its array is let go at its upload. */
const blocks = new WeakMap<object, Blocks>();

function noteData(d: Data, kind: string): void {
  const p = d.attributes.getPolygon, h = kind === 'roofs' ? null : d.attributes.getElevation, base = d.attributes.getTgBase;
  if (!p?.value || blocks.has(p) || (h && !h.value) || (base && !base.value)) return;
  blocks.set(p, blocksOf(d.length, d.startIndices, p.value, p.size, h?.value ?? null, base?.value ?? null, undefined, base?.room));
}
const noted = new WeakSet<object>();
/** Copies of tile layers deck.gl let go when the switch was last thrown: it takes no layer twice. */
const again = new WeakMap<Layer, Layer>();
function fresh(l: Layer): Layer {
  if (usable(l)) return l;
  let c = again.get(l);
  if (!c || !usable(c)) again.set(l, c = l.clone({}) as Layer);
  return c;
}
/** While deck.gl draws the tiles itself, on a page opened for this: their blocks, made before it lets their arrays go. */
export function noteTiles(layers: Layer[]): Layer[] {
  for (const l of layers) if (l instanceof PrefixPolygonLayer && !noted.has(l)) {
    noted.add(l);
    const kind = l.id.split('#')[0], d = (l.props as any).data as Data | null;
    if (kind in DIRECT_KINDS && d?.attributes) noteData(d, kind);
  }
  return layers.map(l => (l instanceof PrefixPolygonLayer ? fresh(l) : l));
}

interface Member { id: string; data: Data; count: TileCount | null; visible: boolean; arrays: { side: Arrays | null; top: WebGLVertexArrayObject | null } }
interface Arrays { of: WebGLBuffer[]; at: Map<number, WebGLVertexArrayObject> }
/** What one kind's layer draws, one object for the life of the page, changed in place (as live.ts TileCount). */
export class TileGroup {
  members = new Map<string, Member>();
  lead: Data | null = null;
  layer: Layer | null = null;
  /** The mounted layer, for the uploads (set by it). */
  mounted: DirectTilesLayer | null = null;
  waiting = new Set<Data>();
  constructor(readonly kind: string) {}
}

/** The ranges of outlines of a tile to draw of its first `n`: all, where it has no boxes; null, none in view. */
export function rangesOf(b: Blocks | null, n: number, meets: (k: number) => boolean): number[] | null {
  if (n <= 0) return null;
  if (!b) return [0, n];
  const r = pickRanges(b.first, n, meets);
  return r.length ? r : null;
}
/** How many metres a CSS pixel covers at the nearest corner of box `k` (common space across, metres up: `up` common units each). `planes`: viewPlanes';
 *  the last is the depth. `ppm`: the pixels a metre has at depth 1. */
export function metresAPixel(planes: ArrayLike<number>, boxes: ArrayLike<number>, k: number, up: number, ppm: number): number {
  const a = planes[16], b = planes[17], c = planes[18], i = k * 6;
  return ((a > 0 ? a * boxes[i] : a * boxes[i + 3]) + (b > 0 ? b * boxes[i + 1] : b * boxes[i + 4]) + (c > 0 ? c * boxes[i + 2] : c * boxes[i + 5]) * up + planes[19]) / ppm;
}
/** A tile's polygons to draw: its prefix (live.ts TileCount), or all. */
export const prefixOf = (count: TileCount | null, all: number): number => (count && count.n >= 0 ? Math.min(count.n, all) : all);

interface Part { m: Member; r: Ready; n: number; ranges: number[]; /** The walls' own ranges, where some blocks are far (far_walls.ts). */ walled: { near: number[]; far: number[] } | null; /** The roofs' own, where some blocks' roofs are far. */ topped: { near: number[]; far: number[] } | null; /** The walls' ranges drawn for their depth first (`depthFirst`). */ before: number[] | null; /** Its place among the kind's tiles in view. */ place: number }
let current: { layer: DirectTilesLayer; parts: Part[]; cull: boolean; offset: number } | null = null;

/** deck.gl lifts each layer drawn a little over the one before (`getPolygonOffset`: 100 steps of depth a layer), and surfaces that
 *  touch are settled by it. One layer for many tiles would lower every layer after it, so the places the tiles had are kept: each
 *  tile is drawn at its own, and the layers after a group stand as many higher as it has tiles in view. */
const places = { last: -1, extra: 0, own: false };
/** The page draws this way: called before it makes any layer, since deck.gl reads the default once. */
export function allowDirectTiles(): void {
  directTiles.allowed = directTiles.on = true;
  if (places.own) return;
  places.own = true;
  const d = (Layer as any).defaultProps.getPolygonOffset;
  if (!d || typeof d.value !== 'function') throw new Error('direct tiles: deck.gl no longer has getPolygonOffset');
  d.value = ({ layerIndex }: { layerIndex: number }) => {
    if (layerIndex < places.last) places.extra = 0;   // a new pass over the layers
    places.last = layerIndex;
    return [0, -(layerIndex + places.extra) * 100];
  };
}
let planesFor: unknown = null, planes: Float64Array = new Float64Array(20);

export class DirectTilesLayer extends PrefixPolygonLayer {
  static layerName = 'DirectTilesLayer';
  static defaultProps = { group: { type: 'object', value: null, compare: false } } as any;
  private get group(): TileGroup { return (this.props as any).group; }

  updateState(params: any): void {
    // the tiles first: deck.gl's step uploads the lead's arrays and lets them go, and its boxes are made from them
    this.group.mounted = this;
    this.upload();
    super.updateState(params);
  }
  finalizeState(context: any): void {
    const g = this.group;
    for (const m of g.members.values()) dropArrays(context.device.gl, m);
    super.finalizeState(context);
    g.mounted = null; g.layer = null; g.members.clear(); g.waiting.clear();
  }
  /** The waiting tiles' data to the GPU, by the tile layers' own step (live.ts updateGeometry), run as if on a layer of the tile's. */
  upload(): void {
    const g = this.group, T = (this.state as any).polygonTesselator?.constructor;
    if (!T || !g.waiting.size) return;
    for (const d of g.waiting) {
      if (ready.has(d)) continue;
      noteData(d, g.kind);
      if (g.kind === 'shadows' || g.kind === 'contact-shade' || g.kind === 'buildings') keepForFarWalls(d);
      if (g.kind === 'buildings' && farWalls.allowed) noteFarWalls(d as never, blocks.get(d.attributes.getPolygon)?.first);
      const t = new T({ IndexType: Uint32Array });
      const as = Object.create(this, { state: { value: { polygonTesselator: t } }, id: { value: 'direct' }, props: { value: Object.create(this.props, { data: { value: d } }) }, setState: { value: () => {} } });
      PrefixPolygonLayer.prototype.updateGeometry.call(as, { props: as.props, oldProps: {}, changeFlags: { dataChanged: true } });
      ready.set(d, { vertexStarts: d.startIndices, indexStarts: t.indexStarts, instanceCount: t.instanceCount, vertexCount: t.vertexCount, blocks: blocks.get(d.attributes.getPolygon) ?? null });
    }
    g.waiting.clear();
  }
  draw(opts: any): void {
    const g = this.group, kind = g.kind, fade = tileFrame.passFade[kind] ?? 1, v = this.context.viewport as any, p = this.props as any;
    if (fade < 1) this.setShaderModuleProps({ layer: { opacity: this.props.opacity * fade } });
    if (v !== planesFor) { planesFor = v; planes = viewPlanes(v.viewProjectionMatrix); }
    const u = v.distanceScales.unitsPerMeter as number[], pad = (DIRECT_KINDS[kind] + SLACK_M) * u[0], up = u[2] * (p.elevationScale ?? 1);
    const parts: Part[] = [], twice = depthFirst.on && kind === 'tall' && fade >= 1, ppm = u[2] * v.scale * v.focalDistance;
    let place = -1;
    for (const m of g.members.values()) {
      if (!m.visible) continue;
      place++;
      const r = ready.get(m.data);
      if (!r || r.instanceCount < 1) continue;
      const n = prefixOf(m.count, r.vertexStarts.length - 1), b = buildingCut.on ? r.blocks : null, x = b ? (b.common ??= toCommon(b.boxes, v, p.coordinateOrigin)) : null;
      const meets = (k: number): boolean => { const i = k * 6;
        return boxMeets(planes, x![i] - pad, x![i + 1] - pad, (x![i + 2] - SLACK_M) * u[2], x![i + 3] + pad, x![i + 4] + pad, (x![i + 5] + SLACK_M) * up); };
      const ranges = rangesOf(b, n, meets), far = ranges && b && kind === 'buildings' ? farBlocks(this, m.data, x!) : null;
      const tops = far ? farTops(m.data) : null;
      const before = twice && ranges && b ? rangesOf(b, n, k => meets(k) && metresAPixel(planes, x!, k, up, ppm) <= depthFirst.withinM) : null;
      if (ranges) parts.push({ before, m, r, n, ranges, walled: far ? splitRanges(b!.first, n, meets, far, GAP, START) : null, topped: tops ? splitRanges(b!.first, n, meets, tops, GAP, START) : null, place });
    }
    const offset = places.last + places.extra;
    places.extra += Math.max(0, place);
    if (!parts.length) return;
    hookContext((this.context.device as any).gl);
    current = { layer: this, parts, cull: buildingCut.cull && STANDING.has(kind), offset };
    directTiles.drawing = kind;
    try { this.drawGeometry(opts, kind); } finally { current = null; directTiles.drawing = null; }
  }
}

/** Boxes in deck.gl's common space (as building_cut.ts toCommon). */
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

/** The buffer tile `d` has where the lead has `buffer` (a luma.gl buffer): its own of the same name. `positions`, the wall's four
 *  corners, belongs to the model and serves every tile. */
export function bufferFor(lead: Data, d: Data, buffer: unknown, corners: boolean): unknown {
  for (const k in lead.attributes) if (lead.attributes[k]?.buffer === buffer) {
    const own = d.attributes[k]?.buffer;
    if (!own) throw new Error(`direct tiles: a tile has no buffer for ${k}`);
    return own;
  }
  if (corners) return buffer;
  throw new Error('direct tiles: a buffer of the lead is not its data\'s');
}
/** A vertex array with tile `d`'s buffers where the model's (`va`, the lead's) has the lead's; the instanced ones begun `first` rows in. */
function arrayFor(gl: WebGL2RenderingContext, va: any, lead: Data, d: Data, first: number, index: boolean): WebGLVertexArrayObject {
  const v = gl.createVertexArray()!;
  directTiles.stats.arrays++;
  gl.bindVertexArray(v);
  for (let i = 0; i < va.attributes.length; i++) {
    const held = va.attributes[i];
    if (!held?.handle) continue;   // a constant: a disabled attribute, whose value is the context's own
    const { size, type, stride, offset, normalized, integer, divisor } = va._getAccessor(i);
    const at = offset + (divisor ? first * stride : 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, (bufferFor(lead, d, held, !index && !divisor) as any).handle);
    if (integer) gl.vertexAttribIPointer(i, size, type, stride, at);
    else gl.vertexAttribPointer(i, size, type, normalized, stride, at);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribDivisor(i, divisor);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, null);
  if (index) gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, d.attributes.indices.buffer.handle);
  return v;
}
function dropArrays(gl: WebGL2RenderingContext, m: Member): void {
  if (m.arrays.top) gl.deleteVertexArray(m.arrays.top);
  if (m.arrays.side) for (const v of m.arrays.side.at.values()) gl.deleteVertexArray(v);
  m.arrays = { side: null, top: null };
}

const hooked = new WeakSet<object>();
/** The context's two calls by which deck.gl draws the layer's walls and its roofs, made for every tile in view instead. Any other
 *  draw goes on as before. Put on the one context, and only once the page draws this way. */
function hookContext(gl: WebGL2RenderingContext): void {
  if (hooked.has(gl)) return;
  hooked.add(gl);
  const P = WebGL2RenderingContext.prototype, s = directTiles.stats;
  gl.drawArraysInstanced = function (mode, first, count, n) {
    const c = current;
    if (!c) { P.drawArraysInstanced.call(gl, mode, first, count, n); return; }
    const va = (c.layer.state as any).sideModel.vertexArray, lead = (c.layer.props as any).data as Data;
    if (c.cull) { gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW); }
    s.draws++;
    const draw = ({ m, r, n: polys, place }: Part, ranges: number[]): void => {
      P.polygonOffset.call(gl, 0, -(c.offset + place) * 100);
      const a = m.arrays.side ??= { of: [], at: new Map() }, walls = Math.min(r.instanceCount, r.vertexStarts[polys] + 1) - 1;
      s.tiles++;
      for (let i = 0; i < ranges.length; i += 2) {
        const from = r.vertexStarts[ranges[i]], k = Math.min(walls, r.vertexStarts[ranges[i + 1]]) - from;
        if (k <= 0) continue;
        let v = a.at.get(from);
        if (!v) a.at.set(from, v = arrayFor(gl, va, lead, m.data, from, false));
        gl.bindVertexArray(v);
        P.drawArraysInstanced.call(gl, mode, first, count, k);
        s.ranges++;
      }
    };
    if (c.parts.some(q => q.before)) {
      P.colorMask.call(gl, false, false, false, false);
      depthFirst.stats.draws++;
      for (const q of c.parts) if (q.before) draw(q, q.before);
      P.colorMask.call(gl, true, true, true, true);
    }
    for (const q of c.parts) draw(q, q.walled?.near ?? q.ranges);
    // the far walls after all the near ones: one change of shader for every tile
    if (c.parts.some(q => q.walled?.far.length)) {
      for (const { m, walled, place } of c.parts) if (walled?.far.length) { P.polygonOffset.call(gl, 0, -(c.offset + place) * 100); drawFarWalls(gl, c.layer, m.data, walled.far, P.drawElements); }
      gl.useProgram((c.layer.state as any).sideModel.pipeline.handle);
    }
    gl.bindVertexArray(va.handle);
    P.polygonOffset.call(gl, 0, -c.offset * 100);
    if (c.cull) gl.disable(gl.CULL_FACE);
  };
  gl.drawElements = function (mode, count, type, offset) {
    const c = current;
    if (!c) { P.drawElements.call(gl, mode, count, type, offset); return; }
    const va = (c.layer.state as any).topModel.vertexArray, lead = (c.layer.props as any).data as Data;
    const away = c.parts.filter(q => q.topped?.far.length);
    for (const { m, r, n, ranges: all, topped, place } of c.parts) {
      const ranges = topped?.far.length ? topped.near : all;
      P.polygonOffset.call(gl, 0, -(c.offset + place) * 100);
      const last = Math.min(r.vertexCount, r.indexStarts[n] ?? r.vertexCount);
      gl.bindVertexArray(m.arrays.top ??= arrayFor(gl, va, lead, m.data, 0, true));
      for (let i = 0; i < ranges.length; i += 2) {
        const from = r.indexStarts[ranges[i]], k = Math.min(last, r.indexStarts[ranges[i + 1]] ?? last) - from;
        if (k > 0) P.drawElements.call(gl, mode, k, gl.UNSIGNED_INT, from * 4);
      }
    }
    for (const { m, r, n, topped, place } of away) { P.polygonOffset.call(gl, 0, -(c.offset + place) * 100); drawFarRoofs(gl, c.layer, m.data, topped!.far, r.indexStarts, Math.min(r.vertexCount, r.indexStarts[n] ?? r.vertexCount), P.drawElements); }
    if (away.length) gl.useProgram((c.layer.state as any).topModel.pipeline.handle);
    gl.bindVertexArray(va.handle);
    P.polygonOffset.call(gl, 0, -c.offset * 100);
  };
}

const groups = new Map<string, TileGroup>();
/** What of a tile layer's props the kind's one layer stands on, besides its data: any other of these makes the layer anew. */
const template = new Map<string, { extensions: unknown; opacity: unknown; sidesOnly: unknown; visible: boolean; lead: Data }>();

/** The layer list with the tile layers of each kind in DIRECT_KINDS replaced by the one that draws them, at the first one's place. */
export function combineTiles(layers: Layer[]): Layer[] {
  const out: Layer[] = [], found = new Map<string, Layer[]>(), place = new Map<string, number>();
  for (const l of layers) {
    const hash = l.id.indexOf('#'), kind = hash < 0 ? '' : l.id.slice(0, hash);
    // a tile layer carries its prefix's holder (live.ts polygonLayer)
    if (!(kind in DIRECT_KINDS) || !(l instanceof PrefixPolygonLayer)) { out.push(l); continue; }
    let f = found.get(kind);
    if (!f) { found.set(kind, f = []); place.set(kind, out.length); out.push(l); }
    f.push(l);
  }
  for (const [kind, tiles] of found) out[place.get(kind)!] = groupLayer(kind, tiles);
  return out;
}

function groupLayer(kind: string, tiles: Layer[]): Layer {
  let g = groups.get(kind);
  if (!g) groups.set(kind, g = new TileGroup(kind));
  const seen = new Map<string, Member>();
  let changed = false, any = false;
  for (const l of tiles) {
    const p = l.props as any, data = p.data as Data, was = g.members.get(l.id);
    let m = was;
    if (!m || m.data !== data) {
      if (m) dropArrays((g.mounted?.context.device as any)?.gl, m);
      m = { id: l.id, data, count: p.count ?? null, visible: p.visible, arrays: { side: null, top: null } };
      if (!ready.has(data)) g.waiting.add(data);
      changed = true;
    } else {
      if (m.visible !== p.visible) { m.visible = p.visible; changed = true; }
      m.count = p.count ?? null;
    }
    if (p.visible) any = true;
    seen.set(l.id, m);
  }
  for (const [id, m] of g.members) if (!seen.has(id)) { if (g.mounted) dropArrays((g.mounted.context.device as any).gl, m); changed = true; }
  g.members = seen;
  if (changed) tileFrame.version++;
  // the lead: a tile kept as long as it is there, since a new one makes deck.gl update the layer
  if (!g.lead || !tiles.some(l => (l.props as any).data === g!.lead)) g.lead = ([...tiles].sort((a, b) => (a.props as any).data.length - (b.props as any).data.length)[0].props as any).data as Data;
  const p = tiles[0].props as any, t = template.get(kind);
  if (!g.layer || !t || t.lead !== g.lead || t.visible !== any || t.opacity !== p.opacity || t.sidesOnly !== p.sidesOnly || !sameList(t.extensions, p.extensions)) {
    template.set(kind, { extensions: p.extensions, opacity: p.opacity, sidesOnly: p.sidesOnly, visible: any, lead: g.lead });
    // deck.gl's own copy of a layer's props (layer.clone), into a layer of this class
    g.layer = (tiles[0].clone as any).call({ constructor: DirectTilesLayer, props: p }, { id: `${kind}#all`, data: g.lead, visible: any, count: null, group: g }) as Layer;
  }
  g.mounted?.upload();
  return g.layer;
}
const sameList = (a: any, b: any): boolean => a === b || (a?.length === b?.length && a.every((x: unknown, i: number) => x === b[i]));
