/**
 * Between scene metres and the longitude and latitude a point of the scene is drawn at. deck.gl lays METER_OFFSETS out
 * on an Earth 40,030 km round (math.gl's EARTH_CIRCUMFERENCE) and the pipeline measures on one of 40,075 km
 * (pipeline/binio.py), so going by the pipeline's metres per degree misses the drawn building by up to 0.11% of its
 * distance from the scene's origin: about 11 m at 10 km east or west. These follow the shader (deck.gl's project_offset_).
 */
import { WebMercatorViewport } from '@deck.gl/core';

export interface DrawnPlace { lonLat(x: number, y: number): [number, number]; metres(lon: number, lat: number): [number, number] }

export function drawnPlace(origin: [number, number]): DrawnPlace {
  const vp = new WebMercatorViewport({ longitude: origin[0], latitude: origin[1], zoom: 0, width: 1, height: 1 });
  // deck.gl's type leaves out the second-order terms its shader uses
  const s = vp.getDistanceScales(origin) as unknown as { unitsPerMeter: number[]; unitsPerMeter2: number[] }, o = vp.projectFlat(origin), u = s.unitsPerMeter, u2 = s.unitsPerMeter2;
  return {
    lonLat: (x, y) => vp.unprojectFlat([o[0] + x * (u[0] + u2[0] * y), o[1] + y * (u[1] + u2[1] * y)]) as [number, number],
    metres: (lon, lat) => {
      const c = vp.projectFlat([lon, lat]), y = (c[1] - o[1]) / u[1];   // u2[1] is 0
      return [(c[0] - o[0]) / (u[0] + u2[0] * y), y];
    },
  };
}
