/**
 * The hosted site's terrain file in the entropy coder of entropy.ts (terrain.json's `packed`; app/tools/pack_site.ts): the same
 * heights as pipeline/terrain_pack.py's file, in chunks that are decoded and handed to the graphics card while the rest is on its way.
 *
 *   chunk 0: the coarse grid;  then one chunk per STRIP rows from the south: the detail tiles of those rows, then their G values.
 *
 * A height is coded as its distance from a guess made of the cells around it, in a context of how rough the ground just was:
 * on a street the distance is nearly always 0 or 1, on a wooded slope it is anything. G (the dated changes; nearly all
 * zeros) is coded as runs of cells that repeat the row below.
 */
import type { Coder } from './entropy';

/** Rows a chunk: a whole number of detail tiles (64) and of the strips terrain_data.ts hands on. */
export const STRIP = 256;
const ROUGH = 14, C_COARSE = ROUGH, C_FIRST = 2 * ROUGH, C_RUN = C_FIRST + 1, C_G = C_RUN + 1;
/** The context of a sum of four differences among the cells around. */
const LEVEL = new Uint8Array(1024);
for (let i = 0, c = 0; i < 1024; i++) { while (c < ROUGH - 1 && i > [1, 2, 3, 4, 5, 6, 8, 10, 13, 18, 26, 40, 70][c]) c++; LEVEL[i] = c; }

/** Walks a w by h block in reading order, over the cells `used` marks (all without it; the others take the value below them); `each(ctx, guess)` answers with the value, which goes into `out`. */
function walk(w: number, h: number, base: number, out: Int32Array, each: (ctx: number, guess: number) => number, used?: Uint8Array): void {
  for (let r = 0, i = 0; r < h; r++) for (let c = 0; c < w; c++, i++) {
    if (used && !used[i]) { out[i] = r ? out[i - w] : c ? out[i - 1] : 0; continue; }
    if (r === 0 || c === 0) { const g = r ? out[i - w] : c ? out[i - 1] : 0; out[i] = g + each(r || c ? base + 5 : C_FIRST, g); continue; }
    const W = out[i - 1], N = out[i - w], NW = out[i - w - 1], NE = c + 1 < w ? out[i - w + 1] : N, WW = c > 1 ? out[i - 2] : W;
    const a = W - NW, b = N - NW, d = NE - N, e = W - WW;
    let k = (a < 0 ? -a : a) + (b < 0 ? -b : b) + (d < 0 ? -d : d) + (e < 0 ? -e : e);
    if (k > 1023) k = 1023;
    const g = (3 * W + 2 * N - 2 * NW + NE + 2) >> 2;
    out[i] = g + each(base + LEVEL[k], g);
  }
}
export function writeBlock(p: Coder, q: Int32Array, w: number, h: number): void {
  let i = 0;
  walk(w, h, 0, new Int32Array(w * h), (ctx, g) => p.signed(ctx, q[i++] - g));
}
export function readBlock(p: Coder, out: Int32Array, w: number, h: number): void { walk(w, h, 0, out, ctx => p.signed(ctx, 0)); }

/** The coarse grid, without the cells that only lie under detail tiles, which nothing reads. `q` is the grid to write; without it, it is read. */
export function codeCoarse(p: Coder, out: Int32Array, w: number, h: number, used: Uint8Array, q?: Int32Array): void {
  // the value at i less its guess: `at` follows the walk over the used cells
  let at = -1;
  walk(w, h, C_COARSE, out, (ctx, g) => { do at++; while (!used[at]); return p.signed(ctx, q ? q[at] - g : 0); }, used);
}
/** The cells of a coarse grid (w by h, each `k` cells a side) that the tiles without detail (`T` cells a side) read, bilinear at cells' centres. */
export function coarseUsed(w: number, h: number, k: number, T: number, ntx: number, has: Uint8Array): Uint8Array {
  const used = new Uint8Array(w * h), low = (c: number) => Math.max(0, Math.floor((c + 0.5) / k - 0.5));
  for (let t = 0; t < has.length; t++) if (!has[t]) {
    const r0 = Math.floor(t / ntx) * T, c0 = (t % ntx) * T;
    for (let r = low(r0), r1 = Math.min(h - 1, low(r0 + T - 1) + 1); r <= r1; r++) used.fill(1, r * w + low(c0), r * w + Math.min(w, low(c0 + T - 1) + 2));
  }
  return used;
}

/** G of `rows` rows (`g`, nx wide): how many cells repeat the row below them, then a cell that does not, less the one before it. */
export function writeDates(p: Coder, g: Uint16Array, nx: number, rows: number): void {
  let run = 0;
  for (let i = 0; i < nx * rows; i++) {
    if (g[i] === (i < nx ? 0 : g[i - nx])) { run++; continue; }
    p.whole(C_RUN, run); p.signed(C_G, g[i] - (i % nx ? g[i - 1] : 0)); run = 0;
  }
  p.whole(C_RUN, run);
}
/** ... into every second value of `rg` from the second. */
export function readDates(p: Coder, rg: Uint16Array, nx: number, rows: number): void {
  const n = nx * rows;
  for (let i = 0; i < n;) {
    let run = p.whole(C_RUN, 0);
    for (; run > 0; run--, i++) if (i >= nx) { const v = rg[(i - nx) * 2 + 1]; if (v) rg[i * 2 + 1] = v; }
    if (i < n) { rg[i * 2 + 1] = p.signed(C_G, 0) + (i % nx ? rg[i * 2 - 1] : 0); i++; if (i === n) p.whole(C_RUN, 0); }
  }
}
