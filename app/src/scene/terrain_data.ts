/**
 * The terrain file (pipeline/terrain.py `export`), decoded into the RG16 grid the shaders read (scene/terrain.ts).
 *
 * terrain.bin is zlib-deflated. Inside: n = nx * ny int16 residuals of today's height in `step_m` steps, row 0 the
 * south edge, each the difference from the planar prediction left + below - below-left (the first row and column
 * predict from their one neighbour); then n uint16 G values as the texture takes them.
 *
 * The hosted site's copy (format `planar-detail-zlib`, `detail` in terrain.json; pipeline/terrain_pack.py) keeps every
 * cell only in the tiles near the county and draws the rest bilinear from a coarser grid (`decodeTerrainDetail`).
 */

import { askFile } from '../scene_files';
import { letGo } from '../let_go';
import { PackStream, PackWriter } from '../entropy';
import { codeCoarse, coarseUsed, readBlock, readDates, STRIP, writeBlock, writeDates } from '../terrain_pack';

/** The site's detail tiles (pipeline/terrain_pack.py): tile and coarse grid sizes in cells, and the detail tiles as
 *  runs [first, count, ...] in row-major tile order. */
export interface TerrainDetail { tile: number; coarse: number; ntx: number; nty: number; runs: number[] }
export interface TerrainMeta { x0: number; y0: number; nx: number; ny: number; cell_m: number; file: string; format: string; step_m: number; detail?: TerrainDetail;
  /** The same cells in the entropy coder (terrain_pack.ts), where the site has them. */ packed?: string }

/** Cells a side of a block of the cut mask (cutMask). # heuristic: 16 cells (80 m) keeps the mask small enough to stay
 *  in the GPU's cache when every pixel of a wide view reads it, and still marks most blocks as having no cut. */
export const CUT_BLOCK = 16;

/** For each block of CUT_BLOCK by CUT_BLOCK cells, the earliest year code (G >> 7) of a dated cut among its cells and the
 *  one row and column past its far edges, 0 where there is none: the cells a bilinear read at any point of the block
 *  can touch (terrain.ts tg_cut reads cells c and c + 1). An area overlay's fragment reads it once and skips the four
 *  reads of the heights wherever no cut there has been dug by the year, which is where tg_cut is 0 anyway. A cut is a
 *  dated cell whose ground before was higher than today's (its 7-bit change > 0). */
export interface CutMask { block: number; nbx: number; nby: number; year: Uint16Array }
export function cutMask(rg: Uint16Array, nx: number, ny: number, block = CUT_BLOCK): CutMask {
  const nbx = Math.ceil(nx / block), nby = Math.ceil(ny / block);
  const m: CutMask = { block, nbx, nby, year: new Uint16Array(nbx * nby) };
  addCuts(m, rg, nx, 0, ny);
  return m;
}
/** The cuts of `rows` rows from row `r0`, given alone in `rg`, added to a mask. */
export function addCuts({ block, nbx, nby, year }: CutMask, rg: Uint16Array, nx: number, r0: number, rows: number): void {
  for (let r = r0; r < r0 + rows; r++) {
    // a cell at block row br's far edge (r = (br + 1) * block) also counts for block row br
    const br0 = Math.floor(r / block), br1 = r % block === 0 && r > 0 ? br0 - 1 : br0;
    for (let c = 0; c < nx; c++) {
      const g = rg[((r - r0) * nx + c) * 2 + 1];
      const yr = g >> 7;
      if (yr === 0) continue;
      let d = g & 127; if (d > 63) d -= 128;
      if (d <= 0) continue;
      const bc0 = Math.floor(c / block), bc1 = c % block === 0 && c > 0 ? bc0 - 1 : bc0;
      for (let br = br1; br <= br0; br++) for (let bc = bc1; bc <= bc0; bc++) {
        if (br >= nby || bc >= nbx) continue;
        const i = br * nbx + bc;
        if (year[i] === 0 || yr < year[i]) year[i] = yr;
      }
    }
  }
}

