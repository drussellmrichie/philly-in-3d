/** Parts the brick landmarks' near models share (christ_church/, academy_music/, pafa/): round-arched windows with wooden
 *  sashes, the brick or stone arch round them, urns, and roofs with standing seams. */
import { arcPoints, at, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from './build';

export const CREAM: RGB = [236, 230, 214], TRIM: RGB = [214, 206, 188];

/** A window's panes in a white wooden frame, set back in the wall: returns the hole to cut for it. `lights` panes across, `bars` up. */
export function window(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, o: { rise?: number; lights?: number; bars?: number; depth?: number; frame?: RGB; sill?: RGB | null } = {}): Opening {
  const depth = o.depth ?? 0.18, q: Opening = { c, w, z0, z1, rise: o.rise, depth, fill: 'open' }, top = arcPoints(q), n = o.lights ?? 4, h = z1 + (o.rise ?? 0) - z0, e = d - depth;
  // the shader's bars are a share of its row, so a row holds two panes up
  const rows = Math.max(1, Math.round((o.bars ?? 6) / 2)), uv = (s: number, z: number): P2 => [(s - c + w / 2) / w * n, Math.min(rows - 0.001, (z - z0) / h * rows)];
  b.with({ mat: MAT.pane, ledge: [0, 0], ao: 0.9, color: [0, 0, 100] }, () => {
    for (let i = 0; i + 1 < top.length; i++) { const [s0, a] = top[i], [s1, k] = top[i + 1]; b.poly([at(f, s0, e, z0), at(f, s1, e, z0), at(f, s1, e, k), at(f, s0, e, a)], [uv(s0, z0), uv(s1, z0), uv(s1, k), uv(s0, a)]); }
  });
  b.with({ color: o.frame ?? CREAM, mat: MAT.plain, ledge: [0, 0] }, () => {
    const t = 0.12, inner: P2[] = [[c - w / 2 + t, z0 + t], ...arcPoints(q, 10, -t), [c + w / 2 - t, z0 + t]], outer: P2[] = [[c - w / 2, z0], ...top, [c + w / 2, z0]];
    // its face and its inner edge: the outer one lies against the wall's reveal
    for (let i = 0; i + 1 < inner.length; i++) { const q = inner[i], k = inner[i + 1]; b.poly([[q, e + 0.1], [k, e + 0.1], [outer[i + 1], e + 0.1], [outer[i], e + 0.1]].map(([s, y]) => at(f, (s as P2)[0], y as number, (s as P2)[1]))); b.poly([[q, e], [k, e], [k, e + 0.1], [q, e + 0.1]].map(([s, y]) => at(f, (s as P2)[0], y as number, (s as P2)[1]))); }
    b.rect(f, c - w / 2, c + w / 2, e + 0.09, z0, z0 + t);
  });
  if (o.sill !== null) b.with({ color: o.sill ?? TRIM, mat: MAT.plain }, () => b.box(f, c - w / 2 - 0.16, c + w / 2 + 0.16, e, d + 0.13, z0 - 0.16, z0 + 0.01, { bottom: true }));
  return q;
}
/** The arch round an opening, `t` wide, on its two jambs down to `foot`, with stone imposts and a keystone. */
export function surround(b: Builder, f: Face, d: number, o: Opening, t: number, brick: { mat: number; color: RGB }, stone: RGB, foot = o.z0, out = 0.06): void {
  const l = o.c - o.w / 2, r = o.c + o.w / 2, top = o.z1 + (o.rise ?? 0);
  b.with({ mat: brick.mat as never, color: brick.color, ledge: [0, 0] }, () => b.band(f, [[l, foot], ...arcPoints(o), [r, foot]], [[l - t, foot], ...arcPoints(o, 10, t), [r + t, foot]], d, d + out));
  b.with({ mat: MAT.plain, color: stone, ledge: [0, 0] }, () => {
    for (const [a, e] of [[l - t - 0.05, l + 0.02], [r - 0.02, r + t + 0.05]]) b.box(f, a, e, d, d + out + 0.05, o.z1 - 0.17, o.z1 + 0.03, { bottom: true });
    b.extrude(f, [[o.c - 0.11, top - 0.06], [o.c + 0.11, top - 0.06], [o.c + 0.19, top + t + 0.09], [o.c - 0.19, top + t + 0.09]], d, d + out + 0.07);
  });
}
/** A turned urn with a flame, on a small block. */
export const urn = (b: Builder, x: number, y: number, z: number, h: number, n = 10): void => {
  b.lathe(x, y, [[h * 0.15, z], [h * 0.15, z + h * 0.06], [h * 0.07, z + h * 0.12], [h * 0.08, z + h * 0.2], [h * 0.23, z + h * 0.32], [h * 0.245, z + h * 0.42], [h * 0.2, z + h * 0.52], [h * 0.09, z + h * 0.57], [h * 0.085, z + h * 0.74], [h * 0.105, z + h * 0.78], [h * 0.04, z + h * 0.82], [h * 0.07, z + h * 0.9], [0.001, z + h]], n, [1, 1], 0, true);
};
/** A sheet-metal slope, its eave from `a` to `b2` and its top from `c` (over b2) to `d` (over a), with raised seams every `pitch` m. */
export function seamed(b: Builder, a: P3, b2: P3, c: P3, d: P3, color: RGB, pitch = 0.75, seam: RGB = [color[0] * 0.86, color[1] * 0.86, color[2] * 0.86]): void {
  b.with({ mat: MAT.copper, color, ledge: [0, 0] }, () => b.poly([a, b2, c, d]));
  const u: P3 = [b2[0] - a[0], b2[1] - a[1], b2[2] - a[2]], v: P3 = [d[0] - a[0], d[1] - a[1], d[2] - a[2]], n: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n) || 1, m = Math.max(1, Math.round(Math.hypot(...u) / pitch));
  const mix = (p: P3, q: P3, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t];
  b.with({ mat: MAT.copper, color: seam, ledge: [0, 0] }, () => { for (let i = 1; i < m; i++) b.beam(mix(a, b2, i / m), mix(d, c, i / m), 0.06, 0.05, [n[0] / l, n[1] / l, n[2] / l]); });
}
/** Panelled wooden shutters by an opening `w` wide: folded back on the wall either side, or closed over it. */
export function shutters(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, color: RGB, closed = false): void {
  const l = w / 2;
  for (const s of [-1, 1]) {
    const a = closed ? (s < 0 ? c - l : c + 0.01) : (s < 0 ? c - l - 0.06 - l : c + l + 0.06), e = a + l - (closed ? 0.01 : 0);
    b.with({ color, mat: MAT.plain, ledge: [0, 0] }, () => b.box(f, a, e, d, d + 0.06, z0, z1, { bottom: true }));
    const m = z0 + (z1 - z0) * 0.42; b.with({ color, mat: MAT.plain, ao: 0.78, ledge: [0, 0] }, () => { for (const [p, q] of [[z0 + 0.12, m - 0.05], [m + 0.05, z1 - 0.12]]) b.rect(f, a + 0.09, e - 0.09, d + 0.064, p, q); });
  }
}
