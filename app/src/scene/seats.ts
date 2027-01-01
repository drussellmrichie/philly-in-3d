/**
 * Rows of seats and aisles on the stadiums' stands (pipeline/stadium_seats.py; DESIGN.md section 2 rule 8; docs/design/landmarks.md):
 * illustrative detail. Each line lies flat on the drawn part under it: `height` is that part's, `ring` its polygon in the
 * buildings layer, whose base on the ground the line takes (terrain.ts addSeatBases). The layer is drawn only while
 * the camera is close enough to see rows apart and a stadium is in view; elsewhere it is hidden (layers.ts keepAlive), and a
 * render makes it only at its first stadium.
 */
import { PathLayer } from '@deck.gl/layers';
import type { Layer, LayerExtension } from '@deck.gl/core';
import type { LayerData } from '../load';
import { SEAT_LOOK, SEATS_ZOOM } from './palette';
import { sameLayer } from './same_layers';
import type { TrafficView } from './traffic';

export interface SeatsMeta { start: number; stadiums: { name: string; bounds: [number, number, number, number] }[] }

/** How strongly the rows show, 0 to 1: by zoom, by year (from the survey's, over the scene's fade), and only with a
 *  stadium in view. */
export function seatsOpacity(meta: SeatsMeta, zoom: number, year: number, fadeYears: number, view?: Pick<TrafficView, 'bounds'>): number {
  const z = Math.max(0, Math.min(1, (zoom - SEATS_ZOOM[0]) / (SEATS_ZOOM[1] - SEATS_ZOOM[0])));
  const t = fadeYears > 0 ? Math.max(0, Math.min(1, (year - meta.start) / fadeYears)) : year >= meta.start ? 1 : 0;
  if (z * t <= 0.01) return 0;
  const b = view?.bounds;
  if (b && !meta.stadiums.some(s => s.bounds[0] <= b[2] && b[0] <= s.bounds[2] && s.bounds[1] <= b[3] && b[1] <= s.bounds[3])) return 0;
  return z * t;
}

/** Stadiums drawn by a near model with rows of its own (stadiums/kit.ts): their lines here are left clear. On the page a
 *  stadium is named once its model is in, which is then drawn from much farther off than the lines are (its page.ts). */
const covered = new Set<string>();
export const coverSeats = (names: string[]): void => names.forEach(n => covered.add(n));
/** How many are covered: the lines are made again when it changes (layers.ts). */
export const seatsCovered = (): number => covered.size;

/** The lines as a PathLayer's binary data: each vertex at its part's height, a hair above it. */
export function seatsData(d: LayerData) {
  const si = d.arrays.startIndices as Uint32Array, xy = d.arrays.positions as Float32Array;
  const h = d.arrays.height as Float32Array, aisle = d.arrays.aisle as Uint8Array, nv = si[d.count];
  const out = ((d.meta as unknown as SeatsMeta | undefined)?.stadiums ?? []).filter(s => covered.has(s.name)).map(s => s.bounds);
  const pos = new Float32Array(nv * 3), width = new Float32Array(nv), color = new Uint8Array(nv * 4);
  for (let i = 0; i < d.count; i++) {
    const look = aisle[i] ? SEAT_LOOK.aisle : SEAT_LOOK.row, x = xy[si[i] * 2], y = xy[si[i] * 2 + 1], clear = out.some(q => x >= q[0] && y >= q[1] && x <= q[2] && y <= q[3]);
    for (let v = si[i]; v < si[i + 1]; v++) {
      pos[v * 3] = xy[v * 2]; pos[v * 3 + 1] = xy[v * 2 + 1]; pos[v * 3 + 2] = h[i] + SEAT_LOOK.liftM;
      width[v] = look.widthM; if (!clear) color.set(look.color, v * 4);
    }
  }
  return { length: d.count, startIndices: si, rings: d.arrays.ring as Uint32Array, attributes: {
    getPath: { value: pos, size: 3 }, getWidth: { value: width, size: 1 }, getColor: { value: color, size: 4, normalized: true },
  } as Record<string, { value: Float32Array | Uint8Array; size: number; normalized?: boolean }> };
}

export function seatsLayer(data: ReturnType<typeof seatsData>, opacity: number, common: object, extensions: LayerExtension[]): Layer {
  return sameLayer(PathLayer, {
    id: 'stadium-seats', ...common, data: data as never, opacity, visible: opacity > 0,
    positionFormat: 'XYZ', _pathType: 'open', widthUnits: 'meters', widthMinPixels: SEAT_LOOK.minPx, capRounded: false, jointRounded: false,
    pickable: false, extensions, parameters: { depthCompare: 'less-equal', depthWriteEnabled: false },
  });
}
