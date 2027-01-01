/**
 * Parts shared by the Parkway's near models (cathedral/, franklin_institute/, rodin/, memorial_hall/, water_works/): curved walls, arched
 * panes, blind arches, niches with their statues, ribs up a dome, and roofs. They use only the surfaces City Hall's model
 * has, so the page needs no other shader for them.
 */
import { arcPoints, at, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from './build';

/** A smooth wall round part of a circle, from angle `a0` to `a1` (radians, counter-clockwise), its outside outward. */
export function arcWall(b: Builder, cx: number, cy: number, r: number, a0: number, a1: number, z0: number, z1: number, n = 12): void {
  const id = Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + (a1 - a0) * i / n, c = Math.cos(a), s = Math.sin(a), nn: P3 = [c, s, 0];
    return [b.vert([cx + r * c, cy + r * s, z0], nn), b.vert([cx + r * c, cy + r * s, z1], nn)];
  });
  for (let i = 0; i < n; i++) { b.tri(id[i][0], id[i + 1][0], id[i + 1][1]); b.tri(id[i][0], id[i + 1][1], id[i][1]); }
}
/** Points round part of a circle, for a sweep or a wall. */
export const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 12): P2[] => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * i / n; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

/** The outline of an arched (or, with no rise, square) opening, counter-clockwise from its lower left. */
export const outline = (o: Opening, grow = 0, n = 10): P2[] => [[o.c + o.w / 2 + grow, o.z0], ...arcPoints(o, n, grow).reverse(), [o.c - o.w / 2 - grow, o.z0]];

