/**
 * The ground bake (docs/ground_bake.md, stages 1 and 2; reports/ground_bake.md): the ground and its flat overlays
 * painted into a texture clipmap on the page, and the ground's rings drawn from it. `?groundbake=1` on the page only;
 * render mode never takes it, and nothing here runs without the switch.
 *
 * How it works:
 * - makeLayers hands deck.gl a copy of each baked layer under the id `gb-<id>` (bakeCopy), with GroundBakeLayerExtension
 *   last in its extensions, in place of the live layer. deck.gl's layerFilter (main.ts) leaves `gb-` layers out of the
 *   screen, so they are set up and kept by deck.gl but drawn only here, by deck.gl's own LayersPass, into the clipmap's
 *   textures, with a top-down view: the same layers and shaders as the live page, so the bake has no look of its own,
 *   with one exception: the shaders' levels of detail (the canopy's crowns, the park paths' fade) see texels, so the
 *   copies define GB_LOD (gbState.lodScale) and draw as if a texel were that share of its size (look/canopy.ts).
 * - Levels: slot s (0 to 12) has texels of 5 m x 2^(s - 8) (2 cm to 80 m), N texels square, centred on a point between
 *   the view's target and the ground under the camera (gbState.bias), snapped to 64 of its texels. Only the slots from
 *   one finer than the view's finest are given texture layers (gbState.alloc). A level's texture is addressed
 *   toroidally (its phase): when its centre moves, only the strips it uncovers are drawn, as scissored passes, and each
 *   layer draws only the runs of its triangles near them (chunks: consecutive objects within CHUNK_M; the data's own
 *   order is kept, so the layer's overlaps draw as on the page). The strips' mipmaps are redrawn by a box filter of
 *   their own (mipRegion), not the whole texture's.
 * - One pass writes four targets at the bake year (wholeYear, every fade done), as deck.gl's blending composes the
 *   layers: B, the colour; P, the town ground's share of it (the far shade is taken off live: C = B - farShade * P) and,
 *   in alpha, the share the overlays over the land cover hide, where the terrain's ring draws its walls and banks
 *   weighted by the rest (terrainState.gbOpen); D, the colour the 3D trees' band would take off the parks' painted
 *   canopy (look/canopy.ts bakeDelta), which the ring takes off live, times the band at the pixel; and, while the clock
 *   is in the fade window (firstYear to wholeYear), C, the start year and fade form of the uppermost surface. A second
 *   pass then writes A, the colour at firstYear, and the ring draws mix(A, B, w), w the dated surface's fade from A's
 *   year to the frame's (docs/ground_bake.md 3.2): exact where at most one dated surface lies over a texel.
 * - The polygon overlays hide over a deep cut as their draped live copies do (terrain.ts TG_CUT_HIDE_M), at the clock's
 *   year: the bake is made again when the clock passes a cut's year.
 * - A level is baked again whole when the illustrative switch turns, the clock enters or leaves the fade window or
 *   passes a cut's year, or any prop of a baked copy changes other than its filter's range, which the bake sets itself
 *   (GroundBakeLayerExtension.updateState). Such a change bakes every level in its frame; moves are spread over frames
 *   (gbState.budget), and while a level waits the ring reads the next coarser one wherever it does not reach.
 * - A layer of the ground's stack that cannot be baked stays live, and so does every baked layer drawn after it
 *   (layers.ts makeLayers): the town ground with the land-price tint, and a layer with a surface that starts after the
 *   fade window or ends (staysLive; gbState.live says which and why).
 *
 * The ring's fragment (GroundBakeRingExtension, in place of the land cover's code) picks the coarsest level whose
 * texel is no larger than the pixel's footprint (gbState.texPerPx) and that holds the point, and blends to the next
 * across the last 32 texels of its edge. Not baked: water (live, drawn over the baked ground) and the far paint (its
 * ring copies stay). The flat ground (`?terrain=0`) is not a test of the bake: there the ring's carrier is one 80 km
 * quad whose interpolated world position is off by tens of metres.
 *
 * Switches (main.ts): `?gbmip=0` no mipmaps (the far horizon's tone, docs/ground_bake.md 9), `?gbn=` texels a level
 * (1024; 2048 is sharper in the middle distance of a tilted view, at four times the memory), `?gblod=` the levels of
 * detail's scale, `?gbstrips=0` a moved level baked whole, `?gbcull=0` every layer drawn whole, `?gbbudget=` levels
 * moved per frame; debug: `?gblevel=` forces
 * a level, `?gbtint=1` tints by level, 2 shows the fade's weights, 3 A.
 */
import { _LayersPass as LayersPass, WebMercatorViewport, type Layer, type Deck } from '@deck.gl/core';
import { getDistanceScales, lngLatToWorld, worldToLngLat } from '@math.gl/web-mercator';
import { ParkTreesExtension } from './look/canopy';
import type { GroundNear } from './look/ground';
import { TREE_FADE_INNER } from './look/trees_hide';
import { LookExtension, lookModule, lookState } from './look/uniforms';
import { cutTexturesForBake, packOf, terrainState, TG_CUT_HIDE_M } from './terrain';
import { CUT_BLOCK } from './terrain_data';

/** The live layers the bake takes, by id; their draw order is the page's. Water stays live (its ripples move). */
export const BAKED_IDS = new Set(['land-0', 'landcover', 'ground', 'park-fringe', 'parks', 'park-areas', 'ground-drives', 'park-paths',
  'park-marks', 'parking-lots', 'rail-yard-ground', 'cemeteries']);
/** Layers in the ground's stack that are not baked: the town ground with the land-price tint, whose colour follows the
 *  clock year by year. Each keeps every baked layer after it live too. */
const STACK_LIVE = new Set(['ground-tint']);
export const inGroundStack = (id: string): boolean => BAKED_IDS.has(id) || STACK_LIVE.has(id);

const SLOTS = 13;
const SLOT_J0 = -8;   // slot s has texels of 5 m x 2^(s + SLOT_J0)
export const slotTexel = (s: number) => 5 * 2 ** (s + SLOT_J0);
/** Snap a level's centre to this many of its texels, so a small move keeps the bake (# heuristic). */
const SNAP_TEXELS = 64;
/** # heuristic: a chunk (the unit a strip's draw culls by) is a run of a layer's consecutive objects whose box stays
 *  within this many metres a side, and at most CHUNK_OBJECTS of them. */
const CHUNK_M = 256;
const CHUNK_OBJECTS = 4096;
/** # heuristic: at most this many draws of one layer per strip; the nearest runs of chunks are joined beyond it. */
const MAX_RANGES = 16;
/** A surface's end year at or over this is "no end". */
const NO_END = 9998;

interface Slot { key: string; centre: [number, number]; phase: [number, number]; valid: boolean }

export const gbState = {
  on: false, N: 1024, texPerPx: 1, bias: 0.5, lodScale: 0.5, mip: true, aniso: 16, debugLevel: -1, debugTint: 0,
  /** levels moved per frame (a move draws only the strips it uncovers); a change of content bakes every level at once */
  budget: 4,
  strips: true, cull: true,
  firstYear: 2026, wholeYear: 2026, fade: 1.5,
  /** the frame's year (the cuts' test), and true while a pass draws */
  clockYear: 2026, baking: false,
  slots: Array.from({ length: SLOTS }, (): Slot => ({ key: '', centre: [0, 0], phase: [0, 0], valid: false })),
  sMin: 0, window: false,
  /** the first slot with texture layers, and how many it has */
  alloc: { s0: SLOTS, depth: 0 },
  origin: [0, 0] as [number, number],
  /** common units per metre at the origin and their change with y (deck.gl's METER_OFFSETS, project_offset_) */
  upm: [0, 0], upm2: [0, 0],
  beyond: [0, 0, 0],
  /** the layers of the ground's stack kept live, with why (makeLayers) */
  live: [] as string[],
  stats: { bakes: 0, levelsBaked: 0, moves: 0, pieces: 0, draws: 0, lastMs: 0, bytes: 0, allocs: 0,
    /** what made the bake's content change, by the prop's name */
    gens: {} as Record<string, number> },
  dataGen: 0,
};

