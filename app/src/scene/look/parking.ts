/**
 * Today's surface parking lots (pipeline/parking_lots.py; DESIGN.md 7, Parking lots): the lot's flat asphalt, which is
 * data, and over it faint stall lines, which are illustrative detail (DESIGN.md 2 rule 8; config.PARKING_STALLS, a
 * `# heuristic`), painted in this fragment shader in metres: rows along each lot's long axis, two rows of stalls back
 * to back (a line between them and a line every stall width across each), then an aisle, repeated from the edge of
 * the lot's minimum rotated rectangle. No lot's real striping is recorded; the lines say "parking lot", not where any
 * stall is. They go with the illustrative switch (`look.illustrative`), leaving the plain asphalt.
 *
 * Each vertex's fill colour carries its triangle's row direction (green: the angle in [0, pi) over 255) and the rows'
 * phase (red: 0 no stalls, else 1 + 254 x the phase), so the layer needs no attribute of its own. The lines are
 * box-filtered over the fragment's footprint (fwidth taken before any branch; CLAUDE.md gotchas), so far off they blend
 * into the asphalt's tone instead of shimmering (10.1). No flat varyings (DESIGN.md 10.6).
 */
import type { Layer } from '@deck.gl/core';
import { PARKING_LOT, PARKING_LINE, PARKING_LINE_ALPHA } from '../palette';
import { COVERAGE_GLSL } from './markings';
import { LookExtension, lookModule } from './uniforms';

/** The stall rule (parking_lots.json meta `stalls`, from config.PARKING_STALLS). */
export interface StallMeta { stall_w_m: number; stall_d_m: number; aisle_m: number; line_m: number }

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const f = (v: number) => v.toFixed(4);

/** A triangle's row direction and phase code as the RGBA its vertices carry (decoded in the shader). */
export function parkingColor(angle: number, code: number): [number, number, number, number] {
  const a = ((angle % Math.PI) + Math.PI) % Math.PI;
  return [code, Math.round((a / Math.PI) * 255), 0, 255];
}

export class ParkingExtension extends LookExtension<{ meta: StallMeta }> {
  static extensionName = 'ParkingExtension';

  getShaders(this: Layer, extension: ParkingExtension): object {
    const m = extension.opts.meta;
    const module = 2 * m.stall_d_m + m.aisle_m;
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 vPkP;\nout vec2 vPkK;\n',
        'vs:#main-end': '  vPkP = geometry.worldPosition.xy;\n  vPkK = fillColors.rg;\n',
        'fs:#decl': `in vec2 vPkP;\nin vec2 vPkK;\n${COVERAGE_GLSL}`,
        'fs:#main-end': `
  // the rows' frame and every footprint, before any branch (uniform control flow)
  float pk_a = vPkK.y * 3.14159265;
  vec2 pk_u = vec2(cos(pk_a), sin(pk_a));
  float pk_x = dot(vPkP, pk_u);
  float pk_phase = (vPkK.x * 255.0 - 1.0) / 254.0 * ${f(module)};
  float pk_y = mod(dot(vPkP, vec2(-pk_u.y, pk_u.x)) - pk_phase, ${f(module)});
  float pk_fx = max(fwidth(pk_x), 1e-4);
  float pk_fy = max(fwidth(dot(vPkP, vec2(-pk_u.y, pk_u.x))), 1e-4);
  // across each stall row a line every stall width; between the two rows of a module, a line along them
  float pk_rows = mk_band(pk_y, 0.0, ${f(2 * m.stall_d_m)}, pk_fy);
  float pk_cross = mk_periodic(pk_x + ${f(m.line_m / 2)}, ${f(m.stall_w_m)}, ${f(m.line_m)}, pk_fx) * pk_rows;
  float pk_mid = mk_band(pk_y, ${f(m.stall_d_m - m.line_m / 2)}, ${f(m.stall_d_m + m.line_m / 2)}, pk_fy);
  float pk_line = max(pk_cross, pk_mid) * step(0.5 / 255.0, vPkK.x) * look.illustrative;
  vec3 pk_col = mix(${vec3(PARKING_LOT)}, ${vec3(PARKING_LINE)}, pk_line * ${f(PARKING_LINE_ALPHA)});
  fragColor = vec4(look_haze(pk_col), fragColor.a);
`,
      },
    };
  }
}
