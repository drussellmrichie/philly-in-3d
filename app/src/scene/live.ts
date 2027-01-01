/**
 * Draw only the buildings that can be standing at the frame's year, on the tiled page (scene/tiles.ts).
 *
 * The page draws a tile's whole slice on every frame and the data filter hides the rings outside their years, so the
 * vertex work of buildings not yet built, or long gone, was paid every frame (reports/jitter.md). Here the rings still
 * standing (end year STANDING_FROM or later) keep a tile per grid cell, and the ended ones get tiles of their own, per
 * larger cell (ENDED_TILE_SCALE) and by the year they end (END_BUCKETS). Within a tile the rings are ordered by the year they first appear, so the rings
 * that can be drawn at a year are a prefix of the tile: those that appear at or before it. A tile of ended rings is
 * not drawn at all after its last end. `PrefixPolygonLayer` draws that prefix by lowering the draw's instance and index
 * counts; no attribute changes, so deck.gl rebuilds nothing (data identity, DESIGN.md 14.1), and no prop changes
 * either (`tileFrame`), so deck.gl does not update the layer.
 *
 * The rule follows the shaders exactly. A ring is drawn only while the data filter passes it (layers.ts
 * timeFilterProps: hard range start <= year <= end, the 1.5-year fade inside it), and every building pass culls
 * outside that range (look/buildings.ts, shadows.ts, ao.ts, roofs.ts): the rise, the sink, and the fade only make a
 * ring lower or fainter inside its range. The start the filter sees is layers.ts filterValues: the sourced
 * construction start (`rise`) where it is earlier, and any start at or before the scene's first year counts as always.
 * Every later change to the filter values only narrows the range (hidden tiers and a plan's buildings switched off move
 * the start out of range; a daylighted stream and a plan's ends move the end earlier: layers.ts hiddenTiers,
 * withClearance, planFilterValues; a rooftop's own years lie inside its building's: look/rooftops.ts), so the prefix
 * can only draw more than needed, never less. Landmark parts (tier 1) are never drawn by the tiled layers (layers.ts
 * `hide`): they sort last and are never in a prefix.
 *
 * A render does not tile, so none of this reaches a still.
 */
import type { Layer, LayerExtension } from '@deck.gl/core';
import { NO_ROWS, sharedAttr, toGpu, type BinAttr } from './gpu_data';
import { DataFilterExtension } from '@deck.gl/extensions';
import { SolidPolygonLayer } from '@deck.gl/layers';
import type { LayerData } from '../load';
import { drawCut, forgetArrays, noteBlocks } from './building_cut';

/** A ring whose end is this year or later is still standing (the export writes 9999). */
export const STANDING_FROM = 9000;
/** Ended rings are grouped by the year they end: up to the first boundary, then between boundaries, then after the last.
 *  A group's tile is no longer drawn once the year passes its last end. # heuristic: with these, the buildings
 *  submitted at 1950 to 2026 are 69 to 78% of the bundle, against 64 to 69% standing; with no boundaries (standing and
 *  ended only) 82 to 100%, since the ended group lives until 2028. Each boundary adds up to one tile per cell. */
export const END_BUCKETS = [1900, 1950, 2000];
/** Ended rings are tiled by cells this many tiles wide. Each tile drawn costs the page's main thread about 0.1 ms a
 *  frame (a layer update and its draws; reports/jitter.md), so the groups of ended rings, which would otherwise multiply
 *  the tiles, take larger cells. # heuristic: 4 (8 km cells) keeps the tiles to about a third more than the cells. */
export const ENDED_TILE_SCALE = 4;
/** Years the prefix reaches past the frame's year, and a tile of ended rings is kept past its last end. The filter
 *  compares in 32-bit floats; at year 2000 their step is 0.0001. # heuristic: wide enough for that, small enough to
 *  draw nothing extra. */
export const LIVE_MARGIN = 0.01;
/** First year of the scene (layers.ts SCENE_START): a start at or before it is drawn from the scene's first frame. */
const SCENE_START = 1600;
/** Keys are kept to a twelfth of a year, rounded down, for an O(n) sort; a stored key is never after the ring's own
 *  start, so the prefix only grows by rings that start within that month. */
