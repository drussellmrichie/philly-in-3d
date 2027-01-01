/**
 * The ordinary buildings that a near model stands for, left out while it is drawn (near.ts). They are in the tiles of the
 * ordinary buildings, which cannot leave one out without being made again, so their walls' heights, and the heights of the
 * structures on their roofs, are changed where they lie in the tile's buffers on the graphics card: to under the pavement
 * while the model is drawn, and back after. That writes a few hundred bytes, once each way. Only the arrays that
 * illustrative detail uses are changed (layers.ts deckHeights): with the switch off the blocks stand as measured, and at
 * all times they cast their shadow and answer a click. A film fits the blocks inside most models instead (film_blocks.ts).
 */
import type { Layer } from '@deck.gl/core';
import type { LayerData } from '../../load';
import type { BinAttr } from '../gpu_data';
import { lodSets } from '../lod';
import { gableRoofs, rooftops } from '../prep';   // what the worker made, not made again: the whole city's roofs take over a second
import { mergeGeometries, type TiledData } from '../tiles';
import type { NearModel, Place } from './near';

/** Metres under its base that a sunk block's roof is put. A wall of a height below zero is not drawn (look/buildings.ts): it
 *  would hang from the block's base and show where the ground falls away beside it. */
export const SUNK_M = 30;
export interface SinkOptions {
  buildings: LayerData;
  /** The walls' heights as drawn with illustrative detail on, one per building (layers.ts deckHeights). */
  heights: (b: LayerData) => Float32Array;
  /** A film: only the models marked `sunk`, as it fits the others' blocks inside them (film_blocks.ts). */
  film?: boolean;
}
type Poly = { length: number; startIndices: ArrayLike<number>; attributes: Record<string, BinAttr>; range?: { i0: number; i1: number; v0: number } };

const taken = new WeakMap<LayerData, Map<string, number[]>>();
/** The ordinary buildings a model takes in, by their index in the bundle: those that film_blocks.ts would fit inside it. */
export function blocksIn(b: LayerData, m: NearModel, [ox, oy, c, s]: Place): number[] {
  let of = taken.get(b);
  if (!of) taken.set(b, of = new Map());
  let out = of.get(m.id);
  if (out) return out;
  of.set(m.id, out = []);
  if (!m.within && !m.sunk) return out;
  const pos = b.arrays.positions, si = b.arrays.startIndices, height = b.arrays.height, tier = b.arrays.tier, [x0, y0, x1, y1] = m.square;
  const R = m.reach * 1.5, tiles = (b as TiledData).tiles ?? [{ i0: 0, i1: b.count, box: [-Infinity, -Infinity, Infinity, Infinity] }];
  for (const t of tiles) {
    if (ox + R < t.box[0] || ox - R > t.box[2] || oy + R < t.box[1] || oy - R > t.box[3]) continue;
    for (let i = t.i0; i < t.i1; i++) {
      const a = si[i], n = si[i + 1] - a;
      if (height[i] < (m.over ?? 25) || tier?.[i] === 1 || !n || Math.abs(pos[a * 2] - ox) > R || Math.abs(pos[a * 2 + 1] - oy) > R) continue;
      let x = 0, y = 0;
      for (let v = a; v < a + n; v++) { x += (pos[v * 2] - ox) / n; y += (pos[v * 2 + 1] - oy) / n; }
      const u = x * c + y * s, w = -x * s + y * c;
      if (u >= x0 && u <= x1 && w >= y0 && w <= y1 && !m.spare?.some(q => u > q[0] && w > q[1] && u < q[2] && w < q[3])) out.push(i);
    }
  }
  return out;
}

/** One kind of layer: whose each polygon is, which attribute holds its height, and that attribute's values. */
interface Kind { ring: (p: number) => number; attr: string; size: number; put: (out: Float32Array, v0: number, ring: number, sunk: boolean) => void }
function kindOf(id: string, o: SinkOptions): Kind | null {
  const b = o.buildings as TiledData, name = id.split('#')[0];
  const walls = (ring: Kind['ring']): Kind => ({ ring, attr: 'getElevation', size: 1, put: (out, _v0, r, sunk) => { out.fill(sunk ? -SUNK_M : o.heights(b)[r]); } });
  const roofs = (g: { positions: Float32Array; owner: Uint32Array }): Kind => ({ ring: p => g.owner[p], attr: 'getPolygon', size: 3,
    put: (out, v0, _r, sunk) => { for (let k = 0; k < out.length; k++) out[k] = sunk && k % 3 === 2 ? -SUNK_M : g.positions[v0 * 3 + k]; } });
  if (name === 'buildings') return walls(p => p);
  if (name === 'tall' && b.tiles) { const set = lodSets(b).tall; return walls(p => set.ring[p]); }
  if (name === 'roofs') return roofs(mergeGeometries(gableRoofs(b), rooftops(b)));
  if (name === 'gable-roofs') return roofs(gableRoofs(b));
  if (name === 'measured-roofs') return roofs(gableRoofs(b, false));
  if (name === 'rooftops') return roofs(rooftops(b));
  return null;
}

