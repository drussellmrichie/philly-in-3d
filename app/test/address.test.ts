import { describe, expect, it } from 'vitest';
import { chooseView, crossAt, crossingHits, locate, matchPlaces, matchStreets, parcelPoint, parseQuery, prepareAddresses, search, snapToBuilding, streetWords, within, type AddressIndexFile } from '../src/hud/address';
import type { LayerData } from '../src/load';

// two streets: Market St running east from (0,0) to (200,0), numbered 1500 to 1598 on the left (north, even) and
// 1501 to 1599 on the right; N Broad St running north from (0,0) to (0,100), 1 to 99 on the left (west, odd)
const FILE: AddressIndexFile = {
  origin: [-75, 40], m_per_deg: [85000, 111320],
  keys: ['MARKET ST', 'N BROAD ST', 'S BROAD ST'], names: ['Market St', 'N Broad St', 'S Broad St'],
  name: [0, 1, 2], lf: [1500, 1, 0], lt: [1598, 99, 0], rf: [1501, 0, 2], rt: [1599, 0, 98], n: [2, 2, 2],
  xy: [0, 0, 200, 0, 0, 0, 0, 100, 0, 0, 0, -100],
};
const ix = prepareAddresses(FILE, [-75, 40]);

/** Square buildings: [cx, cy, half side, height]. */
function buildings(sq: [number, number, number, number][]): LayerData {
  const pos: number[] = [], si = [0];
  for (const [x, y, r] of sq) { pos.push(x - r, y - r, x + r, y - r, x + r, y + r, x - r, y + r); si.push(si[si.length - 1] + 4); }
  return { count: sq.length, meta: {}, arrays: {
    positions: new Float32Array(pos), startIndices: new Uint32Array(si),
    start: new Float32Array(sq.length).fill(1900), end: new Float32Array(sq.length).fill(9999),
    height: new Float32Array(sq.map(s => s[3])) } };
}

