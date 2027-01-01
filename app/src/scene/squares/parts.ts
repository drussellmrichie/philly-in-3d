/**
 * The parts of a square's near model: stone balustrades, piers with urns, clipped hedges, low iron fences, shrubs, and small
 * bronzes, on the ground as the page draws it. A long part follows the ground point by point (`drape`); a thing that stands
 * in one place takes the ground's height there (`stand`). Heights are metres above that ground. Every size not in the
 * square's plan (data/manual/squares/) is # heuristic, by eye from the photographs named in docs/sources.md.
 */
import { at, Builder, face, MAT, type P2, type P3, type RGB } from '../detail/build';

export type Ground = (u: number, v: number) => number;

export const LIMESTONE: RGB = [203, 196, 178], COPING: RGB = [212, 206, 190], IRON: RGB = [44, 48, 46], BRONZE: RGB = [66, 72, 62], VERDIGRIS: RGB = [110, 152, 136],
  GRANITE: RGB = [150, 142, 128], URN: RGB = [128, 124, 110], HEDGE: RGB = [74, 104, 56];
const LEAVES: RGB[] = [[82, 116, 60], [96, 130, 66], [70, 100, 60], [108, 138, 78], [88, 118, 74]];
const BLOOM: RGB[] = [[206, 208, 184], [190, 158, 170]];

/** A number from 0 to 1 that is always the same for the same place. */
export function hash(x: number, y: number, k = 0): number { const s = Math.sin(x * 127.1 + y * 311.7 + k * 74.7) * 43758.5453; return s - Math.floor(s); }

export class SquareBuilder extends Builder {
  private follow = false;
  balusters = 0;
  constructor(readonly ground: Ground) { super(); }
  override vert(p: P3, n: P3, aux?: P2): number { return super.vert(this.follow ? [p[0], p[1], p[2] + this.ground(p[0], p[1])] : p, n, aux); }
  drape(f: () => void): void { const was = this.follow; this.follow = true; f(); this.follow = was; }
  stand(u: number, v: number, f: () => void): void { const { foot, follow } = this; this.foot = this.ground(u, v); this.follow = false; f(); this.foot = foot; this.follow = follow; }
}

/** A line's points no more than `step` apart, so that what is drawn along it follows the ground. */
export function fine(line: P2[], step = 3, closed = false): P2[] {
  const out: P2[] = [], q = closed ? [...line, line[0]] : line;
  for (let i = 0; i + 1 < q.length; i++) {
    const [a, b] = [q[i], q[i + 1]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
  }
  if (!closed) out.push(line[line.length - 1]);
  return out;
}
/** A closed line, counter-clockwise, moved in by `d` with its corners mitred. */
export function inset(ring: P2[], d: number): P2[] {
  const n = ring.length, dir = ring.map((p, i): P2 => { const q = ring[(i + 1) % n], l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1; return [(q[0] - p[0]) / l, (q[1] - p[1]) / l]; });
  return ring.map((p, i) => { const a = dir[(i + n - 1) % n], c = dir[i], x = -a[1] - c[1], y = a[0] + c[0], k = 2 * d / Math.max(0.5, x * x + y * y); return [p[0] + x * k, p[1] + y * k]; });
}
/** The line through a point that throws the shade of a round thing `r` across: square to the sun. */
export function across(u: number, v: number, r: number, sun: P2): P2[] { const l = Math.hypot(...sun) || 1, d: P2 = [sun[1] / l * r, -sun[0] / l * r]; return [[u - d[0], v - d[1]], [u + d[0], v + d[1]]]; }
/** Points at even steps along a line, each with the line's direction there. */
export function along(line: P2[], pitch: number, inset = 0): [number, number, number][] {
  const len = line.slice(1).map((b, i) => Math.hypot(b[0] - line[i][0], b[1] - line[i][1])), all = len.reduce((a, b) => a + b, 0) - 2 * inset;
  const n = Math.max(1, Math.round(all / pitch)), out: [number, number, number][] = [];
  for (let k = 0; k < n; k++) {
    let s = inset + all * (k + 0.5) / n, i = 0;
    while (i < len.length - 1 && s > len[i]) s -= len[i++];
    const a = line[i], b = line[i + 1], t = s / (len[i] || 1);
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])]);
  }
  return out;
}
/** A closed profile drawn along a line, its ends shut. */
export function run(b: SquareBuilder, line: P2[], prof: P2[], closed = false): void {
  b.drape(() => {
    b.sweep(line, closed, [...prof, prof[0]]);
    if (closed) return;
    for (const [i, j, w] of [[0, 1, -1], [line.length - 1, line.length - 2, 1]] as const) {
      const dx = (line[i][0] - line[j][0]), dy = (line[i][1] - line[j][1]), l = Math.hypot(dx, dy) || 1, r: P2 = [dy / l * w, -dx / l * w];
      const ps = prof.map(([o, z]): P3 => [line[i][0] + r[0] * o, line[i][1] + r[1] * o, z]);
      b.poly(w > 0 ? ps.reverse() : ps);
    }
  });
}
const bar = (half: number, z0: number, z1: number, e = 0): P2[] => (e ? [[half, z0], [half, z1 - e], [half - e, z1], [-half + e, z1], [-half, z1 - e], [-half, z0]] : [[half, z0], [half, z1], [-half, z1], [-half, z0]]);

