/**
 * Figure and ground (DESIGN.md 10.1), computed from the palette so that a stronger land tone cannot swallow a house:
 * every land tone is lighter than every extant wall tone, but on buildings of TALL_FROM_M and more, whose walls stand
 * against other buildings and may be pale, up to TALL_MAX_LUM.
 */
import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { NEAR_GRADE, AO_ALPHA, AO_ZOOM_FROM, FAR_SHADE_AO, FAR_SHADE_SHADOW, SHADOW_ALPHA, SHADOW_ZOOM_FROM, BEYOND_TOWN, countryTone, farShade, FIELD_TONES, LAND, LOWLAND, OPEN_GRASS, PARK, PARK_COURT, PARK_EARTH, PARK_FIELD, PARK_PARKING, PARK_PAVED, PARK_STONE, PARKING_LOT, TOWN_EARTH, WATER, TOWN_PAVED, WOODLAND, SIDEWALK_EARTH, SIDEWALK_PAVED, YARD, YARD_PAVED, type RGBA } from '../src/scene/palette';
import { surfaceArrays, TALL_FROM_M, TALL_MAX_LUM, TALL_TONES, WALL, WALL_CLASS, WALL_TONES } from '../src/scene/look/materials';
import { CANOPY_BRIGHTEST, CANOPY_DARKEST, GROVE_SQUEEZE } from '../src/scene/look/canopy';

const lin = (c: number) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = (c: readonly number[]) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: readonly number[], b: readonly number[]) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const landTones: [string, RGBA][] = [
  ['land', LAND], ['woodland', WOODLAND], ['park lawn', PARK], ['park paving', PARK_PAVED], ['park field', PARK_FIELD], ['park court', PARK_COURT], ['park earth', PARK_EARTH], ['park parking', PARK_PARKING], ['park stone', PARK_STONE], ['parking lot', PARKING_LOT], ['lowland', LOWLAND], ['open grass', OPEN_GRASS], ['town earth', TOWN_EARTH], ['town paved', TOWN_PAVED], ['town beyond the county', BEYOND_TOWN],
  ['yard', YARD], ['yard paved', YARD_PAVED], ['sidewalk earth', SIDEWALK_EARTH], ['sidewalk paved', SIDEWALK_PAVED],
  ...FIELD_TONES.map((t, i): [string, RGBA] => [`field ${i}`, t]),
  ...[2026].map((y): [string, RGBA] => [`country ${y}`, countryTone(y, true)]),
];

