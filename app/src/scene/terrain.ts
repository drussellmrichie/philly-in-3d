/**
 * Terrain (prototype, docs/terrain.md): the ground's height, dated, under every layer.
 *
 * One height field over the scene (pipeline/terrain.py): per 5 m cell, today's ground (USGS 3DEP bare earth) and,
 * where made ground has a date (a trench, an embankment, shore fill), the year it took today's height and the ground
 * before. The scene year picks between them in the vertex shader, so a trench is level ground until its year.
 *
 * Every layer is lifted in deck.gl's `DECKGL_FILTER_GL_POSITION` hook, the place deck.gl's own TerrainExtension uses:
 * - drape: each vertex takes the ground under it (roads, rail, water, parks, town ground, labels, trees, traffic);
 * - base: each building takes one base, the lowest ground under its footprint in the year it was built, as a
 *   per-vertex attribute (`tgBase`); the look's building shaders add it where they set the position themselves;
 * - ring: the ground itself, drawn as nested square rings of a regular grid around the camera's target, each twice as
 *   coarse as the one inside it (a geometry clipmap). Each ring snaps to its own lattice (RING_SNAP), so the finest
 *   ring always surrounds the target; a coarse ring's hole follows the finer ring by dropping a band of its cells
 *   (ringMesh). The rings' vertices are grid indices; the shader places them from per-ring uniforms, so moving the
 *   camera uploads nothing.
 * Overlays test depth against the ground with a bias of TG_BIAS_M toward the camera, so a hill hides what is behind it
 * and a road is not lost where the ground mesh between two of its vertices runs a little above it.
 */
import type { Range, TiledData } from './tiles';
import { basesOf, cellG, cellR, liftOf, packOf, readerAt, type TerrainData } from './ground_read';
import { BitmapLayer, PathLayer, SolidPolygonLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM, LayerExtension, type Layer, type UpdateParameters } from '@deck.gl/core';
import { Buffer } from '@luma.gl/core';
import { Model } from '@luma.gl/engine';
import { HazeExtension, lookModule, lookState } from './look/uniforms';
import { farPaint, farPaintExt } from './far_paint';
import { SHADOW_MAX_M, SUN_DIRECTION } from './palette';
import { copyOf, sameLayer, type Copies } from './same_layers';
import { letGo } from '../let_go';
import { dropPixels, sharedAttr, toGpu, type BinAttr as GpuAttr } from './gpu_data';
import type { LayerData } from '../load';
import { CUT_BLOCK, cutMask, packedAt, packGrid, type CutMask, type PackedGrid, type TakeRows } from './terrain_data';
import type { Route, TrafficGround } from './traffic';
import { drawRing, restCut, RING_BLOCK, ringBlockStarts } from './rest_cut';

export { type TerrainData } from './ground_read';

export const TG_BIAS_M = 2.0;          // # heuristic: overlays are drawn this far toward the camera for the depth test only
export const TG_SOLID_BIAS_M = 0.5;    // # heuristic: a solid object's (the street's cars and kerbs), which
                                       // writes depth, so a larger bias would let it hide what stands just in front of it
export const TG_POLY_BIAS_M = 15.0;    // # heuristic: a polygon overlay's, since only its corners lie on the ground and the
                                       // ground between them can rise over its flat face (a town block beyond the county)
export const TG_PARK_BIAS_M = 25.0;    // # heuristic: a park's, on steeper ground (Fairmount's hill, the creek valleys). The town ground
                                       // keeps the smaller one: beyond the county its large faces would cover whole hills
export const TG_BIAS_SHARE = 0.5;       // # heuristic: a bias goes no more than this share of the way from the point to the eye
/** # heuristic: the most of a profiled line's height over its carrier (tgO) that the depth test still treats as
 *  exaggerated (see the lift code); the El's deck (about 9 m) and street bridges fit, a river bridge's rise is cut. */
export const TG_DECK_BIAS_MAX_M = 12.0;
export const TG_WATER_LIFT_M = 0.5;
export const CAP_FLAT_DECK_Z_M = 6.0;   // a deck's own height in its data: taken back out under terrain
export const CAP_DECK_LIFT_M = -0.3;    // heuristic: a cap's deck just under the street grade, so the street marks over it win the depth test
    // the ground under water is drawn this far below its surface (config.TERRAIN_WATER_DROP_M)
export const TG_WALL_NZ = [0.92, 0.8];   // heuristic: made ground whose surface normal tilts past these (z) reads as a wall
export const TG_WALL_RGB = [178, 172, 160]; // heuristic: concrete of a retaining wall
/** Ground nearly as steep as a wall whatever made it (the walled banks of the Schuylkill by 30th Street Station): between
 *  these normals (z) it takes the wall's tone and one even light. The height grid is 5 m, so along such a face the surface
 *  turns to and fro from cell to cell, and lit by its slope it would show as light and dark teeth. The relief is drawn
 *  twice as high, so a wooded hillside of up to about 28 degrees keeps its own tone and light. # heuristic */
export const TG_STEEP_NZ = [0.68, 0.5];
export const TG_STEEP_LIGHT = 0.86;
const STEEP = `    float tg_steep = smoothstep(${TG_STEEP_NZ[0].toFixed(2)}, ${TG_STEEP_NZ[1].toFixed(2)}, nrm.z);
    tg_shade = mix(tg_shade, ${TG_STEEP_LIGHT.toFixed(2)}, tg_steep);
    tg_wall = max(tg_wall, tg_steep);
`;
/** An area overlay (town ground, a park, a project's area) is not drawn over ground that a dated cut has taken down
 *  by more than this in the year: it fades out between the two depths (m; # heuristic, under the 2 m of made ground). */
export const TG_CUT_HIDE_M = [1.0, 2.0];
/** Illustrative (DESIGN.md 2 rule 8; # heuristic): the sloped bank of a dated cut, where the area overlays above are
 *  not drawn, is drawn planted, as a highway or railway cut's banks are seeded or overgrown; no record of any one bank.
 *  It comes in as the surface tilts from the first normal (z) to the second, and only where the cut is deeper than the
 *  overlays' fade (TG_CUT_HIDE_M), so a park over a cut keeps its colour on the cut's banks. Steeper ground is a wall. */
export const TG_BANK_NZ = [0.995, 0.975];
export const TG_BANK_RGB = [150, 172, 124];
/** Past the height data's edge (the County's box, pipeline/terrain.py) `tg_height` repeats the edge's own heights, so
 *  every rise along the edge would be drawn outward as a ridge and lit as one: stripes across the open country. The
 *  slope's light, and a wall's or a bank's tone, fade out over this many metres inside the edge. # heuristic */
export const TG_EDGE_FADE_M = 300;
export const RING_N = 256;             // cells per side of each ring
/** Each ring's origin snaps to RING_SNAP times twice its own spacing around the camera's target (a standard clipmap
 *  at 1): the finest ring's centre stays within 2 RING_SNAP of its cells of the target, and a finer ring sits in its
 *  coarser ring at one of two places, RING_SNAP coarse cells apart (the band ringMesh drops as needed). Larger values
 *  move the rings less often (fewer bakes on the page) for a wider band. # heuristic */
export const RING_SNAP = 1;
/** The page's baked rings (bakeRing): a ring that has moved by at most this many of its cells reads its last bake
 *  shifted, working out only the vertices the bake does not hold (its new edge and the strip it moved into), and is
 *  baked again past it. # heuristic: a pan at block scale moves the finest ring every few frames. */
export const RING_REBAKE_CELLS = 16;
/** The page bakes at most this many rings in one frame (bakeRing); a ring still waiting draws with the per-frame code,
 *  as a render does, until its turn. # heuristic: a zoom across a threshold moves every ring at once, and a ring's
 *  bake runs its 66 thousand vertices through the full height code; the finest rings come first in the list. */
export const RING_BAKES_PER_FRAME = 2;
/** Vertical exaggeration of the ground (DESIGN.md 4): `GROUND_EXAG` by default, `?tgx=1` for true scale. */
export const GROUND_EXAG = 2;
/** The finest ring's spacing is the first power-of-two multiple of the height cell that spans at least this many CSS
 *  pixels at the view's centre (ringsFor). # heuristic; `?ringpx=` sets another on the page (debug). */
export const RING_PX = 2.5;
export { packOf };
export const terrainState = { ringPx: RING_PX, ringDepth: true, on: false, levels: 0, exag: GROUND_EXAG, bank: true, oneTap: false, bakeOk: true, drapeNoFetch: false, bakesLeft: Infinity, fpCull: true, gbOpen: false };   // gbOpen: the ground bake (scene/ground_bake.ts), set before the first ring is made: the rings' walls, banks, and slope shading are weighted by tg_open, the share of the ground the baked overlays leave bare (the live page drapes the overlays over them unshaded)   // fpCull: the far paint's copies draw only their cells near painted tiles (?fpcull=0 draws whole rings; debug)   // bakesLeft: the rings' bakes the page still allows in this frame (RING_BAKES_PER_FRAME; main.ts sets it each frame)   // drapeNoFetch: debug (?drapefetch=0), set before the first layer is made: draped layers read no ground   // bakeOk: the device can draw a float texture (the rings' bake; false falls back to the per-frame rings)   // oneTap: debug (?ringtaps=1), set before the first ring is made   // bank: the planted banks (TG_BANK_*) are on   // exag: vertical exaggeration (?tgx=)

/** Ground height at a point (scene metres) in a year, bilinear: the CPU twin of `tg_height` below. */
export function groundAt(t: TerrainData, x: number, y: number, year: number): number {
  const gx = (x - t.x0) / t.cell_m - 0.5, gy = (y - t.y0) / t.cell_m - 0.5;
  const cx = Math.max(0, Math.min(t.nx - 2, Math.floor(gx))), cy = Math.max(0, Math.min(t.ny - 2, Math.floor(gy)));
  const fx = Math.max(0, Math.min(1, gx - cx)), fy = Math.max(0, Math.min(1, gy - cy));
  const at = (c: number, r: number) => {
    const g = cellG(t, c, r);
    let h = cellR(t, c, r) * 0.01 - 10;
    const yr = g >> 7;
    if (yr > 0 && year < yr + 1600) { let d = g & 127; if (d > 63) d -= 128; h += d * 0.5; }
    return h;
  };
  const a = at(cx, cy) * (1 - fx) + at(cx + 1, cy) * fx, b = at(cx, cy + 1) * (1 - fx) + at(cx + 1, cy + 1) * fx;
  return (a * (1 - fy) + b * fy) * terrainState.exag;
}

/** `groundAt` for many points near one another, as a building's corners are: the same height, about twice as fast (ground_read.ts). */
export const groundReader = (t: TerrainData): (x: number, y: number, year: number) => number => readerAt(t, terrainState.exag);

/** The year a dated cut took the ground down at a point (scene metres): the latest among the four cells `groundAt`
 *  reads there whose ground before its dated change was higher than today's (a cut, not a fill); 0 where there is none. */
export function cutYearAt(t: TerrainData, x: number, y: number): number {
  const gx = (x - t.x0) / t.cell_m - 0.5, gy = (y - t.y0) / t.cell_m - 0.5;
  const cx = Math.max(0, Math.min(t.nx - 2, Math.floor(gx))), cy = Math.max(0, Math.min(t.ny - 2, Math.floor(gy)));
  let out = 0;
  for (const [c, r] of [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]]) {
    const g = cellG(t, c, r), yr = g >> 7;
    let d = g & 127; if (d > 63) d -= 128;
    if (yr > 0 && d > 0) out = Math.max(out, yr + 1600);
  }
  return out;
}

const block = /* glsl */ `\
layout(std140) uniform tgUniforms {
  vec4 grid;   // x0, y0, cell, on
  vec4 dims;   // nx, ny, year, vertical exaggeration (GROUND_EXAG; ?tgx=)
  vec4 ring;   // origin x, origin y, spacing, cells per side
  vec4 lift;   // lift (m), depth bias (m), grade (1), the planted banks (1)
  vec4 img;    // the ring's image: x0, y0, width, height in scene metres
  vec4 hole;   // the ring's cells under the finer ring: i0, j0, i1, j1 (none for the finest)
  vec4 bake;   // the page's baked ring: its shift since the bake (cells x, y), 1 where the bake holds this ring
} tg;
`;

const vs = block + /* glsl */ `
uniform highp usampler2D tg_tex;
out float tg_shade;
out float tg_wall;
out float tg_bank;
#ifdef TG_BASE
in float tgBase;
#endif
#if defined(TG_PATH) && !defined(TG_PATH_SEG)
in float tgZ;
in float tgO;
#endif
#ifdef TG_PATH_SEG
in vec2 tgZs;   // a path segment's profile at its start and its end vertex
in vec2 tgOs;
#endif
#ifdef TG_HIDE_CUT
out vec2 tg_fw;
#endif
vec2 tg_w;
// 1 on the height data, 0 at its edge and past it (TG_EDGE_FADE_M)
float tg_inside(vec2 w) {
  vec2 a = w - tg.grid.xy, b = tg.grid.xy + tg.dims.xy * tg.grid.z - w;
  return smoothstep(0.0, ${TG_EDGE_FADE_M.toFixed(1)}, min(min(a.x, a.y), min(b.x, b.y)));
}
float tg_year = 1.0e5;
float tg_texel(ivec2 c) {
  uvec2 v = texelFetch(tg_tex, c, 0).rg;
  float h = float(v.x) * 0.01 - 10.0;
  uint yr = v.y >> 7u;
  if (yr > 0u && tg_year < float(yr) + 1600.0) {
    int d = int(v.y & 127u);
    if (d > 63) d -= 128;
    h += float(d) * 0.5;
  }
  return h * tg.dims.w;
}
float tg_height(vec2 w) {
  vec2 g = (w - tg.grid.xy) / tg.grid.z - 0.5;
  vec2 f = clamp(floor(g), vec2(0.0), tg.dims.xy - 2.0);
  vec2 t = clamp(g - f, 0.0, 1.0);
  ivec2 c = ivec2(f);
  return mix(mix(tg_texel(c), tg_texel(c + ivec2(1, 0)), t.x), mix(tg_texel(c + ivec2(0, 1)), tg_texel(c + ivec2(1, 1)), t.x), t.y);
}
// a coarse ring's vertex stands for the ground around it, not the one cell under it: four taps a quarter-spacing out
// (a box prefilter; heuristic) once the ring's spacing passes two cells, so far hills and gorges do not alias
float tg_hr(vec2 w) {
  float o = 0.25 * tg.ring.z;
#ifdef TG_ONE_TAP
  return tg_height(w);
#endif
  if (tg.ring.z <= 2.0 * tg.grid.z) return tg_height(w);
  return 0.25 * (tg_height(w + vec2(-o, -o)) + tg_height(w + vec2(o, -o)) + tg_height(w + vec2(-o, o)) + tg_height(w + vec2(o, o)));
}
`;

