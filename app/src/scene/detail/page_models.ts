/**
 * The landmarks whose near models the page draws without the film switch, beyond City Hall's (models.ts), and the loader
 * that asks for them. Only this list is in the main bundle: a landmark's model and its surfaces are a file of their own,
 * downloaded once the opening view is whole and the eye is within `ask` of the place (main.ts), made in idle time (near.ts),
 * and drawn nearer than `near`. To add a landmark: a `page.ts` in its folder that exports `PAGE`, its models with the
 * shader they need (`extra`: none, detail/brick_shader.ts, detail/landmark_shader.ts, or stadiums/seat_shader.ts), and one entry here.
 */
import { NEAR_MODELS } from './models';
import { placeOf, type NearModel } from './near';

export interface PageLandmark {
  key: string;
  /** About where it stands (longitude, latitude); for a group, its middle. */
  at: [number, number];
  /** Asked for with the eye nearer than `ask` (m), and drawn in place of its blocks nearer than `near` (m). */
  ask: number; near: number;
  load: () => Promise<{ PAGE: NearModel[] }>;
}

/** # heuristic, every distance: by eye on stills either side of it, so that the change from the blocks is small. The towers and
 *  the pale temple and library pair are of another tone than their blocks, so they change where they are a few pixels wide. */
export const PAGE_LANDMARKS: PageLandmark[] = [
  { key: 'independence', at: [-75.1500, 39.9489], ask: 2500, near: 1600, load: () => import('../independence/page') },
  { key: 'christ-church', at: [-75.1439, 39.9507], ask: 3500, near: 2600, load: () => import('../christ_church/page') },
  { key: 'masonic-temple', at: [-75.1629, 39.9537], ask: 4500, near: 3600, load: () => import('../masonic_temple/page') },
  { key: 'pafa', at: [-75.1637, 39.9552], ask: 3500, near: 2600, load: () => import('../pafa/page') },
  { key: 'academy-music', at: [-75.1652, 39.9480], ask: 3500, near: 2600, load: () => import('../academy_music/page') },
  { key: 'second-bank', at: [-75.1484, 39.9486], ask: 3500, near: 2600, load: () => import('../second_bank/page') },
  { key: 'first-bank', at: [-75.1464, 39.9481], ask: 3500, near: 2600, load: () => import('../first_bank/page') },
  { key: 'custom-house', at: [-75.1448, 39.948], ask: 6500, near: 5000, load: () => import('../custom_house/page') },
  { key: 'wanamaker', at: [-75.1622, 39.9514], ask: 6500, near: 5000, load: () => import('../wanamaker/page') },
  { key: 'merchants-exchange', at: [-75.1460, 39.9473], ask: 3500, near: 2600, load: () => import('../merchants_exchange/page') },
  { key: 'betsy-ross', at: [-75.1446, 39.9522], ask: 2500, near: 1600, load: () => import('../betsy_ross/page') },
  { key: 'carpenters-hall', at: [-75.1472, 39.9481], ask: 2500, near: 1600, load: () => import('../carpenters_hall/page') },
  { key: 'old-trinity', at: [-75.0865, 40.0544], ask: 2500, near: 1600, load: () => import('../old_trinity/page') },
  { key: 'gloria-dei', at: [-75.1435, 39.9345], ask: 2500, near: 1600, load: () => import('../gloria_dei/page') },
  { key: 'museum', at: [-75.1810, 39.9656], ask: 9500, near: 8000, load: () => import('../museum/page') },
  { key: 'thirtieth', at: [-75.1819, 39.9556], ask: 9500, near: 8000, load: () => import('../thirtieth/page') },
  { key: 'logan-pair', at: [-75.1702, 39.9594], ask: 10_500, near: 9000, load: () => import('../logan_pair/page') },
  { key: 'vine-temple', at: [-75.1679, 39.9590], ask: 10_500, near: 9000, load: () => import('../vine_temple/page') },
  { key: 'psfs', at: [-75.1603, 39.9515], ask: 10_500, near: 9000, load: () => import('../psfs/page') },
  { key: 'kimmel', at: [-75.1658, 39.9467], ask: 6500, near: 5000, load: () => import('../kimmel/page') },
  { key: 'bellevue', at: [-75.1649, 39.9491], ask: 6500, near: 5000, load: () => import('../bellevue/page') },
  { key: 'boathouse-row', at: [-75.1876, 39.9694], ask: 5000, near: 3600, load: () => import('../boathouse_row/page') },
  { key: 'inquirer', at: [-75.1624, 39.9600], ask: 10_500, near: 9000, load: () => import('../inquirer/page') },
  { key: 'reading', at: [-75.1592, 39.9522], ask: 6500, near: 5000, load: () => import('../reading/page') },
  { key: 'convention-center', at: [-75.1602, 39.9550], ask: 6500, near: 5000, load: () => import('../convention_center/page') },
  { key: 'penn-museum', at: [-75.1915, 39.9491], ask: 4200, near: 2600, load: () => import('../penn_museum/page') },
  { key: 'cira', at: [-75.1824, 39.9573], ask: 15_500, near: 14_000, load: () => import('../cira/page') },
  { key: 'towers', at: [-75.1695, 39.9536], ask: 18_500, near: 16_000, load: () => import('../towers/page') },
  { key: 'linc', at: [-75.1675, 39.9008], ask: 10_500, near: 9000, load: () => import('../linc/page') },
  { key: 'cbp', at: [-75.1665, 39.9061], ask: 10_500, near: 9000, load: () => import('../cbp/page') },
  { key: 'franklin', at: [-75.1898, 39.9500], ask: 10_500, near: 9000, load: () => import('../franklin/page') },
  { key: 'arena', at: [-75.1719, 39.9011], ask: 10_500, near: 9000, load: () => import('../arena/page') },
  { key: 'cathedral', at: [-75.1680, 39.9576], ask: 10_500, near: 9000, load: () => import('../cathedral/page') },
  { key: 'franklin-institute', at: [-75.1735, 39.9582], ask: 9500, near: 8000, load: () => import('../franklin_institute/page') },
  { key: 'rodin', at: [-75.1740, 39.9619], ask: 6000, near: 4500, load: () => import('../rodin/page') },
  { key: 'memorial-hall', at: [-75.2090, 39.9795], ask: 9500, near: 8000, load: () => import('../memorial_hall/page') },
  { key: 'arch-street-umc', at: [-75.1629, 39.9541], ask: 5000, near: 4000, load: () => import('../arch_street_umc/page') },
  { key: 'barnes', at: [-75.1727, 39.9607], ask: 5000, near: 4000, load: () => import('../barnes/page') },
  { key: 'girard', at: [-75.1701, 39.9741], ask: 9500, near: 8000, load: () => import('../girard/page') },
  { key: 'eastern-state', at: [-75.1727, 39.9680], ask: 7500, near: 6000, load: () => import('../eastern_state/page') },
  { key: 'water-works', at: [-75.1836, 39.9664], ask: 7000, near: 5500, load: () => import('../water_works/page') },
  { key: 'washington-square', at: [-75.1523, 39.9470], ask: 1700, near: 1000, load: () => import('../squares/guard_houses') },
  { key: 'franklin-square', at: [-75.1504, 39.9557], ask: 1700, near: 1000, load: () => import('../squares/franklin_buildings') },
  { key: 'dockside', at: [-75.1408, 39.9390], ask: 4500, near: 3000, load: () => import('../dockside/page') },
];

