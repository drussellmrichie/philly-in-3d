/**
 * Building surfaces (DESIGN.md 10.3): walls and roofs toned by the classes the pipeline gives each building
 * (pipeline/materials.py; look/materials.ts `surfaceArrays`), a later wall or roof surface that comes in at its own year,
 * pitched roofs shown by light along a ridge, storeys and bays drawn on the walls, a darker foot, a lighter parapet
 * line, a soft weathering mottle, and a little variety from house to house. Facade patterns obey the level-of-detail
 * rule (10.1): drawn only where one period covers more than 2 to 4 pixels, and replaced by their mean tone below that.
 * Everything but the tones is illustrative detail.
 *
 * Per vertex, besides `buildingLook` (look/materials.ts): three unorm8 x 4 attributes, 12 bytes (DESIGN.md 10.6):
 *   surfWall   rgb the wall tone today; a the year byte of the change (0 none, else year - SURF_YEAR0)
 *   surfRoofA  rgb the roof tone when built; a, per vertex, the code of the wall from this vertex to the next
 *              (pipeline/walls.py: 0 not judged, 1 front, 2 party, 3 other, 4 + h party against a podium h m tall,
 *              255 other, with a surveyed painted base;
 *              layers.ts withWallCodes)
 *   surfRoofB  rgb the roof tone today; a 1 to BASE_CODE_MAX on a surveyed facade with a painted base, its height in BASE_STEP_M,
 *              with surfWall's rgb the base's colour (look/materials.ts surveyedTone); a FINISH code on a front painted
 *              or refaced by rule, with surfWall's rgb its tone (look/fronts.ts); else 0 (the roof switches at
 *              surfWall's year)
 * The wall tone when built is the layer's fill colour.
 */
import type { Layer } from '@deck.gl/core';
import { CURTAIN_MULLION_M } from './landmarks';

/** Curtain-wall rhythms (illustrative, # heuristic): each glass front takes one by a hash of the building, so towers
 *  do not all share one grid. Per rhythm: its share, mullion spacing (m), the height within a storey where the
 *  spandrel at the floor slab starts (it ends at 0.985), and whether every FIN_EVERY-th mullion is a deeper fin.
 *  Banded: narrow panes over a deep spandrel. Floor to ceiling: wide panes, a thin slab edge. Finned: narrow panes
 *  between deeper vertical fins. */
export const CURTAIN_RHYTHMS = [
  { share: 0.45, mullion: CURTAIN_MULLION_M, spandrel: 0.71, fin: false },
  { share: 0.35, mullion: 2 * CURTAIN_MULLION_M, spandrel: 0.88, fin: false },
  { share: 0.20, mullion: CURTAIN_MULLION_M, spandrel: 0.76, fin: true },
];
export const FIN_EVERY = 4;
/** The brightness a curtain wall's glass is held up to before its reflections, as far as its own tint allows. # heuristic, by
 *  eye: below it a dark glass tower in shade reads as a hole in the city. */
const GLASS_FLOOR = 0.34;
const RH = CURTAIN_RHYTHMS;
import { BASE_CODE_MAX, BASE_STEP_M, MODEL_WINDOWS, PLAIN_PATTERN, SHOP_MIN_TOP_M, SURF_YEAR0, TALL_FROM_M } from './materials';
import { BAY, BAY_SHADE, FINISH, GROUND_FACING_M, PALE_FRONT } from './fronts';
import { FACADE_NEAR, NEAR_GRADE, ROOF_CALM, SHADE } from '../palette';
import { ROOF_LIGHT_GLSL } from './roof_light';
import { LookExtension, lookModule } from './uniforms';
import { FACADE, FACADE_GLSL, facadeParts, FC_ROW_GLSL } from './facade';

/** Pitch used to light the two slopes of a pitched roof (degrees). */
export const ROOF_PITCH_DEG = 35;
/** A later surface comes in over this many years, like every other change in the scene (DESIGN.md 10.1). */
export const SWITCH_YEARS = 1.5;
/** A house's front door (DESIGN.md 10.3, walls): width, and the height of its foot (a step) and head (m). # heuristic:
 *  no source for Philadelphia door sizes is used; a 1 m door, 2.3 m tall, over a step. */
export const DOOR_W_M = 1.0, DOOR_SILL_M = 0.15, DOOR_HEAD_M = 2.45;
/** Window bay (m) on brick walls of material 0 and 1, the only ones with doors (FS_MAIN_END's window pattern). */
export const HOUSE_BAY_M = [2.6, 3.2] as const;

/** Which end bay a row house's door takes: the parity of its wall's first vertex in scene metres. It is an integer
 *  hash, so TypeScript reads the same bit from the bundle's float32 positions as the shader does (VS_MAIN_END). */
export const doorAtEnd = (x0: number, y0: number): boolean => ((Math.floor(x0) + Math.floor(y0)) & 1) === 1;

/** The door rule (DESIGN.md 10.3, walls), for anything drawn at a house's door (the front steps, scene/streets.ts).
 *  The shader's copy in FS_MAIN_END must match. A house front (wall code 1) of brick (material 0 or 1), over
 *  4 m tall, has one door on its ground floor. The wall is cut into n = max(1, round(len / bay))
 *  bays; a detached house's door is in the middle bay, a row house's in the first or last bay by `doorAtEnd`.
 *  Returns the door's centre along the wall from its first vertex (m), or null where there is none. */
export function doorAlong(o: { len: number; material: number; row: boolean; front: boolean; top: number; x0: number; y0: number }): number | null {
  if (!o.front || o.material > 1.5 || o.top <= 4) return null;
  const bay = HOUSE_BAY_M[o.material < 0.5 ? 0 : 1];
  const n = Math.max(1, Math.floor(o.len / bay + 0.5));
  const db = o.row ? (doorAtEnd(o.x0, o.y0) ? n - 1 : 0) : Math.floor(n * 0.5);
  return (db + 0.5) * (o.len / n);
}
/** Share of the wall tone mixed into a brick building's roof, so the city stays a little warm from above. # heuristic */
export const ROOF_WARM_MIX = 0.04;

