/**
 * Measured trees near the camera (DESIGN.md 7, Trees; docs/design/water_land.md, Measured trees). Each tree the
 * pipeline found in the City's 2025 LiDAR (pipeline/treetops.py) stands where its top was found, as tall as it was
 * measured and with the crown width measured round it, drawn as one instance of a code-made tree (crown.ts
 * crownTree) by the street props' instancing pattern (streetsLayer.ts). Its form is by rule; its place, height, and
 * width are data, so the trees stay with illustrative detail off.
 *
 * They are drawn within a band round the camera (TREE_BAND_M, held to TREE_BUDGET trees, nearest tiles first), each
 * shrinking away to its foot over the band's outer quarter. Over the same distances the painted park and street crowns
 * (look/canopy.ts) give way where the 3D trees stand: look/trees_hide.ts gives a painted layer the share at a ground
 * point, from the band, the mask of measured ground (no survey gap), and the year rule. Beyond the band the painted
 * canopy carries the trees, as before.
 *
 * A tree whose kind is known (treetops.bin `kind`: pipeline/tree_kinds.py) takes that kind's green and crown form
 * (TREE_KINDS); the rest take a green by hash and the common round crown. Both go with illustrative detail.
 *
 * Years: the park map's rule, citywide. A tree shows from PARK_MEASURED_FROM, each patch of about 45 m changing over in
 * a year set by noise in the PARK_MEASURED_BLEND_YEARS before it, the same noise as the park map, taken at the tree's
 * foot. A tree inside a scene building that stood after the blend began waits for that building's end (`from`).
 *
 * Each 256 m tile's arrays are made once and kept, and the tiles drawn are joined into one layer for the near trees and
 * one for the far, kept while the same tiles are drawn (the data identity rule, DESIGN.md 14.1); the solid layer stands on
 * the ground at its foot, worked out on the CPU from the terrain (groundAt), so it is not draped; its drop shadow is
 * draped like the street props' shadows.
 */
