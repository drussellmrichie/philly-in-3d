/**
 * Illustrative traffic (DESIGN.md 2 rule 8, 10.5): ships at the wharves and on the channel, trains on open rail,
 * and motor vehicles on expressways and major arterials. Where they may run, and which kinds may run in a year, come
 * from data/scene/traffic.json (pipeline/traffic.py); this module only places them. Existence and kind are
 * functions of the scene year; motion is a function of the clock time and the object's index. Nothing here is a
 * record of a vessel, a train, or a car, and their numbers are not counts.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { ROAD_VEHICLES } from '../edition';
import { TRAFFIC } from './palette';
import { sameLayer } from './same_layers';
import { TrafficBoxLayer, TrafficBuffers, type Box } from './trafficBoxes';

export type TrafficClass = 'ship' | 'train' | 'road';
export interface TrafficKind { id: string; class: TrafficClass; not_before: number; until?: number; shape: Record<string, number> }
interface ClassTable { kinds: string[]; weights: number[][]; density: number[] }
/** A reach of the channel line and its own ship table (pipeline/traffic.py `reach_tables`; DESIGN.md 10.5). */
interface ReachTable extends ClassTable { id: string }
export interface Route { v: number[]; s: number[]; p: [number, number, number, number][]; w: number }
/** `gaps`: for ships going with the line and against it, [sample, water years] where that lane is not always water. */
/** `reaches`: [start arclength, reach index] along the line, in order. */
interface ChannelLine { v: number[]; step: number; length: number; gaps: [[number, [number, number][]][], [number, [number, number][]][]]; name: string; lane_m?: number; reaches?: [number, number][] }
export interface TrafficData {
  kinds: TrafficKind[];
  table: { year0: number; ship: ClassTable; train: ClassTable; road: ClassTable; ship_reaches?: ReachTable[] };
  rail: Route[]; roads: Route[];
  /** [x, y, side heading, outward x, outward y, start, end, berth length, reach index (-1: none)] */
  berths: number[][];
  channel: { lines: ChannelLine[] } | null;
  params: Record<string, number>;
}

/** Routes and lines with their bounding boxes, made once at load. */
export interface PreparedTraffic {
  data: TrafficData;
  kinds: Map<string, TrafficKind>;
  rail: PreparedRoute[]; roads: PreparedRoute[];
  lines: (ChannelLine & { gapAt: [Map<number, [number, number][]>, Map<number, [number, number][]>] })[];
}
interface PreparedRoute extends Route { bbox: [number, number, number, number]; length: number; id: number }

export function prepareTraffic(data: TrafficData): PreparedTraffic {
  const prep = (rs: Route[]): PreparedRoute[] => rs.map((r, id) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < r.v.length; i += 2) { x0 = Math.min(x0, r.v[i]); x1 = Math.max(x1, r.v[i]); y0 = Math.min(y0, r.v[i + 1]); y1 = Math.max(y1, r.v[i + 1]); }
    return { ...r, bbox: [x0, y0, x1, y1], length: r.s[r.s.length - 1], id };
  });
  return {
    data, kinds: new Map(data.kinds.map(k => [k.id, k])), rail: prep(data.rail), roads: prep(data.roads),
    lines: (data.channel?.lines ?? []).map(l => ({ ...l, gapAt: [new Map(l.gaps[0]), new Map(l.gaps[1])] as [Map<number, [number, number][]>, Map<number, [number, number][]>] })),
  };
}

/** A deterministic number in [0, 1) from integers (no random generator anywhere: DESIGN.md 10.1). */
export function hash01(...n: number[]): number {
  let h = 0x811c9dc5;
  for (const v of n) {
    h = Math.imul(h ^ (v | 0), 0x01000193);
    h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  }
  return ((h >>> 0) % 1000003) / 1000003;
}

/** The row of a class's table for the scene year: kind weights and density. Years before the table have none. */
export function classAt(t: PreparedTraffic, cls: TrafficClass, year: number): { kinds: string[]; weights: number[]; density: number } {
  const tab = t.data.table[cls];
  const i = Math.floor(year) - t.data.table.year0;
  if (!tab || i < 0 || tab.weights.length === 0) return { kinds: tab?.kinds ?? [], weights: [], density: 0 };
  const k = Math.min(i, tab.weights.length - 1);
  return { kinds: tab.kinds, weights: tab.weights[k], density: tab.density[k] };
}

