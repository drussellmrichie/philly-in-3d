import { describe, expect, it } from 'vitest';
import { cutMask } from '../src/scene/terrain_data';

// The CPU twin of the shader's tg_cut_texel (terrain.ts): how far a dated cut has taken a cell down by the year.
function cutTexel(rg: Uint16Array, nx: number, c: number, r: number, year: number): number {
  const g = rg[(r * nx + c) * 2 + 1], yr = g >> 7;
  if (yr === 0 || year < yr + 1600) return 0;
  let d = g & 127; if (d > 63) d -= 128;
  return Math.max(d, 0) * 0.5;
}

describe('cutMask', () => {
  it('marks every block where one of the four cells a read touches has a cut dug by the year', () => {
    const nx = 70, ny = 53, B = 8;
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32);
    const rg = new Uint16Array(nx * ny * 2);
    for (let i = 0; i < nx * ny; i++) {
      if (rnd() < 0.02) {   // a dated cell: a cut or a fill, in a year from 1650 to 2100
        const yr = 50 + Math.floor(rnd() * 450), d = Math.floor(rnd() * 40) - 20;
        rg[i * 2 + 1] = (yr << 7) | (d & 127);
      }
    }
    const m = cutMask(rg, nx, ny, B);
    expect([m.nbx, m.nby]).toEqual([Math.ceil(nx / B), Math.ceil(ny / B)]);
    let skipped = 0, kept = 0;
    for (const year of [1700, 1900, 2026, 2100]) {
      for (let r = 0; r < ny - 1; r++) for (let c = 0; c < nx - 1; c++) {
        const any = cutTexel(rg, nx, c, r, year) + cutTexel(rg, nx, c + 1, r, year) + cutTexel(rg, nx, c, r + 1, year) + cutTexel(rg, nx, c + 1, r + 1, year) > 0;
        const v = m.year[Math.floor(r / B) * m.nbx + Math.floor(c / B)];
        const skip = v === 0 || year < v + 1600;
        if (skip) { expect(any).toBe(false); skipped++; } else kept++;
      }
    }
    // the mask skips something, or the test shows nothing
    expect(skipped).toBeGreaterThan(0);
    expect(kept).toBeGreaterThan(0);
  });

  it('is empty where there are only fills', () => {
    const rg = new Uint16Array(32 * 32 * 2);
    for (let i = 0; i < 32 * 32; i++) rg[i * 2 + 1] = (300 << 7) | (-5 & 127);
    expect(cutMask(rg, 32, 32, 16).year.every(v => v === 0)).toBe(true);
  });
});
