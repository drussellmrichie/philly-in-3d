/**
 * The page's side of the load's preparation in a worker (prep_job.ts; reports/load_prep.md), for the edition with
 * today's city only, whose buildings are tiled once and never merged with another bundle.
 *
 * What the worker made is remembered by bundle, and the functions here with the names of those that would make it on the
 * page (tiles.ts, look/) answer from it, or make it as before. So where the worker does not start, fails, or is off
 * (`?prep=0`, to compare), everything is made on the page, when it is first asked for. The buildings' arrays are handed
 * over, not copied, and only to a worker that has said it is running; one that fails after that has them, and the page
 * loads the file again (`again`: the browser has it).
 */
import type { LayerData } from '../load';
import { seedLodSets } from './lod';
import { buildingLookArrays as lookArraysHere, surfaceArrays as surfaceArraysHere, type SurfaceArrays } from './look/materials';
import { gableRoofs as gableRoofsHere, type GableRoofs } from './look/roofs';
import { rooftops as rooftopsHere, type Rooftops } from './look/rooftops';
import { buffersOf } from './prep_buffers';
import type { Fringe, FringeJob, GroundJob, Half, HalfAnswer, HalfAsk, Prepared, PrepAnswer, PrepAsk, PrepOptions } from './prep_job';
import { seedBases } from './terrain';
import { renumbered, seedMerged, type TiledData } from './tiles';

const made = new WeakMap<LayerData, Pick<Prepared, 'surface' | 'look' | 'roofs' | 'tops'>>();
export const gableRoofs = (d: LayerData, byRule = true): GableRoofs => (byRule ? made.get(d)?.roofs : undefined) ?? gableRoofsHere(d, byRule);
export const rooftops = (d: LayerData): Rooftops => made.get(d)?.tops ?? rooftopsHere(d);
export const surfaceArrays = (d: LayerData, byRule = true): SurfaceArrays => (byRule ? made.get(d)?.surface : undefined) ?? surfaceArraysHere(d, byRule);
export function buildingLookArrays(d: LayerData): { look: Float32Array; color: Uint8Array } {
  const m = made.get(d);
  return m?.look && m.surface ? { look: m.look, color: m.surface.color } : lookArraysHere(d);
}
const fringes = new WeakMap<LayerData, Fringe>();
/** The parks' soft edge, where the worker has made it. */
export const fringeOf = (parks: LayerData): Fringe | undefined => fringes.get(parks);

/** How long the page waits for the worker to say it is running, once it has something for it. # heuristic: it starts in
 *  tens of ms; a page this slow to start one is better off without. */
const START_MS = 3000;
export const makeHalf = (): Worker => new Worker(new URL('./prep_half_worker.ts', import.meta.url), { type: 'module' });
/** The second worker, which makes the level-of-detail sets and the bases while the first makes the tones and roofs. Where it does not start or fails,
 *  the first makes them, or the page when it asks for them. */
class HalfWorker {
  readonly ready: Promise<boolean>;
  readonly done: Promise<Half | null>;
  constructor(readonly w: Worker) {
    let start: (ok: boolean) => void = () => {}, end: (h: Half | null) => void = () => {};
    this.ready = Promise.race([new Promise<boolean>(r => { start = r; }), new Promise<boolean>(r => setTimeout(() => r(false), START_MS))]);
    this.done = new Promise(r => { end = r; });
    w.onmessage = (e: MessageEvent<HalfAnswer>) => {
      if ('ready' in e.data) start(true);
      else if ('half' in e.data) end(e.data.half);
      else { console.warn(`second preparation worker: ${e.data.error}; its part is made on the page`); end(null); }
    };
    w.onerror = (e: ErrorEvent) => { console.warn(`second preparation worker failed (${e.message})`); e.preventDefault(); start(false); end(null); };
  }
  ask(m: HalfAsk, transfer: Transferable[] = []): void { this.w.postMessage(m, transfer); }
}