/** The ship row of reach `ri` for the scene year (the class's own row when the data has no reaches or ri < 0). */
export function reachAt(t: PreparedTraffic, ri: number, year: number): { kinds: string[]; weights: number[]; density: number } {
  const tabs = t.data.table.ship_reaches;
  if (!tabs || !tabs.length || ri < 0 || ri >= tabs.length) return classAt(t, 'ship', year);
  const tab = tabs[ri];
  const i = Math.floor(year) - t.data.table.year0;
  if (i < 0 || tab.weights.length === 0) return { kinds: tab.kinds, weights: [], density: 0 };
  const k = Math.min(i, tab.weights.length - 1);
  return { kinds: tab.kinds, weights: tab.weights[k], density: tab.density[k] };
}

/** The reach index at arclength s along a line, from its [start, reach] list; -1 when it has none. */
export function lineReach(spans: [number, number][] | undefined, s: number): number {
  let r = -1;
  for (const [s0, ri] of spans ?? []) if (s >= s0) r = ri;
  return r;
}

/** Whether the row draws kind `id` (it is one of the reach's kinds and has weight in the year). */
const draws = (row: { kinds: string[]; weights: number[] }, id: string) => { const j = row.kinds.indexOf(id); return j >= 0 && row.weights[j] > 0; };

/** A kind of the class picked by weight with hash `u`, among those `fits` accepts; null if none. */
export function pickKind(t: PreparedTraffic, row: { kinds: string[]; weights: number[] }, u: number, fits: (k: TrafficKind) => boolean = () => true): TrafficKind | null {
  let total = 0;
  for (let j = 0; j < row.kinds.length; j++) if (row.weights[j] > 0 && fits(t.kinds.get(row.kinds[j])!)) total += row.weights[j];
  if (total <= 0) return null;
  let acc = 0;
  for (let j = 0; j < row.kinds.length; j++) {
    const k = t.kinds.get(row.kinds[j])!;
    if (!(row.weights[j] > 0) || !fits(k)) continue;
    acc += row.weights[j] / total;
    if (u < acc) return k;
  }
  return t.kinds.get(row.kinds[row.kinds.length - 1]) ?? null;
}

/** Whether a route is open at arclength s in the year: some dated piece covering s stands. */
export function openAt(r: Route, s: number, year: number): boolean {
  for (const [s0, s1, a, b] of r.p) if (s >= s0 && s <= s1 && a <= year && year < b) return true;
  return false;
}

/** The ground under traffic, when the scene stands on the terrain (scene/terrain.ts trafficGroundFor): the height of
 *  a route's own profile at arclength s, or of the ground at (x, y) in the year; null on the flat scene. */
export type TrafficGround = (cls: TrafficClass, r: Route | null, s: number, x: number, y: number, year: number) => number;
export const trafficGround: { at: TrafficGround | null } = { at: null };
const lifted = (pieces: Piece[], g: number): Piece[] => { if (g) for (const p of pieces) p.z0 += g; return pieces; };

/** Point and heading at arclength s along a route. */
export function along(r: Route, s: number): [number, number, number] {
  const S = r.s;
  let lo = 0, hi = S.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m] <= s) lo = m; else hi = m; }
  const ax = r.v[2 * lo], ay = r.v[2 * lo + 1], bx = r.v[2 * hi], by = r.v[2 * hi + 1];
  const f = S[hi] > S[lo] ? Math.max(0, Math.min(1, (s - S[lo]) / (S[hi] - S[lo]))) : 0;
  return [ax + (bx - ax) * f, ay + (by - ay) * f, Math.atan2(by - ay, bx - ax)];
}

/** One piece: a box (or a hull with a pointed bow) standing at height z0, raised by h (trafficBoxes.ts draws it). */
export type Piece = Box;

/** A rectangle (or a hull with a pointed bow, `bow` metres long) centred at (x, y) along `heading`, moved `along_`
 *  metres along it. */
function rect(x: number, y: number, heading: number, len: number, wid: number, z0: number, h: number,
  color: [number, number, number], bow = 0, along_ = 0): Piece {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: x + along_ * c, y: y + along_ * s, z0, len, wid, h, bow, heading, color };
}

