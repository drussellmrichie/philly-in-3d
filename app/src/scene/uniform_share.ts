/**
 * luma.gl's uniform and binding work before each draw, done once for each distinct state and not once for each model
 * (reports/uniform_path.md).
 *
 * deck.gl sets every shader module's props on every model before every draw, and luma.gl then computes the module's
 * uniforms, merges them into the model's, flattens them, compares them value by value, writes them to a buffer of the
 * model's own if one changed, looks each binding up by name, and binds each buffer. Over Center City that is some 130
 * draws of models with about a dozen modules each, and almost all of it finds nothing new: only the camera, the year,
 * and the year filter change, to the same values for every model. This module replaces the methods that do it:
 *
 * 1. `ShaderInputs.setProps`: a model remembers, for each module, the props it was last given. The same again (compared
 *    by content, below) and nothing is done. Otherwise, if another model has just gone from the same state with the same
 *    props, this one takes that model's result. Only a step no model has made yet runs luma.gl's own code, and its
 *    result is kept for the others. A state is an object that is never changed, and states with equal values are one
 *    object, so from here on "nothing changed" is one comparison of references.
 * 2. `UniformStore.setUniforms`: a block whose state is the object already on the GPU is passed over. A new state is
 *    packed once, into a buffer that every model in that state binds; blocks of equal bytes share a buffer too. A buffer
 *    is written again only once no model holds it.
 * 3. `Model._getBindGroups`, `WEBGLRenderPass.setBindings`, and the pipeline's two loops over its bindings: the names a
 *    program's layout asks for are worked out once per layout, a uniform buffer is bound only to a slot that holds
 *    another one, and a program's samplers are given their texture units once.
 *
 * What reaches the shaders is the same: luma.gl's own code still computes, merges, and packs every distinct state.
 *
 * What "the same props" means. Numbers, strings, and booleans are compared by value (`Object.is`, so 0 and -0 differ),
 * arrays and typed arrays element by element, plain objects key by key, each against a copy, so a caller may change an
 * array in place. Any other object (a viewport, a texture, a light) is compared by reference: deck.gl never changes a
 * viewport, and the page never changes a light. Props that are not a plain object (the `layer` module is given all of a
 * layer's props) are not compared themselves; what the module's `getUniforms` makes of them is. A `getUniforms` must
 * depend on its props alone, which holds for every module of deck.gl 9.4 and of this app.
 *
 * It replaces methods of luma.gl 9.4 and deck.gl 9.4 (`Layer.setShaderModuleProps`) that are not their public
 * interface. `shareUniforms` checks that each is there and leaves luma.gl alone if one is not; an object of another
 * shape than expected goes to luma.gl's own method.
 * app/test/uniform_share.test.ts compares the bytes with luma.gl's own, and render/uniform_check.js does so in the
 * running page. `?ushare=0` turns it off, for comparing.
 */
import { Layer } from '@deck.gl/core';
import { getShaderLayoutBinding, UniformStore } from '@luma.gl/core';
import { Model, ShaderInputs } from '@luma.gl/engine';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Dict = Record<string, unknown>;

/** Steps and states kept per shader module. # heuristic: a frame has at most a few dozen of a module (one per draped
 *  layer or terrain ring, for `tg`); one that is no longer kept is only worked out again. */
const KEPT = 64;

/** Counts for the tests: steps luma.gl worked out, buffers made and written, and uniform buffers bound. */
export const shareCounts = { steps: 0, buffers: 0, writes: 0, binds: 0 };

// --- comparing props and states ---------------------------------------------------------------------------------------

const isList = (v: unknown): v is ArrayLike<unknown> => Array.isArray(v) || (ArrayBuffer.isView(v) && !(v instanceof DataView));
const isPlain = (v: unknown): v is Dict => {
  if (typeof v !== 'object' || v === null) return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};

/** A copy of `v` that later changes to `v` do not reach: arrays and plain objects are copied, other objects kept. */
export function snapshot(v: unknown): unknown {
  if (typeof v !== 'object' || v === null) return v;
  if (isList(v)) { const a = new Array(v.length); for (let i = 0; i < v.length; i++) a[i] = snapshot(v[i]); return a; }
  if (isPlain(v)) { const o: Dict = {}; for (const k in v) o[k] = snapshot(v[k]); return o; }
  return v;
}