const Q = 12, Q_FROM = 1600, Q_BINS = 800 * Q;

/** Runs that appear by this year are always drawn, and are ordered by place, not by year, so that a tile can be cut to the view
 *  (building_cut.ts). It is the scene's first year (DESIGN.md 2: 2026 and later), so no frame is drawn that a year order would
 *  have cut further. `-Infinity` orders by the year alone. */
export const liveOrder = { placedTo: 2026 };
/** Cells of the place order, and how many bits of each axis its curve takes: neighbours along the curve are neighbours on the
 *  ground. # heuristic: 64 m is under a block's own spread; 10 bits reach 65 km. */
const PLACE_M = 64, PLACE_BITS = 10;
/** The place of cell (x, y) along a Hilbert curve over 2^bits by 2^bits cells. */
export function hilbert(x: number, y: number, bits = PLACE_BITS): number {
  let d = 0;
  for (let s = 1 << (bits - 1); s > 0; s >>= 1) {
    const rx = x & s ? 1 : 0, ry = y & s ? 1 : 0;
    d += s * s * ((3 * rx) ^ ry);
    if (!ry) { if (rx) { x = (1 << bits) - 1 - x; y = (1 << bits) - 1 - y; } const t = x; x = y; y = t; }
  }
  return d;
}
/** The first `m` runs of `runOrder` (those always drawn, in the bundle's order), put in order of place: by the first vertex of
 *  each, so a building's parts, one run, stay together. */
function orderByPlace(b: LayerData, runs: ArrayLike<number>, runOrder: Uint32Array, m: number): void {
  const pos = b.arrays.positions as Float32Array | undefined, si = b.arrays.startIndices as Uint32Array;
  if (!pos || m < 2) return;
  let x0 = Infinity, y0 = Infinity;
  for (let k = 0; k < m; k++) { const v = si[runs[runOrder[k]]] * 2; if (pos[v] < x0) x0 = pos[v]; if (pos[v + 1] < y0) y0 = pos[v + 1]; }
  const top = (1 << PLACE_BITS) - 1, at = (d: number) => Math.min(top, Math.max(0, Math.floor(d / PLACE_M)));
  // the place, then the order in the bundle, in one number: exact in a double (20 bits and 32)
  const key = new Float64Array(m);
  for (let k = 0; k < m; k++) { const v = si[runs[runOrder[k]]] * 2; key[k] = hilbert(at(pos[v] - x0), at(pos[v + 1] - y0)) * 2 ** 32 + runOrder[k]; }
  key.sort();
  for (let k = 0; k < m; k++) runOrder[k] = key[k] % 2 ** 32;
}

/** The runs of a bundle (a building split into parts is one run; tiles.ts), ordered for the tiles. */
export interface LiveSort {
  /** Each run's bucket: a standing run's is its cell; an ended run's comes after every cell, by its larger cell
   *  (ENDED_TILE_SCALE) and its group (by END_BUCKETS). */
  bucket: Uint32Array;
  /** Buckets in all. */
  buckets: number;
  /** The runs in the order to place them: by first appearance (a stable counting sort; those there from the scene's first year,
   *  by place: liveOrder), so a stable placement by
   *  bucket leaves each bucket ordered by it. */
  runOrder: Uint32Array;
  /** Each run's stored key: the year its first ring may appear (-Infinity: always; Infinity: never drawn here). */
  key: Float32Array;
  /** Each run's last end year. */
  end: Float32Array;
}

/** Group and order the runs of `b` (`runs`: each run's first ring, then the ring count) within their cells (`cell`, on a
 *  grid of nx by ny). */
