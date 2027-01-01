/** The pages' links to their own sections lead somewhere. */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it.each(['index.html', 'public/methodology.html', 'public/about.html'])('%s: every link within the page has its target', p => {
  const html = readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const m of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${m[1]}"`);
});
