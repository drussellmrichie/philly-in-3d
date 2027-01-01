/**
 * Road markings (pipeline/markings.py; docs/road_markings.md). One PathLayer draws every marking as a path: lines along
 * the street, crosswalks and stop bars across it. This extension paints each path's pattern in its fragment shader, in
 * metres: the fragment's place across the path (from deck.gl's `vPathPosition.x`) and along it (the path's distance
 * at the segment's start, `dist`, plus `vPathPosition.y`), both in units of the drawn half width, which the vertex
 * shader turns into metres.
 *
 * Level of detail and aliasing: the layer draws every path at least MARKINGS_MIN_PX wide, so a 6-inch line keeps its
 * fragments at any zoom it is drawn at, and each pattern is box-filtered over the fragment's footprint (fwidth of the
 * metre coordinates, taken in uniform control flow before any branch, CLAUDE.md gotchas). A line under a pixel wide
 * draws as a pixel at its true coverage, so it dims rather than shimmers, and a dash pattern finer than a pixel blends
 * to its mean. No flat varyings (DESIGN.md 10.6).
 *
 * Styles (pipeline/markings.py): 1 solid line, 2 lane line (dashed), 3 centre line (white broken before
 * `yellowFrom`, double yellow from it), 4 hatched buffer, 5 red bus-lane fill, 6 crosswalk bars, 7 crosswalk lines,
 * 8 both, 9 trolley rails (the path is one track: a rail head at each edge, its flangeway inside), 10 a solid yellow
 * line (an expressway's or a ramp's left edge), 11 to 19 a bike lane (the path is the whole lane, running as its riders
 * do: a line on its left, its right, or both, each one way, two ways, or advisory), 20 and 21 a bike path off the
 * roadway, one way and two, 22 sharrows, 23 the buffer beside parked cars (as 4; its posts stand farther apart,
 * scene/bike_posts.ts), 24 a middle turning lane's edge (yellow, solid on the path's left and broken on its right), 25 to
 * 31 a lane's arrow (24 plus left 1, through 2, right 4; the path is the arrow's box, running as its traffic does). The symbols in the lanes are by rule on a recorded lane: they go with illustrative detail, and
 * fade out where a pixel is wider than their strokes. Recorded markings (`rule` 0) stay with illustrative detail off; markings by rule (`rule` 1) go with it
 * (DESIGN.md 2 rule 8).
 */
import type { Layer } from '@deck.gl/core';
import { MARKING_RED, MARKING_WHITE, MARKING_YELLOW, MARKINGS_LOOK, RAIL_GROOVE, RAIL_HEAD, RAIL_LOOK } from '../palette';
import { LookExtension, lookModule, PROPOSED_YEAR_GLSL } from './uniforms';

/** The pipeline's dash patterns and the year centre lines turn yellow (markings.json meta). */
export interface MarkingsMeta { yellowFrom: number; dash: [number, number]; dashOld: [number, number]; fadeYears: number }

/** One float for a path's style, rule, and true width (m, under 16): the shader unpacks it. */
export const packMark = (style: number, rule: number, width: number) => (style * 2 + rule) * 16 + Math.min(width, 15.99);

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const f = (v: number) => v.toFixed(4);

/** GLSL: box-filtered coverage of the interval [lo, hi] by a footprint of width fw centred at c, and of a periodic
 *  pattern (on for `on` metres out of every `period`) the same way. Exported for the tests' reference. */
export const COVERAGE_GLSL = /* glsl */ `
float mk_band(float c, float lo, float hi, float fw) {
  return clamp((min(c + 0.5 * fw, hi) - max(c - 0.5 * fw, lo)) / fw, 0.0, 1.0);
}
float mk_cum(float t, float period, float on) {
  return floor(t / period) * on + min(t - floor(t / period) * period, on);
}
float mk_periodic(float c, float period, float on, float fw) {
  return clamp((mk_cum(c + 0.5 * fw, period, on) - mk_cum(c - 0.5 * fw, period, on)) / fw, 0.0, 1.0);
}
`;