// ---- the layers' copies --------------------------------------------------------------------------------------------

const gblBlock = /* glsl */ `\
layout(std140) uniform gblUniforms {
  vec4 cut;    // the terrain's grid: x0, y0, cell (m), on
  vec4 cutd;   // nx, ny, the clock's year, -
} gbl;
`;
const gblModule = {
  name: 'gbl', vs: gblBlock, fs: gblBlock, uniformTypes: { cut: 'vec4<f32>', cutd: 'vec4<f32>' },
  getUniforms: (p?: object) => p ?? {},
} as const;

/** terrain.ts tg_cut, on the bake's uniforms: how far a dated cut has taken the ground down by the clock's year. */
const CUT_GLSL = /* glsl */ `
uniform highp usampler2D gb_cuttex;
uniform highp usampler2D gb_cutmask;
float gb_cut_texel(ivec2 c) {
  uint g = texelFetch(gb_cuttex, c, 0).g;
  uint yr = g >> 7u;
  if (yr == 0u || gbl.cutd.z < float(yr) + 1600.0) return 0.0;
  int d = int(g & 127u);
  if (d > 63) d -= 128;
  return max(float(d), 0.0) * 0.5;
}
float gb_cut(vec2 w) {
  vec2 g = (w - gbl.cut.xy) / gbl.cut.z - 0.5;
  vec2 f = clamp(floor(g), vec2(0.0), gbl.cutd.xy - 2.0);
  vec2 t = clamp(g - f, 0.0, 1.0);
  ivec2 c = ivec2(f);
  uint m = texelFetch(gb_cutmask, c / ${CUT_BLOCK}, 0).r;
  if (m == 0u || gbl.cutd.z < float(m) + 1600.0) return 0.0;
  return mix(mix(gb_cut_texel(c), gb_cut_texel(c + ivec2(1, 0)), t.x), mix(gb_cut_texel(c + ivec2(0, 1)), gb_cut_texel(c + ivec2(1, 1)), t.x), t.y);
}
`;

type Order = 'below' | 'town' | 'above';
interface GblOpts { order: Order; filter: boolean; fade: number; near?: GroundNear; cut: boolean }

/** Props a baked copy may change from frame to frame without changing its bake (the bake sets its own range). */
const SKIP_PROPS = new Set(['id', 'filterRange', 'filterSoftRange']);
/** Whether two prop values are the same for the bake: data and other class instances by identity, plain arrays and
 *  objects by their contents, functions (accessors, which change only through updateTriggers) always. */
function sameProp(a: unknown, b: unknown, depth = 0): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a === 'function') return true;
  if (!a || !b || typeof a !== 'object' || depth > 3 || ArrayBuffer.isView(a)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return Array.isArray(bb) && a.length === bb.length && a.every((x, i) => sameProp(x, bb[i], depth + 1));
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const ka = Object.keys(a), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every(k => sameProp((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], depth + 1));
}

/** On a `gb-` copy: the pass's year (its data filter set to it) and the bake's targets (see the file's comment). */
export class GroundBakeLayerExtension extends LookExtension<GblOpts> {
  static extensionName = 'GroundBakeLayerExtension';
  getShaders(this: Layer, ext: GroundBakeLayerExtension): object {
    const { order, filter, near, cut } = ext.opts;
    const nearYear = near ? (() => {
      const [x0, y0, x1, y1] = near.bounds;
      const cell = (x1 - x0) / near.image.width;
      return /* glsl */ `
float gb_near_year(vec2 world) {
  vec2 gp = world + edge_warp(world, ${cell.toFixed(3)});
  vec2 uv = vec2((gp.x - ${x0.toFixed(1)}) / ${(x1 - x0).toFixed(1)}, (${y1.toFixed(1)} - gp.y) / ${(y1 - y0).toFixed(1)});
  float code = edge_read(ground_near, uv).r;
  return ${near.year0.toFixed(1)} + code * 255.0 / 254.0 * ${near.yearSpan.toFixed(1)};
}
`;
    })() : '';
    const town = order === 'town' && near;
    // the targets' values; a value of alpha 0 leaves its target as it was (deck.gl's blending), as a discard would
    const P = order === 'below' ? 'vec4(0.0)' : order === 'town' ? 'vec4(gb_c.rgb * (1.0 - step(0.5, gr_beyond)), gb_c.a)' : 'vec4(0.0, 0.0, 0.0, gb_c.a)';
    const D = order === 'below' ? 'vec4(0.0)' : 'vec4(clamp(0.5 + 0.5 * gb_tdelta, 0.0, 1.0), gb_c.a)';
    const hide = TG_CUT_HIDE_M.map(v => v.toFixed(2));
    const main = /* glsl */ `  {
${cut ? `    // as the draped live copy (terrain.ts hideCut): not drawn over an open cut
    if (gbl.cut.w > 0.5) {
      float gb_k = 1.0 - smoothstep(${hide[0]}, ${hide[1]}, gb_cut(gb_w));
      if (gb_k <= 0.0) discard;
      fragColor.a *= gb_k;
    }
` : ''}    vec4 gb_c = fragColor;
    ${town ? 'float s = gb_near_year(gr_world); float form = 1.0;' : 'float s = gb_s; float form = 0.0;'}
    float v = clamp(floor((s - 1600.0) * 100.0 + 0.5), 0.0, 65535.0);
    gb_o1 = ${P};
    gb_o2 = ${D};
    gb_o3 = vec4(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, form, step(0.5, gb_c.a));
  }
`;
    return {
      modules: [lookModule, gblModule],
      inject: {
        'vs:#decl': `out float gb_s;\n${cut ? 'out vec2 gb_w;\n' : ''}`,
        'vs:#main-end': `  gb_s = ${filter ? 'filterValues.x' : '1600.0'};\n${cut ? '  gb_w = geometry.worldPosition.xy;\n' : ''}`,
        // the layer's own fragColor is location 0 (bakeCopy)
        'fs:#decl': `layout(location = 1) out vec4 gb_o1;\nlayout(location = 2) out vec4 gb_o2;\nlayout(location = 3) out vec4 gb_o3;\nvec3 gb_tdelta = vec3(0.0);\nin float gb_s;\n${cut ? `in vec2 gb_w;\n${CUT_GLSL}` : ''}${nearYear}`,
        'fs:#main-end': main,
      },
    };
  }
  updateState(this: Layer, params: { props: object; oldProps: object }): void {
    const a = params.props as Record<string, unknown>, b = params.oldProps as Record<string, unknown>;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (SKIP_PROPS.has(k) || sameProp(a[k], b[k])) continue;
      gbState.dataGen++;
      gbState.stats.gens[k] = (gbState.stats.gens[k] ?? 0) + 1;
      return;
    }
  }
  draw(this: Layer, _params?: unknown, ext?: unknown): void {
    LookExtension.prototype.draw.call(this);
    const e = ext as GroundBakeLayerExtension;
    const sp = this as unknown as { setShaderModuleProps(p: object): void };
    const ct = e.opts.cut ? cutTexturesForBake() : null;
    sp.setShaderModuleProps({ gbl: {
      cut: ct ? [ct.d.x0, ct.d.y0, ct.d.cell_m, terrainState.on ? 1 : 0] : [0, 0, 1, 0],
      cutd: ct ? [ct.d.nx, ct.d.ny, gbState.clockYear, 0] : [2, 2, 0, 0],
    } });
    if (e.opts.cut) {
      const ph = ct ? null : cutPlaceholders(this);
      for (const m of this.getModels()) m.setBindings({ gb_cuttex: (ct?.tex ?? ph!.tex) as never, gb_cutmask: (ct?.cut ?? ph!.cut) as never });
    }
    if (gbState.baking && e.opts.filter) {
      // the pass's year, as timeFilterProps sets it for the frame's
      const p = this.props as unknown as Record<string, unknown>, y = lookState.year, f = e.opts.fade, FAR = 1e9;
      const cat = (this.state as { categoryBitMask?: unknown }).categoryBitMask;
      sp.setShaderModuleProps({ dataFilter: {
        extensions: p.extensions, filterEnabled: p.filterEnabled, filterTransformSize: p.filterTransformSize,
        filterTransformColor: p.filterTransformColor, filterCategories: p.filterCategories, ...(cat ? { categoryBitMask: cat } : {}),
        filterRange: [[-FAR, y], [y, FAR]], filterSoftRange: f > 0 ? [[-FAR, y - f], [y + f, FAR]] : null,
      } });
    }
  }
}

