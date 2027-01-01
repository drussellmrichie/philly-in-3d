/**
 * An entropy coder for the hosted site's largest scene files (written by app/tools/pack_site.ts, which
 * tools/assemble_site.py runs; docs/deploy.md, Compression). gzip matches repeated strings, and heights and outlines hardly repeat; what
 * they have is values of an uneven spread that depends on what came just before. So each value is a symbol coded by how often it
 * comes in its context (rANS with fixed tables, 12-bit shares), and a large value is a symbol for its size and its low bits
 * as they are. Lossless, and the reader is a table look-up a symbol.
 *
 * A file: the tables of every context, then chunks, each its length and its bytes, so a chunk is read as soon as it is in.
 *   u32 contexts; per context: varint n, then n times (varint symbol gap, varint share);  u32 where the tables end comes first
 *   a chunk: u32 bytes after this, u32 16-bit words of the coder, the words, the plain bits (low bit first)
 */
const SHARE = 12, FULL = 1 << SHARE, LOW = 1 << 15;
/** Whole numbers under this are their own symbol; a larger one is its size and the bit after its top one, then plain bits. */
const DIRECT = 16;
/** Symbols a context may hold: DIRECT and two for each size up to 2^31. */
export const SYMBOLS = 256;

/** What a walk over a file's values asks of both sides, so that one function writes and reads them: each call is given the value (anything, when
 *  reading) and answers with it. */
export interface Coder {
  symbol(ctx: number, s: number): number;
  bits(v: number, n: number): number;
  whole(ctx: number, v: number): number;
  signed(ctx: number, v: number): number;
}

const zig = (v: number): number => (v < 0 ? -2 * v - 1 : 2 * v);

