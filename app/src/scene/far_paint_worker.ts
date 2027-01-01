/**
 * The far band's paint (scene/far_paint.ts), off the page's thread: one unit's outlines rasterized into a grid of
 * texels, each holding two of the buildings whose outline covers its centre (the polygon index + 1, 0 for none): the
 * first in the unit's order and the last. A unit's polygons are ordered by the year they appear (scene/lod.ts), so the
 * pair is the earliest and the latest building there. A building whose outline covers no texel centre takes the texel
 * of its vertices' mean as the latest there, so every building has a texel of its own unless a later one takes it.
 */
export interface PaintJob {
  key: number;
  /** Texels per side. */
  n: number;
  /** The grid's corner (scene metres) and a texel's side (m). */
  x0: number; y0: number; m: number;
  /** The unit's polygons: vertex starts from 0 (count + 1 entries), and XY per vertex. */
  startIndices: Uint32Array;
  positions: Float32Array;
  /** Added to a polygon's index in the unit to give the value stored (its index in the set, + 1). */
  first: number;
}
export interface PaintResult { key: number; ids: Uint32Array }

export function rasterize(job: PaintJob): Uint32Array {
  const { n, x0, y0, m, startIndices: si, positions: pos, first } = job;
  const out = new Uint32Array(n * n * 2);
  const set = (r: number, c: number, v: number) => {
    const i = (r * n + c) * 2;
    if (out[i] === 0) out[i] = v;
    out[i + 1] = v;
  };
  const xs: number[] = [];
  const count = si.length - 1;
  for (let p = 0; p < count; p++) {
    const v0 = si[p], v1 = si[p + 1], id = first + p + 1;
    if (v1 - v0 < 3) continue;
    let ymin = Infinity, ymax = -Infinity, sx = 0, sy = 0;
    for (let v = v0; v < v1; v++) {
      const y = pos[v * 2 + 1];
      if (y < ymin) ymin = y; if (y > ymax) ymax = y;
      sx += pos[v * 2]; sy += y;
    }
    const r0 = Math.max(0, Math.ceil((ymin - y0) / m - 0.5)), r1 = Math.min(n - 1, Math.floor((ymax - y0) / m - 0.5));
    let any = false;
    for (let r = r0; r <= r1; r++) {
      const yc = y0 + (r + 0.5) * m;
      xs.length = 0;
      // the ring's edges, closing it whether or not its last vertex repeats its first
      for (let v = v0; v < v1; v++) {
        const w = v + 1 < v1 ? v + 1 : v0;
        const ya = pos[v * 2 + 1], yb = pos[w * 2 + 1];
        if ((ya <= yc) !== (yb <= yc)) {
          const xa = pos[v * 2], xb = pos[w * 2];
          xs.push(xa + ((yc - ya) * (xb - xa)) / (yb - ya));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil((xs[k] - x0) / m - 0.5)), c1 = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / m - 0.5));
        for (let c = c0; c <= c1; c++) { set(r, c, id); any = true; }
      }
    }
    if (!any) {
      const k = v1 - v0, c = Math.floor((sx / k - x0) / m), r = Math.floor((sy / k - y0) / m);
      if (c >= 0 && c < n && r >= 0 && r < n) set(r, c, id);
    }
  }
  return out;
}

// as a worker: one job per message, the result's buffer handed back
const scope = globalThis as unknown as { onmessage: ((e: MessageEvent<PaintJob>) => void) | null; postMessage(m: unknown, t: Transferable[]): void; document?: unknown };
if (typeof scope.document === 'undefined' && typeof (globalThis as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !== 'undefined') {
  scope.onmessage = e => {
    const ids = rasterize(e.data);
    scope.postMessage({ key: e.data.key, ids } satisfies PaintResult, [ids.buffer]);
  };
}