describe('address search', () => {
  it('leaves out "corner of", and a neighborhood typed after an address', () => {
    const p = prepareAddresses({ ...FILE, places: { kinds: ['neighborhood', 'park'], name: ['Center City', 'Penn Park'], alias: ['', ''], kind: [0, 1], x: [0, 0], y: [0, 0] } } as unknown as AddressIndexFile, [-75, 40]);
    const first = (q: string) => search(p, q)[0]?.label;
    expect(first('corner of market and broad')).toBe(first('market and broad'));
    expect(first('the intersection of Market & Broad')).toBe(first('market & broad'));
    expect(first('market and broad')).toBeTruthy();
    expect(first('1510 market st, center city')).toBe('1510 Market St');
    expect(search(p, '1510 market st penn park')).toEqual([]);      // only a neighborhood is left out
    expect(search(p, '1510 nowhere st center city')).toEqual([]);
  });
  it('reads a typed address', () => {
    expect(parseQuery('1500 Market Street, Philadelphia, PA 19102')).toEqual({ num: 1500, words: ['MARKET', 'ST'] });
    expect(parseQuery('1500-02 N. Broad')).toEqual({ num: 1500, words: ['N', 'BROAD'] });
    expect(parseQuery('market')).toEqual({ num: null, words: ['MARKET'] });
    expect(streetWords('22 street')).toEqual(['22ND', 'ST']);
    expect(streetWords('north twenty')).toEqual(['N', 'TWENTY']);
  });

  it('matches streets by their words, the last as a prefix', () => {
    expect(matchStreets(ix, ['MARK'])).toEqual([0]);
    expect(matchStreets(ix, ['BROAD'])).toEqual([1, 2]);
    expect(matchStreets(ix, ['N', 'BROAD'])).toEqual([1]);
    expect(matchStreets(ix, ['WALNUT'])).toEqual([]);
  });

  it('places a number on the side of its parity, along the block', () => {
    const even = locate(ix, 0, 1550)!;
    expect(even.how).toBe('exact');
    expect(even.x).toBeCloseTo(102.0, 0);     // (1550 - 1500) / 98 of 200 m
    expect(even.ny).toBeCloseTo(1);           // left of an eastward line is north
    const odd = locate(ix, 0, 1551)!;
    expect(odd.ny).toBeCloseTo(-1);
    expect(locate(ix, 0, 1700)!.how).toBe('nearest');
    expect(locate(ix, 1, 51)!.nx).toBeCloseTo(-1);   // left of a northward line is west
    expect(locate(ix, 0, null)!.how).toBe('street');
  });

  it('moves the address onto the building on its side', () => {
    const hit = locate(ix, 0, 1550)!;
    const b = buildings([[102, 20, 8, 10], [102, -20, 8, 10], [40, 20, 8, 10]]);
    expect(snapToBuilding(b, hit, 2026)!.ring).toBe(0);
    expect(snapToBuilding(b, locate(ix, 0, 1551)!, 2026)!.ring).toBe(1);
    expect(snapToBuilding(b, hit, 1800)).toBeNull();   // nothing standing yet
  });

  it('finds where a ray crosses a wall', () => {
    expect(crossAt(0, 0, 0, -1, 100, -5, -30, 5, -30)).toBeCloseTo(30);
    expect(crossAt(0, 0, 0, -1, 20, -5, -30, 5, -30)).toBe(-1);
    expect(crossAt(0, 0, 0, -1, 100, 10, -30, 20, -30)).toBe(-1);
  });

  it('turns the view away from a tower in front of the address', () => {
    // the address's building north of Market; the camera looks north at it from the south, over a 200 m tower
    const b = buildings([[102, 20, 8, 10], [102, -40, 15, 200]]);
    const at = (z: number) => 400 * 2 ** (17.5 - z);
    const v0 = chooseView(buildings([[102, 20, 8, 10]]), 2026, { x: 102, y: 20, ring: 0 }, { nx: 0, ny: 1 }, 5, at);
    expect(v0).toEqual({ bearing: 0, pitch: 50, zoom: 17.5, blocked: 0 });
    const v = chooseView(b, 2026, { x: 102, y: 20, ring: 0 }, { nx: 0, ny: 1 }, 5, at);
    expect(v.blocked).toBe(0);
    expect(v.bearing).not.toBe(0);
    // the 200 m tower is within 200 m, so the camera backs out to stand 1.8 times as high
    expect(at(v.zoom) * Math.cos((v.pitch * Math.PI) / 180)).toBeGreaterThanOrEqual(1.8 * 200 - 1e-6);
  });
});

// Real blocks, in metres from the scene origin: the City's centerline segments with their ranges, and the City's parcel
// points (OPA, opa_properties_public, downloaded 27 July 2026) for the addresses on them
const O: [number, number] = [-75.16, 39.98];
const BLOCKS: AddressIndexFile = {
  origin: O, m_per_deg: [85301.04, 111320],
  keys: ['ANNIN ST', 'S 13TH ST'], names: ['Annin St', 'S 13th St'],
  name: [0, 0, 1, 1, 1], lf: [610, 700, 401, 413, 501], lt: [698, 798, 411, 499, 517], rf: [613, 701, 400, 414, 500], rt: [699, 799, 412, 498, 516],
  n: [2, 2, 2, 2, 2],
  xy: [416, -5095, -47, 8, 369, -5087, -132, 22, -251, -3862, -6, -37, -257, -3899, -11, -64, -268, -3963, -9, -54],
  pc: [2, 2, 3, 2],
  // Annin even 702..736, odd 703..737; S 13th even 412, 414, 426 (412 and 426 are one lot, "412-26"), odd 401..411
  pn: [702, 34, 703, 34, 412, 2, 12, 401, 10],
  pxy: [342, -5096, -77, 12, 347, -5071, -74, 13, -282, -3924, 0, -1, 0, 1, -238, -3876, -3, -23],
};

