import { beforeAll, describe, expect, it } from 'vitest';
import { Layer, picking, project, WebMercatorViewport } from '@deck.gl/core';
import { DataFilterExtension } from '@deck.gl/extensions';
import { UniformStore } from '@luma.gl/core';
import { Model, ShaderInputs } from '@luma.gl/engine';
import { lighting, phongMaterial } from '@luma.gl/shadertools';
import { same, shareBindings, shareCounts, shareUniforms, snapshot } from '../src/scene/uniform_share';
import { lookModule } from '../src/scene/look/uniforms';
// luma.gl does not export these: the test reads them from their files
import { WEBGLRenderPipeline } from '../node_modules/@luma.gl/webgl/dist/adapter/resources/webgl-render-pipeline.js';
import { WEBGLBuffer } from '../node_modules/@luma.gl/webgl/dist/adapter/resources/webgl-buffer.js';
import { WEBGLTexture } from '../node_modules/@luma.gl/webgl/dist/adapter/resources/webgl-texture.js';
import { WEBGLRenderPass } from '../node_modules/@luma.gl/webgl/dist/adapter/resources/webgl-render-pass.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Buf = { bytes: Uint8Array };
/** A stand-in for a WebGL context: buffers with their bytes, and the calls that reach it. */
class FakeGL {
  COPY_WRITE_BUFFER = 36663; DYNAMIC_DRAW = 35048;
  bound: Buf | null = null; slots: (Buf | null)[] = []; calls: string[] = []; deleted: object[] = []; textures: object[] = []; unit = 0; program: object | null = null;
  createBuffer(): Buf { return { bytes: new Uint8Array(0) }; }
  deleteBuffer(b: Buf) { this.deleted.push(b); this.slots = this.slots.map(s => (s === b ? null : s)); }
  bindBuffer(_t: number, b: Buf | null) { this.bound = b; }
  bufferData(_t: number, size: number) { this.bound!.bytes = new Uint8Array(size); }
  bufferSubData(_t: number, at: number, d: Uint8Array) { this.bound!.bytes.set(new Uint8Array(d.buffer, d.byteOffset, d.byteLength), at); }
  bindBufferBase(_t: number, i: number, b: Buf) { this.slots[i] = b; this.calls.push('base'); }
  bindBufferRange(_t: number, i: number, b: Buf) { this.slots[i] = b; this.calls.push('range'); }
  units = new Map<object, number>();
  uniform1i(at: object, unit: number) { this.units.set(at, unit); this.calls.push('unit'); }
  linkProgram() { /* nothing to link */ }
  useProgram(p: object) { this.program = p; }
  getUniformBlockIndex(_p: object, name: string) { this.calls.push('index'); return name.length; }
  uniformBlockBinding() { this.calls.push('block'); }
  activeTexture(u: number) { this.unit = u - 33984; }
  bindTexture(_t: number, h: object) { this.textures[this.unit] = h; }
}
const lib: Record<string, any> = {};
const filterModule = (o: object) => (new DataFilterExtension(o as never).getShaders.call({} as never, new DataFilterExtension(o as never)) as any).modules[0];
const dataFilter = filterModule({ filterSize: 2 });
const layerModule = { name: 'layer', uniformTypes: { opacity: 'f32' }, getUniforms: (p: any) => ({ opacity: Math.pow(p.opacity, 1 / 2.2) }) };
const textured = { name: 'tex', uniformTypes: { k: 'f32' }, getUniforms: (p: any) => p ?? {} };
const modules = () => ({ project, picking, lighting, phongMaterial, look: lookModule, dataFilter, layer: layerModule, tex: textured }) as any;
const device = (gl: FakeGL) => ({ type: 'webgl', gl, createBuffer: ({ byteLength }: { byteLength: number }) => {
  const handle = gl.createBuffer(); handle.bytes = new Uint8Array(byteLength);
  return { handle, glTarget: 35345, write(d: Uint8Array) { this.handle.bytes.set(d); }, destroy() { gl.deleteBuffer(this.handle); this.handle = null as never; } };
} }) as any;
/** A model's inputs and store, as Model.setShaderInputs makes them; `real`: only luma.gl's own methods touch it. */
function model(gl: FakeGL, real: boolean) {
  const inputs = new ShaderInputs(modules(), { disableWarnings: true }) as any, store = new UniformStore(device(gl), inputs.modules) as any;
  for (const [n, m] of Object.entries(inputs.modules) as any) if (m.uniformTypes && Object.keys(m.uniformTypes).length) store.getManagedUniformBuffer(n);
  return { inputs, store, set: (p: object) => (real ? lib.setProps : inputs.setProps).call(inputs, p), flush: () => (real ? lib.setUniforms : store.setUniforms).call(store, inputs.getUniformValues()) };
}
const bytes = (m: any): Record<string, number[]> => Object.fromEntries([...m.store.uniformBuffers].map(([n, b]: any) => [n, [...b.handle.bytes]]));