const HULL = TRAFFIC.hull, SAIL = TRAFFIC.sail, WHITE = TRAFFIC.house, BOXES = TRAFFIC.boxes, CAR_TONES = TRAFFIC.vehicles;

/** A ship's whole length: a tug and barge is both. */
export const shipLength = (k: TrafficKind) => k.shape.length_m + (k.shape.tug_m ?? 0);

/** The pieces of one ship, centred at (x, y), bow along `heading`. Shapes are DESIGN.md 10.5's typical dimensions. */
export function shipPieces(k: TrafficKind, x: number, y: number, heading: number, u: number): Piece[] {
  const sh = k.shape, L = sh.length_m, B = sh.beam_m, H = sh.height_m;
  if (sh.tug_m) {
    // a tug pushing a barge from astern: the barge's bow ahead, a square stern against the tug (centred as a whole)
    const T = sh.tug_m, mid = (L + T) / 2;
    const barge = rect(x, y, heading, L, B, 0, H, HULL[k.id] ?? HULL.steam, B * 0.4, mid - L / 2);
    const tugAt = mid - L - T / 2 + 1;
    return [barge,
      rect(x, y, heading, T, sh.tug_beam_m, 0, sh.tug_h_m * 0.45, TRAFFIC.tug, sh.tug_beam_m * 0.9, tugAt),
      rect(x, y, heading, T * 0.4, sh.tug_beam_m * 0.7, sh.tug_h_m * 0.45, sh.tug_h_m * 0.55, WHITE, 0, tugAt - T * 0.05)];
  }
  const out: Piece[] = [rect(x, y, heading, L, B, 0, H, HULL[k.id] ?? HULL.steam, Math.min(L * 0.18, B * 1.4))];
  if (sh.house_aft_m) {
    // a tanker: a long low deck with the bridge and engine house aft
    out.push(rect(x, y, heading, L * 0.11, B * 0.84, H, sh.house_aft_m, WHITE, 0, -L * 0.4));
    out.push(rect(x, y, heading, 3.5, 3.5, H + sh.house_aft_m, sh.funnel_m ?? 5, TRAFFIC.funnel, 0, -L * 0.44));
    out.push(rect(x, y, heading, L * 0.66, 1.4, H, 1.6, TRAFFIC.deckPipe, 0, L * 0.05));
  } else if (sh.masts) {
    const n = sh.masts, mast = sh.mast_m;
    for (let i = 0; i < n; i++) {
      const at = -L * 0.32 + (L * 0.6 * i) / Math.max(1, n - 1);
      out.push(rect(x, y, heading, 0.7, 0.7, H, mast, TRAFFIC.mast, 0, at));
      out.push(rect(x, y, heading, 0.5, B * 1.5, H + mast * 0.22, mast * 0.62, SAIL, 0, at + 0.6));
    }
  } else if (sh.funnels) {
    out.push(rect(x, y, heading, L * 0.36, B * 0.72, H, 4, WHITE, 0, -L * 0.04));
    out.push(rect(x, y, heading, 3, 3, H + 4, sh.funnel_m - 4, TRAFFIC.funnel, 0, -L * 0.04));
  } else if (sh.stack_m) {
    out.push(rect(x, y, heading, L * 0.72, B * 0.9, H, sh.stack_m, BOXES[Math.floor(u * BOXES.length) % BOXES.length], 0, L * 0.06));
    out.push(rect(x, y, heading, L * 0.07, B, H, sh.stack_m + 9, WHITE, 0, -L * 0.4));
  }
  return out;
}

export interface TrafficView {
  /** Visible area in scene metres [x0, y0, x1, y1], and the point the camera looks at. */
  bounds: [number, number, number, number]; center: [number, number];
  /** Metres per device pixel at the view centre (DESIGN.md 10.1, level of detail). */
  metresPerPixel: number;
}

const intersects = (a: [number, number, number, number], b: [number, number, number, number]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
const inside = (x: number, y: number, b: [number, number, number, number]) => x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3];

/** Level of detail (DESIGN.md 10.1): 0 below 2 pixels, 1 from 4, straight between, for an object of `size` metres. */
export function lod(size: number, metresPerPixel: number): number {
  const px = size / metresPerPixel;
  return Math.max(0, Math.min(1, (px - 2) / 2));
}

