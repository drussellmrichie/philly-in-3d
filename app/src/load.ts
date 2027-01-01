/**
 * Loader for the flat typed-array scene bundle written by pipeline/binio.py. The binaries are fetched and decoded in a
 * worker (load_worker.ts), so their bodies, gunzip, and decode do not take frames from the page (reports/worker_fetch.md);
 * where a worker cannot start, or with `?loadworker=0` (to compare), on the page's thread, by the same functions
 * (load_decode.ts).
 */
import type { Download } from './line_speed';
import { decodeArrays, formatProblem, type LayerData, type LayerManifest, type LoadAnswer, type LoadAsk, type LoadReady, type LoadVersions } from './load_decode';
import { askFile, fileVersions, sceneUrl, type AskOptions } from './scene_files';

export { decodeArray, deltaVarint, gunzip, joinBuffers, SCENE_FORMAT } from './load_decode';
export type { ArraySpec, LayerData, LayerManifest, TypedArray } from './load_decode';

export async function loadLayer(base: string, name: string, how?: AskOptions): Promise<LayerData> {
  return viaWorker({ name, how }, async () => {
    const m = await loadJson<LayerManifest>(base, name, how), bad = formatProblem(m, name);
    if (bad) throw new Error(bad);
    return onPage(base, m, undefined, how);
  }, base);
}

/** A layer whose JSON is already in hand: every binary is asked for before this returns, so the requests go out even
 *  if the page is busy afterwards (main.ts asks for today's buildings this way just before its first frame). `packed`: its
 *  one packed file, where it has one (line_speed.ts chooses). */
export async function loadLayerFrom(base: string, manifest: LayerManifest, packed = false): Promise<LayerData> {
  const pack = packed ? manifest.packed : undefined, first = Object.values(manifest.arrays)[0];
  const bad = formatProblem(manifest, (first?.file ?? first?.parts?.[0] ?? '?').split('.')[0]);
  if (bad) throw new Error(bad);
  return viaWorker({ specs: manifest.arrays, packed: pack }, () => onPage(base, manifest, pack), base, manifest);
}

export async function loadJson<T>(base: string, name: string, how?: AskOptions): Promise<T> {
  return (await askFile(sceneUrl(base, `${name}.json`), how)).json();
}

async function onPage(base: string, manifest: LayerManifest, pack?: LayerManifest['packed'], how?: AskOptions): Promise<LayerData> {
  return { count: manifest.count, arrays: await decodeArrays(base, manifest.arrays, pack, how), meta: manifest.meta };
}

// ---- the worker: one for the page, made on the first ask, kept for later asks ----

interface Waiting { resolve: (d: LayerData) => void; reject: (e: unknown) => void; here: () => Promise<LayerData>; manifest?: LayerManifest }
let worker: Worker | null | undefined;   // undefined: not made yet; null: none (off, not available, or failed)
let nextId = 1;
const waiting = new Map<number, Waiting>();
/** What the worker has downloaded (line_speed.ts). */
export const workerDownloads: Download[] = [];

/** Whether the binaries load in a worker: off with `?loadworker=0`, and where the page has no workers. */
export function loadWorkerOn(): boolean {
  if (typeof Worker === 'undefined' || typeof location === 'undefined') return false;
  return new URLSearchParams(location.search).get('loadworker') !== '0';
}

/** How long the worker may take to say it is running before the page does without it. # heuristic: it starts in tens of ms once its script is here,
 *  and that is 15 KB; without this limit a script that never came would hold every file of the map. */
const START_MS = 10000;

function theWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (!loadWorkerOn()) return null;
  let w: Worker;
  try { w = new Worker(new URL('./load_worker.ts', import.meta.url), { type: 'module' }); } catch { return null; }
  let up = false;
  w.onmessage = (e: MessageEvent<LoadAnswer | LoadReady>) => {
    if ('ready' in e.data) { up = true; return; }
    const a = e.data, p = waiting.get(a.id);
    if (!p) return;
    waiting.delete(a.id);
    if (a.got) workerDownloads.push(...a.got);
    if (a.error !== undefined) p.reject(new Error(a.error));
    else p.resolve({ count: p.manifest?.count ?? a.count as number, arrays: a.arrays!, meta: p.manifest?.meta ?? a.meta ?? {} });
  };
  // the worker did not start (or died): what it was asked for, and everything after, loads on the page
  const without = (why: string) => {
    if (worker !== w) return;
    console.warn(`load worker failed (${why}); loading on the page`);
    w.terminate();
    worker = null;
    const left = [...waiting.values()];
    waiting.clear();
    for (const p of left) p.here().then(p.resolve, p.reject);
  };
  w.onerror = (e: ErrorEvent) => { e.preventDefault(); without(e.message); };
  // looked at a task later, so that what the worker said while the page was busy is read first
  setTimeout(() => setTimeout(() => { if (!up) without('it did not start'); }, 100), START_MS);
  w.postMessage({ versions: fileVersions(), origin: performance.timeOrigin } satisfies LoadVersions);   // before any ask
  worker = w;
  return w;
}

function viaWorker(ask: Omit<LoadAsk, 'id' | 'base'>, here: () => Promise<LayerData>, base: string, manifest?: LayerManifest): Promise<LayerData> {
  const w = theWorker();
  if (!w) return here();
  const id = nextId++;
  // the worker's own URL is its script's, so the base goes to it absolute
  const abs = new URL(`${base}/`, location.href).href.replace(/\/$/, '');
  return new Promise<LayerData>((resolve, reject) => {
    waiting.set(id, { resolve, reject, here, manifest });
    w.postMessage({ ...ask, id, base: abs } satisfies LoadAsk);
  });
}
