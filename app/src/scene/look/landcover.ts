/**
 * Land cover (DESIGN.md 7, 10.2). The pipeline's `landcover.png` holds, per 20 m cell, woodland (R; 255, else the year
 * the last of it was cleared), how far the ground is paved or bare (G; inside the city only, half where it is as much
 * green), and a line from fields (B 0) by grass (128) to marsh (255); there are no fields inside the city. This
 * extension, on a BitmapLayer over the scene, turns a cell and the scene year into a tone and a pattern:
 *   - before clearing: woodland when the woodland rule is on (its sources recorded), else plain open land;
 *   - after clearing: fields, long rectangles in rows that turn slowly from place to place, never on the street grid;
 *   - inside the city, grass in one tone in place of fields, and the town's yards on paved or bare ground;
 *   - lowland (marsh and meadow) over the green ones, until town ground covers it.
 * All but the paved ground is illustrative (DESIGN.md 2, rule 8): with the switch off the rest stays one plain tone. Patterns
 * obey the level-of-detail rule (10.1): below a few pixels they give way to their mean tone.
 */
import type { Layer } from '@deck.gl/core';
import { countryTone, FIELD_TONES, LAND, LOWLAND, OPEN_GRASS, TOWN_PAVED, WOODLAND } from '../palette';
import { CANOPY_GLSL, CROWN_CELL_M, LOD_GLSL, CROWN_DEEP } from './canopy';
import { LookExtension, lookModule } from './uniforms';
import { YARD_GLSL } from './yard';

const v3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;

/** Soft data edges (illustrative, # heuristic): where a fragment reads a 20 m raster is moved by a smooth noise about
 *  EDGE_WARP_SCALE cells across, by up to about EDGE_WARP_AMP cells, so an edge drawn where the raster crosses a year
 *  or a share wanders instead of stepping along the grid. It fades out where the noise would be under a pixel, and
 *  with illustrative detail off nothing is moved. look/ground.ts uses it too. */
export const EDGE_WARP_SCALE = 1.7;
export const EDGE_WARP_AMP = 0.55;
/** GLSL: `edge_warp(p, cell)`, the offset in metres for world point p on a raster of `cell` metres. It takes
 *  derivatives, so it is called in uniform control flow. Needs the look module. */
export const EDGE_WARP_GLSL = /* glsl */ `${LOD_GLSL}float ew_hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453123); }
float ew_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(ew_hash(i), ew_hash(i + vec2(1.0, 0.0)), u.x), mix(ew_hash(i + vec2(0.0, 1.0)), ew_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
vec2 edge_warp(vec2 p, float cell) {
  vec2 q = p / (cell * ${EDGE_WARP_SCALE.toFixed(2)});
  float lod = 1.0 - smoothstep(0.25, 0.5, CAN_LODW * max(fwidth(q.x), fwidth(q.y)));
  // two octaves, centred on zero; their sum spans about -0.75..0.75
  vec2 n = vec2(ew_noise(q), ew_noise(q + vec2(17.3, 5.1))) + 0.5 * vec2(ew_noise(q * 2.7 + 3.0), ew_noise(q * 2.7 + 9.0)) - 0.75;
  return n * ${(EDGE_WARP_AMP / 0.75).toFixed(4)} * cell * lod * step(0.5, look.illustrative);
}
// and a smooth read: four linear taps half a cell apart, so a contour is rounded at any distance, including where the
// warp has faded out (a pitched view shrinks cells in one screen direction first). Plain read with the switch off.
vec4 edge_read(sampler2D t, vec2 uv) {
  vec2 hc = 0.5 / vec2(textureSize(t, 0));
  if (look.illustrative < 0.5) return texture(t, uv);
  return 0.25 * (texture(t, uv + vec2(-hc.x, -hc.y)) + texture(t, uv + vec2(hc.x, -hc.y))
               + texture(t, uv + vec2(-hc.x, hc.y)) + texture(t, uv + vec2(hc.x, hc.y)));
}
`;

