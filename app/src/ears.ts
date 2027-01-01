/**
 * The triangles of a building's outline, as the export makes them (pipeline/geom.py ring_triangles, mapbox-earcut): ears clipped one by one
 * from a list of its corners, going on from the corner after the ear. The hosted site's packed buildings (buildings_pack.ts) are sent without
 * their triangles, which this makes again; an outline this gives other triangles for (one the clipping gets stuck on, mostly) is sent with
 * its own, so what the page draws is what the export says. The clipping follows earcut (ISC license, (c) Mapbox).
 */
let next = new Int32Array(256), prev = new Int32Array(256);

/** Clips the outline of `n` vertices from vertex `v` of `P` (XY pairs, the last vertex the first again) into `out` from `o`: indices into the
 *  outline, three a triangle. How many were written; fewer than the outline has where it gets stuck. */
export function clipEars(P: ArrayLike<number>, v: number, n: number, out: Uint16Array, o: number): number {
  if (next.length < n) { next = new Int32Array(n * 2); prev = new Int32Array(n * 2); }
  const at = v * 2, from = o, x = (i: number) => P[at + i * 2], y = (i: number) => P[at + i * 2 + 1];
  let turn = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) turn += (x(j) - x(i)) * (y(i) + y(j));
  // the list runs one way round whichever way the outline does
  const step = turn > 0 ? 1 : -1, first = turn > 0 ? 0 : n - 1;
  let ear = turn > 0 ? n - 1 : 0;
  for (let i = 0; i < n; i++) { next[i] = i + step; prev[i] = i - step; }
  next[ear] = first; prev[first] = ear;
  if (x(ear) === x(first) && y(ear) === y(first)) { const p = prev[ear]; next[p] = first; prev[first] = p; ear = first; }
  let stop = ear;
  while (prev[ear] !== next[ear]) {
    const a = prev[ear], c = next[ear];
    const ax = x(a), ay = y(a), bx = x(ear), by = y(ear), cx = x(c), cy = y(c);
    let free = (by - ay) * (cx - bx) - (bx - ax) * (cy - by) < 0;
    if (free) {
      const x0 = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx), y0 = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
      const x1 = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx), y1 = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);
      for (let p = next[c]; p !== a; p = next[p]) {
        const px = x(p), py = y(p);
        if (px >= x0 && px <= x1 && py >= y0 && py <= y1
          && (cx - px) * (ay - py) >= (ax - px) * (cy - py) && (ax - px) * (by - py) >= (bx - px) * (ay - py) && (bx - px) * (cy - py) >= (cx - px) * (by - py)) {
          const q = prev[p], r = next[p];
          if ((py - y(q)) * (x(r) - px) - (px - x(q)) * (y(r) - py) >= 0) { free = false; break; }
        }
      }
    }
    if (free) {
      out[o++] = a; out[o++] = ear; out[o++] = c;
      next[a] = c; prev[c] = a;
      ear = stop = c;
      continue;
    }
    ear = c;
    if (ear === stop) break;
  }
  return o - from;
}
