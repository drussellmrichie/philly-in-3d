import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { BAY_TONES, FACING_TONES, FINISH, frontOf, PAINTS, rowOf } from '../src/scene/look/fronts';
import { rowCorners } from '../src/scene/look/rows';
import { areaOf, BASE_CODE_MAX, BASE_STEP_M, BUILDER_M, builderOf, MATERIAL, materialOf, ridgeOf, ROOF, ROOF_CLASS, ROOF_TONES, ROW_JITTER, roofClassOf, roofToneByBand, surfaceArrays, surveyedTone, WALL_CLASS, WALL_TONE_MAX_LUM, WALL_TONES } from '../src/scene/look/materials';

const rect = (w: number, d: number, angle = 0) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  const pts = [[0, 0], [w, 0], [w, d], [0, d]].map(([x, y]) => [x * c - y * s + 100, x * s + y * c + 50]);
  return pts.flat();
};

const rect0 = 0; void rect0;
describe('materials (DESIGN.md 10.3)', () => {
  it('assigns materials by kind, year, and height', () => {
    expect(materialOf(1, 1800, 10)).toBe(MATERIAL.brick);
    expect(materialOf(2, 1900, 8)).toBe(MATERIAL.lightMasonry);
    expect(materialOf(6, 1900, 20)).toBe(MATERIAL.stone);
    expect(materialOf(5, 1900, 12)).toBe(MATERIAL.stone);   // a loft: an old factory of several floors
    expect(materialOf(5, 1900, 8)).toBe(MATERIAL.shed);
    expect(materialOf(5, 1950, 12)).toBe(MATERIAL.shed);
    expect(materialOf(5, 1900, 12, 40_000)).toBe(MATERIAL.shed);        // a pier's or railroad's long shed
    expect(areaOf([0, 0, 4, 0, 4, 3, 0, 3], 0, 4)).toBe(12);
    expect(materialOf(4, 1930, 80)).toBe(MATERIAL.commercialMasonry);
    expect(materialOf(7, 1970, 120)).toBe(MATERIAL.curtainWall);
    expect(materialOf(4, 1970, 12)).toBe(MATERIAL.commercialMasonry);
  });

  it('gives pitched roofs to early low houses and detached houses only', () => {
    expect(roofClassOf(1, 1790, 10)).toBe(ROOF.pitched);
    expect(roofClassOf(1, 1790, 20)).toBe(ROOF.tar);
    expect(roofClassOf(1, 1880, 10)).toBe(ROOF.tar);
    expect(roofClassOf(2, 1960, 7)).toBe(ROOF.pitched);
    expect(roofClassOf(1, 1960, 9)).toBe(ROOF.membrane);
    expect(roofClassOf(7, 1930, 150)).toBe(ROOF.membrane);
  });

  it('runs a row ridge along the short axis (parallel to the front) through the centroid', () => {
    // 5 m front along x, 12 m deep along y: the ridge runs along x, so its normal points along y
    const xy = rect(5, 12);
    const [angle, offset] = ridgeOf(xy, 0, 4, true);
    expect(Math.abs(Math.sin(angle))).toBeCloseTo(1, 5);
    expect(offset).toBeCloseTo(Math.sin(angle) * (50 + 6), 4);
  });

  it('runs a detached ridge along the long axis, at any rotation', () => {
    const a = 0.6;
    const [angle] = ridgeOf(rect(12, 8, a), 0, 4, false);
    // the normal is perpendicular to the long side, which runs at angle a
    expect(Math.abs(Math.cos(angle - (a + Math.PI / 2)))).toBeCloseTo(1, 5);
  });
});

