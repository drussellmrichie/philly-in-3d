/**
 * Steady layers on the page (docs/lod_plan.md 13, T5). The page makes its layer list anew on every frame it changes
 * anything, the camera's move included, and most layers come out with the same props as the frame before. deck.gl
 * then matches each new object with the old one, moves the old one's state over, diffs their props, and finds nothing
 * to update. Here a layer whose props deck.gl would find unchanged is handed back as the object of the frame before,
 * which deck.gl passes over (`_transferState` returns at once for the same object, and it has no update to run).
 *
 * The comparison is deck.gl's own (`diffProps` in @deck.gl/core lifecycle/props.js): each prop by its prop type's
 * `equal` (functions are equal unless their type says to compare them; arrays and objects to the type's depth), `data`
 * and the other async props by identity, each update trigger shallowly, the extensions one by one. A layer that
 * differs in any of them is the new object, as before. A render never takes this path.
 *
 * deck.gl reads some props at draw time (parameters, opacity, visibility); its equality for those is by value, so the
 * earlier object draws the same. An accessor function is equal whatever its identity, as for deck.gl, which calls it
 * only when the data or a trigger changes, and either makes the layer new here.
 */
import type { Layer } from '@deck.gl/core';

const PROP_TYPES = Symbol.for('propTypes');
const ASYNC_ORIGINAL = Symbol.for('asyncPropOriginal'), ASYNC_RESOLVED = Symbol.for('asyncPropResolved');
type PropType = { equal?: (a: unknown, b: unknown, t: PropType) => boolean; async?: boolean };
type Props = Record<string | symbol, unknown>;

function sameValue(key: string, a: unknown, b: unknown, types: Record<string, PropType>): boolean {
  if (a === b) return true;
  if (key === 'data') return false;
  if (key === 'extensions') return sameList(a, b);
  if (key === 'updateTriggers') return sameTriggers(a, b);
  const t = types[key];
  if (t?.equal) return t.equal(a, b, t);
  const eq = (a as { equals?: (o: unknown) => boolean } | null)?.equals;
  if (typeof eq === 'function') return eq.call(a, b);
  return false;
}
function sameList(a: unknown, b: unknown): boolean {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
/** deck.gl's diffUpdateTriggers: each trigger's props compared shallowly (an array's items by identity). */
function sameTriggers(a: unknown, b: unknown): boolean {
  const x = (a ?? {}) as Record<string, unknown>, y = (b ?? {}) as Record<string, unknown>;
  const keys = new Set([...Object.keys(x), ...Object.keys(y)]);
  for (const k of keys) {
    const p = x[k], q = y[k];
    if (p === q) continue;
    if (p && q && typeof p === 'object' && typeof q === 'object') {
      const pk = Object.keys(p), qk = Object.keys(q);
      if (pk.length !== qk.length || pk.some(kk => (p as Props)[kk] !== (q as Props)[kk])) return false;
      continue;
    }
    return false;
  }
  return true;
}

/** debug (`?propdiff=1`, main.ts): the props by which two layers of one id differ, as sameProps compares them. */
export function diffKeys(a: Layer, b: Layer): string[] {
  if (a === b) return [];
  if (a.constructor !== b.constructor) return ['(class)'];
  const p = a.props as unknown as Props, q = b.props as unknown as Props;
  const types = (p[PROP_TYPES] ?? {}) as Record<string, PropType>;
  const po = p[ASYNC_ORIGINAL] as Props, qo = q[ASYNC_ORIGINAL] as Props, pr = p[ASYNC_RESOLVED] as Props, qr = q[ASYNC_RESOLVED] as Props;
  const out: string[] = [];
  for (const k in types) if (types[k].async && (po?.[k] !== qo?.[k] || pr?.[k] !== qr?.[k])) out.push(k);
  for (const k of new Set([...Object.keys(p), ...Object.keys(q)])) if (!sameValue(k, p[k], q[k], types)) out.push(k);
  return out;
}

/** Would deck.gl find these two layers' props the same (no change of props, data, triggers, or extensions)? */
export function sameProps(a: Layer, b: Layer): boolean {
  if (a === b) return true;
  if (a.constructor !== b.constructor) return false;
  const p = a.props as unknown as Props, q = b.props as unknown as Props;
  const types = (p[PROP_TYPES] ?? {}) as Record<string, PropType>;
  const own = Object.prototype.hasOwnProperty;
  // async props (data, a bitmap's image) are kept off the props' own keys, as what was given (a URL) or a value: each by
  // identity, as deck.gl diffs data. (Read through the props, a URL reads null on a layer deck.gl has not set up.)
  const po = p[ASYNC_ORIGINAL] as Props, qo = q[ASYNC_ORIGINAL] as Props, pr = p[ASYNC_RESOLVED] as Props, qr = q[ASYNC_RESOLVED] as Props;
  for (const k in types) if (types[k].async && (po?.[k] !== qo?.[k] || pr?.[k] !== qr?.[k])) return false;
  for (const k of Object.keys(p)) {
    if (!(k in q) || !sameValue(k, p[k], q[k], types)) return false;
  }
  for (const k of Object.keys(q)) {
    if (!own.call(p, k) && !sameValue(k, p[k], q[k], types)) return false;
  }
  return true;
}

/**
 * The layers to hand deck.gl: each layer of `next` whose props match the layer of the same id in `prev`
 * (the frame before) is replaced by that earlier object. Returns how many were kept, for the probes.
 */
export function keepSteady(prev: readonly Layer[], next: Layer[]): number {
  if (!prev.length) return 0;
  const before = new Map<string, Layer>();
  for (const l of prev) before.set(l.id, l);
  let kept = 0;
  for (let i = 0; i < next.length; i++) {
    const old = before.get(next[i].id);
    if (old && old !== next[i] && sameProps(next[i], old)) { next[i] = old; kept++; }
  }
  return kept;
}
