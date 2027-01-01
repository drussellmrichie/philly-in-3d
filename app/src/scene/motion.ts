/**
 * Lighter frames while the camera moves, on the interactive page only (reports/jitter.md, "Lighter while moving").
 *
 * The page is limited by the vertices it submits (reports/jitter.md). The drop shadows and the contact shading each
 * draw the buildings once more, and in a moving frame they are the passes that matter least: the eye follows the
 * buildings, not the shade at their feet. So while the camera moves (a drag, a zoom, or a fly-in), those passes fade out and are not drawn; once the camera has been still for MOTION_SETTLE_MS
 * they fade back in. The year changing does not count as motion: with the clock playing and the camera still, every
 * pass is drawn.
 *
 * Nothing is rebuilt on a switch: the tile layers read the strength at draw time (live.ts tileFrame.passFade), and a
 * pass at strength 0 skips its draw. While a pass is faded, the far shade stands in for it (palette.ts farShade), as
 * it does below the pass's zoom. A render never takes this path, so a still does not change.
 */

/** The passes that fade while the camera moves, by tile kind (layers.ts). # heuristic: the two that draw the buildings
 *  again (reports/jitter.md has the measured cost of each); the roofs are a few per cent of the vertices and are part
 *  of each building's form, so they stay. */
export const MOTION_PASSES = ['shadows', 'contact-shade'] as const;
export type MotionPass = typeof MOTION_PASSES[number];
/** The camera still this long before the passes come back (ms). # heuristic: longer than the gap between two mouse
 *  moves of a slow drag, short enough that the shade is back by the time the eye settles. */
export const MOTION_SETTLE_MS = 350;
/** Fade out and in (ms). # heuristic: a few frames, so the shade does not pop. */
export const MOTION_FADE_OUT_MS = 150;
export const MOTION_FADE_IN_MS = 300;
/** Screen motion under this counts as still (CSS px per second, at the 1920 px layout). # heuristic: well under what a
 *  viewer reads as movement. */
export const MOTION_STILL_PX_S = 4;
/** While the camera moves, the page draws at this share of its device pixel ratio in each direction (so 0.8 is 64% of
 *  the pixels; on a 125% screen it is one pixel per CSS pixel); full sharpness is back when the camera settles.
 *  # heuristic: the frame split's half-size arm (reports/frame_split.md) shows the page's cost goes with its pixels. */
export const MOVING_PIXEL_SCALE = 0.8;

export interface MotionView { longitude: number; latitude: number; zoom: number; pitch: number; bearing: number }

/** How far the picture moves between two views, roughly, in CSS px: the shift of the point at the centre, plus the
 *  zoom, the turn, and the tilt, each as the movement it causes at the frame's edge. */
export function viewShiftPx(a: MotionView, b: MotionView, size: [number, number]): number {
  const lat = (a.latitude * Math.PI) / 180;
  const mPerPx = (40075016.7 * Math.cos(lat)) / (512 * 2 ** a.zoom);
  const dx = ((b.longitude - a.longitude) * 111_319.49 * Math.cos(lat)) / mPerPx;
  const dy = ((b.latitude - a.latitude) * 111_319.49) / mPerPx;
  const half = Math.max(size[0], size[1]) / 2;
  const turn = Math.abs(((((b.bearing - a.bearing) % 360) + 540) % 360) - 180) * (Math.PI / 180);
  return Math.hypot(dx, dy) + Math.abs(b.zoom - a.zoom) * Math.LN2 * half + turn * half + Math.abs(b.pitch - a.pitch) * (Math.PI / 180) * half;
}

/** Each frame's strength of the passes (1 drawn, 0 skipped), from the camera's motion. */
export class MotionLite {
  /** The strength the passes are drawn at, 0 to 1. */
  fade = 1;
  private last: MotionView | null = null;
  private lastAt = 0;
  private stillSince = -Infinity;
  private moving = false;
  /** `fadeOutMs`: the fade out (ms), for trials of a shorter one (`?motionfade=`). */
  constructor(private readonly on: boolean, public fadeOutMs = MOTION_FADE_OUT_MS) {}

