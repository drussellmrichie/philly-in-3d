import { describe, expect, it } from 'vitest';
import { drapeGround, groundAt, type TerrainData } from '../src/scene/terrain';

// a 6 x 5 grid of 5 m cells; two cells cut 3 m in 1884 and 1910, one filled 2 m in 1950
function grid(): TerrainData {
  const nx = 6, ny = 5, rg = new Uint16Array(nx * ny * 2);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) rg[(j * nx + i) * 2] = Math.round((10 + i * 0.7 + j * 0.3) * 100) + 1000;
  const dated = (i: number, j: number, year: number, dm: number) => {
    let d = Math.round(dm / 0.5); if (d < 0) d += 128;
    rg[(j * nx + i) * 2 + 1] = ((year - 1600) << 7) | d;
  };
  dated(2, 2, 1884, 3); dated(3, 2, 1910, 3); dated(4, 3, 1950, -2);
  return { x0: 100, y0: 200, nx, ny, cell_m: 5, rg };
}

describe('drapeGround', () => {
  const t = grid();
  const pts: [number, number][] = [];
  for (let k = 0; k < 60; k++) pts.push([100 + 2 + (k * 7.3) % 26, 200 + 2 + (k * 4.1) % 21]);
  const pos = new Float32Array(pts.flat());
  const g = drapeGround(t, pos, 2);

  it('gives the ground before any change and today\'s, as groundAt does', () => {
    pts.forEach(([x, y], v) => {
      const X = Math.fround(x), Y = Math.fround(y);
      expect(g[v * 4]).toBeCloseTo(groundAt(t, X, Y, 0), 3);
      expect(g[v * 4 + 1]).toBeCloseTo(groundAt(t, X, Y, 9999), 3);
    });
  });

  it('the year of the ground is the one before until the first dated corner, today\'s after the last', () => {
    let straddle = 0;
    pts.forEach(([x, y], v) => {
      const X = Math.fround(x), Y = Math.fround(y), lo = g[v * 4 + 2], hi = g[v * 4 + 3];
      for (const year of [1700, 1884, 1900, 1910, 1949, 1950, 2026]) {
        const want = groundAt(t, X, Y, year);
        if (year < lo) expect(g[v * 4]).toBeCloseTo(want, 3);
        else if (year >= hi) expect(g[v * 4 + 1]).toBeCloseTo(want, 3);
        else straddle++;
      }
      if (lo > hi) expect(g[v * 4]).toBe(g[v * 4 + 1]);   // no dated corner: one ground
    });
    expect(straddle).toBeGreaterThan(0);
  });

  it('repeats the last vertex once, for a path\'s last segment', () => {
    expect(g.length).toBe((pts.length + 1) * 4);
    expect(Array.from(g.slice(-4))).toEqual(Array.from(g.slice(-8, -4)));
  });
});