const cutPh = new WeakMap<object, { tex: object; cut: object }>();
function cutPlaceholders(layer: Layer): { tex: object; cut: object } {
  const device = layer.context.device as unknown as Device & object;
  let p = cutPh.get(device);
  if (!p) {
    const nearest = { minFilter: 'nearest', magFilter: 'nearest' };
    p = { tex: device.createTexture({ format: 'rg16uint', width: 1, height: 1, data: new Uint16Array(2), sampler: nearest }),
      cut: device.createTexture({ format: 'r16uint', width: 1, height: 1, data: new Uint16Array(1), sampler: nearest }) };
    cutPh.set(device, p);
  }
  return p;
}

/** Index ranges (first, count pairs) a copy draws in the present pass, set by bakePieces; none draws it whole. */
const drawRanges = new WeakMap<Layer, number[]>();
type IndexedModel = { firstVertex: number; indexCount?: number; vertexArray: { indexBuffer?: { indexType?: string } | null } };

const copyExts = new Map<string, GroundBakeLayerExtension>();
const treesSwap = new WeakMap<ParkTreesExtension, ParkTreesExtension>();
/** The bake's copy of a live layer (makeLayers, with the switch on): a new id, the parks' canopy as bakeDelta, the
 *  bake's extension last; its fragColor at location 0 of the bake's targets, and its draw split into the pass's ranges. */
export function bakeCopy(l: Layer, opt: { fade: number; near?: GroundNear }): Layer {
  const id = l.id;
  const p = l.props as unknown as { extensions?: unknown[]; filterRange?: unknown };
  const order: Order = id === 'land-0' || id === 'landcover' ? 'below' : id === 'ground' ? 'town' : 'above';
  const filter = !!p.filterRange && id !== 'landcover';
  const fade = id === 'ground' ? 0 : opt.fade;
  const cut = order !== 'below' && /Polygon/.test((l.constructor as { layerName?: string }).layerName ?? '');
  const key = `${id}|${filter}|${fade}|${cut}`;
  let e = copyExts.get(key);
  if (!e) copyExts.set(key, e = new GroundBakeLayerExtension({ order, filter, fade, cut, near: order === 'town' ? opt.near : undefined }));
  const exts = (p.extensions ?? []).map(x => {
    if (!(x instanceof ParkTreesExtension) || !x.opts.trees || x.opts.fringe) return x;
    let y = treesSwap.get(x);
    if (!y) treesSwap.set(x, y = new ParkTreesExtension({ ...x.opts, bakeDelta: true }));
    return y;
  });
  // cloned as its class's bake subclass (bakeClass), so any later clone keeps it
  const S = bakeClass(l.constructor as LayerClass);
  return (l.clone as (p: object) => Layer).call(Object.create(l, { constructor: { value: S } }), { id: `gb-${id}`, extensions: [...exts, e] });
}

type LayerClass = (new (props: object) => Layer) & { layerName?: string };
const bakeClasses = new Map<LayerClass, LayerClass>();
/** A layer class's bake subclass: its fragColor at location 0 of the bake's targets, and its draw split into the
 *  pass's ranges (drawRanges). */
function bakeClass(C: LayerClass): LayerClass {
  let S = bakeClasses.get(C);
  if (S) return S;
  const Base = C as unknown as new (props: object) => { id: string; state: object; getShaders(...a: unknown[]): { fs?: string }; draw(o: unknown): void };
  class Baked extends Base {
    static layerName = C.layerName;
    getShaders(...a: unknown[]) {
      const sh = super.getShaders(...a) as { fs?: string; defines?: object };
      // the level-of-detail tests (the canopy's crowns, the park paths' fade) see texels, which can be twice the
      // pixel's footprint where a level runs out (reports/ground_bake.md): they draw finer detail than live, and the
      // mips average it
      sh.defines = { ...sh.defines, GB_LOD: gbState.lodScale.toFixed(3) };
      if (sh.fs) {
        const fs = sh.fs.replace(/^(\s*)out vec4 fragColor;/m, '$1layout(location = 0) out vec4 fragColor;');
        if (fs === sh.fs) console.warn(`ground bake: ${this.id} has no fragColor to place`);
        sh.fs = fs;
      }
      return sh;
    }
    draw(o: unknown) {
      const rs = drawRanges.get(this as unknown as Layer);
      const m = (this.state as { topModel?: IndexedModel }).topModel;
      if (!rs || !m?.vertexArray.indexBuffer) { super.draw(o); return; }
      const bytes = m.vertexArray.indexBuffer.indexType === 'uint16' ? 2 : 4;
      try {
        for (let i = 0; i < rs.length; i += 2) {
          m.firstVertex = rs[i] * bytes; m.indexCount = rs[i + 1];
          super.draw(o);
          gbState.stats.draws++;
        }
      } finally { m.firstVertex = 0; m.indexCount = undefined; }
    }
  }
  bakeClasses.set(C, S = Baked as unknown as LayerClass);
  return S;
}

const fvStats = new WeakMap<object, { maxStart: number; minEnd: number }>();
/** Why a layer of the ground's stack must stay live, or null: the tint's ground, or a surface that starts after the
 *  fade window or ends (the bake holds one year's surfaces and the fade window's). Recorded in gbState.live. */
export function staysLive(l: Layer): string | null {
  if (STACK_LIVE.has(l.id)) return 'the land-price tint';
  const fv = (l.props as unknown as { data?: { attributes?: { getFilterValue?: { value?: Float32Array } } } }).data?.attributes?.getFilterValue?.value;
  if (!fv || !(l.props as unknown as { filterRange?: unknown }).filterRange) return null;
  let st = fvStats.get(fv);
  if (!st) {
    let maxStart = -Infinity, minEnd = Infinity;
    for (let i = 0; i + 1 < fv.length; i += 2) { if (fv[i] > maxStart) maxStart = fv[i]; if (fv[i + 1] < minEnd) minEnd = fv[i + 1]; }
    fvStats.set(fv, st = { maxStart, minEnd });
  }
  if (st.maxStart > gbState.wholeYear + 1e-3) return `a surface starts in ${st.maxStart.toFixed(1)}, after the fade window`;
  if (st.minEnd < NO_END) return `a surface ends in ${st.minEnd.toFixed(1)}`;
  return null;
}

// ---- culling: chunks of each layer's index buffer ------------------------------------------------------------------

/** A layer's chunks: index range [i0, i1) and box (scene metres) per chunk, in the index buffer's order. */
interface Chunks { n: number; i0: Uint32Array; i1: Uint32Array; box: Float32Array }
const chunkCache = new WeakMap<object, Chunks | null>();

