import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packBuildings, PackedBuildings, WHOLE_BEFORE } from '../src/buildings_pack';
import { clipEars } from '../src/ears';
import { PackStream, PackWriter } from '../src/entropy';
import { decodeArray, decodeArrays, type ArraySpec, type TypedArray } from '../src/load_decode';
import { decodeTerrainDetail, PackedDetail, packDetail, type TerrainDetail } from '../src/scene/terrain_data';

/** A generator of the same numbers every run. */
function numbers(seed: number): () => number { let s = seed; return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 2 ** 32; }; }
/** `b` in pieces of uneven length, down to one byte. */
function* pieces(b: Uint8Array): Generator<Uint8Array> { const r = numbers(3); for (let i = 0; i < b.length;) { const n = 1 + Math.floor(r() * r() * 700); yield b.slice(i, i + n); i += n; } }

describe('the entropy coder (entropy.ts)', () => {
  it('reads a file cut anywhere, inside the bytes that say how long a chunk is too', () => {
    const w = new PackWriter(), chunks = 60, value = (c: number, i: number) => (i * 7919 + c) % 1000 - 500;
    for (let c = 0; c < chunks; c++) { for (let i = 0; i < 9 + c % 5; i++) w.signed(c % 3, value(c, i)); w.endChunk(); }
    const b = w.done(), r = numbers(9);
    for (const most of [1, 2, 3, 5, 40, 900]) for (let turn = 0; turn < 40; turn++) {
      const s = new PackStream(); let c = 0;
      for (let at = 0; at < b.length;) {
        const n = 1 + Math.floor(r() * most);
        s.push(b.slice(at, at + n)); at += n;
        if (at < b.length && r() < 0.3) continue;   // more than one piece waiting
        for (let p; (p = s.next()); c++) for (let i = 0; i < 9 + c % 5; i++) if (p.signed(c % 3) !== value(c, i)) throw new Error(`chunk ${c}`);
      }
      expect([c, s.left]).toEqual([chunks, 0]);
    }
  });
  it('gives back what was written, chunk by chunk, whatever pieces the file comes in', () => {
    const r = numbers(1), w = new PackWriter(), ops: [string, number, number][] = [];
    for (let i = 0; i < 5000; i++) {
      const k = Math.floor(r() * 4), big = Math.floor(2 ** (r() * 31)), small = Math.floor(r() * r() * 20);
      const op: [string, number, number] = k === 0 ? ['symbol', 3, small] : k === 1 ? ['whole', 40, r() < 0.9 ? small : big] : k === 2 ? ['signed', 41, (r() < 0.5 ? -1 : 1) * (big >> 2)] : ['bits', big >>> 0, 32];
      ops.push(op);
      if (op[0] === 'symbol') w.symbol(op[1], op[2]); else if (op[0] === 'whole') w.whole(op[1], op[2]); else if (op[0] === 'signed') w.signed(op[1], op[2]); else w.bits(op[1], op[2]);
      if (i % 700 === 699) w.endChunk();
    }
    const s = new PackStream();
    let i = 0;
    for (const p of pieces(w.done())) {
      s.push(p);
      for (let c = s.next(); c; c = s.next()) do {
        const [k, a, b] = ops[i++];
        expect(k === 'symbol' ? c.symbol(a) : k === 'whole' ? c.whole(a) : k === 'signed' ? c.signed(a) : c.bits(0, b)).toBe((k === 'bits' ? a : b) || 0);   // not -0
      } while (i % 700 && i < ops.length);
    }
    expect(i).toBe(ops.length);
    expect(s.left).toBe(0);
  });
  it('refuses a symbol that does not fit', () => { expect(() => new PackWriter().symbol(0, 256)).toThrow(); });
});