export function liveSort(b: LayerData, runs: ArrayLike<number>, cell: Uint32Array, nx: number, ny: number): LiveSort {
  const nr = runs.length - 1;
  const s = b.arrays.start as Float32Array | undefined, e = b.arrays.end as Float32Array | undefined;
  const rise = b.arrays.rise as Float32Array | undefined, tier = b.arrays.tier as Uint8Array | undefined;
  const cells = nx * ny, ended = END_BUCKETS.length + 1, cx = Math.ceil(nx / ENDED_TILE_SCALE), cy = Math.ceil(ny / ENDED_TILE_SCALE);
  const key = new Float32Array(nr), end = new Float32Array(nr), bucket = new Uint32Array(nr), q = new Uint32Array(nr);
  const hist = new Uint32Array(Q_BINS + 3);
  for (let r = 0; r < nr; r++) {
    let k = Infinity, last = -Infinity;
    for (let i = runs[r]; i < runs[r + 1]; i++) {
      const ek = e ? e[i] : Infinity;
      if (ek > last) last = ek;
      if (tier && tier[i] === 1) continue;
      let sk = s ? (rise && rise[i] > 0 && rise[i] < s[i] ? rise[i] : s[i]) : -Infinity;
      if (sk <= SCENE_START || sk <= liveOrder.placedTo) sk = -Infinity;
      if (sk < k) k = sk;
    }
    if (last >= STANDING_FROM) bucket[r] = cell[r];
    else {
      let g = 0;
      while (g < END_BUCKETS.length && last > END_BUCKETS[g]) g++;
      const big = Math.floor((cell[r] % nx) / ENDED_TILE_SCALE) + cx * Math.floor(Math.floor(cell[r] / nx) / ENDED_TILE_SCALE);
      bucket[r] = cells + big * ended + g;
    }
    end[r] = last;
    // the sort bin, and the key stored for it (never after the run's own key)
    let bin: number, stored: number;
    if (k === -Infinity) { bin = 0; stored = -Infinity; }
    else if (k === Infinity) { bin = Q_BINS + 2; stored = Infinity; }
    else {
      const f = Math.max(0, Math.min(Q_BINS, Math.floor((k - Q_FROM) * Q)));
      bin = 1 + f; stored = Math.min(k, Q_FROM + f / Q);
    }
    q[r] = bin; key[r] = stored;
    // Float32 may round the stored key up past k by a step; LIVE_MARGIN covers it
    hist[bin + 1]++;
  }
  for (let j = 1; j < hist.length; j++) hist[j] += hist[j - 1];
  const runOrder = new Uint32Array(nr);
  const always = hist[1];
  for (let r = 0; r < nr; r++) runOrder[hist[q[r]]++] = r;
  if (liveOrder.placedTo > SCENE_START) orderByPlace(b, runs, runOrder, always);
  return { bucket, buckets: cells + cx * cy * ended, runOrder, key, end };
}

/** A tile as live.ts needs it: rings [i0, i1) and the last end year of its rings. */
interface LiveTile { i0: number; i1: number; end?: number }

/** The leading rings of each tile that may be standing at `year`, by the per-ring keys `live` (tiles.ts TiledData).
 *  0: nothing of the tile is drawn. Cached for the last year asked of each key array. */
const ringCache = new WeakMap<Float32Array, { year: number; tiles: LiveTile[]; n: Int32Array }>();
export function liveRings(live: Float32Array, tiles: LiveTile[], year: number): Int32Array {
  const hit = ringCache.get(live);
  if (hit && hit.year === year && hit.tiles === tiles) return hit.n;
  const y = year + LIVE_MARGIN;
  const n = new Int32Array(tiles.length);
  tiles.forEach((t, k) => {
    if (t.end !== undefined && year > t.end + LIVE_MARGIN) return;
    let lo = t.i0, hi = t.i1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (live[m] <= y) lo = m + 1; else hi = m; }
    n[k] = lo - t.i0;
  });
  ringCache.set(live, { year, tiles, n });
  return n;
}

/** The same prefix in the polygons of a geometry made from the bundle in its order (gable roofs, rooftops: `owner` is
 *  each polygon's ring, rising with the polygon; tiles.ts tileRanges): the polygons whose ring is in the prefix. */