const RETRY_MS = 10_000;
export class PageModels {
  /** The models the page has now: a new array when one comes in. */
  models: NearModel[] = NEAR_MODELS;
  private asked = new Map<string, number>();
  private have = new Set<string>();
  constructor(readonly list: PageLandmark[] = PAGE_LANDMARKS, private now: () => number = () => performance.now()) {}

  add(models: NearModel[]): void { this.models = [...this.models, ...models]; }
  /** Asks for the landmarks within reach of the eye (scene metres) that are not here or on their way; `ready` when one comes in. */
  askNear(eye: readonly number[], origin: readonly number[], ready: () => void): void {
    if (this.have.size === this.list.length) return;
    for (const l of this.list) if (!this.have.has(l.key) && distanceTo(l, eye, origin) < l.ask) void this.get(l).then(came => { if (came) ready(); });
  }
  /** Asks for every one, in the list's order (a scripted render, which draws each frame whole). */
  async askAll(): Promise<void> { for (const l of this.list) await this.get(l); }

  /** True when this call brought it in. A failed download is asked for again after RETRY_MS. */
  private async get(l: PageLandmark): Promise<boolean> {
    const t = this.now(), last = this.asked.get(l.key);
    if (this.have.has(l.key) || (last !== undefined && t - last < RETRY_MS)) return false;
    this.asked.set(l.key, t);
    try {
      const { PAGE } = await l.load();
      if (this.have.has(l.key)) return false;
      this.have.add(l.key);
      this.add(PAGE.map(m => ({ ...m, near: l.near, make: l.ask, lifted: true })));
      return true;
    } catch (e) { console.error(`${l.key}: its detail is not drawn yet: ${e}`); return false; }
  }
}

const places = new WeakMap<PageLandmark, NearModel['place']>();
/** The eye's distance from a landmark, in metres. */
export function distanceTo(l: PageLandmark, eye: readonly number[], origin: readonly number[]): number {
  let p = places.get(l);
  if (!p) places.set(l, p = { origin: l.at, east: [l.at[0] + 0.001, l.at[1]] });
  const [x, y] = placeOf(p, origin);
  return Math.hypot(eye[0] - x, eye[1] - y, eye[2]);
}