/** A pane set on a wall's face, not cut in it: glass with its glazing bars. */
export function pane(b: Builder, f: Face, d: number, o: Opening): void {
  const h = o.z1 - o.z0, code: RGB = [Math.min(255, o.w * 40), Math.min(255, h * 16), o.rise ? 255 : 0], ps = outline(o);
  b.with({ mat: MAT.glass, ledge: [0, 0], color: code }, () => {
    const i0 = ps.map(p => b.vert(at(f, p[0], d, p[1]), [f.dx, f.dy, 0], [p[0] - o.c, p[1] - o.z0]));
    for (let i = 1; i + 1 < i0.length; i++) b.tri(i0[0], i0[i], i0[i + 1]);
  });
}
/** A moulding round an opening's sides and top, `w` wide. */
export function surround(b: Builder, f: Face, d: number, o: Opening, w: number, out: number): void {
  const line = (g: number): P2[] => [[o.c - o.w / 2 - g, o.z0], ...arcPoints(o, 10, g), [o.c + o.w / 2 + g, o.z0]];
  const a = line(0), c = line(w);
  if (!o.rise) { c[1] = [o.c - o.w / 2 - w, o.z1 + w]; c[2] = [o.c + o.w / 2 + w, o.z1 + w]; }
  b.band(f, a, c, d, d + out);
}
/** A blind arch: its moulding, and the wall inside it a little darker. */
export function blind(b: Builder, f: Face, d: number, o: Opening, w = 0.3, out = 0.16): void {
  const ps = outline(o);
  b.with({ mat: MAT.ashlar, ao: b.ao * 0.8, ledge: [0, 0] }, () => { const i0 = ps.map(p => b.vert(at(f, p[0], d + 0.03, p[1]), [f.dx, f.dy, 0])); for (let i = 1; i + 1 < i0.length; i++) b.tri(i0[0], i0[i], i0[i + 1]); });
  surround(b, f, d, o, w, out);
}
/** A temple-fronted niche with a figure standing in it. */
export function niche(b: Builder, f: Face, d: number, o: Opening, statue: RGB, gable = true): void {
  const top = o.z1 + (o.rise ?? 0), w = o.w / 2 + 0.55;
  b.with({ ao: 0.45, mat: MAT.plain, ledge: [0, 0] }, () => { const ps = outline(o), i0 = ps.map(p => b.vert(at(f, p[0], d + 0.03, p[1]), [f.dx, f.dy, 0])); for (let i = 1; i + 1 < i0.length; i++) b.tri(i0[0], i0[i], i0[i + 1]); });
  surround(b, f, d, o, 0.22, 0.2);
  for (const e of [-1, 1]) b.box(f, o.c + e * w - 0.16, o.c + e * w + 0.16, d, d + 0.3, top - 0.6, top + 0.5, { bottom: true });
  b.box(f, o.c - w - 0.3, o.c + w + 0.3, d, d + 0.55, o.z0 - 0.55, o.z0, { bottom: true });
  if (gable) { b.box(f, o.c - w - 0.35, o.c + w + 0.35, d, d + 0.5, top + 0.5, top + 0.75, { bottom: true }); b.gable(f, d, o.c, top + 0.75, 2 * w + 0.7, (2 * w + 0.7) * 0.24, 0.55); }
  b.with({ color: statue, mat: MAT.metal, ledge: [0, 0] }, () => b.figure(f, o.c, d + 0.28, o.z0 + 0.3, (top - o.z0) * 0.78, 0.92));
  b.with({ color: statue, mat: MAT.plain }, () => b.box(f, o.c - 0.42, o.c + 0.42, d, d + 0.62, o.z0, o.z0 + 0.3));
}
/** Ribs that stand on a turned shape and follow it, one at each angle: `w` wide at the foot, `k` of that at the top. */
export function ribs(b: Builder, cx: number, cy: number, prof: P2[], angles: number[], w: number, h: number, k = 1): void {
  for (const a of angles) {
    const c = Math.cos(a), s = Math.sin(a);
    for (let j = 0; j + 1 < prof.length; j++) {
      const [r0, z0] = prof[j], [r1, z1] = prof[j + 1], l = Math.hypot(r1 - r0, z1 - z0), nr = (z1 - z0) / l, nz = (r0 - r1) / l;
      const wide = w * (1 + (k - 1) * (j + 0.5) / (prof.length - 1));
      b.beam([cx + r0 * c - nr * c * 0.02, cy + r0 * s - nr * s * 0.02, z0], [cx + r1 * c - nr * c * 0.02, cy + r1 * s - nr * s * 0.02, z1], wide, h, [nr * c, nr * s, nz]);
    }
  }
}
/** A plane roof through points given in order round it, turned to face up. */
export function slab(b: Builder, ps: P3[]): void {
  let a = 0; for (let i = 0; i < ps.length; i++) { const p = ps[i], q = ps[(i + 1) % ps.length]; a += p[0] * q[1] - q[0] * p[1]; }
  b.poly(a > 0 ? ps : [...ps].reverse());
}
/** A cross with flared ends, its face to a face of the building. */
export function cross(b: Builder, f: Face, s: number, d: number, z0: number, z1: number, arm: number, t: number): void {
  const za = z0 + (z1 - z0) * 0.66;
  b.box(f, s - t, s + t, d - t, d + t, z0, z1, { back: true });
  b.box(f, s - arm, s + arm, d - t * 0.9, d + t * 0.9, za - t, za + t, { back: true, bottom: true });
  for (const e of [-1, 1]) b.box(f, s + e * arm - t * 1.4, s + e * arm + t * 1.4, d - t, d + t, za - t * 1.5, za + t * 1.5, { back: true, bottom: true });
}
/** Volumes that an ordinary building's blocks are kept in: x0, y0, x1, y1, top, or a round one: x, y, r, top. */
export type Keep = { box: number[] } | { round: number[] };
/** A model's `within` from such volumes: each corner goes to the volume that is near and nearly tall enough, and then into
 *  any other as tall that it stands beside, so that a block's edge does not cut across the open corner between two of them. */
export function keepIn(list: Keep[]): (x: number, y: number, h: number) => P3 {
  const put = (k: Keep, x: number, y: number): P3 => {
    if ('box' in k) { const [x0, y0, x1, y1, t] = k.box; return [Math.max(x0, Math.min(x1, x)), Math.max(y0, Math.min(y1, y)), t]; }
    const [cx, cy, r, t] = k.round, l = Math.hypot(x - cx, y - cy); return l > r ? [cx + (x - cx) * r / l, cy + (y - cy) * r / l, t] : [x, y, t];
  };
  return (x, y, h) => {
    let best: P3 = [x, y, h], at0: Keep | undefined, cost = Infinity;
    for (const k of list) { const q = put(k, x, y), c = Math.hypot(q[0] - x, q[1] - y) + Math.max(0, h - q[2]) * 0.6; if (c < cost) { cost = c; best = q; at0 = k; } }
    for (const k of list) {
      const q = put(k, best[0], best[1]), l = Math.hypot(q[0] - best[0], q[1] - best[1]);
      if (k === at0 || q[2] < Math.min(h, best[2]) - 4 || l < 1e-9 || l > 8) continue;
      const back = put(at0!, q[0], q[1]);
      if (Math.hypot(back[0] - q[0], back[1] - q[1]) < 1e-6) best = [q[0], q[1], best[2]];
    }
    return [best[0], best[1], Math.min(h, best[2])];
  };
}
/** A temple's gable on an entablature: its field, the raking cornice with its blocks, and the roof behind it. `c` its middle,
 *  `half` its half-width at the cornice's edge, `d` the cornice's edge, `back` where the roof ends, and `out` the cornice's overhang. */
