/**
 * The resolution governor: the page draws at a lower pixel ratio while its frames cost more than the budget, and steps
 * back up once they have been cheap for a while (reports/frame_work.md, change 6; 14 December 2026). The
 * thresholds are Living Berlin's (`web/src/map/quality.ts` in serboba/living-berlin), applied to the page's own work
 * per drawn frame rather than to frame intervals, since the page's pacer (scene/pacing.ts) spaces frames at 33 ms
 * whenever it cannot hold 60, and an interval would then always read as slow.
 *
 * A frame's work is the main thread's time from making its layers to the end of deck.gl's draw, which holds the wait
 * for the GPU (reports/speed_split.md: the draw is the part that grows with what is drawn). Only frames drawn back to
 * back count: a gap over GOV_GAP_MS (the camera at rest, a stall) starts the count again.
 *
 * - Over GOV_SLOW_MS on average over the last GOV_SLOW_FOR_MS of drawing: one step down (GOV_STEP of the pixel ratio),
 *   down to GOV_MIN_RATIO.
 * - Under GOV_FAST_MS on average for GOV_FAST_FOR_MS of drawing: one step up, toward the device's ratio, but not to a
 *   ratio found too slow in the last GOV_CEILING_MS, so the page does not swing between two.
 *
 * Nothing in the scene changes but its sharpness: every feature, date, and position is drawn as before, with fewer
 * pixels. It is off in a render (`?render=1`) and in a scripted browser (navigator.webdriver: smoke, review, the
 * probes), so the stills and the checks' timings stay fixed; `?governor=1` turns it on in a scripted browser
 * (for measuring it), `?governor=0` turns it off.
 */

export const GOV_SLOW_MS = 24;           // # heuristic (Living Berlin): a mean frame cost over this is over budget
export const GOV_SLOW_FOR_MS = 3000;     // # heuristic (Living Berlin): ... for this long steps down
export const GOV_FAST_MS = 17.5;         // # heuristic (Living Berlin): a mean frame cost under this has headroom
export const GOV_FAST_FOR_MS = 20000;    // # heuristic (Living Berlin): ... for this long steps up
export const GOV_STEP = 0.25;            // # heuristic (Living Berlin): one step of the device pixel ratio
/** The lowest pixel ratio. # heuristic: Berlin stops at 1 on its 2x screens; a 1x laptop gets one step, to 0.75 (56% of
 *  the pixels), below which text-free 3D still reads but edges soften visibly. */
export const GOV_MIN_RATIO = 0.75;
export const GOV_GAP_MS = 400;           // # heuristic: a longer interval between drawn frames is a pause or a stall
export const GOV_START_MS = 4000;        // # heuristic: drawing ignored after the scene is whole (the warm-up's links)
export const GOV_CEILING_MS = 60000;     // # heuristic: how long a ratio found too slow stays out of reach

export class ResolutionGovernor {
  /** The pixel ratio to draw at; the device's own while nothing was stepped down. */
  ratio: number;
  private readonly device: number;
  private ceiling = Infinity;              // the lowest ratio found too slow, which a step up stays under
  private ceilingUntil = -Infinity;
  private samples: { t: number; cost: number }[] = [];
  private fastFrom = -1;                   // when the current run of cheap frames began (-1: none)
  private lastDraw = -Infinity;
  private ignoreUntil = Infinity;

  constructor(readonly on: boolean, deviceRatio: number, private readonly onChange: (ratio: number) => void) {
    this.device = deviceRatio;
    this.ratio = deviceRatio;
  }

  /** The scene is whole at `now` (ms): start watching after GOV_START_MS. */
  start(now: number): void { this.ignoreUntil = now + GOV_START_MS; }

  /** A frame was drawn at `now` (ms), its work `cost` ms. */
  frame(now: number, cost: number): void {
    const gap = now - this.lastDraw;
    this.lastDraw = now;
    if (!this.on || now < this.ignoreUntil) return;
    if (gap > GOV_GAP_MS) { this.samples = []; this.fastFrom = -1; return; }
    this.samples.push({ t: now, cost });
    while (this.samples.length && this.samples[0].t < now - GOV_SLOW_FOR_MS) this.samples.shift();
    const span = now - this.samples[0].t;
    const mean = this.samples.reduce((s, x) => s + x.cost, 0) / this.samples.length;
    if (span >= GOV_SLOW_FOR_MS * 0.95 && mean > GOV_SLOW_MS) {
      const next = Math.max(GOV_MIN_RATIO, this.ratio - GOV_STEP);
      this.ceiling = now < this.ceilingUntil ? Math.min(this.ceiling, this.ratio) : this.ratio;
      this.ceilingUntil = now + GOV_CEILING_MS;
      this.fastFrom = -1;
      if (next < this.ratio) this.set(next, now);
      return;
    }
    if (mean < GOV_FAST_MS && this.samples.length >= 2) {
      if (this.fastFrom < 0) this.fastFrom = now;
      const up = Math.min(this.device, this.ratio + GOV_STEP);
      if (now - this.fastFrom >= GOV_FAST_FOR_MS && up > this.ratio && (up < this.ceiling || now >= this.ceilingUntil)) { this.fastFrom = -1; this.set(up, now); }
    } else this.fastFrom = -1;
  }

  /** Debug: every step taken: when (ms) and to which ratio. */
  readonly steps: { t: number; ratio: number }[] = [];

  private set(ratio: number, now: number): void {
    this.steps.push({ t: Math.round(now), ratio });
    this.ratio = ratio;
    this.samples = [];
    // the frames right after a change pay for the new framebuffer, not the new ratio
    this.ignoreUntil = now + 1000;
    this.onChange(ratio);
  }
}