/** The shade of a low thing along a line: as wide as its height throws, darkest at its foot. `sun` is a metre's throw. */
export function throwShade(b: SquareBuilder, line: P2[], h: number, sun: P2): void {
  b.with({ mat: MAT.shade }, () => b.drape(() => {
    for (let i = 0; i + 1 < line.length; i++) {
      const [p, q] = [line[i], line[i + 1]], up = (q[0] - p[0]) * sun[1] - (q[1] - p[1]) * sun[0] > 0;
      const ps: P3[] = [[p[0], p[1], 0.09], [q[0], q[1], 0.09], [q[0] + sun[0] * h, q[1] + sun[1] * h, 0.09], [p[0] + sun[0] * h, p[1] + sun[1] * h, 0.09]], a: P2[] = [[0.5, 0], [0.5, 0], [0.8, 0], [0.8, 0]];
      b.poly(up ? ps : ps.reverse(), up ? a : a.reverse());
    }
  }));
}

/** The balusters' spacing: with 0.195 m between them the plan's walls hold about the 592 that were restored (docs/sources.md). */
const BALUSTER_M = 0.195, DIE_M = 3.1;
/** A balustrade: a plinth, turned balusters, a moulded rail, and a solid block at each end and every few metres. */
export function balustrade(b: SquareBuilder, line: P2[], h: number, sun: P2): void {
  const q = fine(line, 1.6);
  b.with({ color: LIMESTONE, mat: MAT.plain }, () => {
    run(b, q, bar(0.2, -0.3, h * 0.18, 0.03));
    b.with({ color: COPING }, () => run(b, q, [[0.17, h * 0.8], [0.25, h * 0.86], [0.25, h * 0.95], [0.19, h], [-0.19, h], [-0.25, h * 0.95], [-0.25, h * 0.86], [-0.17, h * 0.8]]));
    const len = q.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - q[i][0], p[1] - q[i][1]), 0), bays = Math.max(1, Math.round(len / DIE_M));
    const dies = [...Array(bays + 1).keys()].map(i => i / bays * len), spots = along(q, BALUSTER_M, 0.3);
    const place = (s: number): [number, number, number] => { let i = 0; while (i < q.length - 2) { const l = Math.hypot(q[i + 1][0] - q[i][0], q[i + 1][1] - q[i][1]); if (s <= l) break; s -= l; i++; } const a = q[i], c = q[i + 1], l = Math.hypot(c[0] - a[0], c[1] - a[1]); return [a[0] + (c[0] - a[0]) * s / l, a[1] + (c[1] - a[1]) * s / l, Math.atan2(c[1] - a[1], c[0] - a[0])]; };
    const blocks = dies.map(s => place(Math.min(len - 0.22, Math.max(0.22, s))));
    for (const [x, y, t] of blocks) b.stand(x, y, () => b.box(face(t * 180 / Math.PI, x, y), -0.22, 0.22, -0.21, 0.21, -0.2, h * 0.82, { back: true, top: false }));
    for (const [x, y] of spots) {
      if (blocks.some(p => Math.hypot(p[0] - x, p[1] - y) < 0.3)) continue;
      b.balusters++;
      b.stand(x, y, () => b.lathe(x, y, [[0.07, h * 0.16], [0.095, h * 0.36], [0.045, h * 0.62], [0.068, h * 0.82]], 6, [1, 1], 0, true));
    }
  });
  throwShade(b, q, h, sun);
}

