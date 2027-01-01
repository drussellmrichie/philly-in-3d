/**
 * Shader warm-up (DESIGN.md 14): start compiling and linking every shader program the page will need as soon as the
 * page starts, in the background, while the scene downloads.
 *
 * Built one at a time, the programs take most of the load (reports/jitter.md, "Shader warm-up"). luma.gl links each
 * program and at once reads its status and layout, which waits for the link, so the page builds them in a row even
 * where the browser offers KHR_parallel_shader_compile. Here the same programs are started on a context of their own,
 * with that extension, and never waited on: the warm-up only polls whether each is done.
 * When luma.gl later links the same sources, the browser's GPU process finds them in its program cache and the link
 * takes a few ms instead of 100 to 1,200 ms (render/shader_cache_probe.mjs measures that on its own).
 *
 * The context and its polls live in a worker (warm_worker.ts) where the browser gives a worker WebGL 2 on an
 * OffscreenCanvas, else on the page. A program is kept in the cache only once its finished link has been read, and on
 * the page those reads waited behind the page's own long frames: a program done at 5 s was not read until the frame
 * that needed it, which then linked it again itself (reports/load_stalls.md). The page asks `loadWarm` whether the
 * load's programs are all done before it makes the layers that use them (main.ts).
 *
 * The list of programs is captured from the page itself by `node render/warm_shaders.mjs`, which writes
 * warm_shaders.json (re-run it after any change to a layer's shaders; `--check` says whether the list is stale). A
 * stale list costs only the background work: a program not on it is linked as before, and one on it that the page no
 * longer uses is built and thrown away. Nothing drawn depends on the warm-up. It is off in render mode, and with
 * `?warmshaders=0`.
 *
 * A program's sources depend on the visitor's GPU only through luma.gl's platform defines (`#define AMD_GPU` and so
 * on), so the captured block is swapped for the visitor's. The cache key also covers the context's extensions, so the
 * warm context asks for the same extensions the page's context does, in the same order.
 */
import listUrl from './warm_shaders.json?url';
import { runWarm, type WarmProgress } from './warm_core';
import type { WarmList } from './warm_list';

/** The first paint's programs linking at once (0: all; `# heuristic`, reports/jitter.md "Shader warm-up": 4 at a time
 *  gave about the same first frame and a longer longest frame). */
export const WARM_CAP = 0;
/** # heuristic: the rest, which compile while the page draws, at most this many at once. All at once kept the GPU
 *  process busy for seconds, and any call of the page's that waits on it (a texture format check's getError) waited
 *  that long too (reports/load_stalls.md). `?warmrestcap=<n>` to try others, 0 for all at once. */
export const WARM_REST_CAP = 4;

export interface WarmStats {
  state: 'off' | 'skipped' | 'running' | 'done' | 'failed';
  reason?: string;
  /** where the warm-up runs: its worker, or the page */
  mode?: 'worker' | 'page';
  gpu?: string;
  /** programs started, finished, and failed to link */
  n: number;
  done: number;
  failed: number;
  /** the list's first programs done, in its order, and how many of them the load links */
  prefix: number;
  load: number;
  /** ms from navigation: started, the last link issued, all done */
  start: number;
  kicked: number;
  end: number;
  /** the page calls this once its first frame is drawn: the rest of the list may start (see warmShaders) */
  release: () => void;
  /** resolves once the load's programs are done, or the warm-up has stopped or never ran */
  loadWarm: Promise<void>;
}

/** Whether the page warms its shaders in this browser: not in WebKit (Safari, and every browser on an iPhone), where
 *  starting the programs together in the page's first second often ended the page (reports/webkit.md). `asked`: `?warmshaders=`, '1' or '0', to have it either way. */
export function warmsHere(vendor: string, asked: string | null): boolean {
  return asked === '1' || (asked !== '0' && !/^Apple/.test(vendor));
}

/** Stats for a page with no warm-up. */
export function warmOff(): WarmStats {
  return { state: 'off', n: 0, done: 0, failed: 0, prefix: 0, load: 0, start: NaN, kicked: NaN, end: NaN, release: () => {}, loadWarm: Promise.resolve() };
}

/** Starts the warm-up and returns its stats, which it fills in as it goes. Never throws, never blocks.
 *
 * Two phases. The programs of the first paint (the list's `first`) start at once (`cap` at a time if `cap` > 0). The
 * rest start when the page calls `release()` after its first frame (`rest` 'frame'), or with the first paint's (`rest`
 * 'done'). Started all together, the whole list would hold up the page's own setup in the GPU process and its first
 * frame would come about a second later. `worker` false runs it on the page, as before the worker (for comparing). */
export function warmShaders({ cap = WARM_CAP, restCap = WARM_REST_CAP, rest = 'frame' as 'frame' | 'done', url = listUrl, worker = true } = {}): WarmStats {
  let releaseNow = () => {};
  const released = new Promise<void>(r => { releaseNow = r; });
  let loadDone = () => {};
  const S: WarmStats = { ...warmOff(), state: 'running', start: performance.now(),
    loadWarm: new Promise<void>(r => { loadDone = r; }), release: () => releaseNow() };
  const page = (epoch: number) => epoch - performance.timeOrigin;
  const take = (p: WarmProgress) => {
    S.state = p.state; if (p.reason) S.reason = p.reason; if (p.gpu) S.gpu = p.gpu;
    S.n = p.n; S.done = p.done; S.failed = p.failed; S.prefix = p.prefix; S.load = p.load;
    S.kicked = page(p.kicked); S.end = page(p.end);
    if (p.state !== 'running' || (p.n > 0 && p.prefix >= p.load)) loadDone();
  };
  const onPage = () => {
    S.mode = 'page';
    S.state = 'running';
    void (async () => {
      const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
      const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
      const list = await (await fetch(url)).json() as WarmList;
      await runWarm(gl, list, { released, rest, cap, restCap }, take);
    })().catch(err => take({ state: 'failed', reason: String(err), n: 0, done: 0, failed: 0, prefix: 0, load: 0, kicked: NaN, end: Date.now() }));
  };
  if (!worker || typeof Worker === 'undefined') { onPage(); return S; }
  S.mode = 'worker';
  let w: Worker;
  try { w = new Worker(new URL('./warm_worker.ts', import.meta.url), { type: 'module' }); } catch { onPage(); return S; }
  w.onmessage = (e: MessageEvent<WarmProgress>) => {
    // no WebGL 2 in a worker (an older browser): on the page instead
    if (e.data.state === 'skipped' && /worker/.test(e.data.reason ?? '')) { w.terminate(); onPage(); return; }
    take(e.data);
    if (e.data.state !== 'running') w.terminate();
  };
  w.onerror = () => { w.terminate(); if (S.mode === 'worker' && S.done === 0) onPage(); };
  w.postMessage({ url: new URL(url, location.href).href, cap, restCap, rest });
  void released.then(() => w.postMessage({ release: true }));
  return S;
}