beforeAll(() => {
  lib.setProps = ShaderInputs.prototype.setProps; lib.setUniforms = UniformStore.prototype.setUniforms;
  expect(shareUniforms(FakeGL.prototype as never)).toBe(true);
  expect(ShaderInputs.prototype.setProps).not.toBe(lib.setProps);
});

describe('same and snapshot', () => {
  it('compares by content, with other objects by reference', () => {
    const v = { id: 1 }; class A { x = 1; }
    const a = new A();
    expect(same({ a: [1, 2], b: a }, { a: new Float32Array([1, 2]), b: a })).toBe(true);
    expect(same({ b: a }, { b: new A() })).toBe(false);
    expect(same([v], [{ id: 1 }])).toBe(true);
    expect(same({ a: 1 }, { a: 1, b: undefined })).toBe(false);
    expect(same({ a: undefined }, { b: undefined })).toBe(false);
    expect(same([[1, 2], [3, 4]], [[1, 2], [3, 5]])).toBe(false);
    expect([same(0, -0), same(NaN, NaN), same(1, true), same(null, undefined), same([], {})]).toEqual([false, true, false, false, false]);
  });
  it('copies what a caller may change in place', () => {
    const p = { r: [[1, 2]], t: new Float32Array([3]) }, s = snapshot(p);
    expect(same(s, p)).toBe(true);
    p.r[0][1] = 9;
    expect(same(s, p)).toBe(false);
  });
});