function chunksOf(l: Layer): Chunks | null {
  const data = (l.props as unknown as { data?: { length: number; startIndices?: Uint32Array; attributes?: Record<string, { value?: ArrayLike<number> }> } }).data;
  const tess = (l.state as { polygonTesselator?: { indexStarts?: ArrayLike<number> } }).polygonTesselator;
  if (!data || !tess || !data.startIndices || !data.attributes?.getPolygon?.value) return null;
  if (chunkCache.has(data)) return chunkCache.get(data)!;
  const n = data.length, vs = data.startIndices, pos = data.attributes.getPolygon.value;
  // each object's first index: the tesselator's, or for a layer handed its indices (parking_mesh.ts) where its
  // triangles begin, found by the first vertex each triangle uses
  let is: ArrayLike<number>;
  const ext = data.attributes.indices?.value;
  if (ext) {
    const s = new Uint32Array(n + 1);
    let r = 0;
    for (let j = 0; j < ext.length; j += 3) {
      const v = Math.min(ext[j], ext[j + 1], ext[j + 2]);
      while (r < n && v >= vs[r + 1]) s[++r] = j;
    }
    while (r < n) s[++r] = ext.length;
    is = s;
  } else {
    if (!tess.indexStarts || tess.indexStarts.length < n + 1) return null;   // not tesselated yet
    is = tess.indexStarts;
  }
  const i0: number[] = [], i1: number[] = [], box: number[] = [];
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, k0 = 0, count = 0;
  const close = (k: number) => {
    if (count && is[k] > is[k0]) { i0.push(is[k0]); i1.push(is[k]); box.push(bx0, by0, bx1, by1); }
    bx0 = by0 = Infinity; bx1 = by1 = -Infinity; k0 = k; count = 0;
  };
  for (let k = 0; k < n; k++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = vs[k]; v < vs[k + 1]; v++) {
      const x = pos[v * 2], y = pos[v * 2 + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x0 > x1) { count++; continue; }   // no vertices, so no indices: it joins the chunk as it is
    const nx0 = Math.min(bx0, x0), ny0 = Math.min(by0, y0), nx1 = Math.max(bx1, x1), ny1 = Math.max(by1, y1);
    if (count && (nx1 - nx0 > CHUNK_M || ny1 - ny0 > CHUNK_M || count >= CHUNK_OBJECTS)) {
      close(k);
      bx0 = x0; by0 = y0; bx1 = x1; by1 = y1;
    } else { bx0 = nx0; by0 = ny0; bx1 = nx1; by1 = ny1; }
    count++;
  }
  close(n);
  const c: Chunks = { n: i0.length, i0: Uint32Array.from(i0), i1: Uint32Array.from(i1), box: Float32Array.from(box) };
  chunkCache.set(data, c);
  return c;
}

/** The index ranges of a layer's chunks that meet a box (scene metres): pairs of (first, count), joined where they
 *  touch and, past MAX_RANGES, across the smallest gaps. Empty when none meets it. */
function rangesIn(c: Chunks, b: number[]): number[] {
  const r: number[] = [];
  for (let k = 0; k < c.n; k++) {
    const o = k * 4;
    if (c.box[o] > b[2] || c.box[o + 2] < b[0] || c.box[o + 1] > b[3] || c.box[o + 3] < b[1]) continue;
    const n = r.length;
    if (n && r[n - 1] === c.i0[k]) r[n - 1] = c.i1[k];
    else r.push(c.i0[k], c.i1[k]);
  }
  while (r.length > MAX_RANGES * 2) {
    let best = 1, gap = Infinity;
    for (let i = 1; i + 1 < r.length; i += 2) if (r[i + 1] - r[i] < gap) { gap = r[i + 1] - r[i]; best = i; }
    r.splice(best, 2);
  }
  for (let i = 0; i < r.length; i += 2) r[i + 1] -= r[i];
  return r;
}

// ---- the ring's fragment -------------------------------------------------------------------------------------------

const lv = Array.from({ length: SLOTS }, (_, i) => `lv${i}`);
const lp = Array.from({ length: SLOTS }, (_, i) => `lp${i}`);
const gbrBlock = /* glsl */ `\
layout(std140) uniform gbrUniforms {
${lv.map(n => `  vec4 ${n};`).join('\n')}
${lp.map(n => `  vec4 ${n};`).join('\n')}
  vec4 upm;      // common units per metre (x, y) and their change with y (x, y)
  vec4 beyond;   // the land beyond the data, rgb
  vec4 cfg;      // N, texels per pixel wanted, finest slot, fade window (1 inside)
  vec4 years;    // first year, fade years, a level forced (debug, -1 none), debug tint
} gbr;
`;
const gbrModule = {
  name: 'gbr', vs: gbrBlock, fs: gbrBlock,
  uniformTypes: { ...Object.fromEntries([...lv, ...lp].map(n => [n, 'vec4<f32>'])), upm: 'vec4<f32>', beyond: 'vec4<f32>', cfg: 'vec4<f32>', years: 'vec4<f32>' },
  getUniforms: (p?: object) => p ?? {},
} as const;