const FT = 0.3048, IN = 0.0254;
/** The symbols repeat this far apart (m): MUTCD 9C.07's most for sharrows, and the lanes' by rule (pipeline config
 *  MARKINGS_SOURCED sharrow_every_m, MARKINGS_HEURISTIC bike_symbol_every_m; the pipeline sets where the first falls). */
export const SYMBOL_EVERY_M = 250 * FT;
/** An asphalt path off the roadway (Handbook 4.5.7: "grey or dark grey"), a little darker than the sidewalk. # heuristic */
const PATH_GREY = [150, 150, 148] as const;

/** GLSL: the bike symbol and arrow (MUTCD Figure 9C-3: 72 in each, 72 in between) and the shared lane marking (Figure
 *  9C-9: 112 by 40 in, the bicycle 72 in of it), standing on y = 0 as its rider sees it, drawn as strokes. `q` is metres
 *  right of the symbol's middle and ahead of its foot, `fw` the footprint. The bicycle is drawn square and stretched,
 *  as the painted one is. */
const SYMBOL_GLSL = /* glsl */ `
float mk_seg(vec2 p, vec2 a, vec2 b) {
  vec2 d = b - a;
  return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}
float mk_bike(vec2 q, vec2 fw) {
  const float sq = ${f(0.96 / (72 * IN))};
  vec2 p = vec2(q.x, q.y * sq);
  float d = abs(length(p - vec2(-0.28, 0.23)) - 0.19);
  d = min(d, abs(length(p - vec2(0.28, 0.23)) - 0.19));
  d = min(d, mk_seg(p, vec2(-0.28, 0.23), vec2(-0.02, 0.23)));
  d = min(d, mk_seg(p, vec2(-0.28, 0.23), vec2(-0.11, 0.60)));
  d = min(d, mk_seg(p, vec2(-0.02, 0.23), vec2(-0.14, 0.72)));
  d = min(d, mk_seg(p, vec2(-0.02, 0.23), vec2(0.17, 0.60)));
  d = min(d, mk_seg(p, vec2(-0.11, 0.60), vec2(0.17, 0.60)));
  d = min(d, mk_seg(p, vec2(0.28, 0.23), vec2(0.14, 0.80)));
  d = min(d, mk_seg(p, vec2(0.14, 0.80), vec2(0.27, 0.82)));
  d = min(d, mk_seg(p, vec2(-0.22, 0.74), vec2(-0.06, 0.74)));
  return clamp((0.045 - d) / max(fw.x, fw.y * sq) + 0.5, 0.0, 1.0);
}
float mk_lane_symbol(vec2 q, vec2 fw) {
  float s = mk_bike(q, fw);
  float head = (${f(216 * IN)} - q.y) * 0.30;             // the arrow's head: half width at this height
  s = max(s, mk_band(q.y, ${f(144 * IN)}, 4.65, fw.y) * mk_band(q.x, -0.06, 0.06, fw.x));
  return max(s, mk_band(q.y, 4.55, ${f(216 * IN)}, fw.y) * mk_band(q.x, -max(head, 0.0), max(head, 0.0), fw.x));
}
float mk_sharrow(vec2 q, vec2 fw) {
  float v = q.y + 0.75 * abs(q.x), fv = fw.y + 0.75 * fw.x;
  float chevrons = mk_band(v, ${f(112 * IN - 0.17)}, ${f(112 * IN)}, fv) + mk_band(v, ${f(112 * IN - 0.55)}, ${f(112 * IN - 0.38)}, fv);
  return max(mk_bike(q, fw), min(chevrons, 1.0) * mk_band(q.x, -0.42, 0.42, fw.x) * step(1.7, q.y));
}
// a lane's arrow (MUTCD 11th edition Figure 3B-21), 8 ft long: a stem, a head ahead, and a head to either side at the
// end of a bent stem. A turn alone stands its stem to the far side, so the arrow is centred in the lane.
float mk_head(vec2 p, float size) {                           // a triangle pointing along +y from its base at y = 0
  return max(-p.y, (p.y - size) * 0.62 + abs(p.x)) ;
}
float mk_arrow(vec2 q, float code, vec2 fw) {
  bool left = mod(code, 2.0) > 0.5, ahead = mod(floor(code / 2.0 + 0.01), 2.0) > 0.5, right = code > 3.5;
  float x0 = ahead || (left && right) ? 0.0 : left ? 0.34 : -0.34;
  float top = ahead ? 1.7 : 1.25, d = mk_seg(q, vec2(x0, 0.0), vec2(x0, top)) - 0.07;
  if (ahead) d = min(d, mk_head(q - vec2(x0, 1.66), 0.78));
  float bend = ahead ? 0.75 : 1.25;
  if (left) {
    d = min(d, mk_seg(q, vec2(x0, bend), vec2(x0 - 0.36, bend + 0.45)) - 0.07);
    d = min(d, mk_head(vec2(q.y - bend - 0.45, x0 - 0.30 - q.x), 0.62));
  }
  if (right) {
    d = min(d, mk_seg(q, vec2(x0, bend), vec2(x0 + 0.36, bend + 0.45)) - 0.07);
    d = min(d, mk_head(vec2(q.y - bend - 0.45, q.x - x0 - 0.30), 0.62));
  }
  return clamp(0.5 - d / max(fw.x, fw.y), 0.0, 1.0);
}
`;

