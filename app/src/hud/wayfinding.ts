/**
 * Wayfinding aids on the interactive page (DESIGN.md 11.3): a compass that turns with the view and eases it back to
 * north when clicked, and a locator map (pipeline/wayfinding.py, locator.json) with the ground the camera sees on it,
 * where a click flies the view, and which folds away to a small button (remembered in the browser). They sit in a column at the bottom right, above the controls bar and the land-price box. Never
 * in a render: main.ts does not make them in render mode, so the smoke goldens and the review shots are
 * unchanged.
 */
import { onPhone, PHONE_QUERY } from './phone';

const CSS = `
.wf-col { position: absolute; right: 16px; bottom: 52px; display: flex; flex-direction: column; align-items: flex-end;
  gap: 8px; z-index: 2; }
#hud > .wf-col { pointer-events: none; }
.wf-col > * { pointer-events: auto; }
.wf-row { display: flex; gap: 8px; }
.wf-compass { width: 44px; height: 44px; padding: 0; border: none; border-radius: 50%; cursor: pointer;
  background: rgba(10, 14, 18, .72); box-shadow: 0 1px 4px rgba(0,0,0,.4); line-height: 0; }
.wf-compass svg { width: 100%; height: 100%; }
.wf-compass:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.wf-locator { position: relative; line-height: 0; border-radius: 6px; overflow: hidden; cursor: crosshair;
  box-shadow: 0 2px 10px rgba(0,0,0,.45); display: none; }
.wf-locator.show { display: block; }
.wf-locator svg { display: block; }
.wf-min, .wf-max { border: none; cursor: pointer; color: #f4f1e6; background: rgba(10, 14, 18, .72);
  font: 600 13px system-ui, sans-serif; line-height: 1; text-shadow: none; }
.wf-min { position: absolute; top: 4px; right: 4px; width: 22px; height: 22px; padding: 0; border-radius: 4px; }
.wf-max { padding: 8px 10px; border-radius: 6px; box-shadow: 0 1px 4px rgba(0,0,0,.4); display: none; }
.wf-max.show { display: block; }
.wf-min:focus-visible, .wf-max:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
.wf-locator .wf-over { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
`;

/** The locator map comes up by itself from this zoom in (the city's streets fill the frame there and it is easy to
 *  lose one's place), until the visitor turns it on or off with its box. # heuristic */
export const LOCATOR_AUTO_ZOOM = 14.5;

/** Where the choice to fold the locator map away is kept between visits (localStorage), as autodetail.ts keeps its
 *  choice. */
export const LOCATOR_FOLDED_KEY = 'timelapse.locatorFolded';

function readFolded(): boolean {
  try { return localStorage.getItem(LOCATOR_FOLDED_KEY) === '1'; } catch { return false; }
}

function writeFolded(folded: boolean): void {
  try { if (folded) localStorage.setItem(LOCATOR_FOLDED_KEY, '1'); else localStorage.removeItem(LOCATOR_FOLDED_KEY); } catch { /* private mode */ }
}

/** Whether the locator map, and whether its unfold button, are on screen: `mode` and `zoom` say whether the map is
 *  wanted at all, `folded` which of the two stands for it. */
export function locatorShows(mode: 'auto' | 'on' | 'off', zoom: number, folded: boolean): { map: boolean; button: boolean } {
  const wanted = mode === 'on' || (mode === 'auto' && zoom >= LOCATOR_AUTO_ZOOM);
  return { map: wanted && !folded, button: wanted && folded };
}

/** The locator map's data (pipeline/wayfinding.py locator): SVG markup of the project's own making, and the box it
 *  covers in degrees, in plate carree (so a point's place on the map is linear in its longitude and latitude). */
export interface LocatorData { bbox: [number, number, number, number]; width: number; height: number; svg: string }

/** Space kept between the column and what is under it (the controls bar, the land-price box), in CSS pixels. */
const COLUMN_GAP_PX = 10;

export class Wayfinding {
  readonly col: HTMLElement;
  private needle: SVGGElement;
  private bearing = NaN;
  private bottom = NaN;

