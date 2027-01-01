import { describe, expect, it } from 'vitest';
import { rankedLandmarks } from '../src/scene/label_rank';

const lm = (id: string, name: string, start_year: number) => ({ id, name, start_year });

describe('the names on the map of today\'s city (scene/label_rank.ts)', () => {
  it('puts the best-known places first, whatever their year, then the rest newest first', () => {
    const out = rankedLandmarks([lm('x', 'X', 1900), lm('cira-centre', 'Cira Centre', 2005), lm('art-museum', 'Art Museum', 1928), lm('city-hall-tower', 'City Hall tower', 1882)]);
    expect(out.map(l => l.id)).toEqual(['city-hall-tower', 'art-museum', 'cira-centre', 'x']);
  });
  it('names City Hall once, and gives a place its present name', () => {
    const out = rankedLandmarks([lm('city-hall-base', 'City Hall (building)', 1871), lm('city-hall-tower', 'City Hall tower', 1882),
      lm('independence-hall', 'Pennsylvania State House / Independence Hall', 1732)]);
    expect(out.map(l => l.name)).toEqual(['City Hall', 'Independence Hall']);
  });
});
