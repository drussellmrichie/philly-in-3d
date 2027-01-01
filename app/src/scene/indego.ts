/**
 * Today's Indego bike share stations (pipeline/indego.py, indego.json; docs/indego.md). Where a station is, its docks, and
 * whether it has a kiosk are Indego's data; where its row stands is read off the City's 2025 aerials, or by rule where they
 * do not show it; its form and which docks hold a bike are by rule, so the layer goes with the illustrative switch (DESIGN.md 2 rule 8), as park furniture does.
 *
 * Drawn by the street props' instancing (streetsLayer.ts): a dock is a length of plate with its post, so a row lies on
 * the ground dock by dock; a bike is a share bike near the eye and a 20-triangle stand-in past BIKE_NEAR_M; nothing is
 * drawn past INDEGO_M. The eye is taken to the nearest STEP_M, so the arrays are made again only when the camera has
 * moved that far (the data identity rule, DESIGN.md 14.1).
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { askFile, sceneUrl } from '../scene_files';
import { HazeExtension } from './look/uniforms';
import { addProps, PROP_SHADOW, type Arrays } from './park_furniture';
import { StreetEntourageLayer, type StreetMode } from './streetsLayer';
import { Builder, type Mesh, type RGB } from './streetsMeshes';

/** How far from the eye stations are drawn, and full bikes (m): a bike is about 3 px long at the first at 1080p, 9 at the
 *  second. # heuristic */
export const INDEGO_M = 700;
export const BIKE_NEAR_M = 220;
const STEP_M = 60;
/** Indego's blue and the plate's grey, as the Passyunk, Reed, and 10th project draws them. # heuristic, by eye */
const BLUE: RGB = [44, 95, 158], PLATE: RGB = [111, 116, 120], CAP: RGB = [217, 221, 224], TYRE: RGB = [38, 39, 41], METAL: RGB = [141, 145, 150];
const FACE: RGB = [233, 238, 242], FAR_WHEEL: RGB = [84, 86, 88];

/** One row of the file (a station split by a gap has more than one): station id, the row's middle (scene metres), heading
 *  along it (the riders' side at its left), docks, rows, how many docks stand before the kiosk (-1: none), start year,
 *  and the docks left out where a tree stands in the row, if any. */
export type Station = [number, number, number, number, number, number, number, number, number[]?];
export interface IndegoData { pitch_m: number; depth_m: number; kiosk_m: number; bike_share: number; stations: Station[] }

/** The bundle's stations, or undefined where it has none. */
export async function loadIndego(base: string): Promise<IndegoData | undefined> {
  try { return await (await askFile(sceneUrl(base, 'indego.json'))).json(); } catch (e) { console.warn('Indego stations: none in this scene bundle', e); return undefined; }
}

/** A number in [0, 1) from a station and a dock, the same in every render. */
const h01 = (a: number, b: number) => { let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 1, 0xc2b2ae35); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); return ((h ^ (h >>> 13)) >>> 0) / 4294967296; };

export interface Piece { x: number; y: number; heading: number }
/** A station's docks, the bikes in them, and its kiosk. A bike's heading is its front's, into the post. */
export function pieces(d: IndegoData, s: Station): { docks: Piece[]; bikes: Piece[]; kiosk: Piece | null; plates: Piece[] } {
  const [id, x, y, heading, n, rows, before, , skip] = s, hasKiosk = before >= 0;
  const c = Math.cos(heading), sn = Math.sin(heading);
  const at = (u: number, v: number, turn: number): Piece => ({ x: x + u * c - v * sn, y: y + u * sn + v * c, heading: heading + turn });
  const perRow = Math.ceil(n / rows), k = hasKiosk ? d.kiosk_m : 0, L = perRow * d.pitch_m + k;
  const docks: Piece[] = [], bikes: Piece[] = [];
  for (let i = 0; i < n; i++) {
    if (skip?.includes(i)) continue;
    const r = Math.floor(i / perRow), j = i % perRow, u = -L / 2 + (j >= before ? k : 0) + (j + 0.5) * d.pitch_m;
    // one row: fronts to the right, away from the riders' side; two: fronts together in the middle
    const back = r === 1, v = rows === 2 ? (back ? -1 : 1) * d.depth_m / 2 : 0;
    const p = at(u, v, back ? Math.PI / 2 : -Math.PI / 2);
    docks.push(p);
    if (h01(id, i + Math.round(x)) < d.bike_share) bikes.push(p);
  }
  const u = -L / 2 + before * d.pitch_m + k / 2;
  return { docks, bikes, kiosk: hasKiosk ? at(u, 0, Math.PI / 2) : null,
    plates: !hasKiosk ? [] : (rows === 2 ? [-d.depth_m / 2, d.depth_m / 2] : [0]).map(v => at(u, v, Math.PI / 2)) };
}

