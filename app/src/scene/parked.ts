/**
 * Parked cars along the curbs near the camera, citywide (docs/parked_cars.md; pipeline/parked.py). Illustrative detail
 * (DESIGN.md 2 rule 8): every car is placed by rule in the legal curb stretches of `pipeline streets`, kept by hash at
 * an occupancy that is a heuristic, and counted nowhere. They go with illustrative detail off, and with the look off.
 *
 * Each car is one instance of a low car of about 60 triangles: a skirt in tyre tone, the body to the belt, a glass
 * house, and a painted roof, its length, width, and height those of its kind (the street places' sizes, streetsMeshes.ts
 * KINDS) and its glass house between a saloon's and a van's (`VAN_MIX`). Its paint is the places' shares by hash.
 *
 * Years, in the shader: none before the bundle's `from_year` or a car's street (`from`); then a car shows where its
 * number `q` is under the year's share of today's cars (Pennsylvania's registered vehicles, the bundle's `share`), so
 * the same cars come and go in every render.
 *
 * They are drawn within a band round the camera (PARKED_BAND_M, held to PARKED_BUDGET cars, nearest tiles first),
 * shrinking to their feet over the band's outer quarter, as the measured trees are (trees.ts); the near ones cast a drop
 * shadow. Inside a street place the place draws its own cars (streets.ts), so these leave a hole there (`hole`).
 * Each car stands at z 0 and the terrain step drapes it, as it drapes the street places' cars (terrain.ts SOLID).
 * Each tile's arrays are made once and kept, and the tiles drawn are joined into one layer, kept while the same tiles
 * are drawn (the data identity rule, DESIGN.md 14.1).
 */