const VS_DECL = /* glsl */ `${ROOF_LIGHT_GLSL}
in vec3 buildingLook;
in vec4 surfWall;
in vec4 surfRoofA;
in vec4 surfRoofB;
${FACADE_GLSL}${FC_ROW_GLSL}
out vec4 bl_wall;        // along the wall (m), up the wall (m), wall length (m; < 0 on roofs), building height (m)
out float bl_side;       // signed distance across the ridge (m)
out vec4 bl_info;        // material, roof class, in the plain model tone (1), a shop below (1)
out vec2 bl_slopes;      // roofs: brightness of the two slopes of a pitched roof, relative to a flat roof;
                         // walls: blank up to this height (m; 0 none, 1e4 all), front (0 no, 0.5 not judged,
                         // 1 front, 2 a row's front)
out vec4 sf_tex;         // weathering coordinates (m), on walls whether a shop has an awning, the door end (doorAtEnd), and the row's hash; per-building seed
out vec3 bl_n;           // surface normal (common space; walls only, up on roofs)
out vec3 bl_v;           // surface to camera (common space)
out vec4 bl_base;        // walls: a surveyed painted base's colour over the wall's (rgb) and its height (m; 0 none)
`;

/** The steps of a measured roof from far off: how far they ease toward the roof's tone, over which sizes on screen (CSS pixels a metre), and the
 *  shade they keep. # heuristic */
const ROOF_STEP = { most: 0.85, px: [1.2, 6.0], shade: 0.86 };