describe("the site's packed terrain", () => {
  const f = JSON.parse(readFileSync(new URL('./terrain_detail_fixture.json', import.meta.url), 'utf8')) as { nx: number; ny: number; step_m: number; detail: TerrainDetail; payload: string };
  const payload = new Uint8Array(Buffer.from(f.payload, 'base64'));
  const want = decodeTerrainDetail(payload.slice().buffer, f.nx, f.ny, f.step_m, f.detail), packed = packDetail(payload, f.nx, f.ny, f.step_m, f.detail);
  it('decodes to the same grid as the file it was made from', () => {
    const d = new PackedDetail(f.nx, f.ny, f.step_m, f.detail), got = new Uint16Array(want.length);
    for (const p of pieces(packed)) { d.push(p); for (let s = d.next(); s; s = d.next()) got.set(s.rg, s.y * f.nx * 2); }
    d.end();
    expect(got).toEqual(want);
  });
  it('says so when the file stops early', () => {
    const d = new PackedDetail(f.nx, f.ny, f.step_m, f.detail);
    d.push(packed.slice(0, packed.length - 5));
    while (d.next());
    expect(() => d.end()).toThrow();
  });
});

/** A made-up bundle: houses in rows with shared walls, odd shapes, and measured roofs, every value a whole step as the scene has it. */
function bundle(n: number): Record<string, TypedArray> {
  const r = numbers(7), pick = (k: number) => Math.floor(r() * k);
  const xy: number[] = [], si = [0], walls: number[] = [], roofRing: number[] = [], roofCode: number[] = [], tri: number[] = [], tc: number[] = [];
  const leb = (v: number) => { while (v > 127) { roofCode.push(v % 128 | 128); v = Math.floor(v / 128); } roofCode.push(v); };
  const tree = (depth: number) => { const op = depth < 3 && r() < 0.4 ? 5 + pick(2) : pick(5); leb(op + 8 * pick(op > 4 ? 90 : 160)); if (op > 4) { tree(depth + 1); tree(depth + 1); return; } if (op) leb(pick(80)); if (op > 2) leb(pick(30)); };
  let x = -4000, y = 9000;
  for (let i = 0; i < n; i++) {
    const shape = pick(10), w = 40 + pick(30), d = 90 + pick(80), ring: [number, number][] = shape < 6 ? [[0, 0], [w, 1], [w - 1, d], [-1, d - 1]]
      : shape < 8 ? [[0, 0], [w, 0], [w, d], [w >> 1, d], [w >> 1, d >> 1], [0, d >> 1]] : shape === 8 ? [[0, 0], [w, 0], [0, d]]
        : [[0, 0], [w, d], [w, 0], [0, d], [5, 5], [5, 5]];   // crosses itself, and repeats a corner
    for (const [a, b] of [...ring, ring[0]]) xy.push(Math.fround((x + a) * 0.1), Math.fround((y + b) * 0.1));
    for (let k = 0; k < ring.length; k++) walls.push(r() < 0.9 ? 1 + pick(3) : pick(256));
    walls.push(0);
    si.push(si[i] + ring.length + 1);
    if (r() < 0.6) { roofRing.push(i); leb(pick(ring.length)); tree(0); }
    const own = new Uint16Array(64), made = clipEars(xy, si[i], ring.length + 1, own, 0);
    const t = i % 9 === 4 ? [0, 1, 2] : Array.from(own.subarray(0, made));   // some that ears.ts would not make
    tri.push(...t); tc.push(t.length);
    if (r() < 0.8) { x += w; } else { x += pick(4000) - 2000; y += pick(4000) - 2000; }
  }
  const per = (f: (i: number) => number) => Array.from({ length: n }, (_, i) => f(i));
  return {
    positions: Float32Array.from(xy), startIndices: Uint32Array.from(si), start: Float32Array.from(per(() => (r() < 0.1 ? 2020 + pick(900) / 128 : 1700 + pick(40000) / 128))),
    end: Float32Array.from(per(i => (i % 50 === 9 ? 2031.5 : 9999))), height: Float32Array.from(per(() => pick(3000) / 100)), kind: Uint8Array.from(per(() => pick(8))),
    tier: Uint8Array.from(per(i => (i > n / 2 ? 1 : 0))), conf: Uint8Array.from(per(i => pick(4) + (i % 31 === 5 ? 128 : 0))), rise: Float32Array.from(per(i => (i % 40 === 3 ? 1999.25 : 0))),
    material: Uint8Array.from(per(() => 0)), surf: Uint8Array.from({ length: n * 3 }, () => pick(256)), cont: Uint8Array.from(per(i => (i % 13 === 1 ? 2 : 0))),
    walls: Uint8Array.from(walls), roofRing: Uint32Array.from(roofRing), roofCode: Uint8Array.from(roofCode), triangles: Uint16Array.from(tri), triangleCount: Uint16Array.from(tc) };
}
const specsOf = (a: Record<string, TypedArray>): Record<string, ArraySpec> => Object.fromEntries(Object.entries(a).map(([k, v]) =>
  [k, { dtype: v.constructor.name.replace('Array', '').toLowerCase(), size: 1, length: v.length, ...(k === 'positions' ? { step: 0.1 } : {}) }]));