import { squareBox } from './view_boxes';
import { askFile, sceneUrl } from '../scene_files';
import { Layer, gouraudMaterial, project32, COORDINATE_SYSTEM, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { SHADOW_ALPHA, SHADOW_COLOR, SHADOW_LIFT_M } from './palette';
import { CAR_PAINT, GLASS, KINDS } from './streetsMeshes';
import { lookModule, HazeExtension } from './look/uniforms';

/** The band round the camera where parked cars stand (m from the eye; the outer quarter shrinks them away), and the
 *  most cars drawn at once. # heuristic: the trees' band (trees.ts), so at zoom 17 (the frame's middle about 740 m from
 *  the eye) the whole street grid has its cars; a 4.7 m car is a few pixels at its edge. The budget holds the frame
 *  time (about 60 triangles a car). */
export const PARKED_BAND_M = 1400;
export const PARKED_BUDGET = 40000;
/** Tiles nearer than this (m) cast drop shadows, where a car's shadow is more than a pixel or two. # heuristic */
export const PARKED_SHADOW_M = 600;
/** On the page, at most this many tiles' arrays are made in one frame (nearest first). # heuristic */
export const PARKED_NEW_PER_FRAME = 8;
/** Each kind's glass house between a saloon's (0) and a van's (1). # heuristic, by eye against streetsMeshes.ts */
export const VAN_MIX: Record<string, number> = { car: 0, suv: 0.2, hatch: 0.3, van: 1 };
const TYRE: readonly [number, number, number] = [36, 36, 38];

export interface ParkedData {
  tileM: number; posStep: number;
  index: Map<string, { tx: number; ty: number; offset: number; count: number }>;
  bytes: ArrayBuffer;
  bytesPerCar: number;
  kinds: string[];
  fromYear: number;
  shareYears: number[];
  share: number[];
  count: number;
}

interface ParkedMeta {
  tile_m: number; pos_step_m: number; bytes_per_car: number; kinds: string[]; tiles: [number, number, number][];
  count: number; from_year: number; share: { years: number[]; share: number[] };
}

/** The bundle (parked_cars.json and .bin), or undefined where it has none. */
export async function loadParked(base: string): Promise<ParkedData | undefined> {
  try {
    const meta: ParkedMeta = await (await askFile(sceneUrl(base, 'parked_cars.json'))).json();
    const bytes = await askFile(sceneUrl(base, 'parked_cars.bin')).then(r => r.arrayBuffer());
    const index = new Map<string, { tx: number; ty: number; offset: number; count: number }>();
    let off = 0;
    for (const [tx, ty, n] of meta.tiles) { index.set(`${tx},${ty}`, { tx, ty, offset: off, count: n }); off += n * meta.bytes_per_car; }
    if (off !== bytes.byteLength) throw new Error(`parked_cars.bin holds ${bytes.byteLength} bytes, the index ${off}`);
    return { tileM: meta.tile_m, posStep: meta.pos_step_m, index, bytes, bytesPerCar: meta.bytes_per_car, kinds: meta.kinds, fromYear: meta.from_year,
      shareYears: meta.share.years, share: meta.share.share, count: meta.count };
  } catch (e) {
    console.warn('parked cars: none in this scene bundle', e);
    return undefined;
  }
}

/** The share of today's cars shown in a year: 0 before `fromYear`, then the json's series (1 from 2026), held at its ends. */
export function parkedShare(d: Pick<ParkedData, 'fromYear' | 'shareYears' | 'share'>, year: number): number {
  if (year < d.fromYear) return 0;
  const ys = d.shareYears, s = d.share;
  if (year >= ys[ys.length - 1]) return s[s.length - 1];
  if (year <= ys[0]) return s[0];
  let i = 0;
  while (ys[i + 1] < year) i++;
  return s[i] + (s[i + 1] - s[i]) * (year - ys[i]) / (ys[i + 1] - ys[i]);
}

interface TileArrays { length: number; attributes: Record<string, { value: Float32Array | Uint8Array; size: number; normalized?: boolean }> }

/** One tile's instances: the middle of the car on the ground, heading, size, glass-house form, paint, and years. */
function tileArrays(d: ParkedData, t: { tx: number; ty: number; offset: number; count: number }): TileArrays {
  const n = t.count, o = t.offset;
  const u16 = new Uint16Array(d.bytes.slice(o, o + 4 * n));
  const u8 = new Uint8Array(d.bytes, o + 4 * n, (d.bytesPerCar - 4) * n);
  const pos = new Float32Array(n * 3), scale = new Float32Array(n * 3), heading = new Float32Array(n), van = new Float32Array(n);
  const years = new Float32Array(n * 4), paint = new Uint8Array(n * 4), plan = new Float32Array(n * 2);
  const x0 = t.tx * d.tileM, y0 = t.ty * d.tileM;
  const dims = d.kinds.map(k => { const m = KINDS[k] ?? KINDS.car; return [m.foot[0], m.foot[1], KIND_H[k] ?? 1.5]; });
  for (let k = 0; k < n; k++) {
    const x = x0 + u16[k] * d.posStep, y = y0 + u16[n + k] * d.posStep;
    const kind = u8[n + k], dm = dims[kind] ?? dims[0];
    pos[3 * k] = x; pos[3 * k + 1] = y; pos[3 * k + 2] = 0;    // on the ground: the terrain step drapes the layer (withParked)
    heading[k] = u8[k] / 256 * Math.PI * 2;
    scale[3 * k] = dm[0]; scale[3 * k + 1] = dm[1]; scale[3 * k + 2] = dm[2];
    van[k] = VAN_MIX[d.kinds[kind]] ?? 0;
    // paint: the street places' shares (CAR_PAINT), by the car's own number
    let u = (u8[2 * n + k] + 0.5) / 256, c = CAR_PAINT[CAR_PAINT.length - 1][0];
    for (const [rgb, w] of CAR_PAINT) { if (u < w) { c = rgb; break; } u -= w; }
    paint[4 * k] = c[0]; paint[4 * k + 1] = c[1]; paint[4 * k + 2] = c[2]; paint[4 * k + 3] = 255;
    const from = 2000 + u8[4 * n + k] / 4, gone = u8[5 * n + k] ? 2000 + u8[5 * n + k] : 0;
    const shift = ((u8[6 * n + k] << 24) >> 24) / 10;     // int8, decimetres
    years[4 * k] = from; years[4 * k + 1] = gone; years[4 * k + 2] = shift; years[4 * k + 3] = (u8[3 * n + k] + 0.5) / 256;
  }
  return { length: n, attributes: {
    instancePositions: { value: pos, size: 3 }, instanceScales: { value: scale, size: 3 }, instanceHeadings: { value: heading, size: 1 },
    instanceVan: { value: van, size: 1 }, instanceColors: { value: paint, size: 4, normalized: true }, instanceYears: { value: years, size: 4 },
    instancePlan: { value: plan, size: 2 },
  } };
}
/** Each kind's height (m): the street places' car() heights (streetsMeshes.ts KINDS). */
const KIND_H: Record<string, number> = { car: 1.45, suv: 1.76, hatch: 1.5, van: 2.55 };

const tileCache = new Map<string, TileArrays>();
const tileReady = (key: string) => tileCache.has(key);
function tileData(d: ParkedData, key: string): TileArrays {
  let arrays = tileCache.get(key);
  if (!arrays) { arrays = tileArrays(d, d.index.get(key)!); tileCache.set(key, arrays); }
  return arrays;
}
const joined = new Map<string, TileArrays>();
function joinTiles(d: ParkedData, keys: string[]): TileArrays {
  const id = keys.join(';');
  const hit = joined.get(id);
  if (hit) { joined.delete(id); joined.set(id, hit); return hit; }
  const parts = keys.map(k => tileData(d, k));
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
  while (joined.size > 6) joined.delete(joined.keys().next().value!);
  return arrays;
}

// --- the mesh ---------------------------------------------------------------------------------------------------------

/** A car's form in unit measures (x along the length, -0.5 stern to 0.5 bow; y across, -0.5 to 0.5; z up, 0 to 1 of
 *  the height): the belt's height, and the glass house's stern and bow ends at the belt and at the roof. */
interface Form { belt: number; cab: [number, number]; roof: [number, number] }
const SALOON: Form = { belt: 0.57, cab: [-0.31, 0.2], roof: [-0.22, 0.07] };
const VAN: Form = { belt: 0.41, cab: [-0.49, 0.34], roof: [-0.49, 0.3] };

/** An outline of 8 points, counter-clockwise from above: a rectangle [x0, x1] x [-w, w] with its corners cut by c. */
function oct(x0: number, x1: number, w: number, cx: number, cy: number): number[][] {
  return [[x1, -w + cy], [x1, w - cy], [x1 - cx, w], [x0 + cx, w], [x0, w - cy], [x0, -w + cy], [x0 + cx, -w], [x1 - cx, -w]];
}

/** The car's triangles in one form (the same topology in every form, so two forms mix vertex by vertex). Tone per
 *  vertex: alpha 0 the instance's paint, else the vertex's own (tyre, glass). About 60 triangles. */
export function carForm(f: Form): { positions: number[]; normals: number[]; colors: number[] } {
  const p: number[] = [], nn: number[] = [], c: number[] = [];
  const tone = (t: readonly [number, number, number] | null) => (t ? [t[0] / 255, t[1] / 255, t[2] / 255, 1] : [0, 0, 0, 0]);
  const tri = (a: number[], b: number[], d: number[], t: readonly [number, number, number] | null) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    for (const w of [a, b, d]) { p.push(w[0], w[1], w[2]); nn.push(n[0] / l, n[1] / l, n[2] / l); c.push(...tone(t)); }
  };
  const band = (lo: number[][], z0: number, hi: number[][], z1: number, t: readonly [number, number, number] | null) => {
    for (let i = 0; i < lo.length; i++) {
      const j = (i + 1) % lo.length;
      const a = [lo[i][0], lo[i][1], z0], b = [lo[j][0], lo[j][1], z0], e = [hi[j][0], hi[j][1], z1], g = [hi[i][0], hi[i][1], z1];
      tri(a, b, e, t); tri(a, e, g, t);
    }
  };
  const cap = (o: number[][], z: number, t: readonly [number, number, number] | null) => {
    for (let i = 1; i < o.length - 1; i++) tri([o[0][0], o[0][1], z], [o[i][0], o[i][1], z], [o[i + 1][0], o[i + 1][1], z], t);
  };
  const z1 = 0.19;                                                 // the body's bottom, over the tyres
  const skirt = oct(-0.4, 0.4, 0.42, 0.02, 0.02), body = oct(-0.5, 0.5, 0.5, 0.07, 0.18), belt = oct(-0.49, 0.49, 0.47, 0.07, 0.17);
  const cab = oct(f.cab[0], f.cab[1], 0.44, 0.03, 0.06), roof = oct(f.roof[0], f.roof[1], 0.36, 0.02, 0.05);
  band(skirt, 0.0, skirt, z1, TYRE);
  band(body, z1, belt, f.belt, null);
  cap(belt, f.belt, null);
  band(cab, f.belt, roof, 0.97, GLASS);
  band(roof, 0.97, roof, 1.0, null);
  cap(roof, 1.0, null);
  return { positions: p, normals: nn, colors: c };
}