import { squareBox } from './view_boxes';
import { askFile, sceneUrl } from '../scene_files';
import { gunzip } from '../load_decode';
import { Layer, gouraudMaterial, project32, COORDINATE_SYSTEM, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import type { Device, Texture } from '@luma.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { SHADOW_ALPHA, SHADOW_COLOR, SHADOW_LIFT_M, TREE_GREENS, TREE_KIND_GREENS, type RGBA } from './palette';
import { bareTree } from './bare_tree';
import { CLUMP_SHADE, CLUMPS, CREASE, CROWN_FILM_GLSL, CROWN_GLSL, CROWN_HALF_H, CROWN_MID, CROWN_PAGE_GLSL, crownFit, crownPicture, crownTree, indexed, FILM_SPRAY, PICTURE_N } from './crown';
import { FILM } from '../film';
import { lookModule, lookState, HazeExtension } from './look/uniforms';
import { CANOPY_GLSL } from './look/canopy';
import { TREE_FADE_INNER } from './look/trees_hide';
import { groundAt, type TerrainData } from './terrain';

/** The band round the camera where the 3D trees stand, in metres from the eye (the outer quarter fades), and the most
 *  trees drawn at once: tiles beyond the budget are left to the painted canopy, and the band is drawn in to them.
 *  # heuristic: a 7 m crown is about 6 px at 1080p at 1900 m, and the budget holds the frame time (DESIGN.md 14). */
export const TREE_BAND_M = 1400;
export const TREE_BUDGET = 40000;
/** Tiles nearer than this (m) draw the full tree (crown.ts, about 90 triangles) and a drop shadow; farther ones the
 *  coarse tree (about 28) and no shadow, where a crown is under about 25 px and its shadow a few. # heuristic */
export const TREE_NEAR_M = 450;
/** Tiles nearer than this (m) draw the same tree cut finer (about 340 triangles), since at eye level the coarser one's
 *  straight outline shows, and trees within TREE_ROUND_M of the eye finer still (about 1,300), under the same shadow. The
 *  lobes, colours, and size are the same. Which trees are that near is worked out again each TREE_ROUND_STEP_M the eye
 *  moves, so a frame seldom does it. # heuristic */
export const TREE_CLOSE_M = 100, TREE_ROUND_M = 55, TREE_ROUND_STEP_M = 10;
/** On the page, at most this many tiles' arrays are made in one frame (nearest first), so a jump of the camera spreads
 *  the work over a few frames; the band is drawn in to the first tile left for later. # heuristic */
export const TREE_NEW_PER_FRAME = 6;

/** How far a tree's green is lighter or darker than its kind's, in total. # heuristic */
export const TREE_VARY = 0.22;
/** The measured trees' greens against TREE_GREENS: a little deeper, since the sun is on them. # heuristic */
export const TREE_TONE = 0.94;
/** What a tree's kind (pipeline/tree_kinds.py KINDS, in its order) changes: the pair of greens it lies between, and how far
 *  its crown narrows to the top (0 round, 1 a point). The first, the unknown, keeps TREE_GREENS by hash. # heuristic */
export const TREE_KINDS: { greens?: [RGBA, RGBA]; taper: number }[] = [
  { taper: 0 }, ...TREE_KIND_GREENS.map((greens, i) => ({ greens, taper: [0.72, 0.5, 0.25, 0, 0, 0, 0][i] })),
];
const GREEN_MEAN = [0, 1, 2].map(k => TREE_GREENS.reduce((a, t) => a + t[k], 0) / TREE_GREENS.length / 255 * TREE_TONE);
/** A crown's side away from the sun, brighter by this share per channel: leaves let some sun through, warm and green, so
 *  a tree seen against the light is a deeper green and not near black. # heuristic */
export const CROWN_THROUGH: [number, number, number] = [0.42, 0.46, 0.30];
/** A crown full in the sun, against a wall of its tone: a crown is leaves at every angle, so it never takes the light a flat
 *  face does, and is not the lightest thing in the frame. No gloss either. # heuristic */
export const CROWN_SUNLIT = 0.94;
const MATTE = { specularColor: [0, 0, 0] };
/** The light left in a crease between lobes or clumps, and on a crown's underside. # heuristic */
export const CROWN_CREASE = 0.78, CROWN_UNDER = 0.76;
/** The flat tones: the sun's incidence at each edge, and the share of the sun it brings. # heuristic */
export const STEPS: [number, number][] = [[-0.08, 0.34], [0.38, 0.33], [0.78, 0.24]];
/** In a film (film.ts), trees nearer than FILM_NEAR_M take about 5,000 triangles and those to FILM_M about 1,300, broken into clumps
 *  of leaves, which ease away toward FILM_M (m from the eye). */
export const FILM_NEAR_M = 260, FILM_M = 1000;
/** `?treelook=`: the crown's form while it is being chosen: tones (a round crown), lobes, steps (lobes in flat tones), soft (between the two). */
const LOOKS: Record<string, [number, number, number, number]> = { tones: [0, 0, 0, 0], lobes: [1, 0, 0, 0], soft: [1, 0.45, 0, 0], steps: [1, 1, 0, 0] };
const TREE_FORM = LOOKS[(typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('treelook')) ?? 'soft'] ?? LOOKS.soft;

export interface TreesData {
  tileM: number;
  perTree: number;   // bytes: 8 with a kind, 7 in a bundle from before it
  posStep: number; hStep: number; wStep: number; fromBase: number;
  index: Map<string, { tx: number; ty: number; offset: number; count: number }>;
  bytes: ArrayBuffer;
  mask: ImageBitmap;
  maskBounds: [number, number, number, number];
  measuredFrom: number;
  blendYears: number;
  count: number;
}

interface TreesMeta {
  tile_m: number; pos_step_m: number; h_step_m: number; w_step_m: number; from_base: number;
  tiles: [number, number, number][]; count: number; bytes_per_tree?: number;
  encoding?: 'gzip';   // set by tools/assemble_site.py, which compresses the file for the site
  mask: { bounds: [number, number, number, number]; cell_m: number };
  measured_from: number; blend_years: number;
}

/** The trees' bundle (treetops.json, .bin, and the mask), or undefined where the bundle has none. */
export async function loadTrees(base: string): Promise<TreesData | undefined> {
  try {
    const meta: TreesMeta = await (await askFile(sceneUrl(base, 'treetops.json'))).json();
    const [bytes, mask] = await Promise.all([
      askFile(sceneUrl(base, 'treetops.bin')).then(r => r.arrayBuffer()).then(b => (meta.encoding === 'gzip' ? gunzip(b) : b)),
      askFile(sceneUrl(base, 'treetops_mask.webp')).then(r => r.blob()).then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })),
    ]);
    const index = new Map<string, { tx: number; ty: number; offset: number; count: number }>();
    const perTree = meta.bytes_per_tree ?? 7;
    let off = 0;
    for (const [tx, ty, n] of meta.tiles) { index.set(`${tx},${ty}`, { tx, ty, offset: off, count: n }); off += n * perTree; }
    if (off !== bytes.byteLength) throw new Error(`treetops.bin holds ${bytes.byteLength} bytes, the index ${off}`);
    return { tileM: meta.tile_m, perTree, posStep: meta.pos_step_m, hStep: meta.h_step_m, wStep: meta.w_step_m, fromBase: meta.from_base,
      index, bytes, mask, maskBounds: meta.mask.bounds, measuredFrom: meta.measured_from, blendYears: meta.blend_years, count: meta.count };
  } catch (e) {
    console.warn('trees: none in this scene bundle', e);
    return undefined;
  }
}

