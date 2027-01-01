/**
 * The still scene kept while only the traffic moves (reports/traffic_still.md), on the interactive page only.
 *
 * With the camera still and the traffic playing, every frame used to draw the whole city again to move a few hundred
 * cars. Here the scene without its traffic is drawn once and kept, and each frame after that draws the moving things
 * alone and lays them over it. `?keepstill=0` turns it off; a scripted render never takes this path.
 *
 * WebGL 2 cannot copy one multisampled framebuffer into another (a blit's target must have one sample a pixel), so the
 * kept colour and depth cannot simply be put back before each frame. They need not be:
 *
 * - The kept depth is never written after it is made. A frame draws the traffic twice: into its own colour and depth, as
 *   if nothing else stood there, and then against the kept depth, marking in the stencil the samples where any of it
 *   shows (where any shows, the nearest does). What is unmarked is wiped. That leaves the traffic as the full frame
 *   would show it, sample by sample.
 * - It is resolved, and laid over the kept picture (resolved too) on the canvas. The labels are drawn after the traffic
 *   and over everything, so the picture is kept with them and without: a pixel with no traffic in it takes the one with
 *   them, and where there is traffic the labels are drawn over it as ever.
 * - Near water has ripples that drift with the clock (look/water.ts). Where the view is close enough to show them the
 *   water is drawn alone each frame as well, and the kept picture is changed by what the water's own colour changed by.
 *   How much of a pixel is water, under whatever is drawn over it, is the kept picture less the same picture with
 *   black water, which the frame after the first one draws.
 *
 * What can differ from a full redraw: a pixel the traffic covers in part where the scene's own edge runs too (a tree
 * before a ship), since the kept picture has one colour a pixel there and not one a sample; and rounding, one step of
 * 255, where ripples show through a shadow or beside an edge.
 *
 * When the kept copy holds: the camera, the size, the list of layers, and the values the shaders read outside their props
 * (`outside`) are the same as when it was made, and deck.gl has flagged no layer but the traffic as changed. Anything
 * else is a full frame, and a copy is made only after SETTLE_FRAMES frames with nothing changed.
 * No WebGL call or shader here is used by the full path, so with this off, or given up on, nothing is different.
 */
import type { Deck, Layer, Viewport } from '@deck.gl/core';
import { farPaint } from './far_paint';
import { heldFrame } from './held_filter';
import { tileFrame } from './live';
import { lodState } from './lod';
import { lookState } from './look/uniforms';
import { RIPPLE_LOD, RIPPLE_M } from './look/water';
import { ownEdges, withOwnEdges } from './own_edges';
import { terrainState } from './terrain';

/** Full frames in a row with nothing but the traffic changed before a copy is made. # heuristic: a copy costs a frame and
 *  a little more, so one is not made for each step of tiles or paint still coming in. */
export const SETTLE_FRAMES = 3;
/** The copy's memory is let go this long after the last frame that used it (ms). # heuristic: long enough that a turn of
 *  the camera, and the second after it before the next copy, do not allocate it again. */
export const RELEASE_MS = 5000;
/** Kept frames after the buffers are allocated before WebGL is asked whether they really were: by then little is queued
 *  before the question. # heuristic */
const ASK_AFTER = 10;
/** No copy is kept that would take more than this (bytes): 72 a pixel with 4 samples, so up to about 4.6 million pixels, a
 *  2560x1600 screen. # heuristic: a sharper screen draws in full, as before. */
export const MOST_BYTES = 320 * 2 ** 20;

/* eslint-disable @typescript-eslint/no-explicit-any */
interface DrawParam { shouldDrawLayer: boolean; layerRenderIndex?: number; shaderModuleProps?: any; layerParameters?: Record<string, unknown> }
interface PassOptions { layers: Layer[]; viewports: Viewport[]; canvasContext?: any; target?: unknown; [k: string]: unknown }
interface LayersPass { render(o: PassOptions): unknown; _lastRenderIndex: number; _getDrawLayerParams(v: Viewport, o: object): DrawParam[] }
type Item = { layer: Layer; p: DrawParam };