const fs = block + /* glsl */ `
in float tg_shade;
in float tg_wall;
in float tg_bank;
#ifdef TG_HIDE_CUT
in vec2 tg_fw;
uniform highp usampler2D tg_tex;
uniform highp usampler2D tg_cutmask;
// how far a dated cut has taken the ground down at a cell by the scene year (m; 0 before its year, and for a fill)
float tg_cut_texel(ivec2 c) {
  uint g = texelFetch(tg_tex, c, 0).g;
  uint yr = g >> 7u;
  if (yr == 0u || tg.dims.z < float(yr) + 1600.0) return 0.0;
  int d = int(g & 127u);
  if (d > 63) d -= 128;
  return max(float(d), 0.0) * 0.5;
}
// bilinear between cell centres, as tg_height, so the edge of a hidden overlay follows the cut smoothly
float tg_cut(vec2 w) {
  vec2 g = (w - tg.grid.xy) / tg.grid.z - 0.5;
  vec2 f = clamp(floor(g), vec2(0.0), tg.dims.xy - 2.0);
  vec2 t = clamp(g - f, 0.0, 1.0);
  ivec2 c = ivec2(f);
  // the cut mask (terrain_data.ts cutMask): where no cut among the four cells has been dug by the year, each texel's
  // cut is 0, so skip their reads (scattered over the whole height texture, they were most of an area overlay's cost)
  uint m = texelFetch(tg_cutmask, c / ${CUT_BLOCK}, 0).r;
  if (m == 0u || tg.dims.z < float(m) + 1600.0) return 0.0;
  return mix(mix(tg_cut_texel(c), tg_cut_texel(c + ivec2(1, 0)), t.x), mix(tg_cut_texel(c + ivec2(0, 1)), tg_cut_texel(c + ivec2(1, 1)), t.x), t.y);
}
#endif
`;

// The ring's height at its vertex, with the outer edge stitched to the coarser ring, and the slope's spacing `e`: shared
// by ringCode (a render, and the page with ?ringbake=0) and the bake (bakeVs), so both work out the same ground.
const RING_HEIGHT = /* glsl */ `    float h = tg_hr(tg_w);
    // stitching: on the ring's outer edge every other vertex takes the mean of its neighbours, as the coarser ring
    // outside it has no vertex there
    float n = tg.ring.w;
    bool edgeX = ij.x < 0.5 || ij.x > n - 0.5, edgeY = ij.y < 0.5 || ij.y > n - 0.5;
    if (edgeX && mod(ij.y, 2.0) > 0.5) h = 0.5 * (tg_hr(tg_w - vec2(0.0, tg.ring.z)) + tg_hr(tg_w + vec2(0.0, tg.ring.z)));
    else if (edgeY && mod(ij.x, 2.0) > 0.5) h = 0.5 * (tg_hr(tg_w - vec2(tg.ring.z, 0.0)) + tg_hr(tg_w + vec2(tg.ring.z, 0.0)));
    // the sun on the ground's slope, taken over the ring's own spacing (a hillshade of the drawn ground)
    float e = max(tg.ring.z, tg.grid.z);
`;
// A cell of the ring's band (ringMesh: its vertices are its own, z = 1 + i + 512 j) that the finer ring covers this
// frame (tg.hole) is drawn nowhere: its vertices all go to one point outside the view.
const RING_BAND = /* glsl */ `    float tg_bc = geometry.worldPosition.z;
    if (tg_bc > 0.5) {
      vec2 c = vec2(mod(tg_bc - 1.0, 512.0), floor((tg_bc - 1.0) / 512.0)) + 0.5;
      if (all(greaterThan(c, tg.hole.xy)) && all(lessThan(c, tg.hole.zw))) position = vec4(0.0, 0.0, 2.0, 1.0);
    }
`;
/** The ground past the height data's edge takes no light from its slope (TG_EDGE_FADE_M). */
const RING_EDGE = `    float tg_k0 = tg_inside(tg_w);
    tg_shade = mix(1.0, tg_shade, tg_k0); tg_wall *= tg_k0; tg_bank *= tg_k0;
`;
const RING_SLOPE_X = 'tg_hr(tg_w - vec2(e, 0.0)) - tg_hr(tg_w + vec2(e, 0.0))';
const RING_SLOPE_Y = 'tg_hr(tg_w - vec2(0.0, e)) - tg_hr(tg_w + vec2(0.0, e))';

export const terrainModule = {
  name: 'tg',
  vs, fs,
  uniformTypes: { grid: 'vec4<f32>', dims: 'vec4<f32>', ring: 'vec4<f32>', lift: 'vec4<f32>', img: 'vec4<f32>', hole: 'vec4<f32>', bake: 'vec4<f32>' },
  getUniforms: (p?: object) => (p ?? {}),
} as const;

type Mode = 'drape' | 'base' | 'ring' | 'path';
interface TgOpts { mode: Mode; lift?: number; bias?: number; grade?: boolean; data: TerrainData; worldVaryings?: string[];
  /** drape: an area overlay, not drawn over an open cut (TG_CUT_HIDE_M; DESIGN.md 7.1 rule 6) */
  hideCut?: boolean;
  /** ring, the page only: the ring's heights and slopes read from its bake (`bakeRing`), not worked out each frame;
   *  drape and path, the page only: each vertex's ground read from its layer's ground texture (`drapeGround`), where
   *  the layer has one */
  bake?: boolean }

const textures = new WeakMap<TerrainData, object>();
type GridTexture = { writeData(d: ArrayBufferView, o: object): void };
const gridSampler = { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } as const;
/** The grid put on the GPU a strip of rows at a time as it is decoded (terrain_data.ts loadTerrainGrid), so that the page
 *  never holds the whole of it; `for` names the terrain it is then the texture of. */
export function gridUpload(device: Layer['context']['device'], nx: number, ny: number): { take: TakeRows; for(d: TerrainData): void } {
  const tex = device.createTexture({ format: 'rg16uint', width: nx, height: ny, sampler: gridSampler }) as unknown as GridTexture;
  return { take: (rg, y, rows) => tex.writeData(rg, { x: 0, y, width: nx, height: rows }), for: d => { textures.set(d, tex); } };
}
/** The cut mask's texture per terrain (TG_HIDE_CUT layers), made on first use. */
const cutTextures = new WeakMap<TerrainData, object>();
let lastCut: TerrainData | null = null;
/** The ground bake (scene/ground_bake.ts, `?groundbake=1`): the textures the draped overlays hide over cuts with, for
 *  the bake's copies of them, which are not draped. */
export function cutTexturesForBake(): { d: TerrainData; tex: object; cut: object } | null {
  const tex = lastCut && textures.get(lastCut), cut = lastCut && cutTextures.get(lastCut);
  return lastCut && tex && cut ? { d: lastCut, tex, cut } : null;
}
/** A 1x1 texture bound as `tg_ring` while a baked ring waits for its bake (TerrainExtension.draw), one per device. */
const ringPlaceholders = new WeakMap<object, object>();
function ringPlaceholder(device: Layer['context']['device']): object {
  let t = ringPlaceholders.get(device);
  if (!t) {
    t = device.createTexture({ format: 'rgba32float', width: 1, height: 1, data: new Float32Array(4),
      sampler: { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } });
    ringPlaceholders.set(device, t);
  }
  return t;
}

