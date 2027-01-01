/**
 * The landmarks' near models in the scene (docs/design/landmarks.md, "Landmarks in detail"). Each is a building of its own
 * drawn in one draw (layer.ts) from a mesh made in code (build.ts, order.ts). With the eye nearer than a model's `near`, and
 * illustrative detail on, the model is drawn and the landmark's measured blocks and roofs are left out; farther off, and
 * with the switch off, the blocks are drawn and the model costs nothing. The blocks go on casting the building's shadow,
 * answering a click, and standing for it everywhere else.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { HazeExtension } from '../look/uniforms';
import { Builder, type Mesh, type P3 } from './build';
import { NearModelLayer, type FilmShader } from './layer';
import { sinkBlocks, type SinkOptions } from './sink';

export interface NearModel {
  /** The layer's id. */
  id: string;
  /** The building's origin, and a point to its east that sets its axes (longitude, latitude). */
  place: { origin: number[]; east: number[] };
  /** The blocks whose centre is in this rectangle (x0, y0, x1, y1 on the building's axes) are the building's. */
  square: [number, number, number, number];
  /** The pitched roofs of these landmarks (landmark_roofs.json) are the building's too. */
  roofs?: string;
  /** How far the model reaches from its origin (m), and its height, for leaving it out when it is not in view. */
  reach: number; height: number;
  /** The model is drawn with the eye nearer than this (m), and made in idle time once the eye is within `make`. */
  near: number; make: number;
  /** Where on the ground (on the building's axes) its height 0 stands. Without it, on the lowest base of its blocks. */
  stands?: [number, number];
  /** Metres its height 0 stands clear of that ground, where the ground's own mesh would come up through its steps. */
  clear?: number;
  /** Raised ground the building stands on, whose height the page exaggerates as it does the ground's (terrain.ts). */
  terrace?: number;
  /** Its raised ground is lifted in the mesh and not in the shader, which only a film's does (page_models.ts). */
  lifted?: boolean;
  /** Ordinary buildings that the model takes in: a point in each (on the building's axes) the height of its eaves, to
   *  which its block is drawn, and the rectangle inside the model's walls that the block is kept to, so that it stands inside the model's walls and under its roof (lowerBlocks). */
  under?: number[][];
  /** Ordinary buildings that the model takes in whole, too tall to be lowered to their eaves: for a point of one (on the
   *  building's axes) and its height, the nearest point inside the model's walls and the height of its roof there. Every block over 25 m
   *  whose centre is in `square` is fitted inside the model so in a film (lowerBlocks), and on the page is left out while the
   *  model is drawn (sink.ts). */
  within?: (x: number, y: number, h: number) => P3;
  /** Left out in a film too, as on the page (sink.ts), and not fitted inside the model: a model closed all round, whose blocks
   *  still cast the shadow. */
  sunk?: boolean;
  /** Rectangles (x0, y0, x1, y1, on the building's axes) inside `square` whose blocks are other buildings and stay as they are. */
  spare?: number[][];
  /** The height (m) over which a block is so fitted, if not 25. */
  over?: number;
  /** Surfaces of the model's own beyond City Hall's, in a program of its own (brick_shader.ts); a film has them all. */
  extra?: FilmShader;
  /** The building's parts, in steps of a few hundredths of a second. */
  steps: (b: Builder) => (() => void)[];
  /** Boxes that cast the building's own shade: x0, y0, x1, y1, and the top, a little inside the walls; then the underside of a
   *  mass that stands clear of the ground (a portico's attic). */
  boxes: () => number[][];
}

export interface NearOptions {
  /** The look and illustrative detail are both on. */
  on: boolean;
  origin: readonly number[];
  /** The eye in scene metres. */
  eye: [number, number, number];
  inView: (box: [number, number, number, number], height: number) => boolean;
  /** Make the models now, not in idle time (scripted renders). */
  now: boolean;
  /** Called when a model made in idle time is ready: a page at rest draws no frame of its own that would show it. */
  ready?: () => void;
  /** The ground's height as drawn, and by how much its heights are exaggerated. */
  ground?: (x: number, y: number) => number;
  exag?: number;
  /** The ordinary buildings, for leaving out those a model stands for (sink.ts); a film fits them inside the models. */
  sink?: SinkOptions;
}

export interface Bin { length: number; startIndices: ArrayLike<number>; raise?: ArrayLike<number>; attributes: Record<string, { value: Float32Array; size: number }> }
export type Place = [number, number, number, number];