/** In place of the land cover's extension on the ring: the clipmap's colour at the ring's world point. */
export class GroundBakeRingExtension extends LookExtension {
  static extensionName = 'GroundBakeRingExtension';
  getShaders(this: Layer): object {
    return {
      modules: [lookModule, gbrModule],
      inject: {
        'vs:#decl': 'out vec2 lc_world;',
        'vs:#main-end': '  lc_world = positions.xy;\n',
        'fs:#decl': /* glsl */ `in vec2 lc_world;
uniform highp sampler2DArray gb_B;
uniform highp sampler2DArray gb_P;
uniform highp sampler2DArray gb_D;
uniform highp sampler2DArray gb_A;
uniform highp sampler2DArray gb_C;
// level k: its centre (common units about the origin), texel (common units), and texture layer + 1 (0: no bake)
vec4 gb_lv(int k) {
${lv.map((n, i) => `  if (k == ${i}) return gbr.${n};`).join('\n')}
  return vec4(0.0);
}
// level k's phase: where its window's south-west corner lies in its texture (a share of the texture)
vec4 gb_lp(int k) {
${lp.map((n, i) => `  if (k == ${i}) return gbr.${n};`).join('\n')}
  return vec4(0.0);
}
float gb_k(float s, float form, float y) {
  return form > 0.5 ? clamp((y - s) / gbr.years.y, 0.0, 1.0) : smoothstep(s, s + gbr.years.y, y);
}
// the 3D trees' band at a ground point (look/trees_hide.ts trees_hide, without its mask and year, which D holds)
float gb_band(vec2 w) {
  if (look.trees.w <= 0.0) return 0.0;
  float d = length(vec3(w - look.trees.xy, look.trees.z));
  return 1.0 - smoothstep(look.trees.w * ${TREE_FADE_INNER.toFixed(2)}, look.trees.w, d);
}
// level k's colour at co; a: its cover, cov: the share the overlays hide (P's alpha)
vec3 gb_read(int k, vec2 co, vec2 cdx, vec2 cdy, float band, out float a, out float cov, out vec3 dbg) {
  vec4 L = gb_lv(k), Q = gb_lp(k);
  float N = gbr.cfg.x;
  float layer = L.w - 1.0;
  vec2 uv = (co - L.xy) / (N * L.z) + 0.5 + Q.xy;
  vec2 gx = cdx / (N * L.z), gy = cdy / (N * L.z);
  vec4 b = textureGrad(gb_B, vec3(uv, layer), gx, gy);
  vec4 p = textureGrad(gb_P, vec3(uv, layer), gx, gy);
  vec3 c = b.rgb;
  a = b.a; cov = p.a; dbg = vec3(1.0, 0.0, 1.0);
  if (gbr.cfg.w > 0.5) {
    vec3 ca = textureGrad(gb_A, vec3(uv, layer), gx, gy).rgb;
    vec4 cd = texelFetch(gb_C, ivec3(ivec2(mod(floor(uv * N), N)), int(layer + 0.5)), 0);
    float s = 1600.0 + (cd.r * 255.0 * 256.0 + cd.g * 255.0) / 100.0;
    float k1 = gb_k(s, cd.b, gbr.years.x), kk = gb_k(s, cd.b, look.year);
    float w = 1.0 - k1 < 1e-3 ? 1.0 : clamp((kk - k1) / (1.0 - k1), 0.0, 1.0);
    c = mix(ca, c, w);
    dbg = gbr.years.w > 2.5 ? ca : vec3(w, k1, cd.b);
  }
  // explicit gradients: a read inside the branch is defined
  if (band > 0.0) c -= band * (textureGrad(gb_D, vec3(uv, layer), gx, gy).rgb * 2.0 - 1.0);
  return max(c - look.farShade * p.rgb, vec3(0.0));
}
`,
        'fs:#main-end': /* glsl */ `  {
    // the point in deck.gl's common units about the origin (project_offset_), where the levels are square
    vec2 co = lc_world * (gbr.upm.xy + gbr.upm.zw * lc_world.y);
    vec2 cdx = dFdx(co), cdy = dFdy(co);
    float fp = max(length(cdx), length(cdy));
    float N = gbr.cfg.x;
    int k0 = int(gbr.cfg.z);
    // the coarsest level still sharp enough (texel, lv.z in common units, times texels a pixel no larger than the
    // footprint), but none finer than the view's finest; then out from it to the first that holds the point
    int k = k0;
    for (int i = 0; i < ${SLOTS}; i++) {
      vec4 L = gb_lv(k);
      if (k >= ${SLOTS - 1}) break;
      vec4 L1 = gb_lv(k + 1);
      bool nextFine = L1.w > 0.5 && L1.z * gbr.cfg.y <= fp;
      bool inside = L.w > 0.5 && all(lessThan(abs(co - L.xy), vec2((0.5 * N - 33.0) * L.z)));
      if (inside && !nextFine) break;
      k++;
    }
    if (gbr.years.z > -0.5) k = int(gbr.years.z);
    float band = gb_band(lc_world);
    vec4 L = gb_lv(k);
    vec2 ul = (co - L.xy) / (N * L.z) + 0.5;
    vec3 c, dbg = vec3(1.0, 0.0, 1.0);
    float a, cov = 0.0;
    if (L.w < 0.5 || any(lessThan(ul, vec2(0.0))) || any(greaterThan(ul, vec2(1.0)))) { c = gbr.beyond.rgb; a = 1.0; }
    else {
      c = gb_read(k, co, cdx, cdy, band, a, cov, dbg);
      // the last 32 texels of a level ease into the next one out
      float edge = max(abs(ul.x - 0.5), abs(ul.y - 0.5)) * N;
      vec4 L1 = k < ${SLOTS - 1} ? gb_lv(k + 1) : vec4(0.0);
      float t = L1.w > 0.5 ? smoothstep(0.5 * N - 65.0, 0.5 * N - 33.0, edge) : 0.0;
      if (t > 0.0) {
        float a1, cov1;
        vec3 dbg1;
        vec3 c1 = gb_read(k + 1, co, cdx, cdy, band, a1, cov1, dbg1);
        c = mix(c, c1, t); a = mix(a, a1, t); cov = mix(cov, cov1, t);
      }
    }
    fragColor = vec4(mix(gbr.beyond.rgb, c, a), 1.0);
#ifdef TG_OPEN
    tg_open = 1.0 - cov;
#endif
    if (gbr.years.w > 1.5) fragColor.rgb = dbg;
    else if (gbr.years.w > 0.5) fragColor.rgb = mix(fragColor.rgb, 0.5 + 0.5 * cos(6.2832 * (float(k) / 6.0 + vec3(0.0, 0.33, 0.67))), 0.45);
  }
`,
      },
    };
  }
  draw(this: Layer): void {
    LookExtension.prototype.draw.call(this);
    const n = gbState.N, up = gbState.upm, up2 = gbState.upm2;
    const props: Record<string, number[]> = {
      upm: [up[0], up[1], up2[0], up2[1]], beyond: [...gbState.beyond, 1],
      cfg: [n, gbState.texPerPx, gbState.sMin, gbState.window ? 1 : 0], years: [gbState.firstYear, gbState.fade, gbState.debugLevel, gbState.debugTint],
    };
    gbState.slots.forEach((s, i) => {
      const li = i - gbState.alloc.s0;
      props[`lv${i}`] = [s.centre[0], s.centre[1], slotTexel(i) * up[0], s.valid && li >= 0 ? li + 1 : 0];
      props[`lp${i}`] = [s.phase[0] / n, s.phase[1] / n, 0, 0];
    });
    (this as unknown as { setShaderModuleProps(p: object): void }).setShaderModuleProps({ gbr: props });
    const tx = textures;
    if (!tx) return;
    for (const m of this.getModels()) m.setBindings({ gb_B: tx.B as never, gb_P: tx.P as never, gb_D: tx.D as never,
      gb_A: (tx.A ?? tx.B) as never, gb_C: (tx.C ?? tx.B) as never });
  }
}

// ---- the textures --------------------------------------------------------------------------------------------------

type Tex = { destroy(): void; createView(p: object): object; handle: WebGLTexture };
type Fb = { destroy(): void; handle: WebGLFramebuffer };
type Device = { createTexture(p: object): Tex; createFramebuffer(p: object): Fb; gl: WebGL2RenderingContext };
let textures: { B: Tex; P: Tex; D: Tex; A: Tex | null; C: Tex | null } | null = null;
const fbs = new Map<string, Fb>();
let pass: LayersPass | null = null;

const mipCount = () => gbState.mip ? Math.log2(gbState.N) + 1 : 1;
function arrayTexture(device: Device, mip: boolean): Tex {
  const n = gbState.N;
  return device.createTexture({
    dimension: '2d-array', format: 'rgba8unorm', width: n, height: n, depth: gbState.alloc.depth,
    mipLevels: mip ? Math.log2(n) + 1 : 1,
    // repeat: a level's texture is addressed toroidally (its phase)
    sampler: { minFilter: 'linear', magFilter: 'linear', mipmapFilter: mip ? 'linear' : 'none', addressModeU: 'repeat', addressModeV: 'repeat',
      ...(mip && gbState.aniso > 1 ? { maxAnisotropy: gbState.aniso } : {}) },
  });
}
const layerBytes = (mip: boolean) => gbState.N * gbState.N * 4 * (mip ? 4 / 3 : 1);
function countBytes(): void {
  const d = gbState.alloc.depth;
  gbState.stats.bytes = d * (layerBytes(gbState.mip) * 3 + (textures?.A ? layerBytes(gbState.mip) + layerBytes(false) : 0));
}

function dropFbs(prefix?: string): void {
  for (const [k, fb] of fbs) if (!prefix || k.startsWith(prefix)) { fb.destroy(); fbs.delete(k); }
}
/** Give slots s0 to 12 their texture layers, the bakes lost. */
function allocate(device: Device, s0: number): void {
  dropFbs();
  if (textures) for (const t of [textures.B, textures.P, textures.D, textures.A, textures.C]) t?.destroy();
  gbState.alloc = { s0, depth: SLOTS - s0 };
  textures = { B: arrayTexture(device, gbState.mip), P: arrayTexture(device, gbState.mip), D: arrayTexture(device, gbState.mip), A: null, C: null };
  for (const sl of gbState.slots) { sl.key = ''; sl.valid = false; }
  gbState.stats.allocs++;
}

/** The framebuffer of slot s's texture layer: 'M', the one pass's targets (B, P, D, and C in the fade window); 'A'. */
function fbFor(device: Device, which: 'M' | 'A' | 'B' | 'P' | 'D' | 'C', s: number): Fb {
  const li = s - gbState.alloc.s0;
  const win = !!textures!.C;
  const key = `${which}${li}${which === 'M' ? win : ''}`;
  let fb = fbs.get(key);
  if (!fb) {
    const view = (t: Tex) => t.createView({ baseArrayLayer: li, arrayLayerCount: 1, baseMipLevel: 0, mipLevelCount: 1, dimension: '2d' });
    const tx = textures!;
    const list = which === 'M' ? [tx.B, tx.P, tx.D, ...(win ? [tx.C!] : [])] : [tx[which]!];
    fbs.set(key, fb = device.createFramebuffer({ width: gbState.N, height: gbState.N, colorAttachments: list.map(view) }));
  }
  return fb;
}

/** Scene metres to deck.gl's common units about the origin (project_offset_). */
export function toCommon(m: [number, number]): [number, number] {
  const k = (i: number) => gbState.upm[i] + gbState.upm2[i] * m[1];
  return [m[0] * k(0), m[1] * k(1)];
}
/** Common units about the origin to scene metres (toCommon's inverse). */
function toMetres(c: [number, number]): [number, number] {
  let y = c[1] / gbState.upm[1];
  for (let i = 0; i < 3; i++) y = c[1] / (gbState.upm[1] + gbState.upm2[1] * y);
  return [c[0] / (gbState.upm[0] + gbState.upm2[0] * y), y];
}

