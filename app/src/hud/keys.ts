/**
 * The map by keyboard (DESIGN.md 11.3), as in most 3D games: W, A, S, and D move, and the arrow keys look round (turn and
 * tilt). Q lowers the camera and E raises it, over the same spot and looking the same way.
 * Shift makes W, A, S, and D move faster, and turns the up and down arrows into zooming in and out, so that both hands stay
 * where they are. A key held keeps going, and two held at once
 * add up, so the page moves the view itself on every frame; deck.gl takes one step per key press, and its glide is cut
 * short whenever the page sets the view (the ground's height under the camera). Zooming by + and - stays deck.gl's too.
 * The map also gets a name for a screen reader, and index.html gives it a ring when it is reached by Tab.
 */
import { tilt } from '../look_up';
import { eyeDistance } from '../view';

/** How fast a held key moves the map (CSS px a second at the picture's centre), turns it, and tilts it (degrees a second). # heuristic: a
 *  laptop's screen in about a second and a half, and a quarter turn in about as long */
export const PAN_PX_S = 620, TURN_DEG_S = 60, TILT_DEG_S = 32;
/** How many times as fast W, A, S, and D move with Shift: as in the sibling Passyunk, Reed, and 10th map. # heuristic */
export const FAST = 3;
/** How fast Shift with the up or down arrow zooms (levels a second; a level is twice as close). # heuristic */
export const ZOOM_S = 1.5;
/** How fast Q and E change the camera's height: this share of it a second, and of `RISE_LEAST_M` nearer the ground. # heuristic */
export const RISE_S = 1.4, RISE_LEAST_M = 10;
/** Q stops at eye height over the ground looked at, and E where the whole city is in view (m). # heuristic */
export const EYE_M = 1.7, CEILING_M = 20_000;
/** A tap counts as a key held this long (ms), so that it moves the map by a step the eye can follow. # heuristic */
export const TAP_MS = 140;
/** How fast the movement picks up and dies away (ms, time constant). # heuristic: soft at both ends, with no drift */
export const EASE_MS = 70;
/** The longest frame a move is worked out over (ms): after a stall the map goes on from where it was, and does not jump. # heuristic */
export const MAX_STEP_MS = 100;
const M_PER_DEG = 111_320;

export interface KeyView { longitude: number; latitude: number; zoom: number; pitch?: number; bearing?: number; maxPitch?: number; minZoom?: number; maxZoom?: number; /** The map's height on the page (CSS px). */ height?: number }
/** Right and ahead (pan), clockwise (turn), up to the horizon (tilt), closer (zoom), and higher (rise), each from -1 to 1; `right` and `ahead` to `FAST` with Shift. */
export interface Push { right: number; ahead: number; turn: number; tilt: number; zoom: number; rise: number }
const STILL: Push = { right: 0, ahead: 0, turn: 0, tilt: 0, zoom: 0, rise: 0 };

/** Each key by its place on the keyboard (`KeyboardEvent.code`), so that W, A, S, and D sit together on every layout. */
const MOVE: Record<string, [number, number]> = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0] };
const LOOK: Record<string, [number, number]> = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const RISE: Record<string, number> = { KeyQ: -1, KeyE: 1 };
export const isMapKey = (code: string): boolean => code in MOVE || code in LOOK || code in RISE;

/** What the keys held down ask for together; opposite keys cancel, and a diagonal is no faster than a straight line. */
export function pushOf(held: Iterable<string>, shift: boolean): Push {
  let right = 0, ahead = 0, turn = 0, tilt = 0, zoom = 0, rise = 0;
  for (const k of held) {
    const m = MOVE[k], l = LOOK[k];
    if (m) { right += m[0]; ahead += m[1]; }
    rise += RISE[k] ?? 0;
    if (l) { turn += l[0]; if (shift) zoom += l[1]; else tilt += l[1]; }
  }
  const unit = (v: number) => Math.max(-1, Math.min(1, v));
  right = unit(right); ahead = unit(ahead);
  const n = Math.max(1, Math.hypot(right, ahead)) / (shift ? FAST : 1);
  return { right: right / n, ahead: ahead / n, turn: unit(turn), tilt: unit(tilt), zoom: unit(zoom), rise: unit(rise) };
}

/** The view from a camera `rise` (-1 to 1) higher or lower after `s` seconds. The page's view is a point on the ground and a distance from
 *  it, so the two change together: the camera stays over its spot and keeps its tilt. One that looks up from the street (look_up.ts) tips
 *  down as it rises, at the same distance, to the most the page allows from afar, and then goes on up. */
export function raised<V extends KeyView>(v: V, rise: number, s: number): V {
  const rad = Math.PI / 180, tip = v.pitch ?? 0, far = eyeDistance(v, v.height ?? 900), h = far * Math.cos(tip * rad);
  const want = h + rise * Math.max(RISE_LEAST_M, Math.abs(h)) * RISE_S * s;
  const to = rise > 0 ? Math.min(want, Math.max(h, CEILING_M)) : Math.max(want, Math.min(h, EYE_M));
  if (to === h) return v;
  const pitch = rise > 0 && tip > tilt.base ? Math.max(tilt.base, Math.acos(Math.min(1, to / far)) / rad) : tip;
  const zoom = Math.max(Math.min(v.zoom, v.minZoom ?? 0), Math.min(Math.max(v.zoom, v.maxZoom ?? 20), v.zoom - Math.log2(to / Math.cos(pitch * rad) / far)));
  const ahead = far * 2 ** (v.zoom - zoom) * Math.sin(pitch * rad) - far * Math.sin(tip * rad), b = (v.bearing ?? 0) * rad;
  return { ...v, zoom, pitch, latitude: v.latitude + ahead * Math.cos(b) / M_PER_DEG, longitude: v.longitude + ahead * Math.sin(b) / (M_PER_DEG * Math.cos(v.latitude * rad)) };
}

