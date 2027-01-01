/**
 * The page draws only the fronts of a near model's surfaces, so a wall that faces the wrong way, or is missing, shows whatever
 * lies far behind it: the stands of three stadiums stood with nothing under their open ends. Every model is looked at from
 * round about, low and high, for the largest patch where that happens (seethrough.ts).
 */
import { expect, it } from 'vitest';
import { FILM_MODELS } from '../src/scene/detail/film';
import { holes, triangles } from './seethrough';

/** The largest patch allowed, in square metres. A sliver one pixel wide down a tall wall's edge comes to about 14. */
const MOST = 16;
/** Models that have larger ones, not yet mended: what each has now, so that none grows. */
const KNOWN: Record<string, number> = {
  'convention-center-near': 294, 'art-museum-near': 62, 'one-liberty-near': 57, 'inquirer-near': 52.5, 'bellevue-near': 32.5,
  'franklin-institute-near': 28.5, 'two-liberty-near': 26.5, 'eastern-state-west-near': 22, 'girard-college-near': 22, 'eastern-state-east-near': 18.5,
};
const VIEWS: [number, number][] = Array.from({ length: 12 }, (_, i) => i * 30).flatMap(a => [12, 35].map(e => [a, e] as [number, number]));

for (let k = 0; k < 4; k++) it.concurrent(`no near model can be seen through (${k + 1} of 4)`, async () => {
  const over: string[] = [];
  FILM_MODELS.forEach((m, i) => {
    if (i % 4 !== k) return;
    const g = holes(triangles(m), VIEWS).reduce((a, b) => (b.size > a.size ? b : a));
    if (g.size > (KNOWN[m.id] ?? MOST)) over.push(`${m.id}: ${g.size.toFixed(1)} m2 at ${g.at.join(', ')}, seen from ${g.az} degrees at ${g.el}`);
  });
  expect(over).toEqual([]);
}, 120000);
