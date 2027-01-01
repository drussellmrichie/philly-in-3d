import { describe, expect, it } from 'vitest';
import { layerMatcher, splitFilter } from '../src/scene/debug';

class PathLayer { static layerName = 'PathLayer'; constructor(public id: string) {} }
class PrefixPolygonLayer { static layerName = 'PrefixPolygonLayer'; constructor(public id: string) {} }

const layers = [new PathLayer('roads'), new PathLayer('rail'), new PrefixPolygonLayer('buildings#0'), new PrefixPolygonLayer('buildings#12'),
  new PrefixPolygonLayer('roofs#0'), new PrefixPolygonLayer('land-0'), new PrefixPolygonLayer('terrain-ring-2')];
const ids = (keep: (l: { id: string; constructor: unknown }) => boolean) => layers.filter(keep).map(l => l.id);

describe('layerMatcher', () => {
  it('matches an id, a tile kind, a prefix, and a class', () => {
    expect(ids(layerMatcher(['roads']))).toEqual(['roads']);
    expect(ids(layerMatcher(['buildings']))).toEqual(['buildings#0', 'buildings#12']);
    expect(ids(layerMatcher(['terrain-ring-*']))).toEqual(['terrain-ring-2']);
    expect(ids(layerMatcher(['class:PathLayer']))).toEqual(['roads', 'rail']);
  });
  it('does not take a kind for a prefix', () => {
    expect(ids(layerMatcher(['roof']))).toEqual([]);
    expect(ids(layerMatcher(['land']))).toEqual([]);
  });
});

describe('splitFilter', () => {
  it('is null when nothing is asked', () => {
    expect(splitFilter([], [])).toBeNull();
  });
  it('hides what is named', () => {
    expect(ids(splitFilter(['buildings', 'roofs'], [])!)).toEqual(['roads', 'rail', 'land-0', 'terrain-ring-2']);
  });
  it('keeps only what is named, less what is hidden', () => {
    expect(ids(splitFilter([], ['land-0', 'buildings'])!)).toEqual(['buildings#0', 'buildings#12', 'land-0']);
    expect(ids(splitFilter(['buildings'], ['land-0', 'buildings'])!)).toEqual(['land-0']);
  });
});
