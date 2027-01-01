/**
 * The far band's small buildings painted into the ground (reports/frame_work.md, change 5), on the interactive page
 * only.
 *
 * In the far band a building under TALL_M is drawn as one flat face of its simplified outline (scene/lod.ts), some
 * millions of vertices in the widest views for what is a pixel or less per building. Here each standing unit of the
 * `low` set (the buildings of 4 by 4 tiles that still stand today) is rasterized once, in a worker, into a grid of
 * FAR_PAINT_TEXELS texels a side (about 8 m), each texel holding the earliest and the latest of the buildings whose
 * outline covers its centre (far_paint_worker.ts). The ground's rings are drawn a second time after the ground's
 * overlays (scene/terrain.ts withTerrain), and where a texel holds a building that stands in the frame's year, by the
 * same test as the data filter the far faces are drawn under, the ring takes that building's far tone (lod.ts
 * FAR_VS_MAIN_END, ported to the fragment stage) lit as an upward face; elsewhere it draws nothing. A unit's faces are
 * left out (layers.ts) once its paint is on the GPU; a unit not yet painted, a unit of ended buildings, and every unit
 * while the terrain is off keep the faces.
 *
 * What it gives up against the faces: a building is painted at the ground under its roof, not at the roof's height;
 * two buildings that share a texel show one of them (the latest that stands, else the earliest); and the far tone's
 * specular term is left out (under 3% of a flat roof's tone).
 *
 * Every building still shows in exactly its years: each texel's buildings are tested against the year in every frame,
 * as the far faces are, and a texel of a building not standing draws no paint.
 */
import { ROOF_LIGHT_GLSL, UP_LIGHT } from './look/roof_light';
import { LayerExtension, type Layer } from '@deck.gl/core';
import { letGo } from '../let_go';
import { dropPixels } from './gpu_data';
import { STANDING_FROM, tileFrame } from './live';
import { lodState, type LodSet } from './lod';
import { ROOF_PITCH_DEG, ROOF_WARM_MIX, SWITCH_YEARS } from './look/buildings';
import { SURF_YEAR0 } from './look/materials';
import { lookModule, lookState } from './look/uniforms';
import { rasterize, type PaintJob, type PaintResult } from './far_paint_worker';

/** Texels a side of a unit's paint. # heuristic: a unit is some 8 km wide, so a texel is about 8 m, the metres a CSS
 *  pixel covers where the far band begins (lod.ts FAR_FROM_M). */
export const FAR_PAINT_TEXELS = 1024;
/** The lookup grid from a point to the units whose paint covers it, in cells of this many metres. */
export const FAR_PAINT_CELL_M = 250;
/** Width of the per-building values' texture (3 texels per building). */
const ATTR_W = 4096;
/** Units handed to the GPU per frame (each is 8 MB). */
const UPLOADS_PER_FRAME = 1;
/** Units being rasterized or waiting for their frame at a time. # heuristic: with 3 the worker always has the next one in
 *  hand while a frame uploads the last. */
const RASTERS_OUT = 3;

/** `enabled`: the page's switch (`?farpaint=0`); `texels`: a side of a unit's paint, set before any is made (a phone's:
 *  phone_limits.ts); `active`: set by the page each frame, true when the paint can be
 *  drawn (the terrain is on with its rings); `current`: the set the frame's buildings paint. */
export const farPaint = { enabled: true, texels: FAR_PAINT_TEXELS, active: false, current: null as PaintSet | null, changed: false,
  /** The boxes of the tiles in view that are far and painted this frame: a ground ring draws its paint only where it
   *  meets one (terrain.ts withTerrain), so a view with no far ground draws none. */
  boxes: [] as [number, number, number, number][],
  /** The boxes of every far tile of a painted unit, in view or not: where the paint's shader can draw (its near tiles
   *  are masked); a ground ring's copy draws only its cells near these (terrain.ts cellsMeeting). */
  paintBoxes: [] as [number, number, number, number][] };

interface PaintUnit { j: number; layer: number; x0: number; y0: number; m: number; ids: Uint32Array | null; ready: boolean }
type Tex = { destroy(): void; writeData(d: ArrayBufferView, o?: object): void };
type Device = { createTexture(p: object): Tex };

