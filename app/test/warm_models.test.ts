import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BRICK_SHADER } from '../src/scene/detail/brick_shader';
import { CLEAR_BRICK_SHADER } from '../src/scene/detail/clear_brick_shader';
import { GLASS_SHADER } from '../src/scene/detail/glass_shader';
import { LANDMARK_SHADER } from '../src/scene/detail/landmark_shader';
import { STADIUM_SHADER } from '../src/scene/stadiums/seat_shader';
import { decodeSources, type WarmList } from '../src/scene/warm_list';

// a landmark whose shader is not on the warm-up's list stops the page while it is built, 0.8 to 1.6 s for a stadium's, wherever
// the visitor is when the model comes in (reports/load_stalls.md); the capture meets only the models near where it goes
describe('the shader warm-up\'s list', () => {
  const list = JSON.parse(readFileSync(new URL('../src/scene/warm_shaders.json', import.meta.url), 'utf8')) as WarmList;
  const sources = decodeSources(list, list.gpu).filter(s => s.includes('#define SHADER_NAME city-hall-fragment'));
  const parts = Object.entries({ BRICK_SHADER, CLEAR_BRICK_SHADER, GLASS_SHADER, LANDMARK_SHADER, STADIUM_SHADER });
  // one variant's text can hold another's (the stadium's has the brick's), so each takes the shortest source that has all its parts
  const taken = parts.map(([, x]) => sources.filter(s => [x.flags, x.noLedge, x.surface, x.wall].every(t => s.includes(t.trim()))).sort((a, b) => a.length - b.length)[0]);
  it.each(parts.map(([name], i) => [name, i] as const))('has the landmark models\' %s', (_, i) => {
    expect(taken[i]).toBeDefined();
    expect(taken.indexOf(taken[i])).toBe(i);
  });
});
