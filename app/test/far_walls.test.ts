import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAY, BAY_SHADE, FINISH, finishShare, finishSpan } from '../src/scene/look/fronts';
import { pickRanges } from '../src/scene/building_cut';
import { SEED_VS, splitRanges } from '../src/scene/far_walls';
import { SWITCH_YEARS as COMES_IN } from '../src/scene/look/buildings';
import { SURF_YEAR0 } from '../src/scene/look/materials';
import { bakeFarWalls, BASE_FROM, NO_ROOF, SWITCH_YEARS, TOP_STEP, YEAR0, Z_STEP, type FarWallsJob } from '../src/scene/far_walls_bake';

/** A tile of rectangles, clockwise and closed: [x0, y0, x1, y1, height, base?, start?, end?]. */
type Box = [number, number, number, number, number, number?, number?, number?];
function job(boxes: Box[], o: { code?: number[]; ring?: number[][]; look?: number; blocks?: number[] } = {}): FarWallsJob {
  const rings = o.ring ?? boxes.map(([a, b, c, d]) => [a, b, a, d, c, d, c, b, a, b]), n = boxes.length, starts = new Uint32Array(n + 1);
  rings.forEach((r, i) => { starts[i + 1] = starts[i] + r.length / 2; });
  const each = (f: (i: number) => number[]) => boxes.flatMap((_, i) => f(i));
  return { key: 1, starts, xy: Float32Array.from(rings.flat()), height: Float32Array.from(boxes.map(b => b[4])), base: Float32Array.from(boxes.map(b => b[5] ?? 0)), years: Float32Array.from(each(i => [boxes[i][6] ?? 1900, boxes[i][7] ?? 1e6])),
    fill: Uint8Array.from(each(() => [150, 90, 70, 255])), wall: Uint8Array.from(each(() => [0, 0, 0, 0])), roofA: Uint8Array.from(each(() => [80, 80, 80, 0])), roofB: Uint8Array.from(each(() => [80, 80, 80, 0])),
    look: Float32Array.from(each(() => [o.look ?? 2, 0, 0])), code: Uint8Array.from({ length: starts[n] }, (_, v) => o.code?.[v] ?? 1), first: Uint32Array.from(o.blocks ?? [0, n]), year: 2026, fade: 1.5 };
}
const walls = (j: FarWallsJob) => {
  const r = bakeFarWalls(j), out = [];
  for (let i = 0; i < r.data.length; i += 4) {
    const [a, b, z, c] = r.data.subarray(i, i + 4), at = (v: number) => [r.x0 + (v & 65535) * r.step, r.y0 + (v >>> 16) * r.step];
    out.push({ a: at(a), b: at(b), foot: (z & 65535) * Z_STEP + BASE_FROM, top: (z >>> 16) * Z_STEP + BASE_FROM, rgb: [c & 255, (c >> 8) & 255, (c >> 16) & 255], glass: (c >>> 24) & 31 });
  }
  return { r, out };
};