/** The view after `ms` of a push: ahead is away from the viewer, whatever way the view is turned. */
export function pushed(v: KeyView, p: Push, ms: number): { longitude: number; latitude: number; bearing: number; pitch: number; zoom: number } {
  const cos = Math.cos((v.latitude * Math.PI) / 180), b = ((v.bearing ?? 0) * Math.PI) / 180, s = ms / 1000;
  const m = (PAN_PX_S * s * 40_075_016.7 * cos) / (512 * 2 ** v.zoom);
  const east = (p.right * Math.cos(b) + p.ahead * Math.sin(b)) * m, north = (p.ahead * Math.cos(b) - p.right * Math.sin(b)) * m;
  const to = {
    longitude: v.longitude + east / (M_PER_DEG * cos), latitude: v.latitude + north / M_PER_DEG,
    bearing: ((((v.bearing ?? 0) + p.turn * TURN_DEG_S * s) % 360) + 540) % 360 - 180,
    pitch: Math.max(0, Math.min(v.maxPitch ?? 60, (v.pitch ?? 0) + p.tilt * TILT_DEG_S * s)),
    zoom: p.zoom ? Math.max(Math.min(v.zoom, v.minZoom ?? 0), Math.min(Math.max(v.zoom, v.maxZoom ?? 20), v.zoom + p.zoom * ZOOM_S * s)) : v.zoom,
  };
  if (!p.rise) return to;
  const { longitude, latitude, bearing, pitch, zoom } = raised({ ...v, ...to }, p.rise, s);
  return { longitude, latitude, bearing, pitch, zoom };
}

/** Somewhere a letter is typed, or an arrow already means something (a list, a slider, a set of choices). */
export function takesKey(el: Element | null, code: string): boolean {
  if (!el) return false;
  if (el.matches('textarea, select, [contenteditable=""], [contenteditable=true], input:not([type=checkbox], [type=button])')) return true;
  return code in LOOK && !el.matches('body, canvas');
}

export class MapKeys {
  private held = new Map<string, { from: number; until: number }>();   // `until`: Infinity while the key is down
  private shift = false;
  private now: Push = { ...STILL };
  private last = 0;

  /** `free`: whether the map may move now. `began`: a movement by key begins. */
  constructor(private map: HTMLElement, private free: () => boolean, private began: () => void) {
    const name = () => {
      const c = map.querySelector('canvas');
      if (!c) return false;
      c.setAttribute('role', 'application');
      c.setAttribute('aria-label', 'Open Philly, a map of Philadelphia in 3D. W, A, S, and D move it, Q and E lower and raise the camera, the arrow keys turn and tilt it, and plus and minus zoom. Shift with W, A, S, and D moves it faster, and Shift with the up and down arrows zooms.');
      return true;
    };
    if (!name()) { const seen = new MutationObserver(() => { if (name()) seen.disconnect(); }); seen.observe(map, { childList: true, subtree: true }); }
    // from anywhere on the page, so that a click on a button or a card does not take the keys away; before deck.gl, which listens on the canvas
    addEventListener('keydown', e => {
      this.shift = e.shiftKey;
      if (!isMapKey(e.code) || e.ctrlKey || e.metaKey || e.altKey || map.hasAttribute('inert') || takesKey(e.target instanceof Element ? e.target : null, e.code)) return;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat || !this.free()) return;
      if (!this.moving) { this.last = performance.now(); this.began(); }
      this.held.set(e.code, { from: performance.now(), until: Infinity });
    }, true);
    addEventListener('keyup', e => {
      this.shift = e.shiftKey;
      const k = this.held.get(e.code);
      if (k) k.until = Math.max(performance.now(), k.from + TAP_MS);
      if (e.key === 'Meta') this.letGo();   // macOS sends no keyup for a key let go while Command is down
    }, true);
    addEventListener('blur', () => this.letGo());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.letGo(); });
  }

  get moving(): boolean { const p = this.now; return this.held.size > 0 || !!(p.right || p.ahead || p.turn || p.tilt || p.zoom || p.rise); }
  letGo(): void { this.held.clear(); }

  /** The view after this frame, or null when no key moves it. Called once a frame. */
  step(now: number, view: KeyView): ReturnType<typeof pushed> | null {
    if (!this.moving) return null;
    for (const [k, h] of this.held) if (now >= h.until) this.held.delete(k);
    if (!this.free()) { this.held.clear(); this.now = { ...STILL }; return null; }
    const ms = Math.max(0, Math.min(MAX_STEP_MS, now - this.last)), to = pushOf(this.held.keys(), this.shift), u = 1 - Math.exp(-ms / EASE_MS);
    this.last = now;
    for (const k of ['right', 'ahead', 'turn', 'tilt', 'zoom', 'rise'] as const) {
      this.now[k] += (to[k] - this.now[k]) * u;
      if (!to[k] && Math.abs(this.now[k]) < 0.02) this.now[k] = 0;
    }
    return pushed(view, this.now, ms);
  }
}
