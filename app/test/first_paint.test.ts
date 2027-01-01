/**
 * The page's first frame draws some layers before the terrain is in. A line that then follows heights of its own must be
 * drawn there under another id (FLAT_FIRST in main.ts): deck.gl never gives a layer it made without them the height
 * attributes, so the line would lie on the ground under its own bridges.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
const ids = (name: string) => new RegExp(main.match(new RegExp(`const ${name} = /(.+)/;?\\r?\\n`))![1]);

it('draws flat, under another id, every first-frame layer that later follows its own heights', () => {
  const block = main.slice(main.indexOf(' paths: { roads:'), main.indexOf(' pathOffsets: { roads:'));
  const own = [...block.matchAll(/(?:'([\w-]+)'|\b(\w+)): scene\./g)].map(m => m[1] ?? m[2]);
  expect(own).toEqual(expect.arrayContaining(['roads', 'rail', 'rail-yards', 'bridges']));
  const first = ids('FIRST_PAINT'), flat = ids('FLAT_FIRST');
  expect(own.filter(id => first.test(id) && !flat.test(id))).toEqual([]);
});
