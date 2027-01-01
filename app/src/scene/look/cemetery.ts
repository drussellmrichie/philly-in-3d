/**
 * Cemeteries (illustrative, DESIGN.md 2 rule 8; pipeline/osm_features.py, docs/osm_features.md). The layer is OSM's
 * cemeteries cut into loose triangles of five kinds (CEMETERY): the grave field, the drives and walks, and lawn with no
 * graves, the field and the lawn under single trees apart. This extension paints, in the fragment shader and in metres, a mown
 * lawn with headstones in rows (row_m apart, stone_pitch_m along a row, each row shifted by a hash so the stones do not line up
 * across rows, and a share of the places empty), each with the shade it throws, and the drives in their own grey. Near the eye
 * the painted stones give way to standing ones at the same places (headstones.ts); far off, the lawn under trees gives way to
 * the ground's own canopy.
 *
 * Each vertex's fill colour carries its triangle's kind (red) and the rows' direction (green: the angle in [0, pi) over
 * 255), so the layer needs no attribute of its own. The pattern is box-filtered over the fragment's footprint (fwidth taken
 * before any branch; CLAUDE.md gotchas), so at the city view's distances it blends to its mean, a slightly lighter lawn. No
 * flat varyings (DESIGN.md 10.6).
 */
import type { Layer } from '@deck.gl/core';
import { SUN_DIRECTION, CEMETERY_DRIVE, CEMETERY_LAWN, CEMETERY_LAWN_ALPHA, CEMETERY_STONE } from '../palette';
import { COVERAGE_GLSL } from './markings';
import { LookExtension, lookModule } from './uniforms';

/** The pipeline's row geometry (cemeteries.json meta). */
export interface CemeteryMeta { rowM: number; pitchM: number; stoneW: number; stoneD: number; keep: number }

/** The kinds of ground (osm_features.py FIELD to LAWN_SHADED), and how far from the eye the stones stand (m). # heuristic */
export const CEMETERY = { field: 0, drive: 1, fieldShaded: 2, lawn: 3, lawnShaded: 4, standM: 160 } as const;

/** The pipeline's names for the rows' geometry (cemeteries.json meta) as the shader's and the stones'. */
export const metaOf = (m: unknown): CemeteryMeta => {
  const q = m as { row_m: number; stone_pitch_m: number; stone_w_m: number; stone_d_m: number; keep?: number };
  return { rowM: q.row_m, pitchM: q.stone_pitch_m, stoneW: q.stone_w_m, stoneD: q.stone_d_m, keep: q.keep ?? 1 };
};

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const f = (v: number) => v.toFixed(4);
const SUN_XY = Math.hypot(SUN_DIRECTION[0], SUN_DIRECTION[1]);
/** How far a painted stone's shade is set from it (m), and where the lawn under trees gives way to the canopy (m from the eye). # heuristic */
const SHADE_M = 0.4, SHADED_FADE_M = [700, 1400];

/** A triangle's kind and row angle as the RGBA its vertices carry (decoded in the shader). */
export function cemeteryColor(kind: number, angle: number, share = 80): [number, number, number, number] {
  const a = ((angle % Math.PI) + Math.PI) % Math.PI;
  return [kind * 60, Math.round((a / Math.PI) * 255), share, 255];
}
/** The angle the shader reads back out of the colour, which the standing stones take too. */
export const cemeteryAngle = (angle: number) => (cemeteryColor(0, angle)[1] / 255) * Math.PI;

const M = 289;
const perm = (n: number) => { const x = ((n % M) + M) % M; return ((34 * x + 1) * x) % M; };
/** How far off its row's line a stone may stand (m), by its ground's share of places filled: rows with gaps are the older and less
 *  straight. # heuristic; cem_stones below has the same. */
export const wander = (share: number) => 1.2 * Math.min(1, Math.max(0, (80 - share) / 40));
/** Whether stones stand near the eye (headstones.ts); `?headstones=0` leaves the painted ones there. */
export const STANDING = typeof location === 'undefined' || new URLSearchParams(location.search).get('headstones') !== '0';

/** A number in [0, 1) for a place in a row, in whole numbers a shader's floats hold exactly: cem_hash below is this. */
export const cemeteryHash = (row: number, place: number) => perm(perm(row) + place) / M;