// --- the meshes: x forward (a bike's front), y left, z up, in metres, on the ground ------------------------------------

/** A dock: its length of plate, and the post a bike's front wheel locks into, with a pale cap. */
export function dockMesh(pitch: number, depth: number): Mesh {
  const b = new Builder();
  b.box(0, 0, 0, depth, pitch, 0.07, PLATE);
  b.box(depth / 2 - 0.16, 0, 0.07, 0.16, 0.14, 0.84, BLUE, null);
  b.box(depth / 2 - 0.16, 0, 0.84, 0.18, 0.16, 0.92, CAP);
  return b.done();
}

/** A share bike: a low step-through frame in the system's blue, guards over the wheels, a basket, a saddle, and bars. */
export function shareBike(): Mesh {
  const b = new Builder(), r = 0.32, w = 0.52, z = r + 0.07;
  for (const s of [-1, 1]) b.hoop(s * w, 0, z, r, 0.05, 0.06, TYRE, 9);
  b.box(-w, 0, z + r - 0.02, 0.5, 0.1, z + r + 0.05, BLUE);                 // the rear guard
  b.rod([-w, 0, z], [0, 0, z - 0.03], 0.06, BLUE);
  b.rod([0, 0, z - 0.03], [w - 0.14, 0, 0.84], 0.09, BLUE);                  // the step-through tube
  b.rod([-0.04, 0, z - 0.03], [-0.2, 0, 0.92], 0.06, BLUE);
  b.rod([w - 0.18, 0, 1.06], [w, 0, z], 0.05, BLUE);
  b.box(-0.22, 0, 0.94, 0.26, 0.16, 1.0, TYRE);
  b.rod([w - 0.2, -0.28, 1.08], [w - 0.2, 0.28, 1.08], 0.04, METAL);
  b.box(w + 0.04, 0, 0.8, 0.26, 0.32, 1.02, METAL);
  return b.done();
}

/** The same bike from farther off: its wheels as one low strip and its frame as another. */
export function farBike(): Mesh {
  const b = new Builder();
  b.box(0, 0, 0.07, 1.6, 0.05, 0.6, FAR_WHEEL);
  b.box(0, 0, 0.45, 1.2, 0.12, 0.98, BLUE);
  return b.done();
}

/** The length of plate under the kiosk, one for each row. */
export function plateMesh(width: number, depth: number): Mesh {
  const b = new Builder();
  b.box(0, 0, 0, depth, width, 0.07, PLATE);
  return b.done();
}

/** The pay kiosk: a blue post with a pale map panel on the riders' side. */
export function kioskMesh(): Mesh {
  const b = new Builder();
  b.box(0, 0, 0.07, 0.3, 0.6, 1.9, BLUE);
  b.box(0.16, 0, 0.95, 0.03, 0.5, 1.75, FACE);
  return b.done();
}

