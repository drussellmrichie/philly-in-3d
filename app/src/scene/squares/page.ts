/**
 * The squares modelled from measurement (docs/design/landmarks.md, "Rittenhouse Square", "Washington Square", "Franklin Square", and "Logan Circle"), on the page near by. main.ts asks for this
 * file through index.ts once the eye is within ASK_M of one, so the first view downloads nothing of it. A square's mesh is
 * made once for each ground it stands on and drawn by the landmarks' layer; it goes off with the illustrative detail.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import type { Mesh, P2 } from '../detail/build';
import { LANDMARK_SHADER } from '../detail/landmark_shader';
import { NearModelLayer } from '../detail/layer';
import { NO_DATA, placeOf } from '../detail/near';
import { HazeExtension } from '../look/uniforms';
import { SUN_DIRECTION } from '../palette';
import { DRAW_M, distance, SQUARES, type SquareOptions } from './index';
import { franklinMesh } from './franklin';
import { loganMesh } from './logan';
import { rittenhouseMesh } from './rittenhouse';
import { washingtonMesh } from './washington';

const MESHES = { rittenhouse: rittenhouseMesh, washington: washingtonMesh, franklin: franklinMesh, logan: loganMesh }, haze = new HazeExtension(), NO_BOXES: number[][] = [], HALF_M = 125;
const made = new Map<string, { key: unknown; mesh: Mesh; base: number }>();

export function squareLayers(layers: Layer[], opt: SquareOptions): Layer[] {
  let out = layers;
  for (const q of SQUARES) {
    if (distance(q, opt) > DRAW_M) continue;
    const place = placeOf(q.place, opt.origin), [ox, oy, c, s] = place;
    let m = made.get(q.id);
    if (!m || m.key !== opt.groundKey) {
      const up = (u: number, v: number) => opt.ground(ox + u * c - v * s, oy + u * s + v * c), base = up(0, 0), [x, y, z] = SUN_DIRECTION, sun: P2 = [(x * c + y * s) / -z, (-x * s + y * c) / -z];
      made.set(q.id, m = { key: opt.groundKey, base, mesh: MESHES[q.id]((u, v) => up(u, v) - base, sun) });
    }
    if (out === layers) out = [...layers];
    out.splice(out.findIndex(l => l.id === 'landmarks') + 1 || out.length, 0, new NearModelLayer({ id: `square-${q.id}`, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0],
      pickable: false, extensions: [haze], data: NO_DATA, place, base: m.base, boxes: NO_BOXES, extra: LANDMARK_SHADER, mesh: m.mesh, visible: opt.inView([ox - HALF_M, oy - HALF_M, ox + HALF_M, oy + HALF_M], 8), parameters: { cullMode: 'back' } } as never));
  }
  return out;
}
