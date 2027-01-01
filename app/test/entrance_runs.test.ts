import { describe, expect, it } from 'vitest';
import type { LayerData } from '../src/load';
import { entranceRuns } from '../src/scene/layers';

describe('the runs of the entrances layer', () => {
  const layer = (meta: object) => ({ count: 9, arrays: {}, meta }) as unknown as LayerData;
  it('keeps the City\'s street islands, the first runs, with illustrative detail off', () => {
    expect(entranceRuns(layer({ islands: 4 }), true)).toBe(9);
    expect(entranceRuns(layer({ islands: 4 }), false)).toBe(4);
  });
  it('draws none with it off from a bundle made before the islands', () => expect(entranceRuns(layer({}), false)).toBe(0));
});
