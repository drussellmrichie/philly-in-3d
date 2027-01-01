import { describe, expect, it } from 'vitest';
import { viewPlanes } from '../src/scene/building_cut';
import { bufferFor, combineTiles, depthFirst, directTiles, metresAPixel, prefixOf, rangesOf } from '../src/scene/direct/tile_group';
import { polygonLayer, type TileCount } from '../src/scene/live';
import type { Layer } from '@deck.gl/core';

const data = (n: number) => ({ length: n, startIndices: new Uint32Array(n + 1), attributes: { getPolygon: { buffer: { of: n } }, getElevation: { buffer: { up: n } } } });
const tile = (id: string, d: object, visible = true, count: TileCount = { n: -1 }, more: object = {}): Layer => polygonLayer(count, { id, data: d, visible, extensions: [], ...more }) as unknown as Layer;
type Group = { kind: string; lead: unknown; members: Map<string, { data: unknown; visible: boolean; count: TileCount }> };
const group = (l: Layer): Group => (l.props as unknown as { group: Group }).group;

describe('tall walls near by drawn for their depth first', () => {
  it('is off unless the page asks for it', () => { expect(depthFirst.on).toBe(false); });
  it('measures a block by the metres a pixel covers at its nearest corner', () => {
    // a view down x: depth is x + 2 (column-major, w in the last row); 10 pixels a metre at depth 1
    const m = new Float64Array(16); m[3] = 1; m[15] = 2;
    const p = viewPlanes(m), box = [8, 0, 0, 20, 5, 30];
    expect(metresAPixel(p, box, 0, 1, 10)).toBeCloseTo(1);
    m[3] = -1; m[15] = 30;   // looking the other way, the far side of the box is the near one
    expect(metresAPixel(viewPlanes(m), box, 0, 1, 10)).toBeCloseTo(1);
    m[3] = 0; m[11] = -1; m[15] = 40;   // from above: its top, in common units
    expect(metresAPixel(viewPlanes(m), box, 0, 0.5, 10)).toBeCloseTo(2.5);
  });
});

describe('the buildings\' tiles drawn by one layer a kind', () => {
  it('is off unless the page asks for it', () => { expect(directTiles.on).toBe(false); expect(directTiles.allowed).toBe(false); });

  it('puts one layer in the place of a kind\'s tiles and leaves the rest alone', () => {
    const other = tile('low#0', data(3)), plain = tile('roads', data(3));
    const out = combineTiles([plain, tile('buildings#0', data(5)), tile('buildings#1', data(2), false), other, tile('roofs#4', data(4))]);
    expect(out.map(l => l.id)).toEqual(['roads', 'buildings#all', 'low#0', 'roofs#all']);
    expect(out[0]).toBe(plain); expect(out[2]).toBe(other);
    expect([...group(out[1]).members.keys()]).toEqual(['buildings#0', 'buildings#1']);
  });

  it('hands back the same layer while only the tiles in view and their prefixes change', () => {
    const a = data(5), b = data(2), c: TileCount = { n: 3 };
    const [one] = combineTiles([tile('tall#0', a, true, c), tile('tall#1', b, false)]);
    const [two] = combineTiles([tile('tall#0', a, false, c), tile('tall#1', b, true)]);
    expect(two).toBe(one);
    expect(group(two).members.get('tall#0')!.visible).toBe(false);
    expect(group(two).members.get('tall#0')!.count).toBe(c);   // read at the draw
    // a tile let go: its data is not held; the lead's own going makes another tile the lead
    const [three] = combineTiles([tile('tall#0', a, true, c)]);
    expect(group(three).members.size).toBe(1);
    expect(group(three).lead).toBe(a);
    expect(three).not.toBe(one);
  });

  it('is hidden when no tile of the kind is in view, and made anew when the strength changes', () => {
    const d = data(2);
    const [on] = combineTiles([tile('shadows#0', d, true, undefined, { opacity: 1 })]);
    const [off] = combineTiles([tile('shadows#0', d, false, undefined, { opacity: 1 })]);
    const [half] = combineTiles([tile('shadows#0', d, true, undefined, { opacity: 0.5 })]);
    expect([on.props.visible, off.props.visible, half.props.opacity]).toEqual([true, false, 0.5]);
  });

  it('finds a tile\'s buffer by the name of the lead\'s, and refuses one it does not know', () => {
    const a = data(1), b = data(2), corners = {};
    expect(bufferFor(a as never, b as never, a.attributes.getElevation.buffer, false)).toBe(b.attributes.getElevation.buffer);
    expect(bufferFor(a as never, b as never, corners, true)).toBe(corners);
    expect(() => bufferFor(a as never, b as never, corners, false)).toThrow();
    expect(() => bufferFor(a as never, { ...b, attributes: {} } as never, a.attributes.getPolygon.buffer, false)).toThrow();
  });

  it('draws a tile\'s prefix, whole where it has no boxes, and nothing out of view', () => {
    expect(prefixOf({ n: -1 }, 9)).toBe(9); expect(prefixOf({ n: 4 }, 9)).toBe(4); expect(prefixOf({ n: 40 }, 9)).toBe(9); expect(prefixOf(null, 9)).toBe(9);
    expect(rangesOf(null, 4, () => false)).toEqual([0, 4]);
    const b = { first: Uint32Array.from([0, 3, 6, 9]), boxes: new Float64Array(18) };
    expect(rangesOf(b, 0, () => true)).toBeNull();
    expect(rangesOf(b, 9, () => false)).toBeNull();
    expect(rangesOf(b, 5, () => true)).toEqual([0, 5]);
  });
});