/** A square stone pier: plinth, shaft, and cap. */
export function pier(b: SquareBuilder, u: number, v: number, w: number, h: number, turn = 0): void {
  const f = face(turn * 180 / Math.PI, u, v), k = w / 2;
  b.with({ color: LIMESTONE }, () => b.stand(u, v, () => {
    b.box(f, -k - 0.08, k + 0.08, -k - 0.08, k + 0.08, -0.3, 0.2, { back: true });
    b.with({ mat: MAT.ashlar }, () => b.box(f, -k, k, -k, k, 0.2, h - 0.16, { back: true, top: false }));
    b.with({ color: COPING }, () => { b.box(f, -k - 0.05, k + 0.05, -k - 0.05, k + 0.05, h - 0.16, h - 0.1, { back: true, bottom: true, top: false }); b.box(f, -k - 0.1, k + 0.1, -k - 0.1, k + 0.1, h - 0.1, h, { back: true, bottom: true, ti: 0.02 }); });
  }));
}
/** A pier under a planted urn, `top` high in all. */
export function urn(b: SquareBuilder, u: number, v: number, top: number, sun: P2, turn = 0): void {
  const foot = top - 1.25;
  pier(b, u, v, 0.92, foot, turn);
  b.stand(u, v, () => {
    b.with({ color: URN }, () => {
      b.box(face(turn * 180 / Math.PI, u, v), -0.24, 0.24, -0.24, 0.24, foot, foot + 0.09, { back: true });
      b.lathe(u, v, [[0.2, foot + 0.09], [0.09, foot + 0.2], [0.1, foot + 0.27], [0.27, foot + 0.38], [0.3, foot + 0.6], [0.29, foot + 0.74], [0.41, foot + 0.88], [0.41, foot + 0.92], [0.3, foot + 0.9]], 12, [1, 1], 0, true);
    });
    leaf(b, u, v, foot + 0.84, 0.38, top - foot - 0.84, 1);
  });
  throwShade(b, across(u, v, 0.5, sun), top * 0.9, sun);
}

/** A mound of leaves from height `z`, `h` tall and `r` round, lumpy by its place; its colour by its place too. */
export function leaf(b: SquareBuilder, u: number, v: number, z: number, r: number, h: number, k = 0, bloom = 0, n = 9): void {
  const q = hash(u, v, k), own = LEAVES[Math.floor(q * LEAVES.length)], flower = hash(u, v, k + 5) < bloom ? BLOOM[Math.floor(hash(u, v, k + 6) * BLOOM.length)] : own;
  const flat: [number, number] = [0.86 + 0.28 * hash(u, v, k + 1), 0.86 + 0.28 * hash(u, v, k + 2)];
  b.with({ mat: MAT.carved, color: flower }, () => b.lathe(u, v, [[r * 0.8, z - 0.05], [r, z + h * 0.3], [r * 0.93, z + h * 0.6], [r * 0.6, z + h * 0.88], [0.001, z + h]], n, flat, q * 6.28, true));
}
/** A clipped evergreen, pointed. */
export function cone(b: SquareBuilder, u: number, v: number, r: number, h: number): void {
  b.with({ mat: MAT.carved, color: [58, 88, 54] }, () => b.stand(u, v, () => b.lathe(u, v, [[r * 0.8, -0.05], [r, h * 0.2], [r * 0.66, h * 0.62], [0.001, h]], 9, [1, 1], 0, true)));
}
/** A clipped hedge along a line. */
export function hedge(b: SquareBuilder, line: P2[], w: number, h: number, sun: P2 | null, color: RGB = HEDGE): void {
  const q = fine(line, 3), e = Math.min(0.16, h * 0.22, w * 0.25);
  b.with({ mat: MAT.carved, color }, () => run(b, q, bar(w / 2, -0.2, h, e)));
  if (sun) throwShade(b, q, h, sun);
}
/** The low fence round a bed: iron hoops under a rail. */
export function fence(b: SquareBuilder, line: P2[], h = 0.42, pitch = 0.17): void {
  const q = fine(line, 2.5);
  b.with({ mat: MAT.dark, color: IRON }, () => b.drape(() => {
    for (const z of [h * 0.28, h * 0.94]) b.sweep(q, false, [[0.014, z], [0.014, z + 0.03], [-0.014, z + 0.03], [-0.014, z]]);
    for (const [x, y, t] of along(q, pitch)) {
      const c = Math.cos(t) * 0.011, s = Math.sin(t) * 0.011, ps: P3[] = [[x - c, y - s, 0], [x + c, y + s, 0], [x + c, y + s, h], [x - c, y - s, h]];
      b.poly(ps); b.poly(ps.slice().reverse());
    }
  }));
}
/** The stone kerb a bed stands in, round a closed outline (counter-clockwise). */
export function kerb(b: SquareBuilder, ring: P2[], w = 0.16, h = 0.13): void { b.with({ color: GRANITE }, () => run(b, fine(ring, 2.5, true), bar(w / 2, -0.2, h), true)); }

