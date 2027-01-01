/** The squares modelled from measurement: where they are, and when the page asks for and draws their models (page.ts). */
import type { Layer } from '@deck.gl/core';
import { placeOf, type NearModel, type NearOptions } from '../detail/near';

/** A square's middle and a point 100 m along its first axis, from its plan (tests keep them the same). */
export const SQUARES: { id: 'rittenhouse' | 'washington' | 'franklin' | 'logan'; place: NearModel['place'] }[] = [
  { id: 'rittenhouse', place: { origin: [-75.17188455, 39.94947006], east: [-75.17092808, 39.94998955] } },
  { id: 'washington', place: { origin: [-75.15231427, 39.94703506], east: [-75.15115922, 39.94688864] } },
  { id: 'franklin', place: { origin: [-75.15044072, 39.95565096], east: [-75.14928553, 39.95550452] } },
  { id: 'logan', place: { origin: [-75.17059065, 39.95793565], east: [-75.16943538, 39.95778941] } },
];
/** The eye's distance at which a square's model is drawn, and at which it is asked for (m). # heuristic: a metre-high wall is under two pixels beyond. */
export const DRAW_M = 1000, ASK_M = 1300;

export type SquareOptions = Pick<NearOptions, 'on' | 'origin' | 'inView' | 'eye'> & { ground: (x: number, y: number) => number; groundKey: unknown };
export function distance(q: (typeof SQUARES)[number], opt: Pick<SquareOptions, 'origin' | 'eye' | 'ground'>): number {
  const [x, y] = placeOf(q.place, opt.origin); return Math.hypot(opt.eye[0] - x, opt.eye[1] - y, opt.eye[2] - opt.ground(x, y));
}
let page: typeof import('./page') | undefined, asked = false;
/** Fetches the models: main.ts waits for it before a scripted render, and `withSquares` calls it near a square. */
export async function askSquares(): Promise<void> {
  asked = true;
  try { page = await import('./page'); } catch (e) { asked = false; console.error(`The squares' models not drawn yet: ${e}`); }
}
/** Adds the model of each square near the eye. `ask`: they may be fetched now; `ready` is called once they are here. */
export function withSquares(layers: Layer[], opt: SquareOptions & { ask: boolean; ready: () => void }): Layer[] {
  if (!opt.on) return layers;
  if (page) return page.squareLayers(layers, opt);
  if (opt.ask && !asked && SQUARES.some(q => distance(q, opt) < ASK_M)) void askSquares().then(() => { if (page) opt.ready(); });
  return layers;
}
