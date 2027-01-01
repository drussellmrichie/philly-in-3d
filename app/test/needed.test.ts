/** Which files stop the page when they do not come (docs/design/performance.md, "The load's downloads"): a new layer is optional unless it is listed here. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const NEEDED = ['buildings', 'land', 'manifest', 'roads', 'terrain', 'water'];   // the terrain is asked for as often, but the map opens without it

it('only what the map cannot do without is asked for as a needed file', () => {
  const src = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
  // an ask with no third argument (MAYBE) is a needed one; those by a variable name are optLayer's
  const asked = [...src.matchAll(/load(?:Layer|Json)(?:<[^()]*?>)?\(BASE, '(\w+)'\)/g)].map(m => m[1]);
  // each with its own catch: the locator map and the street names after the scene, and the address search's index, asked for when the box is used
  const other = new Set(['locator', 'street_labels', 'addresses']);
  expect([...new Set(asked)].filter(n => !other.has(n)).sort()).toEqual(NEEDED);
});
