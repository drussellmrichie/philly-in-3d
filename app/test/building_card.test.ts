import { describe, expect, it } from 'vitest';
import { linked } from '../src/hud/building_card';
import { chunkOf, holdsAddress, landmarkText, recordAt, running, sizeText, todayText, yearText, type CardChunk, type CardIndex } from '../src/hud/building_card_text';
import { buildingRings, hitGround, hitPrism, pickBuilding, type PickScene, type Ray } from '../src/scene/pick_building';
import { terrainState, type TerrainData } from '../src/scene/terrain';
import type { LayerData } from '../src/load';
import { drawnPlace } from '../src/scene/drawn_place';
import { addMetersToLngLat } from '@math.gl/web-mercator';

/** Square buildings: [cx, cy, half side, height, start, end]. */
function buildings(sq: [number, number, number, number, number?, number?][], more: Record<string, Uint8Array> = {}, meta = {}): LayerData {
  const pos: number[] = [], si = [0];
  for (const [x, y, r] of sq) { pos.push(x - r, y - r, x - r, y + r, x + r, y + r, x + r, y - r, x - r, y - r); si.push(si[si.length - 1] + 5); }
  return { count: sq.length, meta, arrays: {
    positions: new Float32Array(pos), startIndices: new Uint32Array(si), start: new Float32Array(sq.map(s => s[4] ?? 1900)),
    end: new Float32Array(sq.map(s => s[5] ?? 9999)), height: new Float32Array(sq.map(s => s[3])), ...more } };
}
const scene = (b: LayerData, year = 2026, terrain: TerrainData | null = null): PickScene => ({ buildings: b, terrain, year });
/** A ground whose height is f(x) metres, from x = -500 to 500. */
function ground(f: (x: number) => number): TerrainData {
  const nx = 100, ny = 100, cell = 10, rg = new Uint16Array(nx * ny * 2);
  for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) rg[(r * nx + c) * 2] = Math.round((f(-500 + (c + 0.5) * cell) + 10) * 100);
  return { x0: -500, y0: -500, nx, ny, cell_m: cell, rg } as unknown as TerrainData;
}
/** From the west, looking east and down, through (x, z) at y = 0, `drop` metres down per metre along. */
const east = (x: number, z: number, drop = 0.5, back = 400): Ray => ({ from: [x - back, 0, z + back * drop], to: [x + 400, 0, z - 400 * drop] });

describe('picking a building (scene/pick_building.ts)', () => {
  const low = [0, 0, 5, 8] as [number, number, number, number], tower = [-30, 0, 5, 60] as [number, number, number, number];

  it('meets a roof and a wall where they are', () => {
    const b = buildings([low]), P = b.arrays.positions;
    const roof = hitPrism(P, 0, 5, 0, 8, east(0, 8)), wall = hitPrism(P, 0, 5, 0, 8, east(-5, 3));
    expect(roof).toBeCloseTo(0.5); expect(wall).toBeCloseTo(0.5);
    expect(hitPrism(P, 0, 5, 0, 8, east(0, 30))).toBe(Infinity);
    expect(pickBuilding(scene(b), east(0, 8))).toBe(0);
    expect(pickBuilding(scene(b), east(-5, 3))).toBe(0);
  });
  it('takes the tower in front, not the house its wall hides', () => {
    const b = buildings([low, tower]);
    // the line ends on the house, through the tower's wall
    expect(pickBuilding(scene(b), east(0, 8))).toBe(1);
    // over the tower's roof it reaches the house behind it
    expect(pickBuilding(scene(b), east(0, 8, 3))).toBe(0);
    // a tower's own roof
    expect(pickBuilding(scene(b), east(-30, 60))).toBe(1);
  });
  it('finds nothing on the street', () => { expect(pickBuilding(scene(buildings([low])), east(60, 0))).toBe(-1); });
  it('leaves out a building not standing in the year shown', () => {
    const b = buildings([low, [-30, 0, 5, 60, 2040]]);
    expect(pickBuilding(scene(b, 2026), east(0, 8))).toBe(0);
    expect(pickBuilding(scene(b, 2041), east(0, 8))).toBe(1);
    const gone = buildings([[0, 0, 5, 8, 1900, 2030]]);
    expect(pickBuilding(scene(gone, 2029), east(0, 8))).toBe(0);
    expect(pickBuilding(scene(gone, 2030), east(0, 8))).toBe(-1);
  });
  it('stands buildings on the ground as drawn, with its exaggeration', () => {
    const flat = ground(() => 20), b = buildings([low]), z = 20 * terrainState.exag;
    expect(terrainState.exag).toBe(2);
    expect(pickBuilding(scene(b, 2026, flat), east(0, z + 8))).toBe(0);
    // aimed at where it would stand without the exaggeration, the line goes into the street before it
    expect(pickBuilding(scene(buildings([[0, 0, 5, 8]]), 2026, flat), east(0, 28))).toBe(-1);
  });
  it('does not pick through a hill', () => {
    const hill = ground(x => (x > -150 && x < -100 ? 60 : 5)), b = buildings([low]);
    expect(pickBuilding(scene(b, 2026, hill), east(0, 18, 0.5))).toBe(-1);
    expect(pickBuilding(scene(buildings([low]), 2026, hill), east(0, 18, 3))).toBe(0);
    expect(hitGround(hill, east(0, 18, 0.5), 2026)).toBeLessThan(0.45);
  });
  it('goes through the tiles the line crosses', () => {
    const b = buildings([low, [300, 300, 5, 8]]) as LayerData & { tiles: unknown };
    b.tiles = [{ i0: 0, i1: 1, v0: 0, v1: 5, box: [-5, -5, 5, 5], top: 8 }, { i0: 1, i1: 2, v0: 5, v1: 10, box: [295, 295, 305, 305], top: 8 }];
    expect(pickBuilding(scene(b), east(0, 8))).toBe(0);
  });
  it("gives a tower's parts as one building", () => {
    const b = buildings([low, tower, tower, low], { cont: new Uint8Array([0, 0, 2, 0]) });
    expect(buildingRings(b, 2)).toEqual([1, 3]);
    expect(buildingRings(b, 3)).toEqual([3, 4]);
  });
});

