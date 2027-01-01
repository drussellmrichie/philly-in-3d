import { describe, expect, it } from 'vitest';
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';
import { LayerExtension, type Layer } from '@deck.gl/core';
import { keepSteady, sameProps } from '../src/scene/steady';

const data = { length: 1, startIndices: new Uint32Array([0, 2]), attributes: { getPath: { value: new Float32Array([0, 0, 1, 1]), size: 2 } } };
class Ext extends LayerExtension { static extensionName = 'Ext'; }
const ext = new Ext();
// as makeLayers does each frame: new objects and closures, the same values
const path = (o: object = {}) => new PathLayer({ id: 'roads', data: data as never, getColor: () => [1, 2, 3], getWidth: 5,
  parameters: { depthCompare: 'less-equal', depthWriteEnabled: false }, extensions: [ext], updateTriggers: { getColor: [2026, 'a'] }, ...o } as never);

describe('sameProps', () => {
  it('a layer remade with the same values is the same to deck.gl', () => {
    expect(sameProps(path(), path())).toBe(true);
  });
  it('new data, a changed trigger, a prop, a parameter, or another extension list is a change', () => {
    expect(sameProps(path({ data: { ...data } }), path())).toBe(false);
    expect(sameProps(path({ updateTriggers: { getColor: [2027, 'a'] } }), path())).toBe(false);
    expect(sameProps(path({ getWidth: 6 }), path())).toBe(false);
    expect(sameProps(path({ parameters: { depthCompare: 'less', depthWriteEnabled: false } }), path())).toBe(false);
    expect(sameProps(path({ extensions: [ext, new Ext()] }), path())).toBe(false);
    expect(sameProps(path({ visible: false }), path())).toBe(false);
    expect(sameProps(path({ opacity: 0.5 }), path())).toBe(false);
  });
  it('another class is a change', () => {
    const poly = new SolidPolygonLayer({ id: 'roads', data: data as never } as never);
    expect(sameProps(poly as unknown as Layer, path() as unknown as Layer)).toBe(false);
  });
});

describe('keepSteady', () => {
  it('hands back the earlier object where nothing changed, and keeps the new one where something did', () => {
    const a = path(), b = path({ id: 'rail' });
    const next = [path(), path({ id: 'rail', getWidth: 9 }), path({ id: 'new' })];
    const made = [...next];
    expect(keepSteady([a, b], next)).toBe(1);
    expect(next[0]).toBe(a);
    expect(next[1]).toBe(made[1]);
    expect(next[2]).toBe(made[2]);
  });
});