/** Instances of one mesh; the colours are the mesh's own. */
function instances(p: Piece[]): Arrays {
  const n = p.length, pos = new Float32Array(n * 3), head = new Float32Array(n);
  p.forEach((q, j) => { pos.set([q.x, q.y, 0], 3 * j); head[j] = q.heading; });
  return { length: n, attributes: {
    instancePositions: { value: pos, size: 3 }, instanceHeadings: { value: head, size: 1 }, instanceScales: { value: new Float32Array(n * 3).fill(1), size: 3 },
    instanceColors: { value: new Uint8Array(n * 4).fill(255), size: 4, normalized: true }, instanceColors2: { value: new Uint8Array(n * 4).fill(255), size: 4, normalized: true },
    instanceShade: { value: new Float32Array(n), size: 1 },
  } };
}

type Part = 'dock' | 'bike' | 'farbike' | 'kiosk' | 'plate';
let kept: { d: IndegoData; key: string; data: Record<Part, Arrays> } | undefined;
let meshes: { d: IndegoData; of: Record<Part, Mesh> } | undefined;
const haze = new HazeExtension(), hazeAlpha = new HazeExtension({ alpha: true });
/** What the last frame drew, for the timing scripts. */
export const indegoFrame = { stations: 0, docks: 0, triangles: 0 };

/** The layers with the stations near the eye. */
export function withIndego(layers: Layer[], d: IndegoData | undefined, opt: { year: number; look: boolean; illustrative: boolean; origin: [number, number]; eye: [number, number, number]; shadows: number }): Layer[] {
  indegoFrame.stations = indegoFrame.docks = indegoFrame.triangles = 0;
  if (!d || !opt.look || !opt.illustrative || opt.eye[2] >= INDEGO_M) return layers;
  const [x, y] = [0, 1].map(i => Math.round(opt.eye[i] / STEP_M) * STEP_M), up = Math.round(opt.eye[2] / STEP_M) * STEP_M;
  const far = (s: Station) => Math.hypot(s[1] - x, s[2] - y, up);
  const open = d.stations.reduce((n, s) => n + (s[7] <= opt.year ? 1 : 0), 0), key = `${x},${y},${up},${open}`;
  if (!kept || kept.d !== d || kept.key !== key) {
    const got: Record<Part, Piece[]> = { dock: [], bike: [], farbike: [], kiosk: [], plate: [] };
    for (const s of d.stations) {
      const r = far(s);
      if (r >= INDEGO_M || s[7] > opt.year) continue;
      const p = pieces(d, s);
      got.dock.push(...p.docks); got[r < BIKE_NEAR_M ? 'bike' : 'farbike'].push(...p.bikes);
      if (p.kiosk) got.kiosk.push(p.kiosk);
      got.plate.push(...p.plates);
    }
    kept = { d, key, data: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, instances(v)])) as Record<Part, Arrays> };
  }
  if (meshes?.d !== d) meshes = { d, of: { dock: dockMesh(d.pitch_m, d.depth_m), bike: shareBike(), farbike: farBike(), kiosk: kioskMesh(), plate: plateMesh(d.kiosk_m, d.depth_m) } };
  const solids: Layer[] = [], shadows: Layer[] = [];
  for (const part of Object.keys(kept.data) as Part[]) {
    const data = kept.data[part], mesh = meshes.of[part];
    if (!data.length) continue;
    indegoFrame.triangles += data.length * mesh.count / 3;
    const mk = (id: string, mode: StreetMode, rest: object) => new StreetEntourageLayer({ id, data, mode, mesh, foot: [1, 1], blob: 0, pickable: false,
      coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], ...rest } as never);
    // the id is in the terrain step's solid class (terrain.ts SOLID), so each stands on the drawn ground
    solids.push(mk(`street-indego-${part}-solid`, 'solid', { extensions: [haze], parameters: { cullMode: 'none' } }));
    if (opt.shadows > 0.01 && (part === 'bike' || part === 'kiosk')) shadows.push(mk(`street-indego-${part}-shadow`, 'shadow', { extensions: [hazeAlpha], opacity: 1, parameters: PROP_SHADOW }));
  }
  indegoFrame.docks = kept.data.dock.length;
  return addProps(layers, solids, shadows);
}