interface TileArrays { length: number; attributes: Record<string, { value: Float32Array | Uint8Array; size: number; normalized?: boolean }> }

const hash = (i: number) => { const s = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); };

/** One tile's instances: the foot on the ground (absolute z), the scale (width, width, height), a heading and a tone
 *  by hash, and the year a building over the tree ended (0 for none). */
function tileArrays(d: TreesData, t: { tx: number; ty: number; offset: number; count: number }, terrain: TerrainData | null): TileArrays {
  const n = t.count, o = t.offset;
  const u8 = new Uint8Array(d.bytes, o, n * d.perTree);
  const pos = new Float32Array(n * 3), scale = new Float32Array(n * 3), heading = new Float32Array(n), from = new Float32Array(n);
  const tone = new Uint8Array(n * 4);
  const x0 = t.tx * d.tileM, y0 = t.ty * d.tileM;
  const lo = (k: number, a: number) => u8[a + 2 * k] | (u8[a + 2 * k + 1] << 8);
  for (let k = 0; k < n; k++) {
    const x = x0 + lo(k, 0) * d.posStep, y = y0 + lo(k, 2 * n) * d.posStep;
    const h = u8[4 * n + k] * d.hStep, w = u8[5 * n + k] * d.wStep, f = u8[6 * n + k];
    pos[3 * k] = x; pos[3 * k + 1] = y; pos[3 * k + 2] = terrain ? groundAt(terrain, x, y, 2025) : 0;
    // the crown's two axes a little apart (# heuristic, up to 15%), so crowns are not all round from above
    const e = 0.85 + 0.15 * hash(x * 0.37 + y * 1.13);
    scale[3 * k] = w; scale[3 * k + 1] = w * e; scale[3 * k + 2] = h;
    heading[k] = hash(x * 1.7 + y * 0.29) * Math.PI * 2;
    from[k] = f ? d.fromBase + f : 0;
    // one of the TREE_GREENS by hash, eased toward the next, and lighter or darker by TREE_VARY
    const kind = TREE_KINDS[d.perTree > 7 ? u8[7 * n + k] : 0] ?? TREE_KINDS[0], pair = kind.greens;
    const g = hash(x * 0.71 + y * 2.3) * TREE_GREENS.length;
    const a = pair ? pair[0] : TREE_GREENS[Math.floor(g) % TREE_GREENS.length], b = pair ? pair[1] : TREE_GREENS[(Math.floor(g) + 1) % TREE_GREENS.length];
    const u = (pair ? 1 : 0.35) * (g % 1), v = (1 + TREE_VARY * (hash(x * 3.1 + y * 0.53) - 0.5)) * TREE_TONE;
    for (let c = 0; c < 3; c++) tone[4 * k + c] = Math.round(Math.min(255, (a[c] * (1 - u) + b[c] * u) * v));
    tone[4 * k + 3] = Math.round(255 * (1 - kind.taper));
  }
  return { length: n, attributes: {
    instancePositions: { value: pos, size: 3 }, instanceScales: { value: scale, size: 3 }, instanceHeadings: { value: heading, size: 1 },
    instanceFrom: { value: from, size: 1 }, instanceColors: { value: tone, size: 4, normalized: true },
  } };
}

const tileCache = new Map<string, { terrain: TerrainData | null; exag: number; arrays: TileArrays }>();
function tileReady(key: string, terrain: TerrainData | null, exag: number): boolean {
  const hit = tileCache.get(key);
  return !!hit && hit.terrain === terrain && hit.exag === exag;
}
function tileData(d: TreesData, key: string, terrain: TerrainData | null, exag: number): TileArrays {
  const hit = tileCache.get(key);
  if (hit && hit.terrain === terrain && hit.exag === exag) return hit.arrays;
  const arrays = tileArrays(d, d.index.get(key)!, terrain);
  tileCache.set(key, { terrain, exag, arrays });
  return arrays;
}

/** The tiles drawn together as one layer: their arrays joined, kept while the same tiles are drawn (a few sets are kept,
 *  so the camera moving back and forth over a tile's edge does not join them again each time). */
