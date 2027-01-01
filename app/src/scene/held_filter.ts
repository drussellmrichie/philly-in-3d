/**
 * The year filter's ranges held outside the props, for every page layer (reports/frame_work.md, change 2).
 *
 * While the clock plays, the page makes its layer list anew each frame, and nearly every layer differs from the frame
 * before only in its data filter's `filterRange` and `filterSoftRange`: the year moved. deck.gl then diffs and updates
 * each such layer (about 6 to 9 ms a frame over some 190 layers). The building tiles already read the ranges at draw
 * time (`FrameFilterExtension`, live.ts); this does the same for the other layers: each layer's ranges are kept in a
 * holder by layer id, set from the layer as made, and the layer handed to deck.gl carries fixed placeholder ranges and
 * an extension that reads the holder in `draw`. With the ranges out of the props, a layer that changed nothing else
 * matches the frame before's and is handed back as that object (scene/steady.ts), which deck.gl passes over.
 *
 * The shader, its uniforms, and their values are the data filter's own, so every frame draws as before. A render never
 * takes this path (main.ts).
 */
import type { Layer, LayerExtension } from '@deck.gl/core';
import { DataFilterExtension } from '@deck.gl/extensions';
import { FrameFilterExtension } from './live';
import { copyOf, type Copies } from './same_layers';

type Ranges = { filterRange: unknown; filterSoftRange: unknown };
const holders = new Map<string, Ranges>();
/** Counts changes of any holder's ranges, so a frame whose layers all stayed the same still redraws when the year moves. */
export const heldFrame = { version: 0 };

/** The data filter with its ranges read from the layer's holder at draw time. */
export class HeldFilterExtension extends DataFilterExtension {
  static extensionName = 'DataFilterExtension';
  draw(this: Layer, _params: unknown, _extension: unknown): void {
    const p = this.props as unknown as Record<string, unknown>;
    // a composite layer's sublayers (a TextLayer's characters) take the extension with the parent's props: its holder
    let h = holders.get(this.id);
    for (let q = (this as unknown as { parent: Layer | null }).parent; !h && q; q = (q as unknown as { parent: Layer | null }).parent) h = holders.get(q.id);
    const state = this.state as { categoryBitMask?: unknown };
    this.setShaderModuleProps({ dataFilter: {
      // the filter's module asks only whether this is here; the layers' own lists would make each layer's props differ
      extensions: true, filterEnabled: p.filterEnabled,
      filterRange: h ? h.filterRange : p.filterRange, filterSoftRange: h ? h.filterSoftRange : p.filterSoftRange,
      filterTransformSize: p.filterTransformSize, filterTransformColor: p.filterTransformColor, filterCategories: p.filterCategories,
      ...(state.categoryBitMask ? { categoryBitMask: state.categoryBitMask } : {}),
    } });
  }
}
const held = new Map<string, HeldFilterExtension>();
function heldFor(e: DataFilterExtension): HeldFilterExtension {
  const key = JSON.stringify(e.opts);
  let f = held.get(key);
  if (!f) held.set(key, f = new HeldFilterExtension(e.opts));
  return f;
}

/** Placeholder ranges, one object per shape, so the props compare equal from frame to frame. */
const placeholders = new Map<string, unknown>();
function placeholder(v: unknown): unknown {
  if (v == null) return v;
  const key = JSON.stringify(Array.isArray(v) ? v.map(r => (Array.isArray(r) ? r.length : 0)) : typeof v);
  let p = placeholders.get(key);
  if (p === undefined) placeholders.set(key, p = v);
  return p;
}

const copies: Copies = new WeakMap();
const sameRanges = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The layers with each data filter's ranges moved into its holder. A layer with an `onFilteredItemsChange` callback
 * (which needs deck.gl to see a range change) or a data filter with categories is left as it is.
 */
export function holdFilters(layers: Layer[]): Layer[] {
  return layers.map(l => {
    const p = l.props as unknown as Record<string, unknown>;
    const exts = p.extensions as LayerExtension[] | undefined;
    if (!exts?.length || p.onFilteredItemsChange) return l;
    const i = exts.findIndex(e => e instanceof DataFilterExtension && !(e instanceof FrameFilterExtension));
    if (i < 0) return l;
    const e = exts[i] as DataFilterExtension;
    if ((e.opts as { categorySize?: number }).categorySize) return l;
    const h = holders.get(l.id);
    if (!h) { holders.set(l.id, { filterRange: p.filterRange, filterSoftRange: p.filterSoftRange }); heldFrame.version++; }
    else if (!sameRanges(h.filterRange, p.filterRange) || !sameRanges(h.filterSoftRange, p.filterSoftRange)) {
      h.filterRange = p.filterRange; h.filterSoftRange = p.filterSoftRange; heldFrame.version++;
    }
    return copyOf(copies, l, [], () => {
      const next = exts.slice();
      if (!(e instanceof HeldFilterExtension)) next[i] = heldFor(e);
      return l.clone({ extensions: next, filterRange: placeholder(p.filterRange), filterSoftRange: placeholder(p.filterSoftRange) } as never);
    });
  });
}