describe('the far walls of a tile', () => {
  it('keeps the four walls of a house that stands alone, corner for corner', () => {
    const { r, out } = walls(job([[0, 0, 6, 12, 9, 3]]));
    expect(out).toHaveLength(4);
    for (const w of out) { expect(w.foot).toBeCloseTo(3, 1); expect(w.top).toBeCloseTo(12, 1); }
    expect(out[0].a[0]).toBeCloseTo(0, 2); expect(out[0].b[1]).toBeCloseTo(12, 2);
    expect(r.covered).toBe(0);
  });
  it('leaves out the walls between two houses of one height, and keeps what stands over a lower one', () => {
    expect(walls(job([[0, 0, 6, 12, 9], [6, 0, 12, 12, 9]])).out).toHaveLength(6);
    const { out } = walls(job([[0, 0, 6, 12, 9], [6, 0, 12, 12, 6]]));
    expect(out).toHaveLength(7);
    const over = out.filter(w => w.foot > 1);
    expect(over).toHaveLength(1);
    expect(over[0].foot).toBeGreaterThan(5); expect(over[0].foot).toBeLessThanOrEqual(6); expect(over[0].top).toBeCloseTo(9, 1);
  });
  it('keeps a wall that a neighbour covers only along part of it', () => {
    expect(walls(job([[0, 0, 6, 12, 9], [6, 0, 12, 5, 9]])).out).toHaveLength(8 - 1);   // the short one's wall is covered, the long one's is not
  });
  it('makes one wall of those in one line', () => {
    const { out } = walls(job([[0, 0, 6, 12, 9]], { ring: [[0, 0, 0, 4, 0.05, 8, 0, 12, 6, 12, 6, 0, 0, 0]] }));
    expect(out).toHaveLength(4);
    expect(out[0].b[1]).toBeCloseTo(12, 2);
  });
  it('in a trial, makes one wall of those further off a line, and leaves out a short one', () => {
    // a corner 0.4 m off the line of its wall, and a jog of 0.8 m
    const ring = [[0, 0, 0, 4, 0.4, 8, 0, 12, 6, 12, 6, 6, 6.8, 6, 6.8, 0, 0, 0]];
    expect(walls(job([[0, 0, 6.8, 12, 9]], { ring })).out).toHaveLength(7);
    expect(walls({ ...job([[0, 0, 6.8, 12, 9]], { ring }), lineM: 0.5 }).out).toHaveLength(6);
    const { r, out } = walls({ ...job([[0, 0, 6.8, 12, 9]], { ring }), lineM: 0.5, leastLenM: 1 });
    expect(out).toHaveLength(5);
    expect(r.covered).toBe(1);
  });
  it('leaves out what does not stand, which covers nothing, and keeps a block near while a building in it fades', () => {
    const { r, out } = walls(job([[0, 0, 6, 12, 9], [6, 0, 12, 12, 9, 0, 1900, 2000], [50, 0, 56, 12, 9, 0, 2025.5]], { blocks: [0, 2, 3] }));
    expect(out).toHaveLength(8);
    expect([...r.busy]).toEqual([0, 1]);
    expect([...r.first]).toEqual([0, 4, 8]);
  });
  it('lays each roof on its outline a little under the walls, and none where nothing stands', () => {
    const { r } = walls(job([[0, 0, 6, 12, 9, 3], [20, 0, 26, 12, 9, 0, 1900, 2000]])), corner = (v: number) => [r.x0 + (r.tops[v * 2] & 65535) * r.step, r.y0 + (r.tops[v * 2] >>> 16) * r.step];
    expect(corner(2)[0]).toBeCloseTo(6, 2); expect(corner(2)[1]).toBeCloseTo(12, 2);
    expect((r.tops[5] >>> 20) * TOP_STEP + BASE_FROM).toBeCloseTo(12 - 0.315, 0);
    expect([...r.tops.subarray(10)].filter((_, i) => i % 2).every(w => w === NO_ROOF)).toBe(true);
  });
  it('marks a block with a wide flat roof, whose roofs stay near, and not a block of houses', () => {
    const { r } = walls(job([[0, 0, 6, 12, 9], [6, 0, 12, 12, 9], [100, 0, 130, 30, 9]], { blocks: [0, 2, 3] }));
    expect([...r.wide]).toEqual([0, 1]);
  });
  it('counts later surfaces from the year the shader does', () => { expect([YEAR0, SWITCH_YEARS]).toEqual([SURF_YEAR0, COMES_IN]); });
  it('gives a shopfront its darker ground floor as a wall of its own, and a party wall none', () => {
    const { out } = walls(job([[0, 0, 6, 12, 9]], { look: 3, code: [1, 2, 3, 3, 0] })), front = out.filter(w => Math.abs(w.a[0]) < 0.01 && Math.abs(w.b[0]) < 0.01);
    expect(out).toHaveLength(5);
    expect(front.map(w => [w.foot, w.top].map(z => +z.toFixed(1)))).toEqual([[0, 3.9], [3.9, 9]]);
    expect(front[0].rgb[0]).toBeLessThan(front[1].rgb[0] * 0.7);
  });
  it('hashes the houses by the near shader\'s own line', () => {
    const line = SEED_VS.split('\n').find(l => l.includes('43758'))!.trim();
    expect(readFileSync('src/scene/look/buildings.ts', 'utf8')).toContain(line);
  });
  it('gives a front glass and a party wall none', () => {
    const { out } = walls(job([[0, 0, 6, 12, 9]], { code: [1, 2, 1, 2, 0] }));
    expect(out[0].glass).toBeGreaterThan(0); expect(out[1].glass).toBe(0);
  });
});

