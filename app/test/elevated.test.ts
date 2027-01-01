import { beforeEach, describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { bridgeStructure, clashTest, deckWidth, elevatedStructure, ON_GROUND_OF_YEAR, onBridgeDeck, PARAPET_H_M, railStructures, roadStructure, slopedCorners, SOLID_BELOW_M, streetStructure, STRUCTURE, STRUCTURE_CODE, withRiver } from '../src/scene/elevated';
import { terrainState, TUNNEL_CODE_OFFSET } from '../src/scene/terrain';

const GIRDER_M = STRUCTURE.el.girder, BENT_M = STRUCTURE.el.bent;
const DECK_W_M: Record<number, number> = { 1: STRUCTURE.viaduct.deck_w!, 2: STRUCTURE.el.deck_w! };
const COLUMN_M: Record<number, number> = { 1: STRUCTURE.viaduct.column, 2: STRUCTURE.el.column };
import type { TerrainData } from '../src/scene/terrain';

// the structure's geometry at true scale (the page draws the ground at GROUND_EXAG)
beforeEach(() => { terrainState.exag = 1; });

/** Flat ground at `h` metres over a 1 km square, 5 m cells. */
function flat(h: number): TerrainData {
  const nx = 200, ny = 200, rg = new Uint16Array(nx * ny * 2);
  for (let i = 0; i < nx * ny; i++) rg[i * 2] = Math.round((h + 10) * 100);
  return { x0: 0, y0: 0, nx, ny, cell_m: 5, rg };
}

/** A rail layer of profiled rings: each a list of [x, y, z] (z the track's height, as applyProfiles gives `tgz`). */
function rail(rings: { pts: [number, number, number][]; elev: number; kind: number }[]): LayerData {
  const si = [0], pos: number[] = [], tgz: number[] = [];
  for (const r of rings) { for (const [x, y, z] of r.pts) { pos.push(x, y); tgz.push(z); } si.push(pos.length / 2); }
  return { count: rings.length, meta: {}, arrays: {
    startIndices: Uint32Array.from(si), positions: Float32Array.from(pos), tgz: Float32Array.from(tgz),
    elev: Uint8Array.from(rings.map(r => r.elev)), kind: Uint8Array.from(rings.map(r => r.kind)),
    start: Float32Array.from(rings.map(() => 1907)), end: Float32Array.from(rings.map(() => 9999)),
  } } as unknown as LayerData;
}

const line = (x0: number, x1: number, y: number, z0: number, z1: number, step = 10): [number, number, number][] => {
  const n = Math.round((x1 - x0) / step), out: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) out.push([x0 + i * step, y, z0 + (z1 - z0) * i / n]);
  return out;
};

const signedArea = (p: Float32Array, a: number, b: number) => {
  let s = 0;
  for (let v = a; v + 1 < b; v++) s += p[v * 2] * p[v * 2 + 3] - p[v * 2 + 2] * p[v * 2 + 1];
  return s;
};

