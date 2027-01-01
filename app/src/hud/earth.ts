/**
 * The "same view in Google Earth" link in the controls bar (the page with today's city only, edition.ts): Google Earth on
 * the web, in a new tab, with its camera where this page's is, to hold the drawing against the place. For looking only:
 * nothing in the scene is traced or measured from it (docs/HANDOFF_2026-12-17.md). Nothing is loaded from Google, and
 * nothing is sent to it, until a visitor follows the link; the address then carries the camera and no more.
 *
 * Google does not document the address. It is the one Earth writes in its own address bar:
 * `@latitude,longitude,<height of the point looked at>a,<camera's distance from it>d,<field of view>y,<heading>h,<tilt>t,0r`,
 * metres and degrees, the tilt 0 straight down. `node render/earth_link.mjs` opens it and reads back what Earth made of it.
 */
import { WebMercatorViewport } from '@deck.gl/core';

/** The pipeline's metres per degree (pipeline/binio.py). */
const M_PER_DEG_LAT = 111_319.49;
/** deck.gl's camera stands this many screen heights from its target (MapView's `altitude`), which sets its field of view. */
const ALTITUDE = 1.5;
const FOV_DEG = 2 * Math.atan(0.5 / ALTITUDE) * 180 / Math.PI;

export interface EarthView { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number }

/** The true place of a point of the map. deck.gl lays the scene's metres about `origin` on its own slightly different
 *  sphere, so what it draws at a longitude and latitude is up to about 40 m from there at the city's far corners. */
export function truePlace(lon: number, lat: number, origin: readonly number[]): [number, number] {
  const v = new WebMercatorViewport({ longitude: origin[0], latitude: origin[1], zoom: 0, width: 1, height: 1 });
  const { unitsPerMeter: u, unitsPerMeter2: u2 } = v.getDistanceScales([origin[0], origin[1]]) as unknown as { unitsPerMeter: number[]; unitsPerMeter2: number[] };
  const o = v.projectFlat([origin[0], origin[1]]), p = v.projectFlat([lon, lat]), dx = p[0] - o[0], dy = p[1] - o[1];
  let y = dy / u[1];
  for (let i = 0; i < 4; i++) y = dy / (u[1] + u2[1] * y);
  const x = dx / (u[0] + u2[0] * y);
  return [origin[0] + x / (M_PER_DEG_LAT * Math.cos(origin[1] * Math.PI / 180)), origin[1] + y / M_PER_DEG_LAT];
}

/** Google Earth's address for the view. `ground`: the true height in metres of the ground the camera looks at;
 *  `height`: the map's height in CSS pixels. */
export function earthUrl(v: EarthView, height: number, ground: number, origin: readonly number[]): string {
  const [lon, lat] = truePlace(v.longitude, v.latitude, origin);
  const metresPerPixel = 40_075_016.7 * Math.cos(v.latitude * Math.PI / 180) / (512 * 2 ** v.zoom);
  const n = (x: number, d: number) => String(+x.toFixed(d));
  return `https://earth.google.com/web/@${lat.toFixed(6)},${lon.toFixed(6)},${n(ground, 1)}a,${n(ALTITUDE * height * metresPerPixel, 1)}d,`
    + `${n(FOV_DEG, 2)}y,${n(((v.bearing % 360) + 360) % 360, 2)}h,${n(v.pitch, 2)}t,0r`;
}

/** Puts the link before `before`. The address is made when a visitor reaches for it, since the view moves until then. */
export function addEarthLink(before: Element, url: () => string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.id = 'lnk-earth'; a.textContent = 'same view in Google Earth';
  a.title = 'open Google Earth in a new tab, looking at the same place, to compare';
  a.target = '_blank'; a.rel = 'noopener noreferrer'; a.href = 'https://earth.google.com/web/';
  const now = () => { a.href = url(); };
  for (const e of ['pointerenter', 'pointerdown', 'focus', 'click', 'contextmenu']) a.addEventListener(e, now);
  before.before(a);
  return a;
}
