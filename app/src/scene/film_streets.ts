/**
 * The streets in a film (film.ts): moving cars with a car's shape everywhere, and, round City Hall and Independence Hall where the
 * video's camera is low, traffic that keeps to its lanes and stops at the lights, and people on the sidewalks and the park
 * paths. The places' movements come from film_streets.json (tools/make_film_streets.py). Illustrative, and only a film
 * loads it: the page keeps its boxes (traffic.ts).
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { HazeExtension } from './look/uniforms';
import { NO_DATA } from './detail/near';
import { PlazaPeopleLayer } from './dilworth/layer';
import { folkOf, LIVE, WALK, type Folk } from './dilworth/people';
import { ParkedCarLayer } from './parked';
import { CAR_PAINT } from './streetsMeshes';
import { hash01, type Piece } from './traffic';
import RAW from './film_streets.json';

interface Place { name: string; at: number[]; half: number; pave: number; lanes: number[][]; cars: number[][]; s: string; frames: number; walks: [number[], number, number][] }
const DATA = RAW as unknown as { step_s: number; kinds: number[][]; places: Place[] };

/** Where the paving takes one tone, not a yard's (look/ground.ts): x, y, radius. */
export const FILM_PAVE = DATA.places.map(p => [p.at[0], p.at[1], p.pave] as [number, number, number]);
/** Whether a point's traffic is this file's. */
export const inPlace = (x: number, y: number) => DATA.places.some(p => Math.max(Math.abs(x - p.at[0]), Math.abs(y - p.at[1])) < p.half);

/** The parked car, standing at its own height, so on a bridge too (a parked one is draped by the terrain step). */
class FilmCarLayer extends ParkedCarLayer {
  static layerName = 'FilmCarLayer';
  getShaders() {
    const s = super.getShaders() as { vs: string }, from = 'pos = vec3(instancePositions.xy + off + dir * run,', at = s.vs.indexOf(from);
    if (at < 0) throw new Error('film_streets: the parked car\'s shadow has changed');
    return { ...s, vs: s.vs.slice(0, at) + from + ' instancePositions.z +' + s.vs.slice(at + from.length) } as never;
  }
}

/** A line with the distance along it, and the point and the way there at one. */
interface Line { v: number[]; s: number[] }
const lineOf = (v: number[]): Line => { const s = [0]; for (let i = 2; i < v.length; i += 2) s.push(s[s.length - 1] + Math.hypot(v[i] - v[i - 2], v[i + 1] - v[i - 1]) / 10); return { v, s }; };
function on(l: Line, d: number): [number, number, number] {
  let lo = 0, hi = l.s.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (l.s[m] <= d) lo = m; else hi = m; }
  const f = Math.max(0, Math.min(1, (d - l.s[lo]) / Math.max(l.s[hi] - l.s[lo], 1e-6))), { v } = l;
  const ax = v[2 * lo] / 10, ay = v[2 * lo + 1] / 10, bx = v[2 * hi] / 10, by = v[2 * hi + 1] / 10;
  return [ax + (bx - ax) * f, ay + (by - ay) * f, Math.atan2(by - ay, bx - ax)];
}

interface Ready { lanes: Line[]; s: Uint16Array; walks: { line: Line; side: number; speed: number; s0: number }[]; folk: Folk[] }
const ready = new Map<Place, Ready>();
function readyOf(p: Place, pi: number): Ready {
  let r = ready.get(p);
  if (!r) {
    const bytes = Uint8Array.from(atob(p.s), c => c.charCodeAt(0)), walks: Ready['walks'] = [];
    p.walks.forEach(([v, half, n], k) => {
      const line = lineOf(v), L = line.s[line.s.length - 1];
      for (let i = 0; i < n; i++) {
        const w = { line, side: half * (0.15 + 0.85 * hash01(pi, k, i, 3)), speed: 1.15 + 0.4 * hash01(pi, k, i, 4), s0: (i + 0.8 * hash01(pi, k, i, 5)) / n * 2 * L };
        walks.push(w);
        if (hash01(pi, k, i, 6) < 0.35 && w.side > 0.7) walks.push({ ...w, side: w.side - 0.62, s0: w.s0 + 0.15 });   // two together
      }
    });
    ready.set(p, r = { lanes: p.lanes.map(lineOf), s: new Uint16Array(bytes.buffer), walks, folk: folkOf(walks.length, 7000 * (pi + 1)) });
  }
  return r;
}

/** Someone's place: along their line and back on its other side, turning over a metre and a half at each end. */
function strolling(w: Ready['walks'][number], t: number): [number, number, number] {
  const L = w.line.s[w.line.s.length - 1], at = (u: number): [number, number] => {
    u = ((u % (2 * L)) + 2 * L) % (2 * L);
    const back = u > L, d = back ? 2 * L - u : u, [x, y, h] = on(w.line, d), end = Math.min(d, L - d);
    const k = (back ? 1 : -1) * w.side * Math.min(1, end / 1.5);
    return [x - Math.sin(h) * k, y + Math.cos(h) * k];
  };
  const u = w.s0 + w.speed * t, [x, y] = at(u), [a, b] = at(u + 0.5), [c, d] = at(u - 0.5);
  return [x, y, Math.atan2(b - d, a - c)];
}

