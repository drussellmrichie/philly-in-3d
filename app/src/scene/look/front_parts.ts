/**
 * What stands out from an ordinary front near the camera (docs/design/look_buildings.md, "Fronts"): the cornice over the
 * street, the steps at a house's door, and a shop's awning, as real shapes in place of the ones the wall's shader draws.
 * Illustrative detail (DESIGN.md 2, rule 8): by rule from the wall's own hash, gone with the switch; no height, footprint,
 * date, or count changes. Every size is # heuristic (look/facade.ts).
 *
 * One instance per street-front wall (pipeline/walls.py, code 1) near the eye. The vertex shader decides what the wall
 * carries with the same statements as the wall's shader (look/buildings.ts), so the two agree without any array of what
 * was chosen, and draws the parts out from the wall by `grow`, which falls to nothing at the band's edge: a cornice there
 * is the painted one on the wall behind it, so nothing appears at once.
 */
import { COORDINATE_SYSTEM, Layer, project32, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { FILM } from '../../film';
import type { LayerData } from '../../load';
import { ringBases } from '../terrain';
import type { TerrainData } from '../terrain';
import { DOOR_SILL_M, HOUSE_BAY_M } from './buildings';
import { FACADE, FACADE_GLSL, FC_ROW_GLSL } from './facade';
import { HazeExtension, lookModule } from './uniforms';

/** Drawn within this distance of the eye (m), growing out from the wall over the outer part of it from GROWN_M; in a film
 *  (film.ts) as far as a cornice covers a pixel. */
export const PARTS_BAND_M = FILM ? 2600 : 420, GROWN_M = FILM ? 1300 : 160;
/** The walls are kept in squares of this side (m); on the page at most this many squares are made in a frame. */
const CELL_M = 120;
export const PARTS_NEW_PER_FRAME = 6;
/** The shortest front that carries anything (m). */
const WALL_MIN_M = 1.6;

const FLOATS = 12;
interface Cells { terrain: unknown; index: Map<number, number[]>; made: Map<number, Float32Array>; joined: Map<string, { length: number; value: Float32Array }>; without: { key: string; rings: readonly number[] } }
const cells = new WeakMap<LayerData, Cells>();
const keyOf = (x: number, y: number): number => (Math.floor(x / CELL_M) + 4096) * 8192 + Math.floor(y / CELL_M) + 4096;

function cellsOf(b: LayerData): Cells {
  let c = cells.get(b);
  if (c) return c;
  c = { terrain: null, index: new Map(), made: new Map(), joined: new Map(), without: { key: '', rings: [] } };
  const pos = b.arrays.positions as Float32Array, si = b.arrays.startIndices as Uint32Array, tier = b.arrays.tier as Uint8Array;
  for (let i = 0; i < b.count; i++) {
    if (tier[i] !== 0) continue;
    const k = keyOf(pos[si[i] * 2], pos[si[i] * 2 + 1]), l = c.index.get(k);
    if (l) l.push(i); else c.index.set(k, [i]);
  }
  cells.set(b, c);
  return c;
}

/** The street-front walls of some buildings, FLOATS each: ends (x0, y0, x1, y1), wall height and base on the ground, the
 *  look's code and ridge (materials.ts), the years it stands, and its brick as built, which tells its row (fc_row). */
export function frontWalls(b: LayerData, list: readonly number[], look: Float32Array, deck: Float32Array, base: Float32Array | null, brick: Uint8Array): Float32Array {
  const pos = b.arrays.positions as Float32Array, si = b.arrays.startIndices as Uint32Array, walls = b.arrays.walls as Uint8Array | undefined;
  const start = b.arrays.start as Float32Array, end = b.arrays.end as Float32Array, out: number[] = [];
  if (!walls) return new Float32Array(0);
  for (const i of list) for (let v = si[i]; v < si[i + 1] - 1; v++) {
    if (walls[v] !== 1) continue;
    const x0 = pos[v * 2], y0 = pos[v * 2 + 1], x1 = pos[v * 2 + 2], y1 = pos[v * 2 + 3];
    if (Math.hypot(x1 - x0, y1 - y0) < WALL_MIN_M) continue;
    out.push(x0, y0, x1, y1, deck[i], base ? base[i] : 0, look[i * 3], look[i * 3 + 1], look[i * 3 + 2], start[i], end[i], brick[i * 4] * 65536 + brick[i * 4 + 1] * 256 + brick[i * 4 + 2]);
  }
  return Float32Array.from(out);
}

// --- the mesh: boxes by part, each vertex a corner (0 or 1 along, out, and up), its face's normal, and its part ---------
const PART = { crown: 0, frieze: 1, step1: 2, step2: 3, awning: 4 } as const;
export function partsMesh(): { positions: Float32Array; normals: Float32Array } {
  const p: number[] = [], n: number[] = [];
  // x along the wall, y out from it, z up; the face on the wall is left out
  const faces: [number[], number[][]][] = [
    [[0, 1, 0], [[1, 1, 0], [0, 1, 0], [0, 1, 1], [1, 1, 1]]], [[0, 0, 1], [[1, 1, 1], [0, 1, 1], [0, 0, 1], [1, 0, 1]]],
    [[0, 0, -1], [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]], [[-1, 0, 0], [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]]],
    [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]]];
  for (const part of Object.values(PART)) for (const [nn, q] of faces) {
    if (part !== PART.crown && part !== PART.awning && part !== PART.frieze && nn[2] < 0) continue;   // a step's underside
    for (const k of [0, 1, 2, 0, 2, 3]) { p.push(q[k][0], q[k][1], q[k][2], part); n.push(nn[0], nn[1], nn[2]); }
  }
  return { positions: Float32Array.from(p), normals: Float32Array.from(n) };
}