/** The RG16 grid for the page's own reads of the ground, lossless in a fraction of its 4 bytes a cell: R and G apart, in
 *  blocks of PACK by PACK cells, each block its lowest value and every cell's distance from it in as many bits as the
 *  block's range needs (none where it is flat, as G is nearly everywhere). The page keeps this and lets the grid go once it
 *  is on the GPU (terrain.ts TerrainExtension). */
const PACK = 8;
export interface PackedPlane { base: Uint16Array; /** 5 bits of width, then where the block starts, in 8-byte steps */ at: Uint32Array; bits: Uint8Array }
export interface PackedGrid { nx: number; ny: number; nbx: number; h: PackedPlane; g: PackedPlane;
  /** The lowest and highest ground, today's and before any dated change (m). */ lo: number; hi: number;
  /** The distinct year codes of the dated cuts, rising. */ cutYears: number[] }
function packPlane(rg: Uint16Array, nx: number, ny: number, ch: number): PackedPlane {
  const nbx = Math.ceil(nx / PACK), nby = Math.ceil(ny / PACK), n = nbx * nby;
  const base = new Uint16Array(n), at = new Uint32Array(n);
  let words = 0;
  for (let br = 0, b = 0; br < nby; br++) for (let bc = 0; bc < nbx; bc++, b++) {
    let lo = 65535, hi = 0;
    for (let r = br * PACK, r1 = Math.min(ny, r + PACK); r < r1; r++) for (let c = bc * PACK, c1 = Math.min(nx, c + PACK); c < c1; c++) {
      const v = rg[(r * nx + c) * 2 + ch];
      if (v < lo) lo = v; if (v > hi) hi = v;
    }
    const w = 32 - Math.clz32(hi - lo);
    base[b] = lo; at[b] = (words * 32 + w) >>> 0;
    words += w;   // PACK * PACK cells of w bits are w steps of 8 bytes
  }
  const bits = new Uint8Array(words * 8 + 2);   // a read takes three bytes
  for (let br = 0, b = 0; br < nby; br++) for (let bc = 0; bc < nbx; bc++, b++) {
    const w = at[b] & 31, o = (at[b] >>> 5) * 8;
    if (!w) continue;
    for (let r = br * PACK, r1 = Math.min(ny, r + PACK); r < r1; r++) for (let c = bc * PACK, c1 = Math.min(nx, c + PACK); c < c1; c++) {
      const bit = ((r & (PACK - 1)) * PACK + (c & (PACK - 1))) * w, i = o + (bit >> 3);
      const v = (rg[(r * nx + c) * 2 + ch] - base[b]) << (bit & 7);
      bits[i] |= v & 255; bits[i + 1] |= (v >> 8) & 255; bits[i + 2] |= (v >> 16) & 255;
    }
  }
  return { base, at, bits };
}
export function packGrid(rg: Uint16Array, nx: number, ny: number): PackedGrid {
  const p = new GridPacker(nx, ny);
  p.add(rg, 0, ny);
  return p.done();
}
/** packGrid from the grid's rows in strips, in order, each a whole number of blocks tall but the last. */
export class GridPacker {
  private lo = Infinity;
  private hi = -Infinity;
  private readonly years = new Set<number>();
  private readonly planes: { base: Uint16Array; at: Uint32Array; bits: Uint8Array[]; words: number }[];
  constructor(private readonly nx: number, private readonly ny: number) {
    const n = Math.ceil(nx / PACK) * Math.ceil(ny / PACK);
    this.planes = [0, 1].map(() => ({ base: new Uint16Array(n), at: new Uint32Array(n), bits: [], words: 0 }));
  }
  add(rg: Uint16Array, r0: number, rows: number): void {
    const { nx, years } = this;
    if (r0 % PACK) throw new Error(`terrain: a strip from row ${r0}, not at a block of ${PACK}`);
    let { lo, hi } = this;
    for (let i = 0; i < nx * rows * 2; i += 2) {
      const h = rg[i] * 0.01 - 10, g = rg[i + 1];
      if (h < lo) lo = h; if (h > hi) hi = h;
      if (g >> 7) {
        let d = g & 127; if (d > 63) d -= 128;
        const p = h + d * 0.5;
        if (p < lo) lo = p; if (p > hi) hi = p;
        if (d > 0) years.add(g >> 7);
      }
    }
    this.lo = lo; this.hi = hi;
    const b0 = (r0 / PACK) * Math.ceil(nx / PACK);
    this.planes.forEach((q, ch) => {
      const s = packPlane(rg, nx, rows, ch);
      q.base.set(s.base, b0);
      for (let b = 0; b < s.at.length; b++) q.at[b0 + b] = s.at[b] + q.words * 32;
      q.bits.push(s.bits);
      q.words += (s.bits.length - 2) / 8;
    });
  }
  done(): PackedGrid {
    const [h, g] = this.planes.map(q => {
      let bits = q.bits[0];
      if (q.bits.length > 1) {
        bits = new Uint8Array(q.words * 8 + 2);
        let o = 0;
        q.bits.forEach((s, i) => { bits.set(s.subarray(0, s.length - 2), o); o += s.length - 2; delete q.bits[i]; });
      }
      return { base: q.base, at: q.at, bits };
    });
    return { nx: this.nx, ny: this.ny, nbx: Math.ceil(this.nx / PACK), h, g, lo: this.lo, hi: this.hi, cutYears: [...this.years].sort((a, b) => a - b) };
  }
}
/** The value of cell (c, r) of a packed plane. */
export function packedAt(p: PackedPlane, nbx: number, c: number, r: number): number {
  const b = (r >> 3) * nbx + (c >> 3), a = p.at[b], w = a & 31;
  if (!w) return p.base[b];
  const bit = ((r & 7) * 8 + (c & 7)) * w, i = (a >>> 5) * 8 + (bit >> 3);
  return p.base[b] + (((p.bits[i] | (p.bits[i + 1] << 8) | (p.bits[i + 2] << 16)) >> (bit & 7)) & ((1 << w) - 1));
}

