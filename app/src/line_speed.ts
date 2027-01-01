/**
 * How fast the visitor's line is, from the files the page has already had, and so which form of the two largest files to ask for
 * (reports/load_2.md). The hosted site holds today's buildings and the terrain twice: gzipped, and in the page's own entropy coder
 * (entropy.ts), a third smaller but read by the page's own code, which costs more than the smaller download saves on a fast line.
 */
import { fileVersions } from './scene_files';

/** A download: when its first and last bytes came (ms from the time origin of the page), and its bytes. */
export type Download = [from: number, to: number, bytes: number];
/** Where lineMbps reads less than this the smaller form is asked for. The reading is below a fast line's real speed, as the first files are small
 *  and each waits for its answer: with a 40 ms round trip it is 22 on a line of 25 Mbit/s, 32 to 36 on one of 50, and 34 to 53 on one of 100,
 *  lowest while the processor is busy.
 *  # heuristic: well above a slow line's reading and below a fast one's. On the reference laptop the packed form has the city whole much sooner at 25,
 *  a little sooner at 50, and later at 100 (reports/load_2.md). */
export const PACK_BELOW_MBPS = 30;
/** Fewer bytes than this say nothing about a line (a second visit has its files from the browser's store). # heuristic */
const ENOUGH_BYTES = 1 << 20;
const KEY = 'timelapse-packed';

/** The files this thread has fetched since the last call; `origin`: the page's performance.timeOrigin. */
export function downloads(origin: number): Download[] {
  if (typeof performance === 'undefined' || !performance.getEntriesByType) return [];
  const off = performance.timeOrigin - origin;
  return (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
    .filter(e => e.transferSize > 0 && e.encodedBodySize > 0 && e.responseStart > 0).map(e => [e.responseStart + off, e.responseEnd + off, e.transferSize]);
}
/** Megabits a second while anything was coming in; null where too little came to tell. */
export function lineMbps(got: Download[]): number | null {
  let bytes = 0, busy = 0, end = -Infinity;
  for (const [from, to, n] of [...got].sort((a, b) => a[0] - b[0])) {
    bytes += n;
    busy += Math.max(0, to - Math.max(from, end));
    end = Math.max(end, to);
  }
  return bytes < ENOUGH_BYTES || busy <= 0 ? null : bytes * 8e-3 / busy;
}
/** Whether to ask for the packed form of `file`. The choice is kept in the browser with the file's version, so that a second visit asks for the form
 *  the browser already holds. `ask`: `?pack=1` or `0`, to compare. */
export function choosePacked(file: string, mbps: number | null, ask: string | null): boolean {
  if (ask !== null) return ask !== '0';
  const version = String(fileVersions()[file] ?? '');
  if (mbps === null) { try { return localStorage.getItem(KEY) === `1 ${version}`; } catch { return false; } }
  const packed = mbps < PACK_BELOW_MBPS;
  try { localStorage.setItem(KEY, `${packed ? 1 : 0} ${version}`); } catch { /* private mode */ }
  return packed;
}