export class CemeteryExtension extends LookExtension<{ meta: CemeteryMeta }> {
  static extensionName = 'CemeteryExtension';

  getShaders(this: Layer, extension: CemeteryExtension): object {
    const m = extension.opts.meta;
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 vCemP;\nout vec4 vCemK;\n',
        'vs:#main-end': '  vCemP = geometry.worldPosition.xy;\n  vCemK = vec4(fillColors.rgb, length(project.cameraPosition - geometry.position.xyz) / project.commonUnitsPerMeter.z);\n',
        'fs:#decl': `in vec2 vCemP;\nin vec4 vCemK;\n${COVERAGE_GLSL}
float cem_perm(float n) { float x = mod(n, 289.0); return mod((34.0 * x + 1.0) * x, 289.0); }
float cem_hash(float row, float place) { return cem_perm(cem_perm(row) + place) / 289.0; }
// the stones at a point in the rows' frame, over a footprint w; a place with none shows only while a stone is wider than a pixel
float cem_stones(vec2 p, vec2 w, float share) {
  float row = floor(p.y / ${f(m.rowM)}), x = p.x + cem_hash(row, 0.0) * ${f(m.pitchM)};
  float place = floor(x / ${f(m.pitchM)}), on = cem_hash(row, place) < share ? 1.0 : 0.0;
  float off = 1.2 * clamp((0.8 - share) / 0.4, 0.0, 1.0) * cem_hash(row + 217.0, place + 119.0);
  return mix(on, share, smoothstep(0.3, 0.9, w.x))
    * mk_periodic(p.y - off, ${f(m.rowM)}, ${f(m.stoneD)}, w.y) * mk_periodic(x, ${f(m.pitchM)}, ${f(m.stoneW)}, w.x);
}
`,
        'fs:#main-end': `
  // the rows' frame, and every footprint, before any branch (uniform control flow)
  float cem_a = vCemK.y * 3.14159265;
  vec2 cem_u = vec2(cos(cem_a), sin(cem_a));
  vec2 cem_v = vec2(-cem_u.y, cem_u.x);
  vec2 cem_p = vec2(dot(vCemP, cem_u), dot(vCemP, cem_v));
  vec2 cem_w = max(fwidth(cem_p), 1e-4);
  float cem_kind = floor(vCemK.x * 255.0 / 60.0 + 0.5);
  bool cem_drive = cem_kind > 0.5 && cem_kind < 1.5;
  bool cem_field = cem_kind < 0.5 || (cem_kind > 1.5 && cem_kind < 2.5);
  float cem_share = vCemK.z * 2.55;
  float cem_far = ${STANDING ? `smoothstep(${f(0.6 * CEMETERY.standM)}, ${f(0.95 * CEMETERY.standM)}, vCemK.w)` : '1.0'};
  float stones = 0.0, shade = 0.0;
  if (cem_field && cem_far > 0.0) {
    vec2 sun = vec2(${f(SUN_DIRECTION[0] / SUN_XY)}, ${f(SUN_DIRECTION[1] / SUN_XY)});
    stones = cem_far * cem_stones(cem_p, cem_w, cem_share);
    shade = cem_far * (1.0 - stones) * cem_stones(cem_p - ${f(SHADE_M)} * vec2(dot(sun, cem_u), dot(sun, cem_v)), cem_w, cem_share);
  }
  vec3 cem_col = cem_drive ? ${vec3(CEMETERY_DRIVE)} : mix(${vec3(CEMETERY_LAWN)} * (1.0 - 0.45 * shade), ${vec3(CEMETERY_STONE)}, stones);
  float cem_alpha = cem_drive ? 0.9 : mix(${f(CEMETERY_LAWN_ALPHA)}, 0.95, max(stones, shade * 0.6));
  // under single trees: the lawn while the trees stand on it, the ground's own canopy from far off
  if ((cem_kind > 1.5 && cem_kind < 2.5) || cem_kind > 3.5) cem_alpha *= 1.0 - smoothstep(${f(SHADED_FADE_M[0])}, ${f(SHADED_FADE_M[1])}, vCemK.w);
  fragColor = vec4(look_haze(cem_col), fragColor.a * cem_alpha);
`,
      },
    };
  }
}