interface Placed { d2: number; pieces: Piece[] }

/** The vehicles (or the trains' cars) of one route. What a year decides (the kind, the way it runs, its start, its colour)
 *  is kept for the year's row of the table, and where each one is for the year, the clock, and the ground, so with the
 *  traffic stopped a frame only tests them against the view. A piece is made when its vehicle first comes into view. */
interface RouteCars {
  weights: number[] | null; density: number;
  /** Per vehicle or train: its kind (null: none), way, start along the route, and colour. */
  kind: (TrafficKind | null)[]; dir: number[]; s0: number[]; tone: (readonly [number, number, number])[];
  /** Per train: its cars are `first[i]` to `first[i + 1]` in the arrays below (a road has one each). */
  first: number[];
  year: number; seconds: number; ground: TrafficGround | null;
  open: Uint8Array; at: Float64Array; hd: Float64Array; s: Float64Array; pieces: (Piece | null)[];
}
const newCars = (): RouteCars => ({ weights: null, density: NaN, kind: [], dir: [], s0: [], tone: [], first: [], year: NaN, seconds: NaN, ground: null,
  open: new Uint8Array(0), at: new Float64Array(0), hd: new Float64Array(0), s: new Float64Array(0), pieces: [] });
const carsOf = new WeakMap<PreparedRoute, RouteCars>();
/** Sets the arrays' length after the route's vehicles were picked, and marks them unplaced. */
function sized(c: RouteCars, n: number): void {
  c.open = new Uint8Array(n); c.at = new Float64Array(n * 2); c.hd = new Float64Array(n); c.s = new Float64Array(n); c.pieces = new Array<Piece | null>(n).fill(null);
  c.year = NaN;
}
/** The route's vehicles, picked for the row; `pick` fills them when the row has changed. */
function routeCars(r: PreparedRoute, row: { weights: number[]; density: number }, pick: (c: RouteCars) => number): RouteCars {
  let c = carsOf.get(r);
  if (!c) carsOf.set(r, c = newCars());
  if (c.weights !== row.weights || c.density !== row.density) {
    c.kind = []; c.dir = []; c.s0 = []; c.tone = []; c.first = [];
    sized(c, pick(c));
    c.weights = row.weights; c.density = row.density;
  }
  return c;
}
/** Whether the route's vehicles have to be placed again; if so they are marked as placed for these. */
function moved(c: RouteCars, year: number, seconds: number, ground: TrafficGround | null): boolean {
  if (c.year === year && c.seconds === seconds && c.ground === ground) return false;
  c.year = year; c.seconds = seconds; c.ground = ground;
  c.pieces.fill(null);
  return true;
}

/** Vehicles are placed within this many device pixels (at the centre's scale) of the view centre. */
const NEAR_PX = 1200;

