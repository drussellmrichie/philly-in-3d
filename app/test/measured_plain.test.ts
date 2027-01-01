/**
 * The measured roofs' cutting and triangulating (src/scene/measured.ts) reuse their room and take a short way for the common outline, since they run
 * some 400,000 times a load. Here they are held to the plain way of doing the same, number for number.
 */
import { expect, it } from 'vitest';
import { cutRing as fastCut, earTriangles as fastEars, wholeRing, wholeRings, type Ring, type Wholes } from '../src/scene/measured';

/** `p` cut by the line where `side` is 0: the parts where it is at most 0, and the others. The new edges along the line get `edge`. */
function cutRing(p: Ring, side: (x: number, y: number) => number, edge: number): [Ring[], Ring[]] {
  const n = p.w.length, s: number[] = [];
  let lo = false, hi = false;
  for (let v = 0; v < n; v++) { let k = side(p.xy[v * 2], p.xy[v * 2 + 1]); if (Math.abs(k) < 0.02) k = -1e-9; s.push(k); if (k > 0) hi = true; else lo = true; }
  if (!hi) return [[p], []];
  if (!lo) return [[], [p]];
  // the outline again with the places it crosses the line, and those places in their order along the line: the 1st and 2nd bound a chord, ...
  const X: number[] = [], Y: number[] = [], W: number[] = [], S: number[] = [], cross: number[] = [];
  for (let v = 0; v < n; v++) {
    const q = (v + 1) % n;
    X.push(p.xy[v * 2]); Y.push(p.xy[v * 2 + 1]); W.push(p.w[v]); S.push(s[v] > 0 ? 1 : -1);
    if (s[v] > 0 !== s[q] > 0) {
      const t = s[v] / (s[v] - s[q]);
      cross.push(X.length);
      X.push(p.xy[v * 2] + (p.xy[q * 2] - p.xy[v * 2]) * t); Y.push(p.xy[v * 2 + 1] + (p.xy[q * 2 + 1] - p.xy[v * 2 + 1]) * t); W.push(p.w[v]); S.push(0);
    }
  }
  const a = cross[0], far = cross.reduce((m, c) => (Math.hypot(X[c] - X[a], Y[c] - Y[a]) > Math.hypot(X[m] - X[a], Y[m] - Y[a]) ? c : m), a);
  const dx = X[far] - X[a], dy = Y[far] - Y[a];
  const order = [...cross].sort((i, j) => (X[i] - X[j]) * dx + (Y[i] - Y[j]) * dy), mate = new Map<number, number>();
  for (let k = 0; k + 1 < order.length; k += 2) { mate.set(order[k], order[k + 1]); mate.set(order[k + 1], order[k]); }
  const N = X.length, out: [Ring[], Ring[]] = [[], []], seen = new Set<number>();
  // walk each part: along the outline to a crossing, over its chord, and on
  for (const c of cross) {
    if (seen.has(c)) continue;
    const r: Ring = { xy: [], w: [] }, part = S[(c + 1) % N] > 0 ? 1 : 0;
    let v = c;
    for (let guard = 0; guard <= 2 * N; guard++) {
      seen.add(v);
      do { r.xy.push(X[v], Y[v]); r.w.push(W[v]); v = (v + 1) % N; } while (S[v] !== 0);
      r.xy.push(X[v], Y[v]); r.w.push(edge);
      v = mate.get(v) ?? c;
      if (v === c) break;
    }
    out[part].push(tidy(r));
  }
  return [out[0].filter(r => r.w.length > 2), out[1].filter(r => r.w.length > 2)];
}
/** Without the vertices that repeat the one before. */
function tidy(r: Ring): Ring {
  const out: Ring = { xy: [], w: [] }, n = r.w.length;
  for (let v = 0; v < n; v++) {
    const q = (v + 1) % n;
    if (Math.hypot(r.xy[q * 2] - r.xy[v * 2], r.xy[q * 2 + 1] - r.xy[v * 2 + 1]) < 0.01) continue;
    out.xy.push(r.xy[v * 2], r.xy[v * 2 + 1]); out.w.push(r.w[v]);
  }
  return out;
}
/** Triangles of a simple polygon (ears clipped one by one), as indices into it. */
function earTriangles(xy: ArrayLike<number>, n: number): number[] {
  const at = Array.from({ length: n }, (_, v) => v), out: number[] = [];
  const cross = (a: number, b: number, c: number) => (xy[b * 2] - xy[a * 2]) * (xy[c * 2 + 1] - xy[a * 2 + 1]) - (xy[b * 2 + 1] - xy[a * 2 + 1]) * (xy[c * 2] - xy[a * 2]);
  let turn = 0;
  for (let v = 1; v + 1 < n; v++) turn += cross(0, v, v + 1);
  turn = turn < 0 ? -1 : 1;
  while (at.length > 3) {
    let best = -1, most = -Infinity;
    for (let k = 0; k < at.length; k++) {
      const m = at.length, a = at[(k + m - 1) % m], b = at[k], c = at[(k + 1) % m], ear = cross(a, b, c) * turn;
      if (ear < 0 || ear <= most) continue;
      if (at.some(v => v !== a && v !== b && v !== c && cross(a, b, v) * turn > 0 && cross(b, c, v) * turn > 0 && cross(c, a, v) * turn > 0)) continue;
      best = k; most = ear;
      if (m === 4) break;
    }
    if (best < 0) best = 0;
    const m = at.length;
    out.push(at[(best + m - 1) % m], at[best], at[(best + 1) % m]);
    at.splice(best, 1);
  }
  out.push(at[0], at[1], at[2]);
  return out;
}