describe('address search on real blocks', () => {
  const ix = prepareAddresses(BLOCKS, O);
  const at = (k: number, num: number) => locate(ix, k, num)!;
  const off = (h: { x: number; y: number }, x: number, y: number) => Math.hypot(h.x - x, h.y - y);

  it.each([
    // street, number, the parcel's point
    ['412 S 13th St', 1, 412, -282, -3924],
    ['401 S 13th St', 1, 401, -238, -3876],
    ['411 S 13th St', 1, 411, -241, -3899],
    ['405 S 13th St, between anchors', 1, 405, -239, -3885],
    ['736 Annin St', 0, 736, 265, -5084],
  ] as const)('puts %s at its parcel', (_, k, num, x, y) => {
    const h = at(k, num);
    expect(h.parcel).toBe(true);
    expect(off(h, x, y)).toBeLessThan(3);
    // and faces it from its own side of the street: the way from the street to the lot
    expect((h.x - h.sx) * h.nx + (h.y - h.sy) * h.ny).toBeGreaterThan(0);
  });

  it('is what the block ranges alone get wrong', () => {
    const bare = prepareAddresses({ ...BLOCKS, pc: undefined, pn: undefined, pxy: undefined }, O);
    // 412 is the last number of a first piece of the block that ends at an alley; 736 is on a side numbered to 798
    // whose houses stop near 738
    expect(locate(bare, 1, 412)!.y - -3924).toBeGreaterThan(25);
    expect(off(locate(bare, 0, 736)!, 265, -5084)).toBeGreaterThan(40);
    expect(locate(bare, 1, 412)!.parcel).toBeUndefined();
  });

  it('falls back to the ranges past the parcels', () => {
    expect(parcelPoint(ix, 1, 499)).toBeNull();
    expect(at(1, 499).parcel).toBeUndefined();
    expect(at(1, 499).how).toBe('exact');
  });

  it('aims at a building only where the parcel point is in it or beside it', () => {
    const h = at(0, 736);
    const own = buildings([[265, -5084, 4, 10]]), far = buildings([[265, -5097, 4, 10]]);
    expect(snapToBuilding(own, h, 2026)).toMatchObject({ ring: 0, x: h.x, y: h.y });
    expect(snapToBuilding(far, h, 2026)!.ring).toBe(0);                                      // 9 m off: the lot's own
    expect(snapToBuilding(buildings([[265, -5103, 4, 10]]), h, 2026)).toBeNull();            // a neighbour's
  });
});

// A small city for the ranking: streets in metres from the origin. Market St is long, Market Sq and New Market St short
// stubs elsewhere; Broad St stops either side of a square where Market St passes (City Hall's)
type Seg = [street: number, lo: number, hi: number, x0: number, y0: number, x1: number, y1: number];
const NAMES = ['Market St', 'Market Sq', 'New Market St', 'N Broad St', 'S Broad St', 'Girard Ave', 'Girard St',
  'S Independence Mall E', 'Chestnut St', 'John F Kennedy Blvd', 'Pennsylvania Ave', '66th Ave'];