/** The decoded file: the grid (null where its rows went to `takeRows`), its cut mask, and its packed copy. */
export interface TerrainGrid { rg: Uint16Array | null; cut: CutMask; pack: PackedGrid }
export interface TerrainAsk { url: string; nx: number; ny: number; stepM: number; detail?: TerrainDetail;
  /** The file is TerrainMeta's `packed` (PackedDetail). */ packed?: boolean;
  /** 2: the grid given out is `coarser`, (nx >> 1) by (ny >> 1). */ step?: 1 | 2 }
/** Takes `rows` rows of the grid from row `y` (terrain.ts gridUpload puts them on the GPU). */
export type TakeRows = (rg: Uint16Array, y: number, rows: number) => void;
/** What the terrain worker posts: `fetched` once the file is in, each strip of rows (answered when it has been taken, so
 *  only STRIPS_OUT wait on a busy page), then the mask and the packed copy. */
export interface TerrainMessage { /** The first message: the worker is running. */ started?: boolean; fetched?: boolean; strip?: Uint16Array; y?: number; rows?: number; cut?: CutMask; pack?: PackedGrid; error?: string }

/** Rows of the grid averaged two by two into cells of twice the side (a phone's: phone_limits.ts), an odd last row or
 *  column left out. Heights are the mean. A cell is dated where at least two of its four are, with the year of the first
 *  of them and the mean of the changes of that year: half a narrow cut is kept, a lone cell is not.  # heuristic */
export function coarser(rg: Uint16Array, nx: number, rows: number): Uint16Array {
  const cx = nx >> 1, cy = rows >> 1, out = new Uint16Array(cx * cy * 2);
  for (let r = 0; r < cy; r++) for (let c = 0; c < cx; c++) {
    const a = (r * 2 * nx + c * 2) * 2, b = a + nx * 2, at = [a, a + 2, b, b + 2], o = (r * cx + c) * 2;
    out[o] = Math.round((rg[a] + rg[a + 2] + rg[b] + rg[b + 2]) / 4);
    let dated = 0, year = 0, sum = 0, n = 0;
    for (const i of at) {
      const g = rg[i + 1];
      if (!(g >> 7)) continue;
      dated++;
      if (!year) year = g >> 7;
      if (g >> 7 === year) { sum += (g & 127) > 63 ? (g & 127) - 128 : g & 127; n++; }
    }
    if (dated >= 2) out[o + 1] = (year << 7) | (Math.round(sum / n) & 127);
  }
  return out;
}

