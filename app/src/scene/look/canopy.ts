/**
 * Tree crowns drawn by the fragment shader (DESIGN.md 10.2). A wood is drawn as its
 * crowns seen from above: one rounded crown to about every CROWN_CELL_M, lit by the scene's sun on one side and shaded
 * on the other, with darker gaps between. Nothing is extruded, so a wood has no silhouette, but from the city view's
 * heights it reads as trees and not as a green stain. Below the level-of-detail limit (DESIGN.md 10.1) the crowns give
 * way to the woodland mottle of landcover.ts, which carries the wood in wider views.
 * Where a crown stands is a hash of its cell: it is a texture that says "trees", not a record of any tree.
 *
 * The pattern's darkest tone is bounded (CANOPY_DARKEST) so that the place-name inks keep their contrast over it
 * (app/test/contrast.test.ts).
 */
import type { Layer } from '@deck.gl/core';
import { PARK, PARK_COURT, PARK_FIELD, PARK_PAVED, TREE_GREENS, WOODLAND } from '../palette';
import { bindNear, type GroundNear, nearGlsl, nearTexture } from './ground';
import { dropPixels, spentImage } from '../gpu_data';
import { LookExtension, lookModule } from './uniforms';
import { bindTreesMask, treesHideGlsl, treesMaskTexture } from './trees_hide';
import type { TreesData } from '../trees';

/** One crown to about this many metres (# heuristic: a mature broadleaf crown is roughly 8 to 12 m across). */
export const CROWN_CELL_M = 11;
/** Crown brightness: CROWN_BASE in shade, plus CROWN_SUN times the sun's incidence; ±CROWN_VARY from crown to crown;
 *  the gaps between crowns CROWN_GAP. All divided by CROWN_NORM so that the pattern's mean is the plain tone. # heuristic */
export const CROWN_BASE = 0.84;
export const CROWN_SUN = 0.34;
export const CROWN_VARY = 0.07;
export const CROWN_GAP = 0.84;
export const CROWN_NORM = 0.97;
/** The darkest multiple of the plain tone that the canopy pattern draws (for the contrast test). */
export const CANOPY_DARKEST = Math.min(CROWN_GAP, CROWN_BASE * (1 - CROWN_VARY)) / CROWN_NORM;
/** Under the measured 3D trees near the camera, a park's canopy is drawn as a wood's floor: its ground mixed toward the
 *  woodland tone darkened by this. # heuristic */
export const TREE_FLOOR = 0.78;
/** The painted park crowns, where a crown is big enough to be drawn, against the woodland's tone: the mean of the 3D crowns
 *  (scene/trees.ts) as they look in the light, so a wood keeps its tone where one gives way to the other. Farther off, where
 *  the crowns give way to the mottle, it eases to the woodland's own. # heuristic, measured on stills */
export const CROWN_DEEP = 0.74;

const f = (x: number) => x.toFixed(4);

/** GLSL: CAN_LODW, the footprint's scale in a level of detail: 1 on the page, the ground bake's GB_LOD in its copies
 *  (scene/ground_bake.ts), which draw finer detail than a texel holds and leave its average to the mipmaps. Guarded,
 *  so a shader may take it more than once. */
export const LOD_GLSL = /* glsl */ `
#ifndef CAN_LODW
#ifdef GB_LOD
#define CAN_LODW GB_LOD
#else
#define CAN_LODW 1.0
#endif
#endif
`;

/**
 * GLSL. `can_lod(p, cell)` is the level-of-detail weight of a crown pattern (1 drawn, 0 under the limit); it uses
 * screen-space derivatives, so it is called in uniform control flow and passed to `can_crowns(p, cell, lod)`, which
 * may then sit inside a branch. `can_crowns` returns the pattern's brightness, mean about 1. Needs the look module
 * (look.sunDir).
 */
