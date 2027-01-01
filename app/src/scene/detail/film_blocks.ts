/** The ordinary buildings that stand inside the film's near models, fitted inside them (film.ts). */
import type { P3 } from './build';
import { placeOf, type NearModel, type Place } from './near';

/** The ordinary buildings inside the models drawn to their eaves: the heights are changed in place, before any layer is made. */
export function lowerBlocks<T extends { count: number; arrays: Record<string, ArrayLike<number> | undefined> }>(data: T, models: NearModel[], origin: readonly number[]): T {
  const pos = data.arrays.positions, si = data.arrays.startIndices, height = data.arrays.height as Float32Array | undefined, rise = data.arrays.rise as Float32Array | undefined;
  if (!pos || !si || !height) return data;
  const spots = models.flatMap(m => { const [x, y, c, s] = placeOf(m.place, origin); return (m.under ?? []).map(([u, v, z, ...keep]) => ({ px: x + u * c - v * s, py: y + u * s + v * c, z, keep, x, y, c, s })); });
  const whole = models.filter(m => m.within), tier = data.arrays.tier;
  for (const m of whole) fit(m, placeOf(m.place, origin), pos as Float32Array, si, height, data.count, tier, rise);
  if (!spots.length) return data;
  for (let i = 0; i < data.count; i++) {
    const x = pos[si[i] * 2], y = pos[si[i] * 2 + 1];
    for (const { px, py, z, keep, x: ox, y: oy, c, s } of spots) {
      if (Math.abs(x - px) > 40 || Math.abs(y - py) > 40 || !inside(pos, si[i], si[i + 1], px, py)) continue;
      height[i] = Math.min(height[i], z); if (rise) rise[i] = 0;
      if (keep.length === 4) for (let k = si[i] * 2; k < si[i + 1] * 2; k += 2) {
        const u = Math.max(keep[0], Math.min(keep[2], (pos[k] - ox) * c + (pos[k + 1] - oy) * s)), v = Math.max(keep[1], Math.min(keep[3], -(pos[k] - ox) * s + (pos[k + 1] - oy) * c));
        (pos as Float32Array)[k] = ox + u * c - v * s; (pos as Float32Array)[k + 1] = oy + u * s + v * c;
      }
    }
  }
  return data;
}
function fit(m: NearModel, [ox, oy, c, s]: Place, pos: Float32Array, si: ArrayLike<number>, height: Float32Array, count: number, tier?: ArrayLike<number>, rise?: Float32Array): void {
  const [x0, y0, x1, y1] = m.square;
  for (let i = 0; i < count; i++) {
    const a = si[i] * 2, b = si[i + 1] * 2;
    if (height[i] < (m.over ?? 25) || tier?.[i] === 1 || Math.abs(pos[a] - ox) > Math.max(90, 1.5 * m.reach) || Math.abs(pos[a + 1] - oy) > Math.max(90, 1.5 * m.reach)) continue;
    let u = 0, v = 0; const n = (b - a) / 2;
    for (let k = a; k < b; k += 2) { u += ((pos[k] - ox) * c + (pos[k + 1] - oy) * s) / n; v += (-(pos[k] - ox) * s + (pos[k + 1] - oy) * c) / n; }
    if (u < x0 || u > x1 || v < y0 || v > y1) continue;
    let top = height[i];
    for (let k = a; k < b; k += 2) {
      const [p, q, z] = m.within!((pos[k] - ox) * c + (pos[k + 1] - oy) * s, -(pos[k] - ox) * s + (pos[k + 1] - oy) * c, height[i]);
      pos[k] = ox + p * c - q * s; pos[k + 1] = oy + p * s + q * c; top = Math.min(top, z);
    }
    height[i] = top; if (rise) rise[i] = 0;
  }
}
function inside(p: ArrayLike<number>, a: number, b: number, x: number, y: number): boolean {
  let odd = false;
  for (let i = a, j = b - 1; i < b; j = i++) {
    const yi = p[i * 2 + 1], yj = p[j * 2 + 1];
    if (yi > y !== yj > y && x < (p[j * 2] - p[i * 2]) * (y - yi) / (yj - yi) + p[i * 2]) odd = !odd;
  }
  return odd;
}