describe('a tile drawn part near, part far', () => {
  it('draws every block in view once, one way', () => {
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 300; t++) {
      const nb = 1 + Math.floor(rnd() * 14), first = Array.from({ length: nb + 1 }, (_, i) => i * 3), see = Array.from({ length: nb }, () => rnd() < 0.7), far = Array.from({ length: nb }, () => (rnd() < 0.5 ? 1 : 0)), n = Math.ceil(rnd() * nb * 3);
      const { near, far: away } = splitRanges(first, n, k => see[k], far, 2, 2);
      const drawn = Array.from({ length: nb }, () => [0, 0]);
      for (let i = 0; i < near.length; i += 2) for (let k = 0; k < nb; k++) if (near[i] <= first[k] && near[i + 1] > first[k]) drawn[k][0]++;
      for (let i = 0; i < away.length; i += 2) for (let k = away[i]; k < away[i + 1]; k++) drawn[k][1]++;
      for (let k = 0; k < nb; k++) {
        if (see[k] && first[k] < n) expect(drawn[k]).toEqual(far[k] ? [0, 1] : [1, 0]);
        expect(drawn[k][0] + drawn[k][1]).toBeLessThanOrEqual(see[k] ? 1 : 2);
        if (!see[k] && drawn[k][0]) expect(drawn[k][1]).toBe(0);
      }
      if (!far.some(Boolean)) expect(near).toEqual(pickRanges(first, n, k => see[k], 2, 2));
    }
  });
});

describe('a front painted or refaced by rule (look/fronts.ts), far off', () => {
  const box: Box[] = [[0, 0, 6, 12, 8]];
  const painted = (code: number, tone = [75, 90, 140], codes = [3, 1, 3, 3, 0]) => { const j = job(box, { code: codes }); j.wall.set([...tone, 0]); j.roofB[3] = code; return walls(j).out.map(w => w.rgb); };
  const bare = walls(job(box, { code: [3, 1, 3, 3, 0] })).out.map(w => w.rgb);
  it('keeps its paint on the street front and nowhere else', () => {
    const all = painted(FINISH.front);
    for (const k of [0, 2, 3]) expect(all[k]).toEqual(bare[k]);
    expect(all[1][0]).toBeLessThan(bare[1][0] - 10); expect(all[1][2]).toBeGreaterThan(bare[1][2] + 10);
  });
  it('takes the paint by the share of the wall the near shader paints', () => {
    // the mean over the wall of what the shader does at each place, against the share the far wall takes
    for (const code of Object.values(FINISH)) for (const [top, len, from] of [[8, 5, 0], [9, 6, 0], [7.5, 4.5, 2]]) {
      const s = finishSpan(code, top)!; let paint = 0, shade = 0, n = 0;
      for (let y = from + 0.005; y < top; y += 0.01) for (let x = 0.025; x < len; x += 0.05) {
        const across = Math.min(x, len - x) > s.side; n++;
        if (across && y > s.from && y < s.to) paint++;
        if (code === FINISH.upper && across && y > BAY.from - BAY.lip && y < BAY.from) shade++;
      }
      const f = finishShare(code, top, len, from);
      expect(f.paint).toBeCloseTo(paint / n, 1); expect(f.shade).toBeCloseTo(shade / n, 1);
    }
    expect(BAY_SHADE).toBeLessThan(1);
  });
  it('leaves the front alone where the byte holds no finish', () => { expect(painted(0)).toEqual(bare); expect(painted(FINISH.upper + 1)).toEqual(bare); });
});
