/**
 * A broadleaf tree in winter, for the video's ending at City Hall's rink (render/flyover.mjs, `?bare=`): a trunk and
 * branches that fork, in the measured tree's unit form (streetsMeshes.ts measuredTree: crown width 1, height 1), so the
 * instance still scales it to the width and height the LiDAR gives. Its branching is by rule, not a record of any tree.
 * The page never draws it.
 */
type V = [number, number, number];
const add = (a: V, b: V, s = 1): V => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Bark, from the trunk to the twigs (0 to 1): grey-brown, the twigs a little redder and lighter. # heuristic */
const BARK: [V, V] = [[0.36, 0.32, 0.29], [0.50, 0.42, 0.37]];
/** Forks at each level, the length of a branch against its parent's, and its thickness against its parent's. # heuristic */
const FORKS = [6, 4, 3], LENGTH = [0.62, 0.55], TAPER = 0.55;

export function bareTree(): { positions: Float32Array; normals: Float32Array; colors: Float32Array } {
  const P: number[] = [], N: number[] = [], C: number[] = [];
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  /** A tapering three- to five-sided stick from a to b. */
  const stick = (a: V, b: V, ra: number, rb: number, sides: number, tone: number) => {
    const d = unit(add(b, a, -1)), u = unit(cross(d, Math.abs(d[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1])), v = cross(d, u);
    const col = [0, 1, 2].map(k => BARK[0][k] + (BARK[1][k] - BARK[0][k]) * tone);
    const at = (i: number): V => { const t = i / sides * Math.PI * 2; return add([u[0] * Math.cos(t), u[1] * Math.cos(t), u[2] * Math.cos(t)], v, Math.sin(t)); };
    for (let i = 0; i < sides; i++) {
      const n0 = at(i), n1 = at(i + 1), a0 = add(a, n0, ra), a1 = add(a, n1, ra), b0 = add(b, n0, rb), b1 = add(b, n1, rb);
      for (const [p, n] of [[a0, n0], [a1, n1], [b1, n1], [a0, n0], [b1, n1], [b0, n0]] as [V, V][]) { P.push(...p); N.push(...n); C.push(...col, 1); }
    }
  };
  /** Holds a point inside the crown the measured tree has: an ellipsoid of half-width 0.5 from 0.26 to 1 of the height. */
  const inside = (p: V): V => {
    const z = Math.max(p[2], 0.24), q: V = [p[0] / 0.5, p[1] / 0.5, (z - 0.62) / 0.38], l = Math.hypot(...q);
    return l <= 1 ? [p[0], p[1], z] : [q[0] / l * 0.5, q[1] / l * 0.5, 0.62 + q[2] / l * 0.38];
  };
  const grow = (from: V, dir: V, len: number, r: number, level: number) => {
    const to = inside(add(from, dir, len));
    stick(from, to, r, r * TAPER, level === 0 ? 4 : 3, (level + 1) / FORKS.length);
    if (level + 1 >= FORKS.length) return;
    const n = FORKS[level + 1], d = unit(add(to, from, -1)), u = unit(cross(d, [0.3, 0.2, 1])), v = cross(d, u);
    for (let i = 0; i < n; i++) {
      const t = (i + rnd() * 0.6) / n * Math.PI * 2, open = 0.55 + 0.35 * rnd(), along = i === 0 ? 1 : 0.45 + 0.55 * rnd();
      const side = add([u[0] * Math.cos(t), u[1] * Math.cos(t), u[2] * Math.cos(t)], v, Math.sin(t));
      grow(add(from, add(to, from, -1), along), unit(add(add(d, side, open), [0, 0, 0.25])), len * LENGTH[Math.min(level, LENGTH.length - 1)] * (0.85 + 0.3 * rnd()), r * TAPER, level + 1);
    }
  };
  stick([0, 0, 0], [0, 0, 0.34], 0.034, 0.026, 5, 0);
  stick([0, 0, 0.34], [0.01, 0.01, 0.74], 0.026, 0.008, 5, 0.3);
  for (let i = 0; i < FORKS[0] + 3; i++) {
    const t = i * 2.4 + rnd() * 0.5, z = 0.25 + 0.42 * (i / (FORKS[0] + 2)), up = 0.55 + 0.9 * (i / (FORKS[0] + 2));
    grow([0, 0, z], unit([Math.cos(t), Math.sin(t), up]), 0.34 - 0.10 * (i / (FORKS[0] + 2)), 0.016, 0);
  }
  return { positions: new Float32Array(P), normals: new Float32Array(N), colors: new Float32Array(C) };
}