/** Set once the scene is in: the origin and the years (docs/ground_bake.md 3.2). */
export function initGroundBake(origin: [number, number], firstYear: number, wholeYear: number, beyond: number[]): void {
  gbState.origin = origin;
  const ds = getDistanceScales({ longitude: origin[0], latitude: origin[1], highPrecision: true }) as { unitsPerMeter: number[]; unitsPerMeter2: number[] };
  gbState.upm = [ds.unitsPerMeter[0], ds.unitsPerMeter[1]];
  gbState.upm2 = [ds.unitsPerMeter2[0], ds.unitsPerMeter2[1]];
  gbState.firstYear = firstYear; gbState.wholeYear = Math.max(firstYear, wholeYear);
  gbState.beyond = beyond.slice(0, 3).map(c => c / 255);
}

export interface BakeView { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number; height: number }

function viewportFor(centre: [number, number], texelM: number): WebMercatorViewport {
  const o = lngLatToWorld(gbState.origin) as number[];
  const [lng, lat] = worldToLngLat([o[0] + centre[0], o[1] + centre[1]]) as number[];
  // one texel is texelM metres at the origin: 2^zoom common-to-pixel scale
  const zoom = Math.log2(1 / (texelM * gbState.upm[0]));
  return new WebMercatorViewport({ width: gbState.N, height: gbState.N, longitude: lng, latitude: lat, zoom, pitch: 0, bearing: 0 });
}

let cutYears: number[] | null = null;
/** The distinct years of the terrain's dated cuts (year - 1600), once. */
function cutYearsOf(): number[] {
  if (cutYears) return cutYears;
  const ct = cutTexturesForBake();
  if (!ct) return [];
  return cutYears = packOf(ct.d).cutYears;
}

/** A part of a level to draw: its texture's rectangle [x, y, w, h], the image's shift in texels (its phase, less N
 *  where the part wraps), and its world box in common units. */
interface Piece { rect: [number, number, number, number]; shift: [number, number]; box: [number, number, number, number] }

/** The pieces of the window's rectangle [vx0, vx1) x [vy0, vy1) (its texels from the south-west corner) in a texture
 *  of phase p: one to four, split where the texture wraps. */
function piecesOf(vx: [number, number], vy: [number, number], p: [number, number], centre: [number, number], t: number): Piece[] {
  const N = gbState.N;
  const split = (a: number, b: number, q: number): [number, number, number][] => {   // [texture start, end, shift]
    if (b + q <= N) return [[a + q, b + q, q]];
    if (a + q >= N) return [[a + q - N, b + q - N, q - N]];
    return [[a + q, N, q], [0, b + q - N, q - N]];
  };
  const out: Piece[] = [];
  for (const [x0, x1, sx] of split(vx[0], vx[1], p[0])) for (const [y0, y1, sy] of split(vy[0], vy[1], p[1])) {
    const wx0 = centre[0] + (x0 - sx - N / 2) * t, wy0 = centre[1] + (y0 - sy - N / 2) * t;
    out.push({ rect: [x0, y0, x1 - x0, y1 - y0], shift: [sx, sy], box: [wx0, wy0, wx0 + (x1 - x0) * t, wy0 + (y1 - y0) * t] });
  }
  return out;
}

/** Called before each draw (main.ts, onBeforeRender): bake the levels the view needs that are out of date. */
export function updateGroundBake(deck: Deck<never>, view: BakeView, illustrative: boolean): void {
  const lm = (deck as unknown as { layerManager: { getLayers(): Layer[] } | null }).layerManager;
  const layers = lm?.getLayers().filter(l => l.id.startsWith('gb-')) ?? [];
  if (!layers.length) return;
  const device = (layers[0].context as unknown as { device: Device }).device;
  const year = lookState.year;
  gbState.clockYear = year;
  const win = year < gbState.wholeYear - 1e-6;
  const mpp = 40075016.7 * Math.cos(view.latitude * Math.PI / 180) / (512 * 2 ** view.zoom);
  const sMin = Math.max(0, Math.min(SLOTS - 1, Math.floor(Math.log2(0.5 * mpp / 5)) - SLOT_J0));
  gbState.sMin = sMin;
  // the slots in use, and one finer (a zoom in); fewer once the view is three slots coarser
  if (!textures || sMin < gbState.alloc.s0 || sMin >= gbState.alloc.s0 + 3) allocate(device, Math.max(0, sMin - 1));
  pass ??= new LayersPass(device as never, { id: 'ground-bake' });
  if (win && !textures!.A) { textures!.A = arrayTexture(device, gbState.mip); textures!.C = arrayTexture(device, false); dropFbs('M'); }
  if (!win && textures!.A) { textures!.A.destroy(); textures!.C?.destroy(); textures!.A = textures!.C = null; dropFbs('M'); dropFbs('A'); }
  gbState.window = win;
  countBytes();
  const cutEpoch = cutYearsOf().filter(y => y + 1600 <= year).length;
  const content = `${illustrative}|${win}|${gbState.dataGen}|${cutEpoch}|${terrainState.on}`;

  // the levels' centre: between the target and the ground under the camera (deck.gl's camera is 1.5 screen heights out)
  const o = lngLatToWorld(gbState.origin) as number[];
  const f = lngLatToWorld([view.longitude, view.latitude]) as number[];
  const back = gbState.bias * 1.5 * view.height * (1 / 2 ** view.zoom) * Math.sin(view.pitch * Math.PI / 180);
  const b = view.bearing * Math.PI / 180;
  const cx = f[0] - o[0] - back * Math.sin(b), cy = f[1] - o[1] - back * Math.cos(b);

  const t0 = performance.now();
  let moves = gbState.budget, baked = 0;
  const N = gbState.N;
  for (let s = sMin; s < SLOTS; s++) {
    const t = slotTexel(s) * gbState.upm[0];
    const S = SNAP_TEXELS * t;
    const centre: [number, number] = [Math.round(cx / S) * S, Math.round(cy / S) * S];
    const slot = gbState.slots[s];
    if (slot.valid && slot.key === content) {
      if (slot.centre[0] === centre[0] && slot.centre[1] === centre[1]) continue;
      if (moves-- <= 0) continue;   // it waits; the ring reads it where it still reaches, else the next level out
      const dx = Math.round((centre[0] - slot.centre[0]) / t), dy = Math.round((centre[1] - slot.centre[1]) / t);
      if (gbState.strips && Math.abs(dx) < N && Math.abs(dy) < N) {
        // the strips the move uncovers, in the new window's texels
        const p: [number, number] = [((slot.phase[0] + dx) % N + N) % N, ((slot.phase[1] + dy) % N + N) % N];
        const cols: [number, number] = dx > 0 ? [N - dx, N] : [0, -dx];
        const pieces = [
          ...(dx ? piecesOf(cols, [0, N], p, centre, t) : []),
          ...(dy ? piecesOf(dx > 0 ? [0, N - dx] : dx < 0 ? [-dx, N] : [0, N], dy > 0 ? [N - dy, N] : [0, -dy], p, centre, t) : []),
        ];
        bakePieces(device, layers, s, centre, pieces, win);
        slot.centre = centre; slot.phase = p;
        gbState.stats.moves++;
        baked++;
        continue;
      }
    }
    // the whole level, its phase reset
    bakePieces(device, layers, s, centre, piecesOf([0, N], [0, N], [0, 0], centre, t), win);
    slot.key = content; slot.centre = centre; slot.phase = [0, 0]; slot.valid = true;
    baked++;
  }
  // levels finer than the view needs keep their bakes but are not read (sMin)
  if (baked) { gbState.stats.bakes++; gbState.stats.levelsBaked += baked; gbState.stats.lastMs = performance.now() - t0; }
}

/** Draw pieces of slot s (its window centred on `centre`): the one pass's targets, then A in the fade window, then the
 *  pieces' mipmaps. `layers` the `gb-` copies in the page's order. */