export class TerrainExtension extends LayerExtension<TgOpts> {
  static extensionName = 'TerrainExtension';
  static defaultProps = { getTgBase: { type: 'accessor', value: 0 }, getTgZ: { type: 'accessor', value: -9999 }, getTgO: { type: 'accessor', value: 0 },
    getTgZs: { type: 'accessor', value: [-9999, -9999] }, getTgOs: { type: 'accessor', value: [0, 0] },
    // a far-paint copy of a ring (far_paint.ts) draws with the bake of the ring it copies, named here
    tgBakeFrom: { type: 'string', value: '' },
    tgRing: { type: 'array', value: [0, 0, 1, 1], compare: true }, tgHole: { type: 'array', value: [0, 0, 0, 0], compare: true },
    // compared by value, so a ring that did not move keeps its props (a new array each frame is otherwise a change)
    tgImg: { type: 'array', value: [0, 0, 1, 1], compare: true } };
  initializeState(this: Layer, _ctx: unknown, ext: TerrainExtension): void {
    if (ext.opts.mode === 'base') this.getAttributeManager()?.add({ tgBase: { size: 1, stepMode: 'dynamic', accessor: 'getTgBase' } });
    // a path's segment is one instance, from vertex i to i + 1, whose attributes are the start vertex's: its profile
    // comes as pairs, the start's and the end's (withTerrain, segmentPairs), in as many attributes (a PathLayer has
    // none to spare: WebGL's 16)
    if (ext.opts.mode === 'path' && this instanceof PathLayer) this.getAttributeManager()?.add({
      tgZs: { size: 2, stepMode: 'dynamic', accessor: 'getTgZs' }, tgOs: { size: 2, stepMode: 'dynamic', accessor: 'getTgOs' } });
    else if (ext.opts.mode === 'path') this.getAttributeManager()?.add({ tgZ: { size: 1, stepMode: 'dynamic', accessor: 'getTgZ' },
      tgO: { size: 1, stepMode: 'dynamic', accessor: 'getTgO' } });
    // the page's draped layers (T2): each vertex's ground, worked out once (drapeGround), in a texture per data
    const d = ext.opts.data;
    if (!textures.has(d)) {
      textures.set(d, dropPixels(this.context.device.createTexture({ format: 'rg16uint', width: d.nx, height: d.ny, data: d.rg,
        sampler: gridSampler })));
    }
    if (ext.opts.hideCut && !cutTextures.has(d)) {
      const m = d.cut ??= cutMask(d.rg!, d.nx, d.ny);
      if (m.block !== CUT_BLOCK) throw new Error(`terrain: a cut mask of ${m.block}-cell blocks, the shader reads ${CUT_BLOCK}`);
      cutTextures.set(d, this.context.device.createTexture({ format: 'r16uint', width: m.nbx, height: m.nby, data: m.year,
        sampler: { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } }));
      lastCut = d;
    }
    if (d.pack && d.cut) d.rg = null;   // the page reads the packed copy from here on (cellR, cellG)
  }
  getShaders(this: Layer, ext: TerrainExtension): object {
    const { mode } = ext.opts;
    const ringCode = /* glsl */ `
    // the vertex is a grid index (i, j); the ring's origin and spacing place it
    tg_year = tg.dims.z;
    vec2 ij = geometry.worldPosition.xy;
    tg_w = tg.ring.xy + ij * tg.ring.z;
${RING_HEIGHT}    vec3 nrm = normalize(vec3(${RING_SLOPE_X},
                              ${RING_SLOPE_Y}, 2.0 * e));
    vec3 L = -look.sunDir.xyz;
    tg_shade = clamp(1.0 + 0.9 * (dot(nrm, L) / max(L.z, 0.2) - 1.0), 0.55, 1.25);
    // heuristic (TG_WALL_*): steep made ground (a dated cut or fill) is drawn as a retaining wall, not as the road or
    // lawn the land-cover image has over it
    vec2 gc = clamp(floor((tg_w - tg.grid.xy) / tg.grid.z), vec2(0.0), tg.dims.xy - 1.0);
    float made = (texelFetch(tg_tex, ivec2(gc), 0).g >> 7u) > 0u ? 1.0 : 0.0;
    tg_wall = made * smoothstep(${TG_WALL_NZ[0].toFixed(2)}, ${TG_WALL_NZ[1].toFixed(2)}, nrm.z);
${STEEP}    // illustrative (TG_BANK_*): a cut's sloped bank, where the overlays above are not drawn, is planted
    if (tg.lift.w > 0.5) {
      uint g = texelFetch(tg_tex, ivec2(gc), 0).g;
      uint yr = g >> 7u;
      int d = int(g & 127u);
      if (d > 63) d -= 128;
      float cut = (yr > 0u && tg.dims.z >= float(yr) + 1600.0) ? max(float(d), 0.0) * 0.5 : 0.0;
      tg_bank = smoothstep(${TG_CUT_HIDE_M[0].toFixed(2)}, ${TG_CUT_HIDE_M[1].toFixed(2)}, cut)
              * smoothstep(${TG_BANK_NZ[0].toFixed(3)}, ${TG_BANK_NZ[1].toFixed(3)}, nrm.z);
    }
${RING_EDGE}    geometry.position = vec4(project_position(vec3(tg_w, h)), 1.0);
    position = project_common_position_to_clipspace(geometry.position);
`;
    // the page's rings (TgOpts.bake): the same ground, with the height, slope, and made-ground flag of each vertex read
    // from the ring's bake (bakeRing), which ran ringCode's height and slope code once when the ring moved or the year
    // turned; the sun, the wall, and the bank are worked out here as in ringCode
    const ringBakeCode = /* glsl */ `
    // a ring whose bake is behind (bakeRing's per-frame limit) is worked out here as a render does (lift.z set by draw);
    // a ring moved since its bake (tg.bake.xy cells) reads the bake shifted, except on its new edge (stitched) and where
    // the bake does not reach or holds the old edge's stitching: those vertices are worked out here too
    vec2 tg_ij = geometry.worldPosition.xy, tg_io = tg_ij + tg.bake.xy;
    bool tg_moved = abs(tg.bake.x) + abs(tg.bake.y) > 0.5;
    bool tg_held = !tg_moved || (all(greaterThan(tg_ij, vec2(0.5))) && all(lessThan(tg_ij, vec2(tg.ring.w - 0.5)))
      && all(greaterThan(tg_io, vec2(0.5))) && all(lessThan(tg_io, vec2(tg.ring.w - 0.5))));
    if (tg.lift.z > 0.5 || !tg_held) {
${ringCode}    } else {
    vec2 ij = tg_ij;
    tg_w = tg.ring.xy + ij * tg.ring.z;
    vec4 tg_k = texelFetch(tg_ring, ivec2(tg_io + 0.5), 0);
    float h = tg_k.r;
    float e = max(tg.ring.z, tg.grid.z);
    vec3 nrm = normalize(vec3(tg_k.g, tg_k.b, 2.0 * e));
    vec3 L = -look.sunDir.xyz;
    tg_shade = clamp(1.0 + 0.9 * (dot(nrm, L) / max(L.z, 0.2) - 1.0), 0.55, 1.25);
    tg_wall = (tg_k.a > 0.5 ? 1.0 : 0.0) * smoothstep(${TG_WALL_NZ[0].toFixed(2)}, ${TG_WALL_NZ[1].toFixed(2)}, nrm.z);
${STEEP}    if (tg.lift.w > 0.5) {
      float cut = max(tg_k.a - 1.0, 0.0);
      tg_bank = smoothstep(${TG_CUT_HIDE_M[0].toFixed(2)}, ${TG_CUT_HIDE_M[1].toFixed(2)}, cut)
              * smoothstep(${TG_BANK_NZ[0].toFixed(3)}, ${TG_BANK_NZ[1].toFixed(3)}, nrm.z);
    }
${RING_EDGE}    geometry.position = vec4(project_position(vec3(tg_w, h)), 1.0);
    position = project_common_position_to_clipspace(geometry.position);
    }
`;
    const bake = mode === 'ring' && !!ext.opts.bake;
    const liftCode = /* glsl */ `
    // An overlay lies on the upper surface: the ground of its year, or the ground before a dated cut where that is
    // higher. Bare earth has no bridge decks, so a cut under a street, a path, or a lawn is a bridge or a cap over it;
    // only the ground itself and a grade-separated line's own profile (applyProfiles) go down into a cut. A fill is
    // higher today, so an overlay rides on it. With grade (lift.z) the ground before any dated change: a cap's deck.
    vec2 tg_p = geometry.worldPosition.xy;
#ifdef TG_HIDE_CUT
    tg_fw = tg_p;
#endif
    tg_year = tg.dims.z;
    float tg_now = tg_height(tg_p);
    tg_year = 0.0;
    float tg_pre = tg_height(tg_p);
    float z = ${mode === 'base' ? 'tgBase' : '(tg.lift.z > 0.5 ? tg_pre : max(tg_now, tg_pre)) + tg.lift.x'};
#ifdef TG_PATH
    // a grade-separated line's own profile (terrain_profiles): on a bridge or in a cut it keeps its profile; before a
    // dated cut the ground is higher and the line rides on it; a tunnel vertex keeps its own z, under the ground.
    // The carrier (tgZ - tgO: the ground, a span between rims, the water) is relief and scales with the ground's
    // exaggeration; the height a structure adds over it (tgO: a deck's clearance, a tunnel's depth) is built and stays
    // true, as buildings do. Written so that at 1x it is tgZ exactly.
    // A path's segment takes its end vertex's profile at its end (deck.gl's positions.x), or each 10 m piece of a ramp
    // would be drawn level at its start's height, a staircase.
#ifdef TG_PATH_SEG
    float tg_z = tg_end > 0.5 ? tgZs.y : tgZs.x, tg_o = tg_end > 0.5 ? tgOs.y : tgOs.x;
#else
    float tg_z = tgZ, tg_o = tgO;
#endif
    if (tg_z > -9000.0) z = max(tg_z * tg.dims.w - tg_o * (tg.dims.w - 1.0), tg_now) + tg.lift.x;
    else if (tg_z < -10000.0) z = (tg_z + ${TUNNEL_CODE_OFFSET.toFixed(1)}) * tg.dims.w - tg_o * (tg.dims.w - 1.0) + tg.lift.x;
#endif
    // an offset added in clip space (the projection is linear in it): a path's or a point's geometry.position is its
    // centre, not the vertex, so recomputing the vertex from it would collapse the line or the dot
    vec4 tg_d = vec4(0.0, 0.0, project_size(z), 0.0);
    geometry.position.xyz += tg_d.xyz;
    position += project.viewProjectionMatrix * tg_d;
    // the depth bias moves the depth only: the vertex keeps its place on screen and takes the clip depth of a point
    // that far toward the camera
    float tg_bias = tg.lift.y;
#ifdef TG_PATH
    // a tunnel vertex is meant to be hidden under the ground: no bias toward the camera, or a street's tunnel with
    // less cover than the bias (the Spring Garden Tunnel under the Art Museum's terrace) shows through from the air
    if (tg_z < -10000.0) tg_bias = 0.0;
#endif
    if (tg_bias > 0.0) {
      // scaled with the exaggeration, as the ground's rise between two vertices is
      float tg_bm = tg_bias * tg.dims.w;
#ifdef TG_PATH
      // a structure's height over its carrier stays true while the ground beside and between its vertices (a cut's
      // lip under a bridge's width) is exaggerated; for the depth test only, the line keeps the clearance it would
      // have with that height exaggerated too, up to TG_DECK_BIAS_MAX_M, so a tall deck does not show through a hill
      if (tg_z > -9000.0) tg_bm += min(max(tg_o, 0.0), ${TG_DECK_BIAS_MAX_M.toFixed(1)}) * (tg.dims.w - 1.0);
#endif
      // near the eye a constant bias would carry the point past the near plane, and the clip would cut the overlay away:
      // no more than TG_BIAS_SHARE of the way to the eye
      vec3 tg_v = project.cameraPosition - geometry.position.xyz;
      vec3 tg_e = normalize(tg_v) * min(project_size(tg_bm), length(tg_v) * ${TG_BIAS_SHARE.toFixed(2)});
      vec4 tg_b = position + project.viewProjectionMatrix * vec4(tg_e, 0.0);
      // a corner behind the eye takes its bias too (its w is negative before and after, as the share is under 1): left out,
      // a large triangle reaching past the eye would dip under the ground on its near side
      if (abs(tg_b.w) > 1e-6) position.z = tg_b.z / tg_b.w * position.w;
    }
`;
    // the page's draped layers with each vertex's ground worked out once (drapeGround, T2): the ground before any dated
    // change is the vertex's own; the ground of the year is the one before while the year is before every dated corner
    // of its cell, today's once it is past them all, and read from the heights as before in between
    const dk = drapeKind(this, ext);
    const seg = mode === 'path' && this instanceof PathLayer;
    // the vertex's index: a path's segment (instance) i runs from vertex i to i + 1; a polygon's top face is indexed
    // (tg_first: the instance a draw begins at, where the layer is drawn in ranges: flat_cull.ts)
    const tgNow = dk ? `int tg_vi = ${dk === 'path' ? 'tg_first + gl_InstanceID + (tg_end > 0.0 ? 1 : 0)' : 'gl_VertexID'};
    vec4 tg_g = texelFetch(tg_drape, ivec2(tg_vi % ${DRAPE_TEX_W}, tg_vi / ${DRAPE_TEX_W}), 0);
    tg_year = tg.dims.z;
    float tg_now = tg.dims.z < tg_g.z ? tg_g.x : tg.dims.z >= tg_g.w ? tg_g.y : tg_height(tg_p);
    float tg_pre = tg_g.x;` : '';
    // debug (terrainState.drapeNoFetch): the overlays' two ground reads left out, to bound what they cost
    // a layer that takes its base from an attribute (the buildings) uses neither ground read: leave them out, as the
    // shader compiler is not known to remove a texture read whose result is unused (docs/lod_plan.md 11.2, T1)
    const lift = mode === 'base' ? liftCode.replace(/    tg_year = tg\.dims\.z;\n    float tg_now = tg_height\(tg_p\);\n    tg_year = 0\.0;\n    float tg_pre = tg_height\(tg_p\);\n/, '')
      : dk ? liftCode.replace(/    tg_year = tg\.dims\.z;\n    float tg_now = tg_height\(tg_p\);\n    tg_year = 0\.0;\n    float tg_pre = tg_height\(tg_p\);/, () => `    ${tgNow}`)
      : terrainState.drapeNoFetch && mode !== 'ring'
      ? liftCode.replace('float tg_now = tg_height(tg_p);', 'float tg_now = 0.0;').replace('float tg_pre = tg_height(tg_p);', 'float tg_pre = 0.0;') : liftCode;
    if ((dk || mode === 'base') && lift === liftCode) throw new Error('terrain: found no ground reads to replace');
    return {
      modules: [lookModule, terrainModule],
      defines: { ...(mode === 'base' ? { TG_BASE: 1 } : mode === 'path' ? { TG_PATH: 1, ...(seg ? { TG_PATH_SEG: 1 } : {}) } : {}), ...(ext.opts.hideCut ? { TG_HIDE_CUT: 1 } : {}), ...(mode === 'ring' && terrainState.oneTap ? { TG_ONE_TAP: 1 } : {}), ...(mode === 'ring' && terrainState.gbOpen ? { TG_OPEN: 1 } : {}) },
      inject: {
        ...(bake ? { 'vs:#decl': 'uniform highp sampler2D tg_ring;\n' } : {}),
        // a path's segment end (deck.gl's positions.x), read in main: the hooks are compiled before the layer's inputs
        ...(dk === 'path' || seg ? { 'vs:#decl': `${dk === 'path' ? 'uniform highp sampler2D tg_drape;\nuniform int tg_first;\n' : ''}float tg_end = 0.0;\n`, 'vs:#main-start': '  tg_end = positions.x;\n' }
          : dk === 'poly' ? { 'vs:#decl': 'uniform highp sampler2D tg_drape;\n' } : {}),
        'vs:DECKGL_FILTER_GL_POSITION': `  tg_shade = 1.0;\n  tg_wall = 0.0;\n  tg_bank = 0.0;\n  if (tg.grid.w > 0.5) {\n${mode === 'ring' ? (bake ? ringBakeCode : ringCode) + RING_BAND : lift}  }\n`,
        ...(mode === 'ring' ? {
          'vs:#main-end': `  if (tg.grid.w > 0.5) {\n    vTexCoord = vec2((tg_w.x - tg.img.x) / tg.img.z, 1.0 - (tg_w.y - tg.img.y) / tg.img.w);\n${(ext.opts.worldVaryings ?? []).map(v => `    ${v} = tg_w;\n`).join('')}  }\n`,
          ...(terrainState.gbOpen ? { 'fs:#decl': 'float tg_open = 1.0;\n' } : {}),
          'fs:#main-end': `  fragColor.rgb = mix(mix(fragColor.rgb, vec3(${TG_BANK_RGB.map(c => (c / 255).toFixed(3)).join(', ')}), tg_bank${terrainState.gbOpen ? ' * tg_open' : ''}), vec3(${TG_WALL_RGB.map(c => (c / 255).toFixed(3)).join(', ')}), tg_wall${terrainState.gbOpen ? ' * tg_open' : ''}) * ${terrainState.gbOpen ? 'mix(1.0, tg_shade, tg_open)' : 'tg_shade'};\n`,
        } : {}),
        // an area overlay over an open cut: the ground itself shows there, with the cut's walls (DESIGN.md 7.1 rule 6)
        ...(ext.opts.hideCut ? {
          'fs:#main-end': `  if (tg.grid.w > 0.5) {\n    float tg_k = 1.0 - smoothstep(${TG_CUT_HIDE_M[0].toFixed(2)}, ${TG_CUT_HIDE_M[1].toFixed(2)}, tg_cut(tg_fw));\n    if (tg_k <= 0.0) discard;\n    fragColor.a *= tg_k;\n  }\n`,
        } : {}),
      },
    };
  }
  updateState(this: Layer, _params: UpdateParameters<Layer>, ext: TerrainExtension): void {
    if (ext.opts.mode === 'ring' && ext.opts.bake && !(this.props as unknown as { tgBakeFrom?: string }).tgBakeFrom) bakeRing(this, ext.opts.data);
  }
  finalizeState(this: Layer, _ctx: unknown, ext: TerrainExtension): void {
    if (ext.opts.mode !== 'ring') return;
    const st = this.state as { tgBake?: RingBake };
    st.tgBake?.fb.destroy(); st.tgBake?.tex.destroy(); st.tgBake = undefined;
  }
  draw(this: Layer, _params: unknown, ext: TerrainExtension): void {
    const d = ext.opts.data, mode = ext.opts.mode;
    // a far-paint copy reads the bake of the ring it copies, drawn earlier in the frame, so the two meet exactly
    const from = mode === 'ring' ? (this.props as unknown as { tgBakeFrom?: string }).tgBakeFrom : '';
    if (mode === 'ring' && !from) ringLayers.set(this.id, this);
    const bl = from ? ringLayers.get(from) ?? this : this;
    const ring = (this.props as unknown as { tgRing: number[] }).tgRing;
    const img = (this.props as unknown as { tgImg?: number[] }).tgImg ?? [0, 0, 1, 1];
    (this as unknown as { setShaderModuleProps(p: object): void }).setShaderModuleProps({ tg: {
      grid: [d.x0, d.y0, d.cell_m, terrainState.on ? 1 : 0],
      dims: [d.nx, d.ny, lookState.year, terrainState.exag],
      ring,
      // a baked ring whose bake is behind its place or year draws with the per-frame code (ringBakeCode)
      lift: [ext.opts.lift ?? 0, ext.opts.bias ?? 0, ext.opts.grade || (mode === 'ring' && ext.opts.bake && (bl.state as { tgBakeStale?: boolean }).tgBakeStale) ? 1 : 0, terrainState.bank ? 1 : 0],
      img,
      hole: (this.props as unknown as { tgHole?: number[] }).tgHole ?? NO_HOLE,
      bake: mode === 'ring' && ext.opts.bake ? bakeShift(bl) : NO_SHIFT,
    } });
    const tex = textures.get(d);
    if (tex) for (const m of this.getModels()) m.setBindings({ tg_tex: tex as never });
    const cutTex = ext.opts.hideCut ? cutTextures.get(d) : undefined;
    if (cutTex) for (const m of this.getModels()) m.setBindings({ tg_cutmask: cutTex as never });
    // a baked ring still waiting for its bake (RING_BAKES_PER_FRAME) draws with the per-frame code, but its program
    // still declares tg_ring: without a texture bound luma.gl skips the whole draw (and warns), and the ring draws no
    // ground that frame, so it takes a 1x1 placeholder until the bake exists
    const bk = ext.opts.bake && mode === 'ring' ? (bl.state as { tgBake?: RingBake }).tgBake : undefined;
    if (ext.opts.bake && mode === 'ring') {
      const ringTex = bk?.tex ?? ringPlaceholder(this.context.device);
      for (const m of this.getModels()) m.setBindings({ tg_ring: ringTex as never });
    }
    if (ext.opts.bake && mode !== 'ring' && drapeKind(this, ext)) {
      const g = drapeTexture(this, (this.props as unknown as { data: Bin }).data);
      if (g) for (const m of this.getModels()) m.setBindings({ tg_drape: g as never });
    }
  }
}

// --- the page's draped layers, their ground worked out once (TgOpts.bake on drape and path; T2) --------------------------
// A draped vertex's ground depends on the year only through the dated cells under it: before the first of their years
// it is the ground before any change, after the last of them today's. Its vertices never move, so each vertex's two
// grounds and the two years are worked out once, on the CPU, when the layer's data is first draped, and the shader
// reads them in place of eight reads of the heights; a vertex whose cell's dated corners straddle the year reads the
// heights as before. Only binary data whose vertices deck.gl takes as they are: open paths, and polygons not
// normalized or extruded. A render keeps the per-frame code.

