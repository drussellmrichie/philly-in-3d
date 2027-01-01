/**
 * The load's heaviest passes over the buildings' arrays, as one job for a worker (prep_worker.ts; the page's side is
 * prep.ts; reports/load_prep.md): the tiles (tiles.ts), the level-of-detail sets (lod.ts), and the tones, look values,
 * gable roofs, and rooftops drawn from them (look/). And the parks' soft edge (look/canopy.ts parkFringe), which the
 * first paint draws. All are functions of the arrays alone, the same ones the page would call.
 */
import './look/ground';   // before look/canopy.ts: the two import each other, and only this order starts
import type { LayerData } from '../load';
import { letGo } from '../let_go';
import { basesOf, type TerrainData } from './ground_read';
import { lodSets, type LodSet, type LodSets } from './lod';
import { parkFringe } from './look/canopy';
import { buildingLookArrays, surfaceArrays, type SurfaceArrays } from './look/materials';
import { gableRoofs, type GableRoofs } from './look/roofs';
import { rooftops, type Rooftops } from './look/rooftops';
import { buffersOf } from './prep_buffers';
import { measureRoofs } from './measured';
import { mergeGeometries, tiled, type MergedGeometry, type TiledData } from './tiles';

export interface PrepOptions {
  /** Cut the measured roofs into the outlines (scene/measured.ts). */
  measured: boolean;
  /** Side of a tile in metres. */
  size: number;
  /** Make the level-of-detail sets. */
  lod: boolean;
  /** Make the tones and look values (the page draws with its look on). */
  look: boolean;
  /** ... and the gable roofs and rooftops (illustrative detail is on). */
  roofs: boolean;
}
type SetArrays = Omit<LodSet, 'release' | 'released'>;
export interface Prepared {
  /** The tiled bundle without its meta, which the page has and renumbers itself (tiles.ts renumbered). */
  /** ... but for what the measured roofs add to it. */
  wholes?: unknown; replaces?: unknown;
  count: number; arrays: LayerData['arrays']; tiles: TiledData['tiles']; live?: Float32Array; moved?: Uint32Array;
  sets?: { low: SetArrays; tall: SetArrays; tallRing: Uint8Array };
  /** Each ring's base on the ground, where the ground was in by then (terrain.ts ringBases). */
  bases?: Float32Array;
  surface?: SurfaceArrays;
  look?: Float32Array;
  /** The roofs' own positions and colours are empty: a tiled bundle's are drawn from `both` alone (layers.ts). */
  roofs?: GableRoofs; tops?: Rooftops; both?: MergedGeometry;
}
export type Fringe = ReturnType<typeof parkFringe>;
export interface FringeJob { positions: Float32Array; starts: Uint32Array; filter: Float32Array }

/** The ground for the buildings' bases: the grid's place and size with its packed copy alone, and the vertical exaggeration. */
export interface GroundJob { t: TerrainData; exag: number }

/** `awaitGround`: the ground is on its way, and the buildings are answered once it (or word that there is none) has come. */
export type PrepJob = { buildings: LayerData; options: PrepOptions; awaitGround?: boolean;
  /** To a second worker (halfWorker), which makes the level-of-detail sets and the bases meanwhile. */ half?: MessagePort } | { fringe: FringeJob };
/** What the page asks; it asks nothing before the worker has said `ready`. The ground has no answer of its own: the buildings' answer has the
 *  bases if the ground came before it was sent. */
export type PrepAsk = PrepJob | { ground: GroundJob | null };
export type PrepAnswer = { ready: true } | { buildings: Prepared } | { fringe: Fringe } | { error: string; of: 'buildings' | 'fringe' };