const VS_MAIN_END = /* glsl */ `
  {
    // rise (DESIGN.md 10.1): the height grows with the data filter's soft edge (1.5 years after the start, and sinks
    // over the 1.5 before the end); a building with a sourced construction start grows from it to completion
    float code = buildingLook.x;
    float riseQ = floor(code / 64.0 + 0.0078);
    code -= riseQ * 64.0;
    float bl_k = dataFilter_value;
    if (riseQ > 0.5) bl_k = min(bl_k, clamp((look.year - filterValues.x) / (riseQ * 0.25), 0.0, 1.0));
    float model = surfRoofB.a > 0.99 ? 1.0 : 0.0;   // a model building (look/materials.ts MODEL_FLAG)
    float rest = floor(code / 2.0 + 0.25);
    float roofClass = mod(rest, 4.0);
    float material = floor(rest / 4.0 + 0.0625);
    bl_info = vec4(material, roofClass, model, mod(code, 2.0));
    vec2 nn = vec2(cos(buildingLook.y), sin(buildingLook.y));
    float sf_seed = fract(sin(buildingLook.z * 0.0137 + buildingLook.y * 91.7) * 43758.5453);
    vec3 base = max(fillColors.rgb, vec3(0.02));
    // a later surface comes in at its year (0: none)
    float sy = surfWall.a * 255.0;
    float wk = sy > 0.5 ? clamp((look.year - (${SURF_YEAR0.toFixed(1)} + sy)) / ${SWITCH_YEARS.toFixed(1)}, 0.0, 1.0) : 0.0;
    float rk = wk;
    vec3 wallTone = mix(fillColors.rgb, surfWall.rgb, wk);
    bl_base = vec4(1.0, 1.0, 1.0, 0.0);
#ifdef IS_SIDE_VERTEX
    float len = length(nextVertexPositions.xy - vertexPositions.xy);
    bl_wall = vec4(positions.x * len, elevations * positions.y * bl_k, len, elevations * bl_k);
    vec3 bl_p = mix(vertexPositions, nextVertexPositions, positions.x);
    bl_p.z = elevations * positions.y * bl_k;
#ifdef TG_BASE
    bl_p.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    vec3 bl_low = mix(vertexPositions64Low, nextVertexPositions64Low, positions.x);
    bl_side = 0.0;
    // on walls, bl_slopes.x flags a blank wall and bl_slopes.y a front, from the wall's code (pipeline/walls.py). A
    // party wall is blank. A row's side wall, along its long axis (materials.ts ROW_FLAG), is blank unless it fronts a
    // street (a corner house): the end wall of a row was built to be shared. Walls not judged keep the long-axis rule.
    vec2 bl_dir = nextVertexPositions.xy - vertexPositions.xy;
    float bl_row = buildingLook.y > 8.0 ? 1.0 : 0.0;
    float bl_long = bl_row > 0.5 && abs(dot(bl_dir, nn)) > 0.8 * length(bl_dir) ? 1.0 : 0.0;
    // bl_slopes.x is the height (m) up to which the wall is blank: a party wall to the top, a wall against a podium
    // (code 4 + h) to the podium's h, here scaled with the building's rise
    float wc = surfRoofA.a * 255.0;
    // a surveyed painted base is on its building's fronts and on the walls coded 255, which are otherwise as code 3
    float bl_based = wc > 254.5 || (wc > 0.5 && wc < 1.5) ? 1.0 : 0.0;
    if (wc > 254.5) wc = 3.0;
    float bl_step = wc > 253.5 ? 1.0 : 0.0;   // a measured roof's step or party wall (scene/measured.ts STEP_CODE)
    if (bl_step > 0.5) wc = 2.0;
    float bl_party = wc > 3.5 ? (wc - 4.0) * bl_k
      : (wc > 1.5 && wc < 2.5 ? (elevations > ${FACADE.tallM.toFixed(1)} ? ${FACADE.lotM.toFixed(1)} : 1.0e4) : (wc > 0.5 && wc < 1.5 ? 0.0 : bl_long * 1.0e4));
    float bl_front = wc < 0.5 ? 0.5 : (wc < 1.5 ? 1.0 + bl_row : 0.0);
    bl_slopes = vec2(bl_party, bl_front);
    vColor.rgb *= wallTone / base;
    // a surveyed painted base (look/materials.ts surfaceArrays): surfWall carries its colour, with no year (sy is 0, so
    // the wall is the fill colour), and the alpha of surfRoofB its height; rising with the building
    float bl_bc = surfRoofB.a * 255.0;
    if (bl_based > 0.5 && bl_bc > 0.5 && bl_bc < ${BASE_CODE_MAX}.5) bl_base = vec4(surfWall.rgb / max(wallTone, vec3(0.02)), bl_bc * ${BASE_STEP_M.toFixed(3)} * bl_k);
    // a front painted or refaced by rule (look/fronts.ts), on street fronts alone: a height far over the top for the whole
    // front, the facing's height, or less than zero for a bay (the shader below)
    float bl_finish = look.illustrative > 0.5 && wc > 0.5 && wc < 1.5 && bl_bc > ${FINISH.front - 0.5} && bl_bc < ${FINISH.upper}.5 ? 1.0 : 0.0;
    if (bl_finish > 0.5) bl_base = vec4(surfWall.rgb / max(wallTone, vec3(0.02)), bl_bc < ${FINISH.front}.5 ? 1.0e3 : (bl_bc < ${FINISH.ground}.5 ? ${GROUND_FACING_M.toFixed(2)} * bl_k : -1.0));
    // a row house's door end: doorAtEnd, from the wall's first vertex (scene metres), as TypeScript computes it
    float bl_dend = float((int(floor(vertexPositions.x)) + int(floor(vertexPositions.y))) & 1);
    sf_tex = vec4(bl_wall.xy, fc_awning(vertexPositions.xy, sf_seed) * 4.0 + bl_dend * 2.0 + fc_row(fillColors.rgb), sf_seed);   // an awning, the door end, and the row's own hash
#else
    bl_wall = vec4(0.0, elevations * bl_k, -1.0, elevations * bl_k);
    vec3 bl_p = vertexPositions;
    bl_p.z = solidPolygon.extruded ? elevations * bl_k : 0.0;
#if ${facadeParts.parapet ? 1 : 0}
    // a flat roof lies a little below the walls' top, which so stands round it as a parapet and between houses as a party
    // wall (look/facade.ts FACADE.parapet); the measured height stays the wall's
    if (look.illustrative > 0.5 && roofClass > 0.5 && solidPolygon.extruded) bl_p.z -= clamp(elevations * ${FACADE.parapet.share.toFixed(3)}, ${FACADE.parapet.minM.toFixed(2)}, ${FACADE.parapet.maxM.toFixed(2)}) * bl_k;
#endif
#ifdef TG_BASE
    bl_p.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    vec3 bl_low = vertexPositions64Low;
    bl_side = dot(nn, vertexPositions.xy) - buildingLook.z;
    bl_slopes = vec2(1.0);
    // roofs: texture coordinates across and along the ridge
    sf_tex = vec4(dot(nn, vertexPositions.xy), dot(vec2(-nn.y, nn.x), vertexPositions.xy), 0.0, sf_seed);
    if (solidPolygon.extruded) {
      if (roofClass < 0.5) {
        float p = radians(${ROOF_PITCH_DEG.toFixed(1)});
        vec3 L = -look.sunDir.xyz;
        float flat_ = 0.55 + 0.65 * max(L.z, 0.0);
        bl_slopes = vec2(0.55 + 0.65 * max(dot(vec3(nn * sin(p), cos(p)), L), 0.0),
                         0.55 + 0.65 * max(dot(vec3(-nn * sin(p), cos(p)), L), 0.0)) / flat_;
      }
    }
#endif
#ifdef IS_SIDE_VERTEX
    vec2 bl_d = nextVertexPositions.xy - vertexPositions.xy;
    bl_n = project_normal(vec3(bl_d.y, -bl_d.x, 0.0));
    // walls differ a little from house to house; more at block scale, where a house is 60 to 150 px wide
    if (look.illustrative > 0.5) vColor.rgb *= 1.0 + (sf_seed - 0.5) * mix(0.08, ${NEAR_GRADE.spread.toFixed(3)}, look.near);
    // a wall out of the sun keeps its material's color (palette.ts SHADE): constant over a wall, so it costs a vertex.
    // Outlines run clockwise (layers.ts _windingOrder), so outward is to the left of the wall's direction
    {
      float sh = 1.0 - smoothstep(0.0, ${SHADE.sunFull.toFixed(2)}, dot(normalize(vec2(-bl_d.y, bl_d.x) + 1e-6), -look.sunDir.xy));
      float l = dot(vColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      // a tall building's pale wall is lifted instead, or buff would go brown (SHADE.pale): by its tone, so brown brick is not
      float toneL = dot(wallTone, vec3(0.2126, 0.7152, 0.0722));
      float pale = elevations > ${TALL_FROM_M.toFixed(1)} && (material < 3.5 || material > 5.5) && model < 0.5
        ? smoothstep(${SHADE.pale.from.toFixed(3)}, ${SHADE.pale.full.toFixed(3)}, toneL) : 0.0;
      vec3 c = max(vec3(l) + (vColor.rgb - l) * mix(${SHADE.chroma.toFixed(2)}, ${SHADE.pale.chroma.toFixed(2)}, pale), vec3(0.0))
        * mix(vec3(${SHADE.bounce.map(v => v.toFixed(3)).join(', ')}), vec3(${SHADE.pale.bounce.map(v => v.toFixed(3)).join(', ')}) * clamp(${SHADE.pale.hold.toFixed(2)} / max(toneL, 0.01), 1.0, 1.2), pale);
      // a finish is its own color out of the sun, and not a share of the brick's (bl_base is what the brick is multiplied by)
      if (bl_finish > 0.5) {
        vec3 f = vColor.rgb * bl_base.rgb; float fl = dot(f, vec3(0.2126, 0.7152, 0.0722));
        float light = smoothstep(${PALE_FRONT.from.toFixed(3)}, ${PALE_FRONT.full.toFixed(3)}, dot(surfWall.rgb, vec3(0.2126, 0.7152, 0.0722)));
        f = mix(f, max(vec3(fl) + (f - fl) * mix(${SHADE.chroma.toFixed(2)}, ${PALE_FRONT.chroma.toFixed(2)}, light), vec3(0.0))
          * mix(vec3(${SHADE.bounce.map(v => v.toFixed(3)).join(', ')}), vec3(${PALE_FRONT.bounce.map(v => v.toFixed(3)).join(', ')}), light), sh);
        bl_base.rgb = f / max(mix(vColor.rgb, c, sh), vec3(0.005));
      }
      vColor.rgb = mix(vColor.rgb, c, sh);
    }
#else
    bl_n = vec3(0.0, 0.0, 1.0);
    // roofs differ more from house to house than walls do: coatings of different ages and colours
    if (solidPolygon.extruded) {
      vec3 roof = mix(surfRoofA.rgb, surfRoofB.rgb, rk);
      if (material < 0.5) roof = mix(roof, wallTone, ${ROOF_WARM_MIX.toFixed(2)});
      vColor.rgb = roof_lit(roof * (look.illustrative > 0.5 ? 1.0 + (sf_seed - 0.5) * 0.22 : 1.0));
    }
#endif
    bl_v = project.cameraPosition - project_position(vec4(bl_p, 1.0), bl_low).xyz;
    // a height below zero: a block that a near model stands for (detail/sink.ts, detail/film_blocks.ts), left out
    gl_Position = dataFilter_value == 0.0 || elevations < 0.0 ? vec4(0.0)
      : project_position_to_clipspace(bl_p, bl_low, vec3(0.0), geometry.position);
#ifdef IS_SIDE_VERTEX
    // the steps of a measured roof ease toward the roof's own tone as they shrink on the screen, and their coping with them
    if (bl_step > 0.5) {
      float ppm = project.commonUnitsPerMeter.z * project.scale * project.focalDistance / max(gl_Position.w, 1e-6);   // CSS pixels a metre
      float soft = ${ROOF_STEP.most.toFixed(2)} * (1.0 - smoothstep(${ROOF_STEP.px[0].toFixed(1)}, ${ROOF_STEP.px[1].toFixed(1)}, ppm));
      vec3 roof = mix(surfRoofA.rgb, surfRoofB.rgb, rk);
      if (material < 0.5) roof = mix(roof, wallTone, ${ROOF_WARM_MIX.toFixed(2)});
      vColor.rgb = mix(vColor.rgb, roof_lit(roof) * ${ROOF_STEP.shade.toFixed(2)}, soft);
      bl_slopes.x *= 1.0 + soft;
    }
#endif
  }
`;