describe('shareUniforms', () => {
  const view = (z: number) => new WebMercatorViewport({ width: 800, height: 600, longitude: -75.16, latitude: 39.95, zoom: z, pitch: 50, bearing: 20 });
  const views = [view(14), view(15), view(15.5)];
  class Light { constructor(public type: string, public color: number[], public intensity: number, public direction?: number[]) {} }
  const lights = [new Light('ambient', [255, 250, 240], 0.9), new Light('directional', [255, 255, 255], 1.1, [-1, 3, -1])];
  const range = [[2026, 2050], [-1, 1]];   // changed in place below
  const tex = [{ handle: { t: 0 } }, { handle: { t: 1 } }];
  class LayerProps { constructor(public opacity: number) {} }

  it('puts the same bytes in every block as luma.gl does, over a long run of mixed props', () => {
    const gl = new FakeGL(), pairs = Array.from({ length: 12 }, () => [model(gl, false), model(gl, true)]);
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n; };
    for (let frame = 0; frame < 60; frame++) {
      range[0][1] = 2050 + rnd(3);
      const year = 2026 + rnd(4), v = views[rnd(3)];
      for (const [i, pair] of pairs.entries()) {
        if (rnd(5) === 0) continue;    // out of view this frame
        const props: any = {
          layer: new LayerProps([1, 0.5, 0.8][rnd(3)]), picking: rnd(6) ? { isActive: false } : { isActive: true, highlightedObjectColor: [rnd(3), 0, 0] },
          project: { viewport: v, devicePixelRatio: 1, modelMatrix: null, coordinateSystem: i % 2 ? 'meter-offsets' : 'lnglat', coordinateOrigin: [-75.16, 39.95, 0], autoWrapLongitude: false },
          lighting: { enabled: true, lights: [...lights].slice(0, 1 + rnd(2)) }, phongMaterial: [true, undefined, { ambient: 0.2, specularColor: [1, 2, 3] }][rnd(3)],
          shadow: {},
        };
        const more: any = { look: { year, seconds: frame / 60, illustrative: 1, sunDir: [1, 2, 3, 0] }, dataFilter: { extensions: [{}], filterEnabled: true, filterRange: range, filterSoftRange: rnd(2) ? range : null }, tex: { k: rnd(3), tex_image: tex[rnd(2)] } };
        for (const m of pair) { m.set(props); m.set(more); if (i === 3) m.set({ layer: { opacity: 0.25 } }); m.flush(); }
        const [ours, theirs] = pair;
        expect(bytes(ours)).toEqual(bytes(theirs));
        expect(ours.inputs.getUniformValues()).toEqual(theirs.inputs.getUniformValues());
        expect(ours.inputs.getBindingValues()).toEqual(theirs.inputs.getBindingValues());
      }
      // no model's buffer was written over by another's
      for (const [ours, theirs] of pairs) expect(bytes(ours)).toEqual(bytes(theirs));
    }
  });

  it('writes a value that is the same for every model once, and nothing when nothing changed', () => {
    const gl = new FakeGL(), ms = Array.from({ length: 20 }, () => model(gl, false));
    const frame = (year: number) => { const w = shareCounts.writes; for (const m of ms) { m.set({ look: { year, hazeMax: 0.4 } }); m.flush(); } return shareCounts.writes - w; };
    frame(2030);
    expect(frame(2031)).toBe(1);
    expect(frame(2031)).toBe(0);
    expect(new Set(ms.map(m => m.store.uniformBuffers.get('look').handle)).size).toBe(1);
    // the buffers go round: a long run makes no more of them
    const made = shareCounts.buffers;
    for (let y = 0; y < 50; y++) frame(2040 + y);
    expect(shareCounts.buffers - made).toBeLessThanOrEqual(1);
  });

  it('works a step out once, for a layer\'s two models and for other layers in the same state', () => {
    const gl = new FakeGL(), ms = Array.from({ length: 6 }, () => model(gl, false)), real = model(gl, true);
    const give = (k: number, p: object) => { (Layer.prototype as any).setShaderModuleProps.call({ getModels: () => ms.slice(k, k + 2).map(m => ({ shaderInputs: m.inputs })) }, p); };
    const frame = (year: number, one: object) => {
      const was = shareCounts.steps, p = () => ({ look: { year, trees: [1, 2, 3, 4] }, tex: { k: 1, image: one }, lighting: { enabled: true, lights: [...lights] } });
      for (const k of [0, 2, 4]) give(k, p());
      real.set(p());
      for (const m of [...ms, real]) m.flush();
      for (const m of ms) { expect(bytes(m)).toEqual(bytes(real)); expect(m.inputs.getBindingValues()).toEqual(real.inputs.getBindingValues()); }
      return shareCounts.steps - was;
    };
    class Image {}
    const a = new Image(), b = new Image();
    frame(2030, a); frame(2030, a);
    expect([frame(2031, a), frame(2031, a), frame(2031, b)]).toEqual([1, 0, 1]);
    // the same object given again after a change inside it
    const p = { look: { year: 2050 } };
    give(0, p); p.look.year = 2051; give(0, p); ms[1].flush();
    expect(new Float32Array((ms[1].store.uniformBuffers.get('look').handle.bytes as Uint8Array).buffer)[0]).toBe(2051);
  });

  it('gives each buffer its own handle back when the model goes', () => {
    const gl = new FakeGL(), a = model(gl, false), b = model(gl, false), handle = a.store.uniformBuffers.get('look').handle;
    for (const m of [a, b]) { m.set({ look: { year: 2044 } }); m.flush(); }
    const shared = b.store.uniformBuffers.get('look').handle;
    expect(shared).not.toBe(handle);
    a.store.destroy();
    expect(gl.deleted).toContain(handle);
    expect(gl.deleted).not.toContain(shared);
    expect(new Float32Array(shared.bytes.buffer)[0]).toBe(2044);
  });
});

