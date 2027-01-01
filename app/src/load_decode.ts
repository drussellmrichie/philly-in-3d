/**
 * The scene bundle's binaries (pipeline/binio.py) fetched and decoded: pure functions, shared by the page's thread and the
 * load worker (load_worker.ts), so both paths produce the same bytes. Nothing here touches the page.
 */

import type { Download } from './line_speed';
import { PackedBuildings, type PackSpec } from './buildings_pack';
import { letGo } from './let_go';
import { askFile, sceneUrl, type AskOptions, type FileVersions } from './scene_files';

/** The format of the layers this page reads (pipeline/config.py SCENE_FORMAT): it refuses a layer of another. */
export const SCENE_FORMAT = 2;

export interface ArraySpec {
  file?: string; parts?: string[]; dtype: string; size: number; length: number; encoding?: 'gzip';
  codec?: 'delta-varint' | 'table' | 'delta-planes'; order?: number; step?: number; closed?: boolean; values?: number;
}
export interface LayerManifest {
  format?: number;
  count: number;
  /** `file`, or `parts` for an array over the host's per-file cap (config.SCENE_FILE_MAX_BYTES), joined in order.
   *  `encoding: 'gzip'`: each file gzipped on its own by the hosted site's assembly (tools/assemble_site.py).
   *  `codec: 'delta-varint'`: stored as whole `step`s, delta- and varint-coded (pipeline/binio.py), decoded here;
   *  `closed`: each ring's closing vertex left out, put back from `startIndices`. `codec: 'table'`: the distinct
   *  `values`, then each element's place among them. `codec: 'delta-planes'`: the site's assembly's (deltaPlanes). A layer of triangles comes as an indexed mesh: `indices` into its
   *  vertices, `count` and `startIndices` of its runs of triangles (pipeline/mesh_layers.py). */
  arrays: Record<string, ArraySpec>;
  /** The hosted site's buildings: every array is in this one file (buildings_pack.ts), and none names its own. */
  packed?: PackSpec;
  meta: Record<string, unknown>;
}
export type TypedArray = Float32Array | Float64Array | Uint8Array | Uint16Array | Uint32Array | Int32Array;
export interface LayerData { count: number; arrays: Record<string, TypedArray>; meta: Record<string, unknown> }

const CTORS: Record<string, new (b: ArrayBuffer) => TypedArray> = {
  float32: Float32Array, float64: Float64Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array,
};

/** Why a layer's JSON cannot be read by this page, or null. */
export function formatProblem(m: LayerManifest, name: string): string | null {
  if (m.format === SCENE_FORMAT) return null;
  return `scene layer ${name} is in format ${m.format ?? 1}, this page reads ${SCENE_FORMAT}: export it again, or run tools/reencode_scene.py`;
}

/** Every array of a layer: each file fetched (all asked for before any is read), inflated, its parts joined, decoded. */
export async function decodeArrays(base: string, specs: Record<string, ArraySpec>, packed?: PackSpec, how?: AskOptions): Promise<Record<string, TypedArray>> {
  if (packed) return unpackArrays(base, specs, packed, how);
  const arrays: Record<string, TypedArray> = {};
  const waiting: [string, Uint8Array][] = [];   // positions that need the layer's startIndices
  await Promise.all(Object.entries(specs).map(async ([attr, spec]) => {
    const files = spec.parts ?? [spec.file as string];
    const bufs = await Promise.all(files.map(async f => {
      const r = await askFile(sceneUrl(base, f), how);
      return spec.encoding === 'gzip' ? inflated(r) : r.arrayBuffer();
    }));
    const buf = joinBuffers(bufs);
    if (bufs.length > 1) letGo(...bufs.map(b => new Uint8Array(b)));
    const b = new Uint8Array(buf);
    if (spec.closed) { waiting.push([attr, b]); return; }
    arrays[attr] = decodeArray(b, spec);
    if (spec.codec) letGo(b);   // an array with no codec is its bytes
  }));
  for (const [attr, b] of waiting) { arrays[attr] = decodeArray(b, specs[attr], arrays.startIndices as Uint32Array); letGo(b); }
  // in the JSON's order, whichever file came first
  return Object.fromEntries(Object.keys(specs).map(k => [k, arrays[k]]));
}

/** ... of a layer that is packed in one file, decoded a chunk at a time while the rest is on its way. */
async function unpackArrays(base: string, specs: Record<string, ArraySpec>, packed: PackSpec, how?: AskOptions): Promise<Record<string, TypedArray>> {
  const r = await askFile(sceneUrl(base, packed.file), how);
  const p = new PackedBuildings(specs, packed);
  if (!r.body) p.push(new Uint8Array(await r.arrayBuffer()));
  for (const from = r.body?.getReader(); from;) {
    const { done, value } = await from.read();
    if (done) break;
    p.push(value);
    while (p.next());
  }
  while (p.next());
  return p.arrays();
}