/** Rows of a strip (a whole number of PACK blocks and detail tiles), and how many strips may wait on the page.
 *  # heuristic: 256 rows are some 7 MB, a few milliseconds to hand to the GPU. */
const STRIP_ROWS = STRIP;
const STRIPS_OUT = 3;

/** The file at `ask.url` fetched and decoded in strips of rows from the south, `give` called with each in order (its array
 *  is the taker's) and waited on; then the mask and the packed copy. Nothing holds the whole grid. */
export async function terrainStrips(ask: TerrainAsk, give: (rg: Uint16Array, y: number, rows: number) => Promise<void> | void, fetched?: () => void): Promise<{ cut: CutMask; pack: PackedGrid }> {
  const { url, stepM, detail, packed, step = 1 } = ask;
  let { nx, ny } = ask;
  const res = await askFile(url);
  if (!res.body) throw new Error(`terrain: ${url} came with nothing in it`);
  // inflated as it comes in, so the file's own bytes are never held
  const counted = res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: () => fetched?.() }));
  const bytes = (packed ? counted : counted.pipeThrough(new DecompressionStream('deflate') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)).getReader();
  let strip: (y: number, rows: number) => Uint16Array | Promise<Uint16Array>;
  if (packed && detail) {
    const d = new PackedDetail(nx, ny, stepM, detail);
    let over = false;
    strip = async (y, rows) => {
      for (;;) {
        const got = d.next();
        if (got) {
          if (got.y !== y || got.rows !== rows) throw new Error(`terrain: rows ${got.y} where ${y} were due`);
          if (y + rows === ask.ny) { while (!over) { const { done, value } = await bytes.read(); over = done; if (value) d.push(value); } d.end(); }
          return got.rg;
        }
        if (over) throw new Error(`terrain: ${url} ends before row ${y}`);
        const { done, value } = await bytes.read();
        over = done;
        if (value) d.push(value);
      }
    };
  } else if (detail) {
    const d = new DetailDecoder(nx, ny, stepM, detail);
    for (;;) { const { done, value } = await bytes.read(); if (done) break; d.push(value); }
    d.end();
    strip = (y, rows) => d.rows(y, rows);
  } else {
    const all = new Uint8Array(nx * ny * 4);
    let at = 0;
    for (;;) { const { done, value } = await bytes.read(); if (done) break; if (at + value.length <= all.length) all.set(value, at); at += value.length; }
    if (at !== all.length) throw new Error(`terrain: expected ${all.length} bytes, got ${at}`);
    const rg = decodeTerrain(all.buffer, nx, ny, stepM);
    strip = (y, rows) => rg.slice(y * nx * 2, (y + rows) * nx * 2);
  }
  const fullX = nx, fullY = ny;
  nx = Math.floor(nx / step); ny = Math.floor(ny / step);
  const cut: CutMask = { block: CUT_BLOCK, nbx: Math.ceil(nx / CUT_BLOCK), nby: Math.ceil(ny / CUT_BLOCK), year: new Uint16Array(Math.ceil(nx / CUT_BLOCK) * Math.ceil(ny / CUT_BLOCK)) };
  const packer = new GridPacker(nx, ny);
  for (let full = 0; full < fullY; full += STRIP_ROWS) {
    const tall = Math.min(STRIP_ROWS, fullY - full), fine = await strip(full, tall);
    const y = full / step, rows = Math.floor(tall / step), rg = step === 2 ? coarser(fine, fullX, tall) : fine;
    if (!rows) continue;
    addCuts(cut, rg, nx, y, rows);
    packer.add(rg, y, rows);
    await give(rg, y, rows);
  }
  return { cut, pack: packer.done() };
}

/** How long the worker may take to start. # heuristic: tens of ms once its script is here (13 KB) */
const START_MS = 10000;

/** The terrain file decoded in a worker (terrain_worker.ts), or here where there is none. Its rows go to `take` a strip at
 *  a time as they are decoded; without one, into a grid of their own. `step` 2: a grid of half as many cells a side. `fetched` is called once the file's bytes are in. */