describe('wall and roof classes (pipeline/materials.py; DESIGN.md 10.3)', () => {
  it('has a tone for every class', () => {
    for (const id of Object.values(WALL_CLASS)) expect(WALL_TONES[id]?.length, `wall ${id}`).toBeGreaterThan(0);
    for (const id of Object.values(ROOF_CLASS)) expect(ROOF_TONES[id]?.length, `roof ${id}`).toBeGreaterThan(0);
  });

  // two buildings: an extant frame house of 1850 sided in 1965 and re-roofed white the same year; a reconstructed
  // house of hand-made brick with a shingle roof and no later surface
  const surf = new Uint8Array([
    WALL_CLASS.frame | (1 << 4), ROOF_CLASS.tin | (ROOF_CLASS.reflective << 3), 165,
    WALL_CLASS.brick_early, ROOF_CLASS.wood_shingle | (ROOF_CLASS.wood_shingle << 3), 0,
  ]);
  const d: LayerData = {
    count: 2, meta: {},
    arrays: {
      positions: new Float32Array([0, 0, 5, 0, 5, 12, 0, 12, 100, 0, 105, 0, 105, 12, 100, 12]), startIndices: new Uint32Array([0, 4, 8]),
      tier: new Uint8Array([0, 2]), kind: new Uint8Array([1, 8]), start: new Float32Array([1850, 1760]), height: new Float32Array([9, 7]), surf,
    },
  };
  const s = surfaceArrays(d);
  const has = (tones: number[][], t: ArrayLike<number>) => tones.some(x => x[0] === t[0] && x[1] === t[1] && x[2] === t[2]);
  it('decodes the packed classes and the change year', () => {
    expect(has(WALL_TONES[WALL_CLASS.frame], s.color.subarray(0, 3))).toBe(true);
    expect(has(WALL_TONES[WALL_CLASS.siding], s.wall.subarray(0, 3))).toBe(true);
    expect(has(ROOF_TONES[ROOF_CLASS.tin], s.roofA.subarray(0, 3))).toBe(true);
    expect(has(ROOF_TONES[ROOF_CLASS.reflective], s.roofB.subarray(0, 3))).toBe(true);
    expect(s.wall[3]).toBe(165);
    expect(s.roofB[3]).toBe(0);     // the roof follows the wall's year; this byte is for what the front carries
  });
  it('keeps a building with no later surface the same before and after', () => {
    expect(s.wall[7]).toBe(0);
    expect([...s.wall.subarray(4, 7)]).toEqual([...s.color.subarray(4, 7)]);
    expect([...s.roofB.subarray(4, 7)]).toEqual([...s.roofA.subarray(4, 7)]);
  });
  it('falls back to kind and date in a bundle without classes', () => {
    const { surf: _, ...arrays } = d.arrays;
    const f = surfaceArrays({ ...d, arrays });
    // brick takes a shade of its own by the row: one of its class's tones, or up to ROW_JITTER darker in a channel
    const near = WALL_TONES[WALL_CLASS.brick_pressed].some(t => t.every((v, k) => f.color[k] <= v && f.color[k] >= Math.floor(v * (1 - ROW_JITTER))));
    expect(near).toBe(true);
    expect(f.wall[3]).toBe(0);
  });
  it('draws flat tones by kind with illustrative detail off: no class by share, no variant, no later surface', () => {
    const f = surfaceArrays(d, false);
    expect([...f.color.subarray(0, 3)]).toEqual(WALL_TONES[WALL_CLASS.brick_pressed][0]);   // the frame house's class came by share
    expect([...f.roofA.subarray(0, 3)]).toEqual([...f.roofB.subarray(0, 3)]);
    expect(f.wall[3]).toBe(0);
    expect(f.roofB[3]).toBe(0);
  });
  it('draws a surveyed facade in its own colour, darkened like a pale wall, with illustrative detail on and off', () => {
    expect(Math.round(WALL_TONE_MAX_LUM)).toBe(150);
    const lum = (t: ArrayLike<number>) => 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
    const tan = surveyedTone([0xcd, 0xbd, 0x9f]);
    expect(lum(tan)).toBeLessThanOrEqual(WALL_TONE_MAX_LUM + 0.5);
    expect(tan[0] > tan[1] && tan[1] > tan[2]).toBe(true);                      // still a warm tan, not a grey
    expect(surveyedTone([0x4a, 0x7a, 0x64])).toEqual([0x4a, 0x7a, 0x64]);       // a dark green is drawn as surveyed
    // the first building with the Tavern's tan and its 12 ft (3.66 m) green base; the second surveyed brick, no base
    const meta = { surveyed_walls: [[0, 0xcd, 0xbd, 0x9f, 0x4a, 0x7a, 0x64, 3.66], [1, 0x8a, 0x46, 0x36, 0, 0, 0, 0]] };
    for (const byRule of [true, false]) {
      const f = surfaceArrays({ ...d, meta }, byRule);
      expect([...f.color.subarray(0, 3)]).toEqual(tan);
      expect([...f.wall.subarray(0, 4)]).toEqual([0x4a, 0x7a, 0x64, 0]);       // the base's colour, never switched to
      expect([...f.roofA.subarray(0, 3)]).toEqual([...f.roofB.subarray(0, 3)]);  // today's roof throughout
      expect(f.roofB[3]).toBe(Math.round(3.66 / BASE_STEP_M));
      expect([...f.color.subarray(4, 7)]).toEqual([0x8a, 0x46, 0x36]);
      expect([...f.wall.subarray(4, 7)]).toEqual([0x8a, 0x46, 0x36]);
      expect(f.roofB[7]).toBe(0);
    }
  });
  it('draws a dome in its sourced colour, walls and roof, with illustrative detail on and off', () => {
    for (const byRule of [true, false]) {
      const f = surfaceArrays({ ...d, meta: { sourced_tops: [[1, 112, 162, 142, 1]] } }, byRule), plain = surfaceArrays({ ...d, meta: {} }, byRule);
      for (const k of ['color', 'wall', 'roofA', 'roofB'] as const) {
        expect([...f[k].subarray(4, 7)]).toEqual([112, 162, 142]);
        expect([...f[k].subarray(0, 4)]).toEqual([...plain[k].subarray(0, 4)]);   // its neighbour is untouched
      }
      const drum = surfaceArrays({ ...d, meta: { sourced_tops: [[1, 112, 162, 142, 0]] } }, byRule);   // the roof alone
      expect([...drum.roofB.subarray(4, 7)]).toEqual([112, 162, 142]);
      expect([...drum.color.subarray(4, 7)]).toEqual([...plain.color.subarray(4, 7)]);
    }
  });
  it('picks the variant of a measured roof by its tone band, darkest to lightest', () => {
    const lum = (t: ArrayLike<number>) => 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
    const white = ROOF_CLASS.reflective;
    const lums = ROOF_TONES[white].map(lum);
    expect(lum(roofToneByBand(white, 1))).toBe(Math.min(...lums));
    expect(lum(roofToneByBand(white, 3))).toBe(Math.max(...lums));
    // band 3 in the spare bits of byte 1: the white roof today takes the lightest variant; the class bits still decode
    const banded = new Uint8Array(surf);
    banded[1] = ROOF_CLASS.tin | (white << 3) | (3 << 6);
    const b = surfaceArrays({ ...d, arrays: { ...d.arrays, surf: banded } });
    expect([...b.roofB.subarray(0, 3)]).toEqual([...roofToneByBand(white, 3)]);
    expect(has(ROOF_TONES[ROOF_CLASS.tin], b.roofA.subarray(0, 3))).toBe(true);
  });
});