const NOISE = /* glsl */ `
float lc_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float lc_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(lc_hash(i), lc_hash(i + vec2(1.0, 0.0)), u.x), mix(lc_hash(i + vec2(0.0, 1.0)), lc_hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/** countryTone as a GLSL expression in look.year: piecewise linear through samples every 25 years. */
function beyondTone(woodRuleOn: boolean): string {
  const years = Array.from({ length: 19 }, (_, i) => 1600 + 25 * i);   // 1600 .. 2050
  let expr = v3(countryTone(years[0], woodRuleOn));
  for (let i = 1; i < years.length; i++) {
    expr = `mix(${expr}, ${v3(countryTone(years[i], woodRuleOn))}, clamp((look.year - ${years[i - 1].toFixed(1)}) / 25.0, 0.0, 1.0))`;
  }
  return expr;
}

/** `size`: the image's width and height in metres (for the wood's edge, look/canopy.ts). */
export interface LandCoverOpts { year0: number; yearSpan: number; woodRuleOn: boolean; size?: [number, number] }

export class LandCoverExtension extends LookExtension<LandCoverOpts> {
  static extensionName = 'LandCoverExtension';
  getShaders(this: Layer, extension: LandCoverExtension): object {
    const { year0, yearSpan, woodRuleOn } = extension.opts;
    const [sizeX, sizeY] = extension.opts.size ?? [1, 1];
    const [pa, pb, hay, plough] = FIELD_TONES;
    // the mean field tone, for distances where the pattern is under a few pixels
    const mean = [0, 1, 2].map(k => 0.25 * pa[k] + 0.25 * pb[k] + 0.25 * hay[k] + 0.25 * plough[k]);
    const year = (ch: string) => `(${ch} > 0.998 ? 1.0e5 : ${year0.toFixed(1)} + ${ch} * 255.0 / 254.0 * ${yearSpan.toFixed(1)})`;
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 lc_world;',
        'vs:#main-end': '  lc_world = positions.xy;\n',
        'fs:#decl': `in vec2 lc_world;\n${NOISE}${CANOPY_GLSL}${EDGE_WARP_GLSL}${YARD_GLSL}`,
        'fs:#main-end': /* glsl */ `
  {
    // soft data edges: the raster is read at a point moved by a smooth noise (EDGE_WARP_GLSL)
    float lc_cell = ${sizeX.toFixed(1)} / float(textureSize(bitmapTexture, 0).x);
    vec2 lc_w = edge_warp(lc_world, lc_cell);
    vec2 lc_uv = vTexCoord + vec2(lc_w.x / ${sizeX.toFixed(1)}, -lc_w.y / ${sizeY.toFixed(1)});
    vec4 lc = edge_read(bitmapTexture, lc_uv);
    float yr = look.year;
    float clearY = ${year('lc.r')};
    vec3 yard = yard_tone(lc_world);   // takes derivatives
    // level-of-detail weights use derivatives, so they are taken here, in uniform control flow (look/canopy.ts)
    float lodWood = can_lod(lc_world, ${CROWN_CELL_M.toFixed(1)});
    float lodHedge = can_lod(lc_world, 9.0);
    ${woodRuleOn ? `
    // the wood one tree height toward the sun, for the shade a wood throws on cleared ground beside it
    vec2 toSun = normalize(-look.sunDir.xy) * 24.0;
    vec4 lcs = edge_read(bitmapTexture, lc_uv + vec2(toSun.x / ${sizeX.toFixed(1)}, -toSun.y / ${sizeY.toFixed(1)}));` : ''}
    vec3 plain = ${v3(LAND)};
    vec3 c = plain;
    if (look.illustrative > 0.5) {
      // fields: rectangles about 340 by 190 m in offset rows. Each tract of about 1.4 km takes one direction, so fields
      // lie parallel within it and turn at its edge, and never sit on the street grid (DESIGN.md 7)
      float ang = 0.35 + (lc_hash(floor(lc_world / 1400.0) + 11.0) - 0.5) * 1.4;
      mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
      vec2 p = rot * lc_world;
      vec2 fs = vec2(340.0, 190.0);
      float row = floor(p.y / fs.y);
      float sx = p.x + lc_hash(vec2(row, 3.0)) * fs.x;
      vec2 id = vec2(floor(sx / fs.x), row);
      vec2 fr = vec2(fract(sx / fs.x), fract(p.y / fs.y));
      float t = lc_hash(id + 7.0);
      vec3 field = t < 0.25 ? ${v3(pa)} : t < 0.5 ? ${v3(pb)} : t < 0.75 ? ${v3(hay)} : ${v3(plough)};
      float edge = 1.0 - smoothstep(0.0, 0.035, min(min(fr.x, 1.0 - fr.x), min(fr.y, 1.0 - fr.y)));
      field *= 1.0 - 0.10 * edge;                                     // hedge lines a shade darker
      // trees along some stretches of hedge (# heuristic: a texture that says "farmland", not a record of any hedge)
      float hedgeTrees = edge * lodHedge;
      if (hedgeTrees > 0.0) {
        hedgeTrees *= smoothstep(0.40, 0.56, can_noise(lc_world / 55.0 + 9.0));
        field = mix(field, ${v3(WOODLAND)} * can_crowns(lc_world, 9.0, lodHedge), 0.9 * hedgeTrees);
      }
      field = mix(${v3(mean)}, field, 0.6);                           // softened, so the country does not compete with the town
      float px = CAN_LODW * max(fwidth(p.x / fs.x), fwidth(p.y / fs.y));
      field = mix(${v3(mean)}, field, 1.0 - smoothstep(0.15, 0.35, px));  // level of detail (DESIGN.md 10.1)
      field = mix(field, ${v3(OPEN_GRASS)}, smoothstep(0.1, 0.4, lc.b));   // inside the city: grass, not farmland
      vec3 before = plain;
      if (${woodRuleOn ? 'true' : 'false'}) {
        float m = (0.90 + 0.20 * lc_noise(lc_world / 26.0)) * (0.95 + 0.10 * lc_noise(lc_world / 140.0));
        float lodM = 1.0 - smoothstep(0.15, 0.35, CAN_LODW * fwidth(lc_world.x / 26.0));
        before = ${v3(WOODLAND)} * mix(1.0, m, lodM);
      }
      float cleared = smoothstep(clearY, clearY + 4.0, yr);
      ${woodRuleOn ? /* glsl */ `
      // woodland drawn as crowns where it still stands (look/canopy.ts), and a wood's thickness: it throws shade on
      // cleared ground on its side away from the sun, and its sunward edge is lit
      // near, the crowns take over from the mottle as they come over the level-of-detail limit, in the 3D crowns' tone
      if (cleared < 1.0) before = ${v3(WOODLAND)} * mix(before / ${v3(WOODLAND)}, vec3(${CROWN_DEEP.toFixed(2)} * can_crowns(lc_world, ${CROWN_CELL_M.toFixed(1)}, lodWood)), lodWood);
      c = mix(before, field, cleared);
      float clearS = ${year('lcs.r')};
      float woodS = 1.0 - smoothstep(clearS, clearS + 4.0, yr), wood = 1.0 - cleared;
      c *= 1.0 - 0.15 * clamp(woodS - wood, 0.0, 1.0);
      c *= 1.0 + 0.06 * clamp(wood - woodS, 0.0, 1.0);` : 'c = mix(before, field, cleared);'}
      c = mix(c, ${v3(LOWLAND)}, smoothstep(0.6, 0.9, lc.b));        // marsh and meadow
      // near the image's edge, ease to the tone the land beyond it takes this year (palette.ts countryTone, sampled
      // every 25 years and interpolated here, so the year is never compiled into the shader)
      vec3 beyond = ${beyondTone(woodRuleOn)};
      float e = min(min(vTexCoord.x, 1.0 - vTexCoord.x), min(vTexCoord.y, 1.0 - vTexCoord.y));
      c = mix(beyond, c, smoothstep(0.0, 0.12, e));
    }
    // paved and bare ground, in the town ground's own tone (look/ground.ts), so it runs on from the ground near buildings
    c = mix(c, mix(${v3(TOWN_PAVED)}, yard, step(0.5, look.illustrative)), smoothstep(0.3, 0.7, lc.g));
    fragColor = vec4(c, 1.0);
  }
`,
      },
    };
  }
}