export async function loadTerrainGrid(url: string, nx: number, ny: number, stepM: number, detail?: TerrainDetail, fetched?: () => void, take?: TakeRows | null, step: 1 | 2 = 1, packed = false): Promise<TerrainGrid> {
  const cx = Math.floor(nx / step), rg = take ? null : new Uint16Array(cx * Math.floor(ny / step) * 2);
  const put: TakeRows = take ?? ((s, y) => rg!.set(s, y * cx * 2));
  const ask: TerrainAsk = { url: new URL(url, location.href).href, nx, ny, stepM, detail, step, packed };
  if (typeof Worker === 'undefined') return { rg, ...await terrainStrips(ask, put, fetched) };
  const w = new Worker(new URL('./terrain_worker.ts', import.meta.url), { type: 'module' });
  let up = false;
  try {
    return await new Promise<TerrainGrid>((resolve, reject) => {
      // a worker whose script never comes would hold the scene (as load.ts); looked at a task later, so that what it said meanwhile is read first
      setTimeout(() => setTimeout(() => { if (!up) reject(new Error('terrain worker: it did not start')); }, 100), START_MS);
      w.onmessage = (e: MessageEvent<TerrainMessage>) => {
        const m = e.data;
        if (m.started) up = true;
        else if (m.fetched) fetched?.();
        else if (m.strip) { try { put(m.strip, m.y!, m.rows!); letGo(m.strip); w.postMessage(null); } catch (err) { reject(err); } }
        else if (m.cut && m.pack) resolve({ rg, cut: m.cut, pack: m.pack });
        else reject(new Error(m.error));
      };
      w.onerror = e => reject(new Error(`terrain worker: ${e.message}`));
      w.postMessage(ask);
    });
  } catch (e) {
    if (up) throw e;
    console.warn(e, 'the ground is decoded on the page');
  } finally {
    w.terminate();
  }
  return { rg, ...await terrainStrips(ask, put, fetched) };
}
/** The worker's side of it: strips posted, no more than STRIPS_OUT unanswered. `answered` is to be called per answer. */
export function stripPoster(post: (m: TerrainMessage, transfer: Transferable[]) => void): { give: (rg: Uint16Array, y: number, rows: number) => Promise<void>; answered: () => void } {
  let out = 0, wake: (() => void) | null = null;
  return {
    give: async (rg, y, rows) => {
      while (out >= STRIPS_OUT) await new Promise<void>(r => { wake = r; });
      out++;
      post({ strip: rg, y, rows }, [rg.buffer as ArrayBuffer]);
    },
    answered: () => { out--; wake?.(); wake = null; },
  };
}

/** Inflate with the browser's own DecompressionStream (no library). */
export async function inflate(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(s).arrayBuffer();
}

/** Residuals and G (the inflated payload) to the interleaved RG16 grid: R today's height in cm + 1000, G as stored. */
export function decodeTerrain(payload: ArrayBuffer, nx: number, ny: number, stepM: number): Uint16Array {
  const n = nx * ny;
  if (payload.byteLength !== n * 4) throw new Error(`terrain: expected ${n * 4} bytes, got ${payload.byteLength}`);
  const res = new Int16Array(payload, 0, n), g = new Uint16Array(payload, n * 2, n);
  const rg = new Uint16Array(n * 2);
  const toCm = stepM * 100;
  let prev = new Int32Array(nx), cur = new Int32Array(nx);
  for (let r = 0; r < ny; r++) {
    const o = r * nx;
    for (let c = 0; c < nx; c++) {
      const p = r === 0 ? (c === 0 ? 0 : cur[c - 1]) : c === 0 ? prev[0] : cur[c - 1] + prev[c] - prev[c - 1];
      const q = p + res[o + c];
      cur[c] = q;
      const cm = Math.round(q * toCm) + 1000;
      rg[(o + c) * 2] = cm < 0 ? 0 : cm > 65535 ? 65535 : cm;
      rg[(o + c) * 2 + 1] = g[o + c];
    }
    const t = prev; prev = cur; cur = t;
  }
  return rg;
}