/** The two forms' corners and flat normals (in unit measures; the shader turns a normal by the inverse of the scale). */
let meshes: { positions: Float32Array; van: Float32Array; normals: Float32Array; vanNormals: Float32Array; colors: Float32Array } | null = null;
function carMesh() {
  if (!meshes) {
    const a = carForm(SALOON), b = carForm(VAN);
    meshes = { positions: new Float32Array(a.positions), van: new Float32Array(b.positions), normals: new Float32Array(a.normals),
      vanNormals: new Float32Array(b.normals), colors: new Float32Array(a.colors) };
  }
  return meshes;
}

// --- the layer --------------------------------------------------------------------------------------------------------

const uniformBlock = /* glsl */ `\
layout(std140) uniform parkedUniforms {
  float mode;
  float share;
  float platform;
  float shiftYear;
  float shade;
  vec4 eye;
  vec4 hole;
} parked;
`;
type ParkedUniforms = { mode: number; share: number; platform: number; shiftYear: number; shade: number; eye: number[]; hole: number[] };
const parkedModule = {
  name: 'parked',
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: { mode: 'f32', share: 'f32', platform: 'f32', shiftYear: 'f32', shade: 'f32', eye: 'vec4<f32>', hole: 'vec4<f32>' },
  getUniforms: (p?: Partial<ParkedUniforms>) => (p ?? {}),
} as const;

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME parked-car-vertex
in vec3 positions;
in vec3 vanPositions;
in vec3 normals;
in vec3 vanNormals;
in vec4 colors;
in vec3 instancePositions;   // the car's middle: scene metres from the origin, z 0 (the terrain step drapes it)
in float instanceHeadings;
in vec3 instanceScales;      // length, width, height
in float instanceVan;        // the glass house between a saloon's (0) and a van's (1)
in vec4 instanceColors;      // paint
in vec4 instanceYears;       // from, gone (0: never), shift (m to the car's left), q
in vec2 instancePlan;        // years that hold with look.proposed on (0: none)
out vec4 vColor;
float vFade;
void main(void) {
  float y = look.year;
  float gone = instanceYears.y;
  // the years (file comment): from its street and the floor, kept where q is under the year's share, gone with a plank
  float k = step(instanceYears.x, y) * step(instanceYears.w, parked.share);
  if (parked.platform > 0.5 && gone > 0.5 && y >= gone) k = 0.0;
  // a car with a plan year of its own stands only with look.proposed on, from that year; with it on, a car that
  // has a last plan year goes at that year
  if (instancePlan.x > 0.5 && (look.proposed < 0.5 || y < instancePlan.x)) k = 0.0;
  if (look.proposed > 0.5 && instancePlan.y > 0.5 && y >= instancePlan.y) k = 0.0;
  vec2 hp = instancePositions.xy - parked.hole.xy;
  if (parked.hole.z > 0.0 && dot(hp, hp) < parked.hole.z * parked.hole.z) k = 0.0;
  // the band: 1 inside, shrinking away over its outer quarter
  float d = length(vec3(instancePositions.xy - parked.eye.xy, parked.eye.z));
  vFade = 1.0 - smoothstep(parked.eye.w * 0.75, parked.eye.w, d);
  if (k < 0.5 || vFade <= 0.0) { gl_Position = vec4(0.0, 0.0, -2.0, 1.0); vColor = vec4(0.0); return; }
  vec3 unit = mix(positions, vanPositions, instanceVan);
  vec3 local = unit * instanceScales * sqrt(vFade);
  if (parked.platform > 0.5 && y >= parked.shiftYear) local.y += instanceYears.z;
  float c = cos(instanceHeadings), s = sin(instanceHeadings);
  vec2 off = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec3 pos = instancePositions + vec3(off, local.z);
  if (parked.mode > 0.5) {
    // shadow: along the light to the ground (draped, so z is the lift above it), as look/shadows.ts pushes the buildings
    vec3 sd = look.sunDir.xyz;
    vec2 dir = normalize(sd.xy);
    float run = local.z * length(sd.xy) / max(-sd.z, 0.05);
    pos = vec3(instancePositions.xy + off + dir * run, ${SHADOW_LIFT_M.toFixed(2)});
  }
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  if (parked.mode < 0.5) {
    // the face's normal in the unit form, through the inverse of the scale, then turned
    vec3 base = colors.a < 0.25 ? instanceColors.rgb : colors.rgb;
    vec3 n = normalize(mix(normals, vanNormals, instanceVan) / instanceScales);
    vec3 nw = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
    geometry.normal = project_normal(nw);
    vColor = vec4(lighting_getLightColor(base, project.cameraPosition, geometry.position.xyz, geometry.normal), 1.0);
  } else {
    vColor = vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, ${SHADOW_ALPHA.toFixed(3)} * parked.shade);
  }
  DECKGL_FILTER_COLOR(vColor, geometry);
}
`;

const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME parked-car-fragment
precision highp float;
in vec4 vColor;
out vec4 fragColor;
void main(void) {
  fragColor = vColor;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

type ParkedLayerProps = LayerProps & { mode: 'solid' | 'shadow'; share: number; platform: boolean; shiftYear: number; shade: number;
  eye: [number, number, number, number]; hole: [number, number, number, number] };

const defaultProps: DefaultProps<ParkedLayerProps> = {
  mode: 'solid',
  share: 1,
  platform: false,
  shiftYear: 0,
  shade: 1,
  eye: { type: 'array', value: [0, 0, 0, 0], compare: true },
  hole: { type: 'array', value: [0, 0, 0, 0], compare: true },
};

export class ParkedCarLayer extends Layer<ParkedLayerProps> {
  static layerName = 'ParkedCarLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model };

  getShaders() {
    return super.getShaders({ vs, fs, modules: [project32, gouraudMaterial, lookModule, parkedModule] });
  }

  initializeState(): void {
    this.getAttributeManager()!.addInstanced({
      instancePositions: { size: 3, type: 'float32', accessor: 'getPosition' },
      instanceHeadings: { size: 1, type: 'float32', accessor: 'getHeading' },
      instanceScales: { size: 3, type: 'float32', accessor: 'getScale', defaultValue: [4.7, 1.9, 1.5] },
      instanceVan: { size: 1, type: 'float32', accessor: 'getVan', defaultValue: 0 },
      instanceColors: { size: 4, type: 'unorm8', accessor: 'getColor', defaultValue: [128, 128, 128, 255] },
      instanceYears: { size: 4, type: 'float32', accessor: 'getYears', defaultValue: [0, 0, 0, 0] },
      instancePlan: { size: 2, type: 'float32', accessor: 'getPlan', defaultValue: [0, 0] },
    });
  }

  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (params.changeFlags.extensionsChanged || !this.state.model) {
      this.state.model?.destroy();
      const m = carMesh();
      this.state.model = new Model(this.context.device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
        geometry: new Geometry({
          topology: 'triangle-list',
          attributes: { positions: { size: 3, value: m.positions }, vanPositions: { size: 3, value: m.van }, normals: { size: 3, value: m.normals },
            vanNormals: { size: 3, value: m.vanNormals }, colors: { size: 4, value: m.colors } },
        }),
        isInstanced: true,
      });
      this.getAttributeManager()!.invalidateAll();
    }
  }

  draw(): void {
    const { model } = this.state;
    if (!model) return;
    model.shaderInputs.setProps({ parked: { mode: this.props.mode === 'solid' ? 0 : 1, share: this.props.share, platform: this.props.platform ? 1 : 0,
      shiftYear: this.props.shiftYear, shade: this.props.shade, eye: this.props.eye, hole: this.props.hole } });
    model.setInstanceCount(this.getNumInstances());
    model.draw(this.context.renderPass);
  }
}

const haze = new HazeExtension();
const hazeAlpha = new HazeExtension({ alpha: true });

export interface ParkedOptions {
  year: number;
  look: boolean;
  /** Illustrative detail on (DESIGN.md 2 rule 8): with it off no car is drawn. */
  illustrative: boolean;
  /** Always false: the shader can also draw a street whose curbs another use has taken. */
  platform: boolean;
  origin: [number, number];
  /** The eye in scene metres (x, y) and its height above the ground under it. */
  eye: [number, number, number];
  inView: (box: [number, number, number, number], top: number) => boolean;
  shadows: number;
  /** A street place drawn this frame (its centre and radius, scene metres): its own cars stand there. */
  hole?: [number, number, number] | null;
  band?: number;
  budget?: number;
  newPerFrame?: number;
}

/** What `withParked` chose this frame: the band's outer radius (0: none drawn) and the cars in the tiles drawn. */
export const parkedFrame = { band: 0, count: 0, tiles: 0 };

/** The scene's layers with the parked cars near the camera: the solids before the labels, the shadows after the
 *  buildings' shadows (as trees.ts places its own). */
export function withParked(layers: Layer[], d: ParkedData | undefined, opt: ParkedOptions): Layer[] {
  parkedFrame.band = 0; parkedFrame.count = 0; parkedFrame.tiles = 0;
  const share = d ? parkedShare(d, opt.year) : 0;
  if (!d || !opt.look || !opt.illustrative || share <= 0) return layers;
  const R = opt.band ?? PARKED_BAND_M, budget = opt.budget ?? PARKED_BUDGET;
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
      if (!opt.inView(squareBox(t, tx, ty, T), 4)) continue;
      cand.push({ key, dist, count: t.count });
    }
  }
  if (!cand.length) return layers;
  cand.sort((a, b) => a.dist - b.dist);
  let band = R, total = 0, made = 0;
  const keep: { key: string; dist: number }[] = [];
  for (const c of cand) {
    if (total + c.count > budget) { band = Math.max(c.dist, 1); break; }
    if (!tileReady(c.key) && opt.newPerFrame !== undefined && made++ >= opt.newPerFrame) { band = Math.max(c.dist, 1); break; }
    total += c.count; keep.push(c);
  }
  if (!keep.length) return layers;
  parkedFrame.band = band; parkedFrame.count = total; parkedFrame.tiles = keep.length;
  const eye: [number, number, number, number] = [ex, ey, eh, band];
  const hole: [number, number, number, number] = opt.hole ? [opt.hole[0], opt.hole[1], opt.hole[2], 0] : [0, 0, 0, 0];
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0] as [number, number, number],
    pickable: false, eye, hole, share, platform: opt.platform };
  const data = joinTiles(d, keep.map(c => c.key));
  // the id is in the terrain step's solid class (terrain.ts SOLID, as the street places' cars): each vertex takes the drawn
  // ground under it, with the small depth bias of a solid that writes depth, so the car stands on the road the ground
  // mesh draws and not on a height worked out apart from it; the shadows are draped like the trees'
  const solids: Layer[] = [new ParkedCarLayer({ id: 'street-parked-cars-solid', ...common, data, mode: 'solid', extensions: [haze],
    parameters: { cullMode: 'back' } } as never)];
  const shadows: Layer[] = [];
  const nearKeys = keep.filter(c => c.dist < PARKED_SHADOW_M).map(c => c.key);
  if (nearKeys.length && opt.shadows > 0.01) {
    shadows.push(new ParkedCarLayer({ id: 'parked-car-shadows', ...common, data: joinTiles(d, nearKeys), mode: 'shadow', shade: opt.shadows,
      extensions: [hazeAlpha],
      parameters: { depthTest: true, depthCompare: 'less-equal', depthWriteEnabled: false, cullMode: 'none',
        stencilCompare: 'equal', stencilWriteMask: 0xff, stencilPassOperation: 'increment-clamp', stencilFailOperation: 'keep',
        stencilDepthFailOperation: 'keep' } } as never));
  }
  const out = [...layers];
  const isKind = (l: Layer, id: string) => l.id === id || l.id.startsWith(`${id}#`);
  let lastShadow = -1, lastAo = -1;
  out.forEach((l, i) => {
    if (isKind(l, 'shadows') || isKind(l, 'landmark-shadows') || isKind(l, 'tree-shadows') || /^street-.*-shadow$/.test(l.id)) lastShadow = i;
    if (isKind(l, 'contact-shade')) lastAo = i;
  });
  let at = out.findIndex(l => /labels$/.test(l.id.split('#')[0]));
  if (at < 0) at = out.length;
  out.splice(at, 0, ...solids);
  if (shadows.length) out.splice((lastShadow >= 0 ? lastShadow : lastAo >= 0 ? lastAo : 0) + 1, 0, ...shadows);
  return out;
}