describe('shareBindings', () => {
  it('leaves the program, slots, and textures as luma.gl does, with fewer calls', () => {
    const P = WEBGLRenderPipeline.prototype, S = WEBGLRenderPass.prototype, M = Model.prototype as any;
    const lib3 = { groups: M._getBindGroups, set: S.setBindings, ready: P._areTexturesRenderable, apply: P._applyBindings, units: P._applyUniforms };
    expect(shareBindings(S, P, FakeGL.prototype as never)).toBe(true);
    const run = (gl: FakeGL, ours: boolean, pipe: any, bindings: any) => {
      const m = { device: { type: 'webgl' } }, pass: any = { pipeline: pipe }, f = ours ? { groups: M._getBindGroups, set: S.setBindings, ready: P._areTexturesRenderable, apply: P._applyBindings, units: P._applyUniforms } : lib3;
      f.set.call(pass, f.groups.call(m, pipe.shaderLayout, bindings));
      expect(pass.bindings).toEqual(bindings);
      expect(pass.bindingsPipeline).toBe(pipe);
      expect(f.ready.call(pipe, pass.bindings)).toBe(true);
      f.apply.call(pipe, pass.bindings);
      f.units.call(pipe, {});
      return { slots: [...gl.slots], textures: [...gl.textures], units: [...gl.units], program: gl.program };
    };
    const layout = (blocks: string[]) => ({ bindings: [...blocks.map(name => ({ name, type: 'uniform', group: 0 })), { name: 'image', type: 'texture', group: 0 }],
      uniforms: [{ name: 'image', location: { at: blocks.join() }, type: 35678, textureUnit: 0 }] });
    const a = new FakeGL(), b = new FakeGL(), protos = [layout(['lookUniforms', 'projectUniforms']), layout(['projectUniforms', 'tg'])];
    const pipes = [a, b].map(gl => protos.map((shaderLayout, i) => Object.assign(Object.create(P), { shaderLayout, handle: { program: i }, sharedRenderPipeline: { linkStatus: 'success' }, device: { gl } })));
    const h = Array.from({ length: 4 }, (_, i) => ({ i })) as any[];
    const buf = (i: number) => Object.assign(Object.create(WEBGLBuffer.prototype), { handle: h[i], glTarget: 35345 });
    const image = (i: number) => Object.assign(Object.create(WEBGLTexture.prototype), { handle: h[i], glTarget: 3553 });
    const draws: [number, any][] = [[0, { lookUniforms: buf(0), projectUniforms: buf(1), image: image(0) }], [0, { lookUniforms: buf(0), projectUniforms: buf(1), image: image(1) }],
      [1, { projectUniforms: buf(1), tgUniforms: buf(2), image: image(1) }], [0, { lookUniforms: buf(3), projectUniforms: buf(1), image: image(0) }],
      [1, { projectUniforms: buf(1), tgUniforms: { buffer: buf(2), offset: 256, size: 64 }, image: image(1) }], [1, { projectUniforms: buf(1), tgUniforms: buf(2), image: image(1) }]];
    for (const [p, v] of draws) expect(run(a, true, pipes[0][p], v)).toEqual(run(b, false, pipes[1][p], v));
    expect(a.calls.length).toBeLessThan(b.calls.length);
    a.deleteBuffer(h[1]);   // deleted: its slot is empty, and a draw with it binds again
    expect(run(a, true, pipes[0][0], draws[0][1]).slots[1]).toBe(h[1]);
  });
});