/** Shapes of a small sculpture on its own axes: x the way it faces, y to its left, sized by `k`. */
export function shape(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): { limb: (ps: [number, number, number, number][], n?: number) => void; to: (x: number, y: number) => P2 } {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), to = (x: number, y: number): P2 => [u + (x * c - y * s) * k, v + (x * s + y * c) * k];
  return { to, limb: (ps, n = 8) => b.limb(ps.map(([x, y, h, r]) => [...to(x, y), z + h * k, r * k] as [number, number, number, number]), n) };
}
export const both = (f: (e: number) => void) => { for (const e of [-1, 1]) f(e); };

/** Barye's Lion Crushing a Serpent: crouched over the snake, head low; a unit is its height. */
export function lion(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): void {
  const { limb } = shape(b, u, v, z, deg, k);
  limb([[-0.52, 0, 0.5, 0.2], [-0.3, 0, 0.6, 0.23], [0.05, 0, 0.66, 0.22], [0.3, 0, 0.7, 0.28]], 10);            // back
  limb([[0.26, 0, 0.72, 0.28], [0.42, 0, 0.66, 0.27], [0.56, 0, 0.56, 0.18]], 10);                               // mane
  limb([[0.52, 0, 0.6, 0.15], [0.7, 0, 0.48, 0.1]], 8);                                                         // muzzle
  both(e => {
    limb([[-0.48, e * 0.15, 0.42, 0.18], [-0.3, e * 0.2, 0.2, 0.12], [-0.42, e * 0.2, 0.05, 0.06], [-0.2, e * 0.2, 0.04, 0.06]]);
    limb([[0.3, e * 0.17, 0.52, 0.13], [0.36, e * 0.19, 0.26, 0.08], [0.42, e * 0.18, 0.06, 0.07], [0.6, e * 0.18, 0.05, 0.07]]);
  });
  limb([[-0.68, 0, 0.42, 0.05], [-0.82, 0.08, 0.2, 0.035], [-0.72, 0.24, 0.06, 0.035], [-0.5, 0.34, 0.05, 0.04]], 6);
  limb([[0.1, 0.34, 0.05, 0.05], [0.4, 0.3, 0.06, 0.055], [0.7, 0.12, 0.06, 0.055], [0.74, -0.14, 0.08, 0.05], [0.6, -0.04, 0.24, 0.045]], 6);
}
/** A dog lying with its head up and its forelegs out. */
export function hound(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): void {
  const { limb } = shape(b, u, v, z, deg, k);
  limb([[-0.7, 0, 0.26, 0.2], [-0.3, 0, 0.3, 0.17], [0.1, 0, 0.36, 0.22]], 9);
  limb([[0.14, 0, 0.42, 0.18], [0.3, 0, 0.72, 0.1], [0.36, 0, 0.88, 0.11], [0.62, 0, 0.84, 0.05]], 8);
  both(e => { limb([[-0.66, e * 0.12, 0.22, 0.17], [-0.4, e * 0.18, 0.08, 0.09]]); limb([[0.14, e * 0.12, 0.26, 0.11], [0.3, e * 0.12, 0.07, 0.06], [0.8, e * 0.12, 0.05, 0.05]]); limb([[0.32, e * 0.08, 0.96, 0.05], [0.24, e * 0.1, 0.84, 0.03]], 5); });
}
/** A frog sitting up. */
export function frog(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): void {
  const { limb } = shape(b, u, v, z, deg, k);
  limb([[-0.3, 0, 0.22, 0.2], [-0.12, 0, 0.42, 0.26], [0.1, 0, 0.66, 0.22], [0.26, 0, 0.84, 0.14], [0.4, 0, 0.92, 0.06]], 10);
  both(e => { limb([[-0.3, e * 0.2, 0.16, 0.15], [0.04, e * 0.3, 0.22, 0.13], [0.02, e * 0.32, 0.05, 0.06], [0.24, e * 0.34, 0.03, 0.05]]); limb([[0.12, e * 0.18, 0.5, 0.09], [0.22, e * 0.2, 0.2, 0.07], [0.32, e * 0.18, 0.04, 0.06]]); limb([[0.18, e * 0.1, 0.94, 0.06], [0.26, e * 0.1, 0.95, 0.04]], 6); });
}
/** A goat standing. */
export function goat(b: SquareBuilder, u: number, v: number, z: number, deg: number, k: number): void {
  const { limb } = shape(b, u, v, z, deg, k);
  limb([[-0.42, 0, 0.56, 0.15], [0, 0, 0.55, 0.17], [0.32, 0, 0.6, 0.15]], 9);
  limb([[0.34, 0, 0.66, 0.1], [0.5, 0, 0.84, 0.08], [0.68, 0, 0.78, 0.05]]);
  limb([[0.66, 0, 0.72, 0.03], [0.64, 0, 0.6, 0.015]], 5);
  both(e => { for (const x of [-0.4, 0.3]) limb([[x, e * 0.09, 0.5, 0.07], [x + 0.02, e * 0.1, 0.25, 0.04], [x, e * 0.1, 0.02, 0.04]], 6); limb([[0.5, e * 0.05, 0.9, 0.03], [0.42, e * 0.08, 1.0, 0.025], [0.32, e * 0.12, 0.98, 0.015]], 5); });
}

