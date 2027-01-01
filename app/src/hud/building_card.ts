/**
 * The building card (DESIGN.md 11.3): a click on a building, or the address search, opens what the project knows of it.
 * Page only; a render never makes one.
 *
 * Nothing is done per frame while the card is closed. A click works out which building it is on
 * (scene/pick_building.ts), then reads that part of the city's records (`building_cards_<nnn>.json`, written by
 * pipeline/building_cards.py), loaded the first time they are
 * needed. While the card is open its building is outlined in an SVG over the map, so no layer or shader is added.
 *
 * The wording (building_card_text.ts) keeps what is recorded apart from what is inferred.
 */
import { WebMercatorViewport } from '@deck.gl/core';
import { loadJson, type LayerData } from '../load';
import { buildingRings, pickBuilding, ringBase, standing, type Ray, type Xyz } from '../scene/pick_building';
import { drawnPlace, type DrawnPlace } from '../scene/drawn_place';
import { groundRange, type TerrainData } from '../scene/terrain';
import type { TiledData } from '../scene/tiles';
import type { ViewState } from '../view';
import { streetPhoto } from './street_photo';
import { PANEL_EVENT } from './welcome';
import { chunkOf, holdsAddress, landmarkText, recordAt, todayText, type CardChunk, type CardIndex, type CardText } from './building_card_text';

export interface CardScene {
  buildings: LayerData; terrain: TerrainData | null; year: number;
  view: ViewState; origin: [number, number];
  /** The buildings bundle's size as exported. */
  today: { count: number; vertices: number };
  whole: boolean;
}
export interface CardHost {
  base: string; map: HTMLElement; hud: HTMLElement;
  now(): CardScene;
  /** Make the frame again (the outline moves with it), and move the view. */
  repaint(): void; ease(to: Partial<ViewState>, ms: number): void;
  /** Opens the feedback box on the building named, where the page has one. */
  report?(): ((about: string) => void) | null;
}

/** What is chosen: a building by its first ring in the bundle as exported (`today`); `ring` is its place in the bundle
 *  drawn now, `b`; `parts` the other parts of its landmark, as exported. */
interface Chosen { ring: number; today: number; b: LayerData; parts?: number[] }

/** A press that moves further than this is a drag, and one held longer is not a click. # heuristic */
export const DRAG_PX = 6, HOLD_MS = 700;

/** How far from a searched address its building is looked for. # heuristic */
const HOLDER_M = 60;
const chunkName = (k: number) => `building_cards_${String(k).padStart(3, '0')}`;

const CSS = `
#hud > .bc-card { position: absolute; left: 3vw; top: 112px; width: min(380px, 42vw); max-height: calc(100vh - 220px); overflow-y: auto; box-sizing: border-box;
  background: rgba(10, 14, 18, .88); color: var(--ink); padding: 14px 20px 12px; border-radius: 6px; font-size: 14px; line-height: 1.4; pointer-events: auto;
  z-index: 4; box-shadow: 0 2px 14px rgba(0, 0, 0, .4); outline: none; }
#hud > .bc-card[hidden] { display: none; }
.bc-card:focus-visible { box-shadow: 0 0 0 2px #f6c46a; }
.bc-title { font-family: var(--serif); font-size: 21px; line-height: 1.2; margin: 0 30px 2px 0; font-weight: 400; }
.bc-sub { opacity: .8; margin-bottom: 9px; }
.bc-card dl { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; }
.bc-card dt { opacity: .7; }
.bc-card dd { margin: 0; }
.bc-src { font-size: 11px; opacity: .65; margin-top: 10px; overflow-wrap: anywhere; }
.bc-src a { color: inherit; }
.bc-wrong { display: block; margin: 8px 0 0; padding: 4px 0; border: 0; background: none; color: #f6c46a; font: 13px var(--sans); text-decoration: underline; cursor: pointer; }
.bc-photo { display: inline-block; margin-top: 9px; padding: 2px 0; color: #f6c46a; font-size: 13px; }
body.phone .bc-wrong { min-height: 44px; }
body.phone .bc-photo { min-height: 44px; line-height: 44px; padding: 0; margin-top: 2px; }
.bc-close { position: absolute; right: 8px; top: 8px; width: 30px; height: 30px; border: 0; border-radius: 4px; background: none; color: var(--ink); font-size: 20px;
  line-height: 1; cursor: pointer; }
.bc-close:hover, .bc-close:focus-visible { background: rgba(244, 241, 234, .16); }
.bc-mark { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
.bc-offer { display: none; width: 100%; box-sizing: border-box; margin-top: 5px; font: 13px var(--sans); color: var(--ink); text-align: left; cursor: pointer;
  background: rgba(10, 14, 18, .72); border: 1px solid rgba(246, 196, 106, .7); border-radius: 6px; padding: 6px 10px; }
.bc-offer:hover, .bc-offer:focus-visible { background: rgba(10, 14, 18, .92); }
/* the card takes the left column's place while it is open */
/* a phone (hud/phone.ts, which sets its bottom): on the dock, across the screen; on its side, at the left */
body.phone #hud > .bc-card { left: 8px; right: 8px; width: auto; top: auto; max-height: min(40vh, calc(var(--room, 60vh) - 68px)); font-size: 13px; padding: 10px 14px 9px; }
body.phone-side #hud > .bc-card { right: auto; width: min(340px, 42vw); max-height: calc(var(--room, 60vh) - 16px); }
body.phone .bc-title { font-size: 18px; margin-right: 40px; }
body.phone .bc-close { width: 44px; height: 44px; right: 2px; top: 2px; }
body.phone .bc-offer { min-height: 44px; }
`;

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
/** A source line with its links made links, each shown as its site's name. */
export function linked(s: string): string {
  return esc(s).replace(/https?:\/\/[^\s;]+/g, u => {
    let tail = /[.,)]+$/.exec(u)?.[0] ?? '', url = u.slice(0, u.length - tail.length);
    // a bracket the address itself opened belongs to it: .../Drake_Hotel_(Philadelphia)
    if (tail.startsWith(')') && url.lastIndexOf('(') > url.lastIndexOf(')')) { url += ')'; tail = tail.slice(1); }
    return `<a href="${url}" target="_blank" rel="noopener">${/^https?:\/\/(?:www\.)?([^/]+)/.exec(url)![1]}</a>${tail}`;
  });
}

