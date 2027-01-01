/**
 * Lighter detail by frame rate, on the interactive page only (DESIGN.md 14). A render never takes this path, so
 * every still is drawn at full detail.
 *
 * Once the scene is whole, the page times the frames it draws (the clock playing, the camera moving): the longest wait
 * between two screen refreshes since the frame before (`tick`), since a slow frame holds back the next refresh. The time
 * between two draws is not that: under a mouse wheel the page draws once a notch, some 125 ms apart, and is idle between. If
 * the median of the last AUTO_WINDOW such waits is over AUTO_SLOW_MS, it steps down one level, waits AUTO_SETTLE_MS
 * of drawing for the change to take hold (a rebuild, a shader program linked), and measures again. It never steps back
 * up on its own: a level that helped would read as headroom and the page would swing between two. A small note says
 * what was turned down and offers full detail back; that choice is kept in the browser (localStorage) so a later visit
 * starts at full detail and does not step down again.
 *
 * The levels, cheapest look first (reports/jitter.md, docs/lod_plan.md for the costs):
 * 1. The page's moving state, held while still: no drop shadows or contact shading (each draws the buildings once
 *    more), the far band of simplified buildings from FAR_MOVING_M (scene/lod.ts; the band took 7 to 32 ms off a frame,
 *    lod_plan 12), and MOVING_PIXEL_SCALE of the pixels. The visitor already sees this whenever the camera moves.
 * 2. Fewer pixels: LOW_PIXEL_SCALE of the device pixel ratio. It takes hold at once, and the city keeps its windows,
 *    materials, and trees.
 * 3. What illustrative detail adds is left out (DESIGN.md 2 rule 8), last since it changes the city's look the most. The
 *    buildings keep their colors and roofs (`surfaces` in scene/layers.ts): making them again for the plain tones, as the
 *    HUD's switch does, stops a slow computer for over 2 s (reports/load_stalls.md).
 * Still slow at level 3, the note offers the flat look (`?look=0`, measured 54 ms), which reloads the page: its
 * layers are made with or without the look's shaders at load.
 *
 * `?detail=full` keeps full detail for the visit; `?detail=auto` forgets a kept choice and watches again; `?detail=0`..`3`
 * holds a level without watching (for measuring). A scripted browser (navigator.webdriver: the probes, smoke, review)
 * keeps full detail unless asked with `?detail=auto`, so the measurements of other changes stay comparable.
 */

export const AUTO_SLOW_MS = 50;      // # heuristic: a median interval over this (under 20 frames a second) is well over 33 ms
export const AUTO_WINDOW = 45;       // # heuristic: drawn intervals judged at once, a few seconds of play
export const AUTO_GAP_MS = 400;      // # heuristic: a longer interval is a pause or one stall (a program linking), not pace
export const AUTO_START_MS = 4000;   // # heuristic: drawing ignored after the scene is whole (the warm-up's links)
export const AUTO_SETTLE_MS = 2500;  // # heuristic: drawing ignored after a step, while it takes hold
export const LOW_PIXEL_SCALE = 0.6;  // # heuristic: level 2's share of the device pixel ratio (36% of the pixels)
export const MAX_LEVEL = 3;
const KEEP_KEY = 'timelapse.detail';

const LEVEL_TEXT = ['', 'shadows off', 'shadows off, fewer pixels', 'shadows, windows, trees, and small parts off, fewer pixels'];

export class AutoDetail {
  /** 0 full detail; 1 to MAX_LEVEL lighter (module docstring). */
  level = 0;
  /** Whether the page still measures and may step down. */
  watching: boolean;
  private intervals: number[] = [];
  private lastDraw = -Infinity;
  private lastTick = -Infinity;
  private wait = 0;                  // the longest wait between refreshes since the last draw (0: no refresh told)
  private ignoreUntil = Infinity;    // set by `start` once the scene is whole

  constructor(on: boolean, param: string | null, kept: string | null, private readonly onChange: (level: number) => void, scripted = false) {
    const forced = param && /^[0-3]$/.test(param) ? Number(param) : null;
    this.watching = on && forced === null && (param === 'auto' || (param !== 'full' && kept !== 'full' && !scripted));
    if (on && forced !== null) this.level = forced;
  }

  /** The scene is whole at `now` (ms): start measuring after AUTO_START_MS. */
  start(now: number): void { this.ignoreUntil = now + AUTO_START_MS; }

  /** A screen refresh at `now` (ms), whether or not the page draws in it. */
  tick(now: number): void { this.wait = Math.max(this.wait, now - this.lastTick); this.lastTick = now; }

