/**
 * The interactive page's address records what it shows, so a link opens the same view:
 * `?view=lon,lat,zoom,pitch,bearing`, and the bar's switches that are not at their default (`labels=0`, `illus=0`).
 * Every other parameter in the address is kept. A render (`?render=1`) neither reads nor writes these.
 */
import { tiltLimit } from './look_up';
import { LINK_PITCH } from './view';

export interface UrlView { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number }

/** Rounding of each part: about a metre on the ground, a thousandth of a zoom level, a tenth of a degree. */
const DIGITS = { lonlat: 5, zoom: 3, angle: 1 };

const fixed = (x: number, d: number): string => {
  const s = x.toFixed(d);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
};

/** `lon,lat,zoom,pitch,bearing`, rounded (DIGITS). Bearing is written in (-180, 180]. */
export function formatView(v: UrlView): string {
  let b = ((v.bearing % 360) + 360) % 360;
  if (b > 180) b -= 360;
  const out = [fixed(v.longitude, DIGITS.lonlat), fixed(v.latitude, DIGITS.lonlat), fixed(v.zoom, DIGITS.zoom),
    fixed(v.pitch, DIGITS.angle), fixed(b, DIGITS.angle)];
  return out.map(s => (s === '-0' ? '0' : s)).join(',');
}

/** The view a `?view=` value names, or null when it is missing or malformed. Pitch and bearing may be left off (0).
 *  Values out of range are clamped to what the map allows (zoom 0 to 22, pitch 0 to 75, or more close to the ground: look_up.ts). */
export function parseView(value: string | null): UrlView | null {
  if (!value) return null;
  const parts = value.split(',').map(s => Number(s.trim()));
  if (parts.length < 3 || parts.length > 5 || parts.some(x => !Number.isFinite(x))) return null;
  const [longitude, latitude, zoom, pitch = 0, bearing = 0] = parts;
  if (Math.abs(longitude) > 180 || Math.abs(latitude) > 85) return null;
  const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  return { longitude, latitude, zoom: clamp(zoom, 0, 22), pitch: clamp(pitch, 0, tiltLimit(zoom, LINK_PITCH)), bearing };
}

/** The city's edges and a little past them: west, south, east, north. */
const REACH = [-75.36, 39.80, -74.88, 40.20];

/** `v`, or null where it looks at a place far outside the city: the map there is an empty plain, so the page opens as if
 *  the link had no view. */
export function inReach(v: UrlView | null): UrlView | null {
  return v && v.longitude >= REACH[0] && v.longitude <= REACH[2] && v.latitude >= REACH[1] && v.latitude <= REACH[3] ? v : null;
}

/** The bar's switches the address keeps. Each is written only when it is off its default, and removed when back on it. */
export interface PageFlags { labels: boolean; illustrative: boolean }
/** Each switch's parameter, and the value that means "off its default". `illus`, not `illustrative`: `illustrative=0`
 *  turns illustrative detail off for good (renders), while `illus=0` only opens the page with its box unticked. */
const FLAG_PARAMS: [keyof PageFlags, string, boolean, string][] = [
  ['labels', 'labels', true, '0'], ['illustrative', 'illus', true, '0'],
];

/** The switches `params` asks for; a switch it does not name is at its default. */
export function parseFlags(params: URLSearchParams): PageFlags {
  const out = {} as PageFlags;
  for (const [k, name, dflt, off] of FLAG_PARAMS) out[k] = params.get(name) === off ? !dflt : dflt;
  return out;
}

export interface PageState { view: UrlView; flags?: PageFlags }

/** `url` with view and switches set (other parameters kept, in their order). */
export function stateUrl(url: string, s: PageState): string {
  const u = new URL(url);
  u.searchParams.set('view', formatView(s.view));
  if (s.flags) {
    for (const [k, name, dflt, off] of FLAG_PARAMS) {
      if (s.flags[k] === dflt) u.searchParams.delete(name); else u.searchParams.set(name, off);
    }
  }
  // the commas read better unescaped, and URLSearchParams escapes them
  return u.toString().replace(/(view=[^&#]*)/, m => m.replace(/%2C/gi, ','));
}

/**
 * Writes the page's state into the address with history.replaceState, at most once per `everyMs`: the first change
 * starts a timer, and the latest state is written when it fires. Browsers refuse more than about a hundred
 * replaceState calls in ten seconds, so a playing clock or a drag must not write every frame.
 */
export class UrlSync {
  private pending: PageState | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private written = '';
  constructor(private readonly write: (url: string) => void, private readonly read: () => string, private readonly everyMs = 500) {}

  note(s: PageState): void {
    this.pending = s;
    if (this.timer === null) this.timer = setTimeout(() => this.flush(), this.everyMs);
  }

  /** Writes the latest noted state now (if it changes the address). */
  flush(): void {
    if (this.timer !== null) { clearTimeout(this.timer); this.timer = null; }
    if (!this.pending) return;
    const url = stateUrl(this.read(), this.pending);
    this.pending = null;
    if (url !== this.written && url !== this.read()) this.write(url);
    this.written = url;
  }
}