export interface FilmStreetsOptions {
  on: boolean; year: number; seconds: number; origin: [number, number]; eye: [number, number, number];
  inView: (box: [number, number, number, number], top: number) => boolean;
  ground: (x: number, y: number) => number;
  /** The boxes the page would draw for motor vehicles this frame (traffic.ts), outside the places. */
  others: readonly Piece[];
}
const haze = new HazeExtension(), hazeAlpha = new HazeExtension({ alpha: true });
const CARS_M = 2600, FOLK_M = 1100;   // # heuristic: a car is then about 3 pixels long, a person 2 tall
const paint = (u: number) => { for (const [rgb, w] of CAR_PAINT) { if (u < w) return rgb; u -= w; } return CAR_PAINT[0][0]; };

export function withFilmStreets(layers: Layer[], opt: FilmStreetsOptions): Layer[] {
  const out = layers.filter(l => l.id !== 'traffic-road');
  if (!opt.on) return out;
  const cars: number[][] = [];   // x, y, z, heading, length, width, height, van, and the paint
  for (const b of opt.others) {
    if (inPlace(b.x, b.y)) continue;
    const k = DATA.kinds[Math.floor(hash01(Math.round(b.len * 10), b.color[0], b.color[2]) * 3)];
    cars.push([b.x, b.y, b.z0 - 0.2, b.heading, k[0], k[1], k[2], k[3], ...paint(hash01(b.color[0], b.color[1], b.color[2], 5))]);
  }
  const people: Layer[] = [], common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], pickable: false };
  DATA.places.forEach((p, pi) => {
    const far = Math.hypot(opt.eye[0] - p.at[0], opt.eye[1] - p.at[1], opt.eye[2]), r = readyOf(p, pi);
    if (far < CARS_M && opt.inView([p.at[0] - p.half, p.at[1] - p.half, p.at[0] + p.half, p.at[1] + p.half], 20)) {
      const f = Math.max(0, Math.min(p.frames - 1.001, opt.seconds / DATA.step_s)), i0 = Math.floor(f), u = f - i0;
      p.cars.forEach(([lane, kind, tone], i) => {
        const l = r.lanes[lane], L = l.s[l.s.length - 1], a = r.s[i * p.frames + i0] / 10, b = r.s[i * p.frames + i0 + 1] / 10;
        const s = b < a - 1 ? a : a + (b - a) * u, [x, y] = on(l, s), [x1, y1] = on(l, s + 1.4), [x0, y0] = on(l, s - 1.4);
        const k = DATA.kinds[kind], size = Math.min(1, Math.max(0, Math.min(s, L - s) / 9));   // it grows and shrinks at its lane's ends, away from the camera
        if (size > 0.02) cars.push([x, y, opt.ground(x, y) + 0.1, Math.atan2(y1 - y0, x1 - x0), k[0] * size, k[1] * size, k[2] * size, k[3], ...paint(tone)]);
      });
    }
    if (far < FOLK_M) {
      const live = new Float32Array(r.walks.length * LIVE);
      r.walks.forEach((w, i) => {
        const [x, y, h] = strolling(w, opt.seconds), o = i * LIVE, q = r.folk[i];
        live.set([x, y, opt.ground(x, y) + 0.12, h, (opt.seconds * 4.4 * w.speed / Math.sqrt(q.scale) + 6.2832 * hash01(i, pi, 8)) % 6.2832, WALK, q.scale], o);
      });
      people.push(new PlazaPeopleLayer({ ...common, id: `traffic-film-people-${pi}`, data: NO_DATA, extensions: [haze], live, folk: r.folk, place: [0, 0, 1, 0], base: 0,
        size: Math.min(1, (FOLK_M - far) / 150), parameters: { cullMode: 'none' } } as never));
    }
  });
  const n = cars.length, f32 = (size: number, of: (c: number[]) => number[]) => ({ value: new Float32Array(cars.flatMap(of)), size });
  const data = { length: n, attributes: {
    instancePositions: f32(3, c => c.slice(0, 3)), instanceHeadings: f32(1, c => [c[3]]), instanceScales: f32(3, c => c.slice(4, 7)), instanceVan: f32(1, c => [c[7]]),
    instanceColors: { value: Uint8Array.from(cars.flatMap(c => [c[8], c[9], c[10], 255])), size: 4, normalized: true },
    instanceYears: f32(4, () => [0, 0, 0, 0]), instancePlan: f32(2, () => [0, 0]) } };
  const props = { ...common, data, eye: [opt.eye[0], opt.eye[1], opt.eye[2], 1e6] };
  const at = out.findIndex(l => l.id === 'landmarks') + 1 || out.length;
  out.splice(at, 0, ...(n ? [new FilmCarLayer({ ...props, id: 'traffic-film-cars-shadow', mode: 'shadow', extensions: [hazeAlpha], parameters: { depthWriteEnabled: false } } as never),
    new FilmCarLayer({ ...props, id: 'traffic-film-cars', mode: 'solid', extensions: [haze] } as never)] : []), ...people);
  return out;
}