export interface PaintValues {
  /** Per ring of the bundle: tone (4 bytes), wall, roof A, roof B (lod.ts setData), look (3 floats), height, filter. */
  color: Uint8Array; wall: Uint8Array; roofA: Uint8Array; roofB: Uint8Array;
  look: Float32Array; height: Float32Array; filter: Float32Array;
}

export class PaintSet {
  readonly units: (PaintUnit | undefined)[] = [];
  readonly list: PaintUnit[] = [];
  readonly grid: { x0: number; y0: number; nx: number; ny: number; data: Float32Array };
  readonly unitData: Float32Array;
  /** The per-building values, until they are on the GPU. */
  private attr: Uint32Array | null = null;
  private attrKey = '';
  private tex: { ids: Tex; attr: Tex | null; grid: Tex; units: Tex; attrKey: string; unitsDirty: boolean } | null = null;
  readyCount = 0;
  /** The largest texel's side (m) among the units. */
  readonly texelM: number;

  constructor(readonly set: LodSet, boxes: (k: number) => [number, number, number, number]) {
    set.units.forEach((u, j) => {
      // a unit of tiles still standing (their last end is the export's 9999), not a tile of ended buildings (live.ts)
      if ((u.end !== undefined && u.end < STANDING_FROM) || u.i1 <= u.i0) return;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const k of u.tiles) { const b = boxes(k); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
      const side = Math.max(x1 - x0, y1 - y0) + 2;
      const pu: PaintUnit = { j, layer: this.list.length, x0: x0 - 1, y0: y0 - 1, m: side / farPaint.texels, ids: null, ready: false };
      this.units[j] = pu;
      this.list.push(pu);
    });
    this.texelM = this.list.reduce((x, u) => Math.max(x, u.m), 0);
    this.unitData = new Float32Array(Math.max(1, this.list.length) * 4);
    this.list.forEach(u => this.unitData.set([u.x0, u.y0, u.m, 0], u.layer * 4));
    // the lookup grid: per cell, up to four units whose paint covers it (layer + 1, 0 for none)
    let gx0 = Infinity, gy0 = Infinity, gx1 = -Infinity, gy1 = -Infinity;
    for (const u of this.list) { gx0 = Math.min(gx0, u.x0); gy0 = Math.min(gy0, u.y0); gx1 = Math.max(gx1, u.x0 + u.m * farPaint.texels); gy1 = Math.max(gy1, u.y0 + u.m * farPaint.texels); }
    if (!this.list.length) gx0 = gy0 = gx1 = gy1 = 0;
    const nx = Math.max(1, Math.ceil((gx1 - gx0) / FAR_PAINT_CELL_M)), ny = Math.max(1, Math.ceil((gy1 - gy0) / FAR_PAINT_CELL_M));
    const data = new Float32Array(nx * ny * 4);
    for (const u of this.list) {
      const side = u.m * farPaint.texels;
      const c0 = Math.floor((u.x0 - gx0) / FAR_PAINT_CELL_M), c1 = Math.min(nx - 1, Math.floor((u.x0 + side - gx0) / FAR_PAINT_CELL_M));
      const r0 = Math.floor((u.y0 - gy0) / FAR_PAINT_CELL_M), r1 = Math.min(ny - 1, Math.floor((u.y0 + side - gy0) / FAR_PAINT_CELL_M));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = (r * nx + c) * 4;
        for (let q = 0; q < 4; q++) if (data[i + q] === 0) { data[i + q] = u.layer + 1; break; }
      }
    }
    this.grid = { x0: gx0, y0: gy0, nx, ny, data };
    this.askMore();
  }

  /** Ask for the rasters in the list's order, no more than RASTERS_OUT of them asked for and not yet on the GPU: each is
   *  8 MB, and so is a unit's copy of its outlines. */
  private asked = 0;
  private askMore(): void {
    while (this.asked < this.list.length && this.asked - this.readyCount < RASTERS_OUT) ask(this, this.list[this.asked++]);
  }

  /** Whether unit j of the set is painted (its faces can be left out). */
  painted(j: number): boolean { return !!this.units[j]?.ready; }
  /** Whether unit j's paint is on its way in the page's first set: its faces would be drawn for a second or two and then
   *  let go, at the height of the load (FIRST_PAINT_WAIT_MS). A later set replaces buildings on screen, so
   *  its faces are drawn until then. */
  soon(j: number): boolean {
    const u = this.units[j];
    return !!u && !u.ready && this === firstSet && !waitedLong();
  }

  /** The near tiles of each unit, one bit per slot (the far faces' mask), for the frame. */
  setMask(j: number, mask: number): void {
    const u = this.units[j];
    if (!u || this.unitData[u.layer * 4 + 3] === mask) return;
    this.unitData[u.layer * 4 + 3] = mask;
    if (this.tex) this.tex.unitsDirty = true;
  }

  /** The per-building values, rebuilt when `key` changes (the illustrative switch). */
  setValues(key: string, get: () => PaintValues): void {
    if (key === this.attrKey) return;
    const s = this.set, v = get(), n = s.count;
    const rows = Math.max(1, Math.ceil((n * 3) / ATTR_W));
    const a = new Uint32Array(rows * ATTR_W * 4);
    const u8 = new Uint8Array(a.buffer), f32 = new Float32Array(a.buffer);
    for (let p = 0; p < n; p++) {
      const ring = s.ring[p], o = p * 12;
      for (let k = 0; k < 4; k++) {
        u8[o * 4 + k] = v.color[ring * 4 + k];
        u8[(o + 1) * 4 + k] = v.wall[ring * 4 + k];
        u8[(o + 2) * 4 + k] = k < 3 ? v.roofA[ring * 4 + k] : s.ringSlot[p];
        u8[(o + 3) * 4 + k] = v.roofB[ring * 4 + k];
      }
      f32[o + 4] = v.look[ring * 3]; f32[o + 5] = v.look[ring * 3 + 1]; f32[o + 6] = v.look[ring * 3 + 2];
      f32[o + 7] = v.height[ring];
      f32[o + 8] = v.filter[ring * 2]; f32[o + 9] = v.filter[ring * 2 + 1];
    }
    this.attr = a;
    this.attrKey = key;
  }

  /** Make the textures once the per-building values exist, and hand the units whose raster is back to the GPU, a few
   *  per frame; a unit is painted from the next frame on (layers.ts leaves out its faces). */
  upload(layer: Layer): void {
    if (!this.attr && !this.tex?.attr) return;
    const device = layer.context.device as unknown as Device;
    const nearest = { minFilter: 'nearest', magFilter: 'nearest', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' };
    if (!this.tex) {
      this.tex = {
        ids: device.createTexture({ dimension: '2d-array', format: 'rg32uint', width: farPaint.texels, height: farPaint.texels,
          depth: Math.max(1, this.list.length), sampler: nearest }),
        attr: null, attrKey: '',
        grid: device.createTexture({ format: 'rgba32float', width: this.grid.nx, height: this.grid.ny, data: this.grid.data, sampler: nearest }),
        units: device.createTexture({ format: 'rgba32float', width: Math.max(1, this.list.length), height: 1, data: this.unitData, sampler: nearest }),
        unitsDirty: false,
      };
    }
    const t = this.tex;
    if (this.attr && t.attrKey !== this.attrKey) {
      t.attr?.destroy();
      t.attr = dropPixels(device.createTexture({ format: 'rgba32uint', width: ATTR_W, height: this.attr.length / (ATTR_W * 4), data: this.attr, sampler: nearest }));
      t.attrKey = this.attrKey;
      letGo(this.attr);
      this.attr = null;
    }
    if (t.unitsDirty) { t.units.writeData(this.unitData, { width: Math.max(1, this.list.length), height: 1 }); t.unitsDirty = false; }
    let left = UPLOADS_PER_FRAME;
    for (const u of this.list) {
      if (left <= 0) break;
      if (u.ready || !u.ids) continue;
      t.ids.writeData(u.ids, { z: u.layer, width: farPaint.texels, height: farPaint.texels, depthOrArrayLayers: 1 });
      letGo(u.ids);
      u.ids = null; u.ready = true; this.readyCount++; left--;
      farPaint.changed = true;
    }
    this.askMore();
  }

  /** Bind the paint's textures to a layer's models. False while no unit is painted. */
  bind(layer: Layer): boolean {
    const t = this.tex;
    if (!t || !t.attr || !this.readyCount) return false;
    for (const m of layer.getModels()) m.setBindings({ fp_ids: t.ids as never, fp_attr: t.attr as never, fp_grid: t.grid as never, fp_units: t.units as never });
    return true;
  }

  /** Whether a raster is back and not yet on the GPU. */
  get waiting(): boolean { return this.list.some(u => !u.ready && !!u.ids); }

  /** Free the textures; the set is forgotten, so a later use of its LodSet makes and rasterizes it again. */
  destroy(): void {
    sets.delete(this.set);
    if (!this.tex) return;
    this.tex.ids.destroy(); this.tex.attr?.destroy(); this.tex.grid.destroy(); this.tex.units.destroy();
    this.tex = null;
  }
}