/** A ring's area in square metres. */
export function areaOf(b: LayerData, i: number): number {
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array;
  let t = 0;
  for (let v = si[i], w = si[i + 1] - 1; v < si[i + 1]; w = v++) t += P[2 * w] * P[2 * v + 1] - P[2 * v] * P[2 * w + 1];
  return Math.abs(t) / 2;
}

export class BuildingCard {
  readonly el: HTMLElement;
  readonly offer: HTMLButtonElement;
  private mark: SVGSVGElement;
  private chosen: Chosen | null = null;
  private shown = '';
  private back: HTMLElement | null = null;
  private files = new Map<string, Promise<unknown>>();
  private turn = 0;
  private offered: number | null = null;
  private timing = { pick: 0, card: 0 };
  /** The screen box of the chosen building, from its outline. */
  private box: [number, number, number, number] | null = null;

  constructor(private host: CardHost, offerIn: HTMLElement | null) {
    const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    this.mark = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.mark.setAttribute('class', 'bc-mark'); this.mark.setAttribute('aria-hidden', 'true');
    host.hud.insertBefore(this.mark, host.hud.firstChild);   // under every panel
    this.el = document.createElement('section');
    this.el.className = 'bc-card'; this.el.hidden = true; this.el.tabIndex = -1;
    this.el.setAttribute('role', 'dialog'); this.el.setAttribute('aria-labelledby', 'bc-title');
    host.hud.appendChild(this.el);
    this.offer = document.createElement('button');
    this.offer.type = 'button'; this.offer.className = 'bc-offer'; this.offer.textContent = 'About this building';
    offerIn?.appendChild(this.offer);
    this.offer.addEventListener('click', () => { void this.resolving.then(() => { if (this.offered !== null) this.open(this.offered, this.offer); }); });
    this.el.addEventListener('click', e => {
      const at = e.target as HTMLElement;
      if (at.closest('.bc-close')) this.close();
      else if (at.closest('.bc-wrong')) {
        const title = this.el.querySelector('.bc-title')?.textContent ?? 'this building', report = this.host.report?.();
        const name = /no address$/.test(title) ? `the building at ${this.placeText()}` : title;
        this.close();   // the feedback box opens in the card's place
        report?.(name);
      }
    });
    addEventListener('keydown', e => { if (e.key === 'Escape' && this.chosen) this.close(); });
    this.listen();
  }

  /** The chosen building's first corner, as latitude and longitude: what names it when it has no address. */
  private placeText(): string {
    const c = this.chosen!, P = c.b.arrays.positions as Float32Array, v = 2 * (c.b.arrays.startIndices as Uint32Array)[c.ring];
    const [lon, lat] = this.place(this.host.now()).lonLat(P[v], P[v + 1]);
    return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  }