const FS_DECL = /* glsl */ `
in vec4 bl_wall;
in float bl_side;
in vec4 bl_info;
in vec2 bl_slopes;
in vec4 sf_tex;
in vec3 bl_n;
in vec3 bl_v;
in vec4 bl_base;
${FACADE_GLSL}
float sf_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float sf_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(sf_hash(i), sf_hash(i + vec2(1.0, 0.0)), f.x), mix(sf_hash(i + vec2(0.0, 1.0)), sf_hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// a line of half-width w (in units of the period) at each integer of t, anti-aliased, faded out below the level of detail
float bl_lines(float t, float w) {
  float px = fwidth(t);
  float d = min(fract(t), 1.0 - fract(t));
  float lod = 1.0 - smoothstep(0.25, 0.5, px);
  return (1.0 - smoothstep(w - px, w + px, d)) * lod;
}
`;

/** Window pattern by material: storey (m), bay (m), window inset across the bay, sill and head within the storey. */
const FS_MAIN_END = /* glsl */ `
  // a painted base (look/materials.ts surfaceArrays) on the walls
  // that carry it (the vertex shader's bl_based), up to its height. Evidence for its building, so drawn with illustrative detail on and off. fwidth is taken before the branch (CLAUDE.md, gotchas).
  float bl_bpx = fwidth(bl_wall.y);
  float bl_bpu = fwidth(bl_wall.x);
  if (bl_base.a > 0.0 && bl_wall.z > 0.0) {
    float k = 1.0 - smoothstep(bl_base.a - bl_bpx, bl_base.a + bl_bpx, bl_wall.y);
    fragColor.rgb *= mix(vec3(1.0), bl_base.rgb, k);
  } else if (bl_base.a < 0.0 && bl_wall.z > 0.0) {
    // a pale upper storey (look/fronts.ts FINISH.upper), in from the party walls, with its shadow under it
    float e = max(bl_bpx, 0.01), eu = max(bl_bpu, 0.01), hi = bl_wall.w - ${BAY.under.toFixed(2)}, in_ = min(bl_wall.x, bl_wall.z - bl_wall.x);
    float side = smoothstep(${BAY.side.toFixed(2)} - eu, ${BAY.side.toFixed(2)} + eu, in_), up = smoothstep(${BAY.from.toFixed(2)} - e, ${BAY.from.toFixed(2)} + e, bl_wall.y);
    float k = side * up * (1.0 - smoothstep(hi - e, hi + e, bl_wall.y));
    float under = side * (1.0 - up) * smoothstep(${(BAY.from - BAY.lip).toFixed(2)} - e, ${(BAY.from - BAY.lip).toFixed(2)} + e, bl_wall.y);
    fragColor.rgb *= mix(vec3(1.0), bl_base.rgb, k) * (1.0 - ${BAY_SHADE.toFixed(2)} * under);
  }
  if (look.illustrative > 0.5) {
    float material = bl_info.x, roofClass = bl_info.y, model = bl_info.z, shopBelow = bl_info.w;
    // faint windows on buildings in the plain model tone, as relief on a model (look/materials.ts MODEL_WINDOWS)
    float contrast = model > 0.5 ? ${MODEL_WINDOWS.toFixed(2)} : 1.0;
    // places of worship and stadiums: plain walls in their wall tone (look/materials.ts PLAIN_PATTERN)
    if (material > ${(PLAIN_PATTERN - 0.5).toFixed(1)}) contrast = 0.0;
    vec3 V = normalize(bl_v);
    if (bl_wall.z > 0.0) {
      float y = bl_wall.y, top = bl_wall.w;
      vec3 N = normalize(bl_n);
      if (dot(N, V) < 0.0) N = -N;
      vec3 R = reflect(-V, N);
      float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
      vec3 env = look_env(R, clamp(y / 160.0, 0.0, 1.0) * 0.6);
      // reflections are broken up by the neighbours and the sky: a slow mottle over the face, large enough to need no
      // level of detail
      env *= mix(0.80, 1.08, sf_noise(vec2(bl_wall.x / 22.0 + sf_tex.w * 17.0, y / 34.0)));
      vec3 wall = fragColor.rgb;
      // window pattern by material: storey (m), bay (m), window inset across the bay, sill and head within the storey
      float storey = 3.2, bay = ${HOUSE_BAY_M[0].toFixed(2)}, wu = 0.28, s0 = 0.30, s1 = 0.82; int mode = 0;
      if (material > 0.5 && material < 1.5) { storey = 3.0; bay = ${HOUSE_BAY_M[1].toFixed(2)}; wu = 0.32; }
      else if (material > 1.5 && material < 2.5) { storey = 4.2; bay = 3.6; wu = 0.30; s0 = 0.22; s1 = 0.86; }
      else if (material > 2.5 && material < 3.5) { storey = 3.9; bay = 3.6; wu = 0.18; s0 = 0.28; }
      else if (material > 3.5 && material < 4.5) { storey = 3.9; mode = 3; }
      else if (material > 4.5 && material < 5.5) { mode = 2; }
      else if (material > 5.5 && material < 6.5) {   // precast: ribbon windows on half, punched windows on the other half, by building
        if (sf_tex.w < 0.5) { storey = 3.7; mode = 1; s0 = 0.40; s1 = 0.80; }
        else { storey = 3.6; bay = 1.6; wu = 0.14; s0 = 0.30; s1 = 0.80; }
      }
      // a big front's order (look/facade.ts): paired windows, piers with recessed spandrels, or wide triple windows
      float fc_big = ${facadeParts.fronts ? '1.0' : '0.0'} * step(${FACADE.bigFromM.toFixed(1)}, top) * step(material, 3.5) * (1.0 - step(1.5, float(mode)));
      float k1 = fract(sf_tex.w * 31.7), fc_aw = step(3.5, sf_tex.z), fc_de = step(1.5, sf_tex.z - 4.0 * fc_aw), fc_rk = sf_tex.z - 4.0 * fc_aw - 2.0 * fc_de, k2 = fc_rk, k3 = fract(fc_rk * 17.3);
      float fc_order = fc_big < 0.5 ? 0.0 : (k1 < ${FACADE.orders[0].toFixed(2)} ? 1.0 : (k1 < ${(FACADE.orders[0] + FACADE.orders[1]).toFixed(2)} ? 2.0 : (k1 < ${FACADE.orders.reduce((a, b) => a + b, 0).toFixed(2)} ? 3.0 : 4.0)));
      if (fc_order > 0.5) {
        vec2 b = fc_order < 1.5 ? vec2(${FACADE.bays[0].map(v => v.toFixed(2)).join(', ')}) : (fc_order < 2.5 ? vec2(${FACADE.bays[1].map(v => v.toFixed(2)).join(', ')}) : (fc_order < 3.5 ? vec2(${FACADE.bays[2].map(v => v.toFixed(2)).join(', ')}) : vec2(${FACADE.bays[3].map(v => v.toFixed(2)).join(', ')})));
        bay = b.x; wu = b.y;
        if (fc_order < 3.5) { s0 = 0.26; s1 = 0.80; }
      }
      float n = max(1.0, floor(bl_wall.z / bay + 0.5));
      if (fc_order > 0.5 && fc_order < 1.5) n = 2.0 * max(1.0, floor(n * 0.5 + 0.5));
      float u = bl_wall.x / (bl_wall.z / n), v = y / storey;
      // party walls are blank up to bl_slopes.x (to the top, or to a podium's roof): whole storeys, so no window is cut
      contrast *= step(ceil(bl_slopes.x / storey - 0.05), floor(v));
      float pxu = fwidth(u), pxv = fwidth(v), pxy = fwidth(y);
      float fu = fract(u), fv = fract(v);
      // paired: the two windows of a pair stand toward each other
      if (fc_order > 0.5 && fc_order < 1.5) fu += (mod(floor(u), 2.0) < 0.5 ? -1.0 : 1.0) * 0.5 * (wu - 0.05);
      float aau = max(pxu, 0.003) * 0.6, aav = max(pxv, 0.003) * 0.6;   // edges a pixel wide
      float inU = smoothstep(wu - aau, wu + aau, fu) * (1.0 - smoothstep(1.0 - wu - aau, 1.0 - wu + aau, fu));
      float inV = smoothstep(s0 - aav, s0 + aav, fv) * (1.0 - smoothstep(s1 - aav, s1 + aav, fv));
      float rows = step(floor(v) + 1.0, top / storey + 0.001);
      // window glass: a dark room behind it, and what it reflects, more of it at a glancing view
      vec3 winC = mix(vec3(0.09, 0.10, 0.11), env, 0.22 + 0.60 * fres);
      if (mode == 3) {
        // curtain wall: the whole wall is glass, its tint lit by the sun, with opaque spandrels at each floor slab, in
        // one of the CURTAIN_RHYTHMS by a hash of the building
        float rh = fract(sf_tex.w * 7.13 + 0.37);
        float mul = ${RH[0].mullion.toFixed(2)}, sp0 = ${RH[0].spandrel.toFixed(3)}, fin = 0.0;
        if (rh >= ${RH[0].share.toFixed(3)} && rh < ${(RH[0].share + RH[1].share).toFixed(3)}) { mul = ${RH[1].mullion.toFixed(2)}; sp0 = ${RH[1].spandrel.toFixed(3)}; }
        else if (rh >= ${(RH[0].share + RH[1].share).toFixed(3)}) { mul = ${RH[2].mullion.toFixed(2)}; sp0 = ${RH[2].spandrel.toFixed(3)}; fin = 1.0; }
        // dark behind the glass, but not near black on a dark tint or in shade: held toward GLASS_FLOOR
        vec3 body = wall * clamp(${GLASS_FLOOR.toFixed(2)} / max(dot(wall, vec3(0.30, 0.59, 0.11)), 0.01), 0.55, 0.95);
        vec3 g = mix(body, env, 0.40 + 0.55 * fres);
        float spd = smoothstep(sp0 - pxv, sp0 + pxv, fv) * (1.0 - smoothstep(0.985 - pxv, 0.985 + pxv, fv));
        vec3 spC = sf_tex.w > 0.6 ? mix(wall, vec3(0.62), 0.4) : body * 0.80;   // light metal or dark glass spandrels
        float lodv = 1.0 - smoothstep(0.25, 0.5, pxv);
        vec3 c = mix(mix(g, spC, 0.985 - sp0), mix(g, spC, spd), lodv);   // far: the spandrels' mean share
        c *= 1.0 + 0.12 * bl_lines(bl_wall.x / mul, 0.05);
        // a fin: a lit face and its shadow beside it, so it reads as standing out from the glass
        float finU = bl_wall.x / (mul * ${FIN_EVERY.toFixed(1)});
        c *= 1.0 + fin * (0.18 * bl_lines(finU, 0.03) - 0.12 * bl_lines(finU - 0.06, 0.04));
        // panes are not quite flat, so neighbouring panes catch the light differently
        float pu = bl_wall.x / mul;
        float lodp = 1.0 - smoothstep(0.25, 0.5, max(fwidth(pu), pxv));
        c *= 1.0 + (sf_hash(floor(vec2(pu, v))) - 0.5) * 0.10 * lodp;
        fragColor.rgb = c;
      } else {
        float win, share, px;
        // the light on this wall, for parts that are not the wall's own color: near what deck.gl's lighting gives it
        float fc_lit = ${FACADE.light[0].toFixed(2)} + ${FACADE.light[1].toFixed(2)} * max(dot(-look.sunDir.xyz, N), 0.0);
        if (mode == 0) { win = inU * inV * rows; share = (1.0 - 2.0 * wu) * (s1 - s0); px = max(pxu, pxv); }
        else if (mode == 1) { win = inV * rows; share = s1 - s0; px = pxv; }
        else {
          win = smoothstep(top - 2.6, top - 2.5, y) * (1.0 - smoothstep(top - 1.1, top - 1.0, y)) * step(5.0, top);
          share = 0.0; px = pxy / 1.5;
        }
        // commercial fronts: a shop window and a sign band in place of the ground-floor windows
        float shopLod = 0.0, shopWall = 0.0, shop = 0.0, band = 0.0;
        // a shop below (a house or flat building the assessor records as mixed use) gets the same ground floor and keeps
        // its own windows above
        // on fronts (or walls not judged; a wall coded OTHER, as on walls that carry no
        // shopfront, takes none): a building flagged a shop (its shop bit, which a commercial one over 6 m has too) whose
        // wall reaches above the sign band, so a one-storey shop gets its window and sign too
        if (shopBelow > 0.5 && top > ${SHOP_MIN_TOP_M.toFixed(2)} && bl_slopes.y > 0.25) {
          shopLod = 1.0 - smoothstep(0.25, 0.5, pxy / 3.0); shopWall = 1.0;
          shop = smoothstep(0.40, 0.50, y) * (1.0 - smoothstep(3.20, 3.30, y));
          band = smoothstep(3.30, 3.40, y) * (1.0 - smoothstep(3.80, 3.90, y));
          win *= step(1.0, floor(v));
        }
        // a door on the ground floor of a house's front (DESIGN.md 10.3, walls): a row's in one end bay (doorAtEnd); a
        // detached house's in the middle bay. This is doorAlong's rule, which the front steps follow: keep the two alike. It replaces that bay's ground-floor window. It is about a metre wide, so
        // it is drawn only where a metre covers 2 to 4 px (the level-of-detail rule), and it is too small to move the
        // wall's mean tone. # heuristic: DOOR_* sizes.
        float door = 0.0, doorLod = 0.0, doorBay = 0.0;
        if (mode == 0 && material < 1.5 && bl_slopes.y > 0.75 && top > 4.0) {
          float bw = bl_wall.z / n;
          float db = bl_slopes.y > 1.5 ? (fc_de > 0.5 ? n - 1.0 : 0.0) : floor(n * 0.5);
          float inD = step(db - 0.5, floor(u)) * step(floor(u), db + 0.5);
          float hu = ${(DOOR_W_M / 2).toFixed(2)} / bw;
          door = inD * (1.0 - smoothstep(hu - pxu, hu + pxu, abs(fu - 0.5)))
               * smoothstep(${DOOR_SILL_M.toFixed(2)}, ${DOOR_SILL_M.toFixed(2)} + pxy, y)
               * (1.0 - smoothstep(${DOOR_HEAD_M.toFixed(2)} - pxy, ${DOOR_HEAD_M.toFixed(2)} + pxy, y));
          doorLod = 1.0 - smoothstep(0.25, 0.5, max(pxu * bw, pxy) / ${DOOR_W_M.toFixed(2)});
          doorBay = inD * (1.0 - step(1.0, floor(v)));
          win *= 1.0 - doorBay * doorLod;
        }
        float lod = 1.0 - smoothstep(0.25, 0.5, px);
        // rows and columns of windows go each at its own distance: a wall seen along its length keeps its rows as bands
        // after its columns have run together, and a wall seen from above its columns
        float farU = lod, farV = lod, winFar = mix(share, win, lod);
#if ${facadeParts.far ? 1 : 0}
        if (mode == 0 && min(pxu, pxv) < 0.5) {
          farU = 1.0 - smoothstep(0.25, 0.5, pxu); farV = 1.0 - smoothstep(0.25, 0.5, pxv);
          winFar = mix(1.0 - 2.0 * wu, inU, farU) * mix(s1 - s0, inV * rows, farV) * mix(1.0, win / max(inU * inV * rows, 1e-3), lod * step(1e-3, inU * inV * rows));
        }
#endif
#if ${facadeParts.windows ? 1 : 0}
        // sashes, blinds, and a different room behind each window (look/facade.ts), as their mean where they are too fine
        float fc_bw = bl_wall.z / n;
        winC = fc_window(winC, floor(vec2(u, v)) + floor(sf_tex.w * 251.0 + 0.5), (fu - wu) * fc_bw, (1.0 - wu - fu) * fc_bw, (fv - s0) * storey,
          (s1 - s0) * storey, max(pxu * fc_bw, pxy), fc_lit, k3, fc_order > 3.5 || (material > 2.5 && fc_order < 0.5) ? 3.0 : 1.0, mode == 0 ? 1.0 : 0.0);
#endif
        // near: the pattern; far: its mean tone, so a surface has the same average near and far (DESIGN.md 10.1)
        vec3 ground = wall;
#if ${facadeParts.fronts ? 1 : 0}
        if (fc_big > 0.5) ground = fc_front(wall, y, top, storey, fc_order, mix(1.0 - 2.0 * wu, inU, farU), fc_lit, k2, pxy, material, bl_slopes.x);
#endif
        vec3 c = mix(ground, winC, winFar);
        vec3 doorC = ${facadeParts.windows ? 'fc_door(fract(sf_tex.w * 13.7)) * fc_lit' : 'mix(vec3(0.11, 0.09, 0.08), vec3(0.10, 0.13, 0.11), step(0.7, fract(sf_tex.w * 13.7)))'};
        c = mix(c, doorC, door * doorLod);
#if ${facadeParts.shops ? 1 : 0}
        if (shopLod > 0.0 && y < 4.2) c = mix(c, fc_shop(c, wall, env, fres, bl_wall.x, bl_wall.z, y, sf_tex.w, fc_aw, fc_lit, pxy, max(pxu * bl_wall.z / n, 1e-4)), shopLod);
#else
        c = mix(c, winC, shop * shopLod);
        c = mix(c, wall * 0.55, band * shopLod);
#endif
#if ${facadeParts.far ? 1 : 0}
        if (material < 3.5 || material > 5.5) c *= fc_far(u, n, wu, y, top, storey, fc_order, bl_slopes.y, pxy, pxu, shopWall, shopLod);
#endif
        // the near facade tier (palette.ts FACADE_NEAR), at block scale only, on punched windows: the shadow the
        // reveal casts into the opening (the head always; the jamb on the sun's side when the sun is on the wall), and
        // on brick a stone lintel and sill. Each part is drawn where it covers 2 to 4 px or more (DESIGN.md 10.1).
        float fc_near = ${facadeParts.windows ? '1.0' : 'look.near'};
        if (mode == 0 && fc_near > 0.0 && win + step(material, 0.5) > 0.0 && pxy < 0.2) {
          float bw = bl_wall.z / n;
          float mpp = max(pxu * bw, pxy);              // metres per pixel on the wall
          float xm = fu * bw, ym = fv * storey;
          float x0 = wu * bw, x1 = (1.0 - wu) * bw, y0 = s0 * storey, y1 = s1 * storey;
          vec3 L = -look.sunDir.xyz;
          vec3 Nw = normalize(bl_n);
          float lt = dot(L, normalize(vec3(-Nw.y, Nw.x, 0.0)));   // the sun along the wall, + toward increasing u
          float ln = dot(L, N);
          float sunOn = smoothstep(0.02, 0.10, ln);
          float rv = ${FACADE_NEAR.revealM.toFixed(3)}, smax = ${FACADE_NEAR.shadowMaxM.toFixed(3)};
          float hd = mix(rv * 0.6, min(rv * max(L.z, 0.0) / max(ln, 0.05), smax), sunOn);
          float jd = sunOn * min(rv * abs(lt) / max(ln, 0.05), smax);
          float head = smoothstep(y1 - hd - mpp * 0.5, y1 - hd + mpp * 0.5, ym) * smoothstep(1.5, 3.0, hd / mpp);
          float je = lt > 0.0 ? x1 - jd : x0 + jd;
          float jamb = (lt > 0.0 ? smoothstep(je - mpp * 0.5, je + mpp * 0.5, xm)
                                 : 1.0 - smoothstep(je - mpp * 0.5, je + mpp * 0.5, xm)) * smoothstep(1.5, 3.0, jd / mpp);
          float rev = max(head * mix(0.6, 1.0, sunOn), jamb) * win * lod;
          c = mix(c, c * ${FACADE_NEAR.shade.toFixed(3)}, rev * fc_near);
          if (material < 0.5) {
            float ear = ${FACADE_NEAR.earM.toFixed(3)};
            float across = smoothstep(x0 - ear - mpp * 0.5, x0 - ear + mpp * 0.5, xm)
                         * (1.0 - smoothstep(x1 + ear - mpp * 0.5, x1 + ear + mpp * 0.5, xm));
            float lin = smoothstep(y1 - mpp * 0.5, y1 + mpp * 0.5, ym)
                      * (1.0 - smoothstep(y1 + ${FACADE_NEAR.lintelM.toFixed(3)} - mpp * 0.5, y1 + ${FACADE_NEAR.lintelM.toFixed(3)} + mpp * 0.5, ym))
                      * smoothstep(${facadeParts.windows ? '1.0, 2.5' : '2.0, 4.0'}, ${FACADE_NEAR.lintelM.toFixed(3)} / mpp);
            float sil = smoothstep(y0 - ${FACADE_NEAR.sillM.toFixed(3)} - mpp * 0.5, y0 - ${FACADE_NEAR.sillM.toFixed(3)} + mpp * 0.5, ym)
                      * (1.0 - smoothstep(y0 - mpp * 0.5, y0 + mpp * 0.5, ym))
                      * smoothstep(2.0, 4.0, ${FACADE_NEAR.sillM.toFixed(3)} / mpp);
            // stone is lit like the wall it sits in: the lit wall's luminance, lifted, in the stone's tint
            vec3 stone = min(vec3(1.0), dot(wall, vec3(0.2126, 0.7152, 0.0722)) * ${FACADE_NEAR.stoneLift.toFixed(3)} * vec3(${FACADE_NEAR.stoneTint.map(v => v.toFixed(3)).join(', ')}));
            float trim = max(lin, sil) * across * rows * (1.0 - doorBay) * lod;
#if ${facadeParts.windows ? 1 : 0}
            // no brick heads or sills in a pale bay, or on a front painted paler than its brick (look/fronts.ts)
            float bl_pale = bl_base.a < -0.5 ? step(${BAY.from.toFixed(2)}, bl_wall.y) : step(500.0, bl_base.a) * step(1.2, dot(bl_base.rgb, vec3(0.2126, 0.7152, 0.0722)));
            stone = fc_trim(k3 * (1.0 - bl_pale)) * fc_lit;
#endif
            c = mix(c, stone, trim * fc_near);
          }
        }
        fragColor.rgb = mix(wall, c, contrast);
      }
      // the top of the wall: a cornice (a lit top and a shadow under it) on flat roofs built before 1950, a lighter
      // parapet coping on later flat roofs
      float lodTop = 1.0 - smoothstep(0.25, 0.5, pxy / 0.8);
      vec3 bl_uncoped = fragColor.rgb;
#if ${facadeParts.cornice ? 1 : 0}
      if (roofClass > 0.5 && material < 3.5) fragColor.rgb = fc_cornice(fragColor.rgb, bl_wall.x, y, top, roofClass < 1.5, bl_slopes.y > 0.25, bl_slopes.x > top, material, look.sunDir.xyz, N, k2, k3, pxy, max(pxu * bl_wall.z / n, 1e-4));
      else
#endif
      if (roofClass > 0.5 && roofClass < 1.5 && material < 3.5) {
        float lit = smoothstep(top - 0.55, top - 0.50, y);
        float shade = smoothstep(top - 1.00, top - 0.95, y) * (1.0 - lit);
        fragColor.rgb *= 1.0 + (0.16 * lit - 0.30 * shade) * lodTop;
      } else if (roofClass > 0.5) {
        fragColor.rgb *= 1.0 + 0.10 * step(top - 0.4, y) * lodTop;
      }
      fragColor.rgb = mix(fragColor.rgb, bl_uncoped, clamp(bl_slopes.x / 1.0e4 - 1.0, 0.0, 1.0));   // a step seen from far off (ROOF_STEP)
      // tall walls are a little lighter toward the top, where they see more of the sky
      if (top > 20.0) fragColor.rgb *= mix(0.93, 1.04, clamp(y / top, 0.0, 1.0));
      fragColor.rgb *= mix(0.86, 1.0, smoothstep(0.0, 2.5, y));
    } else if (roofClass < 0.5) {
      float side = clamp(bl_side / max(fwidth(bl_side), 1e-4), -1.0, 1.0) * 0.5 + 0.5;
      fragColor.rgb *= mix(bl_slopes.y, bl_slopes.x, side);
      // courses of shingle or slate, about half a metre
      fragColor.rgb *= 1.0 - 0.08 * bl_lines(sf_tex.x / 0.5, 0.08);
    } else {
      // flat roofs: patches of newer and older covering, the seams of the rolls, and darker stains where water stands
      vec2 q = sf_tex.xy;
      vec2 pq = q / vec2(${ROOF_CALM.sheetM.map(v => v.toFixed(1)).join(', ')});
      float lp = 1.0 - smoothstep(0.25, 0.5, max(fwidth(pq.x), fwidth(pq.y)));
      float ls = 1.0 - smoothstep(0.25, 0.5, fwidth(q.x / 9.0));
      fragColor.rgb *= 1.0 + (sf_hash(floor(pq + sf_tex.w * 7.0)) - 0.5) * ${ROOF_CALM.sheet.toFixed(3)} * lp;
      fragColor.rgb *= 1.0 - 0.025 * bl_lines(q.y / 0.95, 0.05);
      fragColor.rgb *= 1.0 - ${ROOF_CALM.stain.toFixed(3)} * smoothstep(0.55, 0.85, sf_noise(q / 9.0 + sf_tex.w * 31.0)) * ls;
    }
    // weathering: a soft mottle about 3 m across on walls and roofs, by the level-of-detail rule (DESIGN.md 10.1)
    {
      vec2 q = sf_tex.xy / 3.0 + sf_tex.w * 61.0;
      float lodw = 1.0 - smoothstep(0.25, 0.5, max(fwidth(q.x), fwidth(q.y)));
      fragColor.rgb *= 1.0 + (sf_noise(q) - 0.5) * (bl_wall.z > 0.0 ? 0.10 : ${ROOF_CALM.weather.toFixed(3)}) * lodw * contrast;
    }
  }
  // the near grade (palette.ts NEAR_GRADE): at block scale walls give up some saturation, so the street's one saturated
  // element is the only one (docs/art_direction_street.md)
  if (bl_wall.z > 0.0 && look.near > 0.0) {
    float l = dot(fragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 g = mix(fragColor.rgb, vec3(l), ${NEAR_GRADE.desat.toFixed(3)}) * ${NEAR_GRADE.dark.toFixed(3)};
    fragColor.rgb = mix(fragColor.rgb, g, look.near);
  }
`;

