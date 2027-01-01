/**
 * The shader warm-up in a worker (scene/warm_shaders.ts): its own WebGL 2 context on an OffscreenCanvas, so the polls
 * that find a program done, and let the browser keep it, run while the page's thread is held by a long frame.
 *
 * In: { url, cap, rest } to start, then { release: true } after the page's first frame. Out: WarmProgress, each change.
 */
import { runWarm, type WarmProgress } from './warm_core';
import type { WarmList } from './warm_list';

let release = () => {};
const released = new Promise<void>(r => { release = r; });

self.onmessage = async (e: MessageEvent<{ url?: string; cap?: number; restCap?: number; rest?: 'frame' | 'done'; release?: boolean }>) => {
  if (e.data.release) { release(); return; }
  const post = (p: WarmProgress) => (self as unknown as Worker).postMessage(p);
  let gl: WebGL2RenderingContext | null = null;
  try { gl = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext | null : null; } catch { gl = null; }
  if (!gl) { post({ state: 'skipped', reason: 'no WebGL2 in a worker', n: 0, done: 0, failed: 0, prefix: 0, load: 0, kicked: NaN, end: NaN }); return; }
  let list: WarmList;
  try { list = await (await fetch(e.data.url!)).json() as WarmList; } catch (err) {
    post({ state: 'failed', reason: String(err), n: 0, done: 0, failed: 0, prefix: 0, load: 0, kicked: NaN, end: NaN }); return;
  }
  await runWarm(gl, list, { released, rest: e.data.rest ?? 'frame', cap: e.data.cap ?? 0, restCap: e.data.restCap ?? 0 }, post);
};