const rootId = (l: Layer): string => { let q = l as Layer & { parent: Layer | null }; while (q.parent) q = q.parent as typeof q; return q.id; };
/** The layers a kept frame draws again: the traffic, and over it what is drawn whatever its depth (the labels). */
export const isTraffic = (id: string): boolean => id.startsWith('traffic-');
export const isLabel = (id: string): boolean => /labels$/.test(id);

/** Whether the water shows ripples anywhere in the view (look/water.ts): they are drawn where a pixel covers less than
 *  this many metres, and the nearest ground in the frame is along its bottom edge. */
export function ripplesShow(v: Viewport, pixelRatio: number): boolean {
  const most = RIPPLE_LOD[1] * RIPPLE_M[0] * 1.25;   // # heuristic: a quarter over, for ground above the plane this reads
  const mLat = 111_319.49, mLon = mLat * Math.cos(((v as unknown as { latitude: number }).latitude * Math.PI) / 180);
  for (const x of [0, v.width / 2, v.width - 1]) {
    const a = v.unproject([x, v.height]), b = v.unproject([x + 1, v.height]);
    const m = Math.hypot((b[0] - a[0]) * mLon, (b[1] - a[1]) * mLat) / pixelRatio;
    if (!(m > most)) return true;
  }
  return false;
}

/** The values shaders read at draw time that are in no layer's props. The clock's seconds are left out: they move only
 *  the traffic and the ripples. */
function outside(): unknown[] {
  const { seconds: _s, trees, ...look } = lookState, fp = farPaint.current;
  return [...Object.values(look), ...trees, tileFrame.version, heldFrame.version, ...Object.values(lodState),
    farPaint.active, fp, fp?.readyCount, terrainState.on, terrainState.exag, terrainState.bank];
}
const sameList = (a: readonly unknown[], b: readonly unknown[]): boolean => a.length === b.length && a.every((v, i) => Object.is(v, b[i]));

const VS = `#version 300 es
void main() { vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0); gl_Position = vec4(p, 0.0, 1.0); }`;
const FS_WIPE = `#version 300 es
precision mediump float;
out vec4 c;
void main() { c = vec4(0.0); }`;
const FS_LAY = `#version 300 es
precision highp float;
uniform highp sampler2D still, bare, moving, dry, water0, water1;
uniform bool ripples;
uniform int part;   // 0: the pixels with no traffic in them; 1: the others
out vec4 c;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 s = texelFetch(still, p, 0), m = texelFetch(moving, p, 0);
  if ((m.a > 0.0) != (part == 1)) discard;
  if (ripples) {
    vec3 a = texelFetch(water0, p, 0).rgb, b = texelFetch(water1, p, 0).rgb;
    vec3 share = s.rgb - texelFetch(dry, p, 0).rgb;
    if (part == 1) s = texelFetch(bare, p, 0);
    s.rgb = clamp(s.rgb + share * mix(vec3(0.0), b / max(a, vec3(1e-3)) - 1.0, greaterThan(a, vec3(0.01))), 0.0, 1.0);
  } else if (part == 1) s = texelFetch(bare, p, 0);
  c = m + s * (1.0 - m.a);
}`;

const TEX = ['still', 'bare', 'moving', 'dry', 'water0', 'water1'] as const;
type TexName = typeof TEX[number];
interface Buffers {
  w: number; h: number; samples: number; bytes: number;
  color: WebGLRenderbuffer; keptDepth: WebGLRenderbuffer; ownDepth: WebGLRenderbuffer;
  /** The colour with the kept depth, and with the depth of the frame's own. */
  kept: any; own: any; keptFb: WebGLFramebuffer; ownFb: WebGLFramebuffer;
  tex: Partial<Record<TexName, { t: WebGLTexture; fb: WebGLFramebuffer }>>;
}