const SEGS: Seg[] = [
  [0, 1400, 1498, -200, 0, 0, 0], [0, 1500, 1598, 0, 0, 200, 0], [0, 100, 198, 200, 0, 400, 0],
  [1, 100, 198, 5000, 5000, 5050, 5000], [2, 100, 198, 3000, 0, 3100, 0],
  [3, 100, 198, 0, 60, 0, 1000], [3, 1800, 1898, 0, 1000, 0, 1100], [4, 100, 198, 0, -60, 0, -1000],
  [5, 1400, 1598, -500, 1000, 0, 1000], [5, 1600, 1698, 0, 1000, 500, 1000], [6, 100, 198, 4000, 0, 4050, 0],
  [7, 1, 99, 200, 0, 200, -100], [8, 500, 598, 200, -100, 400, -100], [9, 1500, 1598, -200, 100, 0, 100],
  [10, 2000, 2098, 0, 2000, 500, 2000], [11, 2000, 2098, 0, 3000, 100, 3000],
];
const CITY: AddressIndexFile = {
  origin: [-75, 40], m_per_deg: [85000, 111320],
  keys: NAMES.map(n => n.toUpperCase()), names: NAMES,
  name: SEGS.map(s => s[0]), lf: SEGS.map(s => s[1]), lt: SEGS.map(s => s[2]), rf: SEGS.map(s => s[1] + 1),
  rt: SEGS.map(s => s[2] + 1), n: SEGS.map(() => 2),
  xy: SEGS.flatMap(([, , , x0, y0, x1, y1]) => [x0, y0, x1 - x0, y1 - y0]),
  places: { kinds: ['neighborhood', 'landmark', 'park', 'station'],
    name: ['Philadelphia City Hall', 'City Hall', 'Philadelphia 30th Street Station', 'Girard', 'Fishtown',
      'Fishtown Recreation Center', 'Philadelphia Museum of Art', 'Woodmere Art Museum', 'University of Pennsylvania',
      'Benjamin Franklin Bridge', "Penn's Landing Square"],
    alias: ['', '', '', '', '', '', '', '', 'UPenn', '', ''],
    kind: [1, 3, 3, 3, 0, 2, 1, 1, 1, 1, 2], x: [0, 20, -2000, 0, 3000, 3100, -1500, -9000, -3000, 4000, 3500],
    y: [30, 0, 0, 1000, 2000, 2100, 1500, 9000, -500, 0, 0] },
};