/** The part of the buildings' job that needs only the tiled outlines, for a second worker: what it is given, and what it makes. */
export type HalfJob = Pick<TiledData, 'count' | 'arrays' | 'tiles' | 'live'> & { wholes: unknown; lod: boolean };
export interface Half { sets?: Prepared['sets']; bases?: Float32Array }
export type HalfAsk = { ground: GroundJob | null } | { from: MessagePort };
export type HalfAnswer = { ready: true } | { half: Half } | { error: string };
const setsOf = (t: TiledData): Prepared['sets'] => {
  const bare = ({ release: _r, released: _d, ...s }: LodSet): SetArrays => s, s: LodSets = lodSets(t);
  return { low: bare(s.low), tall: bare(s.tall), tallRing: s.tallRing };
};
/** The second worker: the first one's outlines come on `from`, the ground from the page, and the answer goes to the page. */
export function halfWorker(post: (m: HalfAnswer, transfer: ArrayBuffer[]) => void): (a: HalfAsk) => void {
  let told: (g: GroundJob | null) => void = () => {};
  const ground = new Promise<GroundJob | null>(r => { told = r; });
  return a => {
    if ('ground' in a) { told(a.ground); return; }
    a.from.onmessage = async (e: MessageEvent<HalfJob>) => {
      try {
        const { wholes, lod, ...j } = e.data, t: TiledData = { ...j, meta: { wholes } }, half: Half = {};
        if (lod) half.sets = setsOf(t);
        const g = await ground;
        if (g) half.bases = basesOf(g.t, t, g.exag);
        post({ half }, buffersOf(half));
      } catch (err) { post({ error: err instanceof Error ? err.message : String(err) }, []); }
    };
  };
}

/** The buildings' job. The bundle's arrays are spent: each goes once it has been copied. */
export function prepareBundle(b: LayerData, o: PrepOptions, half?: MessagePort): Prepared {
  const t = tiled(measureRoofs(b, o.measured, true), o.size, true);
  const out: Prepared = { wholes: t.meta?.wholes, replaces: t.meta?.replaces, count: t.count, arrays: t.arrays, tiles: t.tiles, live: t.live, moved: t.moved };
  if (half) {   // copied, as this worker goes on reading them
    const { triangles: _t, triangleCount: _c, walls: _w, surf: _s, ...arrays } = t.arrays;
    half.postMessage({ count: t.count, arrays, tiles: t.tiles, live: t.live, wholes: t.meta?.wholes, lod: o.lod } satisfies HalfJob);
  } else if (o.lod) out.sets = setsOf(t);
  if (o.look) {
    out.surface = surfaceArrays(t);
    out.look = buildingLookArrays(t).look;
    if (o.roofs) {
      const roofs = gableRoofs(t), tops = rooftops(t);
      out.both = mergeGeometries(roofs, tops);
      for (const g of [roofs, tops]) { letGo(g.positions, g.colors); g.positions = new Float32Array(0); g.colors = new Uint8Array(0); }
      out.roofs = roofs; out.tops = tops;
    }
  }
  return out;
}

/** The worker's answer to an ask, and the buffers to transfer with it. */
export function answerPrep(a: PrepJob): { msg: PrepAnswer; transfer: ArrayBuffer[] } {
  try {
    const msg: PrepAnswer = 'fringe' in a ? { fringe: parkFringe(a.fringe.positions, a.fringe.starts, a.fringe.filter) }
      : { buildings: prepareBundle(a.buildings, a.options, a.half) };
    return { msg, transfer: buffersOf(msg) };
  } catch (e) {
    return { msg: { error: e instanceof Error ? e.message : String(e), of: 'fringe' in a ? 'fringe' : 'buildings' }, transfer: [] };
  }
}

/** The worker itself: `post` its answers. The buildings are answered a task after they are made, so that ground that came meanwhile is read first. */
export function prepWorker(post: (m: PrepAnswer, transfer: ArrayBuffer[]) => void): (a: PrepAsk) => Promise<void> {
  let ground: GroundJob | null = null, told: () => void = () => {};
  const known = new Promise<void>(r => { told = r; });
  return async a => {
    if ('ground' in a) { ground = a.ground; told(); return; }
    const { msg, transfer } = answerPrep(a);
    if ('buildings' in msg && !('half' in a && a.half)) {
      await ('awaitGround' in a && a.awaitGround ? known : new Promise(r => setTimeout(r, 0)));
      const g = ground as GroundJob | null, { count, arrays } = msg.buildings;
      try {
        if (g) transfer.push((msg.buildings.bases = basesOf(g.t, { count, arrays, meta: {} }, g.exag)).buffer as ArrayBuffer);
      } catch (e) { console.warn(`preparation worker: no bases (${e instanceof Error ? e.message : String(e)}); they are made on the page`); }
    }
    post(msg, transfer);
  };
}