  /** `onNorth`: the compass was clicked; the page eases the view to bearing 0. `onHome`, where given, puts a button
   *  beside it that goes back to the view the page opens on. */
  constructor(parent: HTMLElement, onNorth: () => void, onHome?: () => void) {
    if (!document.getElementById('wf-style')) {
      const st = document.createElement('style');
      st.id = 'wf-style';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    this.col = document.createElement('div');
    this.col.className = 'wf-col';
    const compass = document.createElement('button');
    compass.type = 'button';
    compass.className = 'wf-compass';
    compass.title = 'compass: click to turn the view to north';
    compass.setAttribute('aria-label', 'turn the view to north');
    // the needle points to north on screen: red half north, pale half south, and an N at its tip
    compass.innerHTML = `<svg viewBox="-22 -22 44 44" aria-hidden="true"><g class="wf-needle">
      <path d="M0,-15 L4.2,0 L-4.2,0 Z" fill="#d9583b"/><path d="M0,15 L4.2,0 L-4.2,0 Z" fill="#f4f1ea" opacity=".85"/>
      <circle r="1.6" fill="#1c1a17"/>
      <text y="-15.5" text-anchor="middle" font-size="7.5" font-weight="700" fill="#f4f1ea" font-family="system-ui, sans-serif">N</text>
      </g></svg>`;
    compass.addEventListener('click', onNorth);
    this.needle = compass.querySelector('.wf-needle') as SVGGElement;
    const row = document.createElement('div');
    row.className = 'wf-row';
    if (onHome) {
      const home = document.createElement('button');
      home.type = 'button';
      home.className = 'wf-compass wf-home';
      home.title = 'back to the skyline';
      home.setAttribute('aria-label', 'back to the skyline');
      home.innerHTML = `<svg viewBox="-22 -22 44 44" aria-hidden="true"><path d="M-10,0 L0,-9.5 L10,0 M-7,-2 V9 H7 V-2" fill="none"
        stroke="#f4f1ea" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      home.addEventListener('click', onHome);
      row.appendChild(home);
    }
    row.appendChild(compass);
    this.col.appendChild(row);
    parent.appendChild(this.col);
  }

  private locator: HTMLElement | null = null;
  private over: SVGSVGElement | null = null;
  private loc: LocatorData | null = null;
  private locKey = '';
  private locChk: HTMLInputElement | null = null;
  /** 'auto': shown from LOCATOR_AUTO_ZOOM in; 'on' or 'off' once the visitor has used its box. */
  private locMode: 'auto' | 'on' | 'off' = 'auto';
  private locShown = false;
  /** On a phone the map starts folded to its button on every visit: unfolded, it covers much of the screen. */
  private folded = readFolded() || matchMedia(PHONE_QUERY).matches;
  private unfold: HTMLButtonElement | null = null;

  /** The locator map, under the compass, and its box in the controls bar (before the methodology link). `onPick`: a
   *  click on the map, at that longitude and latitude. */
  addLocator(data: LocatorData, controls: HTMLElement | null, onPick: (lon: number, lat: number) => void, onToggle: () => void): void {
    this.loc = data;
    const box = document.createElement('div');
    box.className = 'wf-locator';
    box.title = 'locator map: click to move the view there';
    box.style.width = `${data.width}px`;
    box.innerHTML = data.svg;
    const NS = 'http://www.w3.org/2000/svg';
    const over = document.createElementNS(NS, 'svg');
    over.setAttribute('class', 'wf-over');
    over.setAttribute('viewBox', `0 0 ${data.width} ${data.height}`);
    over.innerHTML = '<polygon fill="rgba(217,88,59,.2)" stroke="#d9583b" stroke-width="1.6" stroke-linejoin="round"/>'
      + '<circle r="2.5" fill="#d9583b" stroke="#1c1a17" stroke-width="1"/>';
    box.appendChild(over);
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.className = 'wf-min';
    fold.textContent = '\u2013';
    fold.title = 'fold the locator map away';
    fold.setAttribute('aria-label', 'fold the locator map away');
    // not a click on the map under it
    fold.addEventListener('click', e => { e.stopPropagation(); this.setFolded(true); onToggle(); });
    box.appendChild(fold);
    const unfold = document.createElement('button');
    unfold.type = 'button';
    unfold.className = 'wf-max';
    unfold.textContent = 'map';
    unfold.title = 'show the locator map';
    unfold.setAttribute('aria-label', 'show the locator map');
    unfold.addEventListener('click', () => { this.setFolded(false); onToggle(); });
    this.unfold = unfold;
    box.addEventListener('click', e => {
      const r = box.getBoundingClientRect();
      const [x0, y0, x1, y1] = data.bbox;
      onPick(x0 + (e.clientX - r.left) / r.width * (x1 - x0), y1 - (e.clientY - r.top) / r.height * (y1 - y0));
    });
    this.col.append(box, unfold);
    this.locator = box; this.over = over;
    if (controls) {
      const label = document.createElement('label');
      label.title = 'a small map of the city with the ground in view; comes up by itself when zoomed in';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      label.append(chk, ' locator map');
      // ticking the box asks for the map itself, so it also unfolds it
      chk.addEventListener('change', () => { this.locMode = chk.checked ? 'on' : 'off'; if (chk.checked) this.setFolded(false); onToggle(); });
      const link = controls.querySelector('a');
      if (link) link.before(label); else controls.append(label);
      this.locChk = chk;
    }
  }

  private setFolded(folded: boolean): void {
    this.folded = folded;
    writeFolded(folded);
    // the next setLocator draws what changed
    this.locKey = '';
  }

  /** Shows or hides the locator map for the view's zoom, and draws on it the ground in view: `quad`, the frame's four
   *  corners on the ground (lon, lat), and the view's target. A quad too big for the map (a wide or steep view) is
   *  left out, and the target is drawn larger. Writes only what changed. */
  setLocator(zoom: number, target: [number, number], quad: [number, number][] | null): void {
    if (!this.locator || !this.loc || !this.over) return;
    const { map: shown, button } = locatorShows(this.locMode, zoom, this.folded);
    if (shown !== this.locShown) {
      this.locShown = shown;
      this.locator.classList.toggle('show', shown);
    }
    this.unfold?.classList.toggle('show', button);
    // the box says whether the map is wanted, folded or not
    if (this.locChk) this.locChk.checked = shown || button;
    if (!shown) return;
    const pts = locatorPoints(this.loc, target, quad);
    const key = JSON.stringify(pts);
    if (key === this.locKey) return;
    this.locKey = key;
    const poly = this.over.querySelector('polygon')!, dot = this.over.querySelector('circle')!;
    poly.setAttribute('points', pts.quad ? pts.quad.map(p => `${p[0]},${p[1]}`).join(' ') : '');
    poly.style.display = pts.quad ? '' : 'none';
    dot.setAttribute('cx', String(pts.target[0])); dot.setAttribute('cy', String(pts.target[1]));
    dot.setAttribute('r', pts.quad ? '2.5' : '4');
  }

  /** The view's bearing (degrees clockwise from north): north on screen is that many degrees anticlockwise from up. */
  setBearing(bearing: number): void {
    if (Math.abs(bearing - this.bearing) < 0.05) return;
    this.bearing = bearing;
    this.needle.setAttribute('transform', `rotate(${(-bearing).toFixed(2)})`);
  }

  /** Keeps the column above the highest of `under` (the controls bar, the land-price box). Reads layout: call before
   *  writing to the DOM in a frame. */
  place(under: (HTMLElement | null)[]): void {
    if (onPhone()) { this.bottom = NaN; return; }   // hud/phone.ts stacks it
    let top = window.innerHeight;
    for (const e of under) {
      if (!e) continue;
      const r = e.getBoundingClientRect();
      if (r.height > 0) top = Math.min(top, r.top);
    }
    const bottom = Math.max(0, window.innerHeight - top) + COLUMN_GAP_PX;
    if (bottom !== this.bottom) { this.bottom = bottom; this.col.style.bottom = `${bottom}px`; }
  }
}

/** The camera's footprint on the locator map, in its pixels (one decimal): the target, and the quad unless it is not
 *  finite or spans more than LOCATOR_QUAD_MAX of the map either way. */
export const LOCATOR_QUAD_MAX = 1.1;
export function locatorPoints(d: LocatorData, target: [number, number], quad: [number, number][] | null):
  { target: [number, number]; quad: [number, number][] | null } {
  const [x0, y0, x1, y1] = d.bbox;
  const px = (p: [number, number]): [number, number] =>
    [Math.round((p[0] - x0) / (x1 - x0) * d.width * 10) / 10, Math.round((y1 - p[1]) / (y1 - y0) * d.height * 10) / 10];
  let q = quad && quad.every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])) ? quad.map(px) : null;
  if (q) {
    const xs = q.map(p => p[0]), ys = q.map(p => p[1]);
    if (Math.max(...xs) - Math.min(...xs) > LOCATOR_QUAD_MAX * d.width || Math.max(...ys) - Math.min(...ys) > LOCATOR_QUAD_MAX * d.height) q = null;
  }
  return { target: px(target), quad: q };
}

/** The shortest turn from bearing `a` to bearing `b`, in degrees (-180 to 180]. */
export function bearingDelta(a: number, b: number): number {
  const d = ((b - a) % 360 + 540) % 360 - 180;
  return d === -180 ? 180 : d;
}

/** Smoothstep easing, 0 to 1. */
export function ease(u: number): number {
  const t = Math.max(0, Math.min(1, u));
  return t * t * (3 - 2 * t);
}