const polyCache = new WeakMap<object, { rings: Int32Array; n: Int32Array }>();
export function livePolygons(g: { count: number; startIndices: Uint32Array; owner: Uint32Array },
  tiles: LiveTile[], ranges: { i0: number; i1: number }[], rings: Int32Array): Int32Array {
  const hit = polyCache.get(g);
  if (hit && hit.rings === rings) return hit.n;
  const n = new Int32Array(ranges.length);
  ranges.forEach((r, k) => {
    if (rings[k] === 0) return;
    const ring = tiles[k].i0 + rings[k];
    let lo = r.i0, hi = r.i1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (g.owner[m] < ring) lo = m + 1; else hi = m; }
    n[k] = lo - r.i0;
  });
  polyCache.set(g, { rings, n });
  return n;
}

/** Tesselator fields the draw reads (deck.gl PolygonTesselator). */
interface Tess { instanceCount: number; vertexCount: number; vertexStarts: ArrayLike<number>; indexStarts: ArrayLike<number>;
  data?: unknown; buffers?: unknown; attributes?: Record<string, unknown>; get?(name: string): Uint32Array }
/** What a tile's data is to updateGeometry below (tiles.ts BinaryData). */
interface TileGeometry { length: number; startIndices: Uint32Array; attributes: Record<string, BinAttr | undefined>; indexStarts?: ArrayLike<number> }
/** The walls' flags of a layer that draws none: one value, so no buffer. */
const NO_WALLS = { constant: true, value: new Float32Array([0]), size: 1 } as unknown as BinAttr;
/** 1 per vertex, 0 on each outline's last (it has no wall to the next): deck.gl PolygonTesselator `vertexValid`. */
function wallFlags(starts: ArrayLike<number>, count: number): Uint16Array {
  const f = new Uint16Array(starts[count]).fill(1);
  for (let p = 1; p <= count; p++) if (starts[p] > starts[p - 1]) f[starts[p] - 1] = 0;
  return f;
}

/**
 * What changes from frame to frame for the page's tile layers, kept out of their props. A changed prop makes deck.gl
 * diff and update a layer, and the page has several hundred tile layers, most of them hidden (reports/jitter.md, "Tile
 * layers that stay the same"). So the year filter's ranges are read at draw time from here (FrameFilterExtension), and
 * each tile's prefix from a holder object that stays the same (`TileCount`). A tile layer's props then change only when
 * its data, visibility, or strength does, and layers.ts hands deck.gl the same layer object again. `version` counts
 * changes to either, so that a visible tile layer asks for a redraw when one comes (PrefixPolygonLayer).
 */
export const tileFrame: { filterRange: [number, number][] | null; filterSoftRange: [number, number][] | null; version: number;
  /** A pass's strength while the camera moves, by tile kind (motion.ts): its opacity is multiplied by it at draw time,
   *  and at 0 the draw is not entered (PrefixPolygonLayer `_drawLayer`). A kind not listed is drawn at full strength. */
  passFade: Record<string, number> } =
  { filterRange: null, filterSoftRange: null, version: 0, passFade: {} };
let drawnVersion = -1;
/** debug, page only (`?tops=buildings`, scene/debug.ts): the tile kinds drawn without their walls. */
export const topsOnlyKinds = new Set<string>();
const sameRange = (a: [number, number][] | null, b: [number, number][] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((r, i) => r[0] === b[i][0] && r[1] === b[i][1]));
/** The frame's year filter for the tile layers: the ranges layers.ts timeFilterProps makes for the frame. */
export function setTileFilter(filterRange: [number, number][], filterSoftRange: [number, number][] | null): void {
  if (sameRange(filterRange, tileFrame.filterRange) && sameRange(filterSoftRange, tileFrame.filterSoftRange)) return;
  tileFrame.filterRange = filterRange; tileFrame.filterSoftRange = filterSoftRange; tileFrame.version++;
}
/** The strength of the tile kind `kind` for the frames from now on (motion.ts). */
export function setPassFade(kind: string, fade: number): void {
  if ((tileFrame.passFade[kind] ?? 1) === fade) return;
  tileFrame.passFade[kind] = fade; tileFrame.version++;
}
/** A tile layer's kind, from its id (`<kind>#<tile>`, or `<kind>`). */
const kindOf = (id: string): string => { const hash = id.indexOf('#'); return hash < 0 ? id : id.slice(0, hash); };
/** The strength now of the pass a tile layer belongs to, by its id (`<kind>#<tile>`, or `<kind>`). */
function passFadeOf(id: string): number {
  return tileFrame.passFade[kindOf(id)] ?? 1;
}
/** A tile's prefix (polygons to draw; -1: all), one object per tile layer id for the life of the page; `mask`: for a
 *  far cell, the tiles of it that are drawn in full, one bit each (scene/lod.ts FarPolygonLayer). */