export const CANOPY_GLSL = /* glsl */ `${LOD_GLSL}vec2 can_hash2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
float can_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float can_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(can_hash(i), can_hash(i + vec2(1.0, 0.0)), u.x), mix(can_hash(i + vec2(0.0, 1.0)), can_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float can_lod(vec2 p, float cell) {
  vec2 q = p / cell;
  return 1.0 - smoothstep(0.14, 0.2, CAN_LODW * max(fwidth(q.x), fwidth(q.y)));   // crowns from about 5 px, full from 7 px
}
float can_crowns(vec2 p, float cell, float lod) {
  if (lod <= 0.0) return 1.0;
  vec2 q = p / cell;
  vec2 i = floor(q), fq = fract(q);
  float best = 9.0; vec2 bo = vec2(0.0); float bh = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 h = can_hash2(i + g);
    float r = 0.50 + 0.22 * fract(h.x * 7.31);
    vec2 o = (fq - g - 0.2 - 0.6 * h) / r;     // from the crown's centre to this point, in crown radii
    float d = dot(o, o);
    if (d < best) { best = d; bo = o; bh = h.y; }
  }
  vec3 n = normalize(vec3(bo * 0.9, sqrt(max(1.0 - best, 0.0)) + 0.35));
  float lit = ${f(CROWN_BASE)} + ${f(CROWN_SUN)} * max(dot(n, -look.sunDir.xyz), 0.0);
  lit *= ${f(1 - CROWN_VARY)} + ${f(2 * CROWN_VARY)} * bh;   // crown to crown
  float crown = 1.0 - smoothstep(0.80, 1.05, best);        // 1 on a crown, 0 in the gap between crowns
  return mix(1.0, mix(${f(CROWN_GAP)}, lit, crown) / ${f(CROWN_NORM)}, lod);
}
`;

/** Park edges (illustrative): the park's pattern runs out past its edge and fades over at least PARK_EDGE_M, or
 *  PARK_EDGE_PX pixels where that is wider, broken by noise, so a park never ends in a ruled line. The strip is built
 *  out to PARK_FRINGE_M, which holds PARK_EDGE_PX down to about zoom 11. # heuristic */
export const PARK_EDGE_M = 16;
export const PARK_EDGE_PX = 5;
export const PARK_FRINGE_M = 60;
/** The brightest the crown pattern draws, and the factor that presses the pattern into CANOPY_DARKEST..1 in parks. */
export const CANOPY_BRIGHTEST = (CROWN_BASE + CROWN_SUN) * (1 + CROWN_VARY) / CROWN_NORM;
export const GROVE_SQUEEZE = (1 - CANOPY_DARKEST) / (CANOPY_BRIGHTEST - CANOPY_DARKEST);

/** The park map (pipeline/park_map.py; DESIGN.md 7, Parks): what stands inside today's parks, measured. Three images:
 *  the index (one texel per tile: its atlas slot, or lawn or wood throughout), the atlas (per 2 m cell: the share
 *  under trees, and the ground as a code on the line field - lawn - paving - court), and the same atlas at 8 m for
 *  views where a cell is under a pixel. All three are data, decoded without colour conversion. */
export interface ParkMap {
  index: ImageBitmap; atlas: ImageBitmap; coarse: ImageBitmap;
  origin: [number, number]; tiles: [number, number]; tileM: number; cellM: number; tileCells: number; pad: number;
  atlasCols: number; atlasSize: [number, number]; coarseK: number; coarseSize: [number, number];
  codes: { field: number; lawn: number; paved: number; court: number }; uniform: { lawn: number; wood: number };
  firstSlot: number; measuredFrom: number; blendYears: number;
}
type ParkTex = { index: object; atlas: object; coarse: object };
const parkTextures = new WeakMap<ParkMap, ParkTex>();

/**
 * Parks. Where the park map is loaded, from PARK_MEASURED_FROM (changing over patch by patch in the years before it) a park is drawn
 * as measured: its trees where the 2025 LiDAR found them, and between them lawn, paving, ball fields, and courts
 * where the land cover and OpenStreetMap put them. The trees are drawn as crowns, the woodland's (crowns near, the
 * woodland mottle beyond them), inside the measured canopy's outline: the outline is a record, the crowns in it a
 * rule. Before that, and in a bundle without the map, groves of crowns over lawn cover about half of a park by a hash
 * of place (illustrative, DESIGN.md 2 rule 8, # heuristic: a texture that says "a park has trees", not where they
 * stand). Each octave of the pattern gives way to its mean only below the level-of-detail limit, and the map's 2 m
 * cells give way to its 8 m copy, so a park keeps its look at every distance without shimmering. With illustrative
 * detail off, the measured park is drawn in flat tones (the trees in the woodland tone) and the groves not at all.
 * With `fringe`, the layer is the soft edge (parkFringe): its fill colour's red channel carries 1 at the park's edge
 * and 0 at PARK_FRINGE_M out (not alpha, which the time filter scales while a park fades in).
 */