export class PrepWorker {
  private w: Worker | null = null;
  private readonly ready: Promise<boolean>;
  private readonly waiting = new Map<'buildings' | 'fringe', (a: PrepAnswer | null) => void>();
  /** When the worker's work was asked for and came back, ms from navigation (render/load_prep.mjs). */
  readonly times: Record<string, [asked: number, back: number]> = {};
  private half: HalfWorker | null = null;
  constructor(make: () => Worker = () => new Worker(new URL('./prep_worker.ts', import.meta.url), { type: 'module' }), half?: () => Worker) {
    if (half) try { this.half = new HalfWorker(half()); } catch { /* the first does it all */ }
    let start: (ok: boolean) => void = () => {};
    this.ready = new Promise(r => { start = r; });
    try { this.w = make(); } catch { start(false); return; }
    this.w.onmessage = (e: MessageEvent<PrepAnswer>) => {
      const a = e.data;
      if ('ready' in a) { start(true); return; }
      this.answer('error' in a ? a.of : 'fringe' in a ? 'fringe' : 'buildings', a);
    };
    this.w.onerror = (e: ErrorEvent) => {
      console.warn(`preparation worker failed (${e.message}); preparing on the page`);
      e.preventDefault();
      start(false);
      this.stop();
    };
  }
  private answer(of: 'buildings' | 'fringe', a: PrepAnswer | null): void { const f = this.waiting.get(of); this.waiting.delete(of); f?.(a); }
  /** End the worker, and its memory with it. What it still owes is made on the page. */
  stop(): void {
    this.w?.terminate();
    this.w = null;
    this.half?.w.terminate();
    this.half = null;
    for (const of of [...this.waiting.keys()]) this.answer(of, null);
  }
  private async ask(of: 'buildings' | 'fringe', m: PrepAsk, transfer: Transferable[]): Promise<PrepAnswer | null | 'kept'> {
    const up = await Promise.race([this.ready, new Promise<boolean>(r => setTimeout(() => r(false), START_MS))]);
    if (!up || !this.w) return 'kept';
    const w = this.w, asked = performance.now();
    const a = await new Promise<PrepAnswer | null>(r => { this.waiting.set(of, r); w.postMessage(m, transfer); });
    this.times[of] = [asked, performance.now()];
    if (a && 'error' in a) { console.warn(`preparation worker: ${a.error}; preparing the ${of} on the page`); return null; }
    return a;
  }
  /** The parks' soft edge, to be found by fringeOf. */
  async fringe(parks: LayerData, job: FringeJob): Promise<void> {
    const a = await this.ask('fringe', { fringe: job }, []);
    if (a && a !== 'kept' && 'fringe' in a) fringes.set(parks, a.fringe);
  }
  /** The ground, for the buildings' bases (terrain.ts ringBases): a copy of its packed grid, if the worker is still at them; null: there is none. */
  async ground(job: GroundJob | null): Promise<void> {
    if (!(await this.ready) || !this.w) return;
    const tell = (ground: GroundJob | null) => { this.half?.ask({ ground }); this.w?.postMessage({ ground } satisfies PrepAsk); };
    if (!job?.t.pack) { tell(null); return; }
    const { t, exag } = job;
    const { x0, y0, nx, ny, cell_m, pack } = t;
    tell({ t: { x0, y0, nx, ny, cell_m, rg: null, pack }, exag });
  }
  /** Bundle `b` tiled, with all that is made from it remembered; `b` is spent. The last the worker is asked: it ends.
   *  `awaitGround`: `ground` is sure to be called, and the worker waits for it to work out the buildings' bases. */
  async buildings(b: LayerData, options: PrepOptions, again: () => Promise<LayerData>, awaitGround = false): Promise<LayerData> {
    const { meta } = b;
    // the second worker's bases are sure to come only where the ground is
    const second = awaitGround && await this.half?.ready ? this.half : null, line = second ? new MessageChannel() : null;
    if (line) second!.ask({ from: line.port2 }, [line.port2]);
    const a = await this.ask('buildings', { buildings: b, options, awaitGround, half: line?.port1 }, [...buffersOf(b.arrays), ...(line ? [line.port1] : [])]);
    const half = a && a !== 'kept' && 'buildings' in a && second ? await second.done : null;
    if (half) this.times.half = [this.times.buildings[0], performance.now()];
    this.stop();
    if (a === 'kept') return b;                              // never handed over
    if (!a || !('buildings' in a)) return again();
    return takePrepared({ ...a.buildings, ...half }, meta);
  }
}

/** The tiled bundle the worker made, with the page's meta, and what was made from it remembered. */
export function takePrepared(p: Prepared, meta: LayerData['meta']): TiledData {
  const t: TiledData = { count: p.count, arrays: p.arrays, meta: { ...(p.moved ? renumbered(meta, p.moved) : meta), ...(p.wholes ? { wholes: p.wholes, replaces: p.replaces } : {}) }, tiles: p.tiles, live: p.live, moved: p.moved };
  if (p.sets) seedLodSets(t, p.sets);
  if (p.bases) seedBases(t, p.bases);
  if (p.roofs && p.tops && p.both) seedMerged(p.roofs, p.tops, p.both);
  made.set(t, { surface: p.surface, look: p.look, roofs: p.roofs, tops: p.tops });
  return t;
}