const SPRAY: RGB = [226, 234, 238];
/** Water thrown straight up: a sheaf of thin streams of unequal height round the tallest, `r` wide at the foot. */
export function jet(b: SquareBuilder, x: number, y: number, z: number, h: number, r: number): void {
  const n = r > 0.2 ? 11 : 1;
  b.with({ color: SPRAY, mat: MAT.plain }, () => {
    for (let i = 0; i < n; i++) {
      const t = i * 2.4, k = i ? 0.35 + 0.65 * Math.sqrt(i / n) : 0, u = x + r * k * Math.cos(t), v = y + r * k * Math.sin(t), top = h * (1 - 0.62 * k * (0.6 + 0.6 * hash(i, x + y, 5))), w = n > 1 ? r * 0.24 : r;
      b.lathe(u, v, [[w * 0.45, z], [w, z + top * 0.45], [w * 0.85, z + top * 0.75], [w * 0.4, z + top * 0.93], [0.001, z + top]], 5, [1, 1], t, true);
    }
  });
}
/** Water thrown in an arc from one point to another, `h` over the line between them, widening and breaking into drops. */
export function spout(b: SquareBuilder, p: P3, q: P3, h: number, w = 0.032): void {
  const n = 14, P = (t: number): [number, number, number, number] => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t + h * 4 * t * (1 - t), w * (1 + 1.3 * t)];
  b.with({ color: SPRAY, mat: MAT.plain }, () => {
    b.limb([...Array(n - 3).keys()].map(i => P(i / n)), 4);
    for (let i = 0; i < 26; i++) { const [x, y, z, r] = P(0.42 + 0.57 * i / 26), o = 0.13 * (i / 26 + 0.25), R = r * (0.5 + 0.5 * hash(i, 3)), u = x + (hash(i, x) - 0.5) * 2 * o, v = y + (hash(i, y) - 0.5) * 2 * o, c = z + (hash(i, z) - 0.6) * 2 * o; b.lathe(u, v, [[0.001, c - R * 1.6], [R, c], [0.001, c + R * 1.6]], 4, [1, 1], 0, true); }
  });
}
