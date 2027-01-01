/**
 * The landmarks' near models drawn coarser from far off (`?modelfar=1`; reports/frame_rate_2.md), on the interactive page only. Off by default.
 *
 * A near model (detail/near.ts) is drawn whole from as far as 16 km: City Hall's mouldings and statues are worked on by the graphics card in the
 * opening view, where the whole building is a few dozen pixels. Together the models are a tenth of a wide frame's vertices.
 *
 * Far off, a model is drawn from a coarser copy of its triangles. Every corner is moved to the middle of the cell of a grid it lies in, and a
 * triangle with two corners in one cell, which now has no area, is left out. The cell is at most `px` of a pixel where the model stands, so no corner
 * moves by a pixel; corners that met still meet, so no gap opens; and each triangle that stays keeps its own colour, material, and facing. The copy
 * holds only the corners its triangles use, laid out as luma.gl lays out the model's own (one buffer for all a corner's values).
 *
 * A copy is made in idle time, the first time its size is wanted, and the model is drawn whole (or from a finer copy) until it is there.
 */
import { Buffer as GpuBuffer } from '@luma.gl/core';
import { Geometry, makeInterleavedGeometry } from '@luma.gl/engine';
import { NearModelLayer } from './detail/layer';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const modelFar = { on: false, allowed: false,
  /** The most a corner's cell may be, in pixels where the model stands. # heuristic: a corner moves by under 0.87 of it, a fifth of a pixel */
  px: 0.25,
  stats: { draws: 0, coarse: 0, triangles: 0, trianglesDrawn: 0, made: 0, ms: 0, bytes: 0 } };
/** The cells there are copies for (m). # heuristic: each twice the last, from where a model's smallest parts are under a pixel */
export const CELLS_M = [0.25, 0.5, 1, 2, 4];
/** A model's centre stands for the whole of it: its nearest part is nearer, so the pixel there is taken this much finer. # heuristic */
const NEARER = 0.8;
/** A coarser cell is taken once it fits by this much, so a model at a limit does not go back and forth. # heuristic */
const MARGIN = 1.1;
/** Copies kept a model. # heuristic: the one in use and the one before */
const KEPT = 2;

/** A model's mesh (detail/build.ts): three numbers a corner's place, four its facing and material, four its colour, two more; three corners a triangle. */
export interface Mesh { positions: Float32Array; normals: Int8Array; colors: Uint8Array; aux: Float32Array; indices: Uint32Array }
/** The coarser copy of a mesh for cells of `cell` metres: every corner at the middle of its cell, the triangles that keep an area, and only the corners
 *  those use. */
export function coarser(m: Mesh, cell: number): Mesh {
  const { positions, indices } = m, at = new Float32Array(positions.length);
  for (let i = 0; i < at.length; i++) at[i] = (Math.floor(positions[i] / cell) + 0.5) * cell;
  const same = (a: number, b: number): boolean => at[a * 3] === at[b * 3] && at[a * 3 + 1] === at[b * 3 + 1] && at[a * 3 + 2] === at[b * 3 + 2];
  const to = new Int32Array(positions.length / 3).fill(-1), out = new Uint32Array(indices.length), from: number[] = []; let n = 0;
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const a = indices[t], b = indices[t + 1], c = indices[t + 2];
    if (same(a, b) || same(b, c) || same(a, c)) continue;
    for (const v of [a, b, c]) { if (to[v] < 0) { to[v] = from.length; from.push(v); } out[n++] = to[v]; }
  }
  const take = <T extends Float32Array | Int8Array | Uint8Array>(src: T, size: number): T => {
    const d = new (src.constructor as new (n: number) => T)(from.length * size);
    for (let i = 0; i < from.length; i++) for (let q = 0; q < size; q++) d[i * size + q] = src[from[i] * size + q];
    return d;
  };
  return { positions: take(at, 3), normals: take(m.normals, 4), colors: take(m.colors, 4), aux: take(m.aux, 2), indices: out.slice(0, n) };
}
/** The copy to draw from: the index in CELLS_M of the largest cell that is at most `px` pixels at `mpp` metres a pixel (-1: the model whole), given the
 *  one in use (`was`), which is left for a coarser one only past MARGIN. */
export function cellFor(mpp: number, px: number, was: number): number {
  const size = mpp * px * NEARER;
  let k = -1;
  for (let i = 0; i < CELLS_M.length; i++) if (CELLS_M[i] * (i > was ? MARGIN : 1) <= size) k = i;
  return k;
}

interface Copy { vertices: GpuBuffer; indices: GpuBuffer; count: number; bytes: number; used: number }
const copies = new WeakMap<Mesh, Map<number, Copy>>();
/** What a model drew from when it was made, and the cell it draws from now. */
const whole = new WeakMap<object, { vertices: GpuBuffer; indices: GpuBuffer; count: number; cell: number }>();
const queue: { mesh: Mesh; k: number; device: any }[] = [];
let busy = false, frame = 0;

