/**
 * Dilworth Park's winter scene in the map (docs/design/landmarks.md, "Dilworth Park in winter"): the rink and what stands
 * round it from RINK_M of the eye on, the people from PEOPLE_M on, with illustrative detail on and in the years a source
 * gives the rink. Farther off it costs nothing. The people move with the clock, so their layer's name starts with
 * `traffic-`, which keep_still.ts redraws over the kept scene.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { NearModelLayer } from '../detail/layer';
import { NO_DATA, placeOf, type NearOptions } from '../detail/near';
import { CITY_HALL } from '../cityhall/model';
import { HazeExtension } from '../look/uniforms';
import { SUN_DIRECTION } from '../palette';
import type { Mesh, P2 } from '../detail/build';
import { PlazaPeopleLayer } from './layer';
import { LIVE, people, placePeople } from './people';
import { WINTER, winterBoxes, winterMesh, type Ground } from './winter';

export const RINK_M = 1800, PEOPLE_M = 700;   // # heuristic: a stall is about 3 pixels across, and a person 3 pixels tall
export interface WinterOptions extends Omit<NearOptions, 'now'> {
  year: number; seconds: number;
  /** The ground's drawn height at a point in scene metres; 0 on the flat scene. */
  ground: (x: number, y: number) => number;
  /** Changes when the ground does. */
  groundKey: unknown;
}

const haze = new HazeExtension();
let made: { key: unknown; place: readonly number[]; mesh: Mesh; boxes: number[][]; base: number; g: Ground } | undefined;
/** Two sets of places, so that the layer sees a new one each frame and nothing is allocated. */
let sets: Float32Array<ArrayBuffer>[] | undefined, turn = 0;

/** The plaza's mesh on the ground as it is drawn, made once for each ground. The page asks for it in a quiet moment. */
export function prepareWinter(opt: Pick<WinterOptions, 'origin' | 'ground' | 'groundKey'>): NonNullable<typeof made> {
  const place = placeOf(CITY_HALL.place, opt.origin), [ox, oy, c, s] = place;
  if (made && made.key === opt.groundKey && made.place === place) return made;
  const at = (x: number, y: number) => opt.ground(ox + x * c - y * s, oy + x * s + y * c), base = at(WINTER.rink.x, WINTER.rink.y), g: Ground = (x, y) => at(x, y) - base;
  const [x, y, z] = SUN_DIRECTION, sun: P2 = [(x * c + y * s) / -z, (-x * s + y * c) / -z];
  return made = { key: opt.groundKey, place, mesh: winterMesh(g, sun), boxes: winterBoxes(g), base, g };
}

export function withWinter(layers: Layer[], opt: WinterOptions): Layer[] {
  if (!opt.on || opt.year < WINTER.years[0] || opt.year > WINTER.years[1]) return layers;
  const place = placeOf(CITY_HALL.place, opt.origin), [ox, oy, c, s] = place;
  const w = (x: number, y: number): [number, number] => [ox + x * c - y * s, oy + x * s + y * c], mid = w(WINTER.rink.x, 5);
  const far = Math.hypot(opt.eye[0] - mid[0], opt.eye[1] - mid[1], opt.eye[2]);
  if (far > RINK_M && !made) return layers;
  const plaza = prepareWinter(opt);
  const seen = far < RINK_M && opt.inView([mid[0] - 95, mid[1] - 95, mid[0] + 95, mid[1] + 95], 20), near = seen && far < PEOPLE_M;
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], pickable: false, extensions: [haze], data: NO_DATA, place, base: plaza.base };
  const out = [...layers], at = out.findIndex(l => l.id === 'landmarks') + 1 || out.length;
  sets ??= [0, 1].map(() => new Float32Array(people().length * LIVE));
  if (near) placePeople(opt.seconds, plaza.g, sets[turn ^= 1]);
  // (the last metres of the way they shrink to nothing, so nobody appears at once)
  const size = Math.min(1, Math.max(0, (PEOPLE_M - far) / 120));
  out.splice(at, 0, new NearModelLayer({ ...common, id: 'dilworth-winter', mesh: plaza.mesh, boxes: plaza.boxes, visible: seen, parameters: { cullMode: 'back' } } as never),
    new PlazaPeopleLayer({ ...common, id: 'traffic-dilworth-people', live: sets[turn], size, visible: near, parameters: { cullMode: 'none' } } as never));
  return out;
}
