/**
 * Layers that change nothing are not made again (reports/frame_work_3.md). The page makes its layer list anew on every
 * frame it changes anything, the camera's move included. While the camera turns or pans, most layers are given the props
 * of the frame before, and each was still made, copied onto the ground (scene/terrain.ts withTerrain), copied again for
 * its year filter (scene/held_filter.ts), matched by deck.gl, and compared prop by prop over all the props of its class.
 *
 * Here a layer's own given props, some 20, are compared with those given a frame earlier (`sameLayer`), before anything is
 * made. If they are the same, the earlier object is handed back, the two copies made from it are handed back too
 * (`copyOf`), and deck.gl passes over the object it already has. Scene/steady.ts compares the finished layers instead,
 * after the work, and gained nothing.
 *
 * What counts as the same is what deck.gl counts: `data` and every other object of a class (an extension, an image) by
 * identity, plain arrays and objects by their values, and a function whatever its identity, since deck.gl calls an
 * accessor only when the data or an update trigger changes, and either makes the layer new here. A prop that is an array
 * filled in place would be missed, by deck.gl as well.
 *
 * deck.gl lets go of a layer left out of the list, buffers and all, and its object cannot be used again: `usable` says
 * so, and such a layer or copy is made anew. A render never takes this path (main.ts sets `on`).
 */
import type { Layer } from '@deck.gl/core';

/** `on`: whether layers are handed back; `kept`, `made`: how many since the page last read them (main.ts perf). */
export const sameLayers = { on: false, kept: 0, made: 0 };

type Given = Record<string, unknown>;
const last = new Map<string, { type: unknown; props: Given; layer: Layer; seen: boolean }>();

/** deck.gl's own words for a layer it has let go or replaced (lifecycle/constants.js: Discarded, No longer matched, Finalized). */
export function usable(l: Layer): boolean {
  return !String((l as unknown as { lifecycle?: string }).lifecycle ?? '').endsWith('garbage collection');
}

/** Same by value for plain arrays and objects, to a depth no prop here passes; any other object by identity. */
function sameValue(a: unknown, b: unknown, depth: number): boolean {
  if (a === b) return true;
  if (typeof a === 'function' && typeof b === 'function') return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a !== a && b !== b;   // NaN is itself
  if (depth <= 0) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameValue(a[i], b[i], depth - 1)) return false;
    return true;
  }
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  return sameGiven(a as Given, b as Given, depth - 1);
}

/** Would deck.gl find these two sets of given props the same? */
export function sameGiven(a: Given, b: Given, depth = 3): boolean {
  let n = 0;
  for (const k in a) {
    n++;
    if (a[k] === b[k] && (a[k] !== undefined || k in b)) continue;
    if (k === 'data' || !(k in b) || !sameValue(a[k], b[k], depth)) return false;
  }
  for (const _ in b) n--;
  return n === 0;
}

/** `new Type(props)`, or the layer last made with this id if it was given the same props. */
export function sameLayer<P extends object, L extends Layer>(Type: new (...props: P[]) => L, props: NoInfer<P>): L {
  if (!sameLayers.on) { if (last.size) last.clear(); return new Type(props); }
  const id = (props as Given).id as string, hit = last.get(id);
  if (hit && hit.type === Type && sameGiven(props as Given, hit.props) && usable(hit.layer)) { sameLayers.kept++; hit.seen = true; return hit.layer as L; }
  const layer = new Type(props);
  sameLayers.made++;
  last.set(id, { type: Type, props: props as Given, layer, seen: true });
  return layer;
}

/**
 * A step's copy of a layer: the one it made before from the same object with the same `key`, or `make()`. `copies` is
 * the step's own, and weak, so a copy goes with the layer it was made from.
 */
export type Copies = WeakMap<Layer, { key: unknown[]; copy: Layer }>;
export function copyOf(copies: Copies, l: Layer, key: unknown[], make: () => Layer): Layer {
  if (!sameLayers.on) return make();
  const hit = copies.get(l);
  if (hit && hit.key.length === key.length && hit.key.every((k, i) => k === key[i]) && usable(hit.copy)) return hit.copy;
  const copy = make();
  copies.set(l, { key, copy });
  return copy;
}

/** Before a frame's layers are made: forget those the frame before did not make, so their data is not held here. */
export function startFrame(): void {
  for (const [id, e] of last) { if (!e.seen) last.delete(id); else e.seen = false; }
}