/** Whether `b` holds what `a` holds (the file header). */
export function same(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return Object.is(a, b);
  if (isList(a)) {
    if (!isList(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) { const x = a[i], y = b[i]; if (typeof x === 'number' ? !Object.is(x, y) : !same(x, y)) return false; }
    return true;
  }
  if (isPlain(a)) {
    if (!isPlain(b)) return false;
    let n = 0;
    for (const k in a) { if (!same(a[k], b[k]) || (a[k] === undefined && !(k in b))) return false; n++; }
    for (const _ in b) n--;
    return n === 0;
  }
  return a === b;
}

// --- 1. the states of the shader modules --------------------------------------------------------------------------------

/** Props as a model was given them: their names in order, and a copy of each value (`snapshot`). */
interface Key { names: string[]; values: unknown[] }
/** Whether `props` are what `key` was made from: `same`, for the props of a module, which come in one order. */
function matches({ names, values }: Key, props: Dict): boolean {
  let i = 0;
  for (const k in props) {
    if (names[i] !== k) return false;
    const a = values[i++], b = props[k];
    // an array or a plain object in a key is a copy, so one that is the same object is of the kind compared by reference
    if (typeof a === 'object' && a !== null ? a !== b && !same(a, b) : !Object.is(a, b)) return false;
  }
  return i === names.length;
}
/** A model's module went from one state to another when given `key`. */
interface Step { key: Key; from: Dict; fromB: Dict; to: Dict; toB: Dict }
/** The last KEPT of something, newest first when read. */
class Recent<T> {
  private readonly items: T[] = [];
  private at = 0;
  add(v: T): void { this.items[this.at] = v; this.at = (this.at + 1) % KEPT; }
  find(is: (v: T) => boolean): T | undefined {
    const { items } = this, n = items.length;
    for (let i = 1; i <= n; i++) { const v = items[(this.at - i + n) % n]; if (is(v)) return v; }
    return undefined;
  }
}
interface Kept { steps: Recent<Step>; states: Recent<Dict>; bindings: Recent<Dict> }
const kept = new WeakMap<object, Kept>();
const keptFor = (module: object): Kept => {
  let k = kept.get(module);
  if (!k) kept.set(module, k = { steps: new Recent(), states: new Recent(), bindings: new Recent() });
  return k;
};
/** The states that stand for all equal ones. A model starts in a state of its own, equal to every other model's. */
const shared = new WeakSet<Dict>();
/** The one object for the state `v`: `old` or a recent state if equal, else `v` itself from now on. */
function one(v: Dict, old: Dict, recent: Recent<Dict>): Dict {
  if (shared.has(old) && same(old, v)) return old;
  const r = recent.find(x => same(x, v));
  if (r) return r;
  recent.add(v); shared.add(v);
  return v;
}

const LAST = Symbol('uniform_share: the last step of each module');
type Inputs = { setProps(p: Dict): void; modules: Record<string, { getUniforms?: (p: unknown, old: Dict) => unknown }>; moduleUniforms: Record<string, Dict>;
  moduleBindings: Record<string, Dict>; options?: { disableWarnings?: boolean }; [LAST]?: Record<string, Step | undefined> };
const NOTHING: Dict = {};
/** While one layer's models are given the same props (`setShaderModuleProps`): the step of each module that they match. */
let matched: Record<string, Step | undefined> | null = null;

/** deck.gl's `Layer.setShaderModuleProps`: a layer's walls and roofs are two models given one props object. */
function setShaderModuleProps(this: { getModels(): { shaderInputs: Inputs }[] }, props: Dict): void {
  const models = this.getModels();
  if (models.length === 1) { models[0].shaderInputs.setProps(props); return; }
  const outer = matched;
  matched = {};
  try { for (const m of models) m.shaderInputs.setProps(props); } finally { matched = outer; }
}

function setProps(this: Inputs, props: Record<string, unknown>): void {
  const { modules, moduleUniforms, moduleBindings } = this;
  if (!isPlain(props) || props.bindings || !modules || !moduleUniforms || !moduleBindings) { own.setProps.call(this, props); return; }
  hooks?.setProps(this, props);
  const last = this[LAST] ??= {};
  for (const name in props) {
    if (name === 'bindings') continue;
    const module = modules[name], old = moduleUniforms[name], oldB = moduleBindings[name], given = props[name] || NOTHING;
    if (!module) { if (!this.options?.disableWarnings) own.setProps.call(this, { [name]: given }); continue; }
    // the model before this one in the layer has these props in step `m`, so they need no comparing with it
    const l = last[name], m = matched?.[name];
    if (m !== undefined && m === l && l.to === old && l.toB === oldB) continue;
    const key = isPlain(given) ? given : module.getUniforms?.(given, old);
    if (!isPlain(key) || !old || !oldB) { own.setProps.call(this, { [name]: given }); continue; }
    if (l !== undefined && l.to === old && l.toB === oldB && matches(l.key, key)) { if (matched) matched[name] = l; continue; }
    const k = keptFor(module);
    let step = m !== undefined && m.from === old && m.fromB === oldB ? m : k.steps.find(s => s.from === old && s.fromB === oldB && matches(s.key, key));
    if (!step) {
      const copy = { names: Object.keys(key), values: Object.values(key).map(snapshot) };
      own.setProps.call(this, { [name]: given });
      step = { key: copy, from: old, fromB: oldB, to: one(moduleUniforms[name], old, k.states), toB: one(moduleBindings[name], oldB, k.bindings) };
      k.steps.add(step);
      shareCounts.steps++;
    }
    if (matched) matched[name] = step;
    moduleUniforms[name] = step.to; moduleBindings[name] = step.toB;
    last[name] = step;
  }
}

// --- 2. the buffers ------------------------------------------------------------------------------------------------------

/** A GPU buffer with the bytes of one block, and the models that bind it. `gen` counts its writes. */
interface Shared { handle: WebGLBuffer; words: Uint32Array; hash: number; users: number; gen: number; pool: Pool; queued: boolean }
interface Pool { live: Map<number, Shared[]>; free: Shared[] }
/** What one block of a model's store holds: the state on the GPU, its buffer, and luma.gl's buffer object with its own handle. */
interface Held { state: Dict; shared: Shared; buffer: { handle: WebGLBuffer | null }; own: WebGLBuffer | null }
const pools = new WeakMap<WebGL2RenderingContext, Map<number, Pool>>();
/** Each state's buffer, good while the buffer has not been written again (`gen`). */
const placed = new WeakMap<Dict, { shared: Shared; gen: number }>();
const HELD = Symbol('uniform_share: the shared buffer of each block');
type Store = { device: { type: string; gl: WebGL2RenderingContext }; uniformBuffers: Map<string, { handle: WebGLBuffer | null }>;
  shaderBlockWriters: Map<string, { getData(v: Dict): Uint8Array }>; getUniformBufferByteLength(name: string): number; [HELD]?: Map<string, Held> };

function unlist(s: Shared): void {
  const b = s.pool.live.get(s.hash);
  if (!b) return;
  const i = b.indexOf(s);
  if (i >= 0) b.splice(i, 1);
  if (!b.length) s.pool.live.delete(s.hash);
}
/** The buffer that holds `bytes`: one that does already, else a free one written, else a new one of `size` bytes. */
function bufferWith(gl: WebGL2RenderingContext, bytes: Uint8Array, size: number): Shared {
  // the packed block is whole 16-byte rows (std140), so it is whole words
  const words = new Uint32Array(Math.ceil(bytes.byteLength / 4));
  new Uint8Array(words.buffer).set(bytes);
  let hash = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words[i], 0x01000193);
  let bySize = pools.get(gl);
  if (!bySize) pools.set(gl, bySize = new Map());
  const id = size * 65536 + words.length;
  let pool = bySize.get(id);
  if (!pool) bySize.set(id, pool = { live: new Map(), free: [] });
  const hit = pool.live.get(hash)?.find(s => { for (let i = 0; i < words.length; i++) if (s.words[i] !== words[i]) return false; return true; });
  if (hit) return hit;
  // a freed buffer keeps its bytes, and may have been taken up again since; the longest free goes first
  let s: Shared | undefined;
  while ((s = pool.free.shift())) { s.queued = false; if (!s.users) break; }
  if (s) { unlist(s); gl.bindBuffer(gl.COPY_WRITE_BUFFER, s.handle); }
  else {
    s = { handle: gl.createBuffer() as WebGLBuffer, words, hash, users: 0, gen: 0, pool, queued: false };
    shareCounts.buffers++;
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, s.handle);
    gl.bufferData(gl.COPY_WRITE_BUFFER, size, gl.DYNAMIC_DRAW);
  }
  gl.bufferSubData(gl.COPY_WRITE_BUFFER, 0, bytes);
  gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
  shareCounts.writes++;
  s.words = words; s.hash = hash; s.gen++;
  const b = pool.live.get(hash);
  if (b) b.push(s); else pool.live.set(hash, [s]);
  return s;
}
function release(s: Shared): void {
  if (--s.users > 0 || s.queued) return;
  s.queued = true; s.pool.free.push(s);
}