describe('address search: what a visitor types', () => {
  it('leaves out an apartment, a unit, or a floor, and the country', () => {
    const want = { num: 1500, words: ['MARKET', 'ST'] };
    for (const tail of [' Apt 2', ' apt. 3B', ' #2', ', #B', ', Unit 3, Philadelphia, PA 19102', ' Suite 400', ', Floor 2, Philadelphia', ', Philadelphia, PA 19102, United States']) {
      expect(parseQuery(`1500 Market St${tail}`), tail).toEqual(want);
    }
    expect(parseQuery('4500 Unity St').words).toEqual(['UNITY', 'ST']);
    expect(parseQuery('100 Florence Ave').words).toEqual(['FLORENCE', 'AVE']);
  });

  it('puts a slip in a word right only when nothing else is found', () => {
    expect(within('CHESNUT', 'CHESTNUT', 1)).toBe(true);
    expect(within('MAKRET', 'MARKET', 1)).toBe(true);   // two letters swapped
    expect(within('MARKET', 'MASKED', 1)).toBe(false);
    expect(search(ix, '1500 Markt St')[0].label).toBe('1500 Market St');
    expect(search(ix, 'makret')[0].label).toBe('Market St');
    expect(search(ix, 'asdfghjkl')).toEqual([]);
    expect(search(ix, '1500 Market St Ardmore')).toEqual([]);   // another town, not a slip
  });

  const ix = prepareAddresses(CITY, [-75, 40]);
  const top = (q: string) => search(ix, q)[0];
  const labels = (q: string) => search(ix, q).map(h => h.label);

  it('puts a street that has the number above any nearest block', () => {
    expect(labels('1500 market')).toEqual(['1500 Market St', '1500 Market Sq', '1500 New Market St']);
    expect(top('1500 market').how).toBe('exact');
    expect(search(ix, '1500 market')[1].how).toBe('nearest');
    // numbers only the stubs have are theirs, whatever the order of their names
    expect(top('150 market sq').label).toBe('150 Market Sq');
  });

  it('breaks a tie between streets by length, not the alphabet', () => {
    expect(labels('market').slice(0, 2)).toEqual(['Market St', 'Market Sq']);
    expect(matchStreets(ix, ['GIRARD'])).toEqual([5, 6]);
  });

  it('keeps a state name that is the street\'s own', () => {
    expect(labels('2000 pennsylvania ave')).toEqual(['2000 Pennsylvania Ave']);
    expect(parseQuery('1500 Market St, Philadelphia PA')).toEqual({ num: 1500, words: ['MARKET', 'ST'] });
  });

  it('reads the short forms a visitor types', () => {
    expect(streetWords('JFK Blvd')).toEqual(['JOHN', 'F', 'KENNEDY', 'BLVD']);
    expect(top('1500 jfk blvd').label).toBe('1500 John F Kennedy Blvd');
  });

  it('finds places by name', () => {
    expect(labels('city hall').slice(0, 2)).toEqual(['Philadelphia City Hall', 'City Hall']);
    expect(top('city hall philadelphia, pa').label).toBe('Philadelphia City Hall');
    expect(top('30th street station').label).toBe('Philadelphia 30th Street Station');
    expect(top('fishtown')).toMatchObject({ label: 'Fishtown', how: 'place', note: 'neighborhood' });
    expect(top('art museum').label).toBe('Philadelphia Museum of Art');
    expect(top('university of pennsylvania').label).toBe('University of Pennsylvania');
    expect(top('upenn').label).toBe('University of Pennsylvania');
    expect(top('ben franklin bridge').label).toBe('Benjamin Franklin Bridge');
    expect(top('penns landing').label).toBe("Penn's Landing Square");
    expect(matchPlaces(ix, ['FI'])).toEqual([]);   // too little typed to say
  });

  it('keeps a station named for its street below the street until "station" is typed', () => {
    expect(labels('girard')).toEqual(['Girard Ave', 'Girard St', 'Girard']);
    expect(top('girard station').label).toBe('Girard');
  });

  it('finds where two streets cross', () => {
    expect(top('broad and girard')).toMatchObject({ label: 'N Broad St & Girard Ave', x: 0, y: 1000, how: 'crossing' });
    expect(top('girard & broad').how).toBe('crossing');
    // no shared point: the ends either side of City Hall's square
    expect(top('broad and market')).toMatchObject({ x: 0, y: 30 });
    // 5th Street is Independence Mall East there
    expect(top('5th and chestnut').label).toBe('S Independence Mall E & Chestnut St');
    expect(crossingHits(ix, 'girard and chestnut')).toEqual([]);
    expect(crossingHits(ix, 'market')).toEqual([]);
  });

  it('looks at a place from its own distance, without moving it onto a building', () => {
    const hit = top('fishtown');
    expect(snapToBuilding(buildings([[3000, 2000, 8, 10]]), hit, 2026)).toBeNull();
    expect(chooseView(buildings([]), 2026, { x: hit.x, y: hit.y, ring: -1 }, hit, 2, z => z))
      .toEqual({ bearing: 0, pitch: 35, zoom: 14.5, blocked: 0 });
  });

  it('finds a ZIP code alone or after the city, and leaves it off the end of an address', () => {
    const p = CITY.places!, zips = prepareAddresses({ ...CITY, places: { ...p, kinds: [...p.kinds, 'ZIP code'],
      name: [...p.name, '19147'], alias: [...p.alias, ''], kind: [...p.kind, 4], x: [...p.x, 700], y: [...p.y, -900] } }, [-75, 40]);
    for (const q of ['19147', ' 19147-1234', 'Philadelphia, PA 19147'])
      expect(search(zips, q), q).toMatchObject([{ label: '19147', how: 'place', note: 'ZIP code', x: 700, y: -900 }]);
    expect(search(zips, '1500 market st 19147')[0].label).toBe('1500 Market St');
    expect(search(zips, 'market st 19147')[0].label).toBe('Market St');
    expect(search(zips, '19999')).toEqual([]);
    expect(search(ix, '19147')).toEqual([]);   // an index from before the ZIP codes
  });

  it('works on an index without places', () => {
    const bare = prepareAddresses({ ...CITY, places: undefined }, [-75, 40]);
    expect(search(bare, 'fishtown')).toEqual([]);
    expect(search(bare, '1500 market')[0].label).toBe('1500 Market St');
    expect(search(bare, '')).toEqual([]);
  });
});