/** One array from its stored bytes, whole (parts joined, inflated). `b` starts its buffer. */
export function decodeArray(b: Uint8Array, spec: ArraySpec, starts?: Uint32Array): TypedArray {
  if (!spec.codec) return new CTORS[spec.dtype](b.buffer as ArrayBuffer);
  if (spec.codec === 'table') return table(b, spec);
  if (spec.codec === 'delta-planes') return deltaPlanes(b, spec);
  if (spec.codec !== 'delta-varint') throw new Error(`unknown codec ${spec.codec as string}: the scene is newer than the page`);
  if (spec.closed) {
    if (!starts) throw new Error('positions without their closing vertices, and no startIndices to put them back from');
    return deltaVarintRings(b, spec.step as number, spec.length, starts);
  }
  return spec.dtype === 'float32' ? deltaVarint(b, spec.size, spec.step as number, spec.length)
    : wholeVarint(b, new CTORS[spec.dtype](new ArrayBuffer(spec.length * BYTES[spec.dtype])), spec.size);
}

/** A table-coded array (pipeline/binio.py encode_table): the values, then a byte or two per element. */
function table(b: Uint8Array, spec: ArraySpec): TypedArray {
  const n = spec.values as number, head = n * BYTES[spec.dtype], buf = b.buffer as ArrayBuffer;
  const values = new CTORS[spec.dtype](buf.slice(0, head)), at = n <= 256 ? new Uint8Array(buf, head) : new Uint16Array(buf.slice(head));
  if (at.length !== spec.length) throw new Error(`table: ${at.length} elements, the JSON says ${spec.length}`);
  const out = new CTORS[spec.dtype](new ArrayBuffer(spec.length * BYTES[spec.dtype]));
  for (let i = 0; i < at.length; i++) out[i] = values[at[i]];
  return out;
}

/** Float32 bits as the site's assembly rearranges them (tools/assemble_site.py delta_planes): byte planes of the zigzagged differences, of `order` 1 or 2,
 *  between the bits of a component's values. */
function deltaPlanes(b: Uint8Array, spec: ArraySpec): Float32Array {
  const n = spec.length, s = spec.size, u = new Int32Array(n);
  if (b.length !== n * 4) throw new Error(`delta-planes: ${b.length} bytes for ${n} values`);
  for (let i = 0; i < n; i++) { const z = b[i] | b[n + i] << 8 | b[2 * n + i] << 16 | b[3 * n + i] << 24; u[i] = (z >>> 1) ^ -(z & 1); }
  for (let k = 0; k < (spec.order ?? 1); k++) for (let i = s; i < n; i++) u[i] += u[i - s];
  return new Float32Array(u.buffer);
}

const BYTES: Record<string, number> = { float32: 4, float64: 8, uint8: 1, uint16: 2, uint32: 4, int32: 4 };

/** The buffers behind the arrays, once each: what a worker hands over without a copy. */
export function transferList(arrays: Record<string, TypedArray>): ArrayBuffer[] {
  return [...new Set(Object.values(arrays).map(a => a.buffer as ArrayBuffer))];
}

/** A binary the hosted site gzips in the file itself (tools/assemble_site.py; docs/deploy.md), inflated by the browser.
 *  Bytes that do not start with the gzip magic were already decoded on the way (a Content-Encoding) and are kept. */
