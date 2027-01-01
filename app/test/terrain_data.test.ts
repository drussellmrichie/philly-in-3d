import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { addCuts, coarser, cutMask, decodeTerrain, decodeTerrainDetail, DetailDecoder, GridPacker, inflate, packedAt, packGrid, stripPoster, type TerrainDetail } from '../src/scene/terrain_data';

/** The encoder of pipeline/terrain.py `export`, in JS: planar residuals of the height in steps, then G. */
function encode(q: Int32Array, g: Uint16Array, nx: number, ny: number): ArrayBuffer {
  const n = nx * ny, buf = new ArrayBuffer(n * 4);
  const res = new Int16Array(buf, 0, n);
  new Uint16Array(buf, n * 2, n).set(g);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
    const i = r * nx + c;
    const p = r === 0 ? (c === 0 ? 0 : q[i - 1]) : c === 0 ? q[i - nx] : q[i - 1] + q[i - nx] - q[i - nx - 1];
    res[i] = q[i] - p;
  }
  return buf;
}

describe('terrain file', () => {
  const nx = 7, ny = 5;
  const q = new Int32Array(nx * ny).map((_, i) => Math.round(80 * Math.sin(i * 0.7)) + (i % nx) * 3 - 20);
  const g = new Uint16Array(nx * ny).map((_, i) => (i % 4 === 0 ? ((1960 - 1600) << 7) | 14 : 0));

  it('decodes heights to cm + 1000 and keeps G', () => {
    const rg = decodeTerrain(encode(q, g, nx, ny), nx, ny, 0.1);
    for (let i = 0; i < nx * ny; i++) {
      expect(rg[i * 2]).toBe(q[i] * 10 + 1000);
      expect(rg[i * 2 + 1]).toBe(g[i]);
    }
  });

  it('inflates a zlib stream', async () => {
    const raw = encode(q, g, nx, ny);
    const z = deflateSync(Buffer.from(raw));
    const back = await inflate(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
    expect(new Uint8Array(back)).toEqual(new Uint8Array(raw));
  });

  it('refuses a payload of the wrong size', () => {
    expect(() => decodeTerrain(new ArrayBuffer(8), nx, ny, 0.1)).toThrow();
  });
});

describe("the site's terrain file (pipeline/terrain_pack.py)", () => {
  // made by tests/test_terrain_pack.py, which checks it is current: partial tiles at both edges, three detail tiles
  const f = JSON.parse(readFileSync(new URL('./terrain_detail_fixture.json', import.meta.url), 'utf8')) as
    { nx: number; ny: number; step_m: number; detail: TerrainDetail; payload: string; cm: number[]; g: number[] };
  const payload = () => { const b = Buffer.from(f.payload, 'base64'); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; };

  it('decodes as the pipeline does: detail tiles exactly, the rest bilinear from the coarse grid', () => {
    const rg = decodeTerrainDetail(payload(), f.nx, f.ny, f.step_m, f.detail);
    for (let i = 0; i < f.nx * f.ny; i++) {
      expect(Math.abs(rg[i * 2] - f.cm[i])).toBeLessThanOrEqual(1);
      expect(rg[i * 2 + 1]).toBe(f.g[i]);
    }
    const t0 = Array.from({ length: f.detail.tile }, (_, i) => i);   // the first tile is a detail tile: exact
    for (const r of t0) for (const c of t0) expect(rg[(r * f.nx + c) * 2]).toBe(f.cm[r * f.nx + c]);
  });

  it('refuses a payload of the wrong size', () => {
    expect(() => decodeTerrainDetail(payload().slice(2), f.nx, f.ny, f.step_m, f.detail)).toThrow();
  });

  it('gives the same grid in strips of rows, from a payload that comes in pieces', () => {
    const whole = decodeTerrainDetail(payload(), f.nx, f.ny, f.step_m, f.detail), b = new Uint8Array(payload()), T = f.detail.tile;
    const d = new DetailDecoder(f.nx, f.ny, f.step_m, f.detail);
    for (let i = 0; i < b.length; i += 777) d.push(b.subarray(i, i + 777));
    d.end();
    for (let y = 0; y < f.ny; y += T) {
      const rows = Math.min(T, f.ny - y);
      expect(d.rows(y, rows)).toEqual(whole.slice(y * f.nx * 2, (y + rows) * f.nx * 2));
    }
  });
});

describe('the mask and the packed copy, made in strips', () => {
  const nx = 45, ny = 70;
  const rg = new Uint16Array(nx * ny * 2);
  for (let i = 0; i < nx * ny; i++) { rg[i * 2] = 1000 + Math.round(900 * Math.sin(i * 0.013)) + (i % 7); rg[i * 2 + 1] = i % 97 < 5 ? ((100 + (i % 300)) << 7) | (i % 128) : 0; }
  it('are what the whole grid gives', () => {
    const cut = cutMask(new Uint16Array(nx * ny * 2), nx, ny), p = new GridPacker(nx, ny);
    for (let y = 0; y < ny; y += 32) {
      const rows = Math.min(32, ny - y), s = rg.slice(y * nx * 2, (y + rows) * nx * 2);
      addCuts(cut, s, nx, y, rows); p.add(s, y, rows);
    }
    expect(cut).toEqual(cutMask(rg, nx, ny));
    const a = p.done(), b = packGrid(rg, nx, ny);
    expect(a).toEqual(b);
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      expect(packedAt(a.h, a.nbx, c, r)).toBe(rg[(r * nx + c) * 2]);
      expect(packedAt(a.g, a.nbx, c, r)).toBe(rg[(r * nx + c) * 2 + 1]);
    }
  });
});

describe('the ground in cells of twice the side', () => {
  it('takes the mean height, and a date where two of the four cells have one', () => {
    const g = (year: number, d: number) => (year << 7) | (d & 127);
    // two cells wide, one pair of rows; then a third column and row, left out
    const h = [1000, 1010, 2000, 2000, 9999, 1020, 1030, 2000, 2004, 9999, 9, 9, 9, 9, 9];
    const G = [g(250, -4), 0, g(200, 9), 0, 0, 0, g(250, -6), 0, 0, 0, 0, 0, 0, 0, 0];
    const rg = Uint16Array.from(h.flatMap((v, i) => [v, G[i]]));
    expect(Array.from(coarser(rg, 5, 3))).toEqual([1015, g(250, -5), 2001, 0]);
  });
});

describe('strips to the page', () => {
  it('no more than three wait unanswered', async () => {
    let posted = 0;
    const p = stripPoster(() => { posted++; });
    const all = (async () => { for (let y = 0; y < 5; y++) await p.give(new Uint16Array(2), y, 1); })();
    const settle = () => new Promise(r => setTimeout(r, 0));
    await settle(); expect(posted).toBe(3);
    p.answered(); await settle(); expect(posted).toBe(4);
    p.answered(); await all; expect(posted).toBe(5);
  });
});