  isOpen(): boolean { return this.chosen !== null; }
  /** For the probes: what is open, its words, and how long the last click took (ms). */
  state() {
    const c = this.chosen;
    return { open: !!c, chosen: c && { ring: c.ring, today: c.today }, text: this.el.innerText, box: this.box, ...this.timing };
  }

  // a press and release in one place, with the main button or one finger, is a click; anything else moves the map
  private listen() {
    const map = this.host.map, held = new Set<number>();
    let down: { id: number; x: number; y: number; t: number } | null = null, opened = 0;
    map.addEventListener('pointerdown', e => {
      held.add(e.pointerId);
      down = held.size === 1 && e.button === 0 && !e.ctrlKey && !e.shiftKey && !e.metaKey
        ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() } : null;
    }, true);
    addEventListener('pointermove', e => {
      if (down && e.pointerId === down.id && Math.hypot(e.clientX - down.x, e.clientY - down.y) > DRAG_PX) down = null;
    }, true);
    addEventListener('pointercancel', e => { held.delete(e.pointerId); down = null; }, true);
    addEventListener('pointerup', e => {
      const d = down; down = null; held.delete(e.pointerId);
      if (!d || e.pointerId !== d.id || performance.now() - d.t > HOLD_MS || !map.contains(e.target as Node)) return;
      const r = map.getBoundingClientRect(), was = this.isOpen();
      this.click(e.clientX - r.left, e.clientY - r.top);
      opened = !was && this.isOpen() ? performance.now() : 0;
    }, true);
    // a double click zooms in; it does not ask about a building
    map.addEventListener('dblclick', () => { if (opened && performance.now() - opened < 600) this.close(); });
  }

  private drawn: DrawnPlace | null = null;
  private place(s: CardScene): DrawnPlace { return (this.drawn ??= drawnPlace(s.origin)); }

  private viewport(s: CardScene): WebMercatorViewport {
    const r = this.host.map.getBoundingClientRect();
    return new WebMercatorViewport({ ...s.view, width: r.width, height: r.height });
  }

  /** The line of sight through a point of the map, in scene metres. */
  ray(x: number, y: number): Ray {
    const s = this.host.now(), vp = this.viewport(s);
    const to = this.place(s), at = (p: number[]): Xyz => [...to.metres(p[0], p[1]), p[2]];
    const near = at(vp.unproject([x, y, -1])), far = at(vp.unproject([x, y, 1]));
    // to just under the lowest ground, or the far plane where the line does not come down to it
    const low = (s.terrain ? groundRange(s.terrain)[0] : 0) - 5;
    if (far[2] >= low) return { from: near, to: far };
    const p = vp.unproject([x, y], { targetZ: low });
    return { from: near, to: at([p[0], p[1], low]) };
  }

  click(x: number, y: number) {
    const s = this.host.now();
    if (!s.whole) return;
    const t0 = performance.now(), ring = pickBuilding(s, this.ray(x, y));
    this.timing.pick = performance.now() - t0;
    if (ring < 0) { this.close(); return; }
    this.open(ring, null, t0);
  }

  /** The address search landed here: offer the card of the building it is on. The search places a number between its
   *  neighbours' points, so it can land one house off; the records say which building nearby holds the address. A
   *  landmark or a station is the building under its point. */
  found(hit: { label: string; how: string; zoom?: number; x: number; y: number }, ring: number | null) {
    this.close();
    const s = this.host.now();
    if (ring === null && hit.how === 'place' && (hit.zoom ?? 0) >= 16) ring = pickBuilding(s, { from: [hit.x, hit.y, 2000], to: [hit.x + 1e-3, hit.y, -50] });
    this.offered = ring === null || ring < 0 ? null : ring;
    this.offer.style.display = this.offered === null ? 'none' : 'block';
    const m = /^(\d+) (.+)$/.exec(hit.label);
    if (this.offered === null || !m) return;
    const was = this.offered;
    this.resolving = this.holder(s, hit.x, hit.y, Number(m[1]), m[2])
      .then(r => { if (r !== null && this.offered === was && this.host.now().buildings === s.buildings) this.offered = r; }).catch(() => {});
  }
  private resolving: Promise<void> = Promise.resolve();

  /** The building near (x, y) whose own address holds this number, as a ring of the bundle drawn now. */
  private async holder(s: CardScene, x: number, y: number, num: number, street: string): Promise<number | null> {
    const b = s.buildings as TiledData, si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array;
    const near = new Set<number>(), cont = b.arrays.cont as Uint8Array | undefined;
    for (let i = 0; i < b.count; i++) {
      const v = 2 * si[i];
      if (Math.abs(P[v] - x) < HOLDER_M && Math.abs(P[v + 1] - y) < HOLDER_M && !cont?.[i] && standing(b, i, s.year)) near.add(i);
    }
    const at: [number, number][] = [];   // [its place in the bundle as exported, its ring]
    if (b.moved) for (let e = 0; e < b.moved.length; e++) { if (near.has(b.moved[e])) at.push([e, b.moved[e]]); }
    else for (const i of near) at.push([i, i]);
    const ix = await this.file<CardIndex>('building_cards');
    let yard: [number, number] | null = null;   // a garage can carry its house's address: the largest such outline
    for (const [e, ring] of at) {
      const k = e < s.today.count ? chunkOf(ix, e) : -1;
      if (k < 0) continue;
      const r = recordAt(ix, await this.file<CardChunk>(chunkName(k)), e);
      if (!r || !holdsAddress(r, num, street)) continue;
      if (r.inside) return ring;
      if (!yard || r.area > yard[0]) yard = [r.area, ring];
    }
    return yard && yard[1];
  }

  open(ring: number, from: HTMLElement | null, t0 = performance.now()) {
    const s = this.host.now(), b = s.buildings as TiledData;
    if (from || !this.isOpen()) this.back = from;
    const first = buildingRings(b, ring)[0], at = b.moved ? b.moved.indexOf(first) : first;
    this.chosen = { ring: first, today: at, b };
    this.shown = '';
    document.dispatchEvent(new Event(PANEL_EVENT));
    this.host.hud.classList.add('bc-open');
    this.el.hidden = false;
    const c = this.chosen;
    void this.fill(t0).then(() => { if (this.chosen === c) this.uncover(); });
    this.el.focus({ preventScroll: true });
    this.host.repaint();
  }

  close() {
    if (!this.chosen) return;
    const inside = this.el.contains(document.activeElement);
    this.chosen = null; this.turn++; this.shown = ''; this.box = null;
    this.el.hidden = true; this.el.innerHTML = '';
    this.mark.innerHTML = '';
    this.host.hud.classList.remove('bc-open');
    if (inside && this.back?.isConnected) this.back.focus();
    this.back = null;
  }

  private file<T>(name: string): Promise<T> {
    let p = this.files.get(name) as Promise<T> | undefined;
    if (!p) {
      p = loadJson<T>(this.host.base, name);
      p.catch(() => this.files.delete(name));   // asked for again at the next click
      this.files.set(name, p);
    }
    return p;
  }

  private keyOf(c: Chosen, s: CardScene): string { return `${c.today}:${Math.floor(s.year)}`; }

  private async fill(t0 = performance.now()) {
    const c = this.chosen, s = this.host.now(), turn = ++this.turn;
    if (!c) return;
    if (!this.shown) this.draw(null, "Loading this building's record.");
    this.shown = this.keyOf(c, s);
    let text: CardText | null = null, problem = 'There is no record for this building.';
    try { text = await this.words(c, s); } catch (e) {
      console.warn(e);
      problem = "This building's record could not be loaded.";
    }
    if (turn !== this.turn || this.chosen !== c) return;
    this.draw(text, problem);
    if (c.parts) this.host.repaint();
    this.timing.card = performance.now() - t0;
  }

  private async words(c: Chosen, s: CardScene): Promise<CardText | null> {
    const ix = await this.file<CardIndex>('building_cards');
    // records made for another bundle would name the wrong buildings
    const check = (b: { count: number; vertices: number }) => {
      if (b.count !== s.today.count || b.vertices !== s.today.vertices) throw new Error('building cards: made for another buildings bundle (run `pipeline building-cards`)');
    };
    check(ix.bundle);
    const today = c.today;
    const lm = ix.landmark_rings.find(l => l[0] === today);
    if (lm) {
      c.parts = ix.landmark_rings.filter(l => l[1] === lm[1] && l[0] !== today).map(l => l[0]);
      return landmarkText(ix.landmarks[lm[1]]);
    }
    const k = chunkOf(ix, today);
    const chunk = k < 0 ? null : await this.file<CardChunk>(chunkName(k));
    const r = chunk && recordAt(ix, chunk, today);
    return r && todayText(ix, r);
  }

  private draw(t: CardText | null, other: string) {
    const c = this.chosen, photo = c ? streetPhoto(c.b, c.ring, this.host.now().origin) : '';
    const body = t ? `<h2 class="bc-title" id="bc-title">${esc(t.title)}</h2><div class="bc-sub">${esc(t.sub)}</div>`
      + `<dl>${t.rows.filter(r => r.text).map(r => `<dt>${esc(r.label)}</dt><dd>${esc(r.text)}</dd>`).join('')}</dl>`
      + (photo ? `<a class="bc-photo" href="${photo}" target="_blank" rel="noopener noreferrer">See a street photo (Google Street View)</a>` : '')
      + `<div class="bc-src">Source: ${linked(t.source)}</div>`
      + (this.host.report?.() ? '<button type="button" class="bc-wrong">Something wrong with this building?</button>' : '')
      : `<h2 class="bc-title" id="bc-title">This building</h2><div role="status">${esc(other)}</div>`;
    const onClose = document.activeElement?.classList.contains('bc-close');
    this.el.innerHTML = `${body}<button type="button" class="bc-close" aria-label="close this card" title="close (Escape)">×</button>`;
    if (onClose) this.el.querySelector<HTMLElement>('.bc-close')!.focus();
  }

  /** Move the view so that the card does not cover the building: up on a narrow screen, right on a wide one. */
  private uncover() {
    this.host.repaint();
    if (!this.box) return;
    const c = this.el.getBoundingClientRect(), [x0, y0, x1, y1] = this.box, gap = 24;
    if (x0 > c.right || x1 < c.left || y0 > c.bottom || y1 < c.top) return;
    const px = (x0 + x1) / 2, py = (y0 + y1) / 2, W = this.host.hud.getBoundingClientRect().width, narrow = c.width > W * 0.6;
    const tx = narrow ? px : Math.min(W * 0.8, c.right + gap + (x1 - x0) / 2);
    const ty = narrow ? Math.max(60, c.top - gap - (y1 - y0) / 2) : py;
    const s = this.host.now(), vp = this.viewport(s), a = vp.unproject([px, py]), b = vp.unproject([tx, ty]);
    this.host.ease({ longitude: s.view.longitude + a[0] - b[0], latitude: s.view.latitude + a[1] - b[1] }, 500);
  }

  /** Called for each frame the page makes: does nothing while the card is closed. */
  frame() {
    const c = this.chosen;
    if (!c) return;
    const s = this.host.now(), b = s.buildings as TiledData;
    // the bundle was made again: the same building in it
    if (c.b !== b) {
      const at = c.today;
      if (at >= b.count) { this.close(); return; }
      c.ring = b.moved ? b.moved[at] : at; c.b = b;
    }
    if (!standing(b, c.ring, s.year)) { this.close(); return; }
    if (this.shown !== this.keyOf(c, s)) void this.fill();
    this.outline(b, s);
  }

  private outline(b: TiledData, s: CardScene) {
    const vp = this.viewport(s), to = this.place(s), c = this.chosen!, [i0, i1] = buildingRings(b, c.ring);
    const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array, H = b.arrays.height as Float32Array;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, fill = '', roof = '';
    const at = (v: number, z: number): string | null => {
      const p = vp.project([...to.lonLat(P[2 * v], P[2 * v + 1]), z]);
      if (!p.every(Number.isFinite) || p[2] > 1 || p[2] < -1) return null;   // behind the camera
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
      return `${p[0].toFixed(1)} ${p[1].toFixed(1)}`;
    };
    const rings = Array.from({ length: i1 - i0 }, (_, k) => i0 + k);
    for (const e of c.parts ?? []) {
      const i = b.moved ? b.moved[e] : e;
      if ((i < i0 || i >= i1) && standing(b, i, s.year)) rings.push(i);
    }
    for (const i of rings) {
      const base = ringBase(b, s.terrain, i), up: string[] = [], low: string[] = [];
      for (let v = si[i]; v < si[i + 1]; v++) { const a = at(v, base + H[i]), z = at(v, base); if (a && z) { up.push(a); low.push(z); } }
      if (up.length < 3) continue;
      const top = `M${up.join('L')}Z`;
      roof += top;
      fill += `<path d="${top}"/>`;
      for (let k = 1; k < up.length; k++) fill += `<path d="M${up[k - 1]}L${up[k]}L${low[k]}L${low[k - 1]}Z"/>`;
    }
    this.box = x1 > x0 ? [x0, y0, x1, y1] : null;
    this.mark.innerHTML = roof ? `<g fill="#f6c46a" stroke="#f6c46a" stroke-width="1" opacity=".34">${fill}</g>`
      + `<path d="${roof}" fill="none" stroke="#0a0e12" stroke-opacity=".55" stroke-width="4.5" stroke-linejoin="round"/>`
      + `<path d="${roof}" fill="none" stroke="#f6c46a" stroke-width="2.2" stroke-linejoin="round"/>` : '';
  }
}