/** Outlines of 3 to 14 corners round a point, some deeply notched, on the export's 0.1 m grid, so that corners fall on the cuts too. */
function outlines(count: number): Ring[] {
  let seed = 7;
  const r = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => {
    const n = 3 + Math.floor(r() * 12), xy: number[] = [], w: number[] = [], star = r() < 0.4;
    for (let v = 0; v < n; v++) {
      const a = -2 * Math.PI * (v + r() * 0.5) / n, d = star ? (v % 2 ? 11 : 2 + r()) : 8 + 4 * r();
      xy.push(Math.round((400 + Math.cos(a) * d) * 10) * 0.1, Math.round((-900 + Math.sin(a) * d) * 10) * 0.1); w.push(1 + Math.floor(r() * 200));
    }
    return { xy, w };
  });
}
it('cuts and triangulates as the plain way does', () => {
  let more = 0;
  for (const [i, p] of outlines(4000).entries()) {
    const a = i * 0.7, at = ((i % 9) - 4) * 0.8, side = (x: number, y: number) => (x - 400) * Math.cos(a) + (y + 900) * Math.sin(a) - at;
    const plain = cutRing(p, side, 0);
    expect(fastCut(p, side, 0)).toEqual(plain);
    if (plain[0].length + plain[1].length > 2) more++;
    expect(fastEars(p.xy, p.w.length)).toEqual(earTriangles(p.xy, p.w.length));
  }
  expect(more).toBeGreaterThan(50);   // the long way was met too
});
it('gives all the whole outlines as it gives each', () => {
  const w: Wholes = { of: Uint32Array.of(3, 9), from: Uint32Array.of(0, 4, 9), first: Float32Array.of(1234.5, -77.7, -8000.1, 0.3),
    d: Int16Array.from({ length: 18 }, (_, j) => (j < 2 || j === 8 || j === 9 ? 0 : (j * 37) % 211 - 100)) };
  const all = wholeRings(w);
  for (const k of [0, 1]) expect(all.slice(w.from[k] * 2, w.from[k + 1] * 2)).toEqual(wholeRing(w, k));
});