  /** A frame was drawn at `now` (ms). Returns whether the level changed. `most`: the level not to go past for now. */
  drew(now: number, hidden = false, most = MAX_LEVEL): boolean {
    const iv = now - this.lastDraw;
    this.lastDraw = now;
    const cost = this.wait > 0 && this.wait < iv ? this.wait : iv;
    this.wait = 0;
    if (this.level >= most && most < MAX_LEVEL) { this.intervals = []; return false; }
    if (!this.watching || hidden || now < this.ignoreUntil || iv >= AUTO_GAP_MS) return false;
    this.intervals.push(cost);
    if (this.intervals.length > AUTO_WINDOW) this.intervals.shift();
    if (this.intervals.length < AUTO_WINDOW || median(this.intervals) <= AUTO_SLOW_MS) return false;
    this.intervals = [];
    if (this.level >= MAX_LEVEL) { this.watching = false; this.slowAtLast = true; this.onChange(this.level); return false; }
    this.level++;
    this.ignoreUntil = now + AUTO_SETTLE_MS;
    this.onChange(this.level);
    return true;
  }

  /** Still slow at the last level: the note offers the flat look. */
  slowAtLast = false;

  /** Back to full detail for good (the note's button). */
  full(): void {
    this.level = 0; this.watching = false; this.slowAtLast = false;
    this.onChange(0);
  }

  /** The drop shadows' and contact shading's strength, given the motion fade (scene/motion.ts). */
  passFade(motionFade: number): number { return this.level >= 1 ? 0 : motionFade; }
  /** The far band's stillness (scene/lod.ts `still`), given the motion fade. */
  lodStill(motionFade: number): number { return this.level >= 1 ? 0 : motionFade; }
  /** The share of the device pixel ratio to draw at (1 full), given whether the camera moves and the moving scale. */
  pixelScale(moving: boolean, movingScale: number): number {
    if (this.level >= 2) return LOW_PIXEL_SCALE;
    return moving || this.level >= 1 ? movingScale : 1;
  }
  /** What the note says is turned down. */
  get text(): string { return LEVEL_TEXT[this.level] ?? ''; }
}

function median(a: number[]): number { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; }

/** The kept choice, if the browser keeps one. */
export function keptChoice(): string | null {
  try { return localStorage.getItem(KEEP_KEY); } catch { return null; }
}
function keep(v: string | null): void {
  try { if (v) localStorage.setItem(KEEP_KEY, v); else localStorage.removeItem(KEEP_KEY); } catch { /* private mode */ }
}

/** The note: what was turned down, a button for full detail, and at the last level a link to the flat look. Its own
 *  element, so the HUD is left as it is. */
export function detailNote(d: AutoDetail, onFull: () => void): (level: number) => void {
  let el: HTMLDivElement | null = null, shut = 0;   // `shut`: the level the visitor closed the note at
  return () => {
    if (d.level > 0 && d.level <= shut) return;
    if (!el) {
      el = document.createElement('div');
      el.id = 'detail-note';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:calc(50% - 170px);bottom:60px;z-index:20;max-width:340px;padding:8px 10px;'
        + 'font:12px/1.4 system-ui,sans-serif;color:#eee;background:rgba(20,22,26,0.85);border-radius:4px;';
      document.body.appendChild(el);
    }
    if (d.level === 0) { el.remove(); el = null; shut = 0; return; }
    el.textContent = `This device draws the scene slowly, so the page turned some detail down (${d.text}). `;
    const full = document.createElement('button');
    full.textContent = 'Full detail';
    full.style.cssText = 'margin-left:4px;font:inherit;cursor:pointer;';
    full.addEventListener('click', () => { keep('full'); d.full(); onFull(); });
    el.appendChild(full);
    const ok = document.createElement('button');
    ok.textContent = 'OK';
    ok.title = 'close this note and keep the lighter detail';
    ok.style.cssText = full.style.cssText;
    ok.addEventListener('click', () => { shut = d.level; el?.remove(); el = null; });
    el.appendChild(ok);
    if (d.slowAtLast) {
      const flat = document.createElement('a');
      const u = new URL(location.href);
      u.searchParams.set('look', '0');
      flat.href = u.href;
      flat.textContent = 'Flat look (reloads, faster)';
      flat.style.cssText = 'display:block;margin-top:4px;color:#9cf;';
      el.appendChild(flat);
    }
  };
}

/** `?detail=auto` forgets a kept choice, so later visits watch again. */
export function forgetChoiceIf(param: string | null): void {
  if (param === 'auto') keep(null);
}