/** Which of the page's draped layers read their ground from a ground texture: 'path', 'poly', or null (the per-frame code). */
function drapeKind(layer: Layer, ext: TerrainExtension): 'path' | 'poly' | null {
  if (!ext.opts.bake || (ext.opts.mode !== 'drape' && ext.opts.mode !== 'path')) return null;
  const data = (layer.props as unknown as { data?: Bin }).data;
  if (!data || !drapeValues.has(data)) return null;
  return drapeable(layer);
}
/** The ground texture's width (texels); a vertex's texel is (i mod width, i div width). */
const DRAPE_TEX_W = 4096;
const drapeTextures = new WeakMap<object, { destroy(): void }>();
/** A draped layer's ground texture, one per data object (the layer's copies share it), RGBA32F, made on first use. */
function drapeTexture(layer: Layer, data: Bin): { destroy(): void } | undefined {
  let tex = drapeTextures.get(data);
  if (tex) return tex;
  const v = drapeValues.get(data);
  if (!v) return undefined;
  const h = Math.max(1, Math.ceil(v.length / 4 / DRAPE_TEX_W)), buf = new Float32Array(DRAPE_TEX_W * h * 4);
  buf.set(v);
  tex = layer.context.device.createTexture({ format: 'rgba32float', width: DRAPE_TEX_W, height: h, data: buf,
    sampler: { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } }) as unknown as { destroy(): void };
  drapeTextures.set(data, dropPixels(tex));
  drapeValues.set(data, null);
  letGo(v, buf);
  return tex;
}
/** A layer whose vertices deck.gl draws as its binary data gives them: an open path, a polygon not normalized or
 *  extruded (only the top face, whose vertices are the data's). */
function drapeable(layer: Layer): 'path' | 'poly' | null {
  const p = layer.props as unknown as { data?: Bin; _pathType?: string; _normalize?: boolean; extruded?: boolean };
  if (!p.data?.attributes || !p.data.startIndices) return null;
  if (layer instanceof PathLayer) return p._pathType === 'open' && p.data.attributes.getPath ? 'path' : null;
  if (layer instanceof SolidPolygonLayer) return p._normalize === false && !p.extruded && p.data.attributes.getPolygon ? 'poly' : null;
  return null;
}

/** Each vertex's ground for the draped layers (see above), four floats a vertex: the ground before any dated change
 *  (the shader's tg_height at year 0), today's (at a year past every change), and the first and last year (whole
 *  years, as the shader compares them) of the dated cells among the four the vertex is interpolated from (1e9 and
 *  -1e9 where none is dated). As `tg_height`, on positions taken to float32 as the GPU takes them. One extra vertex
 *  repeats the last, so a path's last segment reads its end within the buffer. */
export function drapeGround(t: TerrainData, pos: ArrayLike<number>, size: number): Float32Array {
  const n = Math.floor(pos.length / size);
  const out = new Float32Array((n + 1) * 4);
  const x0 = Math.fround(t.x0), y0 = Math.fround(t.y0), cell = Math.fround(t.cell_m), ex = Math.fround(terrainState.exag);
  const pre = new Float64Array(4), now = new Float64Array(4);
  for (let v = 0; v < n; v++) {
    const F = Math.fround;
    const gx = F(F(F(F(pos[v * size]) - x0) / cell) - 0.5), gy = F(F(F(F(pos[v * size + 1]) - y0) / cell) - 0.5);
    const fx = Math.max(0, Math.min(t.nx - 2, Math.floor(gx))), fy = Math.max(0, Math.min(t.ny - 2, Math.floor(gy)));
    const tx = Math.max(0, Math.min(1, F(gx - fx))), ty = Math.max(0, Math.min(1, F(gy - fy)));
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < 4; k++) {
      const c = fx + (k & 1), r = fy + (k >> 1), g = cellG(t, c, r);
      const h = F(F(cellR(t, c, r) * F(0.01)) - 10), yr = g >> 7;
      now[k] = F(F(h) * ex);
      if (yr > 0) { let d = g & 127; if (d > 63) d -= 128; pre[k] = F(F(F(h) + d * 0.5) * ex); lo = Math.min(lo, yr + 1600); hi = Math.max(hi, yr + 1600); }
      else pre[k] = now[k];
    }
    const mix = (a: number, b: number, u: number) => F(F(a * F(1 - u)) + F(b * u));
    out[v * 4] = mix(mix(pre[0], pre[1], tx), mix(pre[2], pre[3], tx), ty);
    out[v * 4 + 1] = mix(mix(now[0], now[1], tx), mix(now[2], now[3], tx), ty);
    out[v * 4 + 2] = lo; out[v * 4 + 3] = hi;
  }
  if (n > 0) out.copyWithin(n * 4, (n - 1) * 4, n * 4);
  return out;
}

/** The ground per vertex of a draped layer's binary data (drapeGround), worked out once per data object (the data
 *  itself is not changed). Data whose positions are not binary, or too many for the texture, is left to the per-frame
 *  code. */
const drapeValues = new WeakMap<object, Float32Array | null>();   // null: in its texture (drapeTexture)
function addDrapeGround(t: TerrainData, data: Bin | undefined): boolean {
  if (!data?.attributes) return false;
  if (drapeValues.has(data)) return true;
  const a = data.attributes.getPath ?? data.attributes.getPolygon;
  if (!a || !(a.value instanceof Float32Array || (a.value as unknown) instanceof Float64Array)) return false;
  if (a.value.length / a.size + 1 > DRAPE_TEX_W * 8192) return false;
  drapeValues.set(data, drapeGround(t, a.value, a.size));
  return true;
}

// --- the page's rings, baked (TgOpts.bake) -----------------------------------------------------------------------------
// A ring's heights, slopes, and made ground depend only on its origin and spacing, the whole year, and the exaggeration.
// The page works them out once per ring when one of those changes, in one draw of (n + 1)^2 points into a float texture
// (a point per vertex, at the pixel of its grid index), running ringCode's own height and slope code (RING_HEIGHT,
// RING_SLOPE_*) in a vertex shader; the ring then reads one texel a vertex (ringBakeCode). A render keeps ringCode.

/** RGBA32F per vertex: height, the slope's x and y differences (ringCode's normal before normalizing), and the made
 *  ground: 0 where none, else 1 + the depth a dated cut has taken it down by the year (m). */
interface RingBake { tex: { destroy(): void }; fb: { destroy(): void }; key: string; origin: [number, number] }
const NO_HOLE = [0, 0, 0, 0], NO_SHIFT = [0, 0, 0, 0];
/** The ground's ring layers by id, as last drawn (for the far-paint copies' bakes). */
const ringLayers = new Map<string, Layer>();
/** What bakeRing keys a bake on besides its place: the spacing and size, the whole year, and the exaggeration. */
function bakeKey(p: { tgRing: number[]; tgYear?: number }): string {
  const year = p.tgYear ?? Math.floor(Math.fround(lookState.year));
  return `${p.tgRing[2]},${p.tgRing[3]}|${year}|${terrainState.exag}`;
}
/** The tg.bake uniform of a baked ring: its shift in cells since its bake (draw). */
function bakeShift(layer: Layer): number[] {
  const bk = (layer.state as { tgBake?: RingBake }).tgBake, r = (layer.props as unknown as { tgRing: number[] }).tgRing;
  if (!bk) return NO_SHIFT;
  const sx = (r[0] - bk.origin[0]) / r[2], sy = (r[1] - bk.origin[1]) / r[2];
  return sx === 0 && sy === 0 ? NO_SHIFT : [sx, sy, 1, 0];
}
const bakeModels = new WeakMap<TerrainData, Model>();