const M_PER_DEG_LAT = 111_319.49;
const placed = new WeakMap<object, { key: string; place: Place }>();
/** A building's origin and the direction of its east, in scene metres. */
export function placeOf(at: NearModel['place'], origin: readonly number[]): Place {
  const key = `${origin[0]},${origin[1]}`, hit = placed.get(at);
  if (hit?.key === key) return hit.place;
  const k = M_PER_DEG_LAT * Math.cos(origin[1] * Math.PI / 180), p = ([lon, lat]: number[]) => [(lon - origin[0]) * k, (lat - origin[1]) * M_PER_DEG_LAT];
  const o = p(at.origin), e = p(at.east), l = Math.hypot(e[0] - o[0], e[1] - o[1]);
  const place: Place = [o[0], o[1], (e[0] - o[0]) / l, (e[1] - o[1]) / l];
  placed.set(at, { key, place });
  return place;
}

/** Which of a layer's parts are a model's, and the lowest base they stand on. */
const owned = new WeakMap<object, Map<string, { parts: number[]; base: number }>>();
export function partsOf(data: Bin, m: Pick<NearModel, 'id' | 'square'>, place: readonly number[]): { parts: number[]; base: number } {
  let of = owned.get(data);
  if (!of) owned.set(data, of = new Map());
  const hit = of.get(m.id);
  if (hit) return hit;
  const pos = data.attributes.getPolygon, tg = data.attributes.getTgBase, si = data.startIndices, [ox, oy, c, s] = place, [x0, y0, x1, y1] = m.square;
  let base = Infinity; const parts: number[] = [];
  for (let i = 0; i < data.length; i++) {
    let x = 0, y = 0; const n = si[i + 1] - si[i];
    for (let v = si[i]; v < si[i + 1]; v++) { x += pos.value[v * pos.size] / n; y += pos.value[v * pos.size + 1] / n; }
    const u = (x - ox) * c + (y - oy) * s, w = -(x - ox) * s + (y - oy) * c;
    if (u < x0 || u > x1 || w < y0 || w > y1) continue;
    parts.push(i);
    if (tg) base = Math.min(base, tg.value[si[i] * tg.size] - (data.raise?.[i] ?? 0));
  }
  const out = { parts, base };
  of.set(m.id, out);
  return out;
}

/** A layer's data without some models' parts (their years put out of reach): one object for each set of models. */
const cuts = new WeakMap<object, Map<string, Bin>>();
export function without(data: Bin, models: Pick<NearModel, 'id' | 'square'>[], places: (readonly number[])[]): Bin {
  let of = cuts.get(data);
  if (!of) cuts.set(data, of = new Map());
  const key = models.map(m => m.id).join(), hit = of.get(key);
  if (hit) return hit;
  const fv = data.attributes.getFilterValue, si = data.startIndices, filter = fv.value.slice();
  models.forEach((m, k) => { for (const i of partsOf(data, m, places[k]).parts) for (let v = si[i]; v < si[i + 1]; v++) filter[v * fv.size] = 1e6; });
  const out = { ...data, attributes: { ...data.attributes, getFilterValue: { ...fv, value: filter } } };
  of.set(key, out);
  return out;
}
const roofCuts = new WeakMap<object, Map<string, unknown[]>>();
function withoutRoofs(data: { id?: string }[], ids: string[]): unknown[] {
  let of = roofCuts.get(data);
  if (!of) roofCuts.set(data, of = new Map());
  const key = ids.join(); let hit = of.get(key);
  if (!hit) of.set(key, hit = data.filter(r => !ids.includes(r.id ?? '')));
  return hit;
}

const made = new Map<string, Mesh>(), boxes = new Map<string, number[][]>(), queue: NearModel[] = [];
/** A model's mesh, made once. */
export function meshOf(m: NearModel): Mesh {
  let g = made.get(m.id);
  if (!g) { const b = new Builder(); for (const f of m.steps(b)) f(); made.set(m.id, g = b.mesh()); }
  return g;
}
/** The models asked for, made one after another, a step at a time, while the page is idle. */
function prepare(m: NearModel, ready?: () => void): void {
  if (made.has(m.id) || queue.includes(m)) return;
  queue.push(m);
  if (queue.length > 1) return;
  const idle = (f: () => void) => { if (typeof requestIdleCallback === 'function') requestIdleCallback(f, { timeout: 500 }); else setTimeout(f, 30); };
  const start = () => {
    const q = queue[0], b = new Builder(), list = q.steps(b);
    const next = () => {
      const f = list.shift();
      if (f) { f(); idle(next); return; }
      if (!made.has(q.id)) made.set(q.id, b.mesh());
      queue.shift();
      ready?.();
      if (queue.length) idle(start);
    };
    next();
  };
  idle(start);
}