export class PackWriter implements Coder {
  private readonly counts: Uint32Array[] = [];
  private ops = new Uint32Array(1 << 16);   // context << 8 | symbol, in reading order
  private n = 0;
  private bitsOut: number[] = [];
  private acc = 0; private held = 0;
  private readonly chunks: { ops: Uint32Array; bits: Uint8Array }[] = [];
  symbol(ctx: number, s: number): number {
    if (!(s >= 0 && s < SYMBOLS)) throw new Error(`pack: no symbol for ${s}`);
    (this.counts[ctx] ??= new Uint32Array(SYMBOLS))[s]++;
    if (this.n === this.ops.length) { const b = new Uint32Array(this.n * 2); b.set(this.ops); this.ops = b; }
    this.ops[this.n++] = (ctx << 8 | s) >>> 0;
    return s;
  }
  bits(v: number, n: number): number {
    for (let i = 0; i < n; i++) { this.acc |= ((v >>> i) & 1) << this.held; if (++this.held === 8) { this.bitsOut.push(this.acc); this.acc = 0; this.held = 0; } }
    return v;
  }
  /** A whole number of at least 0. */
  whole(ctx: number, v: number): number {
    if (v < DIRECT) return this.symbol(ctx, v);
    const e = 31 - Math.clz32(v);
    this.symbol(ctx, DIRECT + (e - 4) * 2 + ((v >>> (e - 1)) & 1));
    this.bits(v & ((1 << (e - 1)) - 1), e - 1);
    return v;
  }
  signed(ctx: number, v: number): number { this.whole(ctx, zig(v)); return v; }
  endChunk(): void {
    if (this.held) this.bitsOut.push(this.acc);
    this.chunks.push({ ops: this.ops.slice(0, this.n), bits: Uint8Array.from(this.bitsOut) });
    this.n = 0; this.bitsOut = []; this.acc = 0; this.held = 0;
  }
  done(): Uint8Array {
    if (this.n || this.bitsOut.length || this.held) this.endChunk();
    const head: number[] = [], varint = (v: number) => { while (v > 127) { head.push(v & 127 | 128); v >>>= 7; } head.push(v); };
    const nctx = this.counts.length, share: Uint32Array[] = [], from: Uint32Array[] = [];
    for (let c = 0; c < nctx; c++) {
      const f = shares(this.counts[c] ?? new Uint32Array(SYMBOLS)), used = [...f.keys()].filter(s => f[s]);
      const cum = new Uint32Array(SYMBOLS); let at = 0;
      varint(used.length);
      let last = 0;
      for (const s of used) { varint(s - last); last = s; varint(f[s]); }
      for (let s = 0; s < SYMBOLS; s++) { cum[s] = at; at += f[s]; }
      share.push(f); from.push(cum);
    }
    const parts: Uint8Array[] = [];
    for (const { ops, bits } of this.chunks) {
      const words: number[] = [];
      let x = LOW;
      for (let i = ops.length - 1; i >= 0; i--) {
        const c = ops[i] >>> 8, s = ops[i] & 255, f = share[c][s];
        if (x >= f * (1 << 19)) { words.push(x & 65535); x >>>= 16; }
        x = Math.floor(x / f) * FULL + (x % f) + from[c][s];
      }
      words.push(x & 65535, x >>> 16);
      const b = new Uint8Array(8 + words.length * 2 + bits.length), v = new DataView(b.buffer);
      v.setUint32(0, b.length - 4, true); v.setUint32(4, words.length, true);
      for (let i = 0; i < words.length; i++) v.setUint16(8 + i * 2, words[words.length - 1 - i], true);   // the reader's order
      b.set(bits, 8 + words.length * 2);
      parts.push(b);
    }
    const size = 8 + head.length + parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(size), v = new DataView(out.buffer);
    v.setUint32(0, 8 + head.length, true); v.setUint32(4, nctx, true); out.set(head, 8);
    let at = 8 + head.length;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
}

/** Counts to shares of FULL, at least 1 for a symbol that comes at all. */
function shares(n: Uint32Array): Uint32Array {
  const f = new Uint32Array(n.length), all = n.reduce((a, b) => a + b, 0);
  if (!all) return f;
  let sum = 0;
  for (let s = 0; s < n.length; s++) if (n[s]) { f[s] = Math.max(1, Math.round(n[s] / all * FULL)); sum += f[s]; }
  // the rounding's difference is taken where it costs least
  while (sum !== FULL) {
    const up = sum < FULL ? 1 : -1;
    let best = -1, least = Infinity;
    for (let s = 0; s < n.length; s++) {
      if (!f[s] || f[s] + up < 1) continue;
      const cost = -n[s] * Math.log2((f[s] + up) / f[s]);
      if (cost < least) { least = cost; best = s; }
    }
    f[best] += up; sum += up;
  }
  return f;
}

/** The tables of a file's contexts: per slot of a context, share - 1 (12 bits), place within the share (12), symbol (8). */
export class PackTables {
  readonly slots: Uint32Array;
  /** Where each context's slots begin; a context that never comes has none. */
  readonly at: Uint32Array;
  /** `b` begins with the tables, whole (`tablesEnd` bytes of it). */
  constructor(b: Uint8Array) {
    const v = new DataView(b.buffer, b.byteOffset), nctx = v.getUint32(4, true), at0 = this.at = new Uint32Array(nctx);
    let i = 8;
    const varint = () => { let z = 0, k = 0, y: number; do { y = b[i++]; z |= (y & 127) << k; k += 7; } while (y & 128); return z; };
    let used = 0;
    const start = i;
    for (let c = 0; c < nctx; c++) { at0[c] = used * FULL; let n = varint(); if (n) used++; for (; n > 0; n--) { varint(); varint(); } }
    const slots = this.slots = new Uint32Array(used * FULL);
    i = start;
    for (let c = 0; c < nctx; c++) {
      let at = at0[c], s = 0;
      for (let n = varint(); n > 0; n--) {
        s += varint();
        const f = varint();
        for (let k = 0; k < f; k++) slots[at++] = ((f - 1) << 20 | k << 8 | s) >>> 0;
      }
    }
  }
}
export const tablesEnd = (b: Uint8Array): number => new DataView(b.buffer, b.byteOffset).getUint32(0, true);

/** Reads one chunk (without its length), in the order it was written. */
export class PackReader implements Coder {
  private x: number;
  private w = 0;
  private readonly words: Uint16Array;
  private readonly plain: Uint8Array;
  private p = 0; private acc = 0; private held = 0;
  private readonly slots: Uint32Array;
  private readonly at: Uint32Array;
  constructor(t: PackTables, b: Uint8Array) {
    this.slots = t.slots; this.at = t.at;
    const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), at = b.byteOffset + 4;
    this.words = at % 2 ? new Uint16Array(b.slice(4, 4 + n * 2).buffer) : new Uint16Array(b.buffer, at, n);
    this.plain = b.subarray(4 + n * 2);
    this.x = this.words[0] * 65536 + this.words[1]; this.w = 2;
  }
  symbol(ctx: number, _s?: number): number {
    const x = this.x, e = this.slots[this.at[ctx] + (x & (FULL - 1))];
    const y = Math.imul((e >>> 20) + 1, x >>> SHARE) + (e >>> 8 & 4095);
    this.x = y < LOW ? y << 16 | this.words[this.w++] : y;
    return e & 255;
  }
  bits(_v: number, n: number): number {
    if (n > 16) { const lo = this.bits(0, 16); return (lo | this.bits(0, n - 16) << 16) >>> 0; }
    while (this.held < n) { this.acc |= this.plain[this.p++] << this.held; this.held += 8; }
    const v = this.acc & ((1 << n) - 1);
    this.acc >>>= n; this.held -= n;
    return v;
  }
  whole(ctx: number, _v?: number): number {
    const s = this.symbol(ctx);
    if (s < DIRECT) return s;
    const e = (s - DIRECT >> 1) + 4, top = (2 | (s - DIRECT & 1)) << (e - 1);
    return (top | this.bits(0, e - 1)) >>> 0;
  }
  signed(ctx: number, _v?: number): number { const z = this.whole(ctx); return z & 1 ? -(z + 1) / 2 : z / 2; }
}

/** The chunks of a file as its bytes come in: `push` pieces, and `next` gives a reader once a whole chunk is there. */
export class PackStream {
  private held: Uint8Array[] = [];
  private n = 0;
  private tables: PackTables | null = null;
  push(b: Uint8Array): void { if (b.length) { this.held.push(b); this.n += b.length; } }
  private whole(n: number): void {   // the first n bytes, which are here, in one piece
    if (this.held[0].length >= n) return;
    const all = new Uint8Array(this.n); let at = 0;
    for (const h of this.held) { all.set(h, at); at += h.length; }
    this.held = [all];
  }
  private take(n: number): Uint8Array {
    this.whole(n);
    const h = this.held[0], out = h.subarray(0, n);
    if (h.length > n) this.held[0] = h.subarray(n); else this.held.shift();
    this.n -= n;
    return out;
  }
  private size(): number {   // the first u32, left where it is
    this.whole(4);
    return new DataView(this.held[0].buffer, this.held[0].byteOffset).getUint32(0, true);
  }
  next(): PackReader | null {
    if (!this.tables) {
      if (this.n < 4 || this.n < this.size()) return null;
      this.tables = new PackTables(this.take(this.size()));
    }
    if (this.n < 4) return null;
    const m = this.size() + 4;
    return this.n < m ? null : new PackReader(this.tables, this.take(m).subarray(4));
  }
  get left(): number { return this.n; }
}