const block = /* glsl */ `\
layout(std140) uniform frontPartsUniforms {
  vec4 eye;
} frontParts;
`;
const partsModule = { name: 'frontParts', vs: block, uniformTypes: { eye: 'vec4<f32>' }, getUniforms: (p?: Partial<{ eye: number[] }>) => (p ?? {}) } as const;

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME front-parts-vertex
in vec4 positions;        // the corner and the part
in vec3 normals;
in vec4 instanceEnds;     // the wall's ends, scene metres
in vec4 instanceWall;     // height, base, the look's code, the ridge's angle
in vec4 instanceMore;     // the ridge's offset, start, end, the brick as built (its three bytes in one number)
out vec3 vColor;
out vec3 vWhere;          // along the wall (m), the part, and the building's seed, or on a cornice its height (m)
${FACADE_GLSL}${FC_ROW_GLSL}
void main(void) {
  vec2 a = instanceEnds.xy, d = instanceEnds.zw - a, mid = a + 0.5 * d;
  float len = length(d), top = instanceWall.x, part = positions.w;
  float far = length(vec3(mid - frontParts.eye.xy, frontParts.eye.z));
  float grow = 1.0 - smoothstep(frontParts.eye.w * ${(GROWN_M / PARTS_BAND_M).toFixed(3)}, frontParts.eye.w, far);
  // the look's code, as look/buildings.ts VS_MAIN_END reads it
  float code = instanceWall.z;
  code -= floor(code / 64.0 + 0.0078) * 64.0;
  float rest = floor(code / 2.0 + 0.25), roofClass = mod(rest, 4.0), material = floor(rest / 4.0 + 0.0625), shopBelow = mod(code, 2.0);
  float seed = fract(sin(instanceMore.x * 0.0137 + instanceWall.w * 91.7) * 43758.5453);
  float brick = instanceMore.w;
  float k2 = fc_row(vec3(floor(brick / 65536.0), mod(floor(brick / 256.0), 256.0), mod(brick, 256.0)) / 255.0);
  bool shop = shopBelow > 0.5 && top > 4.0;
  vec2 t = d / max(len, 0.01), o = vec2(-t.y, t.x);   // outlines run clockwise: outward is to the left
  vec3 lo = vec3(0.0), hi = vec3(0.0), color = vec3(0.5);
  bool on = false;
  if (part < 1.5) {
    on = roofClass > 0.5 && roofClass < 1.5 && material < 3.5;
    float h = fc_corniceH(top), out_ = clamp(h * 0.55, 0.25, 0.60);
    color = fc_cornicePaint(k2, material);
    if (part < 0.5) { lo = vec3(-0.04, 0.0, top - h * 0.34); hi = vec3(len + 0.04, out_, top + 0.02); color *= 1.18; }
    else { lo = vec3(0.0, 0.0, top - h); hi = vec3(len, out_ * 0.42, top - h * 0.34); color *= 0.94; }
  } else if (part < 3.5) {
    // the front steps, at the wall's own door (look/buildings.ts doorAlong)
    bool row = instanceWall.w > 8.0;
    float n = max(1.0, floor(len / (material < 0.5 ? ${HOUSE_BAY_M[0].toFixed(2)} : ${HOUSE_BAY_M[1].toFixed(2)}) + 0.5));
    float end = float((int(floor(a.x)) + int(floor(a.y))) & 1);
    float at = ((row ? (end > 0.5 ? n - 1.0 : 0.0) : floor(n * 0.5)) + 0.5) * len / n;
    on = material < 1.5 && top > 4.0 && !shop;
    float s = part < 2.5 ? 1.0 : 0.0;
    lo = vec3(at - 0.7, 0.0, -0.3); hi = vec3(at + 0.7, 0.32 + 0.3 * s, ${DOOR_SILL_M.toFixed(2)} + 0.17 * (1.0 - s));
    color = mix(vec3(0.60, 0.59, 0.56), vec3(0.42, 0.40, 0.37), step(0.6, fract(seed * 91.1)));
  } else {
    vec2 span = fc_awningSpan(len, seed);
    on = shop && fc_awning(a, seed) > 0.5;
    lo = vec3(span.x, 0.0, 2.45); hi = vec3(span.y, 1.15, 3.65);
    color = fc_cloth(fract(fract(seed * 23.9) * 3.7 + 0.1)) * (normals.z > 0.5 ? ${FACADE.clothTop.toFixed(2)} : ${FACADE.clothSide.toFixed(2)});
  }
  on = on && look.year >= instanceMore.y + 1.5 && look.year < instanceMore.z - 1.5 && look.illustrative > 0.5;
  if (!on || grow <= 0.002) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); vColor = vec3(0.0); vWhere = vec3(0.0); return; }
  vec3 q = mix(lo, hi, positions.xyz);
  vec3 nl = normals;
  if (part > 3.5) {
    // an awning slopes: its outer edge hangs lower, and the cloth above it leans back to the wall
    if (positions.z > 0.5 && positions.y > 0.5) q.z = lo.z + 0.28;
    if (nl.z > 0.5) nl = normalize(vec3(0.0, 0.7, 0.72));
  }
  q.y = q.y * grow - (1.0 - grow) * 0.05;
  vec3 pos = vec3(a + t * q.x + o * q.y, instanceWall.y + q.z);
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  vec3 nw = vec3(t * nl.x + o * nl.y, nl.z), sun = -look.sunDir.xyz;
  float lit = ${FACADE.light[0].toFixed(2)} + ${FACADE.light[1].toFixed(2)} * max(dot(nw, sun), 0.0);
  if (nl.z < -0.5) lit = 0.40;
  // held as the walls are at street scale, so paint is not the brightest thing in the frame (palette.ts NEAR_GRADE)
  vColor = mix(vec3(dot(color, vec3(0.299, 0.587, 0.114))), color, 0.68) * lit * 0.95;
  vWhere = vec3(q.x, part, part < 1.5 ? fc_corniceH(top) : seed);
}
`;
const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME front-parts-fragment
precision highp float;
in vec3 vColor;
in vec3 vWhere;
out vec4 fragColor;
void main(void) {
  vec3 c = vColor;
  float px = fwidth(vWhere.x);
  // striped cloth on half the awnings, as on the wall behind (look/facade.ts fc_shop)
  if (vWhere.y > 3.5 && fract(vWhere.z * 23.9) > 0.5) c = mix(c, vec3(dot(c, vec3(0.6)) + 0.25), step(0.5, fract(vWhere.x / 0.7)) * (1.0 - smoothstep(0.15, 0.4, px / 0.7)));
  // the frieze's brackets, as painted on the wall farther off (look/facade.ts fc_cornice)
  if (vWhere.y > 0.5 && vWhere.y < 1.5) {
    float gap = vWhere.z * 0.95, t = abs(fract(vWhere.x / gap) - 0.5) * gap, w = vWhere.z * 0.14;
    float br = (1.0 - smoothstep(w - 0.5 * px, w + 0.5 * px, t));
    c *= mix(mix(0.62, 1.06, br), 0.75, smoothstep(0.2, 0.5, px / gap));
  }
  fragColor = vec4(c, 1.0);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

type Props = LayerProps & { walls: Float32Array; eye: number[] };
const defaultProps: DefaultProps<Props> = { walls: { type: 'object', value: new Float32Array(0), compare: false }, eye: { type: 'array', value: [0, 0, 0, 0], compare: true } };
export class FrontPartsLayer extends Layer<Props> {
  static layerName = 'FrontPartsLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model; buffer?: { destroy(): void } };
  getShaders() { return super.getShaders({ vs, fs, modules: [project32, lookModule, partsModule] }); }
  initializeState(): void {}
  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (this.state.model && !params.changeFlags.extensionsChanged && params.props.walls === params.oldProps.walls) return;
    const dev = this.context.device, m = partsMesh();
    this.state.model ??= new Model(dev, { ...this.getShaders(), id: this.props.id, isInstanced: true,
      bufferLayout: [{ name: 'walls', stepMode: 'instance', byteStride: FLOATS * 4, attributes: [
        { attribute: 'instanceEnds', format: 'float32x4', byteOffset: 0 }, { attribute: 'instanceWall', format: 'float32x4', byteOffset: 16 },
        { attribute: 'instanceMore', format: 'float32x4', byteOffset: 32 }] }],
      geometry: new Geometry({ topology: 'triangle-list', attributes: { positions: { size: 4, value: m.positions }, normals: { size: 3, value: m.normals } } }) } as never);
    this.state.buffer?.destroy();
    const buffer = dev.createBuffer(this.props.walls);
    this.state.buffer = buffer;
    this.state.model.setAttributes({ walls: buffer });
  }
  finalizeState(context: never): void { super.finalizeState(context); this.state.model?.destroy(); this.state.buffer?.destroy(); }
  draw(): void {
    const { model } = this.state;
    if (!model || !this.props.walls.length) return;
    model.shaderInputs.setProps({ frontParts: { eye: this.props.eye } } as never);
    model.setInstanceCount(this.props.walls.length / FLOATS);
    model.draw(this.context.renderPass);
  }
}

export interface FrontPartsOptions {
  on: boolean; origin: readonly number[]; eye: [number, number, number]; terrain: TerrainData | null | undefined;
  look: (b: LayerData) => Float32Array; deck: (b: LayerData) => Float32Array; brick: (b: LayerData) => Uint8Array;
  inView: (box: [number, number, number, number], top: number) => boolean; newPerFrame?: number;
  /** Buildings whose fronts carry nothing, as a landmark's model stands for them (detail/sink.ts stoodFor). */
  without?: { key: string; rings: readonly number[] };
}
/** What was drawn last (for the checks, and for the page to know that squares are still to be made). */
export const partsFrame = { walls: 0, cells: 0, waiting: false };
const haze = new HazeExtension(), NO_DATA: never[] = [];

export function withFrontParts(layers: Layer[], b: LayerData | undefined, opt: FrontPartsOptions): Layer[] {
  partsFrame.walls = partsFrame.cells = 0; partsFrame.waiting = false;
  const [ex, ey, eh] = opt.eye, R = PARTS_BAND_M;
  if (!opt.on || !b?.arrays.walls || eh >= R) return layers;
  const c = cellsOf(b), reach = Math.sqrt(R * R - eh * eh), want: { k: number; d: number }[] = [];
  if (c.terrain !== (opt.terrain ?? null)) { c.terrain = opt.terrain ?? null; c.made.clear(); c.joined.clear(); }   // the walls' bases are the ground's
  const no = opt.without ?? { key: '', rings: [] };
  if (c.without.key !== no.key) {   // only the squares those buildings are in are made again
    const pos = b.arrays.positions as Float32Array, si = b.arrays.startIndices as Uint32Array;
    for (const i of [...c.without.rings, ...no.rings]) c.made.delete(keyOf(pos[si[i] * 2], pos[si[i] * 2 + 1]));
    c.joined.clear();
    c.without = { key: no.key, rings: no.rings };
  }
  for (let y = Math.floor((ey - reach) / CELL_M); y * CELL_M <= ey + reach; y++) for (let x = Math.floor((ex - reach) / CELL_M); x * CELL_M <= ex + reach; x++) {
    const x0 = x * CELL_M, y0 = y * CELL_M, dx = Math.max(x0 - ex, 0, ex - x0 - CELL_M), dy = Math.max(y0 - ey, 0, ey - y0 - CELL_M);
    if (Math.hypot(dx, dy, eh) >= R) continue;
    const k = keyOf(x0 + 1, y0 + 1);
    // a building is filed by its first corner, so its walls may reach past the square
    if (c.index.has(k) && opt.inView([x0 - 40, y0 - 40, x0 + CELL_M + 40, y0 + CELL_M + 40], 40)) want.push({ k, d: Math.hypot(dx, dy) });
  }
  want.sort((p, q) => p.d - q.d);
  let made = 0;
  const keys: number[] = [];
  for (const { k } of want) {
    if (!c.made.has(k)) {
      if (made >= (opt.newPerFrame ?? Infinity)) { partsFrame.waiting = true; continue; }
      made++;
      c.made.set(k, frontWalls(b, no.rings.length ? c.index.get(k)!.filter(i => !no.rings.includes(i)) : c.index.get(k)!, opt.look(b), opt.deck(b), opt.terrain ? ringBases(opt.terrain, b) : null, opt.brick(b)));
    }
    keys.push(k);
  }
  if (!keys.length) return layers;
  keys.sort((p, q) => p - q);
  const id = keys.join();
  let j = c.joined.get(id);
  if (!j) {
    const parts = keys.map(k => c.made.get(k)!), value = new Float32Array(parts.reduce((s, p) => s + p.length, 0));
    let at = 0;
    for (const p of parts) { value.set(p, at); at += p.length; }
    c.joined.set(id, j = { length: value.length / FLOATS, value });
    while (c.joined.size > 6) c.joined.delete(c.joined.keys().next().value!);
  }
  partsFrame.walls = j.length; partsFrame.cells = keys.length;
  if (!j.length) return layers;
  const out = [...layers];
  let at = out.findIndex(l => /labels$/.test(l.id.split('#')[0]));
  if (at < 0) at = out.length;
  out.splice(at, 0, new FrontPartsLayer({ id: 'front-parts', data: NO_DATA, walls: j.value, eye: [ex, ey, eh, R],
    coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], pickable: false, extensions: [haze], parameters: { cullMode: 'none' } } as never));
  return out;
}
