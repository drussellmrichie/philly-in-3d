/** The town's yards as GLSL, shared by the town ground (ground.ts) and the paved open ground (landcover.ts). */
import { YARD, YARD_MOTTLE_M, YARD_PAVED } from '../palette';
import { LOD_GLSL } from './canopy';

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;

/** GLSL: yards (illustrative), an earth tone varying from yard to yard toward a paved grey, the variation giving way to
 *  its mean where it is under a few pixels (the level-of-detail rule, DESIGN.md 10.1). Takes derivatives. */
export const YARD_GLSL = /* glsl */ `${LOD_GLSL}float yd_hash(vec2 p) { return fract(sin(dot(p, vec2(269.5, 183.3))) * 43758.5453123); }
float yd_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(yd_hash(i), yd_hash(i + vec2(1.0, 0.0)), u.x), mix(yd_hash(i + vec2(0.0, 1.0)), yd_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec3 yard_tone(vec2 world) {
  vec2 q = world / ${YARD_MOTTLE_M.toFixed(1)};
  float lod = 1.0 - smoothstep(0.15, 0.35, CAN_LODW * max(fwidth(q.x), fwidth(q.y)));
  float n = 0.65 * yd_noise(q) + 0.35 * yd_noise(q * 2.3 + vec2(7.1, 3.7));
  return mix(${vec3(YARD)}, ${vec3(YARD_PAVED)}, mix(0.5, smoothstep(0.25, 0.75, n), lod));
}
`;