export class ParkTreesExtension extends LookExtension<{ fringe?: boolean; map?: ParkMap; trees?: TreesData;
  /** The ground bake's copy only (scene/ground_bake.ts): draw the painted canopy whole and write to `gb_tdelta` the
   *  colour the 3D trees' band would take off it, for the bake's ring to take off live. The live layer never sets it. */
  bakeDelta?: boolean }> {
  static extensionName = 'ParkTreesExtension';
  initializeState(this: Layer, _context: unknown, extension: LookExtension<{ map?: ParkMap; trees?: TreesData }>): void {
    treesMaskTexture(this, extension.opts.trees);
    const map = extension.opts.map;
    if (!map || parkTextures.has(map)) return;
    const dev = this.context.device;
    const data = { minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } as const;
    const size = { index: spentImage(map.index), atlas: spentImage(map.atlas), coarse: spentImage(map.coarse) };
    parkTextures.set(map, {
      index: dropPixels(dev.createTexture({ data: map.index, width: map.index.width, height: map.index.height, format: 'rgba8unorm',
        sampler: { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } })),
      atlas: dropPixels(dev.createTexture({ data: map.atlas, width: map.atlas.width, height: map.atlas.height, format: 'rg8unorm', sampler: data })),
      coarse: dropPixels(dev.createTexture({ data: map.coarse, width: map.coarse.width, height: map.coarse.height, format: 'rg8unorm', sampler: data })),
    });
    Object.assign(map, size);
  }
  draw(this: Layer, params?: unknown, extension?: unknown): void {
    LookExtension.prototype.draw.call(this);
    const opts = (extension as LookExtension<{ map?: ParkMap; trees?: TreesData }> | undefined)?.opts;
    bindTreesMask(this, opts?.trees);
    const map = opts?.map;
    const t = map ? parkTextures.get(map) : undefined;
    if (t) for (const m of this.getModels()) m.setBindings({ pm_index: t.index as never, pm_atlas: t.atlas as never, pm_coarse: t.coarse as never });
  }
  getShaders(this: Layer, extension: ParkTreesExtension): object {
    const v3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
    const fringe = !!extension.opts.fringe;
    const map = extension.opts.map;
    const trees = map && !fringe ? extension.opts.trees : undefined;
    const lod = (scale: number, a = 0.25, b = 0.5) => `1.0 - smoothstep(${a}, ${b}, CAN_LODW * fwidth(pk_world.x / ${scale.toFixed(1)}))`;
    const g = (x: number) => x.toFixed(1);
    const mapDecl = map ? /* glsl */ `
uniform sampler2D pm_index;
uniform sampler2D pm_atlas;
uniform sampler2D pm_coarse;
// the map at a world point: (share under trees, ground code 0..1); coarse 0 reads the 2 m atlas, 1 the 8 m one
vec2 pm_read(vec2 w, float coarse) {
  vec2 t = (w - vec2(${g(map.origin[0])}, ${g(map.origin[1])})) / ${g(map.tileM)};
  vec2 ti = floor(t);
  vec2 lawn = vec2(0.0, ${(map.codes.lawn / 255).toFixed(5)});
  if (ti.x < 0.0 || ti.y < 0.0 || ti.x >= ${g(map.tiles[0])} || ti.y >= ${g(map.tiles[1])}) return lawn;
  vec2 ix = texelFetch(pm_index, ivec2(int(ti.x), int(${g(map.tiles[1] - 1)} - ti.y)), 0).rg * 255.0;
  float slot = floor(ix.x + 0.5) + 256.0 * floor(ix.y + 0.5);
  if (slot < ${g(map.uniform.wood - 0.5)}) return lawn;   // not park, or lawn throughout
  if (slot < ${g(map.uniform.wood + 0.5)}) return vec2(1.0, lawn.y);
  slot -= ${g(map.firstSlot)};
  vec2 sc = vec2(mod(slot, ${g(map.atlasCols)}), floor(slot / ${g(map.atlasCols)}));
  vec2 f = vec2(t.x - ti.x, 1.0 - (t.y - ti.y));   // within the tile, rows north first as the image's
  float n = ${g(map.tileCells)};
  // an atlas with no weight is not read
  vec2 a = vec2(0.0), b = vec2(0.0);
  if (coarse < 1.0) a = textureLod(pm_atlas, (sc * (n + ${g(2 * map.pad)}) + ${g(map.pad)} + f * n) / vec2(${g(map.atlasSize[0])}, ${g(map.atlasSize[1])}), 0.0).rg;
  if (coarse > 0.0) b = textureLod(pm_coarse, (sc * (n / ${g(map.coarseK)} + 2.0) + 1.0 + f * n / ${g(map.coarseK)}) / vec2(${g(map.coarseSize[0])}, ${g(map.coarseSize[1])}), 0.0).rg;
  return mix(a, b, coarse);
}
// the ground's tone from its code on the line field - lawn - paving - court
vec3 pm_ground(float code) {
  float u = (code * 255.0 - ${g(map.codes.field)}) / ${g(map.codes.lawn - map.codes.field)};   // the codes are evenly spaced (pipeline/config.py PARK_CODES)
  return ${v3(PARK_FIELD)} + (${v3(PARK)} - ${v3(PARK_FIELD)}) * clamp(u, 0.0, 1.0)
    + (${v3(PARK_PAVED)} - ${v3(PARK)}) * clamp(u - 1.0, 0.0, 1.0) + (${v3(PARK_COURT)} - ${v3(PARK_PAVED)}) * clamp(u - 2.0, 0.0, 1.0);
}
` : '';
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 pk_world;\n',
        'vs:#main-end': '  pk_world = vertexPositions.xy;\n',
        'fs:#decl': `in vec2 pk_world;\n${CANOPY_GLSL}${mapDecl}${trees ? treesHideGlsl(trees) : ''}`,
        'fs:#main-end': /* glsl */ `
  {
    // level-of-detail weights first, in uniform control flow (can_lod)
    float pk_lod = can_lod(pk_world, ${CROWN_CELL_M.toFixed(1)});
    float pk_l23 = ${lod(23)}, pk_l70 = ${lod(70)};
    float pk_l26 = ${lod(26, 0.15, 0.35)}, pk_l140 = ${lod(140, 0.15, 0.35)}, pk_l19 = ${lod(19)}, pk_l45 = ${lod(45)};
    ${map ? `vec2 pk_cw = fwidth(pk_world / ${g(map.cellM)});
    float pk_coarse = smoothstep(0.5, 1.0, max(pk_cw.x, pk_cw.y));   // a 2 m cell under a pixel or two` : ''}
    ${fringe ? `float pk_d = (1.0 - fragColor.r) * ${PARK_FRINGE_M.toFixed(1)}; float pk_dw = fwidth(pk_d);` : ''}
    // each noise is worked out only where it has weight: from the home view most have none
    float m140 = 1.0, mottle = 1.0;
    if (pk_l140 > 0.0) m140 = mix(1.0, 0.95 + 0.10 * can_noise(pk_world / 140.0), pk_l140);
    if (pk_l26 > 0.0 && pk_lod < 1.0) mottle = mix(1.0, 0.90 + 0.20 * can_noise(pk_world / 26.0), pk_l26);
    mottle *= m140;   // the woodland's (landcover.ts)
    // the pattern's range pressed into CANOPY_DARKEST..1 of the woodland tone, so the trees keep their light and shade,
    // are darker than the lawn round them, and far off are never darker than a wood (test/contrast.test.ts)
    float pk_pat = mix(mottle, can_crowns(pk_world, ${CROWN_CELL_M.toFixed(1)}, pk_lod), pk_lod);
    vec3 trees = ${v3(WOODLAND)} * (${f(CANOPY_DARKEST)} + max(pk_pat - ${f(CANOPY_DARKEST)}, 0.0) * ${f(GROVE_SQUEEZE)}) * mix(1.0, ${f(CROWN_DEEP)}, pk_lod);
    float illus = step(0.5, look.illustrative);
    vec3 pk_rule = fragColor.rgb;
    // the rule's groves: only before the measured park has come in everywhere
    bool pk_early = ${map ? `look.year < ${g(map.measuredFrom)}` : 'true'};
    if (illus > 0.5 && pk_early) {
      float n70 = mix(0.5, can_noise(pk_world / 70.0 + 3.0), pk_l70);
      float n23 = mix(0.5, can_noise(pk_world / 23.0), pk_l23);
      float grove = smoothstep(0.44, 0.56, n70 * 0.7 + n23 * 0.3);   // 0.5, half trees and half lawn, when both are under the limit
      pk_rule = mix(${v3(PARK)} * m140, trees, grove);
    }
    ${map ? `
    // the measured park: from PARK_MEASURED_FROM, changing over patch by patch in the years before it (each patch of
    // about 45 m in a year set by noise), so a year in between shows each patch one way, not both faintly
    float pk_k = 1.0;
    if (pk_early) {
      float pk_t = clamp((look.year - ${g(map.measuredFrom - map.blendYears)}) / ${g(map.blendYears)}, 0.0, 1.0) * 1.2 - 0.1;
      float pk_nb = mix(0.5, can_noise(pk_world / 45.0 + 9.0), pk_l45);
      pk_k = smoothstep(pk_nb - 0.1, pk_nb + 0.1, pk_t);
    }
    vec2 pm = pm_read(pk_world, pk_coarse);
    // the canopy's outline: a contour of the 2 m share, softening to the share itself where the cells are under a pixel
    float cover = mix(smoothstep(0.35, 0.65, pm.x), pm.x, pk_coarse);
    vec3 ground = pm_ground(pm.y);
    vec3 pk_crowns = mix(${v3(WOODLAND)}, trees, illus);
    ${trees && extension.opts.bakeDelta ? `// the ground bake: the canopy is drawn everywhere, and the colour the 3D trees' band takes off where it is whole
    // (look.trees set so trees_hide is its mask and year alone) goes to gb_tdelta, for the bake's ring to take off live
    gb_tdelta = trees_hide(pk_world) * cover * pk_k * (pk_crowns - mix(ground, ${v3(WOODLAND)} * ${f(TREE_FLOOR)}, 0.7));` : trees ? `// near the camera the measured 3D trees stand here (scene/trees.ts): under them, the shaded ground of a wood
    pk_crowns = mix(pk_crowns, mix(ground, ${v3(WOODLAND)} * ${f(TREE_FLOOR)}, 0.7), trees_hide(pk_world));` : ''}
    vec3 pk_meas = mix(ground * mix(1.0, m140, illus), pk_crowns, cover);
    fragColor.rgb = mix(pk_rule, pk_meas, pk_k);` : 'fragColor.rgb = pk_rule;'}
    ${fringe ? `
    if (illus > 0.5) {
      float pk_n = 0.5;
      if (pk_l19 > 0.0) pk_n = mix(0.5, can_noise(pk_world / 19.0 + 5.0), pk_l19);
      fragColor.a *= 1.0 - smoothstep(0.0, max(${PARK_EDGE_M.toFixed(1)}, ${PARK_EDGE_PX.toFixed(1)} * pk_dw), pk_d * (0.6 + 0.8 * pk_n));
    }` : ''}
  }
`,
      },
    };
  }
}

/**
 * Paths and structures inside today's parks from OpenStreetMap (pipeline/park_paths.py; DESIGN.md 7, Parks), drawn
 * over the park map: they show with it, from PARK_MEASURED_FROM, and in the ten years before it each patch of about
 * 45 m changes over in the year ParkTreesExtension gives it (the same noise, taken at each vertex), so a walk comes
 * with the trees round it. A path narrower than about two pixels fades out (the level-of-detail rule, DESIGN.md 10.1:
 * a thin line under a pixel would shimmer). Positions and widths are data (OSM's, a width by kind where OSM has none),
 * so the layers stay with illustrative detail off.
 */
export class ParkFeatureExtension extends LookExtension<{ map?: ParkMap; path?: boolean }> {
  static extensionName = 'ParkFeatureExtension';
  getShaders(this: Layer, extension: ParkFeatureExtension): object {
    const map = extension.opts.map;
    const from = map ? map.measuredFrom : 2005, blend = map ? map.blendYears : 10;
    const g = (x: number) => x.toFixed(1);
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': `out float pf_k;\n${CANOPY_GLSL.split('float can_lod')[0]}`,
        'vs:#main-end': /* glsl */ `
  {
    float t = clamp((look.year - ${g(from - blend)}) / ${g(blend)}, 0.0, 1.0) * 1.2 - 0.1;
    float nb = can_noise(geometry.worldPosition.xy / 45.0 + 9.0);
    pf_k = step(nb, t);
  }
`,
        'fs:#decl': 'in float pf_k;\n',
        'fs:#main-end': extension.opts.path
          ? '  float pf_fw = fwidth(vPathPosition.x);\n#ifdef GB_LOD\n  pf_fw *= GB_LOD;\n#endif\n  fragColor.a *= smoothstep(1.0, 2.5, 2.0 / max(pf_fw, 1e-4));\n  if (pf_k < 0.5) discard;\n'
          : '  if (pf_k < 0.5) discard;\n',
      },
    };
  }
}

/** The strip outside every park's edge that ParkTreesExtension({ fringe: true }) fades out (illustrative). A park
 *  arrives as loose triangles (pipeline/network.py export_parks); an edge that no other triangle of the same start
 *  year shares is the park's edge, and the strip is extruded from it away from its triangle, with a fan round each
 *  convex corner. Where two parks of one year meet there is no edge; where the strip lies over another park it draws
 *  the same pattern, so it does not show. `filter` is two values per triangle; each strip polygon takes its triangle's. */
export function parkFringe(positions: Float32Array, starts: Uint32Array, filter: Float32Array) {
  const n = starts.length - 1;
  type Edge = { ax: number; ay: number; bx: number; by: number; tri: number; key: string; next?: Edge };
  const directed = new Map<string, Edge>();
  const year = (i: number) => filter[i * 2];
  for (let i = 0; i < n; i++) {
    const s = starts[i];
    if (starts[i + 1] - s < 3) continue;
    let p = [0, 1, 2].map(k => [positions[(s + k) * 2], positions[(s + k) * 2 + 1]]);
    const area = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[2][0] - p[0][0]) * (p[1][1] - p[0][1]);
    if (area === 0) continue;
    if (area > 0) p = [p[0], p[2], p[1]];   // clockwise, so the triangle is on the right of each edge
    for (let k = 0; k < 3; k++) {
      const [a, b] = [p[k], p[(k + 1) % 3]];
      const key = `${a[0]},${a[1]},${b[0]},${b[1]},${year(i)}`;
      const back = `${b[0]},${b[1]},${a[0]},${a[1]},${year(i)}`;
      if (directed.has(back)) directed.delete(back);
      else directed.set(key, { ax: a[0], ay: a[1], bx: b[0], by: b[1], tri: i, key });
    }
  }
  const from = new Map<string, Edge>();
  for (const e of directed.values()) from.set(`${e.ax},${e.ay},${year(e.tri)}`, e);
  const pos: number[] = [], alpha: number[] = [], filt: number[] = [], st: number[] = [0];
  const W = PARK_FRINGE_M;
  const poly = (pts: number[][], al: number[], tri: number) => {
    for (let k = 0; k <= pts.length; k++) {
      const q = pts[k % pts.length];
      pos.push(q[0], q[1]); alpha.push(al[k % pts.length]); filt.push(filter[tri * 2], filter[tri * 2 + 1]);
    }
    st.push(pos.length / 2);
  };
  for (const e of directed.values()) {
    const len = Math.hypot(e.bx - e.ax, e.by - e.ay);
    if (len === 0) continue;
    const dx = (e.bx - e.ax) / len, dy = (e.by - e.ay) / len;
    const nx = -dy, ny = dx;   // left of the edge: away from its triangle
    poly([[e.ax, e.ay], [e.bx, e.by], [e.bx + nx * W, e.by + ny * W], [e.ax + nx * W, e.ay + ny * W]], [255, 255, 0, 0], e.tri);
    const f = from.get(`${e.bx},${e.by},${year(e.tri)}`);
    if (!f) continue;
    const fl = Math.hypot(f.bx - f.ax, f.by - f.ay);
    if (fl === 0) continue;
    const fx = (f.bx - f.ax) / fl, fy = (f.by - f.ay) / fl;
    if (dx * fy - dy * fx >= 0) continue;   // a right turn is a convex corner of the park; a left turn's strips overlap
    const a0 = Math.atan2(ny, nx);
    let a1 = Math.atan2(fx, -fy);
    while (a1 > a0) a1 -= 2 * Math.PI;   // the corner turns clockwise
    const steps = Math.max(1, Math.ceil((a0 - a1) / (Math.PI / 8)));
    for (let k = 0; k < steps; k++) {
      const u = a0 + (a1 - a0) * (k / steps), v = a0 + (a1 - a0) * ((k + 1) / steps);
      poly([[e.bx, e.by], [e.bx + Math.cos(u) * W, e.by + Math.sin(u) * W], [e.bx + Math.cos(v) * W, e.by + Math.sin(v) * W]], [255, 0, 0], e.tri);
    }
  }
  const nv = pos.length / 2;
  const colors = new Uint8Array(nv * 4);
  for (let v = 0; v < nv; v++) { colors[v * 4] = alpha[v]; colors[v * 4 + 1] = PARK[1]; colors[v * 4 + 2] = PARK[2]; colors[v * 4 + 3] = 255; }
  return { count: st.length - 1, positions: new Float32Array(pos), startIndices: new Uint32Array(st), colors, filter: new Float32Array(filt) };
}

/** The neighbourhood canopy map (pipeline/land.py export_canopy_near): the image (share under canopy, 0..255), its
 *  bounds in scene metres [x0, y0, x1, y1], the tiles that hold any, and the rule's years. */
export interface CanopyNear {
  image: ImageBitmap; bounds: [number, number, number, number]; tiles: [number, number, number, number][];
  years: [number, number]; growYears: number;
}
/** One street or yard crown to about this many metres (# heuristic: street trees are smaller than a wood's). */
export const STREET_CROWN_M = 8;
/** Crowns per crown cell for a canopy share s are about STREET_CROWN_DENSITY * s, so that the crowns (each about
 *  0.8 of a cell in area) cover about s of the ground, the share the land cover gives; below the level of detail the
 *  mean drawn is s itself. */
export const STREET_CROWN_DENSITY = 1.3;
/** The crowns are drawn as a surface this high (m), so a crown stands in front of the lower walls behind it and the
 *  houses in front of a street hide its trees, as they would. # heuristic: the 2025 LiDAR's median tree height in
 *  its first tiles is 10 m (reports/tree_heights.md); a crown seen from above is a few metres below its top. */
export const STREET_CROWN_Z_M = 7;

/** From farther than a crown can be drawn, a tree is seen from the side as well as from above, over the walls and yards
 *  behind it, so standing trees cover more of a tilted view than their share of the ground. The mean drawn there is
 *  1 - (1 - share) ^ STREET_FAR_POWER. # heuristic: 2.2 holds the same blocks' mean green from zoom 15 to 17
 *  (reports/color_light.md). */
export const STREET_FAR_POWER = 2.2;

const canopyTextures = new WeakMap<CanopyNear, object>();
type NbOpts = { near: GroundNear; canopy: CanopyNear; trees?: TreesData };

/**
 * Street and yard trees (illustrative; DESIGN.md 7, Trees): crowns seen from above, as in the woods, placed by a hash at
 * the density the 2022 land cover gives each 10 m cell, and only where there is town ground. The tree inventory has no
 * planting dates, so each crown appears in a year spread by its hash over the rule's window and grows to full size over
 * `growYears`: a rule, not a record of any tree. Below the level of detail the crowns give way to their mean.
 */
export class NeighbourhoodTreesExtension extends LookExtension<NbOpts> {
  static extensionName = 'NeighbourhoodTreesExtension';
  initializeState(this: Layer, _context: unknown, extension: LookExtension<NbOpts>): void {
    const { near, canopy } = extension.opts;
    nearTexture(this, near);
    treesMaskTexture(this, extension.opts.trees);
    if (!canopyTextures.has(canopy)) {
      const size = spentImage(canopy.image);
      canopyTextures.set(canopy, dropPixels(this.context.device.createTexture({
        data: canopy.image, width: canopy.image.width, height: canopy.image.height,
        sampler: { minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' },
      })));
      canopy.image = size;
    }
  }
  draw(this: Layer, params?: unknown, extension?: unknown): void {
    LookExtension.prototype.draw.call(this);
    const opts = (extension as LookExtension<NbOpts> | undefined)?.opts;
    bindNear(this, opts?.near);
    bindTreesMask(this, opts?.trees);
    const tex = opts ? canopyTextures.get(opts.canopy) : undefined;
    if (tex) for (const m of this.getModels()) m.setBindings({ canopy_near: tex as never });
  }
  getShaders(this: Layer, extension: LookExtension<NbOpts>): object {
    const { near, canopy } = extension.opts;
    const [x0, y0, x1, y1] = canopy.bounds;
    const [from, to] = canopy.years;
    const v3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
    const C = STREET_CROWN_M.toFixed(1);
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 nt_world;\n',
        'vs:#main-end': '  nt_world = vertexPositions.xy;\n',
        'fs:#decl': /* glsl */ `in vec2 nt_world;
uniform sampler2D canopy_near;
${CANOPY_GLSL}
${nearGlsl(near)}
${extension.opts.trees ? treesHideGlsl(extension.opts.trees) : ''}
float nt_share(vec2 w) {
  vec2 uv = vec2((w.x - ${x0.toFixed(1)}) / ${(x1 - x0).toFixed(1)}, (${y1.toFixed(1)} - w.y) / ${(y1 - y0).toFixed(1)});
  return textureLod(canopy_near, uv, 0.0).r;
}
`,
        'fs:#main-end': /* glsl */ `
  {
    // taken before any branch: both take derivatives
    float nt_lod = can_lod(nt_world, ${C});
    float nt_near = near_alpha(nt_world);
    float cover = 0.0, lit = 1.0, bh = 0.5;
    // no canopy within about a cell (the map read smoothly): nothing to draw, and the crown search is skipped
    float nt_here = nt_share(nt_world);
    if (look.illustrative > 0.5 && nt_near > 0.0 && nt_here > 0.003) {
      vec2 q = nt_world / ${C};
      vec2 i = floor(q), fq = fract(q);
      float best = 9.0; vec2 bo = vec2(0.0);
      if (nt_lod > 0.0) {
        for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
          vec2 g = vec2(float(x), float(y));
          vec2 c = i + g;
          vec2 h = can_hash2(c);
          vec2 ctr = g + 0.2 + 0.6 * h;
          float share = nt_share((i + ctr) * ${C});
          float yr = ${from.toFixed(1)} + ${(to - from).toFixed(1)} * can_hash(c + 41.7);
          float k = clamp((look.year - yr) / ${canopy.growYears.toFixed(1)}, 0.0, 1.0);
          if (can_hash(c + 17.3) < share * ${STREET_CROWN_DENSITY.toFixed(2)} && k > 0.0) {
            float r = (0.42 + 0.16 * fract(h.x * 7.31)) * (0.35 + 0.65 * k);
            vec2 o = (fq - ctr) / r;
            float d = dot(o, o);
            if (d < best) { best = d; bo = o; bh = h.y; }
          }
        }
      }
      vec3 n = normalize(vec3(bo * 0.9, sqrt(max(1.0 - best, 0.0)) + 0.35));
      lit = (${f(CROWN_BASE)} + ${f(CROWN_SUN)} * max(dot(n, -look.sunDir.xyz), 0.0)) * (${f(1 - CROWN_VARY)} + ${f(2 * CROWN_VARY)} * bh) / ${f(CROWN_NORM)};
      float crown = 1.0 - smoothstep(0.80, 1.0, best);
      // far: the mean cover, the share of crowns grown by the scene year
      float grown = clamp((look.year - ${from.toFixed(1)} - ${(canopy.growYears / 2).toFixed(1)}) / ${(to - from).toFixed(1)}, 0.0, 1.0);
      float far = (1.0 - pow(1.0 - nt_here, ${STREET_FAR_POWER.toFixed(2)})) * grown;
      cover = mix(far, crown, nt_lod);
      lit = mix(1.0, lit, nt_lod);
    }
    // each crown one of the TREE_GREENS by its hash; far off, their mean
    float gh = fract(bh * 13.7) * 4.0;
    vec3 green = gh < 1.0 ? ${v3(TREE_GREENS[0])} : gh < 2.0 ? ${v3(TREE_GREENS[1])} : gh < 3.0 ? ${v3(TREE_GREENS[2])} : ${v3(TREE_GREENS[3])};
    green = mix(${v3([0, 1, 2].map(k => TREE_GREENS.reduce((a, t) => a + t[k], 0) / TREE_GREENS.length))}, green, nt_lod);
    fragColor.rgb = green * lit * (1.0 - look.farShade);
    ${extension.opts.trees ? 'cover *= 1.0 - trees_hide(nt_world);   // near the camera the measured 3D trees stand instead (scene/trees.ts)' : ''}
    fragColor.a *= cover * nt_near;
    if (fragColor.a < 0.02) discard;   // the surface writes depth only where there is a crown
  }
`,
      },
    };
  }
}