export interface TileCount { n: number; mask?: number }
const counts = new Map<string, TileCount>();
/** The holder of tile layer `id`'s prefix, set to `n`. */
export function tileCount(id: string, n: number): TileCount {
  let c = counts.get(id);
  if (!c) counts.set(id, c = { n });
  else if (c.n !== n) { c.n = n; tileFrame.version++; }
  return c;
}
/** The tiles of the far cell of holder `c` that are drawn in full (scene/lod.ts). */
export function setTileMask(c: TileCount, mask: number): void {
  if (c.mask === mask) return;
  c.mask = mask; tileFrame.version++;
}

/** The data filter (DataFilterExtension: the same shader, the same uniforms) with its ranges taken from `tileFrame` at
 *  draw time instead of from the layer's props. Only the page's tile layers use it; a render never does. */
export class FrameFilterExtension extends DataFilterExtension {
  static extensionName = 'DataFilterExtension';
  draw(this: Layer, _params: unknown, _extension: unknown): void {
    const p = this.props as unknown as Record<string, unknown>, own = tileFrame.filterRange !== null;
    this.setShaderModuleProps({ dataFilter: {
      // the filter's module asks only whether this is here; the layers' own lists would make each layer's props differ
      extensions: true, filterEnabled: p.filterEnabled,
      filterRange: own ? tileFrame.filterRange : p.filterRange, filterSoftRange: own ? tileFrame.filterSoftRange : p.filterSoftRange,
      filterTransformSize: p.filterTransformSize, filterTransformColor: p.filterTransformColor, filterCategories: p.filterCategories,
    } });
  }
}
const frameFilters = new Map<string, FrameFilterExtension>();
function frameFilterFor(e: DataFilterExtension): FrameFilterExtension {
  const key = JSON.stringify(e.opts);
  let f = frameFilters.get(key);
  if (!f) frameFilters.set(key, f = new FrameFilterExtension(e.opts));
  return f;
}

/**
 * A SolidPolygonLayer that draws only the first `count.n` polygons of its tile (all when negative): the walls'
 * instances up to that polygon's first vertex, the roofs' indices up to its first index. deck.gl's tesselator lays both
 * out polygon by polygon, in data order, so a polygon prefix is a prefix of each. The counts are set for the draw and
 * put back after it, so nothing that reads the tesselator later (an attribute update) sees them.
 */