/** The height a point of raised ground is drawn at above its own, with the ground's heights exaggerated `exag` times. */
const raise = (z: number, exag: number, top: number) => (exag - 1) * top * Math.max(0, Math.min(1, z / top));
const raised = new Map<string, { exag: number; mesh: Mesh; boxes: number[][] }>();
/** A model's mesh and shade boxes with its raised ground drawn as the page's ground is, made once. */
export function raisedOf(m: NearModel, exag: number): { mesh: Mesh; boxes: number[][] } {
  const hit = raised.get(m.id);
  if (hit?.exag === exag) return hit;
  const g = meshOf(m), top = m.terrace!, positions = g.positions.slice();
  for (let i = 2; i < positions.length; i += 3) positions[i] += raise(positions[i], exag, top);
  const out = { exag, mesh: { ...g, positions }, boxes: m.boxes().map(q => q.map((z, i) => (i > 3 ? z + raise(z, exag, top) : z))) };
  raised.set(m.id, out);
  return out;
}

const clones = new WeakMap<Layer, { key: string; layer: Layer }>();
const haze = new HazeExtension();
/** The layers' `data`, one object for good: a new one each frame reads as a change, and the still scene is then never kept
 *  (keep_still.ts). */
export const NO_DATA: never[] = [];
const FLAT: [number, number] = [0, 1], lifts = new Map<string, [number, number]>();
const lift = (exag: number, top?: number): [number, number] => {
  if (!top || exag === 1) return FLAT;
  const k = `${exag},${top}`; let v = lifts.get(k);
  if (!v) lifts.set(k, v = [(exag - 1) * top, top]);
  return v;
};

export function withNear(layers: Layer[], models: NearModel[], opt: NearOptions): Layer[] {
  if (!opt.on) return layers;
  const at = layers.findIndex(l => l.id === 'landmarks');
  const blocks = at >= 0 ? (layers[at].props as unknown as { data?: Bin }).data : undefined;
  if (!blocks?.attributes) return layers;
  const near: NearModel[] = [], places: Place[] = [], add: Layer[] = [], shown: NearModel[] = [], at0: Place[] = [];
  for (const m of models) {
    const place = placeOf(m.place, opt.origin), far = Math.hypot(opt.eye[0] - place[0], opt.eye[1] - place[1], opt.eye[2]);
    if (!made.has(m.id)) {
      if (far >= (opt.now ? m.near : m.make)) continue;
      if (!opt.now) { prepare(m, opt.ready); continue; }
      meshOf(m);
    }
    const own = partsOf(blocks, m, place);
    if (!own.parts.length && !m.within && !m.sunk) continue;   // no blocks of its own in the scene (one that has `within` stands round an ordinary building)
    const drawn = far < m.near;
    if (drawn && (own.parts.length || m.roofs)) { near.push(m); places.push(place); }   // it stands for measured blocks, to be left out
    if (drawn) { shown.push(m); at0.push(place); }
    let box = boxes.get(m.id);
    if (!box) boxes.set(m.id, box = m.boxes());
    const [x, y, c, s] = place, r = m.reach, g = m.stands;
    const base = g && opt.ground ? opt.ground(x + g[0] * c - g[1] * s, y + g[0] * s + g[1] * c) + (m.clear ?? 0) : own.base;
    const up = m.lifted && m.terrace && (opt.exag ?? 1) !== 1 ? raisedOf(m, opt.exag!) : null;
    add.push(new NearModelLayer({
      id: m.id, data: NO_DATA, mesh: up?.mesh ?? made.get(m.id)!, boxes: up?.boxes ?? box, place, base: Number.isFinite(base) ? base : 0, lift: up ? FLAT : lift(opt.exag ?? 1, m.terrace), extra: m.extra ?? null,
      visible: drawn && opt.inView([x - r, y - r, x + r, y + r], m.height),
      coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], pickable: false, extensions: [haze], parameters: { cullMode: 'back' },
    } as never));
  }
  if (!add.length) return layers;
  const out = [...layers];
  if (near.length) {
    const key = near.map(m => m.id).join(), roofs = near.flatMap(m => (m.roofs ? [m.roofs] : []));
    for (let i = 0; i < out.length; i++) {
      const l = out[i], roof = l.id === 'landmark-roofs';
      if (l.id !== 'landmarks' && l.id !== 'rail-deck#landmark-bridges' && !(roof && roofs.length)) continue;
      const d = (l.props as unknown as { data?: unknown }).data;
      if (roof ? !Array.isArray(d) : !(d as Bin)?.attributes?.getFilterValue) continue;
      let q = clones.get(l);
      if (q?.key !== key) clones.set(l, q = { key, layer: l.clone({ data: roof ? withoutRoofs(d as never, roofs) : without(d as Bin, near, places) } as never) as Layer });
      out[i] = q.layer;
    }
  }
  out.splice(at + 1, 0, ...add);
  return opt.sink ? sinkBlocks(out, shown, at0, opt.sink, opt.ready) : out;
}