export function temple(b: Builder, f: Face, c: number, half: number, d: number, back: number, z0: number, z1: number, out: number, roof: RGB): void {
  const rise = z1 - z0, k = Math.max(0.5, rise * 0.24), face0 = d - out + 0.1;
  b.with({ ao: 0.8, mat: MAT.ashlar, ledge: [0, 0] }, () => b.poly([at(f, c - half, face0, z0), at(f, c + half, face0, z0), at(f, c, face0, z1)]));
  b.band(f, [[c - half + k * half / rise, z0], [c, z1 - k], [c + half - k * half / rise, z0]], [[c - half, z0], [c, z1], [c + half, z0]], face0 - 0.4, d);
  const n = Math.floor((half - k * half / rise) / 0.85);
  for (const e of [-1, 1]) for (let i = 1; i < n; i++) { const s = i * 0.85, z = z1 - s * rise / half - k; b.with({ ao: 0.7 }, () => b.box(f, c + e * s - 0.19, c + e * s + 0.19, face0, d - 0.2, z - 0.28, z + 0.04, { bottom: true, top: false })); }
  b.with({ color: roof, mat: MAT.roof, ledge: [0, 0] }, () => { for (const e of [-1, 1]) slab(b, [at(f, c, d - 0.05, z1 + 0.02), at(f, c, back, z1 + 0.02), at(f, c + e * half, back, z0 + 0.02), at(f, c + e * half, d - 0.05, z0 + 0.02)]); });
}
/** A pyramid of glass on a frame: its corners in order, and its point. */
export function glassPeak(b: Builder, ps: P2[], foot: number, top: P3, glass: RGB, frame: RGB, bars: number): void {
  const c: P3[] = ps.map(([x, y]) => [x, y, foot]);
  for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length], mix = (u: P3, v: P3, t: number): P3 => [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, u[2] + (v[2] - u[2]) * t], m = mix(p, q, 0.5), up: P3 = [m[0] - top[0], m[1] - top[1], Math.hypot(m[0] - top[0], m[1] - top[1]) * 1.2];
    b.with({ color: glass, mat: MAT.plain, ledge: [0, 0] }, () => slab(b, [p, q, top]));
    b.with({ color: frame, mat: MAT.plain, ledge: [0, 0] }, () => {
      b.beam(p, top, 0.22, 0.14, [0, 0, 1]); b.beam(p, q, 0.25, 0.14, [0, 0, 1]);
      for (let j = 1; j < bars; j++) { const t = j / bars; b.beam(mix(p, top, t), mix(q, top, t), 0.07, 0.05, up); const s = t < 0.5 ? mix(p, top, 2 * t) : mix(q, top, 2 * (1 - t)); b.beam(mix(p, q, t), s, 0.07, 0.05, up); }
    });
  }
}
/** A plain Doric column: a fluted (or smooth) shaft, a round cushion, and a square slab. */
export function doric(b: Builder, f: Face, s: number, d: number, z0: number, z1: number, r: number, fluted = true): void {
  const [x, y] = at(f, s, d, 0), t = r * 0.8;
  b.with({ mat: fluted ? MAT.flute : MAT.plain }, () => b.lathe(x, y, [[r, z0], [r * 0.98, z0 + (z1 - z0) * 0.35], [t, z1 - r * 0.95]], 20));
  b.with({ mat: MAT.plain, ledge: [0, 0] }, () => { b.lathe(x, y, [[t, z1 - r * 0.95], [t * 1.06, z1 - r * 0.88], [t * 1.02, z1 - r * 0.72], [r * 1.22, z1 - r * 0.42]], 20); b.box(f, s - r * 1.28, s + r * 1.28, d - r * 1.28, d + r * 1.28, z1 - r * 0.42, z1, { back: true, bottom: true }); });
}
