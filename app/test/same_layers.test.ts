import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';
import { LayerExtension, type Layer } from '@deck.gl/core';
import { copyOf, sameGiven, sameLayer, sameLayers, startFrame, usable, type Copies } from '../src/scene/same_layers';
import { holdFilters } from '../src/scene/held_filter';
import { DataFilterExtension } from '@deck.gl/extensions';

const data = { length: 1, startIndices: new Uint32Array([0, 2]), attributes: { getPath: { value: new Float32Array([0, 0, 1, 1]), size: 2 } } };
class Ext extends LayerExtension { static extensionName = 'Ext'; }
const ext = new Ext();
// as makeLayers does each frame: new objects and closures, the same values
const given = (o: object = {}) => ({ id: 'roads', data: data as never, getColor: () => [1, 2, 3] as [number, number, number], getWidth: 5,
  parameters: { depthCompare: 'less-equal', depthWriteEnabled: false }, filterRange: [[-9, 1], [2, 9]], extensions: [ext], updateTriggers: { getColor: [2026, 'a'] }, ...o });
const path = (o: object = {}) => sameLayer(PathLayer, given(o) as never) as unknown as Layer;
const finish = (l: Layer) => { (l as unknown as { lifecycle: string }).lifecycle = 'Finalized! Awaiting garbage collection'; };

beforeEach(() => { sameLayers.on = false; path(); sameLayers.on = true; });   // off forgets every layer
afterEach(() => { sameLayers.on = false; });

describe('sameGiven', () => {
  it('the same values are the same, whatever the objects', () => expect(sameGiven(given(), given())).toBe(true));
  it('new data, a trigger, a prop, a parameter, a range, or another extension is a change', () => {
    for (const o of [{ data: { ...data } }, { updateTriggers: { getColor: [2027, 'a'] } }, { getWidth: 6 }, { parameters: { depthCompare: 'less', depthWriteEnabled: false } },
      { filterRange: [[-9, 1], [3, 9]] }, { extensions: [new Ext()] }, { extensions: [ext, ext] }, { visible: false }, { getWidth: undefined }]) expect(sameGiven(given(), given(o))).toBe(false);
  });
  it('a prop more or less is a change, either way, also one given as undefined', () => {
    expect(sameGiven({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameGiven({ a: 1, b: 2 }, { a: 1 })).toBe(false);
    expect(sameGiven({ a: undefined }, { b: undefined })).toBe(false);
  });
  it('an object of a class, a typed array among them, is itself only', () => {
    expect(sameGiven({ v: new Float32Array(2) }, { v: new Float32Array(2) })).toBe(false);
    expect(sameGiven({ v: NaN }, { v: NaN })).toBe(true);
  });
});

describe('sameLayer', () => {
  it('hands back the layer given the same props, and makes one where a prop changed', () => {
    const a = path();
    expect(path()).toBe(a);
    expect(path({ getWidth: 6 })).not.toBe(a);
  });
  it('off, every layer is made', () => { sameLayers.on = false; expect(path()).not.toBe(path()); });
  it('another class with the same id is made', () => {
    const a = path();
    expect(sameLayer(SolidPolygonLayer, given() as never)).not.toBe(a);
  });
  it('a layer deck.gl has let go is made anew', () => {
    const a = path(); expect(usable(a)).toBe(true);
    finish(a); expect(usable(a)).toBe(false);
    expect(path()).not.toBe(a);
  });
  it('a layer left out for a frame is made anew', () => {
    const a = path();
    startFrame(); expect(path()).toBe(a);
    startFrame(); startFrame();
    expect(path()).not.toBe(a);
  });
});

describe('copyOf', () => {
  it('one copy to a layer and key, and a new one when the key changes or deck.gl has let it go', () => {
    const copies: Copies = new WeakMap(), a = path(), mk = () => a.clone({}) as Layer;
    const c = copyOf(copies, a, [1], mk);
    expect(copyOf(copies, a, [1], mk)).toBe(c);
    const d = copyOf(copies, a, [2], mk);
    expect(d).not.toBe(c);
    finish(d);
    expect(copyOf(copies, a, [2], mk)).not.toBe(d);
  });
});

describe('with the year filter held outside the props', () => {
  const f = new DataFilterExtension({ filterSize: 2 });
  it('the frame gets the same object while the year stands still, and the holder the new range when it moves', () => {
    const at = (y: number) => holdFilters([path({ extensions: [f], filterRange: [[-9, y], [y, 9]] })])[0];
    const a = at(2026);
    expect(at(2026)).toBe(a);
    expect(at(2027)).not.toBe(a);
  });
});