/** The polygons of a layer's data that some model takes in: polygon and building, worked out once for each. */
const found = new WeakMap<object, Map<string, { p: number; ring: number }[]>>();
function polygonsIn(data: Poly, kind: Kind, b: LayerData, m: NearModel, place: Place): { p: number; ring: number }[] {
  let of = found.get(data);
  if (!of) found.set(data, of = new Map());
  let out = of.get(m.id);
  if (!out) {
    const want = blocksIn(b, m, place), i0 = data.range?.i0 ?? 0;
    of.set(m.id, out = []);
    if (want.length) { const set = new Set(want); for (let p = 0; p < data.length; p++) { const ring = kind.ring(i0 + p); if (set.has(ring)) out.push({ p, ring }); } }
  }
  return out;
}

/** The ordinary buildings that the models drawn now stand for, so that what is drawn on their fronts can be left out too
 *  (look/front_parts.ts): a shop's awning would stand out of the landmark's wall. */
export const stoodFor = { key: '', rings: [] as number[] };
/** What is sunk now in each buffer, and the models it was sunk for in the last frame. */
const state = new WeakMap<object, { key: string; polys: Map<number, number> }>();
const clones = new WeakMap<object, { key: string; layer: Layer }>();
const KINDS = new Set(['buildings', 'tall', 'roofs', 'gable-roofs', 'measured-roofs', 'rooftops']);
/**
 * The layers with the ordinary buildings of `models` (those drawn this frame) sunk, and all others as they stand. A tile's
 * buffers are changed in place; a layer of the whole bundle (a render's) is given arrays of its own. `later`: called when a
 * tile's arrays have not gone to the graphics card yet, so that it is looked at again.
 */
export function sinkBlocks(layers: Layer[], models: NearModel[], places: Place[], o: SinkOptions, later?: () => void): Layer[] {
  const on = models.flatMap((m, k) => ((o.film ? m.sunk : m.within || m.sunk) ? [{ m, place: places[k] }] : []));
  const key = on.map(q => q.m.id).join(), all = models.map(m => m.id).join();
  if (stoodFor.key !== all) { stoodFor.key = all; stoodFor.rings = models.flatMap((m, k) => blocksIn(o.buildings, m, places[k])); }
  let out = layers, waits = false;   // every frame, so that a tile that left the list and comes back is put right
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i], hash = l.id.indexOf('#'), name = hash < 0 ? l.id : l.id.slice(0, hash);
    if (!KINDS.has(name)) continue;
    const data = (l.props as unknown as { data?: Poly }).data;
    if (!data?.attributes || !data.length) continue;
    const at = data.attributes[name === 'buildings' || name === 'tall' ? 'getElevation' : 'getPolygon'];
    if (!at) continue;
    const was = state.get(at);
    if ((was?.key ?? '') === key) continue;
    const kind = kindOf(l.id, o)!, want = new Map<number, number>(), si = data.startIndices, v0 = data.range?.v0 ?? 0;
    for (const { m, place } of on) for (const { p, ring } of polygonsIn(data, kind, o.buildings, m, place)) want.set(p, ring);
    const values = (p: number, ring: number, sunk: boolean) => { const a = new Float32Array((si[p + 1] - si[p]) * kind.size); kind.put(a, v0 + si[p], ring, sunk); return a; };
    if (!data.range) {
      if (!want.size) continue;
      let q = clones.get(data);
      if (q?.key !== key) {
        const value = (at.value as Float32Array).slice();
        for (const [p, ring] of want) value.set(values(p, ring, true), si[p] * kind.size);
        clones.set(data, q = { key, layer: l.clone({ data: { ...data, attributes: { ...data.attributes, [kind.attr]: { ...at, value } } } } as never) as Layer });
      }
      if (out === layers) out = [...layers];
      out[i] = q.layer;
      continue;
    }
    const polys = was?.polys ?? new Map<number, number>();
    if (!want.size && !polys.size) { state.set(at, { key, polys }); continue; }
    if (!at.buffer) { waits = true; continue; }   // not changed in its array: the tile's boxes are taken from that (building_cut.ts)
    const put = (p: number, ring: number, sunk: boolean) => at.buffer!.write(values(p, ring, sunk), si[p] * kind.size * 4);
    for (const [p, ring] of polys) if (!want.has(p)) put(p, ring, false);
    for (const [p, ring] of want) if (!polys.has(p)) put(p, ring, true);
    state.set(at, { key, polys: want });
  }
  if (waits && later) requestAnimationFrame(later);
  return out;
}