export class BuildingExtension extends LookExtension {
  static extensionName = 'BuildingExtension';
  static defaultProps = {
    getBuildingLook: { type: 'accessor', value: [0, 0, 0] }, getSurfWall: { type: 'accessor', value: [0, 0, 0, 0] },
    getSurfRoofA: { type: 'accessor', value: [0, 0, 0, 0] }, getSurfRoofB: { type: 'accessor', value: [0, 0, 0, 0] },
  };
  initializeState(this: Layer): void {
    this.getAttributeManager()?.add({
      buildingLook: { size: 3, stepMode: 'dynamic', accessor: 'getBuildingLook' },
      surfWall: { size: 4, type: 'unorm8', stepMode: 'dynamic', accessor: 'getSurfWall' },
      surfRoofA: { size: 4, type: 'unorm8', stepMode: 'dynamic', accessor: 'getSurfRoofA' },
      surfRoofB: { size: 4, type: 'unorm8', stepMode: 'dynamic', accessor: 'getSurfRoofB' },
    });
  }
  getShaders(this: Layer): object {
    return { modules: [lookModule], inject: { 'vs:#decl': VS_DECL, 'vs:#main-end': VS_MAIN_END, 'fs:#decl': FS_DECL, 'fs:#main-end': FS_MAIN_END } };
  }
}
