/**
 * The address of Google Street View at a building, for the link on its card (building_card.ts). Nothing is loaded from
 * Google until a visitor follows it. Google shows the photo taken nearest to the point given and, with no heading asked
 * for, turns it to that point (developers.google.com/maps/documentation/urls, read 25 December 2026), so the point is on
 * the building: the middle of its longest wall on a street (pipeline/walls.py, code 1), or of its outline where no wall
 * is judged to be on one.
 */
import type { LayerData } from '../load';

/** The pipeline's metres per degree (pipeline/binio.py): the building's true place, not where deck.gl draws it. */
const M_PER_DEG_LAT = 111_319.49;
const FRONT = 1;

export function streetPhoto(b: LayerData, ring: number, origin: readonly number[]): string {
  const P = b.arrays.positions as Float32Array, si = b.arrays.startIndices as Uint32Array, walls = b.arrays.walls as Uint8Array | undefined;
  const v0 = si[ring], v1 = si[ring + 1] - 1;   // the ring's last point is its first again
  let x = 0, y = 0, longest = 0;
  for (let v = v0; v < v1; v++) { x += P[2 * v] / (v1 - v0); y += P[2 * v + 1] / (v1 - v0); }
  for (let v = v0; v < v1; v++) {
    const l = walls?.[v] === FRONT ? Math.hypot(P[2 * v + 2] - P[2 * v], P[2 * v + 3] - P[2 * v + 1]) : 0;
    if (l > longest) { longest = l; x = (P[2 * v] + P[2 * v + 2]) / 2; y = (P[2 * v + 1] + P[2 * v + 3]) / 2; }
  }
  const lat = origin[1] + y / M_PER_DEG_LAT, lon = origin[0] + x / (M_PER_DEG_LAT * Math.cos(origin[1] * Math.PI / 180));
  return `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat.toFixed(6)}%2C${lon.toFixed(6)}`;
}
