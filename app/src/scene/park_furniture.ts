/**
 * Furniture in today's parks (DESIGN.md 7, Parks; docs/design/network.md, Park furniture): benches, lamps, picnic tables,
 * play equipment, and statues, each where OpenStreetMap has one (pipeline/park_osm.py, park_furniture.json), drawn by the street
 * props' instancing (streetsLayer.ts). The place is data; the form is by rule and the same for every one of a kind, so
 * the layer goes with the illustrative switch (DESIGN.md 2 rule 8). A statue here is a figure on a plinth, not a likeness.
 *
 * Only what stands within FURNITURE_M of the eye is drawn. The eye is taken to the nearest FURNITURE_STEP_M, so the arrays
 * are made again only when the camera has moved that far (the data identity rule, DESIGN.md 14.1).
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { askFile, sceneUrl } from '../scene_files';
import { HazeExtension } from './look/uniforms';
import { StreetEntourageLayer, type StreetMode } from './streetsLayer';
import { KINDS, type Mesh, type RGB } from './streetsMeshes';

/** How far from the eye the furniture is drawn (m): a 1.5 m bench is about 3 px at 1080p there. # heuristic */
export const FURNITURE_M = 700;
const FURNITURE_STEP_M = 100;
/** The first and second tones of each kind (the meshes' own tones are fixed). # heuristic */
const TONES: Record<string, [RGB, RGB]> = {
  bench: [[118, 98, 76], [74, 78, 76]], lamp: [[70, 76, 74], [226, 222, 206]], picnic_table: [[138, 114, 86], [138, 114, 86]],
  play_structure: [[122, 140, 156], [176, 122, 92]], play_swing: [[122, 140, 156], [60, 62, 66]], statue: [[176, 172, 162], [98, 112, 102]],
};

/** Where a thing stands, its heading, and its length over the drawn one's where it was measured (pipeline/squares.py). */
export type Item = [number, number, number] | [number, number, number, number];
export interface FurnitureData { from: number; items: Record<string, Item[]> }

/** The bundle's furniture, or undefined where it has none. */
export async function loadFurniture(base: string): Promise<FurnitureData | undefined> {
  try { return await (await askFile(sceneUrl(base, 'park_furniture.json'))).json(); } catch (e) { console.warn('park furniture: none in this scene bundle', e); return undefined; }
}

export interface Arrays { length: number; attributes: Record<string, { value: Float32Array | Uint8Array; size: number; normalized?: boolean }> }

/** The instances of one kind within `r` of a point. */
export function near(items: Item[], tones: [RGB, RGB], x: number, y: number, r: number): Arrays {
  const k = items.filter(i => Math.hypot(i[0] - x, i[1] - y) < r), n = k.length;
  const pos = new Float32Array(n * 3), head = new Float32Array(n), scale = new Float32Array(n * 3).fill(1), a = new Uint8Array(n * 4), b = new Uint8Array(n * 4);
  k.forEach((i, j) => { pos.set([i[0], i[1], 0], 3 * j); head[j] = i[2]; scale[3 * j + 1] = i[3] ?? 1; a.set([...tones[0], 255], 4 * j); b.set([...tones[1], 255], 4 * j); });
  return { length: n, attributes: {
    instancePositions: { value: pos, size: 3 }, instanceHeadings: { value: head, size: 1 }, instanceScales: { value: scale, size: 3 },
    instanceColors: { value: a, size: 4, normalized: true }, instanceColors2: { value: b, size: 4, normalized: true }, instanceShade: { value: new Float32Array(n), size: 1 },
  } };
}

let kept: { d: FurnitureData; key: string; data: Record<string, Arrays> } | undefined;
const meshes: Record<string, Mesh> = {};
const haze = new HazeExtension(), hazeAlpha = new HazeExtension({ alpha: true });

/** The layers with the furniture near the eye: solids before the labels, shadows after the buildings' and the trees'. */
export function withFurniture(layers: Layer[], d: FurnitureData | undefined, opt: { year: number; look: boolean; illustrative: boolean; origin: [number, number]; eye: [number, number, number]; shadows: number }): Layer[] {
  if (!d || !opt.look || !opt.illustrative || opt.year < d.from || opt.eye[2] >= FURNITURE_M) return layers;
  const [x, y] = [0, 1].map(i => Math.round(opt.eye[i] / FURNITURE_STEP_M) * FURNITURE_STEP_M), key = `${x},${y}`;
  if (!kept || kept.d !== d || kept.key !== key) kept = { d, key, data: Object.fromEntries(Object.entries(d.items).filter(([k]) => KINDS[k] && TONES[k]).map(([k, v]) => [k, near(v, TONES[k], x, y, FURNITURE_M)])) };
  const solids: Layer[] = [], shadows: Layer[] = [];
  for (const [kind, data] of Object.entries(kept.data)) {
    if (!data.length) continue;
    const mk = (id: string, mode: StreetMode, rest: object) => new StreetEntourageLayer({ id, data, mode, mesh: meshes[kind] ??= KINDS[kind].mesh(), foot: KINDS[kind].foot, blob: 0, pickable: false,
      coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], ...rest } as never);
    // the id is in the terrain step's solid class (terrain.ts SOLID), so each stands on the drawn ground
    solids.push(mk(`street-park-${kind}-solid`, 'solid', { extensions: [haze], parameters: { cullMode: 'none' } }));
    if (opt.shadows > 0.01) shadows.push(mk(`street-park-${kind}-shadow`, 'shadow', { extensions: [hazeAlpha], opacity: 1, parameters: PROP_SHADOW }));
  }
  return addProps(layers, solids, shadows);
}

/** How a prop's drop shadow is drawn: once over a pixel, with the buildings' stencil rule (look/shadows.ts). */
export const PROP_SHADOW = { depthTest: true, depthCompare: 'less-equal', depthWriteEnabled: false, cullMode: 'none', stencilCompare: 'equal', stencilWriteMask: 0xff,
  stencilPassOperation: 'increment-clamp', stencilFailOperation: 'keep', stencilDepthFailOperation: 'keep' } as const;

/** The scene's layers with props put in: solids before the labels, shadows after the buildings' and the trees'. */
export function addProps(layers: Layer[], solids: Layer[], shadows: Layer[]): Layer[] {
  if (!solids.length) return layers;
  const out = [...layers];
  let after = -1;
  out.forEach((l, i) => { if (/^(shadows|landmark-shadows|tree-shadows|contact-shade)(#|$)|^street-.*-shadow$/.test(l.id)) after = i; });
  let at = out.findIndex(l => /labels$/.test(l.id.split('#')[0]));
  if (at < 0) at = out.length;
  out.splice(at, 0, ...solids);
  out.splice(after + 1, 0, ...shadows);
  return out;
}