const joined = new Map<string, TileArrays>();
function joinTiles(d: TreesData, keys: string[], terrain: TerrainData | null, exag: number): TileArrays {
  const id = keys.join(';');
  const hit = joined.get(id);
  if (hit) { joined.delete(id); joined.set(id, hit); return hit; }
  const parts = keys.map(k => tileData(d, k, terrain, exag));
  const n = parts.reduce((a, p) => a + p.length, 0);
  const attributes: TileArrays['attributes'] = {};
  for (const [name, a0] of Object.entries(parts[0].attributes)) {
    const out = new (a0.value.constructor as Float32ArrayConstructor)(n * a0.size);
    let o = 0;
    for (const p of parts) { out.set(p.attributes[name].value, o); o += p.attributes[name].value.length; }
    attributes[name] = { ...a0, value: out };
  }
  const arrays = { length: n, attributes };
  joined.set(id, arrays);
  while (joined.size > (FILM ? 10 : 6)) joined.delete(joined.keys().next().value!);
  return arrays;
}

/** The trees of `a` in two: those that stand bare (the video's; also the page's roundest, below) and those in leaf, by distance from a point: all bare within r0, none past r1,
 *  and between them a share by hash. Kept with the arrays, so a frame does not split them again. */
const split = new WeakMap<TileArrays, { key: string; bare: TileArrays; leaf: TileArrays }>();
function splitBare(a: TileArrays, at: NonNullable<TreeOptions['bare']>): { bare: TileArrays; leaf: TileArrays } {
  const key = at.join(), hit = split.get(a);
  if (hit && hit.key === key) return hit;
  const pos = a.attributes.instancePositions.value, picks: [number[], number[]] = [[], []], [x0, y0, r0, r1] = at;
  for (let k = 0; k < a.length; k++) {
    const x = pos[3 * k], y = pos[3 * k + 1], d = Math.hypot(x - x0, y - y0);
    picks[d < r0 + (r1 - r0) * hash(x * 0.9 + y * 0.41) ? 1 : 0].push(k);
  }
  const take = (ks: number[]): TileArrays => ({ length: ks.length, attributes: Object.fromEntries(Object.entries(a.attributes).map(([name, v]) => {
    const out = new (v.value.constructor as Float32ArrayConstructor)(ks.length * v.size);
    ks.forEach((k, i) => { for (let c = 0; c < v.size; c++) out[i * v.size + c] = v.value[k * v.size + c]; });
    return [name, { ...v, value: out }];
  })) });
  const made = { key, bare: take(picks[1]), leaf: take(picks[0]) };
  split.set(a, made);
  return made;
}

// --- the layer --------------------------------------------------------------------------------------------------------

const uniformBlock = /* glsl */ `\
layout(std140) uniform treesUniforms {
  float mode;
  float measured;
  float blend;
  float shade;
  vec4 eye;
  vec4 form;
} trees;
`;
type TreeUniforms = { mode: number; measured: number; blend: number; shade: number; eye: number[]; form: number[] };
const treesModule = {
  name: 'trees',
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: { mode: 'f32', measured: 'f32', blend: 'f32', shade: 'f32', eye: 'vec4<f32>', form: 'vec4<f32>' },
  getUniforms: (p?: Partial<TreeUniforms>) => (p ?? {}),
} as const;

