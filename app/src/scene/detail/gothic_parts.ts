/** Pointed openings for near models (detail/build.ts): a lancet's outline, and a wall with such openings cut in it. */
import { at, MAT, type Builder, type Face, type Opening, type P2, type RGB } from './build';

/** A lancet's head from left to right: two arcs that meet in a point. */
export function head(o: Opening, n = 5): P2[] {
  const h = o.w / 2, rise = Math.max(h, o.rise ?? h), R = (h * h + rise * rise) / (2 * h), l: P2[] = Array.from({ length: n + 1 }, (_, i) => { const x = -h + h * i / n; return [x, o.z1 + Math.sqrt(Math.max(0, R * R - (x + h - R) ** 2))]; });
  return [...l.map(([x, z]) => [o.c + x, z] as P2), ...l.slice(0, -1).reverse().map(([x, z]) => [o.c - x, z] as P2)];
}
/** A wall with pointed openings cut in it, their reveals, and what is at their backs. */
export function gothic(b: Builder, f: Face, d: number, s0: number, s1: number, z0: number, z1: number, ops: Opening[]): void {
  let s = s0;
  for (const o of ops) {
    const l = o.c - o.w / 2, r = o.c + o.w / 2, e = d - (o.depth ?? 0.45), top = head(o);
    b.rect(f, s, l, d, z0, z1); b.rect(f, l, r, d, z0, o.z0);
    for (let i = 0; i + 1 < top.length; i++) { const p = top[i], q = top[i + 1]; b.poly([at(f, p[0], d, p[1]), at(f, q[0], d, q[1]), at(f, q[0], d, z1), at(f, p[0], d, z1)]); }
    b.with({ ao: b.ao * 0.7, mat: MAT.plain, ledge: [0, 0] }, () => {
      b.poly([at(f, l, e, o.z0), at(f, l, e, o.z1), at(f, l, d, o.z1), at(f, l, d, o.z0)]); b.poly([at(f, r, d, o.z0), at(f, r, d, o.z1), at(f, r, e, o.z1), at(f, r, e, o.z0)]);
      if (o.fill !== 'open') b.poly([at(f, l, d, o.z0), at(f, r, d, o.z0), at(f, r, e, o.z0), at(f, l, e, o.z0)]);
      for (let i = 0; i + 1 < top.length; i++) { const p = top[i], q = top[i + 1]; b.poly([at(f, p[0], e, p[1]), at(f, q[0], e, q[1]), at(f, q[0], d, q[1]), at(f, p[0], d, p[1])]); }
    });
    if (o.fill !== 'open') {
      const mat = o.fill === 'louver' ? MAT.louver : o.fill === 'dark' ? MAT.dark : MAT.glass, tone: RGB = mat === MAT.glass ? [Math.min(255, o.w * 40), Math.min(255, (o.z1 - o.z0) * 16), 255] : mat === MAT.dark ? [44, 42, 40] : [196, 190, 176];
      const ps: P2[] = [[l, o.z0], [r, o.z0], ...top.slice().reverse()];
      b.with({ mat, color: tone, ledge: [0, 0] }, () => b.poly(ps.map(p => at(f, p[0], e, p[1])), ps.map(p => [p[0] - o.c, p[1] - o.z0] as P2)));
    }
    s = r;
  }
  b.rect(f, s, s1, d, z0, z1);
}