export async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const h = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (h.length < 2 || h[0] !== 0x1f || h[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

/** `gunzip` of an answer as its bytes come in, so they are not all held beside what they inflate to. */
async function inflated(r: Response): Promise<ArrayBuffer> {
  if (!r.body) return gunzip(await r.arrayBuffer());
  const from = r.body.getReader(), held: Uint8Array[] = [];
  let n = 0;
  while (n < 2) { const { done, value } = await from.read(); if (done) break; held.push(value); n += value.length; }   // enough to see what it is
  const head = new Uint8Array(joinBuffers(held.map(h => h.slice().buffer as ArrayBuffer)));
  const whole = new ReadableStream<Uint8Array>({
    start(c) { if (n) c.enqueue(head); },
    async pull(c) { const { done, value } = await from.read(); if (done) c.close(); else c.enqueue(value); },
  });
  const gz = n >= 2 && head[0] === 0x1f && head[1] === 0x8b;
  return new Response(gz ? whole.pipeThrough(new DecompressionStream('gzip') as unknown as ReadableWritablePair<Uint8Array, Uint8Array>) : whole).arrayBuffer();
}

/** A quantized array (pipeline/binio.py encode_delta_varint): LEB128 varints, zigzag, the running sum per component,
 *  times `step`. The sum is kept in whole steps (exact in a double), so the result matches binio's decode bit for bit. */
export function deltaVarint(b: Uint8Array, size: number, step: number, length: number): Float32Array {
  const out = new Float32Array(length);
  const acc = new Float64Array(size);
  let i = 0;
  for (let n = 0; n < length; n++) {
    let z = 0, mul = 1, byte: number;
    do { byte = b[i++]; z += (byte & 0x7f) * mul; mul *= 128; } while (byte & 0x80);
    const c = n % size;
    acc[c] += z % 2 ? -(z + 1) / 2 : z / 2;
    out[n] = acc[c] * step;
  }
  if (i !== b.length) throw new Error(`delta-varint: ${b.length - i} bytes left after ${length} values`);
  return out;
}

/** deltaVarint with step 1 into an array of whole numbers (a layer's `startIndices` and `indices`). */
function wholeVarint<T extends TypedArray>(b: Uint8Array, out: T, size: number): T {
  const acc = new Float64Array(size);
  let i = 0;
  for (let n = 0; n < out.length; n++) {
    let z = 0, mul = 1, byte: number;
    do { byte = b[i++]; z += (byte & 0x7f) * mul; mul *= 128; } while (byte & 0x80);
    const c = n % size;
    acc[c] += z % 2 ? -(z + 1) / 2 : z / 2;
    out[n] = acc[c];
  }
  if (i !== b.length) throw new Error(`delta-varint: ${b.length - i} bytes left after ${out.length} values`);
  return out;
}

/** deltaVarint for XY rings stored without their closing vertex: each ring of `starts` ends on its first vertex. */
export function deltaVarintRings(b: Uint8Array, step: number, length: number, starts: Uint32Array): Float32Array {
  if (starts[starts.length - 1] * 2 !== length) throw new Error(`rings: startIndices end at ${starts[starts.length - 1]}, the positions hold ${length / 2} vertices`);
  const out = new Float32Array(length);
  let i = 0, x = 0, y = 0, o = 0;
  const next = () => {
    let z = 0, mul = 1, byte: number;
    do { byte = b[i++]; z += (byte & 0x7f) * mul; mul *= 128; } while (byte & 0x80);
    return z % 2 ? -(z + 1) / 2 : z / 2;
  };
  for (let r = 0; r + 1 < starts.length; r++) {
    const first = o, last = starts[r + 1] * 2 - 2;
    while (o < last) { x += next(); y += next(); out[o++] = x * step; out[o++] = y * step; }
    out[o++] = out[first]; out[o++] = out[first + 1];
  }
  if (i !== b.length) throw new Error(`delta-varint: ${b.length - i} bytes left after ${length} values`);
  return out;
}

/** The buffers end to end in one (the one itself when there is only one). */
export function joinBuffers(bufs: ArrayBuffer[]): ArrayBuffer {
  if (bufs.length === 1) return bufs[0];
  const out = new Uint8Array(bufs.reduce((n, b) => n + b.byteLength, 0));
  let at = 0;
  for (const b of bufs) { out.set(new Uint8Array(b), at); at += b.byteLength; }
  return out.buffer;
}

/** What the page asks the load worker: a layer by name (its JSON fetched there too), or the arrays of a JSON in hand. */
export interface LoadAsk { id: number; base: string; name?: string; specs?: Record<string, ArraySpec>; packed?: PackSpec; how?: AskOptions }
/** The first message to the worker: the versions of the site's files (scene_files.ts). */
export interface LoadVersions { versions: FileVersions; /** The page's performance.timeOrigin. */ origin: number }
/** What the worker posts first: it is running. */
export interface LoadReady { ready: true }
export interface LoadAnswer { id: number; count?: number; meta?: Record<string, unknown>; arrays?: Record<string, TypedArray>; error?: string; /** What the worker downloaded since its last answer. */ got?: Download[] }

/** The worker's answer to one ask, and the buffers to transfer with it (load_worker.ts posts both). */
export async function answerAsk(ask: LoadAsk): Promise<{ msg: LoadAnswer; transfer: ArrayBuffer[] }> {
  try {
    let count: number | undefined, meta: Record<string, unknown> | undefined, specs = ask.specs;
    if (ask.name !== undefined) {
      const m = await (await askFile(sceneUrl(ask.base, `${ask.name}.json`), ask.how)).json() as LayerManifest;
      const bad = formatProblem(m, ask.name);
      if (bad) throw new Error(bad);
      count = m.count; meta = m.meta; specs = m.arrays;
    }
    const arrays = await decodeArrays(ask.base, specs ?? {}, ask.packed, ask.how);
    return { msg: { id: ask.id, count, meta, arrays }, transfer: transferList(arrays) };
  } catch (err) {
    return { msg: { id: ask.id, error: err instanceof Error ? err.message : String(err) }, transfer: [] };
  }
}
