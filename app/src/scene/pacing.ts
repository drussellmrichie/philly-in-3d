/**
 * Even frame pacing on the page (docs/lod_plan.md 13). A page that takes 35 to 40 ms a frame on a 60 Hz screen shows
 * its frames at an uneven 33 and 50 ms. When the page cannot hold 60 frames a second it draws at a steady 30 instead:
 * deck.gl's redraw is let through only on every other screen refresh. A render never takes this path.
 *
 * The rule (# heuristic, parameters below). Only frames drawn back to back count (a gap over PACE_GAP_MS, the camera
 * at rest, starts the count again).
 * - Uncapped, the page caps once the mean interval between its last PACE_WINDOW drawn frames is over PACE_CAP_MS:
 *   it is missing refreshes.
 * - Capped, it skips the refresh after each drawn frame. If that refresh comes on time, the frame's work was done
 *   within one refresh; the page uncaps once the median time from a drawn frame to the next refresh, over the last
 *   PACE_WINDOW drawn frames, is under PACE_FREE_MS.
 * `?pace=0` never caps, `?pace=30` always caps (for measuring), `?pace=auto` (the default) follows the rule.
 */
export const PACE_WINDOW = 20;        // drawn frames the rule looks back over. # heuristic: a third of a second at 60
export const PACE_CAP_MS = 22;        // # heuristic: a mean interval over this misses refreshes (60 Hz is 16.7 ms)
export const PACE_FREE_MS = 20;       // # heuristic: a refresh this soon after a drawn frame came on time
export const PACE_GAP_MS = 120;       // # heuristic: a longer interval is a pause (the camera at rest), not a slow frame
/** Capped, a frame is drawn once this long has passed since the last (ms): more than one refresh at 60 Hz, less than
 *  two, so the timing's own jitter does not skip a second refresh. */
export const PACE_MIN_INTERVAL_MS = 25;

export type PaceMode = 'off' | 'auto' | '30';

/** The screen's refresh interval, measured (ms). Only a wait that follows a refresh the page did not draw in counts, since a drawn frame can hold the next
 *  refresh back by one or more; of the last REFRESH_WINDOW such waits it is the lower quartile. 60 Hz until REFRESH_MIN are in. # heuristic */
export const REFRESH_WINDOW = 120, REFRESH_MIN = 30;
export class RefreshMeter {
  ms = 1000 / 60;
  private last = -1; private idle = false; private gaps: number[] = []; private n = 0;
  /** A refresh at `now` (ms); `drew`: the page drew in the refresh before it. */
  tick(now: number, drew: boolean): void {
    const g = now - this.last, count = this.idle; this.last = now; this.idle = !drew;
    if (!count || !(g > 2 && g < 60)) return;                       // the first, a pause, or two in one refresh
    this.gaps.push(g); if (this.gaps.length > REFRESH_WINDOW) this.gaps.shift();
    if (this.gaps.length < REFRESH_MIN || ++this.n % 10) return;
    const s = [...this.gaps].sort((a, b) => a - b);
    this.ms = s[s.length >> 2];
  }
}

export class FramePacer {
  capped: boolean;
  private lastDraw = -Infinity;
  private lastTick = -Infinity;
  private lastFrame = -Infinity;
  private lastDrawFrame = -Infinity;
  private drewLastTick = false;
  private intervals: number[] = [];
  private nextGaps: number[] = [];
  constructor(readonly mode: PaceMode) { this.capped = mode === '30'; }

  /** At each refresh (deck.gl's frame), at time `now` (ms): may the page draw now? `frame`: the refresh's own time where the caller has it. The hold
   *  goes by it: `now` is when the page's script began, and after a frame whose script outlasts one refresh the next refresh's script begins late,
   *  so by `now` that refresh looks a whole interval on and a capped page would draw in it (two frames one refresh apart, then a long one). The
   *  rule's own counts stay on `now`. */
  allow(now: number, frame = now): boolean {
    if (this.drewLastTick && this.mode !== 'off') {
      const g = now - this.lastTick;
      if (g < PACE_GAP_MS) this.push(this.nextGaps, g);
    }
    this.drewLastTick = false;
    this.lastTick = now; this.lastFrame = frame;
    if (!this.capped) return true;
    return frame - this.lastDrawFrame >= PACE_MIN_INTERVAL_MS;
  }

  /** The page drew at the refresh last passed to `allow`. The draw is dated by that refresh's start, not by when its
   *  draw calls ended (`_now`, kept for the caller's timing), or a draw that takes most of a refresh would make the
   *  next one look too soon and a capped page would skip two refreshes, not one. */
  drew(_now?: number): void {
    const now = this.lastTick;
    const iv = now - this.lastDraw;
    this.lastDraw = now; this.lastDrawFrame = this.lastFrame;
    this.drewLastTick = true;
    if (this.mode !== 'auto') return;
    if (iv >= PACE_GAP_MS) { this.intervals = []; this.nextGaps = []; return; }
    this.push(this.intervals, iv);
    if (!this.capped && this.intervals.length >= PACE_WINDOW && mean(this.intervals) > PACE_CAP_MS) {
      this.capped = true; this.intervals = []; this.nextGaps = [];
    } else if (this.capped && this.nextGaps.length >= PACE_WINDOW && median(this.nextGaps) < PACE_FREE_MS) {
      this.capped = false; this.intervals = []; this.nextGaps = [];
    }
  }

  private push(a: number[], v: number): void { a.push(v); if (a.length > PACE_WINDOW) a.shift(); }
}

const mean = (a: number[]) => a.reduce((x, v) => x + v, 0) / a.length;
function median(a: number[]): number { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

/** The page's main-thread time per frame, by part (ms), summed since the last `take` (render/jitter_probe.mjs and
 *  render/lod_flyin.mjs read it once a frame). `apply`: making the frame's layers (main.ts); `update`: deck.gl's update
 *  of its layers (the diff, attributes, the rings' bakes); `draw`: deck.gl's draw calls, as submitted; `draws`: how
 *  many draws deck.gl made; `kept`: layers handed back as the frame before's objects (scene/steady.ts). */
export const framePerf = { apply: 0, make: 0, terrain: 0, update: 0, draw: 0, draws: 0, kept: 0 };
export function takeFramePerf() {
  const o = { ...framePerf };
  framePerf.apply = framePerf.make = framePerf.terrain = framePerf.update = framePerf.draw = framePerf.draws = framePerf.kept = 0;
  return o;
}