describe('rows built together', () => {
  // a row of 20 houses, no two of one year, as the assessor's often are
  const n = 20, x0 = 331, house = (i: number) => [x0 + i * 5, 10, x0 + i * 5 + 5, 10, x0 + i * 5 + 5, 22, x0 + i * 5, 22];
  const row: LayerData = { count: n, meta: {}, arrays: {
    positions: Float32Array.from(Array.from({ length: n }, (_, i) => house(i)).flat()), startIndices: Uint32Array.from({ length: n + 1 }, (_, i) => i * 4),
    tier: new Uint8Array(n), kind: new Uint8Array(n).fill(1), start: Float32Array.from({ length: n }, (_, i) => 1900 + i), height: new Float32Array(n).fill(8),
    surf: Uint8Array.from(Array.from({ length: n }, () => [WALL_CLASS.brick_pressed, 0, 0]).flat()) } };
  it('are rows by where they stand, broken here and there', () => {
    const x = Float32Array.from({ length: n }, (_, i) => house(i)[0]), y = new Float32Array(n).fill(10);
    expect(new Set(rowCorners(row, () => true, x, y).x).size).toBeLessThan(5);
    expect([...rowCorners(row, () => false, x, y).x]).toEqual([...x]);
  });
  it('stand round one builder\'s point a few streets at a time', () => {
    const at = new Set<string>();
    for (let x = 0; x < 2000; x += 20) for (let y = 0; y < 2000; y += 20) at.add(builderOf(x, y).join());
    const each = 2000 * 2000 / at.size;
    expect(each).toBeGreaterThan(0.6 * BUILDER_M ** 2);
    expect(each).toBeLessThan(1.2 * BUILDER_M ** 2);
  });
  it('take one brick, whatever class of brick each house was given, and no year on a finished front', () => {
    const surf = Uint8Array.from(Array.from({ length: n }, (_, i) => [i % 4 ? WALL_CLASS.brick_pressed : WALL_CLASS.brick_buff, 3, 0]).flat());
    const s = surfaceArrays({ ...row, arrays: { ...row.arrays, surf } }), tally = new Set<string>();
    for (let i = 0; i < n; i++) {
      const at = (a: Uint8Array): string => a.subarray(i * 4, i * 4 + 3).join();
      tally.add(at(s.color));
      expect(s.wall[i * 4 + 3]).toBe(0);
      if (s.roofB[i * 4 + 3] === 0) expect(at(s.wall)).toBe(at(s.color));
      else expect([FINISH.front, FINISH.ground, FINISH.upper]).toContain(s.roofB[i * 4 + 3]);
    }
    expect(tally.size).toBeLessThan(5);   // as many bricks as rows, which break here and there
  });
  it('carry no finish with illustrative detail off', () => {
    const s = surfaceArrays(row, false);
    for (let i = 0; i < n; i++) expect(s.roofB[i * 4 + 3]).toBe(0);
  });
});