/** Everything in view at the year and clock time, nearest the view centre first, at most TRAFFIC_MAX objects. */
export function placeTraffic(t: PreparedTraffic, year: number, seconds: number, view: TrafficView,
  classes: ReadonlySet<TrafficClass> = new Set(['ship', 'train', 'road'])): Record<TrafficClass, Piece[]> & { objects: number } {
  const P = t.data.params;
  const G = trafficGround.at;
  const [cx, cy] = view.center;
  const out: Record<TrafficClass, Placed[]> = { ship: [], train: [], road: [] };
  const dist2 = (x: number, y: number) => (x - cx) ** 2 + (y - cy) ** 2;

  // ships at the berths
  const ships = classAt(t, 'ship', year);
  if (ships.density > 0 && classes.has('ship')) {
    t.data.berths.forEach((b, i) => {
      const [x, y, hd, nx, ny, a, e, room] = b;
      if (!(a <= year && year < e) || !inside(x, y, view.bounds)) return;
      // a moored ship takes the kinds and density of the reach of the channel nearest its berth
      const row = reachAt(t, b.length > 8 ? b[8] : -1, year);
      if (hash01(i, 11) >= P.SHIP_BERTH_KEEP * row.density) return;
      const k = pickKind(t, row, hash01(i, 12), k => shipLength(k) <= room * 1.25);
      if (!k) return;
      const off = k.shape.beam_m / 2 + 2;
      const flip = hash01(i, 13) < 0.5 ? 0 : Math.PI;
      const sx = x + nx * off, sy = y + ny * off;
      out.ship.push({ d2: dist2(x, y), pieces: lifted(shipPieces(k, sx, sy, hd + flip, hash01(i, 14)), G ? G('ship', null, 0, sx, sy, year) : 0) });
    });
    // ships under way on the channel
    t.lines.forEach((l, li) => {
      const n = Math.max(1, Math.round(l.length / (P.SHIP_CHANNEL_EVERY_KM * 1000)));
      const nSamples = l.v.length / 2;
      const spans = l.reaches && l.reaches.length ? l.reaches : null;
      for (let i = 0; i < n; i++) {
        const dir = hash01(li, i, 21) < 0.5 ? 1 : -1;
        const s0 = (i / n + hash01(li, i, 23) / n) * l.length;
        // the ship's kind comes from the reach it starts in; it runs only over the run of reaches around that one
        // where its kind may be drawn in the year, entering each with that reach's density (DESIGN.md 10.5)
        let lo = 0, hi = l.length, k: TrafficKind | null;
        if (spans) {
          const at = spans.findIndex(([a], j) => s0 >= a && (j === spans.length - 1 || s0 < spans[j + 1][0]));
          const row = reachAt(t, spans[at][1], year);
          if (hash01(li, i, 25) >= row.density) continue;
          k = pickKind(t, row, hash01(li, i, 22));
          if (!k) continue;
          const enters = (j: number) => {
            const r = reachAt(t, spans[j][1], year);
            return draws(r, k!.id) && hash01(li, i, 30 + j) < r.density / Math.max(row.density, 1e-6);
          };
          let a = at, z = at;
          while (a > 0 && enters(a - 1)) a--;
          while (z < spans.length - 1 && enters(z + 1)) z++;
          lo = spans[a][0]; hi = z < spans.length - 1 ? spans[z + 1][0] : l.length;
        } else {
          k = pickKind(t, ships, hash01(li, i, 22));
          if (!k) continue;
        }
        const span = hi - lo;
        if (span <= 0) continue;
        let s = s0 - lo + dir * P.SHIP_SPEED_MPS * seconds;
        s = lo + ((s % span) + span) % span;
        const j = Math.min(nSamples - 2, Math.floor(s / l.step));
        const gap = l.gapAt[dir > 0 ? 0 : 1].get(j);
        if (gap && !gap.some(([a, b]) => a <= year && year < b)) continue;
        const f = s / l.step - j;
        const ax = l.v[2 * j], ay = l.v[2 * j + 1], bx = l.v[2 * j + 2], by = l.v[2 * j + 3];
        const h0 = Math.atan2(by - ay, bx - ax);
        const hd = h0 + (dir < 0 ? Math.PI : 0);
        // keep to the right of the line in the direction of travel
        const lane = (l.lane_m ?? 0) * dir;
        const x = ax + (bx - ax) * f + lane * Math.sin(h0);
        const y = ay + (by - ay) * f - lane * Math.cos(h0);
        if (!inside(x, y, view.bounds)) continue;
        out.ship.push({ d2: dist2(x, y), pieces: lifted(shipPieces(k, x, y, hd, hash01(li, i, 24)), G ? G('ship', null, 0, x, y, year) : 0) });
      }
    });
  }

  // trains on open rail
  const trains = classAt(t, 'train', year);
  if (trains.density > 0 && classes.has('train')) {
    for (const r of t.rail) {
      if (!intersects(r.bbox, view.bounds)) continue;
      const cars = routeCars(r, trains, q => {
        const n = Math.floor(r.length * trains.density + hash01(r.id, 31));
        let total = 0;
        for (let i = 0; i < n; i++) {
          const k = pickKind(t, trains, hash01(r.id, i, 32));
          if (!k) continue;
          q.kind.push(k); q.dir.push(hash01(r.id, i, 33) < 0.5 ? 1 : -1);
          q.s0.push((i / n + hash01(r.id, i, 34) / Math.max(1, n)) * (r.length + k.shape.length_m));
          q.first.push(total);
          total += Math.round(k.shape.length_m / k.shape.car_m);
        }
        q.first.push(total);
        return total;
      });
      const { at } = cars, trainsHere = cars.kind.length;
      if (moved(cars, year, seconds, G)) for (let i = 0; i < trainsHere; i++) {
        const sh = cars.kind[i]!.shape, span = r.length + sh.length_m, dir = cars.dir[i];
        let head = cars.s0[i] + dir * P.TRAIN_SPEED_MPS * seconds;
        head = ((head % span) + span) % span;
        for (let j = cars.first[i], c = 0; j < cars.first[i + 1]; j++, c++) {
          // the train enters at one end of the route and leaves at the other; cars beyond either end are not drawn
          const sMid = dir > 0 ? head - (c + 0.5) * sh.car_m : r.length - head + (c + 0.5) * sh.car_m;
          cars.open[j] = 0;
          if (sMid < 0 || sMid > r.length || !openAt(r, sMid, year)) continue;
          const [x, y, hd] = along(r, sMid);
          cars.open[j] = 1; cars.s[j] = sMid; at[2 * j] = x; at[2 * j + 1] = y; cars.hd[j] = hd;
        }
      }
      for (let i = 0; i < trainsHere; i++) {
        const sh = cars.kind[i]!.shape, pieces: Piece[] = [];
        let near = Infinity;
        for (let j = cars.first[i]; j < cars.first[i + 1]; j++) {
          const x = at[2 * j], y = at[2 * j + 1];
          if (!cars.open[j] || !inside(x, y, view.bounds)) continue;
          let p = cars.pieces[j];
          if (!p) {
            const z = G ? G('train', r, cars.s[j], x, y, year) : 0;
            if (Number.isNaN(z)) { cars.open[j] = 0; continue; }   // in a tunnel
            p = cars.pieces[j] = rect(x, y, cars.hd[j], sh.car_m - 1.2, sh.width_m, 0.4 + z, sh.height_m,
              j === cars.first[i] ? TRAFFIC.trainEngine : TRAFFIC.trainCar);
          }
          near = Math.min(near, dist2(x, y));
          pieces.push(p);
        }
        if (pieces.length) out.train.push({ d2: near, pieces });
      }
    }
  }

  // motor vehicles on expressways and major arterials, both ways, keeping right
  const roads = classAt(t, 'road', year);
  if (roads.density > 0 && classes.has('road')) {
    // a vehicle is a few pixels long only near the view centre; beyond about a screen width from it (farther up a
    // pitched view) it is under the level-of-detail threshold, so it is not placed
    const R = NEAR_PX * view.metresPerPixel;
    const near: [number, number, number, number] = [Math.max(view.bounds[0], cx - R), Math.max(view.bounds[1], cy - R),
      Math.min(view.bounds[2], cx + R), Math.min(view.bounds[3], cy + R)];
    for (const r of t.roads) {
      if (!intersects(r.bbox, near)) continue;
      const cars = routeCars(r, roads, q => {
        const n = Math.floor(r.length * roads.density + hash01(r.id, 41));
        for (let i = 0; i < n; i++) {
          const k = pickKind(t, roads, hash01(r.id, i, 42));
          if (!k) continue;
          q.kind.push(k); q.dir.push(i % 2 === 0 ? 1 : -1); q.s0.push((i / n + hash01(r.id, i, 43) / n) * r.length);
          q.tone.push(CAR_TONES[Math.floor(hash01(r.id, i, 44) * CAR_TONES.length) % CAR_TONES.length]);
        }
        return q.kind.length;
      });
      const { at } = cars, n = cars.kind.length, lane = Math.max(2, r.w / 4);
      if (moved(cars, year, seconds, G)) for (let i = 0; i < n; i++) {
        const dir = cars.dir[i];
        let s = cars.s0[i] + dir * P.ROAD_SPEED_MPS * seconds;
        s = ((s % r.length) + r.length) % r.length;
        cars.open[i] = 0;
        if (!openAt(r, s, year)) continue;
        const [x0, y0, hd] = along(r, s);
        cars.open[i] = 1; cars.s[i] = s; cars.hd[i] = hd;
        at[2 * i] = x0 + Math.sin(hd) * lane * dir; at[2 * i + 1] = y0 - Math.cos(hd) * lane * dir;
      }
      for (let i = 0; i < n; i++) {
        const x = at[2 * i], y = at[2 * i + 1];
        if (!cars.open[i] || !inside(x, y, near)) continue;
        let p = cars.pieces[i];
        if (!p) {
          const sh = cars.kind[i]!.shape;
          let z = 0;
          if (G) { const [x0, y0] = along(r, cars.s[i]); z = G('road', r, cars.s[i], x0, y0, year); }
          if (Number.isNaN(z)) { cars.open[i] = 0; continue; }   // in a tunnel
          p = cars.pieces[i] = rect(x, y, cars.hd[i] + (cars.dir[i] < 0 ? Math.PI : 0), sh.length_m, sh.width_m, 0.3 + z, sh.height_m, cars.tone[i] as [number, number, number]);
        }
        out.road.push({ d2: dist2(x, y), pieces: [p] });
      }
    }
  }

  // at most TRAFFIC_MAX objects, the nearest first
  const all = (['ship', 'train', 'road'] as TrafficClass[]).flatMap(c => out[c].map(o => ({ c, o })));
  all.sort((a, b) => a.o.d2 - b.o.d2);
  const kept = all.slice(0, P.TRAFFIC_MAX);
  const out2: Record<TrafficClass, Piece[]> = { ship: [], train: [], road: [] };
  for (const { c, o } of kept) out2[c].push(...o.pieces);
  return { ...out2, objects: kept.length };
}