/** A plane of bytes that is mostly zero, kept in pieces, none for a piece that is all zero. */
const PIECE = 4096;
class SparseBytes {
  private readonly pieces: (Uint8Array | undefined)[];
  constructor(readonly length: number) { this.pieces = new Array(Math.ceil(length / PIECE)); }
  set(b: Uint8Array, at: number): void {
    for (let i = 0; i < b.length;) {
      const p = Math.floor((at + i) / PIECE), o = (at + i) % PIECE, n = Math.min(PIECE - o, b.length - i);
      let q = this.pieces[p];
      if (!q) { let any = false; for (let k = i; k < i + n; k++) if (b[k]) { any = true; break; } if (any) q = this.pieces[p] = new Uint8Array(PIECE); }
      if (q) q.set(b.subarray(i, i + n), o);
      i += n;
    }
  }
  /** Adds bytes [from, from + n), shifted left by `shift`, to every `step`th value of `out` from `first`. */
  addTo(out: Uint16Array, from: number, n: number, shift: number, step = 1, first = 0): void {
    for (let i = 0; i < n;) {
      const p = Math.floor((from + i) / PIECE), o = (from + i) % PIECE, m = Math.min(PIECE - o, n - i), q = this.pieces[p];
      if (q) for (let k = 0, j = i * step + first; k < m; k++, j += step) out[j] |= q[o + k] << shift;
      i += m;
    }
  }
}

/** Planar residuals (zigzagged) of a w x h block back to heights in steps, into `out` (row-major, w wide). */
function unplanar(lo: SparseBytes, hi: SparseBytes, o: number, w: number, h: number, out: Int32Array): void {
  const z = new Uint16Array(w * h);
  lo.addTo(z, o, w * h, 0); hi.addTo(z, o, w * h, 8);
  for (let r = 0; r < h; r++) {
    for (let c = 0; c < w; c++) {
      const v = z[r * w + c], res = (v >>> 1) ^ -(v & 1);
      const i = r * w + c;
      const p = r === 0 ? (c === 0 ? 0 : out[i - 1]) : c === 0 ? out[i - w] : out[i - 1] + out[i - w] - out[i - w - 1];
      out[i] = p + res;
    }
  }
}

/** The site's format (pipeline/terrain_pack.py) to the RG16 grid: the coarse grid bilinear at each cell's centre
 *  (pipeline `upsample`), then each detail tile's own cells over it, then G. The payload comes in pieces (`push`), and the
 *  grid goes out in rows from the south (`rows`), a whole number of tiles at a time. The payload is three grids of uint16
 *  values (the coarse heights, the detail tiles' cells, G), each a plane of low bytes then one of high bytes. */
export class DetailDecoder {
  private readonly planes: SparseBytes[];
  private readonly size: number;
  private plane = 0;
  private got = 0;   // bytes of the current plane
  private total = 0;
  private readonly tileAt: Int32Array;   // each tile's first cell among the detail tiles', -1 for a tile without detail
  private readonly coarse: Int32Array;
  private readonly nxc: number;
  private readonly nyc: number;
  constructor(readonly nx: number, readonly ny: number, readonly stepM: number, readonly d: TerrainDetail) {
    const n = nx * ny, T = d.tile;
    this.nxc = Math.ceil(nx / d.coarse); this.nyc = Math.ceil(ny / d.coarse);
    this.tileAt = new Int32Array(d.ntx * d.nty).fill(-1);
    let nd = 0;
    for (let i = 0; i < d.runs.length; i += 2) for (let t = d.runs[i]; t < d.runs[i] + d.runs[i + 1]; t++) {
      this.tileAt[t] = nd;
      nd += Math.min(T, ny - Math.floor(t / d.ntx) * T) * Math.min(T, nx - (t % d.ntx) * T);
    }
    const nc = this.nxc * this.nyc;
    this.coarse = new Int32Array(nc);
    this.planes = [nc, nc, nd, nd, n, n].map(l => new SparseBytes(l));
    this.size = 2 * (nc + nd + n);
  }
  push(b: Uint8Array): void {
    this.total += b.length;
    for (let i = 0; i < b.length && this.plane < 6;) {
      const p = this.planes[this.plane], m = Math.min(p.length - this.got, b.length - i);
      p.set(b.subarray(i, i + m), this.got);
      i += m; this.got += m;
      if (this.got === p.length) { this.plane++; this.got = 0; }
    }
  }
  end(): void {
    if (this.total !== this.size) throw new Error(`terrain: expected ${this.size} bytes, got ${this.total}`);
    unplanar(this.planes[0], this.planes[1], 0, this.nxc, this.nyc, this.coarse);
  }
  // for packDetail: the coarse grid, a detail tile, and rows of G as they are in the file
  get coarseSteps(): Int32Array { return this.coarse; }
  tile(t: number, w: number, h: number, out: Int32Array): void { unplanar(this.planes[2], this.planes[3], this.tileAt[t], w, h, out); }
  dates(y0: number, rows: number, out: Uint16Array): void { for (const k of [0, 1]) this.planes[4 + k].addTo(out, y0 * this.nx, this.nx * rows, 8 * k); }
  rows(y0: number, rows: number): Uint16Array {
    const { nx, ny, d, tileAt } = this;
    const rg = detailRows(this, this.coarse, t => tileAt[t] >= 0, y0, rows, (t, w, h, buf) => unplanar(this.planes[2], this.planes[3], tileAt[t], w, h, buf));
    if (d.tile * d.nty < ny) throw new Error('terrain: the tiles do not cover the grid');
    this.planes[4].addTo(rg, y0 * nx, nx * rows, 0, 2, 1);
    this.planes[5].addTo(rg, y0 * nx, nx * rows, 8, 2, 1);
    return rg;
  }
}

