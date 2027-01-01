import { ShaderAssembler } from '@luma.gl/shadertools';
import { describe, expect, it } from 'vitest';
import { memoAssemble } from '../src/scene/shader_memo';
import { spreadOwners, spreadRings, type Vals } from '../src/scene/spread';
import { groundAt, groundReader, type TerrainData } from '../src/scene/terrain';
import { packGrid } from '../src/scene/terrain_data';

const rand = (seed: number) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

describe('values spread to vertices', () => {
  const r = rand(1), n = 500, starts = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) starts[i + 1] = starts[i] + 3 + Math.floor(r() * 9);
  const nv = starts[n], owner = new Uint32Array(nv);
  for (let i = 0; i < n; i++) owner.fill(i, starts[i], starts[i + 1]);
  const bytes = (a: Vals) => [...new Uint8Array(a.buffer, a.byteOffset, a.byteLength)];
  for (const C of [Float32Array, Uint8Array]) for (const size of [1, 2, 3, 4]) it(`${C.name} x ${size}: the plain loop's bytes`, () => {
    const src = new C(n * size).map(() => (C === Float32Array ? r() * 100 - 50 : r() * 256));
    if (C === Float32Array) src[3] = NaN;
    const [i0, i1] = [37, 411], want = new C((starts[i1] - starts[i0]) * size);
    for (let i = i0, o = 0; i < i1; i++) for (let v = starts[i]; v < starts[i + 1]; v++) for (let k = 0; k < size; k++) want[o++] = src[i * size + k];
    expect(bytes(spreadRings(src, size, starts, i0, i1, starts[i1] - starts[i0]))).toEqual(bytes(want));
    expect(bytes(spreadOwners(src, size, owner, starts[i0], starts[i1]))).toEqual(bytes(want));
    // a source that does not start on a whole word
    const off = new C(src.length + 1); off.set(src, 1);
    expect(bytes(spreadRings(off.subarray(1), size, starts, i0, i1, starts[i1] - starts[i0]))).toEqual(bytes(want));
  });
});

describe('groundReader', () => {
  it('gives groundAt’s heights exactly, dated cuts and edges included', () => {
    const r = rand(2), nx = 300, ny = 220, rg = new Uint16Array(nx * ny * 2);
    for (let i = 0; i < nx * ny; i++) { rg[i * 2] = 1000 + Math.floor(r() * 9000); rg[i * 2 + 1] = r() < 0.3 ? (Math.floor(r() * 420) << 7) | Math.floor(r() * 128) : 0; }
    const t = { x0: -200, y0: 90, nx, ny, cell_m: 5, pack: packGrid(rg, nx, ny) } as unknown as TerrainData, at = groundReader(t);
    for (let i = 0; i < 20000; i++) {
      const x = -260 + r() * (nx * 5 + 120), y = 30 + r() * (ny * 5 + 120), yr = 1700 + Math.floor(r() * 330);
      expect(at(x, y, yr)).toBe(groundAt(t, x, y, yr));
    }
  });
});

describe('memoAssemble', () => {
  // as the page's: the features know the context, and the context its device
  const features: Record<string, unknown> = {}; features.gl = { device: { features } };
  const limits = { get maxTextures(): number { throw new Error('asks the graphics card'); } };
  const base = () => ({ platformInfo: { type: 'webgl', gpu: 'intel', shaderLanguage: 'glsl', shaderLanguageVersion: 300, limits, features },
    vs: '#version 300 es\nvoid main() { gl_Position = vec4(0.0); }', fs: '#version 300 es\nout vec4 c;\nvoid main() { c = vec4(1.0); }', modules: [mod], defines: {}, inject: { 'fs:#main-end': 'c.r = 0.5;' } });
  const mod = { name: 'one', vs: 'float one() { return 1.0; }\n', fs: 'float one() { return 1.0; }\n' };
  const twin = { ...mod, fs: 'float one() { return 2.0; }\n' };
  it('hands back luma.gl’s own text, made once, and again for anything that changes it', () => {
    const a = new (ShaderAssembler.getDefaultShaderAssembler('glsl').constructor as new () => { assembleGLSLShaderPair: (p: unknown) => { vs: string; fs: string } })();
    let made = 0, hooks = '';
    const memo = memoAssemble(p => { made++; return a.assembleGLSLShaderPair(p) as never; }, () => hooks);
    const same = (p: object) => { const want = a.assembleGLSLShaderPair(p), got = memo(p as never); expect(got.vs).toBe(want.vs); expect(got.fs).toBe(want.fs); };
    same(base()); same(base());
    expect(made).toBe(1);
    same({ ...base(), inject: { 'fs:#main-end': 'c.r = 0.7;' } });
    same({ ...base(), defines: { X: 1 } });
    same({ ...base(), modules: [twin] });
    same({ ...base(), modules: [] });
    expect(made).toBe(5);
    hooks = 'another'; same(base());
    expect(made).toBe(6);
  });
});
