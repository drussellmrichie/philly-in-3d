import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { sceneUrl, setFileVersions } from '../src/scene_files';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const files = (d: string): string[] => readdirSync(d).flatMap(n => { const p = path.join(d, n); return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : []; });

describe('scene file addresses', () => {
  afterEach(() => setFileVersions({}));
  it('carry the version the site lists, and none where it lists none', () => {
    setFileVersions({ 'water.json': 'abc' });
    expect(sceneUrl('./scene', 'water.json')).toBe('./scene/water.json?v=abc');
    expect(sceneUrl('./scene', 'roads.json')).toBe('./scene/roads.json');
  });
  it('are the WebP copy of a data image where the site has one', () => {
    setFileVersions({ 'a.webp': '1', 'b.png': '2' });
    expect(['a.png', 'b.png', 'c.png'].map(f => sceneUrl('./scene', f))).toEqual(['./scene/a.webp?v=1', './scene/b.png?v=2', './scene/c.png']);
  });
  it('are made here and nowhere else: a plain address would be kept by browsers after its file changed', () => {
    const made = files(SRC).filter(p => !p.endsWith('scene_files.ts'))
      .flatMap(p => readFileSync(p, 'utf8').split('\n').filter(l => /`\$\{(ask\.)?(base|BASE)\}\/(\$|\w)/.test(l)).map(l => `${path.basename(p)}: ${l.trim()}`));
    expect(made).toEqual([]);
  });
});

describe('a scene file', () => {
  it('is asked for through askFile, which asks again and does not wait for ever: no bare fetch of one', () => {
    const bare = files(SRC).filter(p => !/(download|label_key)\.ts$/.test(p))
      .flatMap(p => readFileSync(p, 'utf8').split('\n').filter(l => /\bfetch\(\s*(sceneUrl|`\$\{(base|BASE))/.test(l)).map(l => `${path.basename(p)}: ${l.trim()}`));
    expect(bare).toEqual([]);
  });
});
