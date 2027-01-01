/**
 * A flat roof's light, for every place that draws one: the buildings up close (look/buildings.ts), the far faces
 * (lod.ts), and the far paint (far_paint.ts), so a roof keeps its tone as the camera moves away.
 *
 * A roof faces straight up and the scene has one sun, so its light is one constant. deck.gl's own light also adds a
 * glint (the material's specular color), worked out for the layer's fill color, which is the wall's: scaled by roof over
 * wall it came out three times as strong in blue over brick, and roofs seen toward the sun turned icy.
 */
import { ROOF_CALM, SKY_LIGHT, SUN_DIRECTION, SUN_LIGHT } from '../palette';

/** An upward face's light, per channel: ambient 0.45, diffuse 0.6 (layers.ts BUILDING_MATERIAL), no glint. */
export const UP_LIGHT = [0, 1, 2].map(k => 0.45 * SKY_LIGHT.intensity * SKY_LIGHT.color[k] / 255
  + 0.6 * SUN_LIGHT.intensity * SUN_LIGHT.color[k] / 255 * Math.max(0, -SUN_DIRECTION[2]));

/** `roof_lit` below, for tones worked out here: 0 to 255 in and out. */
export function roofLit(tone: readonly number[]): [number, number, number] {
  const c = [0, 1, 2].map(k => tone[k] / 255 * UP_LIGHT[k]), l = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722, over = Math.max(l - ROOF_CALM.knee, 0);
  const d = ROOF_CALM.desat * Math.min(over / 0.1, 1), k = over > 0 ? (ROOF_CALM.knee + over * ROOF_CALM.slope) / l : 1;
  return c.map(v => Math.min(255, 255 * (v + (l - v) * d) * k)) as [number, number, number];
}

/** GLSL: `roof_lit(tone)`, a roof's tone lit, its brightness above the knee pressed and its color there given up. */
export const ROOF_LIGHT_GLSL = /* glsl */ `
vec3 roof_lit(vec3 tone) {
  vec3 c = tone * vec3(${UP_LIGHT.map(v => v.toFixed(4)).join(', ')});
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), over = max(l - ${ROOF_CALM.knee.toFixed(3)}, 0.0);
  return over > 0.0 ? mix(c, vec3(l), ${ROOF_CALM.desat.toFixed(3)} * min(over / 0.1, 1.0)) * (${ROOF_CALM.knee.toFixed(3)} + over * ${ROOF_CALM.slope.toFixed(3)}) / l : c;
}
`;
