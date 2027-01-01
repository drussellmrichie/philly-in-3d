/**
 * The classical order's profiles and the plain masses the landmarks' near models share: cornices, string courses, and
 * entablatures for `Builder.sweep`, and roofs, parapets, and boxes laid out on the building's own axes.
 */
import { at, face, MAT, type Builder, type Face, type P2, type RGB } from './build';

/** A cornice's profile: bed moulding, the soffit out to `p`, and the face, `h` high, with a weathered top. */
export function cornice(z: number, h: number, p: number): P2[] {
  return [[0, z], [p * 0.12, z + h * 0.1], [p * 0.16, z + h * 0.34], [p * 0.34, z + h * 0.46], [p * 0.86, z + h * 0.5], [p * 0.88, z + h * 0.72], [p, z + h * 0.94], [p, z + h], [-0.1, z + h + 0.14]];
}
export const string = (z: number, h: number, p: number): P2[] => [[0, z], [p * 0.4, z + h * 0.2], [p, z + h * 0.45], [p, z + h * 0.85], [-0.05, z + h]];
/** An entablature on a wall: a plain band standing out a little, then a cornice. */
export const entablature = (z0: number, z1: number, out: number, band = 0.12): P2[] => [[0, z0], [band, z0], [band, z0 + (z1 - z0) * 0.2], [band + 0.08, z0 + (z1 - z0) * 0.22], [band + 0.08, z0 + (z1 - z0) * 0.28], [band, z0 + (z1 - z0) * 0.3],
  ...cornice(z0 + (z1 - z0) * 0.55, (z1 - z0) * 0.45, out).slice(1).map(([a, b]) => [a + band * 0.5, b] as P2)];

/** The four faces of a rectangle on the building's axes, each with its own left and right ends: south, east, north, west. */
export function sides(x0: number, y0: number, x1: number, y1: number): { f: Face; s0: number; s1: number; d: number }[] {
  return [{ f: face(0), s0: x0, s1: x1, d: -y0 }, { f: face(90), s0: y0, s1: y1, d: x1 }, { f: face(180), s0: -x1, s1: -x0, d: y1 }, { f: face(270), s0: -y1, s1: -y0, d: -x0 }];
}
/** A level surface. */
export function plate(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, down = false): void {
  if (x1 - x0 < 1e-4 || y1 - y0 < 1e-4) return;
  const q: [number, number, number][] = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]];
  b.poly(down ? q.reverse() : q);
}
/** A level surface with rectangles cut out of it, laid as strips. */
export function plateWith(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, holes: number[][]): void {
  const ys = [...new Set([y0, y1, ...holes.flatMap(h => [h[1], h[3]])])].filter(y => y >= y0 && y <= y1).sort((p, q) => p - q);
  for (let i = 0; i + 1 < ys.length; i++) {
    const m = (ys[i] + ys[i + 1]) / 2;
    let x = x0;
    for (const h of holes.filter(q => q[1] < m && q[3] > m).sort((p, q) => p[0] - q[0])) { plate(b, x, ys[i], Math.max(x, h[0]), ys[i + 1], z); x = Math.max(x, h[2]); }
    plate(b, x, ys[i], x1, ys[i + 1], z);
  }
}
/** A box on the building's axes. */
export function mass(b: Builder, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, o: { top?: boolean; bottom?: boolean } = {}): void {
  for (const q of sides(x0, y0, x1, y1)) b.rect(q.f, q.s0, q.s1, q.d, z0, z1);
  if (o.top !== false) plate(b, x0, y0, x1, y1, z1);
  if (o.bottom) plate(b, x0, y0, x1, y1, z0, true);
}
/** A parapet round a rectangle, `th` thick, inside its outer edge, with a coping that stands out `lip`; `open` leaves sides out
 *  (0 south, 1 east, 2 north, 3 west). */
export function parapet(b: Builder, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, th: number, lip = 0.08, open: number[] = [], foot = z0): void {
  const c = 0.28;
  sides(x0, y0, x1, y1).forEach(({ f, s0, s1, d }, i) => {
    if (open.includes(i)) return;
    b.rect(f, s0, s1, d, z0, z1 - c);
    b.with({ ao: b.ao * 0.86 }, () => b.poly([at(f, s1 - th, d - th, foot), at(f, s0 + th, d - th, foot), at(f, s0 + th, d - th, z1 - c), at(f, s1 - th, d - th, z1 - c)]));
    // the coping's stone, mitred at the corners
    const o = d + lip, n = d - th - lip, a0 = s0 - lip, a1 = s1 + lip, b0 = s0 + th + lip, b1 = s1 - th - lip;
    b.poly([at(f, a0, o, z1 - c), at(f, a1, o, z1 - c), at(f, a1, o, z1), at(f, a0, o, z1)]);
    b.poly([at(f, b1, n, z1 - c), at(f, b0, n, z1 - c), at(f, b0, n, z1), at(f, b1, n, z1)]);
    b.poly([at(f, a0, o, z1), at(f, a1, o, z1), at(f, b1, n, z1), at(f, b0, n, z1)]);
  });
}
/** A tall window drawn as one surface: `lights` panes across and `storeys` up, with a metal spandrel at the foot of each
 *  storey above the lowest (`spandrel`, its share of the storey) and `bars` cross bars in each storey (layer.ts, sash). */
export function sash(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, o: { lights: number; storeys?: number; spandrel?: number; bars?: number }): void {
  const n = o.storeys ?? 1, code: RGB = [Math.round((o.spandrel ?? 0) * 255), (o.bars ?? 0) * 32, Math.min(255, Math.round((s1 - s0) / o.lights * 100))];
  b.with({ mat: MAT.sash, ledge: [0, 0], color: code }, () => b.poly([at(f, s0, d, z0), at(f, s1, d, z0), at(f, s1, d, z1), at(f, s0, d, z1)], [[0, 0], [o.lights, 0], [o.lights, n], [0, n]]));
}
/** The face of a wall from one point on the ground to another, its outside on the right; `s` runs from 0 to the length. */
export function run(p: P2, q: P2): { f: Face; l: number } {
  return { f: face(Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI, p[0], p[1]), l: Math.hypot(q[0] - p[0], q[1] - p[1]) };
}
