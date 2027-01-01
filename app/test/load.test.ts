import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { type ArraySpec, decodeArray, deltaVarint, gunzip, joinBuffers } from '../src/load';

describe('array parts (load.ts, pipeline/binio.py)', () => {
  it('joins parts end to end, so a split array reads as the whole', () => {
    const whole = new Float32Array([1, 2, 3, 4, 5, 6, 7]);
    const bytes = new Uint8Array(whole.buffer);
    const parts = [bytes.slice(0, 8).buffer, bytes.slice(8, 24).buffer, bytes.slice(24).buffer];
    expect(Array.from(new Float32Array(joinBuffers(parts)))).toEqual(Array.from(whole));
  });
  it('returns a single buffer as it is', () => {
    const b = new ArrayBuffer(8);
    expect(joinBuffers([b])).toBe(b);
  });
});

describe('gunzip (tools/assemble_site.py gzips the hosted binaries)', () => {
  const values = new Float32Array([1.5, -2.25, 1e6, 0]);
  const raw = values.buffer.slice(0);
  const gz = (b: ArrayBuffer | Uint8Array) => { const z = gzipSync(new Uint8Array(b)); return z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength); };
  it('inflates a gzipped array to the same values', async () => {
    expect(Array.from(new Float32Array(await gunzip(gz(raw))))).toEqual(Array.from(values));
  });
  it('keeps bytes that were already decoded on the way', async () => {
    expect(await gunzip(raw)).toBe(raw);
  });
  it('inflates each gzipped part, then joins them', async () => {
    const whole = new Float32Array([1, 2, 3, 4, 5, 6, 7]);
    const bytes = new Uint8Array(whole.buffer);
    const parts = await Promise.all([bytes.slice(0, 12), bytes.slice(12)].map(b => gunzip(gz(b))));
    expect(Array.from(new Float32Array(joinBuffers(parts)))).toEqual(Array.from(whole));
  });
});

describe('quantized positions (load.ts deltaVarint)', () => {
  it('decodes binio.encode_delta_varint bit for bit (fixture: tests/test_binio_codec.py)', () => {
    const bytes = Uint8Array.from([246, 1, 113, 0, 0, 143, 137, 12, 148, 236, 18, 154, 135, 12, 161, 235, 18]);
    const want = Float32Array.from([12.3, -5.7, 12.3, -5.7, -9876.5, 15432.1, 0, 0]);
    expect(Array.from(deltaVarint(bytes, 2, 0.1, 8))).toEqual(Array.from(want));
  });
  it('refuses bytes that do not match the length', () => {
    expect(() => deltaVarint(Uint8Array.from([246, 1, 113, 0]), 2, 0.1, 2)).toThrow(/left/);
  });
});

describe('the other stored forms (load_decode.ts decodeArray; pipeline/binio.py)', () => {
  const spec = (s: Partial<ArraySpec>): ArraySpec => ({ dtype: 'float32', size: 1, length: 0, ...s });
  it('decodes startIndices and indices to whole numbers of their type', () => {
    // 0, 4, 9, 70009 as steps 0, 4, 5, 70000, zigzagged: 0, 8, 10, 140000
    const got = decodeArray(Uint8Array.from([0, 8, 10, 224, 197, 8]), spec({ dtype: 'uint32', length: 4, codec: 'delta-varint', step: 1 }));
    expect(got).toEqual(new Uint32Array([0, 4, 9, 70009]));
  });
  it('puts each ring\'s closing vertex back', () => {
    // rings (1, 2) (3, 2) (3, 5) and (0, 0) (0, 1) (2, 0) at step 0.5, their last vertices left out
    const steps = [2, 4, 4, 0, 0, 6, -6, -10, 0, 2, 4, -2].map(d => (d < 0 ? -2 * d - 1 : 2 * d));
    const s = spec({ size: 2, length: 16, codec: 'delta-varint', step: 0.5, closed: true });
    const want = [1, 2, 3, 2, 3, 5, 1, 2, 0, 0, 0, 1, 2, 0, 0, 0];
    expect(Array.from(decodeArray(Uint8Array.from(steps), s, new Uint32Array([0, 4, 8])))).toEqual(want);
    expect(() => decodeArray(Uint8Array.from(steps), s)).toThrow(/startIndices/);
    expect(() => decodeArray(Uint8Array.from(steps), s, new Uint32Array([0, 4]))).toThrow(/rings/);
    expect(() => decodeArray(Uint8Array.from([...steps, 0]), s, new Uint32Array([0, 4, 8]))).toThrow(/left/);
  });
  it('looks a table\'s elements up, one byte each or two', () => {
    const small = new Uint8Array(12 + 4);
    small.set(new Uint8Array(new Float32Array([1.5, 7, Infinity]).buffer)); small.set([2, 0, 1, 0], 12);
    expect(Array.from(decodeArray(small, spec({ length: 4, codec: 'table', values: 3 })))).toEqual([Infinity, 1.5, 7, 1.5]);
    const values = Float32Array.from({ length: 300 }, (_, i) => i / 4), at = new Uint16Array([299, 0, 256]);
    const big = new Uint8Array(1200 + 6);
    big.set(new Uint8Array(values.buffer)); big.set(new Uint8Array(at.buffer), 1200);
    expect(Array.from(decodeArray(big, spec({ length: 3, codec: 'table', values: 300 })))).toEqual([74.75, 0, 64]);
    expect(() => decodeArray(big, spec({ length: 4, codec: 'table', values: 300 }))).toThrow(/elements/);
  });
  it('refuses a codec it does not know', () => {
    expect(() => decodeArray(new Uint8Array(4), spec({ length: 1, codec: 'newer' as never }))).toThrow(/newer/);
  });
});
