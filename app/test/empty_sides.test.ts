import { describe, expect, it } from 'vitest';
import { withoutEmptySides } from '../src/scene/empty_sides';

describe('a polygon layer with no rows', () => {
  const run = (instanceCount: number) => {
    let sides: unknown;
    const layer = { state: { sideModel: 'side', polygonTesselator: { instanceCount } } };
    withoutEmptySides<null>(function () { sides = this.state.sideModel; }).call(layer, null);
    return { sides, after: layer.state.sideModel };
  };

  it('draws no side walls, and keeps the model for the next draw', () => {
    expect(run(0)).toEqual({ sides: undefined, after: 'side' });
  });
  it('is drawn as before once it has rows', () => {
    expect(run(12)).toEqual({ sides: 'side', after: 'side' });
  });
});