const ix: CardIndex = { bundle: { count: 9, vertices: 9 }, year: 2026, opa_date: '2026-07-27', streets: ['Reed St', 'Golf Rd'], labels: ['Rowhouse'],
  chunks: [0, 5], landmarks: [], landmark_rings: [] };
const chunk: CardChunk = { ring: [5, 2, 1], st: [0, -1, 1], no: ['2111', '', '2408'], more: [0, 0, 2], aq: [0, 1, 1], k: [0, -1, 0], y: [1923, 0, 1925],
  yq: [1, 0, 3], ys: [0, 1890, 0], s: [2, 0, 1], h: [7, 0, 7.9], a: [60, 900, 155], b: [1, 1, 2], names: [[1, 'A Tower', 'https://x.org/a']] };
describe('where the scene is drawn (scene/drawn_place.ts)', () => {
  it("follows deck.gl's own metres, there and back, across the city", () => {
    const o: [number, number] = [-75.1635, 39.9526], p = drawnPlace(o);
    for (const [x, y] of [[0, 0], [-5000, 3000], [14000, 17000], [-9000, -8000]]) {
      const ll = p.lonLat(x, y), deck = addMetersToLngLat([...o, 0], [x, y, 0]), back = p.metres(ll[0], ll[1]);
      expect(Math.abs(ll[0] - deck[0]) * 85000).toBeLessThan(0.01); expect(Math.abs(ll[1] - deck[1]) * 111000).toBeLessThan(0.01);
      expect(Math.hypot(back[0] - x, back[1] - y)).toBeLessThan(0.01);
    }
    // the pipeline's metres per degree would miss by about 11 m at 10 km east
    const kx = 111319.49 * Math.cos((o[1] * Math.PI) / 180);
    expect((p.lonLat(10000, 0)[0] - o[0]) * kx - 10000).toBeCloseTo(11.3, 0);
  });
});