function setUniforms(this: Store, uniforms: Record<string, Dict>, encoder?: unknown): void {
  if (this.device.type !== 'webgl') { own.setUniforms.call(this, uniforms, encoder); return; }
  const held = this[HELD] ??= new Map();
  for (const name in uniforms) {
    const state = uniforms[name], h = held.get(name);
    if (h !== undefined && h.state === state) continue;
    const buffer = this.uniformBuffers.get(name), writer = this.shaderBlockWriters.get(name);
    if (!buffer || !writer) continue;
    let p = placed.get(state);
    if (!p || p.gen !== p.shared.gen) {
      const s = bufferWith(this.device.gl, writer.getData(state), this.getUniformBufferByteLength(name));
      placed.set(state, p = { shared: s, gen: s.gen });
    }
    p.shared.users++;
    if (h) { release(h.shared); h.state = state; h.shared = p.shared; }
    else held.set(name, { state, shared: p.shared, buffer, own: buffer.handle });
    buffer.handle = p.shared.handle;
  }
  hooks?.setUniforms(this, uniforms);
}
/** A model's store goes: its buffers get their own handles back, for luma.gl to delete. */
function destroyStore(this: Store): void {
  for (const h of this[HELD]?.values() ?? []) { h.buffer.handle = h.own; release(h.shared); }
  this[HELD]?.clear();
  own.destroy.call(this);
}

