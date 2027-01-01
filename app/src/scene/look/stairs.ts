/**
 * The stairs of the subway's and the trolleys' entrances in the streets (illustrative, DESIGN.md 2 rule 8;
 * pipeline/osm_features.py, docs/osm_features.md section 3). Each opening is a flat rectangle on the sidewalk; this extension
 * draws in it the stair that detail/stair.ts works out along the ray of the eye, going down from the end its guard leaves
 * open. An entrance's other parts (its guard, an elevated station's steps) carry no stair and are drawn as they were.
 */
import type { Layer } from '@deck.gl/core';
import { STAIR_GLSL } from '../detail/stair';
import { LookExtension, lookModule } from './uniforms';

/** One step of a street stair (m). # heuristic: near the steepest a public stair is built (7 in up, 11 in along). */
export const STREET_STEP = { tread: 0.28, riser: 0.178 };
/** How far in from the walls the handrails stand (m). # heuristic */
const RAIL_IN_M = 0.09;

/**
 * Four numbers a vertex: metres along the stair from its top edge, metres across it from its middle, and the way down as an
 * angle and the half width; a half width of 0 where there is no stair. An opening's ring runs from a corner of its open
 * end across that end, then down the stair (stair_parts in pipeline/osm_features.py, wound clockwise).
 */
export function stairFrames(pos: ArrayLike<number>, start: ArrayLike<number>, kind: ArrayLike<number>, count: number): Float32Array {
  const out = new Float32Array(start[count] * 4);
  for (let i = 0; i < count; i++) {
    const s = start[i], n = start[i + 1] - s;
    if (kind[i] !== 0 || n < 4) continue;
    const at = (k: number) => [pos[(s + k) * 2], pos[(s + k) * 2 + 1]], [a, b, c] = [at(0), at(1), at(2)];
    const w = Math.hypot(b[0] - a[0], b[1] - a[1]), l = Math.hypot(c[0] - b[0], c[1] - b[1]) || 1, ux = (c[0] - b[0]) / l, uy = (c[1] - b[1]) / l;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    for (let v = 0; v < n; v++) {
      const [x, y] = at(v), dx = x - mx, dy = y - my;
      out.set([dx * ux + dy * uy, -dx * uy + dy * ux, Math.atan2(uy, ux), w / 2], (s + v) * 4);
    }
  }
  return out;
}

/** The openings' length (m): one for all of them (config.SUBWAY_ENTRANCE stair_l_m). */
export function stairLength(frames: Float32Array): number {
  let l = 0;
  for (let i = 0; i < frames.length; i += 4) if (frames[i + 3] > 0) l = Math.max(l, frames[i]);
  return l;
}

export class StairExtension extends LookExtension<{ length: number }> {
  static extensionName = 'StairExtension';
  initializeState(this: Layer): void {
    this.getAttributeManager()?.add({ stairFrame: { size: 4, type: 'float32', stepMode: 'dynamic', accessor: 'getStairFrame', defaultValue: [0, 0, 0, 0] } });
  }
  getShaders(this: Layer, extension: StairExtension): object {
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'in vec4 stairFrame;\nout vec4 vStair;\nout vec3 vStairEye;\n',
        'vs:#main-end': '  vStair = stairFrame;\n  vStairEye = project.cameraPosition - geometry.position.xyz;\n',
        'fs:#decl': 'in vec4 vStair;\nin vec3 vStairEye;\n',
        'fs:#main-end': `
#ifdef NON_INSTANCED_MODEL
  vec2 st_fp = fwidth(vStair.xy);   // before the branch (uniform control flow)
  if (vStair.w > 0.01) {
    float st_ca = cos(vStair.z), st_sa = sin(vStair.z), st_w = vStair.w, st_l = ${extension.opts.length.toFixed(2)}, st_t = ${STREET_STEP.tread.toFixed(3)}, st_r = ${STREET_STEP.riser.toFixed(3)}, st_f = floor(st_l / st_t) * st_r, st_glow = 0.10;
    vec2 st_p = vStair.xy;
    vec3 st_e3 = normalize(vStairEye), st_l3 = -look.sunDir.xyz / length(look.sunDir.xyz);
    vec3 st_d = -vec3(st_e3.x * st_ca + st_e3.y * st_sa, -st_e3.x * st_sa + st_e3.y * st_ca, st_e3.z), st_s = vec3(st_l3.x * st_ca + st_l3.y * st_sa, -st_l3.x * st_sa + st_l3.y * st_ca, st_l3.z);
    vec4 st_y = vec4(st_w - ${RAIL_IN_M.toFixed(2)}, ${RAIL_IN_M.toFixed(2)} - st_w, 99.0, 99.0);
    vec3 st_stone = vec3(0.66, 0.655, 0.64), st_wall = vec3(0.74, 0.735, 0.71), st_floor = vec3(0.42, 0.38, 0.34);
${STAIR_GLSL}
    fragColor.rgb = st_c;
  }
#endif
`,
      },
    };
  }
}