function bakePieces(device: Device, layers: Layer[], s: number, centre: [number, number], pieces: Piece[], win: boolean,
  opt: { mips?: boolean; only?: 'M' | 'A' } = {}): void {
  const texelM = slotTexel(s), t = texelM * gbState.upm[0];
  const canvasContext = { cssToDeviceRatio: () => 1, getDrawingBufferSize: () => [gbState.N, gbState.N], getCurrentFramebuffer: () => null };
  const keep = { year: lookState.year, farShade: lookState.farShade, noHaze: lookState.noHaze, trees: lookState.trees };
  const passes: ['M' | 'A', number][] = [['M', gbState.wholeYear]];
  if (win) passes.push(['A', gbState.firstYear]);
  gbState.baking = true;
  // the targets rely on deck.gl's blending (alpha 0 leaves a target as it was), which the page's last draw may have
  // left otherwise: set it, and put it back after
  const gl = device.gl, blendWas = blendState(gl);
  gl.enable(gl.BLEND);
  gl.blendEquationSeparate(gl.FUNC_ADD, gl.FUNC_ADD);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  try {
    for (const pc of pieces) {
      // each layer's chunks that meet the piece, two texels out
      const m0 = toMetres([pc.box[0] - 2 * t, pc.box[1] - 2 * t]), m1 = toMetres([pc.box[2] + 2 * t, pc.box[3] + 2 * t]);
      const mb = [Math.min(m0[0], m1[0]), m0[1], Math.max(m0[0], m1[0]), m1[1]];
      const list: Layer[] = [];
      for (const l of layers) {
        const c = gbState.cull ? chunksOf(l) : null;
        if (!c) { drawRanges.delete(l); list.push(l); continue; }
        const r = rangesIn(c, mb);
        if (!r.length) continue;
        drawRanges.set(l, r);
        list.push(l);
      }
      const vp = viewportFor([centre[0] - pc.shift[0] * t, centre[1] - pc.shift[1] * t], texelM);
      for (const [which, y] of passes) {
        if (opt.only && opt.only !== which) continue;
        const fb = fbFor(device, which, s);
        // luma.gl caches the GL state and skips a call that sets what its cache holds; its cache starts at its own
        // defaults (a 1024 square scissor box), not the context's (the canvas's first size), so a pass's scissor of a
        // whole 1024 level would be skipped: set another box first, so luma.gl's own call goes through
        setScissor(device.gl, [0, 0, 1, 1]);
        clearRect(device.gl, fb, pc.rect, which === 'M' ? [[0, 0, 0, 0], [0, 0, 0, 0], [0.5, 0.5, 0.5, 0], [0, 0, 0, 0]].slice(0, win ? 4 : 3) : [[0, 0, 0, 0]]);
        // the trees' band whole everywhere, so the parks' bakeDelta reads its mask and year alone (trees_hide)
        lookState.year = y; lookState.farShade = 0; lookState.noHaze = true; lookState.trees = [0, 0, 0, 1e9];
        pass!.render({ target: fb as never, layers: list, viewports: [vp], views: {}, onViewportActive: () => {},
          effects: [], pass: 'ground-bake', clearCanvas: false, canvasContext: canvasContext as never, scissorRect: pc.rect } as never);
      }
      gbState.stats.pieces++;
    }
  } finally {
    gbState.baking = false;
    setBlendState(gl, blendWas);
    for (const l of layers) drawRanges.delete(l);
    lookState.year = keep.year; lookState.farShade = keep.farShade; lookState.noHaze = keep.noHaze; lookState.trees = keep.trees;
  }
  if (gbState.mip && opt.mips !== false) {
    const tx = textures!;
    const list = [tx.B, tx.P, tx.D, ...(win && tx.A ? [tx.A] : [])];
    for (const pc of pieces) mipRegion(device.gl, list, s - gbState.alloc.s0, pc.rect);
  }
}

type BlendState = [boolean, number, number, number, number, number, number];
function blendState(gl: WebGL2RenderingContext): BlendState {
  return [gl.isEnabled(gl.BLEND), ...[gl.BLEND_EQUATION_RGB, gl.BLEND_EQUATION_ALPHA, gl.BLEND_SRC_RGB, gl.BLEND_DST_RGB,
    gl.BLEND_SRC_ALPHA, gl.BLEND_DST_ALPHA].map(k => gl.getParameter(k) as number)] as BlendState;
}
function setBlendState(gl: WebGL2RenderingContext, b: BlendState): void {
  if (b[0]) gl.enable(gl.BLEND); else gl.disable(gl.BLEND);
  gl.blendEquationSeparate(b[1], b[2]);
  gl.blendFuncSeparate(b[3], b[4], b[5], b[6]);
}

/** gl.scissor through luma.gl's state cache: by way of another box, so the box is set whatever the cache holds. */
function setScissor(gl: WebGL2RenderingContext, r: ArrayLike<number>): void {
  gl.scissor(r[0], r[1], r[2] + 1, r[3]);
  gl.scissor(r[0], r[1], r[2], r[3]);
}

/** Clear a rectangle of a framebuffer's attachments, each to its value (WebGL's scissored clearBufferfv). */
function clearRect(gl: WebGL2RenderingContext, fb: Fb, r: number[], values: number[][]): void {
  const prev = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), sc = gl.isEnabled(gl.SCISSOR_TEST), box = gl.getParameter(gl.SCISSOR_BOX);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb.handle);
  gl.enable(gl.SCISSOR_TEST);
  setScissor(gl, r);
  const mask = gl.getParameter(gl.COLOR_WRITEMASK);
  gl.colorMask(true, true, true, true);
  // clearBufferfv's index is the draw buffer's, and a new framebuffer draws to its first attachment only until
  // luma.gl's pass sets them (the framebuffer keeps them)
  gl.drawBuffers(values.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  values.forEach((v, i) => gl.clearBufferfv(gl.COLOR, i, v));
  gl.colorMask(mask[0], mask[1], mask[2], mask[3]);
  setScissor(gl, box);
  if (!sc) gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prev);
}

// ---- the strips' mipmaps -------------------------------------------------------------------------------------------

/** A 2 x 2 box filter from level m - 1 into level m, for up to four textures at once; the source's levels are
 *  narrowed to m - 1 while it draws, so reading it and writing its next level is no feedback loop. */
interface MipProgram { prog: WebGLProgram; layer: WebGLUniformLocation | null }
const mipPrograms = new Map<number, MipProgram>();
let mipGl: { vao: WebGLVertexArrayObject; fb: WebGLFramebuffer } | null = null;
function mipProgram(gl: WebGL2RenderingContext, n: number): MipProgram {
  let p = mipPrograms.get(n);
  if (p) return p;
  const vs = `#version 300 es
void main() { vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const ks = Array.from({ length: n }, (_, k) => k);
  const fs = `#version 300 es
precision highp float;
precision highp sampler2DArray;
uniform int gbm_layer;
${ks.map(k => `uniform sampler2DArray gbm_s${k};\nlayout(location = ${k}) out vec4 gbm_o${k};`).join('\n')}
vec4 box(sampler2DArray s, ivec2 p) {
  return 0.25 * (texelFetch(s, ivec3(p, gbm_layer), 0) + texelFetch(s, ivec3(p + ivec2(1, 0), gbm_layer), 0)
    + texelFetch(s, ivec3(p + ivec2(0, 1), gbm_layer), 0) + texelFetch(s, ivec3(p + ivec2(1, 1), gbm_layer), 0));
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
${ks.map(k => `  gbm_o${k} = box(gbm_s${k}, p);`).join('\n')}
}`;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`ground bake mip shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`ground bake mip program: ${gl.getProgramInfoLog(prog)}`);
  const prev = gl.getParameter(gl.CURRENT_PROGRAM);
  gl.useProgram(prog);
  ks.forEach(k => gl.uniform1i(gl.getUniformLocation(prog, `gbm_s${k}`), k));
  gl.useProgram(prev);
  mipPrograms.set(n, p = { prog, layer: gl.getUniformLocation(prog, 'gbm_layer') });
  return p;
}

