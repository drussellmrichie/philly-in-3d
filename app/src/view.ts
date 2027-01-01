
/** The camera's view, and the view the page opens on. */
export interface ViewState { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number; maxPitch?: number; maxZoom?: number; position?: number[]; farZ?: number }

/** How far a visitor may tilt, in degrees from straight down: far enough on the page with today's city to see the sky
 *  over the towers. deck.gl's own limit is 60. */
export const MAX_PITCH = 75;
/** The most tilt a link may name from afar, on either page: a link shared from one opens the same on the other. Close to the ground it
 *  may name more (look_up.ts). */
export const LINK_PITCH = 75;

/** How close a visitor may come: the camera then stands 19 m from what it looks at on a page 900 CSS px high, and 5 m over the
 *  street when tilted all the way. deck.gl's own limit is 20, four times as far. */
export const MAX_ZOOM = 22;

/** What keeps a close camera clear of the ground and the roofs under it (m), and out of walls beside it. # heuristic: eye height, and a
 *  little more than the grid of roofs (scene/label_sight.ts) can be out by */
const OVER_GROUND_M = 1.7, OVER_ROOF_M = 3, WALL_M = 1.5;
/** A camera higher than this over its target's ground is over every roof, and is not looked after. # heuristic: the tallest tower is 342 m */
const TALLEST_M = 400;
/** How fast the camera climbs over a building in its way, and comes back down (ms, time constants). # heuristic */
const CLIMB_MS = 90, SINK_MS = 350;
/** How far is drawn (m) in a close view, where deck.gl would stop ten camera distances out (190 m at MAX_ZOOM). # heuristic: the skyline from any
 *  neighbourhood */
const FAR_M = 9000;

/** The metres from the camera to its target: 1.5 frame heights (deck.gl's MapView). */
export function eyeDistance(v: { latitude: number; zoom: number }, frameHeight: number): number {
  return (1.5 * frameHeight * 40_075_016.7 * Math.cos((v.latitude * Math.PI) / 180)) / (512 * 2 ** v.zoom);
}

/** The radius the target's ground is averaged over: `wide` from afar, so the camera does not bob over each kerb, down to the ground close
 *  by from zoom 18 in, where a mean over the neighbourhood could put the camera under a slope. */
export function groundRadius(zoom: number, wide: number): number { return wide * Math.min(1, 2 ** (18 - zoom)); }

/** The mean ground over a square of 25 points within `r` metres of the target, to 0.1 m: terrain.ts cameraGround with a radius of one's own. */
export function meanGround(ground: (dx: number, dy: number) => number, r: number): number {
  let s = 0;
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) s += ground((i * r) / 2, (j * r) / 2);
  return Math.round((s / 25) * 10) / 10;
}

/** Keeps the page's camera out of the ground and the buildings: how far the view's target is lifted, eased from frame to frame. */
export class CameraFloor {
  private lift = 0;
  private at = 0;
  /** Whether the camera is still climbing or sinking, so the page makes another frame. */
  moving = false;

  /** The lift (m) for a view whose target stands at `z`. `ground` and `roof` are read at the camera's place, in metres east and north of
   *  the target; `cut`: at once, with no easing (a view set by a link or a script). */
  step(v: ViewState, z: number, frameHeight: number, now: number, cut: boolean, ground: (dx: number, dy: number) => number, roof: (dx: number, dy: number, r: number) => number): number {
    const d = eyeDistance(v, frameHeight), p = (v.pitch * Math.PI) / 180, b = (v.bearing * Math.PI) / 180, up = d * Math.cos(p);
    let want = 0;
    if (up < TALLEST_M) {
      const back = -d * Math.sin(p), dx = back * Math.sin(b), dy = back * Math.cos(b);
      want = Math.max(0, ground(dx, dy) + OVER_GROUND_M - z - up, roof(dx, dy, WALL_M) + OVER_ROOF_M - z - up);
    }
    const dt = Math.min(100, now - this.at);
    this.at = now;
    this.lift = cut ? want : this.lift + (want - this.lift) * (1 - Math.exp(-dt / (want > this.lift ? CLIMB_MS : SINK_MS)));
    this.moving = Math.abs(want - this.lift) > 0.05;
    if (!this.moving) this.lift = want;
    return this.lift;
  }
}

/** deck.gl's far limit for a close view, in its own unit (1.5 is the distance to the target), or undefined to leave it as it is. */
export function farOf(v: { latitude: number; zoom: number; pitch: number }, z: number, frameHeight: number): number | undefined {
  const d = eyeDistance(v, frameHeight);
  // never nearer than deck.gl's own, which counts the distance down to sea level
  return d * 10 < FAR_M ? 1.5 * Math.max(FAR_M / d, 10 * (1 + Math.max(0, z) / Math.max(0.2, Math.cos((v.pitch * Math.PI) / 180)) / d)) : undefined;
}

/** The home view: the whole city from over the Delaware's bend, looking west-north-west (DESIGN.md 9). The full page
 *  opens on it unless a link names a view, and a scripted render takes it unless the script sets a view. */
export const HOME_VIEW: ViewState = { longitude: -75.15, latitude: 39.995, zoom: 11.3, pitch: 46, bearing: -48 };

/** Where the page with today's city only opens (edition.ts): Center City's towers from the southwest, with the Schuylkill
 *  beside them, the Delaware behind, and the sky over them (the share picture's view, a little further out). Framed for a
 *  page 1600 CSS px wide; a narrower one stands further back, so the towers fit across it, down to a phone's 13.9. The
 *  title card's picture is the same view (render/title_picture.mjs). # heuristic, by eye */
export function skylineView(width: number): ViewState {
  const zoom = Math.max(13.9, 15.3 + Math.min(0, Math.log2(Math.max(1, width) / 1600)));
  return { longitude: -75.169, latitude: 39.952, zoom, pitch: 74, bearing: 40, maxPitch: MAX_PITCH };
}