// --- 3. the bindings -----------------------------------------------------------------------------------------------------

interface Layout { bindings: { name: string; type: string }[] }
/** The names each layout binding's value may go by, in the order luma.gl tries them; the names already looked up; and
 *  the layout's uniform blocks in order, which gives each its slot. */
interface Plan { wants: { type: string; a: string; b: string; c: string }[]; seen: Set<string>; blocks: string }
const plans = new WeakMap<object, Plan>();
function planOf(layout: Layout): Plan {
  let p = plans.get(layout);
  if (!p) {
    p = { wants: layout.bindings.map(({ name, type }) => ({ type, a: name, b: `${name}Uniforms`, c: name.replace(/Uniforms$/, '') })), seen: new Set(),
      blocks: layout.bindings.filter(b => b.type === 'uniform').map(b => b.name).join() };
    plans.set(layout, p);
  }
  return p;
}
const FLAT = Symbol('uniform_share: bindings by name');
type Groups = Record<number, Dict> & { [FLAT]?: Dict };

/** WebGL has no bind groups: luma.gl sorts the bindings into them only for its render pass to put them together again. */
function getBindGroups(this: { material?: unknown; device: { type: string } }, layout?: Layout, bindings?: Dict): Groups {
  if (this.material || this.device.type !== 'webgl' || !layout?.bindings.length || !bindings) return own.getBindGroups.call(this, layout, bindings);
  const { seen } = planOf(layout);
  // luma.gl warns of a binding the program does not have: once here
  for (const name in bindings) if (!seen.has(name)) { seen.add(name); getShaderLayoutBinding(layout as never, name); }
  return { 0: bindings, [FLAT]: bindings };
}
type Pass = { pipeline: Pipeline | null; bindings: Dict; bindingsPipeline: Pipeline | null };
function setBindings(this: Pass, groups: Groups, options?: unknown): void {
  const flat = groups?.[FLAT];
  if (!flat || !this.pipeline) { own.setBindings.call(this, groups, options); return; }
  this.bindings = flat; this.bindingsPipeline = this.pipeline;
}

