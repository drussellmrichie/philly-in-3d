/**
 * What the page draws less of on a phone, to fit in the memory a phone's browser gives a tab (reports/phone_memory.md).
 * Everything here changes a phone's picture, and nothing here reaches a desktop. What saves memory without changing a
 * picture is done on every device (gpu_data.ts). Never in a render; `?phonelimits=0` turns it off, and
 * `?phonelimits=1` on, on any device. A limit that is off by default (TRIALS) is turned on, with the others, by its name:
 * `?phonelimits=terrain`, `?phonelimits=paint`, or `?phonelimits=terrain,paint`.
 */
import { FAR_PAINT_TEXELS } from './far_paint';

export interface PhoneLimits {
  /** Drawn pixels per CSS pixel, at most. */
  pixelRatio: number;
  /** The ground's cells averaged this many by this many into one (terrain_data.ts coarser). */
  terrainStep: 1 | 2;
  /** Texels a side of a unit of the far buildings' paint (far_paint.ts). */
  farPaintTexels: number;
}

/** # heuristic: phones report 2.6 to 3.5 pixels to a CSS pixel. At 2 the canvas, its depth and stencil, and its
 *  multisampling take under half the memory they take at 3, and text is unaffected (it is the page's, not the map's). */
export const PHONE_LIMITS: PhoneLimits = { pixelRatio: 2, terrainStep: 1, farPaintTexels: FAR_PAINT_TEXELS };
const NONE: PhoneLimits = { pixelRatio: Infinity, terrainStep: 1, farPaintTexels: FAR_PAINT_TEXELS };
/** Off unless named in the address, as each changes the picture and has yet to be chosen.
 *  terrain   # heuristic: the ground in 10 m cells for 5 m: a quarter of its texture and of the page's packed copy.
 *  paint     # heuristic: a texel of the far paint 16 m wide for 8: a quarter of its texture. */
const TRIALS: Record<string, Partial<PhoneLimits>> = { terrain: { terrainStep: 2 }, paint: { farPaintTexels: FAR_PAINT_TEXELS / 2 } };

/** # heuristic: a touch screen with a short side under this many CSS pixels is a phone's (the largest are about 440, the
 *  smallest tablets 744), and a device that says it has less memory than this (GB) is held to the same. */
const PHONE_SIDE_PX = 600, LOW_MEMORY_GB = 4;
export interface Device { coarse: boolean; side: number; memoryGB?: number }
/** Whether the device is a phone, or says it is low on memory. */
export const smallDevice = (d: Device): boolean => (d.coarse && d.side < PHONE_SIDE_PX) || (d.memoryGB !== undefined && d.memoryGB < LOW_MEMORY_GB);
export function phoneLimits(param: string | null, d: Device): PhoneLimits {
  if (param === '0') return NONE;
  const named = (param ?? '').split(',').filter(n => n in TRIALS);
  if (named.length) return Object.assign({}, PHONE_LIMITS, ...named.map(n => TRIALS[n])) as PhoneLimits;
  return param === '1' || smallDevice(d) ? PHONE_LIMITS : NONE;
}