export class KeepStill {
  /** Off: every frame is a full one (the checks switch it to compare). */
  on = true;
  /** Counts for the checks: full frames, copies made, frames laid over a copy, and the copy's memory now (bytes). */
  readonly stats = { full: 0, copies: 0, kept: 0, bytes: 0, ripples: false, failed: '', why: '' };
  private changed = '';
  private clean = 0;
  private key: unknown[] = [];
  private valid = false;
  private needDry = false;
  private ripples = false;
  private viewport: Viewport | null = null;
  private index = new Map<string, number>();
  private buf: Buffers | null = null;
  private progs: { wipe: WebGLProgram; lay: WebGLProgram; at: Record<string, WebGLUniformLocation | null> | null; vao: WebGLVertexArrayObject } | null = null;
  private hooked = false;
  private samples = 0;
  private unasked = 0;
  private usedAt = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** `active`: whether the traffic plays under a still camera with the scene whole. */
  constructor(private readonly deck: Deck<any>, private readonly active: () => boolean) {
    const dk = deck as any, needs = dk.needsRedraw.bind(deck);
    // deck.gl clears its layers' flags as it decides to draw, so they are read just before
    dk.needsRedraw = (o?: { clearRedrawFlags: boolean }) => {
      if (o?.clearRedrawFlags) { this.hook(); this.look(); }
      return needs(o);
    };
  }

  private hook(): void {
    const pass = (this.deck as any).deckRenderer?.drawLayersPass as LayersPass | undefined;
    if (this.hooked || !pass || typeof pass._getDrawLayerParams !== 'function') return;
    this.hooked = true;
    // Each question put to WebGL waits for every frame queued before it, a third of a second when it was asked at the
    // copy, so all of them are asked here, at the page's first draw, when nothing is queued.
    try { this.ask((this.deck as any).device.gl); } catch (e) { this.giveUp(String(e)); }
    const full = withOwnEdges((this.deck as any).device, pass.render.bind(pass));
    pass.render = o => {
      let out: unknown = null;
      try { out = this.frame(pass, o, full); } catch (e) { this.giveUp(String(e)); }
      if (out) return out;
      this.stats.full++;
      return full(o);
    };
  }

  /** Notes a layer that changed since the last frame, other than the traffic. */
  private look(): void {
    if (this.changed || !this.on || !this.active()) return;
    for (const l of ((this.deck as any).layerManager?.getLayers() ?? []) as Layer[]) {
      if (l.isComposite || !l.props.visible || !l.getNeedsRedraw({ clearRedrawFlags: false })) continue;
      if (!isTraffic(rootId(l))) { this.changed = l.id; return; }
    }
  }

  /** Draws the frame over the kept copy; null for a frame to be drawn in full. */
  private frame(pass: LayersPass, o: PassOptions, full: (o: PassOptions) => unknown): unknown {
    const changed = this.changed;
    this.changed = '';
    if (!this.on || this.stats.failed || !this.active() || o.viewports.length !== 1 || o.target) { this.drop('not still'); return null; }
    const device = (this.deck as any).device, ctx = o.canvasContext ?? device.canvasContext, gl = device.gl as WebGL2RenderingContext;
    const [w, h] = ctx.getDrawingBufferSize() as [number, number], v = o.viewports[0];
    if (gl.isContextLost()) { this.giveUp('context lost'); return null; }
    const ids: string[] = [];
    for (const l of o.layers) if (!l.isComposite && l.props.visible) ids.push(l.id);
    const key = [w, h, ctx.cssToDeviceRatio(), ids.join(), ...outside()];
    const why = changed || (!this.viewport || !(v === this.viewport || v.equals(this.viewport)) ? 'view' : sameList(key, this.key) ? '' : 'state');
    if (why) {
      this.key = key; this.viewport = v;
      this.drop(why);
      return null;
    }
    if (++this.clean < SETTLE_FRAMES) return null;
    if (!this.valid) return this.copy(gl, device, pass, o, v, w, h) ? this.lay(gl, device, pass, o, v) : null;
    if (this.needDry) this.drawDry(device, gl, pass, o, v);
    return this.lay(gl, device, pass, o, v);
  }

  private drop(why: string): void {
    if (this.valid) this.stats.why = why;
    this.valid = false; this.clean = 0;
  }
  private giveUp(why: string): void {
    this.stats.failed = why; this.valid = false;
    console.warn(`keep still: off, ${why}`);
    try { this.release(); } catch { /* the context is gone */ }
  }