describe("the site's packed buildings (buildings_pack.ts)", () => {
  const a = bundle(20000), specs = specsOf(a), { bytes, heights } = packBuildings(a, 0.1);
  const want = { ...a, start: Float32Array.from(a.start, x => (x < WHOLE_BEFORE ? Math.floor(x) : x)) } as Record<string, TypedArray>;
  afterEach(() => { vi.unstubAllGlobals(); });
  const same = (got: Record<string, TypedArray>) => {
    expect(Object.keys(got)).toEqual(Object.keys(a));
    for (const k of Object.keys(a)) { expect(got[k].constructor, k).toBe(want[k].constructor); expect(Buffer.compare(Buffer.from(got[k].buffer), Buffer.from(want[k].buffer)), k).toBe(0); }
  };
  it('gives back every array to the bit, the years before the scene\'s last ones whole', () => {
    const p = new PackedBuildings(specs, { file: '', heights: JSON.parse(JSON.stringify(heights)) as number[] });
    let chunks = 0;
    for (const b of pieces(bytes)) { p.push(b); while (p.next()) chunks++; }
    expect(chunks).toBe(3);
    same(p.arrays());
  });
  it('is read by decodeArrays from one file', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (u: string | URL) => { asked.push(String(u)); return new Response(bytes.slice().buffer as ArrayBuffer); });
    same(await decodeArrays('scene', specs, { file: 'buildings.pack.bin', heights }));
    expect(asked).toHaveLength(1);
  });
  it('says so when the file stops early', () => {
    const p = new PackedBuildings(specs, { file: '', heights });
    p.push(bytes.slice(0, bytes.length - 100));
    while (p.next());
    expect(() => p.arrays()).toThrow(/of 20000 rings/);
  });
});

describe("the site's rearranged float arrays (tools/assemble_site.py delta_planes)", () => {
  // delta_planes of the same eight values, two to a point, in both orders
  const want = [0, 1.5, -0, 2.25, 1e9, -3.125, Infinity, 7];
  const files = [[0, 0, 255, 0, 175, 255, 176, 255, 0, 0, 255, 0, 41, 255, 41, 255, 0, 128, 255, 160, 35, 143, 35, 207, 0, 127, 255, 0, 99, 255, 98, 254],
    [0, 0, 255, 255, 80, 0, 96, 0, 0, 0, 255, 255, 214, 0, 83, 0, 0, 128, 255, 223, 220, 208, 70, 192, 0, 127, 255, 126, 156, 255, 197, 0]];
  for (const order of [1, 2]) it(`come back to the bit, order ${order}`, () => {
    const got = decodeArray(Uint8Array.from(files[order - 1]), { dtype: 'float32', size: 2, length: 8, codec: 'delta-planes', order });
    expect(got).toEqual(Float32Array.from(want));
    expect(Object.is(got[2], -0)).toBe(true);
  });
});