  /** Read the camera at time `now` (ms). Returns whether the strength changed, so the frame must be drawn again. */
  update(now: number, view: MotionView, size: [number, number]): boolean {
    if (!this.on) return false;
    const prev = this.last, dt = Math.max(1, now - this.lastAt);
    this.last = { longitude: view.longitude, latitude: view.latitude, zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
    const step = Math.min(now - this.lastAt, 100);   // a long gap (a frame of seconds) does not jump a fade
    this.lastAt = now;
    if (!prev) return false;
    const pxS = (viewShiftPx(prev, view, size) * 1000) / dt;
    if (pxS > MOTION_STILL_PX_S) { this.moving = true; this.stillSince = now; }
    else if (this.moving && now - this.stillSince >= MOTION_SETTLE_MS) this.moving = false;
    const was = this.fade;
    this.fade = this.moving
      ? Math.max(0, this.fade - step / Math.max(1, this.fadeOutMs))
      : Math.min(1, this.fade + step / MOTION_FADE_IN_MS);
    return this.fade !== was;
  }

  /** Whether the camera is moving (or has not yet been still for MOTION_SETTLE_MS). */
  get isMoving(): boolean { return this.on && this.moving; }
  /** Whether a fade is under way (the page keeps drawing until it ends). */
  get fading(): boolean { return this.on && this.fade > 0 && this.fade < 1; }
}

/** The shares the page may draw at while the camera moves, with `?movescale=auto`: one lower each time the frames run over (reports/frame_rate_2.md).
 *  # heuristic: at the last, 42% of the pixels, the rows of houses still read while they move; the picture is sharp again as soon as the camera settles. */
export const MOVING_SCALES = [MOVING_PIXEL_SCALE, 0.72, 0.65] as const;
/** A run of this many frames in motion longer than MOVING_OVER_MS on average is over. # heuristic: under half a second, and just past the page's 33 ms.
 *  A frame is shown at a refresh, so on a screen whose two refreshes are longer than that (50 Hz: 40 ms) the bar is two refreshes and MOVING_OVER_SHARE more:
 *  frames that each take two refreshes are on time there. */
export const MOVING_RUN = 10, MOVING_OVER_MS = 35, MOVING_OVER_SHARE = 0.05;
/** A gap longer than this is a stall, not the drawing (ms). # heuristic */
export const MOVING_STALL_MS = 150;
/** After this long at a lower share, the next movement begins one step sharper, to see whether it holds (ms). # heuristic */
export const MOVING_RETRY_MS = 20_000;

/** The share of the pixels to draw while the camera moves, by the time between frames so far. It is kept from one movement to the next, so a slow view does
 *  not begin each one too sharp. */
export class MovingScale {
  private step = 0; private gaps: number[] = []; private last = -1; private was = false; private steppedAt = -Infinity;
  /** `fixed`: always this share. */
  constructor(public on: boolean, private readonly fixed = 0) {}
  get scale(): number { return !this.on ? MOVING_PIXEL_SCALE : this.fixed || MOVING_SCALES[this.step]; }
  /** A frame began at `now` (ms), the camera moving or not; `refresh`: the screen's refresh interval (ms). */
  frame(now: number, moving: boolean, refresh = 1000 / 60): void {
    if (!this.on || this.fixed) return;
    const gap = now - this.last; this.last = now;
    if (!moving) { this.was = false; this.gaps.length = 0; return; }
    if (!this.was) {
      this.was = true;
      if (this.step > 0 && now - this.steppedAt > MOVING_RETRY_MS) { this.step--; this.steppedAt = now; }
      return;
    }
    if (gap > MOVING_STALL_MS) { this.gaps.length = 0; return; }
    this.gaps.push(gap);
    if (this.gaps.length < MOVING_RUN) return;
    const mean = this.gaps.reduce((a, b) => a + b, 0) / this.gaps.length;
    this.gaps.length = 0;
    if (mean > Math.max(MOVING_OVER_MS, 2 * refresh * (1 + MOVING_OVER_SHARE)) && this.step < MOVING_SCALES.length - 1) { this.step++; this.steppedAt = now; }
  }
}
