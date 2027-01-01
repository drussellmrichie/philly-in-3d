/**
 * The page's large binary layer data on the GPU alone (reports/phone_memory.md).
 *
 * deck.gl keeps the array it uploaded an attribute from for the life of the layer, and gives every layer a buffer of its
 * own. Here an attribute's description (`BinAttr`: deck.gl's `{ value, size, ... }`) is uploaded once, after which it
 * names the buffer and its array is let go. deck.gl takes such a description as it takes one with an array, so layers
 * that share the description share the buffer, and a layer made again from the same data uses the same buffer.
 *
 * A buffer lives as long as its description does: deck.gl's attributes hold the description they were given, so it
 * outlives every layer that draws it, and once nothing holds it the buffer is destroyed (FinalizationRegistry).
 */
import { Buffer, type Device } from '@luma.gl/core';
import { letGo } from '../let_go';

export type Values = Float32Array | Uint8Array | Uint16Array | Uint32Array;
/** A binary attribute in deck.gl's form. `value` is gone once `buffer` is there (toGpu); `count`: values it held. */
export interface BinAttr<V extends Values = Values> { value: V; size: number; normalized?: boolean; buffer?: Buffer; count?: number;
  /** The array was made for this attribute alone (tiles.ts slice), so its memory goes as soon as it is uploaded. */
  own?: boolean;
  /** Where layers.ts prepareBuildings keeps it until it is uploaded. */
  held?: Set<BinAttr>;
  /** On outlines whose roofs deck.gl triangulated (live.ts updateGeometry): the triangles, kept with them, since another
   *  layer given the same outlines later has no array to triangulate again. */
  roofs?: { indices: BinAttr; indexStarts: Uint32Array } }

const TYPE = new Map<unknown, string>([[Float32Array, 'float32'], [Uint8Array, 'uint8'], [Uint16Array, 'uint16'], [Uint32Array, 'uint32']]);
const typeOf = (v: Values): string => { for (const [C, t] of TYPE) if (v instanceof (C as new () => Values)) return t; throw new Error('gpu_data: an array type with no buffer type'); };
const unused = typeof FinalizationRegistry === 'undefined' ? null : new FinalizationRegistry<Buffer>(b => b.destroy());

/** Upload an attribute and let go of its array. Nothing is done for one already uploaded or given as a constant. */
export function toGpu(device: Device, a: BinAttr, indexed = false): void {
  if (a.buffer || !a.value || (a as { constant?: boolean }).constant) return;
  const v = a.value, stride = a.size * v.BYTES_PER_ELEMENT, type = typeOf(v);
  // two spare rows, as deck.gl leaves (data-column.js setData): a wall reads the vertex after its own
  const buffer = device.createBuffer({ usage: (indexed ? Buffer.INDEX : Buffer.VERTEX) | Buffer.COPY_DST,
    ...(indexed ? { indexType: 'uint32' as const } : {}), byteLength: v.byteLength + stride * 2 });
  if (v.byteLength) buffer.write(v);
  Object.assign(a, { buffer, count: v.length, type: a.normalized ? type.replace('int', 'norm') : type, bytesPerElement: v.BYTES_PER_ELEMENT, stride });
  delete (a as { value?: Values }).value;
  if (a.own) letGo(v);
  a.held?.delete(a); delete a.held;
  unused?.register(a, buffer);
}

/** Let go of the pixels a texture was made from: luma.gl keeps them in the texture's props, and in its view's, for as
 *  long as the texture lives. A picture (ImageBitmap) is closed too, so its memory goes now and not when it is collected;
 *  `spentImage` stands for it afterwards. Returns the texture. */
export function dropPixels<T>(tex: T): T {
  const t = tex as { props?: { data?: unknown }; view?: { props?: { data?: unknown } } };
  const d = t.props?.data;
  if (t.props) t.props.data = null;
  if (t.view?.props) t.view.props.data = null;
  if (typeof ImageBitmap !== 'undefined' && d instanceof ImageBitmap) d.close();
  return tex;
}
/** The size of a picture whose pixels are on the GPU, for the code that reads only that. */
export const spentImage = (i: { width: number; height: number }): ImageBitmap => ({ width: i.width, height: i.height, close: () => {} });

const shared = new WeakMap<object, Map<string, WeakRef<BinAttr>>>();
/** The attribute made under `key` for `owner` (a bundle, or the array it is cut from) while anything still holds it, else
 *  made again: the kinds of layer drawn from one tile take the same description, and so the same buffer. */
export function sharedAttr(owner: object, key: string, make: () => BinAttr): BinAttr {
  let m = shared.get(owner);
  if (!m) shared.set(owner, m = new Map());
  const hit = m.get(key)?.deref();
  if (hit) return hit;
  const a = make();
  m.set(key, new WeakRef(a));
  return a;
}

/** deck.gl's row number per vertex, used only for picking: one value for the whole layer. No layer of the scene is
 *  pickable (the building card looks a building up by its outline), and per vertex it is 4 bytes on each side. */
export const NO_ROWS = { constant: true, value: new Float32Array([0]), size: 1 } as unknown as BinAttr;

/** Binary data for a deck.gl polygon or path layer whose vertices are taken as they are (`_normalize: false`,
 *  `_pathType`), without what the layer would make and never read: the row numbers (NO_ROWS), and the tesselator's own
 *  copy of the positions, which it leaves empty when the data brings them (it makes none for a name the data has). */
export function lean<T>(d: T): T {
  const at = (d as { attributes?: Record<string, unknown> } | null)?.attributes;
  if (at && (at.getPolygon || at.getPath)) {
    if (!('rowIndexes' in at)) at.rowIndexes = NO_ROWS;
    if (!('positions' in at)) at.positions = undefined;
  }
  return d;
}