describe('elevated railway structure', () => {
  const t = flat(10);

  it('draws nothing for a layer with no elevated piece', () => {
    expect(elevatedStructure(rail([{ pts: line(100, 300, 500, 10, 10), elev: 0, kind: 2 }]), t)).toBeNull();
  });

  it('puts a deck under the track and bents of two columns down to the ground', () => {
    const s = elevatedStructure(rail([{ pts: line(100, 400, 500, 19, 19), elev: 1, kind: 2 }]), t)!;
    expect(s.deck.count).toBe(30);   // one box per 10 m of profile
    for (let v = 0; v < s.deck.startIndices[s.deck.count]; v++) {
      expect(s.deck.tgZ[v]).toBeCloseTo(19 - GIRDER_M, 4);
      expect(s.deck.elevation[v]).toBeCloseTo(GIRDER_M, 4);
    }
    // the deck is the El's width
    const ys = Array.from({ length: s.deck.startIndices[s.deck.count] }, (_, v) => s.deck.positions[v * 2 + 1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(DECK_W_M[2], 3);
    // 300 m: bents at 7.5, 22.5, ... 292.5 m, two columns each, from the ground to the girder's foot
    expect(s.supports.count).toBe(2 * Math.ceil((300 - BENT_M / 2) / BENT_M));
    for (let v = 0; v < s.supports.startIndices[s.supports.count]; v++) {
      expect(s.supports.tgZ[v]).toBe(ON_GROUND_OF_YEAR);
      expect(s.supports.elevation[v]).toBeCloseTo(19 - GIRDER_M - 10, 3);
    }
    // a column is COLUMN_M square
    const a = s.supports.startIndices[0], b = s.supports.startIndices[1];
    expect(Math.abs(signedArea(s.supports.positions, a, b)) / 2).toBeCloseTo(COLUMN_M[2] ** 2, 3);
  });

  it('closes every ring and winds it clockwise', () => {
    const s = elevatedStructure(rail([{ pts: line(100, 200, 500, 19, 19), elev: 1, kind: 1 }]), t)!;
    for (const bx of [s.deck, s.supports]) {
      for (let i = 0; i < bx.count; i++) {
        const a = bx.startIndices[i], b = bx.startIndices[i + 1];
        expect(bx.positions[a * 2]).toBe(bx.positions[(b - 1) * 2]);
        expect(bx.positions[a * 2 + 1]).toBe(bx.positions[(b - 1) * 2 + 1]);
        expect(signedArea(bx.positions, a, b)).toBeLessThan(0);
      }
    }
    expect(s.deck.kind[0]).toBe(1);
  });

  it('gives a ramp a solid side where it is low, and columns where it is high', () => {
    // from the ground at x 100 to 9 m up at x 400
    const s = elevatedStructure(rail([{ pts: line(100, 400, 500, 10, 19), elev: 2, kind: 2 }]), t)!;
    const solid: number[] = [], cols: number[] = [];
    for (let i = 0; i < s.supports.count; i++) {
      const a = s.supports.startIndices[i], b = s.supports.startIndices[i + 1];
      let x = 0; for (let v = a; v < b - 1; v++) x += s.supports.positions[v * 2] / (b - 1 - a);
      (b - a === 5 && Math.abs(signedArea(s.supports.positions, a, b)) / 2 > 4 * DECK_W_M[2] ? solid : cols).push(x);
    }
    expect(solid.length).toBeGreaterThan(0);
    expect(cols.length).toBeGreaterThan(0);
    // the side is solid only near the foot, and the columns stand only where the clearance passes SOLID_BELOW_M
    const clearAt = (x: number) => 10 + 9 * (x - 100) / 300 - GIRDER_M - 10;
    for (const x of solid) expect(clearAt(x - 5)).toBeLessThan(SOLID_BELOW_M);
    for (const x of cols) expect(clearAt(x)).toBeGreaterThanOrEqual(SOLID_BELOW_M - 1e-6);
    // no support pokes through the deck
    for (let v = 0; v < s.supports.startIndices[s.supports.count]; v++) {
      const x = s.supports.positions[v * 2];
      const top = (s.supports.tgZ[v] === ON_GROUND_OF_YEAR ? 10 : s.supports.tgZ[v]) + s.supports.elevation[v];
      expect(top).toBeLessThanOrEqual(10 + 9 * Math.min(1, Math.max(0, (x - 100) / 300)) - GIRDER_M + 0.6);
    }
  });

  it('keeps a solid side off the road it crosses and the lanes beside it', () => {
    const ramp = rail([{ pts: line(100, 400, 500, 13, 13), elev: 1, kind: 2 }]);   // a low deck: solid all along
    const road = (pts: [number, number][], width: number): LayerData => ({ count: 1, meta: {}, arrays: {
      startIndices: Uint32Array.from([0, pts.length]), positions: Float32Array.from(pts.flat()),
      width: Float32Array.from([width]), cls: Uint8Array.from([1]) } } as unknown as LayerData);
    const standing = (r: LayerData) => railStructures(ramp, t, undefined, undefined, undefined, clashTest(r, null, t)).recorded!.supports;
    const all = railStructures(ramp, t).recorded!.supports;
    const xy = (b: typeof all) => Array.from({ length: b.startIndices[b.count] }, (_, v) => [b.positions[v * 2], b.positions[v * 2 + 1]]);
    expect(xy(all).some(([x]) => x > 245 && x < 255)).toBe(true);
    const across = xy(standing(road([[250, 400], [250, 600]], 12)));
    expect(across.some(([x]) => x > 244.5 && x < 255.5)).toBe(false);       // open over the road
    expect(across.some(([x]) => x < 240) && across.some(([x]) => x > 260)).toBe(true);   // solid either side of it
    const half = DECK_W_M[2] / 2, beside = xy(standing(road([[50, 500 + half], [450, 500 + half]], 4)));   // lanes over 2 m of the deck's edge
    expect(Math.max(...beside.map(([, y]) => y))).toBeLessThanOrEqual(500 + half - 2 + 1e-6);
    expect(Math.min(...beside.map(([, y]) => y))).toBeCloseTo(500 - half, 3);
  });

  it('draws a sloped deck and its solid side without steps between their boxes', () => {
    terrainState.exag = 2;
    const s = elevatedStructure(rail([{ pts: line(100, 400, 500, 10, 19), elev: 2, kind: 2 }]), t)!;
    for (const b of [s.deck, s.supports]) {
      const q = slopedCorners(b), tops = new Map<number, number[]>();
      for (let i = 0; i < b.count; i++) {
        const a = b.startIndices[i], e = b.startIndices[i + 1];
        if (b.tgZ[a] === ON_GROUND_OF_YEAR) continue;   // a column, on the ground
        // what deck.gl gives both ends of a side wall is one value: the base's code and the height
        expect(new Set(q.tgZ.subarray(a, e)).size).toBe(1);
        expect(Math.max(...b.elevation.subarray(a, e)) - Math.min(...b.elevation.subarray(a, e))).toBeLessThan(1e-4);
        for (let v = a; v < e - 1; v++) {
          const coded = q.tgZ[v] < -10000 ? 0 : q.tgZ[v] * 2, x = Math.round(q.positions[v * 3]);
          tops.set(x, [...(tops.get(x) ?? []), coded + q.positions[v * 3 + 2] + b.elevation[v]]);
        }
      }
      expect(tops.size).toBeGreaterThan(3);
      for (const z of tops.values()) expect(Math.max(...z) - Math.min(...z)).toBeLessThan(0.01);   // neighbours meet
    }
  });
  it('slopes a landmark bridge member whose base is coded as a tunnel vertex, and leaves one on the ground alone', () => {
    terrainState.exag = 2;
    const pos = Float32Array.from([0, 0, 10, 0, 10, 1, 0, 1, 0, 0]);
    const box = (z: number[]) => ({ count: 1, startIndices: Uint32Array.from([0, 5]), positions: pos, tgZ: Float32Array.from(z) });
    const q = slopedCorners(box([20, 25, 25, 20, 20].map(h => h - TUNNEL_CODE_OFFSET)));
    expect([0, 1, 2, 3, 4].map(v => q.positions[v * 3 + 2])).toEqual([40, 50, 50, 40, 40]);
    expect(new Set(q.tgZ)).toEqual(new Set([-TUNNEL_CODE_OFFSET]));
    const g = slopedCorners(box([-9999, -9999, -9999, -9999, -9999]));
    expect([...g.tgZ]).toEqual([-9999, -9999, -9999, -9999, -9999]);
    expect(g.positions[5]).toBe(0);
  });
});

/** A road layer of profiled rings ([x, y, z] each), with a class per ring and optionally `tgo` per vertex. */
function roadsOf(rings: { pts: [number, number, number][]; cls: number; tgo?: number[] }[]): LayerData {
  const si = [0], pos: number[] = [], tgz: number[] = [], tgo: number[] = [];
  for (const r of rings) {
    r.pts.forEach(([x, y, z], k) => { pos.push(x, y); tgz.push(z); tgo.push(r.tgo?.[k] ?? 0); });
    si.push(pos.length / 2);
  }
  return { count: rings.length, meta: {}, arrays: {
    startIndices: Uint32Array.from(si), positions: Float32Array.from(pos), tgz: Float32Array.from(tgz), tgo: Float32Array.from(tgo),
    cls: Uint8Array.from(rings.map(r => r.cls)), width: Float32Array.from(rings.map(r => (r.cls === 1 ? 16.4 : 12))),
    start: Float32Array.from(rings.map(() => 1960)), end: Float32Array.from(rings.map(() => 9999)),
  } } as unknown as LayerData;
}

/** A line at grade, rising to `top` over `ramp` metres, holding, and coming down again. */
const bridgeLine = (x0: number, x1: number, y: number, ground: number, top: number, ramp: number): [number, number, number][] =>
  line(x0, x1, y, 0, 0).map(([x, yy]) => {
    const d = Math.min(x - x0, x1 - x);
    return [x, yy, ground + (top - ground) * Math.min(1, Math.max(0, d / ramp))];
  });

describe('structures under raised roads, rail runs, and the Delaware bridges', () => {
  const t = flat(10);

  it('gives a raised expressway a deck from where it leaves the ground, concrete bents every 30 m, and solid low ends', () => {
    const s = roadStructure(roadsOf([{ pts: bridgeLine(0, 600, 500, 10, 21, 100), cls: 1 }]), t)!;
    const c = STRUCTURE.expressway;
    // the deck reaches out until the girder meets the ground: 2 m of girder over 11 m in 100 m is 18 m from each end
    let x0 = Infinity, x1 = -Infinity;
    for (let v = 0; v < s.deck.startIndices[s.deck.count]; v++) { x0 = Math.min(x0, s.deck.positions[v * 2]); x1 = Math.max(x1, s.deck.positions[v * 2]); }
    expect(x0).toBeGreaterThanOrEqual(10); expect(x0).toBeLessThanOrEqual(20);
    expect(x1).toBeGreaterThanOrEqual(580); expect(x1).toBeLessThanOrEqual(590);
    // the deck is as wide as the road is drawn (its OSM lanes and shoulders), and girder-deep
    const ys = Array.from({ length: s.deck.startIndices[s.deck.count] }, (_, v) => s.deck.positions[v * 2 + 1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(16.4, 3);
    expect(deckWidth(c, 16.4)).toBeCloseTo(16.4, 6);
    expect(s.deck.elevation[0]).toBeCloseTo(c.girder, 4);
    expect(s.deck.kind[0]).toBe(STRUCTURE_CODE.expressway);
    // columns c.column square, their tops at the girder's foot; spaced c.bent apart along the line
    const colX: number[] = [];
    for (let i = 0; i < s.supports.count; i++) {
      const a = s.supports.startIndices[i], b = s.supports.startIndices[i + 1];
      if (Math.abs(Math.abs(signedArea(s.supports.positions, a, b)) / 2 - c.column ** 2) < 1e-3) {
        let x = 0; for (let v = a; v < b - 1; v++) x += s.supports.positions[v * 2] / (b - 1 - a);
        colX.push(Math.round(x * 10) / 10);
      }
    }
    const xs = [...new Set(colX)].sort((p, q) => p - q);
    expect(xs.length).toBeGreaterThan(10);
    for (let k = 1; k < xs.length; k++) expect(xs[k] - xs[k - 1]).toBeCloseTo(c.bent, 3);
    // the low ends are solid
    expect(s.supports.count).toBeGreaterThan(colX.length);
  });

  it('carries a deck on into the bank at each end', () => {
    // 7 m over the ground from x 40 to 60, and on the ground at 30 and 70, the next vertices
    const s = roadStructure(roadsOf([{ pts: line(0, 100, 500, 10, 10).map(([x, y, z]) => [x, y, x >= 40 && x <= 60 ? 17 : z] as [number, number, number]), cls: 1 }]), t)!;
    const x = Array.from(s.deck.positions.subarray(0, 2 * s.deck.startIndices[s.deck.count])).filter((_, i) => i % 2 === 0);
    expect(Math.min(...x)).toBeCloseTo(30, 0);
    expect(Math.max(...x)).toBeCloseTo(70, 0);
  });

  it('leaves out city streets, roads under 3 m, short humps, and roads on a Delaware deck', () => {
    expect(roadStructure(roadsOf([{ pts: bridgeLine(0, 600, 500, 10, 21, 100), cls: 3 }]), t)).toBeNull();
    expect(roadStructure(roadsOf([{ pts: line(0, 600, 500, 12.5, 12.5), cls: 1 }]), t)).toBeNull();
    // 4 m up for 10 m only
    expect(roadStructure(roadsOf([{ pts: line(0, 100, 500, 10, 10).map(([x, y, z]) => [x, y, x === 50 ? 14 : z] as [number, number, number]), cls: 1 }]), t)).toBeNull();
    const bridges = roadsOf([{ pts: line(0, 600, 500, 21, 21), cls: 0 }]);
    expect(roadStructure(roadsOf([{ pts: line(0, 600, 506, 21, 21), cls: 1 }]), t, onBridgeDeck(bridges))).toBeNull();
    expect(roadStructure(roadsOf([{ pts: line(0, 600, 560, 21, 21), cls: 1 }]), t, onBridgeDeck(bridges))).not.toBeNull();
  });

  it('gives a raised rail run off the recorded pieces its own illustrative structure, by kind', () => {
    const r = railStructures(rail([{ pts: bridgeLine(0, 400, 500, 10, 22, 50), elev: 0, kind: 1 }]), t);
    expect(r.recorded).toBeNull();
    expect(r.runs!.deck.kind[0]).toBe(STRUCTURE_CODE.viaduct);
    expect(r.runs!.supports.count).toBeGreaterThan(0);
  });

  it('gives a yard track on a bridge a deck of its own width, with its own dates', () => {
    const track = { pts: bridgeLine(0, 100, 540, 10, 16, 20), elev: 0, kind: 1 };
    const ry = rail([track, track]);
    ry.arrays.bridge = Uint8Array.from([0, 1]);      // the first lies on the ground, whatever its heights say
    ry.arrays.start = Float32Array.from([1900, 1950]); ry.arrays.end = Float32Array.from([9999, 2000]);
    const r = railStructures(rail([{ pts: line(0, 100, 500, 10, 10), elev: 0, kind: 1 }]), t, undefined, undefined, { water: roadsOf([]), yards: ry });
    expect(r.runs).toBeNull();
    expect(Array.from(r.river!.filter)).toEqual([1950, 2000]);
    const p = r.river!.deck.positions, y = Array.from({ length: 4 }, (_, v) => p[v * 2 + 1]);
    expect(Math.max(...y) - Math.min(...y)).toBeCloseTo(STRUCTURE.yard.deck_w!, 3);
  });

  it('puts the Delaware piers on land only', () => {
    const br = roadsOf([{ pts: bridgeLine(0, 1000, 500, 10, 55, 300), cls: 0 }]);
    const all = bridgeStructure(br, t)!, land = bridgeStructure(br, t, x => x < 300 || x > 700)!;
    expect(all.deck.count).toBe(land.deck.count);
    expect(land.supports.count).toBeLessThan(all.supports.count);
    for (let v = 0; v < land.supports.startIndices[land.supports.count]; v++) {
      const x = land.supports.positions[v * 2];
      expect(x < 302 || x > 698).toBe(true);
    }
    // the deck is the bridge's own width
    const ys = Array.from({ length: all.deck.startIndices[all.deck.count] }, (_, v) => all.deck.positions[v * 2 + 1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(12, 3);
  });

  it('stands no expressway column where a landmark bridge has its own piers, and runs the deck on', () => {
    const roads = roadsOf([{ pts: line(0, 600, 500, 21, 21), cls: 1 }]);
    const all = roadStructure(roads, flat(10))!, cut = roadStructure(roads, flat(10), undefined, undefined, x => x < 200 || x > 400)!;
    expect(cut.deck.count).toBe(all.deck.count);
    expect(cut.supports.count).toBeLessThan(all.supports.count);
    for (let i = 0; i < cut.supports.count; i++) {
      const x = cut.supports.positions[cut.supports.startIndices[i] * 2];
      expect(x < 210 || x > 390).toBe(true);
    }
  });

  it('keeps the height over the carrier true when the ground is exaggerated', () => {
    // a deck 9 m over a street 10 m up, at 2x: the street draws at 20 m and the deck's top at 29 m
    terrainState.exag = 2;
    try {
      const pts = line(100, 400, 500, 19, 19), tgo = pts.map(() => 9);
      const s = roadStructure(roadsOf([{ pts, cls: 1, tgo }]), flat(10))!;
      const g = STRUCTURE.expressway.girder;
      // the shader multiplies the base by the exaggeration back: base x 2 + girder = the deck's top
      expect(s.deck.tgZ[0] * 2 + s.deck.elevation[0]).toBeCloseTo(29, 3);
      expect(s.deck.elevation[0]).toBeCloseTo(g, 4);
      // a column runs from the street (20 m drawn) to the girder's foot
      const k = s.supports.startIndices[s.supports.count] - 1;
      expect(s.supports.elevation[k]).toBeCloseTo(29 - g - 20, 3);
      // with no tgo, the whole height scales, as the path layers draw it today
      const s0 = roadStructure(roadsOf([{ pts, cls: 1 }]), flat(10))!;
      expect(s0.deck.tgZ[0] * 2 + s0.deck.elevation[0]).toBeCloseTo(38, 3);
    } finally { terrainState.exag = 1; }
  });
});

/** A water layer of one square ring (x0..x1 by y0..y1), standing from 1600. */
function waterSquare(x0: number, x1: number, y0: number, y1: number): LayerData {
  return { count: 1, meta: {}, arrays: {
    startIndices: Uint32Array.from([0, 5]), positions: Float32Array.from([x0, y0, x1, y0, x1, y1, x0, y1, x0, y0]),
    start: Float32Array.from([1600]), end: Float32Array.from([9999]),
  } } as unknown as LayerData;
}

describe('rail bridges over water', () => {
  const t = flat(10);
  // 1 km of track 22 m up from x 100 to 900; river from x 300 to 700
  const one = () => rail([{ pts: bridgeLine(0, 1000, 500, 10, 22, 100), elev: 0, kind: 1 }]);
  const water = waterSquare(300, 700, 0, 1000);
  /** The x of each river pier: a support box wider across the line than a bent's column. */
  const xsOf = (b: { count: number; startIndices: Uint32Array; positions: Float32Array }) => {
    const out: number[] = [];
    for (let k = 0; k < b.count; k++) {
      let sx = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; const a = b.startIndices[k], e = b.startIndices[k + 1] - 1;
      for (let v = a; v < e; v++) {
        sx += b.positions[v * 2]; x0 = Math.min(x0, b.positions[v * 2]); x1 = Math.max(x1, b.positions[v * 2]);
        y0 = Math.min(y0, b.positions[v * 2 + 1]); y1 = Math.max(y1, b.positions[v * 2 + 1]);
      }
      if (y1 - y0 > DECK_W_M[1] && x1 - x0 < 4) out.push(sx / (e - a));
    }
    return out;
  };

  it('stands an expressway over a river on piers at span spacing, with bents on land only', () => {
    const roads = roadsOf([{ pts: bridgeLine(0, 1000, 500, 10, 22, 100), cls: 1 }]);
    const xs = (s: { supports: { count: number; startIndices: Uint32Array; positions: Float32Array } }) =>
      Array.from({ length: s.supports.count }, (_, k) => s.supports.positions[s.supports.startIndices[k] * 2]).filter(x => x > 305 && x < 695);
    const over = roadStructure(roads, t, undefined, undefined, undefined, water)!, bents = roadStructure(roads, t)!;
    expect(xs(over).length).toBeGreaterThanOrEqual(7); expect(xs(over).length).toBeLessThanOrEqual(9);   // 400 m of river, a pier every 50 m
    expect(xs(bents).length).toBeGreaterThan(20);          // two columns every 30 m without the water
    expect(over.deck.count).toBe(bents.deck.count);
  });

  it('stands a run over water on piers at span spacing, with bents on land only', () => {
    const r = railStructures(one(), t, undefined, undefined, { water });
    expect(r.runs).toBeNull();
    const piers = xsOf(r.river!.supports);
    // 400 m of water at the 50 m rule: eight spans, nine piers; the approaches keep their bents
    expect(piers.length).toBe(9);
    expect(r.river!.supports.count).toBeGreaterThan(9);
    for (let j = 1; j < piers.length; j++) expect(piers[j] - piers[j - 1]).toBeCloseTo(400 / 8, -0.5);
    expect(Math.min(...piers)).toBeGreaterThan(295); expect(Math.max(...piers)).toBeLessThan(705);
    expect(r.river!.truss.count).toBe(0);
  });

  it('takes an entry\'s span, draws its through truss once for two tracks, and keeps it after the line closes', () => {
    const two = rail([{ pts: bridgeLine(0, 1000, 500, 10, 22, 100), elev: 0, kind: 1 }, { pts: bridgeLine(0, 1000, 504, 10, 22, 100), elev: 0, kind: 1 }]);
    (two.arrays.end as Float32Array)[0] = 1986;
    const bridges = [{ id: 'b', ring: [250, 0, 750, 0, 750, 1000, 250, 1000], span_m: 100, truss: 'through' as const, stands_to: 9999 }];
    const r = railStructures(two, t, undefined, undefined, { water, bridges })!.river!;
    const piers = xsOf(r.supports);
    expect(piers.length).toBe(5);   // four 100 m spans; the second track's piers fall on the first's
    expect(r.truss.count).toBeGreaterThan(0);
    // the truss spans both tracks: its members lie beyond either deck's own edge
    let y0 = Infinity, y1 = -Infinity;
    for (let v = 0; v < r.truss.startIndices[r.truss.count]; v++) { y0 = Math.min(y0, r.truss.positions[v * 2 + 1]); y1 = Math.max(y1, r.truss.positions[v * 2 + 1]); }
    expect(y1 - y0).toBeCloseTo(DECK_W_M[1] + 4, 0);
    // the line that closed in 1986 stays standing with its entry
    expect(r.filter[1]).toBe(9999);
  });

  it('draws two tracks over one crossing as one deck, centred between them and wide enough for both', () => {
    const two = rail([{ pts: bridgeLine(0, 1000, 500, 10, 22, 100), elev: 0, kind: 1 }, { pts: bridgeLine(0, 1000, 504, 10, 22, 100), elev: 0, kind: 1 }]);
    const r = railStructures(two, t, undefined, undefined, { water })!.river!;
    expect(r.filter.length).toBe(2);   // one bridge
    let y0 = Infinity, y1 = -Infinity;
    for (let v = 0; v < r.deck.startIndices[r.deck.count]; v++) { y0 = Math.min(y0, r.deck.positions[v * 2 + 1]); y1 = Math.max(y1, r.deck.positions[v * 2 + 1]); }
    expect(y1 - y0).toBeCloseTo(DECK_W_M[1] + 4, 0);
    expect((y0 + y1) / 2).toBeCloseTo(502, 0);
  });

  it('springs an arch from pier to pier where the entry names arches, under the deck and over the ground', () => {
    const bridges = [{ id: 'a', ring: [250, 0, 750, 0, 750, 1000, 250, 1000], span_m: 100, arch: 'open_spandrel' as const }];
    const r = railStructures(one(), t, undefined, undefined, { water, bridges })!.river!;
    expect(r.truss.count).toBeGreaterThan(4 * 16);   // four spans, a ring of 16 pieces each, and posts
    const ex = terrainState.exag;
    for (let v = 0; v < r.truss.startIndices[r.truss.count]; v++) {
      const base = r.truss.tgZ[v] * ex, top = base + r.truss.elevation[v];
      expect(base).toBeGreaterThan(10 * ex - 0.01);     // over the ground
      expect(top).toBeLessThan(22 * ex - STRUCTURE.viaduct.girder + 0.01);   // under the deck
    }
    const filled = railStructures(one(), t, undefined, undefined, { water, bridges: [{ ...bridges[0], arch: 'filled_spandrel' as const }] })!.river!;
    expect(filled.truss.count).toBeGreaterThanOrEqual(4 * 16);   // ring and wall in one box per step, no posts
    // deck.gl draws a box's side with one height: a wall whose corners differ comes out as a row of spikes
    for (const b of [filled.truss, filled.supports, filled.deck]) for (let i = 0; i < b.count; i++) {
      const el = b.elevation.subarray(b.startIndices[i], b.startIndices[i + 1]);
      expect(Math.max(...el) - Math.min(...el)).toBeLessThan(0.01);
    }
    for (let v = 0; v < filled.truss.startIndices[filled.truss.count]; v++) {
      expect(filled.truss.tgZ[v] * ex + filled.truss.elevation[v]).toBeLessThan(22 * ex - STRUCTURE.viaduct.girder + 0.01);
    }
  });

  it('joins the river boxes to the ordinary runs, their sources after the lines', () => {
    const r = railStructures(one(), t, undefined, undefined, { water })!;
    const es = withRiver(null, r.river!, 7);
    expect(es.deck.count).toBe(r.river!.deck.count + r.river!.truss.count);
    expect(es.supports.count).toBe(r.river!.supports.count);
    expect(Math.min(...es.deck.src)).toBe(7);
    expect(es.deck.startIndices[es.deck.count]).toBe(es.deck.tgZ.length);
    expect(withRiver(null, r.river!, 7)).toBe(es);   // the same object frame to frame
  });

  it('stands the approaches of an entry on piers at its land span, with no bents', () => {
    const bridges = [{ id: 'a', ring: [250, 0, 750, 0, 750, 1000, 250, 1000], span_m: 100, approach_span_m: 40 }];
    const r = railStructures(one(), t, undefined, undefined, { water, bridges })!.river!;
    const piers = xsOf(r.supports);
    // no bent's column (a box narrower across the line than a pier): only piers, and the solid sides at the low ends
    const b = r.supports;
    for (let k = 0; k < b.count; k++) {
      let y0 = Infinity, y1 = -Infinity;
      for (let v = b.startIndices[k]; v < b.startIndices[k + 1]; v++) { y0 = Math.min(y0, b.positions[v * 2 + 1]); y1 = Math.max(y1, b.positions[v * 2 + 1]); }
      expect(y1 - y0).toBeGreaterThan(COLUMN_M[1] + 1);
    }
    expect(piers.filter(x => x < 296).length).toBeGreaterThan(3);
  });
});

describe("a street's bridge over a dated cut", () => {
  /** Ground at 10 m with a trench along y = 500 (|y - 500| < 20 m) cut to 3 m in `year` (the year channel: today's
   *  ground and, before the year, the ground 7 m higher), as the terrain file stores a dated cut. */
  function trench(year: number): TerrainData {
    const nx = 200, ny = 200, rg = new Uint16Array(nx * ny * 2);
    for (let r = 0; r < ny; r++) for (let c = 0; c < nx; c++) {
      const i = (r * nx + c) * 2, inCut = Math.abs((r + 0.5) * 5 - 500) < 20;
      rg[i] = Math.round(((inCut ? 3 : 10) + 10) * 100);
      if (inCut) rg[i + 1] = ((year - 1600) << 7) | 14;   // 14 half-metres: the ground before the cut, 7 m higher
    }
    return { x0: 0, y0: 0, nx, ny, cell_m: 5, rg };
  }
  /** A cross street (cls 3) on its profile at the grade, 10 m, across the trench along x = 500. */
  function street(): LayerData {
    const pts = Array.from({ length: 21 }, (_, i) => [500, 400 + i * 10] as [number, number]);
    return { count: 1, meta: {}, arrays: {
      startIndices: Uint32Array.from([0, pts.length]), positions: Float32Array.from(pts.flat()),
      tgz: Float32Array.from(pts.map(() => 10)), cls: Uint8Array.from([3]), width: Float32Array.from([12]), walk: Float32Array.from([3]),
      start: Float32Array.from([1700]), end: Float32Array.from([9999]),
    } } as unknown as LayerData;
  }

  it('gets a slab over the trench, drawn from the cut\'s year, with its bents on the floor', () => {
    const s = streetStructure(street(), trench(1959))!;
    expect(s).not.toBeNull();
    const ys = Array.from({ length: s.deck.startIndices[s.deck.count] }, (_, v) => s.deck.positions[v * 2 + 1]);
    expect(Math.min(...ys)).toBeLessThan(485); expect(Math.max(...ys)).toBeGreaterThan(515);   // spans the trench
    expect(Math.max(...ys)).toBeLessThan(560);                                                    // and not the street beyond
    expect(s.deck.from).toBeDefined();
    expect(Array.from(s.deck.from!).every(y => y === 1959)).toBe(true);
    // a support stands on the ground of the year (the trench's floor), not on the ground before the cut (-9999): its
    // base is one value for all of its corners (deck.gl draws a box's side wall with its start vertex's base), and the
    // shader lifts it to the floor, so a bent in the trench reaches from the floor (3 m, x2) to under the deck
    const sup = s.supports, ex = terrainState.exag;
    const deckBottom = Math.min(...Array.from(s.deck.tgZ)) * ex;
    let bents = 0;
    for (let i = 0; i < sup.count; i++) {
      const a = sup.startIndices[i], b = sup.startIndices[i + 1];
      const zs = Array.from(sup.tgZ.subarray(a, b));
      expect(new Set(zs).size).toBe(1);
      // and no box spans the cut's edge (a side wall takes its start corner's height at both ends)
      const hs = Array.from(sup.elevation.subarray(a, b));
      expect(Math.max(...hs) - Math.min(...hs)).toBeLessThanOrEqual(SOLID_BELOW_M);
      if (zs[0] !== ON_GROUND_OF_YEAR) continue;
      const y = sup.positions[a * 2 + 1];
      if (Math.abs(y - 500) < 15) { bents++; expect(3 * ex + sup.elevation[a]).toBeCloseTo(deckBottom, 0); }
    }
    expect(bents).toBeGreaterThan(0);
  });

  it('keeps its slab but takes no bents where a street bridge stands on its own piers', () => {
    const all = streetStructure(street(), trench(1959))!, own = streetStructure(street(), trench(1959), undefined, undefined, () => false)!;
    expect(own.deck.count).toBe(all.deck.count);
    expect(own.supports.count).toBeLessThan(all.supports.count);
  });

  it('gets none on level ground', () => {
    expect(streetStructure(street(), flat(10))).toBeNull();
  });

  /** Streets 6 m over ground at 10 m, from (x0, y) to (x1, y) for each entry. */
  function raised(...lines: [number, number, number][]): LayerData {
    const n = lines.length, pts = lines.flatMap(([a, b, y]) => [[a, y], [(a + b) / 2, y], [b, y]]);
    return { count: n, meta: {}, arrays: {
      startIndices: Uint32Array.from(Array.from({ length: n + 1 }, (_, i) => i * 3)), positions: Float32Array.from(pts.flat()),
      tgz: Float32Array.from(pts.map(() => 16)), cls: new Uint8Array(n).fill(3), width: new Float32Array(n).fill(10), walk: new Float32Array(n).fill(2),
      start: new Float32Array(n).fill(1700), end: new Float32Array(n).fill(9999),
    } } as unknown as LayerData;
  }

  it('gets a slab on a short line that ends in mid-bridge', () => {
    const s = streetStructure(raised([300, 312, 500]), flat(10))!;
    const xs = Array.from(s.deck.positions).filter((_, k) => k % 2 === 0);
    expect(Math.min(...xs)).toBeCloseTo(300); expect(Math.max(...xs)).toBeCloseTo(312);
  });

  it('has no parapet across the slab of a street that forks from it', () => {
    const walls = (d: LayerData) => {
      const s = streetStructure(d, flat(10))!.supports, out: number[] = [];
      for (let i = 0; i < s.count; i++) if (Math.abs(s.elevation[s.startIndices[i]] - PARAPET_H_M) < 1e-6) {
        const a = s.startIndices[i]; out.push((s.positions[a * 2 + 1] + s.positions[(a + 2) * 2 + 1]) / 2);
      }
      return out;
    };
    const two = walls(raised([300, 400, 500], [300, 400, 508]));   // slabs 14 m wide, centres 8 m apart
    expect(Math.min(...two)).toBeCloseTo(493.15, 1); expect(Math.max(...two)).toBeCloseTo(514.85, 1);
    expect(two.filter(y => y > 494 && y < 514)).toEqual([]);
    expect(walls(raised([300, 400, 500], [300, 400, 540])).length).toBe(8);
  });
});

describe('what a support may not stand in (clashTest)', () => {
  const t = flat(10);
  /** One city street (cls 3) along y = 500, its carriageway 10 m wide with 3 m sidewalks, its line at height z
   *  (-9999: draped on the ground). */
  const street = (z: number): LayerData => ({ count: 1, meta: {}, arrays: {
    startIndices: Uint32Array.from([0, 2]), positions: Float32Array.from([0, 500, 400, 500]), tgz: Float32Array.from([z, z]),
    width: Float32Array.from([10]), walk: Float32Array.from([3]), cls: Uint8Array.from([3]) } } as unknown as LayerData);

  it("keeps a column out of a raised street's sidewalk, but not out of one at grade", () => {
    expect(clashTest(street(20), null, t).line(200, 506.5, 0.5, 10, 30)).toMatch(/^street/);
    expect(clashTest(street(20), null, t).line(200, 509.5, 0.5, 10, 30)).toBeNull();   // past the slab's edge
    expect(clashTest(street(-9999), null, t).line(200, 506.5, 0.5, 10, 30)).toBeNull();
    expect(clashTest(street(-9999), null, t).line(200, 503, 0.5, 10, 30)).toMatch(/^street/);
  });

  it("keeps a column out of a raised track's deck, but clear only of the track itself on the ground", () => {
    const none = { count: 0, meta: {}, arrays: { startIndices: Uint32Array.from([0]), positions: new Float32Array(0) } } as unknown as LayerData;
    const raised = rail([{ pts: line(100, 400, 500, 20, 20), elev: 0, kind: 1 }]), flat = rail([{ pts: line(100, 400, 500, -9999, -9999), elev: 0, kind: 1 }]);
    expect(clashTest(none, raised, t).line(200, 504.5, 0.5, 10, 60)).toMatch(/^rail/);
    expect(clashTest(none, flat, t).line(200, 504.5, 0.5, 10, 60)).toBeNull();
  });

  it('leaves out the track a viaduct replaced on the street under it', () => {
    // one line in two rings: on the ground until 1930, then on a viaduct over the same place (the Cresson Street viaduct)
    const L = rail([{ pts: line(100, 400, 500, 10, 10), elev: 0, kind: 1 }, { pts: line(100, 400, 500, 20, 20), elev: 0, kind: 1 }]);
    const years = (a: number, b: number) => ({ ...L, arrays: { ...L.arrays, start: Float32Array.from([1834, a]), end: Float32Array.from([b, 9999]) } }) as LayerData;
    const none = { count: 0, meta: {}, arrays: { startIndices: Uint32Array.from([0]), positions: new Float32Array(0) } } as unknown as LayerData;
    const columns = (r: LayerData) => railStructures(r, t, undefined, undefined, undefined, clashTest(none, r, t)).runs!.supports.count;
    expect(columns(years(1930, 1930))).toBeGreaterThan(30);
    expect(columns(years(1834, 9999))).toBeLessThan(5);   // a track still there keeps its lanes clear
  });

  it('stands a viaduct a source says is of steel on the slender columns of the El', () => {
    const r = rail([{ pts: line(100, 400, 500, 20, 20), elev: 0, kind: 1 }]);
    const kinds = (box?: number[][]) => new Set(railStructures(r, t, undefined, undefined, undefined, undefined, box).runs!.supports.kind);
    expect([...kinds()]).toEqual([STRUCTURE_CODE.viaduct]);
    expect([...kinds([[0, 400, 500, 600]])]).toEqual([STRUCTURE_CODE.el]);
  });

  it('lets a line run along its own street only where its centre is on the carriageway', () => {
    const c = clashTest(street(20), null, t);
    expect(c.line(200, 503, 0.5, 10, 30, { x: 200, y: 502, tx: 1, ty: 0 })).toBeNull();          // the El over its street
    expect(c.line(200, 506.5, 0.5, 10, 30, { x: 200, y: 506.5, tx: 1, ty: 0 })).toMatch(/^street/);   // a walk beside it
  });

  it("keeps a column out of a landmark bridge's deck that it would pass through", () => {
    // one box from 20 to 21 m over x 200 to 220, y 600 to 620, in landmarkBridgeBoxes' form (base / exag - offset)
    const boxes = { count: 1, startIndices: Uint32Array.from([0, 5]),
      positions: Float32Array.from([200, 600, 220, 600, 220, 620, 200, 620, 200, 600]),
      tgZ: Float32Array.from(Array(5).fill(20 - TUNNEL_CODE_OFFSET)), elevation: Float32Array.from(Array(5).fill(1)),
      src: new Uint32Array(5), kind: new Uint8Array(5) };
    const c = clashTest(street(-9999), null, t, [{ boxes, name: 'landmark bridge' }]);
    expect(c.line(210, 610, 0.5, 10, 30)).toBe('landmark bridge');
    expect(c.line(220.3, 610, 0.5, 10, 30)).toBe('landmark bridge');   // its edge within the column's radius
    expect(c.line(225, 610, 0.5, 10, 30)).toBeNull();
    expect(c.line(210, 610, 0.5, 10, 21.2)).toBeNull();                 // the deck it holds up, at its head
    expect(clashTest(street(-9999), null, t, [{ boxes, name: 'landmark bridge', keep: () => false }]).line(210, 610, 0.5, 10, 30)).toBeNull();
  });
});