/** Typical object size per class for the level-of-detail rule: a ship's or train car's length, a car's length. */
function classSize(t: PreparedTraffic, cls: TrafficClass): number {
  const ks = t.data.kinds.filter(k => k.class === cls);
  if (!ks.length) return 0;
  return Math.min(...ks.map(k => cls === 'train' ? k.shape.car_m : k.shape.length_m));
}

const TRAFFIC_MATERIAL = { ambient: 0.45, diffuse: 0.6, shininess: 20, specularColor: [40, 40, 40] as [number, number, number] };
/** Arrays reused from frame to frame, one pair per class (trafficBoxes.ts). */
const BUFFERS: Record<TrafficClass, TrafficBuffers> = { ship: new TrafficBuffers(), train: new TrafficBuffers(), road: new TrafficBuffers() };

/** The classes the page draws (edition.ts). */
export const CLASSES: readonly TrafficClass[] = ROAD_VEHICLES ? ['ship', 'train', 'road'] : ['ship', 'train'];

/** The traffic layers for a frame. */
export function trafficLayers(t: PreparedTraffic, year: number, seconds: number, view: TrafficView, origin: [number, number],
  extensions: Layer['props']['extensions'] = [], warm = false): Layer[] {
  // classes under two pixels are not placed at all (DESIGN.md 10.1)
  const alpha = Object.fromEntries(CLASSES.map(c => [c, lod(classSize(t, c), view.metresPerPixel)])) as Record<TrafficClass, number>;
  const shown = new Set(CLASSES.filter(c => alpha[c] > 0));
  const placed = shown.size ? placeTraffic(t, year, seconds, view, shown) : null;
  const layers: Layer[] = [];
  const box = (id: string, data: ReturnType<TrafficBuffers['fill']>, opacity: number, visible = true) => sameLayer(TrafficBoxLayer, {
    id, data, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [origin[0], origin[1], 0], opacity, visible,
    pickable: false, material: TRAFFIC_MATERIAL, extensions,
  });
  for (const cls of shown) {
    if (placed![cls].length === 0) continue;
    layers.push(box(`traffic-${cls}`, BUFFERS[cls].fill(placed![cls]), alpha[cls]));
  }
  // while the page loads (SceneOptions.warm): one hidden, empty layer, so the program links then
  if (warm && layers.length === 0) layers.push(box('traffic-warm', WARM.fill([]), 0, false));
  return layers;
}
const WARM = new TrafficBuffers(1);

/** The motor vehicles of a frame, for a film, which gives them a car's shape (film_streets.ts). */
export function roadPieces(t: PreparedTraffic, year: number, seconds: number, view: TrafficView): Piece[] {
  return lod(classSize(t, 'road'), view.metresPerPixel) > 0 ? placeTraffic(t, year, seconds, view, new Set(['road'])).road : [];
}
