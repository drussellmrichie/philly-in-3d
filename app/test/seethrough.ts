/**
 * Where a near model can be seen through (detail/near.ts draws front faces only): its mesh is drawn flat from round about, and a
 * pixel counts when the nearest surface there shows its back and no front lies within `GAP` metres behind it, so that the page
 * shows something far behind it, or nothing. What lies under `floor` is left out: the scene's ground covers it.
 */
import { Builder } from '../src/scene/detail/build';
import type { NearModel } from '../src/scene/detail/near';

const GAP = 4;
export interface Hole { az: number; el: number; share: number; at: [number, number, number]; size: number }

export function triangles(m: NearModel): { v: Float64Array; t: Uint32Array } {
  const b = new Builder();
  for (const s of m.steps(b)) s();
  const mesh = b.mesh() as unknown as Record<string, ArrayLike<number>>;
  return { v: Float64Array.from(mesh.positions), t: Uint32Array.from(mesh.indices) };
}

/** Each view's share of the model's pixels that show a back, with the middle of the largest patch of them. */
export function holes({ v, t }: { v: Float64Array; t: Uint32Array }, views: [number, number][], floor = 0, W = 360, H = 240): Hole[] {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  for (let i = 0; i < v.length; i++) { lo[i % 3] = Math.min(lo[i % 3], v[i]); hi[i % 3] = Math.max(hi[i % 3], v[i]); }
  const c = lo.map((a, i) => (a + hi[i]) / 2), span = Math.hypot(hi[0] - lo[0], hi[1] - lo[1]), k = W / span;
  return views.map(([az, el]) => {
    const a = az * Math.PI / 180, e = el * Math.PI / 180;
    const f = [Math.sin(a) * Math.cos(e), Math.cos(a) * Math.cos(e), -Math.sin(e)], r = [Math.cos(a), -Math.sin(a), 0];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    const z = new Float64Array(W * H).fill(1e9), front = new Float64Array(W * H).fill(1e9), back = new Uint8Array(W * H), n = v.length / 3, X = new Float64Array(n), Y = new Float64Array(n), Z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const p = [v[3 * i] - c[0], v[3 * i + 1] - c[1], v[3 * i + 2] - c[2]], dot = (q: number[]) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
      X[i] = dot(r) * k + W / 2; Y[i] = H / 2 - dot(u) * k; Z[i] = dot(f);
    }
    for (let i = 0; i < t.length; i += 3) {
      const [p, q, s] = [t[i], t[i + 1], t[i + 2]], d = (X[q] - X[p]) * (Y[s] - Y[p]) - (X[s] - X[p]) * (Y[q] - Y[p]);
      if (Math.abs(d) < 1e-9) continue;
      const x0 = Math.max(0, Math.ceil(Math.min(X[p], X[q], X[s]))), x1 = Math.min(W - 1, Math.floor(Math.max(X[p], X[q], X[s])));
      const y0 = Math.max(0, Math.ceil(Math.min(Y[p], Y[q], Y[s]))), y1 = Math.min(H - 1, Math.floor(Math.max(Y[p], Y[q], Y[s])));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const w1 = ((x - X[p]) * (Y[s] - Y[p]) - (X[s] - X[p]) * (y - Y[p])) / d, w2 = ((X[q] - X[p]) * (y - Y[p]) - (x - X[p]) * (Y[q] - Y[p])) / d;
        if (w1 < 0 || w2 < 0 || w1 + w2 > 1) continue;
        const depth = Z[p] + w1 * (Z[q] - Z[p]) + w2 * (Z[s] - Z[p]), o = y * W + x;
        if (depth < z[o]) z[o] = depth;
        if (d < 0 && depth < front[o]) front[o] = depth;
      }
    }
    for (let o = 0; o < W * H; o++) back[o] = z[o] < 1e9 && front[o] - z[o] > GAP && c[2] + u[2] * (H / 2 - Math.floor(o / W)) / k + f[2] * z[o] > floor ? 1 : 0;
    let all = 0, bad = 0, best: number[] = [];
    const seen = new Uint8Array(W * H);
    for (let o = 0; o < W * H; o++) {
      if (z[o] < 1e9) all++;
      if (!back[o]) continue;
      bad++;
      if (seen[o]) continue;
      const patch = [o]; seen[o] = 1;
      for (let i = 0; i < patch.length; i++) for (const s of [-1, 1, -W, W]) { const q = patch[i] + s; if (back[q] && !seen[q]) { seen[q] = 1; patch.push(q); } }
      if (patch.length > best.length) best = patch;
    }
    let at: [number, number, number] = [0, 0, 0];
    if (best.length) {
      const o = best[best.length >> 1], x = (o % W - W / 2) / k, y = (H / 2 - Math.floor(o / W)) / k;
      at = [0, 1, 2].map(i => +(c[i] + r[i] * x + u[i] * y + f[i] * z[o]).toFixed(1)) as [number, number, number];
    }
    return { az, el, share: bad / Math.max(1, all), at, size: best.length / k / k };
  });
}