const idle = (f: () => void): void => { const w = globalThis as any; if (w.requestIdleCallback) w.requestIdleCallback(f, { timeout: 2000 }); else setTimeout(f, 50); };
function make(): void {
  const job = queue.shift();
  if (!job) { busy = false; return; }
  const { mesh, k, device } = job, of = copies.get(mesh)!;
  if (!of.has(k) && modelFar.allowed) {
    const t0 = performance.now(), c = coarser(mesh, CELLS_M[k]);
    // as detail/layer.ts gives luma.gl the model's own, so the one buffer is laid out alike
    const packed = makeInterleavedGeometry(new Geometry({ topology: 'triangle-list', indices: { size: 1, value: c.indices } as never, attributes: {
      positions: { size: 3, value: c.positions }, normals: { size: 4, value: c.normals, normalized: true }, colors: { size: 4, value: c.colors, normalized: true }, aux: { size: 2, value: c.aux } } as never }));
    const data = (packed.attributes as any).geometry.value as Uint8Array, bytes = data.byteLength + c.indices.byteLength;
    // the one used longest ago goes first
    while (of.size >= KEPT) { const [old, o] = [...of].sort((p, q) => p[1].used - q[1].used)[0]; o.vertices.destroy(); o.indices.destroy(); modelFar.stats.bytes -= o.bytes; of.delete(old); }
    of.set(k, { vertices: device.createBuffer({ data, id: `model-far-${k}` }), indices: device.createBuffer({ usage: GpuBuffer.INDEX, data: c.indices, id: `model-far-${k}-indices` }), count: c.indices.length, bytes, used: frame });
    const s = modelFar.stats; s.made++; s.ms += performance.now() - t0; s.bytes += bytes;
  }
  idle(make);
}

/** Metres a CSS pixel at a model's place: its depth in the view (deck.gl's `w`) over the pixels a metre has at depth 1, as far_walls.ts measures a block. */
function metresAPixel(l: any): number {
  const v = l.context.viewport, m = v.viewProjectionMatrix as number[], p = l.props.coordinateOrigin as number[], [x, y] = l.props.place as number[];
  const o = v.projectPosition([p[0], p[1], 0]) as number[], u = v.distanceScales.unitsPerMeter as number[];
  const w = m[3] * (o[0] + x * u[0]) + m[7] * (o[1] + y * u[1]) + m[11] * (l.props.base ?? 0) * u[2] + m[15];
  return w / (u[2] * v.scale * v.focalDistance);
}

let hooked = false;
/** Take hold of the near models' draw (once; `modelFar.on` switches it). */
export function allowModelFar(): void {
  modelFar.allowed = modelFar.on = true;
  if (hooked) return;
  hooked = true;
  const proto = NearModelLayer.prototype as any, draw = proto.draw as (...a: unknown[]) => void;
  proto.draw = function (this: any, ...a: unknown[]): void {
    const model = this.state?.model as any, mesh = this.props.mesh as Mesh, s = modelFar.stats;
    const g = model?._gpuGeometry;
    if (!model || !mesh?.indices || !g?.indices || !g.attributes?.geometry) { draw.apply(this, a); return; }
    let w = whole.get(model);
    if (!w) whole.set(model, w = { vertices: g.attributes.geometry, indices: g.indices, count: mesh.indices.length, cell: -1 });
    frame++;
    let k = modelFar.on ? cellFor(metresAPixel(this), modelFar.px, w.cell) : -1;
    if (k >= 0) {
      let of = copies.get(mesh);
      if (!of) copies.set(mesh, of = new Map());
      if (!of.has(k)) {
        if (!queue.some(q => q.mesh === mesh && q.k === k)) { queue.push({ mesh, k, device: this.context.device }); if (!busy) { busy = true; idle(make); } }
        // until it is there: the coarsest finer one there is
        let have = -1;
        for (const q of of.keys()) if (q < k && q > have) have = q;
        k = have;
      }
    }
    if (k !== w.cell) {
      const c = k >= 0 ? copies.get(mesh)!.get(k)! : null;
      model.setAttributes({ geometry: c ? c.vertices : w.vertices });
      model.setIndexBuffer(c ? c.indices : w.indices);
      model.setVertexCount(c ? c.count : w.count);
      w.cell = k;
    }
    const c = k >= 0 ? copies.get(mesh)!.get(k)! : null;
    if (c) { c.used = frame; s.coarse++; }
    s.draws++; s.triangles += w.count / 3; s.trianglesDrawn += (c ? c.count : w.count) / 3;
    draw.apply(this, a);
  };
}
