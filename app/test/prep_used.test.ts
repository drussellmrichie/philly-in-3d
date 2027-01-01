import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '../src');
const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith('.ts') ? [path.join(d, e.name)] : []);

/** The whole city's roofs take over a second to make, several on a slow computer. The worker makes them once (prep.ts); a
 *  caller on the page that takes the maker itself makes them again, with the page stopped. */
describe('what the preparation worker made', () => {
  it('is asked for through prep.ts by all that runs on the page', () => {
    const own = /[\\/](prep|prep_job)\.ts$|[\\/]look[\\/]/;   // the worker's side
    const wrong = files(SRC).filter(f => !own.test(f)).filter(f =>
      [...readFileSync(f, 'utf-8').matchAll(/^import (?!type)\{([^}]*)\} from '[^']*look\/(roofs|rooftops|materials)'/gm)]
        .some(m => /(^|[\s,])(gableRoofs|rooftops|surfaceArrays|buildingLookArrays)([\s,]|$)/.test(m[1])));
    expect(wrong.map(f => path.relative(SRC, f))).toEqual([]);
  });
});