describe('figure and ground (DESIGN.md 10.1)', () => {
  it('every land tone is lighter than every extant wall tone', () => {
    const darkestLand = Math.min(...landTones.map(([, t]) => lum(t)));
    // every tone a wall class can take (look/materials.ts WALL_TONES), the pale classes included, and the tones of a
    // bundle without classes
    const lightestWall = Math.max(...Object.values(WALL).map(lum), ...Object.values(WALL_TONES).flat().map(lum));
    expect(darkestLand).toBeGreaterThan(lightestWall);
  });

  it('pale stone is drawn pale on tall buildings only, and no paler than its limit', () => {
    const l709 = (t: ArrayLike<number>) => 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
    for (const t of TALL_TONES) expect(l709(t)).toBeLessThanOrEqual(TALL_MAX_LUM);
    const darkestLand = Math.min(...landTones.map(([, t]) => lum(t)));
    // 40 buildings of each pale class, just under the height and at it
    const classes = [WALL_CLASS.stone_light, WALL_CLASS.stucco, WALL_CLASS.siding, WALL_CLASS.commercial_masonry, WALL_CLASS.precast], n = classes.length * 40;
    const at = (height: number): Uint8Array => {
      const box = (i: number) => [i * 50, 0, i * 50, 30, i * 50 + 20, 30, i * 50 + 20, 0], all = Array.from({ length: n }, (_, i) => i);
      const d = { count: n, meta: {}, arrays: { positions: Float32Array.from(all.flatMap(box)), startIndices: Uint32Array.from({ length: n + 1 }, (_, i) => i * 4), tier: new Uint8Array(n),
        kind: new Uint8Array(n).fill(4), start: new Float32Array(n).fill(1925), height: new Float32Array(n).fill(height), surf: Uint8Array.from(all.flatMap(i => [classes[i % classes.length], 3 | (3 << 3), 0])) } } as LayerData;
      return surfaceArrays(d).color;
    };
    const lightest = (c: Uint8Array) => Math.max(...Array.from({ length: n }, (_, i) => lum([c[i * 4], c[i * 4 + 1], c[i * 4 + 2]])));
    expect(lightest(at(TALL_FROM_M - 0.1))).toBeLessThan(darkestLand);
    expect(lightest(at(TALL_FROM_M))).toBeGreaterThan(darkestLand);
  });

  it('the near grade and its wider spread keep every wall darker than every land tone (palette.ts NEAR_GRADE)', () => {
    const darkestLand = Math.min(...landTones.map(([, t]) => lum(t)));
    const near = (t: readonly number[]) => {
      const lifted = t.slice(0, 3).map(c => Math.min(255, c * (1 + NEAR_GRADE.spread / 2)));   // the lightest house
      const l = 255 * (0.2126 * lifted[0] + 0.7152 * lifted[1] + 0.0722 * lifted[2]) / 255;
      return lifted.map(c => (c + (l - c) * NEAR_GRADE.desat) * NEAR_GRADE.dark);
    };
    const lightest = Math.max(...Object.values(WALL).map(near).map(lum), ...Object.values(WALL_TONES).flat().map(near).map(lum));
    expect(darkestLand).toBeGreaterThan(lightest);
  });

  // The rule above is on base tones. Light darkens ground beside buildings below them (drop shadows, contact shade),
  // and the far shade is that light's mean where it is not drawn (DESIGN.md 10.4), so it is held to the light instead:
  // the mean never darker than the shade it stands for, and none at all where both are drawn.
  it('the far shade is never stronger than the shade it stands for (palette.ts farShade)', () => {
    expect(FAR_SHADE_AO).toBeLessThanOrEqual(AO_ALPHA);
    expect(FAR_SHADE_SHADOW).toBeLessThanOrEqual(SHADOW_ALPHA);
    expect(farShade(0)).toBeCloseTo(FAR_SHADE_AO + FAR_SHADE_SHADOW, 6);
    expect(farShade(Math.max(AO_ZOOM_FROM, SHADOW_ZOOM_FROM) + 1)).toBe(0);
  });

  it('a faded pass hands its share to the far shade, and a pass at full strength leaves it as it was (scene/motion.ts)', () => {
    const z = Math.max(AO_ZOOM_FROM, SHADOW_ZOOM_FROM) + 1;
    for (const zoom of [0, 10, 13, 14.5, 16, z]) expect(farShade(zoom, 1, 1)).toBe(farShade(zoom));
    expect(farShade(z, 0, 0)).toBeCloseTo(FAR_SHADE_AO + FAR_SHADE_SHADOW, 6);
    expect(farShade(z, 0, 1)).toBeCloseTo(FAR_SHADE_AO, 6);
    expect(farShade(z, 1, 0)).toBeCloseTo(FAR_SHADE_SHADOW, 6);
  });

  it("a park's groves are darker than its lawn and never darker than a wood (look/canopy.ts)", () => {
    // the grove pattern is pressed into CANOPY_DARKEST..1 of the woodland tone
    expect(CANOPY_DARKEST + (CANOPY_BRIGHTEST - CANOPY_DARKEST) * GROVE_SQUEEZE).toBeCloseTo(1, 6);
    expect(lum(PARK)).toBeGreaterThan(lum(WOODLAND));
  });

  it("a park's fields, courts, and paving are no more saturated than the water (the saturation order, DESIGN.md 10.2)", () => {
    const sat = (c: readonly number[]) => (Math.max(...c.slice(0, 3)) - Math.min(...c.slice(0, 3))) / Math.max(...c.slice(0, 3));
    for (const t of [PARK, PARK_FIELD, PARK_COURT, PARK_PAVED, PARK_EARTH, PARK_PARKING, PARK_STONE, PARKING_LOT]) expect(sat(t)).toBeLessThanOrEqual(sat(WATER));
  });
});