  /** The layers of a frame with what deck.gl draws each with. A kept frame asks for its own few layers only, and gives them
   *  the places in the list they had when the copy was made (deck.gl offsets each layer's depth by its place). */
  private items(pass: LayersPass, o: PassOptions, v: Viewport, want?: (id: string) => boolean): Item[] {
    const layers = want ? o.layers.filter(l => want(rootId(l))) : o.layers;
    pass._lastRenderIndex = -1;
    if (!layers.length) return [];
    const ps = pass._getDrawLayerParams(v, { ...o, layers, pass: 'screen' });
    const out: Item[] = [];
    layers.forEach((layer, i) => {
      const p = ps[i];
      if (!p.shouldDrawLayer) return;
      if (want) p.layerRenderIndex = this.index.get(layer.id) ?? p.layerRenderIndex; else this.index.set(layer.id, p.layerRenderIndex!);
      if (!layer.isComposite) out.push({ layer, p });
    });
    return out;
  }

  /** As deck.gl's own pass draws a list of layers (LayersPass), with WebGL state of ours around it. `state`: for one layer. */
  private draw(device: any, framebuffer: any, v: Viewport, items: Item[], clear: { color?: boolean; depth?: boolean; stencil?: boolean },
    params: object | null, state?: (l: Layer) => object | null): void {
    const ratio = device.canvasContext.cssToDeviceRatio(), H = framebuffer.height;
    const view = [v.x * ratio, H - (v.y + v.height) * ratio, v.width * ratio, v.height * ratio];
    const rp = device.beginRenderPass({ framebuffer, parameters: { viewport: view }, clearColor: clear.color ? [0, 0, 0, 0] : false,
      clearDepth: clear.depth ? 1 : false, clearStencil: clear.stencil ? 0 : false });
    try {
      if (params) device.setParametersWebGL(params);
      for (const { layer, p } of items) {
        if (p.shaderModuleProps.project) p.shaderModuleProps.project.viewport = v;
        (layer.context as any).renderPass = rp;
        const go = () => (layer as any)._drawLayer({ renderPass: rp, shaderModuleProps: p.shaderModuleProps, uniforms: { layerIndex: p.layerRenderIndex }, parameters: p.layerParameters });
        const own = state?.(layer);
        if (own) device.withParametersWebGL(own, go); else go();
      }
    } finally { rp.end(); }
  }

  /** Draws the scene without its traffic, and keeps it without its labels and with them. */
  private copy(gl: WebGL2RenderingContext, device: any, pass: LayersPass, o: PassOptions, v: Viewport, w: number, h: number): boolean {
    this.index.clear();
    const all = this.items(pass, o, v);
    this.ripples = lookState.illustrative && all.some(i => i.layer.id === 'water') && ripplesShow(v, device.canvasContext.cssToDeviceRatio());
    const b = this.buffers(gl, device, w, h);
    if (!b) return false;
    this.draw(device, b.kept, v, all.filter(i => !this.live(i.layer)), { color: true, depth: true, stencil: true }, null);
    this.resolve(gl, b, 'bare');
    this.draw(device, b.kept, v, all.filter(i => isLabel(rootId(i.layer))), {}, null);
    this.resolve(gl, b, 'still');
    if (this.ripples) this.water(gl, device, b, v, all, 'water0');
    this.needDry = this.ripples;
    this.valid = true;
    this.stats.copies++; this.stats.ripples = this.ripples;
    return true;
  }
  private live(l: Layer): boolean { const id = rootId(l); return isTraffic(id) || isLabel(id); }

  /** The same scene with its water black: how much of each pixel the water is. */
  private drawDry(device: any, gl: WebGL2RenderingContext, pass: LayersPass, o: PassOptions, v: Viewport): void {
    const b = this.buf!, index = new Map(this.index);
    const all = this.items(pass, o, v);
    this.index = index;
    this.draw(device, b.own, v, all.filter(i => !isTraffic(rootId(i.layer))), { color: true, depth: true, stencil: true }, null,
      l => (l.id === 'water' ? { blendFunc: [gl.ZERO, gl.ZERO, gl.ONE, gl.ONE_MINUS_SRC_ALPHA] } : null));
    this.resolve(gl, b, 'dry');
    this.needDry = false;
  }
  /** The water alone, at the frame's second. */
  private water(gl: WebGL2RenderingContext, device: any, b: Buffers, v: Viewport, items: Item[], to: TexName): void {
    this.draw(device, b.own, v, items.filter(i => i.layer.id === 'water'), { color: true, depth: true }, null);
    this.resolve(gl, b, to);
  }