/** The same coverage functions in TypeScript, for the tests. */
export function band(c: number, lo: number, hi: number, fw: number): number {
  return Math.min(1, Math.max(0, (Math.min(c + 0.5 * fw, hi) - Math.max(c - 0.5 * fw, lo)) / fw));
}
const cum = (t: number, p: number, on: number) => Math.floor(t / p) * on + Math.min(t - Math.floor(t / p) * p, on);
export function periodic(c: number, period: number, on: number, fw: number): number {
  return Math.min(1, Math.max(0, (cum(c + 0.5 * fw, period, on) - cum(c - 0.5 * fw, period, on)) / fw));
}

export class MarkingsExtension extends LookExtension<{ meta: MarkingsMeta }> {
  static extensionName = 'MarkingsExtension';

  initializeState(this: Layer): void {
    this.getAttributeManager()!.addInstanced({
      // per vertex: style, rule, and width packed (packMark); the distance along the path (m); the start and end
      // years. One attribute: the layer draws its own time filter rather than take DataFilterExtension's, as the
      // terrain's attributes (scene/terrain.ts) bring a path layer to WebGL's limit of 16
      instanceMarks: { size: 4, type: 'float32', accessor: 'getMarks', defaultValue: [32.15, 0, 0, 9999] },
    });
  }