/** Rows [y0, y0 + rows) of the RG16 grid, a whole number of tiles, without G: the coarse grid (in steps) bilinear at each cell's
 *  centre, then each detail tile's own cells over it. `read` is asked for the detail tiles in their order. */
function detailRows(m: { nx: number; ny: number; stepM: number; d: TerrainDetail }, c: Int32Array, has: (t: number) => boolean, y0: number, rows: number,
  read: (t: number, w: number, h: number, out: Int32Array) => void): Uint16Array {
  const { nx, ny, d } = m, k = d.coarse, T = d.tile, nxc = Math.ceil(nx / k), nyc = Math.ceil(ny / k);
  if (y0 % T || (rows % T && y0 + rows !== ny)) throw new Error(`terrain: rows ${y0} to ${y0 + rows} are not whole tiles`);
  const rg = new Uint16Array(nx * rows * 2), toCm = m.stepM * 100;
  const put = (i: number, steps: number) => {
    const cm = Math.round(steps * toCm) + 1000;
    rg[i * 2] = cm < 0 ? 0 : cm > 65535 ? 65535 : cm;
  };
  const axis = (from: number, n: number, mc: number) => {
    const i0 = new Int32Array(n), i1 = new Int32Array(n), f = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = (from + i + 0.5) / k - 0.5;
      const a = Math.min(Math.max(Math.floor(t), 0), mc - 1);
      i0[i] = a; i1[i] = Math.min(a + 1, mc - 1); f[i] = Math.min(Math.max(t - a, 0), 1);
    }
    return { i0, i1, f };
  };
  const X = axis(0, nx, nxc), Y = axis(y0, rows, nyc);
  for (let r = 0; r < rows; r++) {
    const a = Y.i0[r] * nxc, bb = Y.i1[r] * nxc, fy = Y.f[r], trow = Math.floor((y0 + r) / T) * d.ntx;
    for (let col = 0; col < nx; col++) {
      if (has(trow + Math.floor(col / T))) continue;
      const x0 = X.i0[col], x1 = X.i1[col], fx = X.f[col];
      const top = c[a + x0] * (1 - fx) + c[a + x1] * fx, bot = c[bb + x0] * (1 - fx) + c[bb + x1] * fx;
      put(r * nx + col, top * (1 - fy) + bot * fy);
    }
  }
  const buf = new Int32Array(T * T);
  for (let ty = y0 / T; ty * T < y0 + rows; ty++) for (let tx = 0; tx < d.ntx; tx++) {
    const t = ty * d.ntx + tx;
    if (!has(t)) continue;
    const h = Math.min(T, ny - ty * T), w = Math.min(T, nx - tx * T);
    read(t, w, h, buf);
    for (let r = 0; r < h; r++) for (let col = 0; col < w; col++) put((ty * T - y0 + r) * nx + tx * T + col, buf[r * w + col]);
  }
  return rg;
}