  /** A frame: the traffic (and the ripples) at its second over the kept copy, and the labels over both. */
  private lay(gl: WebGL2RenderingContext, device: any, pass: LayersPass, o: PassOptions, v: Viewport): unknown {
    if (this.unasked && !--this.unasked) this.made(gl);
    const b = this.buf!, items = this.items(pass, o, v, id => isTraffic(id) || isLabel(id) || (this.ripples && id === 'water'));
    const traffic = items.filter(i => isTraffic(rootId(i.layer)));
    if (this.ripples) this.water(gl, device, b, v, items, 'water1');
    const { wipe, lay, vao } = this.progs!, at = this.uniforms(gl);
    this.draw(device, b.own, v, traffic, { color: true, depth: true }, null);
    this.draw(device, b.kept, v, traffic, { stencil: true }, { colorMask: [false, false, false, false], depthMask: false, stencilTest: true,
      stencilFunc: [gl.ALWAYS, 1, 1], stencilOp: [gl.KEEP, gl.KEEP, gl.REPLACE] });
    const flat = { viewport: [0, 0, b.w, b.h], depthTest: false, depthMask: false, blend: false, scissorTest: false, [gl.CULL_FACE]: false, colorMask: [true, true, true, true] };
    gl.bindVertexArray(vao);
    device.withParametersWebGL({ ...flat, framebuffer: b.kept, stencilTest: true, stencilFunc: [gl.NOTEQUAL, 1, 1], stencilOp: [gl.KEEP, gl.KEEP, gl.KEEP] }, () => {
      gl.useProgram(wipe); gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    this.resolve(gl, b, 'moving');
    const canvas = (o.canvasContext ?? device.canvasContext).getCurrentFramebuffer();
    gl.bindVertexArray(vao);
    device.withParametersWebGL({ ...flat, framebuffer: canvas, stencilTest: true, stencilMask: 1, stencilFunc: [gl.ALWAYS, 1, 1], stencilOp: [gl.KEEP, gl.KEEP, gl.REPLACE] }, () => {
      gl.clearBufferfi(gl.DEPTH_STENCIL, 0, 1, 0);
      gl.useProgram(lay);
      gl.uniform1i(at.ripples, this.ripples && !this.needDry ? 1 : 0);
      TEX.forEach((name, i) => {
        gl.uniform1i(at[name], i);
        gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, (b.tex[name] ?? b.tex.still!).t);
      });
      // the pixels with traffic in them are marked, for the labels
      gl.uniform1i(at.part, 1); gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.STENCIL_TEST);
      gl.uniform1i(at.part, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      for (let i = TEX.length - 1; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    });
    gl.bindVertexArray(null);
    const labels = items.filter(i => isLabel(rootId(i.layer)));
    if (labels.length && traffic.length) this.draw(device, canvas, v, labels, {}, { stencilTest: true, stencilFunc: [gl.EQUAL, 1, 1], stencilOp: [gl.KEEP, gl.KEEP, gl.KEEP] });
    device.submit();
    this.stats.kept++;
    this.usedAt = performance.now();
    this.timer ??= setTimeout(this.sweep, RELEASE_MS);
    return [{ totalCount: o.layers.length, visibleCount: items.length, compositeCount: 0, pickableCount: 0 }];
  }

  // --- the buffers -------------------------------------------------------------------------------------------------------

  private readonly sweep = (): void => {
    const left = this.usedAt + RELEASE_MS - performance.now();
    this.timer = left > 0 ? setTimeout(this.sweep, left + 20) : null;
    if (left <= 0) this.release();
  };
  private release(): void {
    this.valid = false;
    const b = this.buf, gl = (this.deck as any).device?.gl as WebGL2RenderingContext | undefined;
    this.buf = null; this.stats.bytes = 0;
    if (!b || !gl) return;
    b.kept.destroy(); b.own.destroy();
    gl.deleteFramebuffer(b.keptFb); gl.deleteFramebuffer(b.ownFb);
    for (const r of [b.color, b.keptDepth, b.ownDepth]) gl.deleteRenderbuffer(r);
    for (const t of Object.values(b.tex)) { gl.deleteFramebuffer(t.fb); gl.deleteTexture(t.t); }
  }

  private buffers(gl: WebGL2RenderingContext, device: any, w: number, h: number): Buffers | null {
    if (this.buf && (this.buf.w !== w || this.buf.h !== h)) this.release();
    if (!this.buf) {
      const { samples } = this;
      if (w * h * (12 * Math.max(1, samples) + 4 * TEX.length) > MOST_BYTES) { this.stats.why = 'too large'; return null; }
      const rb = (format: number) => {
        const r = gl.createRenderbuffer()!;
        gl.bindRenderbuffer(gl.RENDERBUFFER, r);
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
        return r;
      };
      const color = rb(gl.RGBA8), keptDepth = rb(gl.DEPTH24_STENCIL8), ownDepth = rb(gl.DEPTH24_STENCIL8);
      gl.bindRenderbuffer(gl.RENDERBUFFER, null);
      const fb = (depth: WebGLRenderbuffer) => {
        const f = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        return f;
      };
      const keptFb = fb(keptDepth), ownFb = fb(ownDepth);
      this.unasked = ASK_AFTER;
      this.buf = { w, h, samples, bytes: 3 * 4 * w * h * Math.max(1, samples), color, keptDepth, ownDepth, keptFb, ownFb, tex: {},
        kept: device.createFramebuffer({ id: 'keep-still', handle: keptFb, width: w, height: h }),
        own: device.createFramebuffer({ id: 'keep-still-own', handle: ownFb, width: w, height: h }) };
    }
    for (const n of TEX) if (this.ripples || n === 'still' || n === 'bare' || n === 'moving') this.texture(gl, this.buf, n);
    this.stats.bytes = this.buf.bytes + 4 * w * h * Object.keys(this.buf.tex).length;
    return this.buf;
  }
  /** Throws, and so gives up for good, if the memory was refused. */
  private made(gl: WebGL2RenderingContext): void {
    const b = this.buf!;
    for (const f of [b.keptFb, b.ownFb, ...Object.values(b.tex).map(t => t.fb)]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('no memory for the copy');
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  private texture(gl: WebGL2RenderingContext, b: Buffers, name: TexName): void {
    if (b.tex[name]) return;
    const t = gl.createTexture()!, fb = gl.createFramebuffer()!;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, b.w, b.h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    b.tex[name] = { t, fb };
  }
  /** The samples of the colour, averaged into a texture. */
  private resolve(gl: WebGL2RenderingContext, b: Buffers, to: TexName): void {
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, b.ownFb);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, b.tex[to]!.fb);
    gl.blitFramebuffer(0, 0, b.w, b.h, 0, 0, b.w, b.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** The canvas's samples, whether a framebuffer like it can be made, and the two programs (linked by the first copy). */
  private ask(gl: WebGL2RenderingContext): void {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.samples = ownEdges.on ? ownEdges.still : gl.getParameter(gl.SAMPLES) as number;   // the canvas's own (or the page's: own_edges.ts), so each edge falls on the same samples
    const fb = gl.createFramebuffer(), rbs = [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL_ATTACHMENT]].map(([format, at]) => {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, 4, 4);
      return [r, at] as const;
    });
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    for (const [r, at] of rbs) gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    for (const [r] of rbs) gl.deleteRenderbuffer(r);
    if (!ok) { this.giveUp('no such framebuffer'); return; }
    const make = (fs: string) => {
      const p = gl.createProgram()!;
      for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); gl.deleteShader(s);
      }
      gl.linkProgram(p);
      return p;
    };
    this.progs = { wipe: make(FS_WIPE), lay: make(FS_LAY), vao: gl.createVertexArray()!, at: null };
  }
  /** Where the uniforms are, asked once, at the first copy. */
  private uniforms(gl: WebGL2RenderingContext): Record<string, WebGLUniformLocation | null> {
    const { progs } = this;
    if (progs!.at) return progs!.at;
    for (const p of [progs!.wipe, progs!.lay]) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
    return progs!.at = Object.fromEntries(['ripples', 'part', ...TEX].map(n => [n, gl.getUniformLocation(progs!.lay, n)]));
  }
}