describe('fronts painted and refaced (look/fronts.ts)', () => {
  const many = 4000, h = (a: number, k: number): number => { const s = Math.sin(a * 12.9898 + k * 37.719) * 43758.5453; return s - Math.floor(s); };
  const share = (year: number, local: number, codes: number[], top = 8): number => {
    let c = 0;
    for (let i = 0; i < many; i++) { const f = frontOf(rowOf(year, [160, 80, 60], k => h(Math.floor(i / 20) + 0.5, k)), top, local, k => h(i + 7000, k)); if (f && codes.includes(f.code) && f.tone[0] / f.tone[2] < 2.55) c++; }
    return c / many;
  };
  it('keeps most fronts as built, more so in newer rows and where little siding is recorded', () => {
    const old = share(1885, 0, [FINISH.front]), fishtown = share(1885, 0.15, [FINISH.front]), late = share(1950, 0, [FINISH.front]);
    expect(old).toBeGreaterThan(0.15); expect(old).toBeLessThan(0.35);
    expect(fishtown).toBeGreaterThan(old); expect(fishtown).toBeLessThan(0.5);
    expect(late).toBeLessThan(0.1);
  });
  it('gives pale upper storeys to two-storey rows of the 1900s to 1920s alone', () => {
    expect(share(1915, 0, [FINISH.upper])).toBeGreaterThan(0.15);
    for (const [y, top] of [[1885, 8], [1950, 8], [1915, 11]]) expect(share(y, 0, [FINISH.upper], top)).toBe(0);
  });
  it('is the same every time, and leaves tall buildings alone', () => {
    const row = rowOf(1890, [160, 80, 60], k => h(3, k)), own = (k: number): number => h(4, k);
    expect(frontOf(row, 8, 0, own)).toEqual(frontOf(row, 8, 0, own));
    for (let i = 0; i < 50; i++) expect(frontOf(row, 20, 0.4, k => h(i, k))).toBeNull();
  });
  it('draws no paint lighter than the lightest wall, so land stays lighter than walls', () => {
    const l = (c: number[]): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    for (const t of [...PAINTS.map(p => p.tone), ...BAY_TONES, ...FACING_TONES]) expect(l(t)).toBeLessThanOrEqual(WALL_TONE_MAX_LUM + 0.5);
    expect(PAINTS.reduce((a, p) => a + p.share, 0)).toBeCloseTo(1, 6);
  });
  it('keeps its codes clear of the surveyed bases', () => {
    for (const c of Object.values(FINISH)) { expect(c).toBeGreaterThan(BASE_CODE_MAX); expect(c).toBeLessThan(255); }
  });
});
