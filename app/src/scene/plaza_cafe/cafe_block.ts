/**
 * The cafe's ordinary block on the page (dilworth/page_glass.ts draws the cafe itself). The block is taller than the middle
 * of the measured roof and reaches up to two metres past the walls, so with illustrative detail on it is drawn sunk under
 * the pavement, through the wall heights that only illustrative detail uses (layers.ts deckHeights). The bundle's own height
 * is untouched: with the switch off the block stands as measured, and it goes on answering a click and casting its shadow.
 */
import type { LayerData } from '../../load';
import { placeOf, type NearModel } from '../detail/near';
import spec from './plaza_cafe.json';

/** The cafe and the glass entrances are asked for with the eye nearer than this (m). # heuristic: the cafe is then about
 *  4 pixels long. */
export const GLASS_ASK_M = 6000;
/** Metres under the ground that the block's roof is drawn. */
export const SUNK_M = 1;
const PLACE = spec.place as NearModel['place'];

/** The eye's distance from the cafe, in metres. */
export function cafeDistance(eye: readonly number[], origin: readonly number[]): number {
  const [x, y] = placeOf(PLACE, origin);
  return Math.hypot(eye[0] - x, eye[1] - y, eye[2]);
}
/** Sinks the ordinary block under the cafe in `heights`, one per building of `d`. */
export function sinkCafe(d: Pick<LayerData, 'count' | 'arrays'>, heights: Float32Array, origin: readonly number[]): void {
  const pos = d.arrays.positions, si = d.arrays.startIndices, tier = d.arrays.tier, [x, y] = placeOf(PLACE, origin);
  for (let i = 0; i < d.count; i++) {
    const a = si[i], b = si[i + 1];
    if (tier?.[i] === 1 || Math.abs(pos[a * 2] - x) > 40 || Math.abs(pos[a * 2 + 1] - y) > 40) continue;
    let odd = false;
    for (let v = a, w = b - 1; v < b; w = v++) {
      const yv = pos[v * 2 + 1], yw = pos[w * 2 + 1];
      if (yv > y !== yw > y && x < (pos[w * 2] - pos[v * 2]) * (y - yv) / (yw - yv) + pos[v * 2]) odd = !odd;
    }
    if (odd) heights[i] = -SUNK_M;
  }
}