const tilesOf = (d: TerrainDetail): Uint8Array => {
  const has = new Uint8Array(d.ntx * d.nty);
  for (let i = 0; i < d.runs.length; i += 2) has.fill(1, d.runs[i], d.runs[i] + d.runs[i + 1]);
  return has;
};

/** The hosted site's format since the entropy coder (terrain_pack.ts), to the same grid: its strips of rows
 *  come out while the rest of the file is on its way, so the ground is on the graphics card about when its last byte is in. */
export class PackedDetail {
  private readonly from = new PackStream();
  private readonly has: Uint8Array;
  private coarse: Int32Array | null = null;
  private y = 0;
  constructor(readonly nx: number, readonly ny: number, readonly stepM: number, readonly d: TerrainDetail) {
    if (STRIP % d.tile) throw new Error(`terrain: tiles of ${d.tile} rows do not fit strips of ${STRIP}`);
    this.has = tilesOf(d);
  }
  push(b: Uint8Array): void { this.from.push(b); }
  /** The next strip whose bytes are in, or null. */
  next(): { y: number; rows: number; rg: Uint16Array } | null {
    const { nx, ny, d } = this;
    if (!this.coarse) {
      const p = this.from.next();
      if (!p) return null;
      const w = Math.ceil(nx / d.coarse), h = Math.ceil(ny / d.coarse);
      codeCoarse(p, this.coarse = new Int32Array(w * h), w, h, coarseUsed(w, h, d.coarse, d.tile, d.ntx, this.has));
    }
    const p = this.y < ny ? this.from.next() : null;
    if (!p) return null;
    const y = this.y, rows = Math.min(STRIP, ny - y);
    const rg = detailRows(this, this.coarse, t => this.has[t] === 1, y, rows, (_t, w, h, buf) => readBlock(p, buf, w, h));
    readDates(p, rg, nx, rows);
    this.y += rows;
    return { y, rows, rg };
  }
  end(): void { if (this.y !== this.ny || this.from.left) throw new Error(`terrain: ${this.y} of ${this.ny} rows, ${this.from.left} bytes left`); }
}

/** The site's zlib payload (pipeline/terrain_pack.py) as a packed file (tools/pack_site.ts). */
export function packDetail(payload: Uint8Array, nx: number, ny: number, stepM: number, d: TerrainDetail): Uint8Array {
  const dec = new DetailDecoder(nx, ny, stepM, d), w = Math.ceil(nx / d.coarse), h = Math.ceil(ny / d.coarse), p = new PackWriter();
  dec.push(payload); dec.end();
  const has = tilesOf(d);
  codeCoarse(p, new Int32Array(w * h), w, h, coarseUsed(w, h, d.coarse, d.tile, d.ntx, has), dec.coarseSteps); p.endChunk();
  const buf = new Int32Array(d.tile * d.tile), g = new Uint16Array(nx * STRIP);
  for (let y = 0; y < ny; y += STRIP) {
    const rows = Math.min(STRIP, ny - y);
    for (let t = y / d.tile * d.ntx; t < Math.min(has.length, (y + STRIP) / d.tile * d.ntx); t++) if (has[t]) {
      const th = Math.min(d.tile, ny - Math.floor(t / d.ntx) * d.tile), tw = Math.min(d.tile, nx - (t % d.ntx) * d.tile);
      dec.tile(t, tw, th, buf);
      writeBlock(p, buf, tw, th);
    }
    dec.dates(y, rows, g.fill(0));
    writeDates(p, g, nx, rows);
    p.endChunk();
  }
  return p.done();
}
/** The whole grid at once from the inflated payload. */
export function decodeTerrainDetail(payload: ArrayBuffer, nx: number, ny: number, stepM: number, d: TerrainDetail): Uint16Array {
  const dec = new DetailDecoder(nx, ny, stepM, d);
  dec.push(new Uint8Array(payload));
  dec.end();
  return dec.rows(0, ny);
}