type Pipeline = { shaderLayout: Layout; handle: WebGLProgram; linkStatus: string; device: { gl: WebGL2RenderingContext }; _syncLinkStatus(): void };
function areTexturesRenderable(this: Pipeline, bindings: Dict): boolean {
  for (const w of planOf(this.shaderLayout).wants) if (!(bindings[w.a] || bindings[w.b] || bindings[w.c])) return own.areTexturesRenderable.call(this, bindings);
  return true;
}
/** The uniform blocks, in order, whose slots a program was last given (`Plan.blocks`): a block's slot is program state
 *  that stays until it is set or the program linked again. */
const slotted = new WeakMap<WebGLProgram, string>();
/** The buffer in each uniform slot of a context. */
const slotsOf = new WeakMap<WebGL2RenderingContext, (WebGLBuffer | null | undefined)[]>();
function applyBindings(this: Pipeline, bindings: Dict, options?: unknown): void {
  this._syncLinkStatus();
  if (this.linkStatus !== 'success') return;
  const { gl } = this.device, { wants, blocks } = planOf(this.shaderLayout), slots = slotsOf.get(gl);
  const first = slotted.get(this.handle) !== blocks;
  let plain = !first && !!slots;
  for (let i = 0; plain && i < wants.length; i++) {
    const w = wants[i], v = (bindings[w.a] || bindings[w.b] || bindings[w.c]) as { handle?: unknown; glTarget?: number; texture?: { handle?: unknown; glTarget?: number } } | undefined;
    // a buffer; a texture or a view of one; or a sampler, which WebGL passes over. The rest (a range of a buffer, a
    // framebuffer as a texture, none) is luma.gl's
    plain = !!v && (w.type === 'uniform' ? !!v.handle && v.glTarget === 35345 : w.type === 'texture' ? !!(v.texture ?? v).glTarget && !!(v.texture ?? v).handle : w.type === 'sampler');
  }
  if (!plain) {
    own.applyBindings.call(this, bindings, options);
    slotted.set(this.handle, blocks);
    hooks?.applyBindings(this, bindings);
    return;
  }
  gl.useProgram(this.handle);
  let slot = 0, unit = 0;
  for (let i = 0; i < wants.length; i++) {
    const w = wants[i], v = (bindings[w.a] || bindings[w.b] || bindings[w.c]) as { handle: WebGLBuffer; glTarget: number; texture?: { handle: WebGLTexture; glTarget: number } };
    if (w.type === 'uniform') { if (slots![slot] !== v.handle) gl.bindBufferBase(35345, slot, v.handle); slot++; }
    else if (w.type === 'texture') { const t = v.texture ?? v; gl.activeTexture(33984 + unit++); gl.bindTexture(t.glTarget, t.handle); }
  }
  hooks?.applyBindings(this, bindings);
}
/** The layout whose texture units a program's samplers were last given: program state too, set only here. */
const sampled = new WeakMap<WebGLProgram, Layout>();
/** luma.gl gives each sampler its texture unit before every draw; the units are the layout's, the same each time. */
function applyUniforms(this: Pipeline, uniforms: Dict): void {
  let none = true;
  for (const _ in uniforms) { none = false; break; }
  if (!none || sampled.get(this.handle) !== this.shaderLayout) {
    own.applyUniforms.call(this, uniforms);
    if (none) sampled.set(this.handle, this.shaderLayout); else sampled.delete(this.handle);
  }
  hooks?.applyUniforms(this);
}
/** Keeps `slotsOf` and `slotted` true whoever makes the call. */
function watchSlots(p: WebGL2RenderingContext): void {
  const base = p.bindBufferBase, range = p.bindBufferRange, del = p.deleteBuffer, link = p.linkProgram;
  const of = (gl: WebGL2RenderingContext) => { let s = slotsOf.get(gl); if (!s) slotsOf.set(gl, s = []); return s; };
  p.bindBufferBase = function (target, i, b) { if (target === 35345) { of(this)[i] = b; shareCounts.binds++; } base.call(this, target, i, b); };
  p.bindBufferRange = function (target, i, b, offset, size) { if (target === 35345) of(this)[i] = undefined; range.call(this, target, i, b, offset, size); };
  p.deleteBuffer = function (b) { const s = of(this); for (let i = 0; i < s.length; i++) if (s[i] === b) s[i] = undefined; del.call(this, b); };
  p.linkProgram = function (program) { slotted.delete(program); sampled.delete(program); link.call(this, program); };
}