  getShaders(this: Layer, extension: MarkingsExtension): object {
    const m = extension.opts.meta;
    const L = MARKINGS_LOOK;
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': `in vec4 instanceMarks;\nout vec4 vMk;\nout vec2 vMkM;\n`,
        // vMkM: metres per unit of vPathPosition (half the drawn width in metres), and the distance at the start
        'vs:#main-end': `
  float mk_ppm = max(project_size_to_pixel(1.0, path.widthUnits), 1e-6);
  vMk = instanceMarks;
  vMkM = vec2(widthPixels.x / mk_ppm, instanceMarks.y);
`,
        'fs:#decl': `in vec4 vMk;\nin vec2 vMkM;\n${COVERAGE_GLSL}${SYMBOL_GLSL}${PROPOSED_YEAR_GLSL}`,
        'fs:#main-end': `
  // the fragment's place in metres, and its footprint: both before any branch (uniform control flow)
  float mk_x = vPathPosition.x * vMkM.x;
  float mk_y = vMkM.y + vPathPosition.y * vMkM.x;
  float mk_fx = max(fwidth(mk_x), 1e-4);
  float mk_fy = max(fwidth(mk_y), 1e-4);
  float mk_h = mk_y + mk_x;                                   // the buffer's hatching, at 45 degrees
  float mk_fh = max(fwidth(mk_h), 1e-4);
  float mk_sr = floor(vMk.x / 16.0);
  float style = floor(mk_sr / 2.0);
  float mk_rule = mk_sr - style * 2.0;
  float w = vMk.x - mk_sr * 16.0;
  // in its years, faded over the scene's fade as DataFilterExtension fades the other layers; a feature whose
  // start or end year is past PROPOSED_YEAR holds only with look.proposed on
  float mk_on = clamp((look.year - look_year(vMk.z, 1.0e6)) / ${f(Math.max(m.fadeYears, 0.01))}, 0.0, 1.0)
              * clamp((look_year(vMk.w, 9999.0) - look.year) / ${f(Math.max(m.fadeYears, 0.01))}, 0.0, 1.0);
  float hw = 0.5 * w;
  float lw = ${f(L.lineM)};
  bool modern = look.year >= ${f(m.yellowFrom)};
  vec2 dash = modern ? vec2(${f(m.dash[0] + m.dash[1])}, ${f(m.dash[0])}) : vec2(${f(m.dashOld[0] + m.dashOld[1])}, ${f(m.dashOld[0])});
  float cov = 0.0;
  vec3 col = ${vec3(MARKING_WHITE)};
  if (style > 22.5 && style < 23.5) style = 4.0;              // the buffer beside parked cars is drawn as the other
  if (style < 1.5) {                                          // solid line, stop bar
    cov = mk_band(mk_x, -hw, hw, mk_fx);
  } else if (style < 2.5) {                                   // lane line
    cov = mk_band(mk_x, -hw, hw, mk_fx) * mk_periodic(mk_y, dash.x, dash.y, mk_fy);
  } else if (style < 3.5) {                                   // centre line
    if (modern) {
      float g = ${f(L.doubleGapM)} * 0.5;
      cov = min(1.0, mk_band(mk_x, g, g + lw, mk_fx) + mk_band(mk_x, -g - lw, -g, mk_fx));
      col = ${vec3(MARKING_YELLOW)};
    } else {
      cov = mk_band(mk_x, -0.5 * lw, 0.5 * lw, mk_fx) * mk_periodic(mk_y, dash.x, dash.y, mk_fy);
    }
  } else if (style < 4.5) {                                   // hatched buffer: its two edges and the hatching
    float e = mk_band(mk_x, hw - lw, hw, mk_fx) + mk_band(mk_x, -hw, -hw + lw, mk_fx);
    float hatch = mk_band(mk_x, -hw, hw, mk_fx) * mk_periodic(mk_h, ${f(L.hatchM)}, ${f(L.lineM * 1.41)}, mk_fh);
    cov = min(1.0, e + hatch);
  } else if (style < 5.5) {                                   // red bus lane
    cov = mk_band(mk_x, -hw, hw, mk_fx);
    col = ${vec3(MARKING_RED)};
  } else if (style > 24.5) {                                  // a lane's arrow
    float near = 1.0 - smoothstep(0.15, 0.45, max(mk_fx, 0.5 * mk_fy));
    if (near > 0.0) cov = near * mk_arrow(vec2(-mk_x, mk_y), style - 24.0, vec2(mk_fx, mk_fy));
  } else if (style > 23.5) {                                  // a middle turning lane's edge (MUTCD 11th edition 3B.05)
    float g = ${f(L.doubleGapM)} * 0.5;
    cov = min(1.0, mk_band(mk_x, g, g + lw, mk_fx) + mk_band(mk_x, -g - lw, -g, mk_fx) * mk_periodic(mk_y, dash.x, dash.y, mk_fy));
    col = ${vec3(MARKING_YELLOW)};
  } else if (style > 10.5) {                                  // bike lanes, paths off the roadway, and sharrows
    // where the fragment falls in the symbols' spacing, right of the path's middle and ahead; a track for both
    // directions has a symbol in each half, turned to its own riders
    bool two = style > 20.5 ? style < 21.5 : style > 13.5 && style < 16.5;
    bool share = style > 21.5, off_road = style > 19.5 && style < 21.5;
    vec2 fw2 = vec2(mk_fx, mk_fy);
    vec2 q = vec2(-mk_x, mk_y - floor(mk_y / ${f(SYMBOL_EVERY_M)}) * ${f(SYMBOL_EVERY_M)});
    if (two) q = q.x > 0.0 ? vec2(q.x - 0.5 * hw, q.y) : vec2(-q.x - 0.5 * hw, ${f(216 * IN)} - q.y);
    float sym = 0.0, near = look.illustrative > 0.5 ? 1.0 - smoothstep(0.15, 0.45, max(mk_fx, 0.5 * mk_fy)) : 0.0;
    if (near > 0.0 && q.y > -0.5 && q.y < 6.0) sym = near * (share ? mk_sharrow(q, fw2) : mk_lane_symbol(q, fw2));
    float yellow = two ? mk_band(mk_x, -0.05, 0.05, mk_fx) * mk_periodic(mk_y, ${f(12 * FT)}, ${f(3 * FT)}, mk_fy) : 0.0;   // MUTCD 9C.03
    if (share) {
      cov = sym;
    } else if (off_road) {
      cov = mk_band(mk_x, -hw, hw, mk_fx);
      col = mix(mix(${vec3(PATH_GREY)}, ${vec3(MARKING_WHITE)}, sym), ${vec3(MARKING_YELLOW)}, yellow);
    } else {
      float k = style - 11.0, set = floor(k / 3.0 + 0.01), e = k - 3.0 * set;
      float edge = (e < 0.5 || e > 1.5 ? mk_band(mk_x, hw - lw, hw, mk_fx) : 0.0) + (e > 0.5 ? mk_band(mk_x, -hw, -hw + lw, mk_fx) : 0.0);
      if (set > 1.5) edge *= mk_periodic(mk_y, ${f(9 * FT)}, ${f(3 * FT)}, mk_fy);     // Handbook 4.5.10: dashes 2 to 3 ft, gaps 2 to 9
      cov = min(1.0, edge + sym + yellow);
      col = mix(col, ${vec3(MARKING_YELLOW)}, yellow / max(cov, 1e-3));
    }
  } else if (style > 9.5) {                                   // yellow edge line
    cov = mk_band(mk_x, -hw, hw, mk_fx);
    col = ${vec3(MARKING_YELLOW)};
  } else if (style > 8.5) {                                   // trolley rails: a rail head at each edge, its groove inside
    // Under a pixel the dark groove would cancel the pale head into the asphalt's grey, so until a pixel is under
    // twice the groove's width the head and groove are drawn as one steel band at their true combined width.
    float hd = ${f(RAIL_LOOK.headM)}, gv = ${f(RAIL_LOOK.grooveM)}, rw = hd + gv;
    float sharp = clamp(1.0 - mk_fx / (2.0 * gv), 0.0, 1.0);
    float whole = min(1.0, mk_band(mk_x, hw - rw, hw, mk_fx) + mk_band(mk_x, -hw, -hw + rw, mk_fx));
    float heads = min(1.0, mk_band(mk_x, hw - hd, hw, mk_fx) + mk_band(mk_x, -hw, -hw + hd, mk_fx));
    float grooves = sharp * min(1.0, mk_band(mk_x, hw - rw, hw - hd, mk_fx) + mk_band(mk_x, -hw + hd, -hw + rw, mk_fx));
    heads = mix(whole, heads, sharp);
    cov = min(1.0, heads + grooves);
    col = mix(${vec3(RAIL_GROOVE)}, ${vec3(RAIL_HEAD)}, heads / max(cov, 1e-3));
  } else {                                                    // crosswalks: the path runs across the street
    float bars = mk_band(mk_x, -hw + 0.2, hw - 0.2, mk_fx) * mk_periodic(mk_y, ${f(2 * L.barM)}, ${f(L.barM)}, mk_fy);
    float edges = min(1.0, mk_band(mk_x, hw - lw, hw, mk_fx) + mk_band(mk_x, -hw, -hw + lw, mk_fx));
    cov = style < 6.5 ? bars : style < 7.5 ? edges : min(1.0, bars + edges);
  }
  // recorded markings stay with illustrative detail off; markings by rule go with it
  cov *= (mk_rule < 0.5 || look.illustrative > 0.5) ? mk_on : 0.0;
  if (cov < 0.004) discard;
  fragColor = vec4(col, fragColor.a * cov * ${f(L.alpha)});
`,
      },
    };
  }
}