export class PrefixPolygonLayer<D = unknown> extends SolidPolygonLayer<D, { count?: TileCount | null; sidesOnly?: boolean }> {
  static layerName = 'PrefixPolygonLayer';
  // deck.gl merges a subclass's defaults over its parent's; the holder is compared by identity
  static defaultProps = {
    count: { type: 'object', value: null, compare: false },
    // draw the walls only: for a pass whose shader drops every roof vertex (look/ao.ts), the roof draw is all
    // degenerate triangles, vertex work that puts no pixel on screen
    sidesOnly: false,
  } as unknown as typeof SolidPolygonLayer.defaultProps;
  /** With triangles from the export (scene/triangles.ts) deck.gl's tesselator keeps no index starts of its own; the
   *  prefix reads the data's. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateState(params: any): void {
    super.updateState(params);
    const starts = (this.props.data as { indexStarts?: Uint32Array } | null)?.indexStarts;
    const t = (this.state as unknown as { polygonTesselator?: Tess }).polygonTesselator;
    if (starts && t) t.indexStarts = starts;
  }
  /** Whether a layer of this class draws its walls (deck.gl's side model). */
  protected drawsWalls(): boolean { return !!this.props.extruded; }
  /**
   * New data goes to the GPU here, and its arrays are let go (gpu_data.ts): a tile is drawn from its buffers alone, and
   * the kinds drawn from one tile share them. The outlines are taken as they are, so of deck.gl's tesselation only the
   * roofs' triangles are needed, and only where the export brought none (scene/triangles.ts).
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updateGeometry(params: any): void {
    const d = params.props.data as TileGeometry | null, at = d?.attributes;
    if (!params.changeFlags.dataChanged || !d?.startIndices || !at?.getPolygon || params.props._normalize !== false) {
      super.updateGeometry(params);
      return;
    }
    const t = (this.state as unknown as { polygonTesselator: Tess }).polygonTesselator;
    if (!at.indices) {
      if (!at.getPolygon.roofs) {
        at.positions = undefined;   // named, so that the tesselator allocates none
        super.updateGeometry(params);
        const indexStarts = Uint32Array.from(t.indexStarts);
        at.getPolygon.roofs = { indices: { value: t.get!('indices').slice(0, indexStarts[d.length]), size: 1 }, indexStarts };
      }
      at.indices = at.getPolygon.roofs.indices; d.indexStarts = at.getPolygon.roofs.indexStarts;
    }
    noteBlocks(d, kindOf(this.id));
    at.rowIndexes = NO_ROWS;
    at.instanceVertexValid ??= this.drawsWalls()
      ? sharedAttr(at.getPolygon, 'walls', () => ({ value: wallFlags(d.startIndices, d.length), size: 1, normalized: true })) : NO_WALLS;   // norm_attributes.ts
    at.vertexPositions = at.getPolygon;   // as the tesselator hands them on
    for (const [key, a] of Object.entries(at)) if (a) toGpu(this.context.device, a, key === 'indices');
    t.data = d; t.buffers = at;
    t.attributes = { positions: null, vertexValid: null, indices: null };
    t.vertexStarts = d.startIndices; t.indexStarts = d.indexStarts ?? [];
    t.instanceCount = d.startIndices[d.length]; t.vertexCount = at.indices.count ?? 0;
    this.setState({ numInstances: t.instanceCount, startIndices: d.startIndices });
  }
  finalizeState(context: Parameters<SolidPolygonLayer['finalizeState']>[0]): void {
    forgetArrays((this.context.device as unknown as { gl?: WebGL2RenderingContext }).gl, (this.state as unknown as { sideModel?: unknown } | null)?.sideModel);
    super.finalizeState(context);
  }
  /** A new year, fade, or prefix changes no prop, so a visible tile asks for the redraw itself. */
  getNeedsRedraw(opts: { clearRedrawFlags: boolean }): string | false {
    const r = super.getNeedsRedraw(opts);
    return r || (this.props.visible && tileFrame.version !== drawnVersion ? 'tile frame changed' : false);
  }
  /**
   * deck.gl's draw of one layer: it sets every shader module's uniforms on the layer's models, runs the extensions'
   * draws, and then calls `draw`. A pass faded out while the camera moves (motion.ts) puts nothing on screen, so all of
   * that is skipped (about 2 ms a frame over Center City, reports/main_thread.md). The layer stays in the frame's
   * list, visible: its models, buffers, and attributes are kept up as before, so its return makes nothing new, and the
   * layers after it keep their index, which sets their polygon offset. Every uniform is set again on each draw, so
   * none is left from before the fade.
   */
  _drawLayer(opts: Parameters<SolidPolygonLayer['_drawLayer']>[0]): void {
    drawnVersion = tileFrame.version;
    if (passFadeOf(this.id) > 0) super._drawLayer(opts);
  }
  draw(opts: Parameters<SolidPolygonLayer['draw']>[0]): void {
    // a pass part way through its fade has its opacity scaled
    const kind = kindOf(this.id), fade = passFadeOf(this.id);
    if (fade < 1) this.setShaderModuleProps({ layer: { opacity: this.props.opacity * fade } });
    const n = this.props.count?.n ?? -1;
    const t = (this.state as unknown as { polygonTesselator?: Tess }).polygonTesselator;
    // a tile whose geometry is not tesselated yet has no instances; deck.gl would draw -1 of them (primcount < 0)
    if (t && t.instanceCount < 1) return;
    const all = t ? t.vertexStarts.length - 1 : 0;
    const draw = () => (t ? drawCut(this, kind, n < 0 ? all : Math.min(n, all), t, () => this.drawGeometry(opts, kind)) : this.drawGeometry(opts, kind));
    if (n < 0 || !t || n >= all || t.indexStarts.length <= n) { draw(); return; }
    const ic = t.instanceCount, vc = t.vertexCount;
    // the walls draw instanceCount - 1 instances (the last vertex has no next one); here the prefix's vertices
    t.instanceCount = Math.min(ic, t.vertexStarts[n] + 1);
    t.vertexCount = Math.min(vc, t.indexStarts[n]);
    try { draw(); } finally { t.instanceCount = ic; t.vertexCount = vc; }
  }
  /** The tile's draw, with the tesselator's counts already lowered to the prefix. */
  protected drawGeometry(opts: Parameters<SolidPolygonLayer['draw']>[0], kind: string): void {
    if (this.props.sidesOnly) this.drawSides();
    else if (topsOnlyKinds.has(kind)) this.drawTops();
    else super.draw(opts);
  }
  /** SolidPolygonLayer's draw of the walls alone (deck.gl 9.4, solid-polygon-layer.js `draw`). */
  private drawSides(): void {
    const { extruded, filled, elevationScale } = this.props;
    const st = this.state as unknown as { sideModel?: { setInstanceCount(n: number): void; shaderInputs: { setProps(p: object): void }; draw(r: unknown): void };
      polygonTesselator: Tess };
    if (!st.sideModel || !filled) return;
    st.sideModel.setInstanceCount(st.polygonTesselator.instanceCount - 1);
    st.sideModel.shaderInputs.setProps({ solidPolygon: { extruded: Boolean(extruded), elevationScale, isWireframe: false } });
    st.sideModel.draw(this.context.renderPass);
  }
  /** SolidPolygonLayer's draw of the roofs alone (deck.gl 9.4, solid-polygon-layer.js `draw`). */
  private drawTops(): void {
    const { extruded, filled, elevationScale } = this.props;
    const st = this.state as unknown as { topModel?: { setVertexCount(n: number): void; shaderInputs: { setProps(p: object): void }; draw(r: unknown): void };
      polygonTesselator: Tess };
    if (!st.topModel || !filled) return;
    st.topModel.setVertexCount(st.polygonTesselator.vertexCount);
    st.topModel.shaderInputs.setProps({ solidPolygon: { extruded: Boolean(extruded), elevationScale, isWireframe: false } });
    st.topModel.draw(this.context.renderPass);
  }
}

/** The layer for one tile kind: a plain SolidPolygonLayer without a prefix (a render, a bundle with no tiles), with its
 *  props as given; else one that draws the prefix in `count`, with the year filter taken from `tileFrame` (its ranges
 *  left out of the props, so they stay the same from frame to frame). `Tile`: the class of a tile's layer. */
// the props as layers.ts writes them: SolidPolygonLayer's own and its extensions' (data filter, look)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function polygonLayer(count: TileCount | undefined, props: Record<string, any>, Tile: typeof PrefixPolygonLayer = PrefixPolygonLayer) {
  if (count === undefined) {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { sidesOnly, ...plain } = props;
    return new SolidPolygonLayer(plain);
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { filterRange, filterSoftRange, ...rest } = props;
  const extensions = (props.extensions as LayerExtension[] | undefined)?.map(e =>
    e instanceof DataFilterExtension && !(e instanceof FrameFilterExtension) ? frameFilterFor(e) : e);
  return new Tile({ ...rest, ...(extensions ? { extensions } : {}), count });
}