describe('the building card (hud/building_card_text.ts)', () => {
  it('finds a record by its ring', () => {
    expect([chunkOf(ix, 4), chunkOf(ix, 5), chunkOf(ix, 8)]).toEqual([0, 1, 1]);
    expect([...running(chunk.ring)]).toEqual([5, 7, 8]);
    expect(recordAt(ix, chunk, 5)).toMatchObject({ address: '2111 Reed St', near: false, label: 'Rowhouse', year: 1923 });
    expect(recordAt(ix, chunk, 7)).toMatchObject({ address: '', name: 'A Tower' });
    expect(recordAt(ix, chunk, 6)).toBeNull();
  });
  it('never gives an inferred year as a recorded one', () => {
    expect(yearText({ year: 1923, yq: 1 })).toBe("1923, the City's record");
    expect(yearText({ year: 1925, yq: 3 })).toBe("About 1925, the City's estimate");
    for (const yq of [0, 2, 3]) expect(yearText({ year: 1915, yq })).not.toContain('1880');
    expect(yearText({ year: 1990, yq: 4, url: 'https://www.skyscrapercenter.com/building/x/1' })).toBe("1990, from the Skyscraper Center's list of tall buildings");
    expect(yearText({ year: 1789, yq: 4, url: 'https://www.amphilsoc.org/about/history' })).toBe('1789, from a source checked for this building');
    expect(yearText({ year: 0, yq: 0 })).toMatch(/^Not recorded\./);
    expect(yearText({ year: 1915, yq: 2 })).toMatch(/^Not certain\./);
  });
  it('leaves out what is not known', () => {
    expect(sizeText(0, 0, 0)).toBe('');
    expect(sizeText(1, 0, 60)).toBe('1 story, footprint about 650 sq ft (60 sq m)');
    const t = todayText(ix, { ...recordAt(ix, chunk, 5)!, storeys: 0, height: 0, area: 0 });
    expect(t.rows.map(r => r.label)).toEqual(['Built']);
    expect(JSON.stringify(t)).not.toMatch(/unknown|undefined|NaN/);
  });
  it('marks an address that is only the nearest one', () => {
    const t = todayText(ix, recordAt(ix, chunk, 8)!);
    expect(t.title).toBe('Near 2408 Golf Rd and 2 more');
    expect(t.rows.find(r => r.label === 'Note')!.text).toContain("may be a neighbor's");
    expect(todayText(ix, { ...recordAt(ix, chunk, 8)!, near: false }).title).toBe('2408 Golf Rd and 2 more');
  });
  it('knows which building holds a searched address', () => {
    const r = { ...recordAt(ix, chunk, 5)!, near: false }, has = (address: string, n: number) => holdsAddress({ ...r, address }, n, 'Reed St');
    expect(has('2111 Reed St', 2111)).toBe(true); expect(has('2113 Reed St', 2111)).toBe(false); expect(has('2111 S Reed St', 2111)).toBe(false);
    expect(has('2121 to 2129 Reed St', 2125)).toBe(true); expect(has('2121 to 2129 Reed St', 2124)).toBe(false);
    expect(has('412-26 Reed St', 420)).toBe(true); expect(has('412-26 Reed St', 428)).toBe(false);
    expect(holdsAddress({ ...r, near: true }, 2111, 'Reed St')).toBe(false);
  });
  it("leads with a landmark's name today", () => {
    const l = { id: 'a', name: 'Pennsylvania State House / Independence Hall', year: 1732, h: 51, source: 'NPS', checked: true };
    expect(landmarkText(l)).toMatchObject({ title: 'Independence Hall', sub: 'Landmark, built as the Pennsylvania State House' });
    expect(landmarkText({ ...l, built: '1732 to 1753' }).rows[0]).toEqual({ label: 'Built', text: '1732 to 1753' });
    expect(landmarkText(l).rows.map(r => r.label)).toEqual(['Height']);   // no year the source does not give
    expect(landmarkText({ ...l, name: 'City Hall (building)' }).title).toBe('City Hall');
    expect(landmarkText({ ...l, name: "Carpenters' Hall" })).toMatchObject({ title: "Carpenters' Hall", sub: 'Landmark' });
  });
  it('makes links of a source and escapes the rest', () => {
    expect(linked('HABS <b> (https://tile.loc.gov/a.pdf); x')).toBe('HABS &lt;b&gt; (<a href="https://tile.loc.gov/a.pdf" target="_blank" rel="noopener">tile.loc.gov</a>); x');
    // an address's own closing bracket stays in it, with or without the text's bracket after it
    const drake = '<a href="https://en.wikipedia.org/wiki/Drake_Hotel_(Philadelphia)" target="_blank" rel="noopener">en.wikipedia.org</a>';
    expect(linked('https://en.wikipedia.org/wiki/Drake_Hotel_(Philadelphia)')).toBe(drake);
    expect(linked('Wikipedia (https://en.wikipedia.org/wiki/Drake_Hotel_(Philadelphia)).')).toBe(`Wikipedia (${drake}).`);
  });
});