const FIT = crownFit();
const NOISE = CANOPY_GLSL.split('float can_lod')[0];

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME measured-tree-vertex
in vec3 positions;
in vec3 normals;
in vec4 colors;
in vec3 instancePositions;   // the tree's foot: scene metres from the origin, z on the ground
in float instanceHeadings;
in vec3 instanceScales;      // crown width, width across, height
in vec4 instanceColors;      // the crown's green, and 1 less how far it narrows to the top
in float instanceFrom;       // a building over the tree ended this year (0: none)
out vec4 vColor;      // a trunk's lit colour, and 1; or a crown's colour out of the sun, and 0
out vec3 vSun;        // what the sun adds to it where it falls square on
out vec4 vDir;        // the direction from the crown's middle, and the tree's hash
out vec4 vLight;      // toward the sun, in the crown's own axes; w unused
out vec2 vTurn;       // the upper lobes' turn (crown.ts)
float vFade;
${NOISE}
#ifdef TREE_FILM
${CROWN_GLSL}
${CROWN_FILM_GLSL}
#endif
void main(void) {
  // the year rule (the park map's patches, look/canopy.ts): hidden before its patch's year, or while a building stood
  float t = clamp((look.year - (trees.measured - trees.blend)) / trees.blend, 0.0, 1.0) * 1.2 - 0.1;
  float k = step(can_noise(instancePositions.xy / 45.0 + 9.0), t) * step(instanceFrom, look.year);
  // the band: 1 inside, fading over its outer quarter (the same distance as treesHideGlsl's)
  float d = length(vec3(instancePositions.xy - trees.eye.xy, trees.eye.z));
  vFade = 1.0 - smoothstep(trees.eye.w * ${TREE_FADE_INNER.toFixed(2)}, trees.eye.w, d);
  if (k < 0.5 || vFade <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); vColor = vec4(0.0); vSun = vec3(0.0); vDir = vec4(0.0); vLight = vec4(0.0); vTurn = vec2(0.0); return; }
  float c = cos(instanceHeadings), s = sin(instanceHeadings);
  // the band's outer part: each tree shrinks away to its foot (no transparency, so nothing shimmers)
  bool crown = colors.a < 0.25;
  float seed = fract(instanceHeadings * 7.31);
  vTurn = vec2(cos(seed * 6.2832), sin(seed * 6.2832));
  vec3 form = positions;
  if (crown) {
#ifdef TREE_FILM
    float reach = mix(1.0, crown_at(normals, vTurn).w, trees.form.x);
    if (trees.form.x > 0.0) {
      // the clumps stand out of the lobes, less with distance, so a tree does not change where the page's mesh takes over
      float far = 1.0 - smoothstep(${(FILM_M * 0.6).toFixed(1)}, ${FILM_M.toFixed(1)}, d);
      vec3 q = normals * reach;
${CLUMPS.map(([k, out]) => `      reach += ${out.toFixed(3)} * far * (crown_clump(q * ${k.toFixed(1)}, seed).w - 0.75);`).join('\n')}
      reach = min(reach, 1.0);
    }
    form = normals * reach;
    if (trees.form.x > 0.0) form = vec3(form.xy * ${FIT.across.toFixed(3)}, form.z * ${FIT.up.toFixed(3)} + ${FIT.lift.toFixed(3)});   // to the measured size
#else
    form = mix(normals, positions, trees.form.x);   // the mesh stands on the lobes (crown.ts crownTree)
#endif
    form.xy *= 1.0 - (look.illustrative > 0.5 ? 1.0 - instanceColors.a : 0.0) * clamp(0.5 * form.z + 0.5, 0.0, 1.0);
    form = vec3(0.5 * form.xy, ${CROWN_MID.toFixed(3)} + ${CROWN_HALF_H.toFixed(3)} * form.z);
  }
  vec3 local = form * instanceScales * sqrt(vFade);   // by area, as the painted crowns come back
  vec2 off = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec3 pos = instancePositions + vec3(off, local.z);
  if (trees.mode > 0.5) {
    // shadow: along the light to the ground (draped, so z is the lift above it), as look/shadows.ts pushes the buildings
    vec3 sd = look.sunDir.xyz;
    vec2 dir = normalize(sd.xy);
    float run = local.z * length(sd.xy) / max(-sd.z, 0.05);
    pos = vec3(instancePositions.xy + off + dir * run, ${SHADOW_LIFT_M.toFixed(2)});
  }
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  // which green a crown takes is a rule (palette.ts TREE_GREENS), so with illustrative detail off all take the mean
  vec3 green = look.illustrative > 0.5 ? instanceColors.rgb : vec3(${GREEN_MEAN.map(v => v.toFixed(4)).join(', ')});
  vec3 base = crown ? green : colors.rgb;
  vSun = vec3(0.0); vDir = vec4(normals, seed);
  vec3 toSun = -look.sunDir.xyz;
  vLight = vec4(toSun.x * c + toSun.y * s, toSun.y * c - toSun.x * s, toSun.z, 0.0);
  if (trees.mode < 0.5) {
    vec3 n = crown ? toSun : vec3(normals.x * c - normals.y * s, normals.x * s + normals.y * c, normals.z);
    geometry.normal = project_normal(n);
    vec3 lit = lighting_getLightColor(base, project.cameraPosition, geometry.position.xyz, geometry.normal);
    vColor = vec4(lit, 1.0);
    if (crown) {
      vec3 shade = lighting_getLightColor(base, project.cameraPosition, geometry.position.xyz, -geometry.normal);
      vColor = vec4(shade * (1.0 + vec3(${CROWN_THROUGH.map(v => v.toFixed(2)).join(', ')})), 0.0);
      vSun = lit * ${CROWN_SUNLIT.toFixed(3)} - vColor.rgb;
    }
  } else {
    vColor = vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, ${SHADOW_ALPHA.toFixed(3)} * trees.shade);
  }
  // vColor is a carrier here, not a colour: the extensions colour the fragment
}
`;

const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME measured-tree-fragment
precision highp float;
in vec4 vColor;
in vec3 vSun;
in vec4 vDir;
in vec4 vLight;
in vec2 vTurn;
out vec4 fragColor;
#ifdef TREE_FILM
${CROWN_GLSL}
${CROWN_FILM_GLSL}
#else
${CROWN_PAGE_GLSL}
#endif
void main(void) {
  fragColor = vColor;
  // how much of the crown a pixel spans, before any branch
  float px = length(fwidth(vDir.xyz));
  if (trees.mode < 0.5) {
    fragColor.a = 1.0;
    if (vColor.a < 0.5) {
      vec3 d = normalize(vDir.xyz), n = d;
      float near = trees.form.x * (1.0 - smoothstep(0.35, 0.8, px)), open = 1.0;   // lobes under a few pixels give way to the round crown
#ifdef TREE_FILM
      if (near > 0.0) {
        vec4 at = crown_at(d, vTurn);
        n = normalize(mix(d, at.xyz, near));
        open = mix(1.0, smoothstep(${CREASE[0].toFixed(2)}, ${CREASE[1].toFixed(2)}, at.w), near);   // 0 deep in a crease
        vec3 q = d * at.w;
        float w; vec4 k;
${[...CLUMPS.map(([k], i) => ({ k, ...CLUMP_SHADE[i] })), FILM_SPRAY].map(c => { const k = c.k; return `        w = trees.form.x * (1.0 - smoothstep(0.12, 0.35, px * ${k.toFixed(1)}));
        if (w > 0.0) { k = crown_clump(q * ${k.toFixed(1)}, vDir.w); n = normalize(n + ${c.turn.toFixed(2)} * w * k.xyz / max(length(k.xyz), 0.2)); open *= mix(1.0, smoothstep(${c.from.toFixed(2)}, ${c.to.toFixed(2)}, k.w), ${c.deep.toFixed(2)} * w); }`; }).join('\n')}
      }
#else
      if (near > 0.0) {
        vec4 at = crown_leaves(d, px);
        n = normalize(mix(d, at.xyz, near));
        open = mix(1.0, at.w, near);
      }
#endif
      float l = dot(n, vLight.xyz);
      float lit = smoothstep(-0.35, 1.0, l);
      if (trees.form.y > 0.0) {
        // a few flat tones, as the buildings' faces are flat; each edge a pixel or so wide
        float e = max(1.5 * px, 0.02);
        float steps = ${STEPS.map(([at, up]) => `${up.toFixed(2)} * smoothstep(${at.toFixed(2)} - e, ${at.toFixed(2)} + e, l)`).join(' + ')};
        lit = mix(lit, steps, trees.form.y);
      }
      float under = mix(${CROWN_UNDER.toFixed(2)}, 1.0, smoothstep(-0.9, 0.25, d.z));   // less sky underneath
      fragColor.rgb = (vColor.rgb + vSun * lit * mix(0.6, 1.0, open)) * under * mix(${CROWN_CREASE.toFixed(2)}, 1.0, open);
    }
  }
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

type TreeLayerProps = LayerProps & { mode: 'solid' | 'shadow'; kind: MeshKind; form: [number, number, number, number]; eye: [number, number, number, number]; measuredFrom: number; blendYears: number; shade: number };

const defaultProps: DefaultProps<TreeLayerProps> = {
  mode: 'solid',
  kind: 'near',
  form: { type: 'array', value: [0, 0, 0, 0], compare: true },
  eye: { type: 'array', value: [0, 0, 0, 0], compare: true },
  measuredFrom: 2005,
  blendYears: 10,
  shade: 1,
};

export class TreeLayer extends Layer<TreeLayerProps> {
  static layerName = 'TreeLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model };

  getShaders() {
    return super.getShaders({ vs, fs, defines: this.props.kind.startsWith('film') ? { TREE_FILM: 1 } : {}, modules: [project32, gouraudMaterial, lookModule, treesModule] });
  }

  initializeState(): void {
    this.getAttributeManager()!.addInstanced({
      instancePositions: { size: 3, type: 'float32', accessor: 'getPosition' },
      instanceHeadings: { size: 1, type: 'float32', accessor: 'getHeading' },
      instanceScales: { size: 3, type: 'float32', accessor: 'getScale', defaultValue: [1, 1, 1] },
      instanceColors: { size: 4, type: 'unorm8', accessor: 'getColor', defaultValue: [128, 128, 128, 255] },
      instanceFrom: { size: 1, type: 'float32', accessor: 'getFrom', defaultValue: 0 },
    });
  }

  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (params.changeFlags.extensionsChanged || !this.state.model || params.props.kind !== params.oldProps.kind) {
      this.state.model?.destroy();
      const m = treeMesh(this.props.kind);
      this.state.model = new Model(this.context.device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
        geometry: new Geometry({
          topology: 'triangle-list',
          indices: { size: 1, value: m.indices },
          attributes: { positions: { size: 3, value: m.positions }, normals: { size: 3, value: m.normals }, colors: { size: 4, value: m.colors } },
        }),
        isInstanced: true,
      });
      this.getAttributeManager()!.invalidateAll();
    }
  }

  draw(): void {
    const { model } = this.state;
    if (!model) return;
    model.shaderInputs.setProps({ trees: { mode: this.props.mode === 'solid' ? 0 : 1, measured: this.props.measuredFrom, blend: this.props.blendYears,
      shade: this.props.shade, eye: this.props.eye, form: lookState.illustrative ? this.props.form : [0, 0, 0, 0] } });
    if (!this.props.kind.startsWith('film')) model.setBindings({ crown_picture: pictureTexture(this.context.device) as never });
    model.setInstanceCount(this.getNumInstances());
    model.draw(this.context.renderPass);
  }
}

/** The meshes: the page's near and far trees, the video's bare ones, and a film's two nearer ones. */
const MESHES = {
  round: () => crownTree(3, 10), close: () => crownTree(2, 8), near: () => crownTree(1, 6), far: () => crownTree(0, 4, true), bare: bareTree,
  film: () => crownTree(4, 8), 'film-far': () => crownTree(3, 6),
};
type MeshKind = keyof typeof MESHES;
const made: Partial<Record<MeshKind, ReturnType<typeof indexed>>> = {};
const treeMesh = (k: MeshKind) => (made[k] ??= indexed(MESHES[k]()));

const pictures = new WeakMap<Device, Texture>();
/** The crown's picture (crown.ts) as a texture with its smaller copies, made at the first tree drawn. */
function pictureTexture(device: Device): Texture {
  let t = pictures.get(device);
  if (!t) {
    t = device.createTexture({ data: crownPicture(), width: PICTURE_N, height: PICTURE_N, format: 'rgba8unorm', mipLevels: 5,
      sampler: { minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' } });
    t.generateMipmapsWebGL();
    pictures.set(device, t);
  }
  return t;
}

const haze = new HazeExtension();
const hazeAlpha = new HazeExtension({ alpha: true });

export interface TreeOptions {
  year: number;
  look: boolean;
  origin: [number, number];
  /** The eye in scene metres (x, y) and its height above the ground under it. */
  eye: [number, number, number];
  /** Whether a box (scene metres, x0 y0 x1 y1) from the ground to `top` metres is in the frame. */
  inView: (box: [number, number, number, number], top: number) => boolean;
  terrain: TerrainData | null;
  exag: number;
  /** The drop shadows' strength (the motion-lite fade of the building shadows, SceneOptions.passFade). */
  shadows: number;
  /** Debug and timing: the band's outer radius and the budget (?treeband=, ?treebudget=). */
  band?: number;
  budget?: number;
  /** On the page, TREE_NEW_PER_FRAME; a render leaves it out, so each frame is a function of its own time. */
  newPerFrame?: number;
  /** The full tree and its shadow out to here (m), in place of TREE_NEAR_M: the video's (render/flyover.mjs). */
  near?: number;
  /** Trees round a point drawn without leaves (scene/bare_tree.ts): x, y, all within this many metres, none past this
   *  many. The video's only (?bare=). */
  bare?: [number, number, number, number];
}

/** What `withTrees` chose this frame: the band's outer radius (0: none drawn) and the trees drawn. */
export const treesFrame = { band: 0, count: 0, tiles: 0 };

/**
 * The scene's layers with the measured trees near the camera: the solids after the street props' solids (or last),
 * and the shadows after the buildings' shadows. Sets `lookState.trees` (the band the painted canopy gives way in).
 */
export function withTrees(layers: Layer[], d: TreesData | undefined, opt: TreeOptions): Layer[] {
  lookState.trees = [0, 0, 0, 0];
  treesFrame.band = 0; treesFrame.count = 0; treesFrame.tiles = 0;
  if (!d || !opt.look || opt.year < d.measuredFrom - d.blendYears) return layers;
  const R = opt.band ?? TREE_BAND_M, budget = opt.budget ?? TREE_BUDGET;
  const [ex, ey, eh] = opt.eye;
  if (eh >= R) return layers;
  const T = d.tileM, reach = Math.sqrt(R * R - eh * eh);
  const cand: { key: string; dist: number; count: number }[] = [];
  for (let ty = Math.floor((ey - reach) / T); ty <= Math.floor((ey + reach) / T); ty++) {
    for (let tx = Math.floor((ex - reach) / T); tx <= Math.floor((ex + reach) / T); tx++) {
      const key = `${tx},${ty}`, t = d.index.get(key);
      if (!t) continue;
      const dx = Math.max(tx * T - ex, 0, ex - (tx + 1) * T), dy = Math.max(ty * T - ey, 0, ey - (ty + 1) * T);
      const dist = Math.hypot(dx, dy, eh);
      if (dist >= R) continue;
      if (!opt.inView(squareBox(t, tx, ty, T), 45)) continue;
      cand.push({ key, dist, count: t.count });
    }
  }
  if (!cand.length) return layers;
  cand.sort((a, b) => a.dist - b.dist);
  let band = R, total = 0, made = 0;
  const keep: { key: string; dist: number }[] = [];
  for (const c of cand) {
    if (total + c.count > budget) { band = Math.max(c.dist, 1); break; }
    if (!tileReady(c.key, opt.terrain, opt.exag) && opt.newPerFrame !== undefined && made++ >= opt.newPerFrame) { band = Math.max(c.dist, 1); break; }
    total += c.count; keep.push(c);
  }
  if (!keep.length) return layers;
  lookState.trees = [ex, ey, eh, band];
  treesFrame.band = band; treesFrame.count = total; treesFrame.tiles = keep.length;
  const eye: [number, number, number, number] = [ex, ey, eh, band];
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0] as [number, number, number],
    pickable: false, eye, measuredFrom: d.measuredFrom, blendYears: d.blendYears };
  // one layer each for the near trees, their shadows, and the far trees (a layer per tile costs the page's main thread
  // more than the trees cost the GPU)
  const near = opt.near ?? TREE_NEAR_M;
  const tiers: [MeshKind, number][] = [['near', near], ['far', Infinity]];
  if (FILM) tiers.unshift(['film', FILM_NEAR_M], ['film-far', FILM_M]);
  else tiers.unshift(['close', TREE_CLOSE_M]);
  const solids: Layer[] = [], shadows: Layer[] = [];
  const add = (id: string, kind: MeshKind, data: TileArrays, shadow: boolean) => {
    if (!data.length) return;
    solids.push(new TreeLayer({ id: `trees-${id}`, ...common, data, mode: 'solid', kind, form: TREE_FORM, material: MATTE, extensions: [haze], parameters: { cullMode: 'back' } } as never));
    // each ground pixel shaded once, by the buildings' shadows' stencil rule (look/shadows.ts); the nearest trees cast the next mesh's
    if (shadow && opt.shadows > 0.01) shadows.push(new TreeLayer({ id: id === 'near' ? 'tree-shadows' : `tree-shadows-${id}`, ...common, data, mode: 'shadow', kind: kind === 'film' ? 'film-far' : kind === 'round' ? 'close' : kind, form: TREE_FORM, shade: opt.shadows, extensions: [hazeAlpha],
      parameters: { depthTest: true, depthCompare: 'less-equal', depthWriteEnabled: false, cullMode: 'none',
        stencilCompare: 'equal', stencilWriteMask: 0xff, stencilPassOperation: 'increment-clamp', stencilFailOperation: 'keep',
        stencilDepthFailOperation: 'keep' } } as never));
  };
  let from = 0;
  for (const [kind, to] of tiers) {
    const keys = keep.filter(c => c.dist >= from && c.dist < to).map(c => c.key);
    from = Math.max(from, to);
    if (!keys.length) continue;
    const data = joinTiles(d, keys, opt.terrain, opt.exag);
    if (kind === 'close') {
      const by = TREE_ROUND_STEP_M, on = (v: number) => Math.round(v / by) * by;
      const r = on(Math.sqrt(Math.max(TREE_ROUND_M ** 2 - eh * eh, 0)));
      const s = splitBare(data, [on(ex), on(ey), r, r]);
      add('round', 'round', s.bare, true);
      add('close', 'close', s.leaf, true);
      continue;
    }
    if (!opt.bare || kind === 'far') { add(kind, kind, data, kind !== 'far'); continue; }
    const s = splitBare(data, opt.bare);
    add(kind, kind, s.leaf, true);
    add(kind === 'near' ? 'bare' : `bare-${kind}`, 'bare', s.bare, true);
  }
  const out = [...layers];
  const isKind = (l: Layer, id: string) => l.id === id || l.id.startsWith(`${id}#`);
  let lastShadow = -1, lastAo = -1;
  out.forEach((l, i) => {
    if (isKind(l, 'shadows') || isKind(l, 'landmark-shadows') || /^street-.*-shadow$/.test(l.id)) lastShadow = i;
    if (isKind(l, 'contact-shade')) lastAo = i;
  });
  // the solids before the labels
  let at = out.findIndex(l => /labels$/.test(l.id.split('#')[0]));
  if (at < 0) at = out.length;
  out.splice(at, 0, ...solids);
  if (shadows.length) out.splice((lastShadow >= 0 ? lastShadow : lastAo >= 0 ? lastAo : 0) + 1, 0, ...shadows);
  return out;
}