const bakeVs = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
out vec4 tg_bake;
void main(void) {
  float n1 = tg.ring.w + 1.0;
  vec2 ij = vec2(float(gl_VertexID % int(n1)), float(gl_VertexID / int(n1)));
  tg_year = tg.dims.z;
  tg_w = tg.ring.xy + ij * tg.ring.z;
${RING_HEIGHT}  float dx = ${RING_SLOPE_X};
  float dy = ${RING_SLOPE_Y};
  vec2 gc = clamp(floor((tg_w - tg.grid.xy) / tg.grid.z), vec2(0.0), tg.dims.xy - 1.0);
  uint g = texelFetch(tg_tex, ivec2(gc), 0).g;
  uint yr = g >> 7u;
  int d = int(g & 127u);
  if (d > 63) d -= 128;
  float cut = (yr > 0u && tg.dims.z >= float(yr) + 1600.0) ? max(float(d), 0.0) * 0.5 : 0.0;
  tg_bake = vec4(h, dx, dy, yr > 0u ? 1.0 + cut : 0.0);
  gl_Position = vec4((ij + 0.5) / n1 * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 1.0;
  tg_shade = 1.0; tg_wall = 0.0; tg_bank = 0.0;
}
`;
const bakeFs = /* glsl */ `#version 300 es
precision highp float;
in vec4 tg_bake;
out vec4 fragColor;
void main(void) { fragColor = tg_bake; }
`;

/** Bake a ring (see above) if its origin, spacing, whole year, or the exaggeration changed since its last bake. The
 *  layer's `tgYear` prop carries the whole year, so a new year updates the layer. Runs in the layer's update, outside
 *  deck.gl's render pass. */
function bakeRing(layer: Layer, d: TerrainData): void {
  const p = layer.props as unknown as { tgRing: number[]; tgYear?: number };
  const st = layer.state as { tgBake?: RingBake };
  const year = p.tgYear ?? Math.floor(Math.fround(lookState.year));
  const key = bakeKey(p);
  const s2 = layer.state as { tgBakeStale?: boolean };
  // a ring moved by a few cells reads its bake shifted (ringBakeCode); past RING_REBAKE_CELLS it is baked again
  const held = st.tgBake?.key === key;
  if (held) {
    s2.tgBakeStale = false;
    const o = st.tgBake!.origin;
    if (Math.max(Math.abs(p.tgRing[0] - o[0]), Math.abs(p.tgRing[1] - o[1])) <= RING_REBAKE_CELLS * p.tgRing[2]) return;
  }
  // over the frame's limit (RING_BAKES_PER_FRAME): drawn shifted, or with the per-frame code, and baked in a later frame
  if (terrainState.bakesLeft <= 0) { s2.tgBakeStale = !held; retryBake(layer); return; }
  terrainState.bakesLeft--;
  const device = layer.context.device;
  const heights = textures.get(d);
  if (!heights) return;
  const n1 = p.tgRing[3] + 1;
  if (!st.tgBake) {
    if (!device.isTextureFormatRenderable('rgba32float')) { terrainState.bakeOk = false; layer.setNeedsRedraw(); return; }
    const tex = device.createTexture({ format: 'rgba32float', width: n1, height: n1,
      sampler: { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } });
    st.tgBake = { tex, fb: device.createFramebuffer({ width: n1, height: n1, colorAttachments: [tex] }), key: '', origin: [0, 0] };
  }
  let model = bakeModels.get(d);
  if (!model) {
    model = new Model(device, { id: 'terrain-ring-bake', vs: bakeVs, fs: bakeFs, modules: [terrainModule as never],
      defines: terrainState.oneTap ? { TG_ONE_TAP: 1 } : {}, topology: 'point-list', vertexCount: n1 * n1,
      parameters: { depthWriteEnabled: false, depthCompare: 'always', blend: false, cullMode: 'none' } });
    bakeModels.set(d, model);
  }
  model.setVertexCount(n1 * n1);
  model.shaderInputs.setProps({ tg: { grid: [d.x0, d.y0, d.cell_m, 1], dims: [d.nx, d.ny, year, terrainState.exag],
    ring: p.tgRing, lift: [0, 0, 0, 0], img: [0, 0, 1, 1], hole: NO_HOLE, bake: NO_SHIFT } });
  model.setBindings({ tg_tex: heights as never });
  const pass = device.beginRenderPass({ framebuffer: st.tgBake.fb as never, parameters: { viewport: [0, 0, n1, n1] }, clearColor: [0, 0, 0, 0] });
  const drawn = model.draw(pass);
  pass.end();
  // a program still linking draws nothing: the ring is drawn with the per-frame code, and baked in a later frame
  if (drawn) { st.tgBake.key = key; st.tgBake.origin = [p.tgRing[0], p.tgRing[1]]; s2.tgBakeStale = false; }
  else { s2.tgBakeStale = !held; retryBake(layer); }
}

/** Ask for the ring's update again in the next frame. deck.gl clears a layer's update flag when its update ends, so
 *  the ask is made once the update is over. */
function retryBake(layer: Layer): void {
  layer.setNeedsRedraw();
  queueMicrotask(() => { if ((layer as unknown as { internalState: unknown }).internalState) layer.setNeedsUpdate(); });
}

/** A grid of (n + 1)^2 vertices at integer (i, j). A ring (`hole`) leaves out the cells a finer ring always covers,
 *  [n/4 + band, 3n/4) on each axis, and draws the band around them, [n/4, n/4 + band) and [3n/4, 3n/4 + band), the
 *  cells the finer ring covers at only one of its two places (ringsFor), as cells with vertices of their own whose z is
 *  1 + i + 512 j: the shader drops the ones the finer ring covers this frame (RING_BAND). The band's vertices take the
 *  same grid indices as the grid's, so its edges meet the rest of the ring exactly. */
export function ringMesh(n: number, hole: boolean, band = RING_SNAP, blocked = restCut.allowed) {
  const a = n / 4, b = (3 * n) / 4, a1 = a + band, b1 = b + band;
  const inBand = (i: number, j: number) => hole && i >= a && i < b1 && j >= a && j < b1 && !(i >= a1 && i < b && j >= a1 && j < b);
  let nb = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (inBand(i, j)) nb++;
  const nv = (n + 1) * (n + 1);
  const positions = new Float32Array((nv + 4 * nb) * 3);
  for (let j = 0, v = 0; j <= n; j++) for (let i = 0; i <= n; i++, v++) { positions[v * 3] = i; positions[v * 3 + 1] = j; }
  const idx: number[] = [];
  const cellAt = new Int32Array(n * n).fill(-1);
  let w = nv;
  // by rows, or, where the rings are cut to the view, block by block (rest_cut.ts)
  const B = blocked ? RING_BLOCK : n, m = n / B, starts = new Uint32Array(m * m + 1);
  for (let bj = 0; bj < m; bj++) for (let bi = 0; bi < m; bi++) { starts[bj * m + bi] = idx.length; for (let j = bj * B; j < (bj + 1) * B; j++) for (let i = bi * B; i < (bi + 1) * B; i++) {
    if (hole && i >= a1 && i < b && j >= a1 && j < b) continue;
    cellAt[j * n + i] = idx.length;
    if (inBand(i, j)) {
      const code = 1 + i + 512 * j;
      for (let q = 0; q < 4; q++) { positions[(w + q) * 3] = i + (q & 1); positions[(w + q) * 3 + 1] = j + (q >> 1); positions[(w + q) * 3 + 2] = code; }
      idx.push(w, w + 1, w + 3, w, w + 3, w + 2);
      w += 4;
      continue;
    }
    const v = j * (n + 1) + i;
    idx.push(v, v + 1, v + n + 2, v, v + n + 2, v + n + 1);
  } }
  starts[m * m] = idx.length;
  const indices = new Uint32Array(idx);
  if (blocked) ringBlockStarts.set(indices, starts);
  meshCells.set(indices, cellAt);
  return { vertexCount: indices.length, positions, indices };
}
/** Per ring mesh (by its index array): where cell (i, j)'s six indices start, at j * n + i; -1 for a cell it leaves out. */
const meshCells = new WeakMap<Uint32Array, Int32Array>();

/** The indices of a ring mesh's cells that meet any of `boxes` (scene metres) grown by `margin`, in the mesh's own order,
 *  so the triangles drawn are the mesh's own, in its order: the pixels they draw are the same as the whole mesh's there. */
export function cellsMeeting(indices: Uint32Array, n: number, origin: [number, number], spacing: number,
  boxes: readonly (readonly number[])[], margin: number): Uint32Array {
  const cellAt = meshCells.get(indices);
  if (!cellAt) return indices;
  const mark = new Uint8Array(n * n);
  let cells = 0;
  for (const b of boxes) {
    const i0 = Math.max(0, Math.floor((b[0] - margin - origin[0]) / spacing)), i1 = Math.min(n - 1, Math.floor((b[2] + margin - origin[0]) / spacing));
    const j0 = Math.max(0, Math.floor((b[1] - margin - origin[1]) / spacing)), j1 = Math.min(n - 1, Math.floor((b[3] + margin - origin[1]) / spacing));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const c = j * n + i; if (!mark[c] && cellAt[c] >= 0) { mark[c] = 1; cells++; } }
  }
  const out = new Uint32Array(cells * 6);
  for (let c = 0, o = 0; c < n * n; c++) if (mark[c]) { out.set(indices.subarray(cellAt[c], cellAt[c] + 6), o); o += 6; }
  return out;
}

/** The ground drawn as a clipmap ring (see the header). There are only two meshes, the finest ring's and the others',
 *  whose vertices are grid indices, so the rings and their far-paint copies share them on the GPU (`ringData`). A ring
 *  with `imageFrom` draws with the picture of the ring of that id, so the land cover's is loaded once. */
export class TerrainGroundLayer extends BitmapLayer<{ ringN: number; ringHole: boolean; imageFrom: string }> {
  static layerName = 'TerrainGroundLayer';
  static defaultProps = { ...BitmapLayer.defaultProps, ringN: { type: 'number', value: RING_N }, ringHole: { type: 'boolean', value: true },
    imageFrom: { type: 'string', value: '' } } as never;
  _createMesh() {
    const { ringHole, data } = this.props as unknown as { ringHole: boolean; data: ReturnType<typeof ringData> };
    for (const [key, a] of Object.entries(data.attributes)) toGpu(this.context.device, a, key === 'indices');
    return meshFor(ringHole) as never;
  }
  draw(opts: unknown): void {
    const p = this.props as unknown as { ringHole: boolean; tgRing?: number[]; fpCells?: unknown };
    if (!restCut.on || !p.tgRing || p.fpCells) { this.drawRing(opts); return; }
    drawRing(this, p.tgRing, meshFor(p.ringHole).indices, () => this.drawRing(opts));
  }
  private drawRing(opts: unknown): void {
    const from = (this.props as unknown as { imageFrom: string }).imageFrom;
    if (!from) { super.draw(opts as never); return; }
    const image = this.context.layerManager.getLayers().find(l => l.id === from)?.props as { image?: unknown } | undefined;
    const st = this.state as unknown as { model?: Model; coordinateConversion: number; bounds: number[] };
    const p = this.props as unknown as { desaturate: number; tintColor: number[]; transparentColor: number[] };
    if (!image?.image || !st.model) return;
    dropPixels(image.image);
    // deck.gl 9.4 BitmapLayer.draw, with the other layer's picture
    st.model.shaderInputs.setProps({ bitmap: { bitmapTexture: image.image, bounds: st.bounds, coordinateConversion: st.coordinateConversion,
      desaturate: p.desaturate, tintColor: p.tintColor.slice(0, 3).map(x => x / 255), transparentColor: p.transparentColor.map(x => x / 255) } });
    st.model.draw(this.context.renderPass);
  }
}
/** The rings' data per mesh, as binary attributes: the grid indices in 32-bit floats, which hold them exactly, and one
 *  texture coordinate for all (the shader works a vertex's out from its place). */
const ringDatas = new Map<boolean, { length: number; attributes: Record<string, GpuAttr> }>();
function ringData(hole: boolean) {
  let d = ringDatas.get(hole);
  if (!d) {
    const m = meshFor(hole);
    ringDatas.set(hole, d = { length: 0, attributes: { indices: { value: m.indices, size: 1 }, positions: { value: m.positions, size: 3 },
      texCoords: { constant: true, value: new Float32Array(2), size: 2 } as unknown as GpuAttr } });
  }
  return d;
}

/** A far-paint copy of a ring (withTerrain paintRings): with `fpCells`, it draws only those of the ring's cells, from an
 *  index buffer of its own that replaces the whole mesh's at each draw. */
export class FarPaintRingLayer extends TerrainGroundLayer {
  static layerName = 'FarPaintRingLayer';
  draw(opts: unknown): void {
    const sel = (this.props as unknown as { fpCells?: FpCells }).fpCells;
    const st = this.state as unknown as { model?: Model; fpSel?: FpCells; fpBuf?: { destroy(): void } | null };
    if (sel && st.model) {
      if (st.fpSel !== sel) {
        st.fpBuf?.destroy();
        st.fpBuf = sel.indices.length ? this.context.device.createBuffer({ usage: Buffer.INDEX, data: sel.indices }) : null;
        st.fpSel = sel;
      }
      if (!st.fpBuf) return;
      st.model.setIndexBuffer(st.fpBuf as never);
      st.model.setVertexCount(sel.indices.length);
    }
    super.draw(opts as never);
  }
  finalizeState(context: never): void {
    (this.state as unknown as { fpBuf?: { destroy(): void } | null }).fpBuf?.destroy();
    super.finalizeState(context);
  }
}
interface FpCells { key: string; indices: Uint32Array }
const meshes = new Map<boolean, ReturnType<typeof ringMesh>>();
const meshFor = (hole: boolean) => { let m = meshes.get(hole); if (!m) meshes.set(hole, m = ringMesh(RING_N, hole)); return m; };
/** Per far-paint copy, its last cell selection, kept while its ring and the painted boxes stay the same. */
const fpCells: (FpCells | undefined)[] = [];
let fpBoxes: Float64Array = new Float64Array(0), fpGen = 0;
/** A generation number that changes when the painted boxes' contents change. */
function fpBoxesGen(boxes: readonly (readonly number[])[]): number {
  let same = fpBoxes.length === boxes.length * 4;
  for (let i = 0; same && i < boxes.length; i++) for (let q = 0; q < 4; q++) if (fpBoxes[i * 4 + q] !== boxes[i][q]) { same = false; break; }
  if (same) return fpGen;
  fpBoxes = new Float64Array(boxes.length * 4);
  boxes.forEach((b, i) => fpBoxes.set(b.slice(0, 4), i * 4));
  return ++fpGen;
}

export interface Ring { origin: [number, number]; spacing: number; /** the cells the finer ring covers: i0, j0, i1, j1 */ hole: number[] }
/** The rings for a view: origin and spacing per level, finest first. Each ring snaps to RING_SNAP times twice its own
 *  spacing around the focus, so its vertices keep to the 5 m lattice as the camera moves and the finest ring always
 *  surrounds the focus; a finer ring then lies on its coarser ring's lattice, n/4 or n/4 + RING_SNAP of the coarser
 *  ring's cells in from its origin on each axis, and covers half its width (`hole`, ringMesh's band). */
export function ringsFor(t: TerrainData, focus: [number, number], zoom: number, lat: number): Ring[] {
  const mpp = 40075016.7 * Math.cos(lat * Math.PI / 180) / (512 * 2 ** zoom);   // metres per CSS pixel at the focus
  let s0 = t.cell_m;
  while (s0 < terrainState.ringPx * mpp) s0 *= 2;
  const span = Math.max(t.nx, t.ny) * t.cell_m;
  const spacings: number[] = [s0];
  while (RING_N * spacings[spacings.length - 1] < 2 * span) spacings.push(spacings[spacings.length - 1] * 2);
  const out: Ring[] = spacings.map(s => {
    const S = 2 * RING_SNAP * s;
    return { origin: [Math.floor(focus[0] / S) * S - (RING_N / 2) * s, Math.floor(focus[1] / S) * S - (RING_N / 2) * s], spacing: s, hole: [0, 0, 0, 0] };
  });
  for (let k = 1; k < out.length; k++) {
    const f = out[k - 1], c = out[k];
    const hx = (f.origin[0] - c.origin[0]) / c.spacing, hy = (f.origin[1] - c.origin[1]) / c.spacing;
    c.hole = [hx, hy, hx + RING_N / 2, hy + RING_N / 2];
  }
  return out;
}

/** Each building ring's base: the lowest ground under its outline in the year it was built. Cached per bundle. */
const baseCache = new WeakMap<object, Float32Array>();
const rangeCache = new WeakMap<TerrainData, [number, number]>();
/** The lowest and highest ground in the terrain (today's and before any dated change), for culling by box. */
export function groundRange(t: TerrainData): [number, number] {
  let hit = rangeCache.get(t);
  if (hit) return hit;
  const { lo, hi } = packOf(t);
  hit = [lo * terrainState.exag, hi * terrainState.exag];
  rangeCache.set(t, hit);
  return hit;
}

export function ringBases(t: TerrainData, b: LayerData): Float32Array {
  let out = baseCache.get(b);
  if (out) return out;
  out = basesOf(t, b, terrainState.exag);
  baseCache.set(b, out);
  return out;
}
/** Remember bases made elsewhere (prep.ts), as ringBases would its own. */
export function seedBases(b: LayerData, bases: Float32Array): void { baseCache.set(b, bases); }

// --- the post-process: every layer of a frame onto the terrain --------------------------------------------------------
// 'low' and 'tall': the far band's faces and the tall buildings, in units (scene/lod.ts), grounded by each vertex's ring like the roofs
const BUILDING_FAMILY = new Set(['buildings', 'shadows', 'contact-shade', 'landmarks', 'landmark-shadows', 'gable-roofs', 'measured-roofs', 'rooftops', 'roofs', 'low', 'tall']);
const WATER_LIKE = new Set(['water', 'shoreline']);
const FLAT_KEEP = new Set(['land-0']);
/** Solid objects drawn above the ground that write depth (the block-scale street's cars, walkers, steps, and kerbs, and the subway entrances):
 *  draped with depth kept, or their own parts would show through each other. */
const SOLID = /^street-.*-solid$|^street-(curb|deck)|^entrances$/;
/** Solid objects with their own per-vertex heights (`getTgZ` in their data): an elevated railway's deck and supports
 *  (scene/elevated.ts). They keep their depth. */
const SOLID_PATH = new Set(['rail-deck', 'rail-supports']);
const DROP = new Set(['relief']);   // the ground is lit by its own slope (ring shader)
const M_PER_DEG_LAT = 111_319.49;

interface Exts { baked: Record<'path' | 'pathSolid' | 'drape' | 'solid' | 'drapePoly' | 'drapePark' | 'water' | 'cap', TerrainExtension>; path: TerrainExtension; pathSolid: TerrainExtension; drape: TerrainExtension; solid: TerrainExtension; drapePoly: TerrainExtension; drapePark: TerrainExtension; water: TerrainExtension; cap: TerrainExtension; base: TerrainExtension; ring: TerrainExtension; ringPlain: TerrainExtension; ringBake: TerrainExtension; ringPlainBake: TerrainExtension }
const extsFor = new WeakMap<TerrainData, Exts>();
function exts(t: TerrainData): Exts {
  let e = extsFor.get(t);
  if (!e) {
    e = {
      drape: new TerrainExtension({ mode: 'drape', bias: TG_BIAS_M, data: t }),
      solid: new TerrainExtension({ mode: 'drape', bias: TG_SOLID_BIAS_M, data: t }),
      drapePoly: new TerrainExtension({ mode: 'drape', bias: TG_POLY_BIAS_M, data: t, hideCut: true }),
      drapePark: new TerrainExtension({ mode: 'drape', bias: TG_PARK_BIAS_M, data: t, hideCut: true }),
      path: new TerrainExtension({ mode: 'path', bias: TG_BIAS_M, data: t }),
      pathSolid: new TerrainExtension({ mode: 'path', bias: TG_SOLID_BIAS_M, data: t }),
      water: new TerrainExtension({ mode: 'drape', lift: TG_WATER_LIFT_M, bias: TG_BIAS_M, data: t }),
      // a cap's deck stands at the grade the trench was cut from; its marks come lifted by deck_z_m (projects.ts), a
      // flat-world stand-in for the trench's depth, which the terrain replaces
      cap: new TerrainExtension({ mode: 'drape', lift: CAP_DECK_LIFT_M - CAP_FLAT_DECK_Z_M, bias: TG_BIAS_M, grade: true, data: t }),
      base: new TerrainExtension({ mode: 'base', data: t }),
      ring: new TerrainExtension({ mode: 'ring', data: t, worldVaryings: ['lc_world'] }),
      ringPlain: new TerrainExtension({ mode: 'ring', data: t }),
      ringBake: new TerrainExtension({ mode: 'ring', data: t, worldVaryings: ['lc_world'], bake: true }),
      ringPlainBake: new TerrainExtension({ mode: 'ring', data: t, bake: true }),
      // the page's draped layers with each vertex's ground worked out once (drapeGround; TerrainFrame.drapeBake)
      baked: {
        drape: new TerrainExtension({ mode: 'drape', bias: TG_BIAS_M, data: t, bake: true }),
        solid: new TerrainExtension({ mode: 'drape', bias: TG_SOLID_BIAS_M, data: t, bake: true }),
        drapePoly: new TerrainExtension({ mode: 'drape', bias: TG_POLY_BIAS_M, data: t, hideCut: true, bake: true }),
        drapePark: new TerrainExtension({ mode: 'drape', bias: TG_PARK_BIAS_M, data: t, hideCut: true, bake: true }),
        path: new TerrainExtension({ mode: 'path', bias: TG_BIAS_M, data: t, bake: true }),
        pathSolid: new TerrainExtension({ mode: 'path', bias: TG_SOLID_BIAS_M, data: t, bake: true }),
        water: new TerrainExtension({ mode: 'drape', lift: TG_WATER_LIFT_M, bias: TG_BIAS_M, data: t, bake: true }),
        cap: new TerrainExtension({ mode: 'drape', lift: CAP_DECK_LIFT_M - CAP_FLAT_DECK_Z_M, bias: TG_BIAS_M, grade: true, data: t, bake: true }),
      },
    };
    extsFor.set(t, e);
  }
  return e;
}

type BinAttr = { value: Float32Array | Uint8Array; size: number; normalized?: boolean };
type Bin = { length: number; startIndices: Uint32Array; attributes: Record<string, BinAttr> };
const based = new WeakSet<object>();
const ROOFS = new Set(['roofs', 'gable-roofs', 'measured-roofs', 'rooftops']);

/** How a landmark part whose underside stands `foot` metres over the ground, its top at `top`, casts its shadow: the
 *  shadow layer (look/shadows.ts) pushes a wall's foot nowhere and its top along the sun, so the part's outline is slid
 *  by [dx, dy] to where its underside's shade falls, and `span` is what is left to push. The sun is the shader's
 *  (SUN_DIRECTION, one direction for the whole scene and all its years), and so is the cap on the push (SHADOW_MAX_M). */
export function raisedCast(foot: number, top: number): { dx: number; dy: number; span: number } {
  const [x, y, z] = SUN_DIRECTION, per = 1 / Math.max(-z, 0.05), cap = SHADOW_MAX_M / (Math.hypot(x, y) * per);   // cap: the height whose push is SHADOW_MAX_M
  const f = Math.min(foot, cap);
  return { dx: x * per * f, dy: y * per * f, span: Math.min(top, cap) - f };
}

/** Per-vertex bases for a building-family layer's data, added to the data object once (its identity is kept, so
 *  deck.gl does not rebuild the layer's other attributes; DESIGN.md 14.1). */
export function addBases(t: TerrainData, id: string, data: Bin, b: LayerData, owners: (id: string) => Uint32Array | null): void {
  if (based.has(data) || !data?.attributes) return;
  const si = data.startIndices, nv = si[data.length];
  const owner = owners(id);
  // on the page a layer may be one tile of its kind (scene/tiles.ts slice): its rings and vertices start at the range's
  const r = (data as Bin & { range?: Range }).range, i0 = r?.i0 ?? 0, v0 = r?.v0 ?? 0;
  if (!owner && r && (id === 'buildings' || id === 'shadows' || id === 'contact-shade')) {
    const all = footBases(id, ringBases(t, b), b), rest = ringBases(t, b);
    const rb = all === rest || all.subarray(i0, i0 + data.length).every((v, i) => v === rest[i0 + i]) ? rest : all;   // the kinds drawn from one tile share it (gpu_data.ts)
    data.attributes.getTgBase = sharedAttr(rb, `${r.v0}:${r.v1}`, () => {
      const out = new Float32Array(nv);
      for (let i = 0; i < data.length; i++) out.fill(rb[i0 + i], si[i], si[i + 1]);
      return { value: out, size: 1, ...(rb === rest ? {} : { room: LIFT_ROOM_M }) };
    }) as BinAttr;
    based.add(data);
    return;
  }
  const out = new Float32Array(nv);
  if (owner) {
    const rb = ringBases(t, b);
    if (ROOFS.has(id)) for (let i = 0; i < data.length; i++) out.fill(rb[owner[i0 + i]], si[i], si[i + 1]);   // theirs is by polygon
    else for (let v = 0; v < nv; v++) out[v] = rb[owner[v0 + v]];
  } else if (data.length === b.count && (id === 'buildings' || id === 'shadows' || id === 'contact-shade')) {
    const rb = footBases(id, ringBases(t, b), b);
    for (let i = 0; i < data.length; i++) out.fill(rb[i], si[i], si[i + 1]);
  } else {
    // a subset (the landmarks): its parts, grouped, from the layer's own outlines and years; which are raised ground
    // and how tall, from the bundle's landmark parts (tier 1, in order), when the subset is all of them
    const tier = b.arrays.tier as Uint8Array | undefined, conf = b.arrays.conf as Uint8Array | undefined;
    const hb = b.arrays.height as Float32Array | undefined;
    let parts: { platform: boolean; height: number }[] | undefined;
    if (tier && conf && hb) {
      const p: { platform: boolean; height: number }[] = [];
      for (let i = 0; i < b.count; i++) if (tier[i] === 1) p.push({ platform: (conf[i] & PLATFORM_BIT) !== 0, height: hb[i] });
      if (p.length === data.length) parts = p;
    }
    const g = landmarkGroups(t, data, parts), raise = (data as Bin & { raise?: Float32Array }).raise;   // layers.ts landmarkSubset
    // a part over a bank keeps its top and has its walls run down to its own ground (a raised part has none under it)
    const high = data.attributes.getElevation?.value as Float32Array | undefined;
    let tall: Float32Array | undefined;
    // the shadows are cast on the ground under each part: a raised one's from its underside's height over it, by an
    // outline of the shadow layer's own, slid along the sun (the outlines the other layers and the groups read stay)
    const casts = id === 'landmark-shadows' && !!high, poly = data.attributes.getPolygon;
    let slid: Float32Array | undefined;
    for (let i = 0; i < data.length; i++) {
      if (casts && (raise?.[i] ?? 0) > 0) {
        const foot = raise![i] + g.drop[i], cast = raisedCast(foot, foot + high![si[i]]);
        slid ??= (poly.value as Float32Array).slice(); tall ??= high!.slice();
        for (let v = si[i]; v < si[i + 1]; v++) { slid[v * poly.size] += cast.dx; slid[v * poly.size + 1] += cast.dy; }
        out.fill(g.base[i] - g.drop[i], si[i], si[i + 1]); tall.fill(cast.span, si[i], si[i + 1]);
        continue;
      }
      const up = raise?.[i] ?? 0, down = up > 0 || !high ? 0 : g.drop[i];
      out.fill(g.base[i] + up - down, si[i], si[i + 1]);
      if (down > 0) { tall ??= high!.slice(); for (let v = si[i]; v < si[i + 1]; v++) tall[v] += down; }
    }
    if (tall) data.attributes.getElevation = { ...data.attributes.getElevation, value: tall };
    if (slid) data.attributes.getPolygon = { ...poly, value: slid };
  }
  data.attributes.getTgBase = { value: out, size: 1 };
  based.add(data);
}

/** The bases of the shade on the ground: a part over a street shades the road under it, not the air at its underside (its height is its own, so its
 *  shadow is a little short). */
const shadeCache = new WeakMap<Float32Array, Float32Array>();
/** Metres such a part may start over its base (`material` is a byte of quarter metres; over_street.py lifts none this far): the room its tile's
 *  boxes leave over the shade, since the kinds drawn from a tile share them (building_cut.ts). */
const LIFT_ROOM_M = 16;
function footBases(id: string, rb: Float32Array, b: LayerData): Float32Array {
  if (id !== 'shadows' && id !== 'contact-shade') return rb;
  let hit = shadeCache.get(rb);
  if (!hit) {
    hit = rb;
    for (let i = 0; i < b.count; i++) {
      const up = liftOf(b, i);
      if (up) { if (hit === rb) hit = rb.slice(); hit[i] -= up; }
    }
    shadeCache.set(rb, hit);
  }
  return hit;
}

const NO_LINES: never[] = [];
/** The same for lines drawn on buildings' parts: each line takes the base of its part's ring, which the
 *  page has moved into its tile (scene/tiles.ts). */
function addSeatBases(t: TerrainData, data: Bin & { rings: Uint32Array }, b: LayerData): void {
  if (based.has(data)) return;
  const rb = ringBases(t, b), moved = (b as TiledData).moved, si = data.startIndices, out = new Float32Array(si[data.length]);
  for (let i = 0; i < data.length; i++) out.fill(rb[moved ? moved[data.rings[i]] : data.rings[i]], si[i], si[i + 1]);
  data.attributes.getTgBase = { value: out, size: 1 };
  based.add(data);
}

/** Landmark parts that touch (boxes within LANDMARK_TOUCH_M) and stand at the same time are one landmark, whose part
 *  heights share one datum (the Art Museum's terrace, stair, wings, and roofs; a tower's setbacks): each group stands
 *  on the lowest ground under its parts (`landmarkDatum`), each part taken in its own year. `drop` is how far each part's
 *  own ground lies under that. `boxes` holds each group's box and base, for the landmark roofs. The last groups made are
 *  kept for those roofs (`withTerrain`). */
const LANDMARK_TOUCH_M = 3;   // heuristic
/** A landmark part whose lowest ground lies this far (metres, at true scale) under the middle one of its landmark's parts
 *  stands over a bank: 30th Street Station's north-west corner, at the foot of a ramp 7 m under its plaza. # heuristic:
 *  over the 2.5 m that Boathouse Row's own slope takes, the most of any other landmark without a terrace */
export const LANDMARK_BANK_M = 4;
/** The height a landmark stands at, from the lowest ground under each of its parts: the lowest of them, leaving out the
 *  parts over a bank, since the heights are measured from the ground around it and would sink with that corner. A landmark
 *  with a terrace or a stair of its own (`terraced`) climbs its hill by those, from its lowest ground. */
export function landmarkDatum(own: number[], terraced: boolean, exag: number): number {
  const lowest = Math.min(...own);
  if (terraced) return lowest;
  const mid = [...own].sort((a, b) => a - b)[own.length >> 1];
  return Math.min(...own.filter(g => g >= mid - LANDMARK_BANK_M * exag));
}
interface LmGroups { base: Float32Array; drop: Float32Array; boxes: [number, number, number, number, number][] }
const groupCache = new WeakMap<Bin, LmGroups>();
let lastGroups: LmGroups | null = null;
/** The conf byte's bit for a landmark part that is raised ground, a terrace or a stair (pipeline/export.py PLATFORM_BIT). */
const PLATFORM_BIT = 128;
/** `parts`, per part: is it raised ground, and its height. Such a part is ground, so it takes the ground's exaggeration:
 *  its base is lifted by (exag - 1) times its height, its top meeting the hill as drawn, and a part standing on it (its
 *  box's centre inside the platform's box) is lifted by (exag - 1) times the tallest such platform, so the Art Museum
 *  stands on its terrace and its stair climbs the hill at any exaggeration. The roofs' base (`boxes`) is the group's
 *  buildings'. */
function landmarkGroups(t: TerrainData, data: Bin, parts?: { platform: boolean; height: number }[]): LmGroups {
  const hit = groupCache.get(data);
  if (hit) return (lastGroups = hit);
  const si = data.startIndices, n = data.length;
  const pos = data.attributes.getPolygon.value as Float32Array, size = data.attributes.getPolygon.size;
  const fv = data.attributes.getFilterValue?.value as Float32Array | undefined;
  const box = new Float64Array(n * 4), own = new Float64Array(n), yr0 = new Float64Array(n), yr1 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    yr0[i] = fv ? fv[si[i] * 2] : 2026; yr1[i] = fv ? fv[si[i] * 2 + 1] : 9999;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, m = Infinity;
    for (let v = si[i]; v < si[i + 1]; v++) {
      const x = pos[v * size], y = pos[v * size + 1];
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      m = Math.min(m, groundAt(t, x, y, yr0[i]));
    }
    box.set([x0, y0, x1, y1], i * 4); own[i] = Number.isFinite(m) ? m : 0;
  }
  const up = Array.from({ length: n }, (_, i) => i);
  const find = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const d = LANDMARK_TOUCH_M;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (box[i * 4] - d > box[j * 4 + 2] || box[j * 4] - d > box[i * 4 + 2] || box[i * 4 + 1] - d > box[j * 4 + 3] || box[j * 4 + 1] - d > box[i * 4 + 3]) continue;
    if (yr0[i] > yr1[j] || yr0[j] > yr1[i]) continue;
    up[find(i)] = find(j);
  }
  const members = new Map<number, number[]>(), gbox = new Map<number, [number, number, number, number]>();
  for (let i = 0; i < n; i++) {
    const r = find(i), of = members.get(r);
    if (of) of.push(i); else members.set(r, [i]);
    const b = gbox.get(r) ?? [Infinity, Infinity, -Infinity, -Infinity];
    gbox.set(r, [Math.min(b[0], box[i * 4]), Math.min(b[1], box[i * 4 + 1]), Math.max(b[2], box[i * 4 + 2]), Math.max(b[3], box[i * 4 + 3])]);
  }
  const ex = terrainState.exag, low = new Map<number, number>();
  for (const [r, of] of members) low.set(r, landmarkDatum(of.map(i => own[i]), of.some(i => parts?.[i].platform), ex));
  const base = new Float32Array(n), drop = new Float32Array(n);
  for (let i = 0; i < n; i++) { base[i] = low.get(find(i))!; drop[i] = Math.max(0, base[i] - own[i]); }
  const lift = new Map<number, number>();   // per group: its buildings' lift, for the roofs
  if (parts && ex !== 1) {
    for (let i = 0; i < n; i++) {
      let up = 0;
      if (parts[i].platform) up = (ex - 1) * parts[i].height;
      else {
        const cx = (box[i * 4] + box[i * 4 + 2]) / 2, cy = (box[i * 4 + 1] + box[i * 4 + 3]) / 2;
        for (let j = 0; j < n; j++) {
          if (!parts[j].platform || find(j) !== find(i)) continue;
          if (cx >= box[j * 4] && cx <= box[j * 4 + 2] && cy >= box[j * 4 + 1] && cy <= box[j * 4 + 3]) up = Math.max(up, (ex - 1) * parts[j].height);
        }
        lift.set(find(i), Math.max(lift.get(find(i)) ?? 0, up));
      }
      base[i] += up;
    }
  }
  const out: LmGroups = { base, drop, boxes: [...gbox].map(([r, b]) => [...b, low.get(r)! + (lift.get(r) ?? 0)] as [number, number, number, number, number]) };
  groupCache.set(data, out);
  return (lastGroups = out);
}

/** A landmark roof's base: its landmark's (the group whose box holds the roof's centre), else the lowest ground under it. */
const roofBase = new WeakMap<object, number>();
function landmarkRoofBase(t: TerrainData, r: { polygon: [number, number, number][]; start: number }): number {
  const hit = roofBase.get(r);
  if (hit !== undefined) return hit;
  const cx = r.polygon.reduce((a, q) => a + q[0], 0) / r.polygon.length, cy = r.polygon.reduce((a, q) => a + q[1], 0) / r.polygon.length;
  const g = lastGroups?.boxes.find(b => cx >= b[0] - 1 && cx <= b[2] + 1 && cy >= b[1] - 1 && cy <= b[3] + 1);
  const z = g ? g[4] : Math.min(...r.polygon.map(q => groundAt(t, q[0], q[1], r.start)));
  roofBase.set(r, z);
  return z;
}

let plainImage: HTMLCanvasElement | null = null;
function plainCanvas(rgb: number[]): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const c = cv.getContext('2d')!; c.fillStyle = `rgb(${rgb.slice(0, 3).join(',')})`; c.fillRect(0, 0, 1, 1);
  return cv;
}
const paintHaze = new HazeExtension();
/** The plain rings' bounds, kept as one array per bundle: a new array each frame would make deck.gl rebuild every ring. */
const plainBounds = new WeakMap<TerrainData, number[]>();

export interface TerrainFrame {
  data: TerrainData; buildings: LayerData; origin: [number, number];
  view: { longitude: number; latitude: number; zoom: number };
  /** Whose each polygon of the roof geometries is (look/roofs.ts, look/rooftops.ts), or each vertex of a level-of-detail set, by layer id. */
  owners: (id: string) => Uint32Array | null;
  landColor: number[];
  /** The land-cover layer's image (its URL), which the rings draw. */
  landcoverImage?: unknown;
  /** Per-vertex profiles of the grade-separated lines, by layer id (applyProfiles). */
  paths?: Record<string, Float32Array>;
  /** Per vertex of the same lines, the height a structure adds over its carrier (applyProfiles `tgo`), by layer id. */
  pathOffsets?: Record<string, Float32Array>;
  /** Illustrative detail on (DESIGN.md 2 rule 8): the planted banks of cuts (TG_BANK_*). Default on. */
  illustrative?: boolean;
  /** The page: a ring once made stays in the list, hidden while the view needs fewer (see `ringsKept`). */
  keepRings?: boolean;
  /** Debug (`?ringplain=1`, render/frame_split.mjs): the rings in the land's plain colour, without the land cover's
   *  image and shading, with the same vertices, to tell the rings' per-pixel cost from the rest of theirs. */
  ringPlain?: boolean;
  /** The page (`?ringbake=0` turns it off): each ring's heights and slopes worked out once when it moves or the year
   *  turns (bakeRing), not in every vertex every frame. A render draws without it. */
  ringBake?: boolean;
  /** The page (`?drapebake=0` turns it off): the draped layers' ground worked out once per vertex (drapeGround), not
   *  read from the heights in every vertex every frame. A render draws without it. */
  drapeBake?: boolean;
  /** The page: the ground's rings drawn again after its overlays, with the far band's paint (scene/far_paint.ts);
   *  `draw`, whether they draw this frame. Left out, no copies are made. */
  farPaint?: { draw: boolean; upload?: boolean };
}

/** The most rings a view has needed so far (withTerrain, TerrainFrame.keepRings). The count changes with the zoom, and a
 *  ring layer left out of the list is finalized: coming back costs its mesh and its own texture of the image, some
 *  17 MB uploaded and 300 to 450 ms in one frame, at each zoom across the threshold (reports/jitter.md). Hidden, it
 *  costs nothing to draw. */
let ringsKept = 0;

/** Each building-family layer's copy on the ground, by the layer it was made from (a weak map: the copy goes with it). */
const grounded = new WeakMap<Layer, { base: TerrainExtension; layer: Layer }>();

/** Every other layer's copy on the ground, likewise (scene/same_layers.ts). */
const copies: Copies = new WeakMap();
/** A layer on the ground: with one extension more, and `more` props, which follow from the layer's own. */
const withExt = (l: Layer, extList: LayerExtension[], ext: TerrainExtension, more: object = {}): Layer =>
  copyOf(copies, l, [ext], () => l.clone({ extensions: [...extList, ext], ...more } as never));

/** Whether ring k of the frame meets a far, painted tile (far_paint.ts `boxes`) outside the finer ring it surrounds. */
function ringMeetsPaint(rings: Ring[], k: number): boolean {
  const box = (r: Ring) => [r.origin[0], r.origin[1], r.origin[0] + r.spacing * RING_N, r.origin[1] + r.spacing * RING_N];
  const o = box(rings[k]), h = k > 0 ? box(rings[k - 1]) : null;
  return farPaint.boxes.some(b => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]
    && !(h && b[0] >= h[0] && b[2] <= h[2] && b[1] >= h[1] && b[3] <= h[3]));
}

export function withTerrain(layers: Layer[], f: TerrainFrame): Layer[] {
  const t = f.data, e = exts(t);
  terrainState.on = true;
  terrainState.bank = f.illustrative !== false;
  const out: Layer[] = [];
  const mLon = M_PER_DEG_LAT * Math.cos(f.origin[1] * Math.PI / 180);
  const focus: [number, number] = [(f.view.longitude - f.origin[0]) * mLon, (f.view.latitude - f.origin[1]) * M_PER_DEG_LAT];
  const rings = ringsFor(t, focus, f.view.zoom, f.view.latitude);
  terrainState.levels = rings.length;
  const groundRings = (src: Layer | null): Layer[] => {
    const p = (src?.props ?? {}) as Record<string, unknown>;
    // an async prop reads null on a layer deck.gl has not set up, so the image comes from the frame, not from `src`
    let image: unknown = f.landcoverImage ?? null, bounds = p.bounds as number[] | undefined, extList = (p.extensions as LayerExtension[] | undefined) ?? [];
    if (!src) {
      if (!plainImage) plainImage = plainCanvas(f.landColor);
      image = plainImage;
      if (!plainBounds.has(t)) plainBounds.set(t, [t.x0, t.y0, t.x0 + t.nx * t.cell_m, t.y0 + t.ny * t.cell_m]);
      bounds = plainBounds.get(t);
    }
    const b = bounds as number[];
    // the whole year the rings are baked for (the shader's year tests are against whole years, in float32)
    const tgYear = Math.floor(Math.fround(lookState.year));
    // the ring extension goes before the haze, so the slope's shading is hazed with the rest
    const hazeAt = extList.findIndex(x => (x.constructor as { extensionName?: string }).extensionName === 'HazeExtension');
    const bake = !!f.ringBake && terrainState.bakeOk;
    const ringExt = bake ? (src ? e.ringBake : e.ringPlainBake) : src ? e.ring : e.ringPlain;
    const list = hazeAt >= 0 ? [...extList.slice(0, hazeAt), ringExt, ...extList.slice(hazeAt)] : [...extList, ringExt];
    if (f.keepRings) ringsKept = Math.max(ringsKept, rings.length);
    // a ring kept past the view's count is drawn nowhere; it keeps the coarsest ring's place, so its props stay put
    const all = f.keepRings && ringsKept > rings.length ? [...rings, ...Array(ringsKept - rings.length).fill(rings[rings.length - 1])] : rings;
    made = { all, bake, b, cs: p.coordinateSystem, co: p.coordinateOrigin, tgYear };
    return all.map((r, k) => sameLayer(TerrainGroundLayer, {
      id: `terrain-ring-${k}`, coordinateSystem: (p.coordinateSystem ?? COORDINATE_SYSTEM.METER_OFFSETS) as never,
      coordinateOrigin: (p.coordinateOrigin ?? [f.origin[0], f.origin[1], 0]) as never,
      data: ringData(k > 0) as never, image: (k > 0 ? null : image) as never, imageFrom: k > 0 ? 'terrain-ring-0' : '',
      bounds: b as never, pickable: false, ringN: RING_N, ringHole: k > 0, visible: k < rings.length,
      extensions: list, parameters: terrainState.ringDepth ? { depthCompare: 'less-equal', depthWriteEnabled: true, cullMode: 'none' } : { depthCompare: 'always', depthWriteEnabled: false, cullMode: 'none' },
      tgRing: [r.origin[0], r.origin[1], r.spacing, RING_N], tgHole: r.hole, tgImg: [b[0], b[1], b[2] - b[0], b[3] - b[1]],
      ...(bake ? { tgYear } : {}),
    } as never));
  };
  // a draped layer's extension: with its ground worked out once where the page asks for it and the layer can (T2)
  const dext = (l: Layer, k: keyof Exts['baked']): TerrainExtension => {
    if (!f.drapeBake || !drapeable(l)) return e[k];
    return addDrapeGround(t, (l.props as unknown as { data?: Bin }).data) ? e.baked[k] : e[k];
  };
  let made: { all: Ring[]; bake: boolean; b: number[]; cs: unknown; co: unknown; tgYear: number } | null = null;
  // the far band's paint: each ring again, after the ground's overlays and before the buildings, with no image of its
  // own (a pixel), the ring's own bake, and depth tested but not written, nudged toward the camera so it lies on its ring
  const paintRings = (): Layer[] => {
    if (!f.farPaint || !made) return [];
    const m = made;
    if (!plainImage) plainImage = plainCanvas(f.landColor);
    const list = [m.bake ? e.ringBake : e.ring, farPaintExt, paintHaze];
    // each copy draws only its cells within reach of a painted far tile, in view or not, as the shader paints them: a
    // building's paint lies inside its tile's box, but a texel (farPaint.current.texelM) can reach past its building's outline; twice that is the margin
    const gen = fpBoxesGen(farPaint.paintBoxes), margin = 2 * (farPaint.current?.texelM ?? 0) + 1;
    const cellsFor = (r: Ring, k: number): FpCells | undefined => {
      if (!terrainState.fpCull) return undefined;
      const key = `${r.origin[0]},${r.origin[1]},${r.spacing},${k > 0},${gen},${margin}`;
      if (fpCells[k]?.key !== key) fpCells[k] = { key, indices: cellsMeeting(meshFor(k > 0).indices, RING_N, r.origin, r.spacing, farPaint.paintBoxes, margin) };
      return fpCells[k];
    };
    // the first copy also draws while a unit's raster waits to go to the GPU, which its draw does (far_paint.ts upload)
    const shown = m.all.map((_, k) => f.farPaint!.draw && k < rings.length && (ringMeetsPaint(rings, k) || (k === 0 && !!f.farPaint!.upload)));
    // the first copy drawn hands the paint's changes to the GPU (far_paint.ts upload), the near tiles' mask among them
    const up = shown.indexOf(true);
    return m.all.map((r, k) => sameLayer(FarPaintRingLayer, {
      id: `far-paint-${k}`, coordinateSystem: (m.cs ?? COORDINATE_SYSTEM.METER_OFFSETS) as never,
      coordinateOrigin: (m.co ?? [f.origin[0], f.origin[1], 0]) as never,
      data: ringData(k > 0) as never, image: plainImage as never, bounds: m.b as never, pickable: false, ringN: RING_N, ringHole: k > 0,
      visible: shown[k], fpUpload: k === up,
      extensions: list, parameters: { depthCompare: 'less-equal', depthWriteEnabled: false, cullMode: 'none', depthBias: -1, depthBiasSlopeScale: -1 },
      tgRing: [r.origin[0], r.origin[1], r.spacing, RING_N], tgHole: r.hole, tgImg: [m.b[0], m.b[1], m.b[2] - m.b[0], m.b[3] - m.b[1]],
      tgBakeFrom: `terrain-ring-${k}`, ...(m.bake ? { tgYear: m.tgYear } : {}),
      fpCells: k < rings.length ? cellsFor(r, k) : undefined,
    } as never));
  };
  let painted = false;
  let placed = false;
  for (const l of layers) {
    const id = l.id.split('#')[0];
    if (DROP.has(id)) continue;
    if (id === 'landcover') { out.push(...groundRings(f.ringPlain ? null : l)); placed = true; continue; }
    // the scene's land, flat at z 0, is the backdrop: it writes no depth, so the ground and water drawn after it show
    // where they lie below sea level (the tidal rivers' surface, a cut); with depth it hid them
    if (FLAT_KEEP.has(id)) {
      const p0 = (l.props as unknown as { parameters?: Record<string, unknown> }).parameters ?? {};
      out.push(copyOf(copies, l, [], () => l.clone({ parameters: { ...p0, depthWriteEnabled: false } } as never)));
      continue;
    }
    if (id.startsWith('traffic-') || id.startsWith('trees-')) { out.push(l); continue; }   // traffic, measured trees: absolute (trafficGroundFor, scene/trees.ts)
    if (!placed && (id === 'ground' || id === 'ground-tint' || id.startsWith('county') || id.startsWith('city-'))) {
      out.push(...groundRings(null)); placed = true;
    }
    const p = l.props as unknown as { extensions?: LayerExtension[]; parameters?: Record<string, unknown>; data?: Bin };
    const extList = p.extensions ?? [];
    if (BUILDING_FAMILY.has(id)) {
      if (!painted) { out.push(...paintRings()); painted = true; }
      if (p.data) addBases(t, id, p.data, f.buildings, f.owners);
      // a tile layer handed over again (layers.ts reuseLayer) gets its grounded copy again, so deck.gl sees no change
      const hit = grounded.get(l);
      if (hit && hit.base === e.base) { out.push(hit.layer); continue; }
      const g = l.clone({ extensions: [...extList, e.base] } as never);
      grounded.set(l, { base: e.base, layer: g });
      out.push(g);
      continue;
    }
    const isText = l.constructor.name.includes('Text') || id.endsWith('labels');
    const params = { ...(p.parameters ?? {}) };
    if (SOLID_PATH.has(id)) {   // their own heights per vertex, and their own depth
      out.push(withExt(l, extList, dext(l, 'pathSolid')));
      continue;
    }
    if (p.data?.attributes && f.paths?.[id]) {   // roads, rail, the river bridges' decks: their own profiles
      if (!p.data.attributes.getTgZ) p.data.attributes.getTgZ = { value: f.paths[id], size: 1 };
      if (!p.data.attributes.getTgO && f.pathOffsets?.[id]) p.data.attributes.getTgO = { value: f.pathOffsets[id], size: 1 };
      if (l instanceof PathLayer) {   // each segment's start and end vertex (TG_PATH_SEG)
        if (!p.data.attributes.getTgZs) p.data.attributes.getTgZs = { value: segmentPairs(f.paths[id]), size: 2 };
        if (!p.data.attributes.getTgOs && f.pathOffsets?.[id]) p.data.attributes.getTgOs = { value: segmentPairs(f.pathOffsets[id]), size: 2 };
      }
      const params2 = { ...(p.parameters ?? {}), depthCompare: 'less-equal', depthWriteEnabled: false } as Record<string, unknown>;
      delete params2.depthTest;
      out.push(withExt(l, extList, dext(l, 'path'), { parameters: params2 }));
      continue;
    }
    if (id === 'stadium-seats') {   // rows of seats: each on the base of the part it lies on (scene/seats.ts)
      // the page's buildings arrive after its first frame: until then the layer is empty and hidden, so its program still links at load
      if (!f.buildings.count) { out.push(l.clone({ extensions: [...extList, e.base], data: NO_LINES, visible: false } as never)); continue; }
      addSeatBases(t, p.data as Bin & { rings: Uint32Array }, f.buildings);
      out.push(withExt(l, extList, e.base));
      continue;
    }
    if (id === 'landmark-roofs') {   // measured roofs: on their landmark's base, as its walls
      out.push(copyOf(copies, l, [e.base, lastGroups], () => l.clone({ extensions: [...extList, e.base], getTgBase: (r: { polygon: [number, number, number][]; start: number }) => landmarkRoofBase(t, r),
        updateTriggers: { getTgBase: lastGroups } } as never)));
      continue;
    }
    if (SOLID.test(id)) {   // objects with height of their own: each vertex takes the ground, and they keep their depth
      out.push(withExt(l, extList, dext(l, 'solid')));
      continue;
    }
    const cap = id.startsWith('project-') && (id.startsWith('project-decks') || /-cap-/.test(id));
    if (!isText && params.depthWriteEnabled !== true) { delete params.depthTest; params.depthCompare = 'less-equal'; params.depthWriteEnabled = false; }
    const poly = /Polygon/.test((l.constructor as { layerName?: string }).layerName ?? '');
    out.push(withExt(l, extList, dext(l, cap ? 'cap' : WATER_LIKE.has(id) ? 'water' : id === 'parks' || id === 'park-fringe' ? 'drapePark' : poly ? 'drapePoly' : 'drape'), { parameters: params }));
  }
  if (!placed) out.unshift(...groundRings(null));
  if (!painted) out.push(...paintRings());
  return out;
}

/** A per-vertex array as pairs for a path's segments: for segment i, the value at its start, vertex i, and at its end,
 *  vertex i + 1 (the last vertex repeats its own). Across two paths it gives the next path's first value to a path's
 *  last instance, which deck.gl does not draw. One array per source, so the layer's data keeps its identity. */
const segmentPairsCache = new WeakMap<Float32Array, Float32Array>();
export function segmentPairs(a: Float32Array): Float32Array {
  let r = segmentPairsCache.get(a);
  if (!r) {
    const n = a.length;
    r = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { r[i * 2] = a[i]; r[i * 2 + 1] = a[Math.min(i + 1, n - 1)]; }
    segmentPairsCache.set(a, r);
  }
  return r;
}

// --- grade-separated lines: profiles -----------------------------------------------------------------------------------
/** A tunnel vertex's z is stored this far down (pipeline/terrain.py TUNNEL_CODE_OFFSET); the shader takes it back. */
export const TUNNEL_CODE_OFFSET = 20000;

/** A path layer with its expressways, ramps, or rail replaced by their profiles from the pipeline (terrain_profiles:
 *  each followed every 10 m with its own z in `tgz`, and in `tgo` the part of it a structure adds over its carrier);
 *  the other rings keep their vertices and drape (tgz -9999, tgo 0). A bundle made before `tgo` existed gives 0.
 *  A line with several profiles (a raised run with its own date, drawn at grade before it: pipeline/terrain.py
 *  raised_periods) becomes one ring per profile, each a copy of the line's own values with its `start` and `end`
 *  narrowed to the profile's `from` and `until`, so the line is split in time; the ring count then grows. */
export function applyProfiles(d: LayerData, prof: LayerData, which: number): LayerData {
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const psi = prof.arrays.startIndices as Uint32Array, ppos = prof.arrays.positions as Float32Array;
  const ptz = prof.arrays.tgz as Float32Array, src = prof.arrays.src as Uint32Array, wh = prof.arrays.which as Uint8Array;
  const pto = prof.arrays.tgo as Float32Array | undefined;
  const pfrom = prof.arrays.from as Float32Array | undefined, puntil = prof.arrays.until as Float32Array | undefined;
  const byRing: number[][] = Array.from({ length: d.count }, () => []);
  for (let k = 0; k < prof.count; k++) if (wh[k] === which && src[k] < d.count) byRing[src[k]].push(k);
  const s0 = d.arrays.start as Float32Array | undefined, e0 = d.arrays.end as Float32Array | undefined;
  // the rings out: [line, profile or -1, start, end]; a period outside the line's own life is dropped
  const rings: [number, number, number, number][] = [];
  for (let i = 0; i < d.count; i++) {
    const ks = byRing[i], s = s0 ? s0[i] : -1e4, e = e0 ? e0[i] : 1e4;
    if (!ks.length) { rings.push([i, -1, s, e]); continue; }
    if (ks.length === 1 || !pfrom || !puntil) { rings.push([i, ks[ks.length - 1], s, e]); continue; }
    for (const k of ks) {
      const a = Math.max(s, pfrom[k]), b = Math.min(e, puntil[k]);
      if (a < b) rings.push([i, k, a, b]);
    }
  }
  let n = 0;
  for (const [i, k] of rings) n += k >= 0 ? psi[k + 1] - psi[k] : si[i + 1] - si[i];
  const positions = new Float32Array(n * 2), tgz = new Float32Array(n), tgo = new Float32Array(n), out = new Uint32Array(rings.length + 1);
  let o = 0;
  rings.forEach(([i, k], r) => {
    if (k >= 0) {
      for (let v = psi[k]; v < psi[k + 1]; v++, o++) { positions[o * 2] = ppos[v * 2]; positions[o * 2 + 1] = ppos[v * 2 + 1]; tgz[o] = ptz[v]; if (pto) tgo[o] = pto[v]; }
    } else {
      for (let v = si[i]; v < si[i + 1]; v++, o++) { positions[o * 2] = pos[v * 2]; positions[o * 2 + 1] = pos[v * 2 + 1]; tgz[o] = -9999; }
    }
    out[r + 1] = o;
  });
  if (rings.length === d.count) return { count: d.count, meta: d.meta, arrays: { ...d.arrays, startIndices: out, positions, tgz, tgo } };
  // split in time: every per-line array (one or a few values per line) is copied to each of the line's rings
  const arrays: LayerData['arrays'] = { startIndices: out, positions, tgz, tgo };
  for (const [key, a] of Object.entries(d.arrays)) {
    if (key in arrays) continue;
    const size = a.length / d.count;
    if (!Number.isInteger(size) || size < 1 || size > 4) { arrays[key] = a; continue; }
    const c = new (a.constructor as new (len: number) => typeof a)(rings.length * size);
    rings.forEach(([i], r) => { for (let q = 0; q < size; q++) c[r * size + q] = a[i * size + q]; });
    arrays[key] = c;
  }
  if (s0) arrays.start = Float32Array.from(rings, q => q[2]);
  if (e0) arrays.end = Float32Array.from(rings, q => q[3]);
  return { count: rings.length, meta: d.meta, arrays };
}

// --- traffic on the terrain ----------------------------------------------------------------------------------------------
export const TRAFFIC_MATCH_M = 8;          // heuristic: a route vertex takes a profile vertex this near that runs its way
export const TRAFFIC_MATCH_COS = Math.cos(30 * Math.PI / 180);
const TRAFFIC_GAP_M = 45;                  // heuristic: a longer stretch without a profile is at grade
const TRAFFIC_STEP_M = 10;                 // the profiles' own step: a route's corners can lie hundreds of metres apart

/** The ground under traffic (scene/traffic.ts trafficGround): a car or a train on an expressway, a ramp, or rail takes
 *  the line's profile where its route runs along one (as the line itself, the higher of the profile and the ground of
 *  the year), and the upper surface elsewhere (overlay rule); a ship the water's surface. Inside a tunnel it is NaN: the
 *  vehicle is under the ground and is not drawn. */
export function trafficGroundFor(t: TerrainData, prof: LayerData | null): TrafficGround {
  const CELL = 20, key = (x: number, y: number) => (Math.floor(x / CELL) + 50000) * 100000 + Math.floor(y / CELL) + 50000;
  const grids: Map<number, number[]>[] = [new Map(), new Map()];
  const ppos = prof?.arrays.positions as Float32Array | undefined, ptz = prof?.arrays.tgz as Float32Array | undefined;
  const pto = prof?.arrays.tgo as Float32Array | undefined;
  const hx = new Float32Array(ptz?.length ?? 0), hy = new Float32Array(ptz?.length ?? 0);
  if (prof && ppos && ptz) {
    const psi = prof.arrays.startIndices as Uint32Array, wh = prof.arrays.which as Uint8Array;
    const until = prof.arrays.until as Float32Array | undefined;
    for (let k = 0; k < prof.count; k++) {
      const g = grids[wh[k] === 1 ? 1 : 0];   // the river bridges' decks (which 2) carry road traffic
      // a line's profile before a raised run's date (applyProfiles) is left out: traffic has no year, so it takes the
      // line's last profile
      if (!g || (until && until[k] < 9000)) continue;
      for (let v = psi[k]; v < psi[k + 1]; v++) {
        const a = Math.max(psi[k], v - 1), b = Math.min(psi[k + 1] - 1, v + 1);
        const dx = ppos[b * 2] - ppos[a * 2], dy = ppos[b * 2 + 1] - ppos[a * 2 + 1], n = Math.hypot(dx, dy) || 1;
        hx[v] = dx / n; hy[v] = dy / n;
        const kk = key(ppos[v * 2], ppos[v * 2 + 1]);
        let l = g.get(kk); if (!l) g.set(kk, l = []); l.push(v);
      }
    }
  }
  const cache = new WeakMap<Route, { s: Float32Array; z: Float32Array; o: Float32Array; tun: Uint8Array }>();
  const routeZ = (r: Route, which: number) => {
    let c = cache.get(r);
    if (c) return c;
    // the route's corners, and points between them no more than TRAFFIC_STEP_M apart
    const at: number[] = [];   // x, y, s
    for (let i = 0, m = r.v.length / 2; i < m; i++) {
      const x = r.v[2 * i], y = r.v[2 * i + 1];
      if (i) {
        const px = r.v[2 * i - 2], py = r.v[2 * i - 1], ps = r.s[i - 1], q = Math.ceil((r.s[i] - ps) / TRAFFIC_STEP_M);
        for (let j = 1; j < q; j++) { const f = j / q; at.push(px + (x - px) * f, py + (y - py) * f, ps + (r.s[i] - ps) * f); }
      }
      at.push(x, y, r.s[i]);
    }
    const n = at.length / 3, s = new Float32Array(n), z = new Float32Array(n).fill(NaN), o = new Float32Array(n), tun = new Uint8Array(n), g = grids[which];
    for (let i = 0; i < n; i++) s[i] = at[3 * i + 2];
    for (let i = 0; i < n && ppos && ptz; i++) {
      const x = at[3 * i], y = at[3 * i + 1];
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
      const dx = at[3 * b] - at[3 * a], dy = at[3 * b + 1] - at[3 * a + 1], dn = Math.hypot(dx, dy) || 1;
      let best = -1, bd = TRAFFIC_MATCH_M;
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
        for (const v of g.get(key(x + ox * CELL, y + oy * CELL)) ?? []) {
          const d = Math.hypot(ppos[v * 2] - x, ppos[v * 2 + 1] - y);
          if (d < bd && Math.abs(hx[v] * dx + hy[v] * dy) / dn >= TRAFFIC_MATCH_COS) { bd = d; best = v; }
        }
      }
      if (best >= 0) {
        const zz = ptz[best];
        if (zz < -10000) { z[i] = zz + TUNNEL_CODE_OFFSET; tun[i] = 1; } else if (zz > -9000) z[i] = zz;
        if (pto) o[i] = pto[best];
      }
    }
    // a point or two that found no profile, between points that did (a joint of two profiles), run straight between them
    for (let i = 1, last = -1; i < n; i++) {
      if (Number.isFinite(z[i - 1])) last = i - 1;
      if (last < 0 || last === i - 1 || !Number.isFinite(z[i]) || s[i] - s[last] > TRAFFIC_GAP_M) continue;
      for (let j = last + 1; j < i; j++) {
        const f = (s[j] - s[last]) / (s[i] - s[last]);
        z[j] = z[last] + (z[i] - z[last]) * f; o[j] = o[last] + (o[i] - o[last]) * f; tun[j] = tun[last] & tun[i];
      }
    }
    cache.set(r, c = { s, z, o, tun });
    return c;
  };
  return (cls, r, s, x, y, year) => {
    const now = groundAt(t, x, y, year), upper = Math.max(now, groundAt(t, x, y, 0));
    if (cls === 'ship') return upper + TG_WATER_LIFT_M;
    if (!r) return upper;
    const { s: S, z, o, tun } = routeZ(r, cls === 'train' ? 1 : 0);
    let lo = 0, hi = S.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
    if (tun[lo] && tun[hi]) return NaN;
    if (!Number.isFinite(z[lo]) || !Number.isFinite(z[hi])) return upper;
    const f = S[hi] > S[lo] ? Math.max(0, Math.min(1, (s - S[lo]) / (S[hi] - S[lo]))) : 0;
    // as the line's shader: the carrier scales with the ground, the structure's own height stays true
    const ex = terrainState.exag;
    const zz = (z[lo] + (z[hi] - z[lo]) * f) * ex - (o[lo] + (o[hi] - o[lo]) * f) * (ex - 1);
    return tun[lo] || tun[hi] ? zz : Math.max(zz, now);
  };
}

export const CAMERA_GROUND_R_M = 300;   // heuristic: the camera target's ground is the mean over this radius
/** The ground under the camera's target, smoothed: the mean of 25 samples within CAMERA_GROUND_R_M. */
/** The surface an overlay is draped on at a lon/lat (the drape's `max(tg_now, tg_pre)`): where labels are drawn, so
 *  decluttering projects them there too. */
export function surfaceAt(t: TerrainData, origin: [number, number], lon: number, lat: number, year: number): number {
  const x = (lon - origin[0]) * M_PER_DEG_LAT * Math.cos(origin[1] * Math.PI / 180), y = (lat - origin[1]) * M_PER_DEG_LAT;
  return Math.max(groundAt(t, x, y, year), groundAt(t, x, y, 0));
}

export function cameraGround(t: TerrainData, origin: [number, number], v: { longitude: number; latitude: number }, year: number): number {
  const mLon = M_PER_DEG_LAT * Math.cos(origin[1] * Math.PI / 180);
  const x = (v.longitude - origin[0]) * mLon, y = (v.latitude - origin[1]) * M_PER_DEG_LAT;
  let s = 0;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) s += groundAt(t, x + i * CAMERA_GROUND_R_M / 2, y + j * CAMERA_GROUND_R_M / 2, year);
  return Math.round(s / 25 * 10) / 10;
}
