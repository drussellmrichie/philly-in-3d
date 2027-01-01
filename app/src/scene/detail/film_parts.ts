/** Parts only the film's near models use (film.ts). */
import { at, MAT, type Builder, type Face, type P2 } from './build';

/** An Ionic column: a base, a fluted shaft, and a capital of two scrolls that face out and back. */
export function ionic(b: Builder, f: Face, s: number, d: number, z0: number, z1: number, r: number, n = 12): void {
  const [x, y] = at(f, s, d, 0), h = z1 - z0, zc = z1 - r * 1.05;
  b.box(f, s - r * 1.35, s + r * 1.35, d - r * 1.35, d + r * 1.35, z0, z0 + r * 0.35, { back: true });
  b.with({ mat: MAT.plain, ledge: [0, 0] }, () => b.lathe(x, y, [[r * 1.32, z0 + r * 0.35], [r * 1.32, z0 + r * 0.6], [r * 1.1, z0 + r * 0.75], [r * 1.18, z0 + r * 0.95], [r, z0 + r * 1.1]], n));
  b.with({ mat: MAT.flute }, () => b.lathe(x, y, [[r, z0 + r * 1.1], [r * 0.97, z0 + h * 0.4], [r * 0.84, zc + r * 0.3]], n));
  b.box(f, s - r * 1.15, s + r * 1.15, d - r * 0.95, d + r * 0.95, z1 - r * 0.55, z1 - r * 0.18, { back: true, bottom: true });
  for (const e of [-1, 1]) b.extrude(f, Array.from({ length: 10 }, (_, i): P2 => [s + e * r * 1.02 + r * 0.46 * Math.cos(i * 0.6283), z1 - r * 0.62 + r * 0.46 * Math.sin(i * 0.6283)]), d - r, d + r);
  b.box(f, s - r * 1.2, s + r * 1.2, d - r * 1.05, d + r * 1.05, z1 - r * 0.18, z1, { back: true, bottom: true });
}

/** A level surface with any simple outline (counter-clockwise from above), cut into triangles by its ears. */
export function flat(b: Builder, ring: P2[], z: number): void {
  const p = ring.map((_, i) => i), side = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), is: number[] = [];
  for (const q of ring) is.push(b.vert([q[0], q[1], z], [0, 0, 1]));
  for (let guard = ring.length * ring.length; p.length > 2 && guard > 0; guard--) {
    let cut = false;
    for (let i = 0; i < p.length; i++) {
      const [u, v, w] = [p[(i + p.length - 1) % p.length], p[i], p[(i + 1) % p.length]], [a, e, c] = [ring[u], ring[v], ring[w]], k = side(a, e, c);
      if (k <= 1e-9 && p.length > 3) { if (Math.abs(k) <= 1e-9) { p.splice(i, 1); cut = true; break; } continue; }
      if (p.some(j => j !== u && j !== v && j !== w && side(a, e, ring[j]) >= 0 && side(e, c, ring[j]) >= 0 && side(c, a, ring[j]) >= 0)) continue;
      b.tri(is[u], is[v], is[w]); p.splice(i, 1); cut = true; break;
    }
    if (!cut) break;
  }
}