// --- putting it in ---------------------------------------------------------------------------------------------------------

/** luma.gl's own methods. */
const own: Record<string, (...a: any[]) => any> = {};
/** render/uniform_check.js, when a probe has put it in the page before the page's own script. */
interface Hooks { start(own: object, slots: object): void; setProps(inputs: object, props: object): void; setUniforms(store: object, uniforms: object): void; applyBindings(pipeline: object, bindings: object): void;
  applyUniforms(pipeline: object): void }
let hooks: Hooks | undefined;

/** Replaces the methods of `protos` this module has a version of, all or none: false if one of them is missing. */
function replace(...sets: [any, Record<string, [string, (...a: any[]) => any]>][]): boolean {
  if (sets.some(([p, ms]) => !p || Object.keys(ms).some(m => typeof p[m] !== 'function'))) return false;
  for (const [p, ms] of sets) for (const m in ms) { const [name, f] = ms[m]; own[name] = p[m]; p[m] = f; }
  return true;
}
let on = false;
/** Puts the shared path in, once, before the first model is made. False if this luma.gl has not the methods it replaces. */
export function shareUniforms(context: WebGL2RenderingContext | undefined = globalThis.WebGL2RenderingContext?.prototype): boolean {
  if (on) return true;
  const M = Model.prototype as any;
  if (!context || typeof M.draw !== 'function' || typeof M._getBindGroups !== 'function'
    || ['getUniformBufferByteLength', 'getUniformBufferData'].some(m => typeof (UniformStore.prototype as any)[m] !== 'function')) return false;
  if (!replace([ShaderInputs.prototype, { setProps: ['setProps', setProps] }], [UniformStore.prototype, { setUniforms: ['setUniforms', setUniforms], destroy: ['destroy', destroyStore] }],
    [Layer.prototype, { setShaderModuleProps: ['setShaderModuleProps', setShaderModuleProps] }])) return false;
  on = true;
  hooks = (globalThis as { __uniformCheck?: Hooks }).__uniformCheck;
  hooks?.start(own, slotsOf);
  // luma.gl does not export its render pass and pipeline, so their methods are replaced at the first draw
  const draw = M.draw;
  M.draw = function (this: { pipeline?: object }, pass: object) {
    M.draw = draw;
    shareBindings(Object.getPrototypeOf(pass ?? {}), Object.getPrototypeOf(this.pipeline ?? {}), context);
    return draw.call(this, pass);
  };
  return true;
}
/** Part 3, on the prototypes of the render pass and the pipeline. False if this luma.gl has not the methods it replaces. */
export function shareBindings(pass: any, pipeline: any, context: WebGL2RenderingContext): boolean {
  if (typeof pipeline?._syncLinkStatus !== 'function' || !replace([Model.prototype, { _getBindGroups: ['getBindGroups', getBindGroups] }], [pass, { setBindings: ['setBindings', setBindings] }],
    [pipeline, { _areTexturesRenderable: ['areTexturesRenderable', areTexturesRenderable], _applyBindings: ['applyBindings', applyBindings], _applyUniforms: ['applyUniforms', applyUniforms] }])) return false;
  watchSlots(context);
  return true;
}