// --- the rasters, in a worker --------------------------------------------------------------------------------------
let worker: Worker | null | undefined;
let nextKey = 1;
const jobs = new Map<number, { set: PaintSet; unit: PaintUnit }>();
function ask(set: PaintSet, unit: PaintUnit): void {
  const s = set.set, u = s.units[unit.j];
  const base = s.startIndices[u.i0];
  const si = new Uint32Array(u.i1 - u.i0 + 1);
  for (let p = u.i0; p <= u.i1; p++) si[p - u.i0] = s.startIndices[p] - base;
  const job: PaintJob = { key: nextKey++, n: farPaint.texels, x0: unit.x0, y0: unit.y0, m: unit.m, startIndices: si,
    positions: s.positions.slice(base * 2, s.startIndices[u.i1] * 2), first: u.i0 };
  jobs.set(job.key, { set, unit });
  if (worker === undefined) {
    try {
      worker = new Worker(new URL('./far_paint_worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (e: MessageEvent<PaintResult>) => done(e.data);
      worker.onerror = () => { worker = null; };
    } catch { worker = null; }
  }
  if (worker) worker.postMessage(job, [job.startIndices.buffer, job.positions.buffer]);
  else setTimeout(() => done({ key: job.key, ids: rasterize(job) }), 0);
}
function done(r: PaintResult): void {
  const j = jobs.get(r.key);
  if (!j) return;
  jobs.delete(r.key);
  j.unit.ids = r.ids;
  farPaint.changed = true;
}

/** The page's first set, and how long its faces are held back for its paint. # heuristic: the rasters take about a second
 *  here; past this (a worker that never answers) the faces are drawn. */
const FIRST_PAINT_WAIT_MS = 15_000;
let firstSet: PaintSet | null = null, firstAt = 0, waitOver = false;
const waitedLong = () => performance.now() - firstAt > FIRST_PAINT_WAIT_MS;
const sets = new WeakMap<LodSet, PaintSet>();
/** The paint of a `low` set, made (and its rasters asked for) on first use. */
let lastSet: PaintSet | null = null;
export function paintFor(s: LodSet, boxes: (k: number) => [number, number, number, number]): PaintSet {
  let p = sets.get(s);
  if (!p) { p = new PaintSet(s, boxes); sets.set(s, p); if (!firstSet) { firstSet = p; firstAt = performance.now(); } }
  // another bundle's buildings: the last one's textures go
  if (lastSet && lastSet !== p) lastSet.destroy();
  lastSet = p;
  return p;
}

/** Take the flag set when a raster came back or a unit was handed to the GPU: the page then makes a new frame, so the
 *  unit's faces are left out and its paint drawn. */
export function takeFarPaintChange(): boolean {
  // the end of the first set's wait: a frame that draws the faces of any unit still without its paint
  const over = !waitOver && !!firstSet && waitedLong();
  if (over) waitOver = true;
  const c = farPaint.changed || !!farPaint.current?.waiting || (over && firstSet!.readyCount < firstSet!.list.length);
  farPaint.changed = false;
  return c;
}

// --- the shader ----------------------------------------------------------------------------------------------------
const block = /* glsl */ `\
layout(std140) uniform farPaintUniforms {
  vec4 grid;
  vec4 tone;
  vec4 light;
  vec4 size;
} farPaint;
`;
const fpModule = {
  name: 'farPaint',
  vs: block,
  fs: block,
  uniformTypes: { grid: 'vec4<f32>', tone: 'vec4<f32>', light: 'vec4<f32>', size: 'vec4<f32>' },
  getUniforms: (p?: object) => (p ?? {}),
} as const;

const FS_DECL = /* glsl */ `${ROOF_LIGHT_GLSL}
in vec2 lc_world;
uniform highp usampler2DArray fp_ids;
uniform highp usampler2D fp_attr;
uniform highp sampler2D fp_grid;
uniform highp sampler2D fp_units;
uvec4 fp_texel(uint p, uint k) {
  uint i = p * 3u + k;
  return texelFetch(fp_attr, ivec2(int(i % ${ATTR_W}u), int(i / ${ATTR_W}u)), 0);
}
vec4 fp_rgba(uint x) { return vec4(float(x & 255u), float((x >> 8u) & 255u), float((x >> 16u) & 255u), float(x >> 24u)) / 255.0; }
// how much of building p stands in the frame's year, as the data filter the far faces are drawn under (0: none)
float fp_standing(uint p, out uvec4 t2) {
  t2 = fp_texel(p, 2u);
  float st = uintBitsToFloat(t2.x), en = uintBitsToFloat(t2.y), yr = farPaint.tone.z, fade = farPaint.tone.w;
  return fade > 0.0 ? (1.0 - smoothstep(yr - fade, yr, st)) * smoothstep(yr, yr + fade, en) : step(st, yr) * step(yr, en);
}
`;
const FS_MAIN_END = /* glsl */ `
  if (farPaint.size.w > 0.5) {
    vec2 fp_gc = floor((lc_world - farPaint.grid.xy) / farPaint.grid.z);
    if (fp_gc.x < 0.0 || fp_gc.y < 0.0 || fp_gc.x >= farPaint.grid.w || fp_gc.y >= farPaint.size.x) discard;
    vec4 fp_cand = texelFetch(fp_grid, ivec2(fp_gc), 0);
    uint fp_p = 0u;
    float fp_k = 0.0;
    float fp_n = farPaint.size.y;
    for (int c = 0; c < 4; c++) {
      float L = fp_cand[c] - 1.0;
      if (L < 0.0 || fp_k > 0.0) break;
      vec4 u = texelFetch(fp_units, ivec2(int(L), 0), 0);
      vec2 t = floor((lc_world - u.xy) / u.z);
      if (t.x < 0.0 || t.y < 0.0 || t.x >= fp_n || t.y >= fp_n) continue;
      uvec2 ab = texelFetch(fp_ids, ivec3(ivec2(t), int(L)), 0).rg;
      // the latest building there that stands, else the earliest; a building of a tile drawn in full is left to it
      for (int q = 0; q < 2; q++) {
        uint id = q == 0 ? ab.y : ab.x;
        if (id == 0u || (q == 1 && id == ab.y)) continue;
        uvec4 t2;
        float k = fp_standing(id - 1u, t2);
        if (k <= 0.0) continue;
        float slot = float(fp_texel(id - 1u, 0u).z >> 24u);
        if (mod(floor(u.w / exp2(slot)), 2.0) > 0.5) continue;
        fp_p = id; fp_k = k;
        break;
      }
    }
    if (fp_k <= 0.0) discard;
    uint p = fp_p - 1u;
    uvec4 t0 = fp_texel(p, 0u), t1 = fp_texel(p, 1u), t2 = fp_texel(p, 2u);
    vec4 fill = fp_rgba(t0.x), surfWall = fp_rgba(t0.y), surfRoofA = fp_rgba(t0.z), surfRoofB = fp_rgba(t0.w);
    vec3 bl = vec3(uintBitsToFloat(t1.x), uintBitsToFloat(t1.y), uintBitsToFloat(t1.z));
    float height = uintBitsToFloat(t1.w), start = uintBitsToFloat(t2.x);
    // the far faces' tone (lod.ts FAR_VS_MAIN_END): keep the two in step
    float code = bl.x;
    float riseQ = floor(code / 64.0 + 0.0078);
    code -= riseQ * 64.0;
    float lf_k = fp_k;
    if (riseQ > 0.5) lf_k = min(lf_k, clamp((look.year - start) / (riseQ * 0.25), 0.0, 1.0));
    float rest = floor(code / 2.0 + 0.25);
    float roofClass = mod(rest, 4.0);
    float material = floor(rest / 4.0 + 0.0625);
    vec2 nn = vec2(cos(bl.y), sin(bl.y));
    float sf_seed = fract(sin(bl.z * 0.0137 + bl.y * 91.7) * 43758.5453);
    float sy = surfWall.a * 255.0;
    float wk = sy > 0.5 ? clamp((look.year - (${SURF_YEAR0.toFixed(1)} + sy)) / ${SWITCH_YEARS.toFixed(1)}, 0.0, 1.0) : 0.0;
    vec3 wallTone = mix(fill.rgb, surfWall.rgb, wk);
    vec3 roof = mix(surfRoofA.rgb, surfRoofB.rgb, wk);
    if (material < 0.5) roof = mix(roof, wallTone, ${ROOF_WARM_MIX.toFixed(2)});
    if (roofClass < 0.5) {
      float pr = radians(${ROOF_PITCH_DEG.toFixed(1)});
      vec3 Ls = -look.sunDir.xyz;
      float flat_ = 0.55 + 0.65 * max(Ls.z, 0.0);
      roof *= 0.5 * (0.55 + 0.65 * max(dot(vec3(nn * sin(pr), cos(pr)), Ls), 0.0)
                   + 0.55 + 0.65 * max(dot(vec3(-nn * sin(pr), cos(pr)), Ls), 0.0)) / flat_;
    }
    float vary = look.illustrative > 0.5 ? sf_seed - 0.5 : 0.0;
    roof *= 1.0 + vary * 0.22;
    vec3 wall = wallTone * farPaint.tone.y * (1.0 + vary * 0.08);
    float q = farPaint.tone.x * height * lf_k;
    fragColor = vec4(mix(roof_lit(roof), wall * farPaint.light.rgb, q / (1.0 + q)), 1.0);
  } else discard;
`;

/** On a copy of a ground ring (terrain.ts withTerrain): the paint where a standing building's texel is, nothing
 *  elsewhere. Goes after the ring's own extension and before the haze. */
export class FarPaintExtension extends LayerExtension {
  static extensionName = 'FarPaintExtension';
  getShaders(this: Layer): object {
    return { modules: [lookModule, fpModule], inject: { 'vs:#decl': 'out vec2 lc_world;\n', 'fs:#decl': FS_DECL, 'fs:#main-end': FS_MAIN_END } };
  }
  draw(this: Layer): void {
    const set = farPaint.current;
    // the frame's first copy drawn (terrain.ts paintRings): the near tiles' mask changes with the view, so it goes up
    // whichever ring meets the paint
    if (set && (this.props as unknown as { fpUpload?: boolean }).fpUpload) set.upload(this);
    const on = !!set && farPaint.active && set.bind(this);
    const f = tileFrame.filterRange, sf = tileFrame.filterSoftRange;
    const year = f ? f[0][1] : lookState.year, fade = f && sf ? year - sf[0][1] : 0;
    (this as unknown as { setShaderModuleProps(p: object): void }).setShaderModuleProps({ farPaint: {
      grid: set ? [set.grid.x0, set.grid.y0, FAR_PAINT_CELL_M, set.grid.nx] : [0, 0, 1, 0],
      tone: [lodState.wallQ, lodState.wallLight, year, fade],
      light: [...UP_LIGHT, 0],
      size: [set ? set.grid.ny : 0, farPaint.texels, ATTR_W, on ? 1 : 0],
    } });
    if (!on) {
      // the program still declares its textures: without them bound luma.gl skips the draw, which is what is wanted
      // here, but warns; bind placeholders
      const ph = placeholders(this);
      for (const m of this.getModels()) m.setBindings(ph as never);
    }
  }
}
export const farPaintExt = new FarPaintExtension();

const phCache = new WeakMap<object, Record<string, Tex>>();
function placeholders(layer: Layer): Record<string, Tex> {
  const device = layer.context.device as unknown as Device & object;
  let p = phCache.get(device);
  if (!p) {
    const nearest = { minFilter: 'nearest', magFilter: 'nearest' };
    p = {
      fp_ids: device.createTexture({ dimension: '2d-array', format: 'rg32uint', width: 1, height: 1, depth: 1, sampler: nearest }),
      fp_attr: device.createTexture({ format: 'rgba32uint', width: 1, height: 1, data: new Uint32Array(4), sampler: nearest }),
      fp_grid: device.createTexture({ format: 'rgba32float', width: 1, height: 1, data: new Float32Array(4), sampler: nearest }),
      fp_units: device.createTexture({ format: 'rgba32float', width: 1, height: 1, data: new Float32Array(4), sampler: nearest }),
    };
    phCache.set(device, p);
  }
  return p;
}