/** Redraw the mip levels of layer `li` of each texture over the base level's rectangle r (x, y, w, h). */
function mipRegion(gl: WebGL2RenderingContext, texs: Tex[], li: number, r: number[]): void {
  const n = texs.length, levels = mipCount();
  if (levels < 2) return;
  const p = mipProgram(gl, n);
  mipGl ??= { vao: gl.createVertexArray()!, fb: gl.createFramebuffer()! };
  // the state this changes, put back after
  const A = gl.TEXTURE_2D_ARRAY;
  const prev = {
    draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING), read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),
    prog: gl.getParameter(gl.CURRENT_PROGRAM), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING), unit: gl.getParameter(gl.ACTIVE_TEXTURE),
    viewport: gl.getParameter(gl.VIEWPORT), mask: gl.getParameter(gl.COLOR_WRITEMASK),
    caps: [gl.BLEND, gl.DEPTH_TEST, gl.SCISSOR_TEST, gl.CULL_FACE, gl.STENCIL_TEST, gl.RASTERIZER_DISCARD].map(c => [c, gl.isEnabled(c)] as const),
    units: [] as [WebGLTexture | null, WebGLSampler | null][],
  };
  for (let k = 0; k < n; k++) {
    gl.activeTexture(gl.TEXTURE0 + k);
    prev.units.push([gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY), gl.getParameter(gl.SAMPLER_BINDING)]);
    gl.bindTexture(A, texs[k].handle);
    gl.bindSampler(k, null);
  }
  for (const [c] of prev.caps) gl.disable(c);
  gl.colorMask(true, true, true, true);
  gl.useProgram(p.prog);
  gl.uniform1i(p.layer, li);
  gl.bindVertexArray(mipGl.vao);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, mipGl.fb);
  gl.drawBuffers(Array.from({ length: n }, (_, k) => gl.COLOR_ATTACHMENT0 + k));
  try {
    for (let m = 1; m < levels; m++) {
      const x0 = r[0] >> m, y0 = r[1] >> m, x1 = Math.ceil((r[0] + r[2]) / 2 ** m), y1 = Math.ceil((r[1] + r[3]) / 2 ** m);
      for (let k = 0; k < n; k++) {
        gl.activeTexture(gl.TEXTURE0 + k);
        gl.texParameteri(A, gl.TEXTURE_BASE_LEVEL, m - 1);
        gl.texParameteri(A, gl.TEXTURE_MAX_LEVEL, m - 1);
        gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, texs[k].handle, m, li);
      }
      gl.viewport(x0, y0, x1 - x0 + 1, y1 - y0);   // by way of another box, as setScissor
      gl.viewport(x0, y0, x1 - x0, y1 - y0);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  } finally {
    for (let k = 0; k < n; k++) {
      gl.activeTexture(gl.TEXTURE0 + k);
      gl.texParameteri(A, gl.TEXTURE_BASE_LEVEL, 0);
      gl.texParameteri(A, gl.TEXTURE_MAX_LEVEL, levels - 1);
      gl.framebufferTextureLayer(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + k, null, 0, 0);
      gl.bindTexture(A, prev.units[k][0]);
      gl.bindSampler(k, prev.units[k][1]);
    }
    gl.activeTexture(prev.unit);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prev.draw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev.read);
    gl.bindVertexArray(prev.vao);
    gl.useProgram(prev.prog);
    gl.viewport(prev.viewport[0], prev.viewport[1], prev.viewport[2], prev.viewport[3]);
    gl.colorMask(prev.mask[0], prev.mask[1], prev.mask[2], prev.mask[3]);
    for (const [c, on] of prev.caps) if (on) gl.enable(c);
  }
}

// ---- measurement hooks (render/ground_bake_probe.mjs) --------------------------------------------------------------

/** GPU ms of `fn`, from a timer query read back over the next frames; null without the extension. */
async function gpuMs(gl: WebGL2RenderingContext, fn: () => void): Promise<number | null> {
  const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  if (!ext) return null;
  const q = gl.createQuery()!;
  gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
  fn();
  gl.endQuery(ext.TIME_ELAPSED_EXT);
  for (let i = 0; i < 200; i++) {
    await new Promise(r => requestAnimationFrame(r));
    if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      return disjoint ? null : ns / 1e6;
    }
  }
  return null;
}

/** Time slot `s` at its present centre, `reps` times each: the whole level (its targets, then its mipmaps), a strip of
 *  `stripTexels` by N at its east edge as a move draws it (then its mipmaps), and each layer alone, whole and as the
 *  strip. Draws what the level already holds, so it leaves the bake as it was. */
export async function timeBake(deck: Deck<never>, s: number, reps = 5, stripTexels = 64): Promise<object> {
  const lm = (deck as unknown as { layerManager: { getLayers(): Layer[] } | null }).layerManager;
  const layers = lm?.getLayers().filter(l => l.id.startsWith('gb-')) ?? [];
  const slot = gbState.slots[s];
  if (!layers.length || !textures || !slot.valid || s < gbState.alloc.s0) return { error: 'no bake' };
  const device = (layers[0].context as unknown as { device: Device }).device;
  const gl = device.gl, N = gbState.N, t = slotTexel(s) * gbState.upm[0];
  const whole = piecesOf([0, N], [0, N], slot.phase, slot.centre, t);
  const strip = piecesOf([N - stripTexels, N], [0, N], slot.phase, slot.centre, t);
  const out: Record<string, number[]> = { whole: [], mips: [], strip: [], stripMips: [] };
  const win = gbState.window;
  const tx = textures;
  const mipList = [tx.B, tx.P, tx.D, ...(win && tx.A ? [tx.A] : [])];
  const draws0 = gbState.stats.draws;
  for (let r = 0; r < reps; r++) {
    const push = (k: string, v: number | null) => { if (v !== null) (out[k] ??= []).push(v); };
    push('whole', await gpuMs(gl, () => bakePieces(device, layers, s, slot.centre, whole, win, { mips: false })));
    push('mips', await gpuMs(gl, () => { for (const pc of whole) mipRegion(gl, mipList, s - gbState.alloc.s0, pc.rect); }));
    push('strip', await gpuMs(gl, () => bakePieces(device, layers, s, slot.centre, strip, win, { mips: false })));
    push('stripMips', await gpuMs(gl, () => { for (const pc of strip) mipRegion(gl, mipList, s - gbState.alloc.s0, pc.rect); }));
    for (const l of layers) {
      push(`L:${l.id}`, await gpuMs(gl, () => bakePieces(device, [l], s, slot.centre, whole, win, { mips: false })));
      push(`S:${l.id}`, await gpuMs(gl, () => bakePieces(device, [l], s, slot.centre, strip, win, { mips: false })));
    }
  }
  const med = (a: number[]) => a.length ? [...a].sort((x, z) => x - z)[a.length >> 1] : NaN;
  return { slot: s, texelM: slotTexel(s), N, window: win, median: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, med(v)])), runs: out,
    draws: (gbState.stats.draws - draws0) / reps, bytes: gbState.stats.bytes, sMin: gbState.sMin, cull: gbState.cull };
}

/** Debug: one level of one target as RGBA bytes (bottom row first), its window's south-west corner first (the phase
 *  undone), for render/ground_bake_probe.mjs. */
export function dumpSlot(deck: Deck<never>, s: number, t: 'A' | 'B' | 'P' | 'D' | 'C'): { width: number; data: number[] } | null {
  const lm = (deck as unknown as { layerManager: { getLayers(): Layer[] } | null }).layerManager;
  const l = lm?.getLayers().find(x => x.id.startsWith('gb-'));
  if (!l || !textures?.[t] || s < gbState.alloc.s0) return null;
  const device = l.context.device as unknown as Device & { readPixelsToArrayWebGL(fb: unknown): Uint8Array };
  const px = device.readPixelsToArrayWebGL(fbFor(device, t, s));
  const N = gbState.N, [p0, p1] = gbState.slots[s].phase, out = new Array<number>(N * N * 4);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const src = (((y + p1) % N) * N + (x + p0) % N) * 4, dst = (y * N + x) * 4;
    for (let k = 0; k < 4; k++) out[dst + k] = px[src + k];
  }
  return { width: N, data: out };
}
