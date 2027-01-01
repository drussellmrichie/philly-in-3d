/**
 * Landmark surfaces (DESIGN.md 10.3, landmarks). A landmark part's wall and roof tones are sourced (its `material` and
 * `roof_material`, pipeline/landmarks.py); on top of them, by rule and only with illustrative detail on, its walls take
 * the surface its material implies: stone in courses of ashlar, glass in a grid of mullions and spandrels, dark metal in
 * ribs, and every wall a soft weathering mottle and a darker foot. A flat roof takes the light, the sheets, and the low
 * weathering of every other flat roof (roof_light.ts, palette.ts ROOF_CALM), and the joints a large one is laid between. A part whose file gives `windows` (rows, bay,
 * and size, with what they rest on; pipeline/landmarks.py WINDOW_FIELDS) takes plain openings in that pattern, fitted
 * to each wall; a part without them, every place of worship among them, takes none.
 * Patterns obey the level-of-detail rule (10.1): drawn only where one period covers more than 2 to 4 pixels.
 *
 * Per vertex: `landmarkSurf`, unorm8 x 4: rgb the roof tone, a the bundle's material byte (wall code + 16 * roof code);
 * `landmarkWin`, float32 x 4: metres between bays (0: no windows), rows, window width and height (m).
 */
import type { Layer } from '@deck.gl/core';
import type { LayerData } from '../../load';
import { LANDMARK_MATERIAL_ORDER, LANDMARK_ROOFS, LANDMARK_ROOF_ORDER, ROOF_CALM } from '../palette';
import { ROOF_LIGHT_GLSL } from './roof_light';
import { LookExtension, lookModule } from './uniforms';

/** Ashlar course height and block length (m). # heuristic: typical of dressed-stone public buildings of 1800 to 1930. */
export const ASHLAR_COURSE_M = 0.9;
export const ASHLAR_BLOCK_M = 1.8;
/** Curtain-wall module: mullion spacing and storey height (m). # heuristic */
export const CURTAIN_MULLION_M = 1.5;
export const CURTAIN_STOREY_M = 3.9;
/** Rib spacing on dark metal walls (m). # heuristic */
export const METAL_RIB_M = 0.9;
/** A window's tone, dark glass with a little sky in it, and the sash bar across its middle (m). # heuristic */
export const LANDMARK_WINDOW: [number, number, number] = [70, 78, 88];
export const LANDMARK_SASH_M = 0.09;
/** A roof without a sourced covering takes its wall tone, this much darker. # heuristic */
export const ROOF_FROM_WALL = 0.88;

/** The joints of a large flat roof: strips JOINT_M[2] wide, this far apart (m) along and across, square to the street
 *  grid (GRID_DEG clockwise from the axes), a little darker. # heuristic: the spacing and the width of the light brown
 *  strips over the Convention Center's hall of 1993 in the City's 2025 aerial photo, drawn on every flat landmark roof;
 *  a roof smaller than a bay shows one or none. */
export const JOINT_M: [number, number, number] = [36, 43, 2.2];
export const JOINT_DARK = 0.06;
export const GRID_DEG = 9.5;
const GRID = [Math.cos(GRID_DEG * Math.PI / 180), Math.sin(GRID_DEG * Math.PI / 180)];
/** A landmark wall's light above `knee` is pressed to `slope` of itself, so that sunlit white paint keeps its shading and
 *  does not clip to pure white, and pale stone stays below the frame's lightest things. # heuristic: tuned on stills of
 *  Boathouse Row and the Convention Center. */
export const WALL_CALM = { knee: 0.80, slope: 0.35 };
const WALL_LIGHT_GLSL = /* glsl */ `
vec3 wall_lit(vec3 c) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), over = max(l - ${WALL_CALM.knee.toFixed(3)}, 0.0);
  return c * (l - over * ${(1 - WALL_CALM.slope).toFixed(3)}) / max(l, 0.01);
}
`;
/** Roof coverings that are flat sheets (LANDMARK_ROOF_ORDER, index + 1). */
const SHEET_ROOFS = ['membrane_grey', 'membrane_white'].map(k => LANDMARK_ROOF_ORDER.indexOf(k) + 1);

const VS_DECL = /* glsl */ `
in vec4 landmarkSurf;
in vec4 landmarkWin;
out vec4 lm_win;    // windows: bays along this wall (0 none), rows, width and height as shares of a bay and a row
out vec4 lm_wall;   // along the wall (m; on a roof its covering's code), up the wall (m), wall length (m; < 0 on roofs), height (m)
out float lm_code;  // wall material code (pipeline/landmarks.py MATERIALS, index + 1; 0 none)
out vec2 lm_tex;    // weathering coordinates (m)
out vec3 lm_n;      // wall normal (common space; up on roofs)
out vec3 lm_v;      // surface to camera (common space)
${ROOF_LIGHT_GLSL}${WALL_LIGHT_GLSL}`;

const VS_MAIN_END = /* glsl */ `
  {
    float packed = floor(landmarkSurf.a * 255.0 + 0.5);
    lm_code = mod(packed, 16.0);
#ifdef IS_SIDE_VERTEX
    float len = length(nextVertexPositions.xy - vertexPositions.xy);
    lm_wall = vec4(positions.x * len, elevations * positions.y, len, elevations);
    lm_tex = lm_wall.xy;
    float lm_bays = landmarkWin.x > 0.0 ? floor(len / landmarkWin.x + 0.15) : 0.0;
    lm_win = lm_bays > 0.0 ? vec4(lm_bays, landmarkWin.y, landmarkWin.z * lm_bays / len, landmarkWin.w * landmarkWin.y / max(elevations, 1.0)) : vec4(0.0);
    vec2 lm_d = nextVertexPositions.xy - vertexPositions.xy;
    lm_n = project_normal(vec3(lm_d.y, -lm_d.x, 0.0));
    vec3 lm_p = mix(vertexPositions, nextVertexPositions, positions.x);
    lm_p.z = elevations * positions.y;
    if (solidPolygon.extruded) {
      vColor.rgb = wall_lit(vColor.rgb);
    }
    lm_v = project.cameraPosition - project_position(vec4(lm_p, 1.0), mix(vertexPositions64Low, nextVertexPositions64Low, positions.x)).xyz;
#else
    lm_wall = vec4(floor(packed / 16.0), elevations, -1.0, elevations);
    lm_tex = mat2(${GRID[0].toFixed(5)}, ${GRID[1].toFixed(5)}, ${(-GRID[1]).toFixed(5)}, ${GRID[0].toFixed(5)}) * vertexPositions.xy;   // square to the street grid
    lm_win = vec4(0.0);
    lm_n = vec3(0.0, 0.0, 1.0);
    vec3 lm_p = vertexPositions;
    lm_p.z = elevations;
    lm_v = project.cameraPosition - project_position(vec4(lm_p, 1.0), vertexPositions64Low).xyz;
    // the roof's own tone (sourced where a roof_material is given), lit as every other flat roof is
    if (solidPolygon.extruded) vColor.rgb = roof_lit(landmarkSurf.rgb);
#endif
  }
`;

const FS_HELPERS = /* glsl */ `
float lm_hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float lm_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(lm_hash(i), lm_hash(i + vec2(1.0, 0.0)), f.x), mix(lm_hash(i + vec2(0.0, 1.0)), lm_hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// a line of half-width w (in units of the period) at each integer of t, anti-aliased, faded out below the level of detail
float lm_lines(float t, float w) {
  float px = fwidth(t);
  float d = min(fract(t), 1.0 - fract(t));
  float lod = 1.0 - smoothstep(0.25, 0.5, px);
  return (1.0 - smoothstep(w - px, w + px, d)) * lod;
}
`;

// a strip of half-width w at each integer of t: its share of the pixel, so that a thin one pales and does not break up
const FS_STRIP = /* glsl */ `
float lm_strip(float t, float w) {
  float px = max(fwidth(t), 1e-5), d = min(fract(t), 1.0 - fract(t));
  return clamp((w + 0.5 * px - d) / px, 0.0, 1.0) * min(1.0, 2.0 * w / px) * (1.0 - smoothstep(0.25, 0.5, px));
}
`;

const FS_DECL = /* glsl */ `
in vec4 lm_wall;
in float lm_code;
in vec4 lm_win;
in vec2 lm_tex;
in vec3 lm_n;
in vec3 lm_v;
${FS_HELPERS}${FS_STRIP}`;

const FS_MAIN_END = /* glsl */ `
  if (look.illustrative > 0.5) {
    float c = lm_code;
    bool stone = (c > 1.5 && c < 3.5) || (c > 9.5 && c < 10.5) || c > 11.5;   // light stone, dark stone, concrete, golden stone
    bool glass = c > 7.5 && c < 9.5;
    bool metal = c > 6.5 && c < 7.5;
    if (lm_wall.z > 0.0) {
      float k = 1.0;
      if (stone) {
        float v = lm_wall.y / ${ASHLAR_COURSE_M.toFixed(2)};
        float u = lm_wall.x / ${ASHLAR_BLOCK_M.toFixed(2)} + 0.5 * mod(floor(v), 2.0);
        k *= 1.0 - 0.16 * max(lm_strip(v, 0.03), lm_strip(u, 0.015));
        // rain streaks: a faint vertical darkening that varies along the wall
        k *= 1.0 - 0.03 * lm_noise(vec2(lm_wall.x / 1.2, lm_wall.y / 14.0));
      } else if (glass) {
        // glass reflects as on other buildings (look_env; DESIGN.md 10.3, glass): its sourced tone is the tint, lit,
        // under what it reflects, more of it at a glancing view
        vec3 N = normalize(lm_n), V = normalize(lm_v);
        if (dot(N, V) < 0.0) N = -N;
        vec3 R = reflect(-V, N);
        float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
        vec3 env = look_env(R, clamp(lm_wall.y / 160.0, 0.0, 1.0) * 0.6);
        env *= mix(0.80, 1.08, lm_noise(vec2(lm_wall.x / 22.0, lm_wall.y / 34.0)));
        fragColor.rgb = mix(fragColor.rgb * 0.70, env, 0.35 + 0.55 * fres);
        float u = lm_wall.x / ${CURTAIN_MULLION_M.toFixed(2)}, v = lm_wall.y / ${CURTAIN_STOREY_M.toFixed(2)};
        float pv_ = fwidth(v);
        float spandrel = smoothstep(0.71 - pv_, 0.71 + pv_, fract(v)) * (1.0 - smoothstep(0.985 - pv_, 0.985 + pv_, fract(v)));
        float lod = 1.0 - smoothstep(0.25, 0.5, fwidth(v));
        float lodp = 1.0 - smoothstep(0.25, 0.5, max(fwidth(u), fwidth(v)));
        k *= mix(mix(1.0, 0.84, 0.27), mix(1.0, 0.84, spandrel), lod);
        k *= 1.0 + 0.14 * lm_lines(u, 0.05);
        // panes catch the sky unevenly: a soft variation from pane to pane
        k *= 1.0 + (lm_hash(floor(vec2(u, v))) - 0.5) * 0.08 * lodp;
      } else if (metal) {
        k *= 1.0 + 0.10 * lm_lines(lm_wall.x / ${METAL_RIB_M.toFixed(2)}, 0.08);
      }
      k *= mix(0.86, 1.0, smoothstep(0.0, 2.5, lm_wall.y));   // a darker foot
      // the wall's own light falls on its windows too: their tone is scaled by the wall's lit over unlit brightness
      vec3 wall = fragColor.rgb * k;
      vec2 w = vec2(lm_wall.x / lm_wall.z * lm_win.x, lm_wall.y / max(lm_wall.w, 1.0) * lm_win.y);
      vec2 wp = fwidth(w);
      if (lm_win.x > 0.5) {
        vec2 d = abs(fract(w) - 0.5), half_ = 0.5 * lm_win.zw;
        vec2 in_ = 1.0 - smoothstep(half_ - 0.5 * wp, half_ + 0.5 * wp, d);
        float lodw_ = 1.0 - smoothstep(0.25, 0.5, max(wp.x, wp.y));
        float cover = mix(lm_win.z * lm_win.w, in_.x * in_.y, lodw_);
        float sash = ${LANDMARK_SASH_M.toFixed(3)} * lm_win.y / max(lm_wall.w, 1.0);
        float bar = (1.0 - smoothstep(sash * 0.5, sash * 0.5 + wp.y, d.y)) * lodw_ * step(wp.y, sash * 2.0);
        vec3 pane = vec3(${LANDMARK_WINDOW.map(v => (v / 255).toFixed(4)).join(", ")}) * mix(0.75, 1.15, clamp(dot(wall, vec3(0.333)) * 1.4, 0.0, 1.0));
        wall = mix(wall, mix(pane, wall, bar * 0.8), cover);
      }
      fragColor.rgb = wall;
    }
    // weathering: a soft mottle about 3 m across, by the level-of-detail rule; low on a roof, where it reads as camouflage
    vec2 q = lm_tex / 3.0;
    vec2 pq = lm_tex / vec2(${ROOF_CALM.sheetM.map(v => v.toFixed(1)).join(', ')});
    float lodw = 1.0 - smoothstep(0.25, 0.5, max(fwidth(q.x), fwidth(q.y)));
    float lods = 1.0 - smoothstep(0.25, 0.5, max(fwidth(pq.x), fwidth(pq.y)));
    vec2 jt = lm_tex / vec2(${JOINT_M[0].toFixed(1)}, ${JOINT_M[1].toFixed(1)});
    float joint = max(lm_strip(jt.x, ${(JOINT_M[2] / 2 / JOINT_M[0]).toFixed(5)}), lm_strip(jt.y, ${(JOINT_M[2] / 2 / JOINT_M[1]).toFixed(5)}));
    bool roof = lm_wall.z < 0.0;
    fragColor.rgb *= 1.0 + (lm_noise(q) - 0.5) * (roof ? ${ROOF_CALM.weather.toFixed(3)} : 0.05) * lodw;
    if (roof && (${SHEET_ROOFS.map(c => `abs(lm_wall.x - ${c.toFixed(1)}) < 0.5`).join(' || ')})) {
      // sheets of newer and older covering, as on other flat roofs, and the joints between the bays of a large one
      fragColor.rgb *= 1.0 + (lm_hash(floor(pq)) - 0.5) * ${ROOF_CALM.sheet.toFixed(3)} * lods;
      fragColor.rgb *= 1.0 - ${JOINT_DARK.toFixed(3)} * joint;
    }
  }
`;

export class LandmarkExtension extends LookExtension {
  static extensionName = 'LandmarkExtension';
  static defaultProps = { getLandmarkSurf: { type: 'accessor', value: [0, 0, 0, 0] }, getLandmarkWin: { type: 'accessor', value: [0, 0, 0, 0] } };
  initializeState(this: Layer): void {
    this.getAttributeManager()?.add({
      landmarkSurf: { size: 4, type: 'unorm8', stepMode: 'dynamic', accessor: 'getLandmarkSurf' },
      landmarkWin: { size: 4, type: 'float32', stepMode: 'dynamic', accessor: 'getLandmarkWin' },
    });
  }
  getShaders(this: Layer): object {
    return { modules: [lookModule], inject: { 'vs:#decl': VS_DECL, 'vs:#main-end': VS_MAIN_END, 'fs:#decl': FS_DECL, 'fs:#main-end': FS_MAIN_END } };
  }
}

/** Per landmark part: the roof tone (its sourced covering, or the wall tone a little darker) and the material byte. */
export function landmarkSurfArray(d: LayerData, wallColors: Uint8Array): Uint8Array {
  const material = d.arrays.material as Uint8Array | undefined;
  const out = new Uint8Array(d.count * 4);
  for (let i = 0; i < d.count; i++) {
    const byte = material ? material[i] : 0;
    const roofCode = byte >> 4;
    const roof = roofCode > 0 ? LANDMARK_ROOFS[LANDMARK_ROOF_ORDER[roofCode - 1]] : undefined;
    for (let j = 0; j < 3; j++) out[i * 4 + j] = roof ? roof[j] : Math.round(wallColors[i * 4 + j] * ROOF_FROM_WALL);
    out[i * 4 + 3] = byte;
  }
  return out;
}

/**
 * Glass on a landmark's sloping faces (a vault, a leaning facet; the `landmark-roofs` layer): the mullions, storeys, and
 * reflection that upright glass takes above, laid out along each face's own horizontal and up its slope. Illustrative.
 * Per vertex: `landmarkFace`, float32 x 4: the face's unit normal, and 1 where it is glass.
 */
const FACE_VS_DECL = /* glsl */ `
in vec4 landmarkFace;
out vec4 lf_face;   // normal (common space), glass flag
out vec2 lf_uv;     // along the face's horizontal, and up its slope (m)
out vec3 lf_v;      // surface to camera (common space)
${WALL_LIGHT_GLSL}`;
const FACE_VS_MAIN_END = /* glsl */ `
  {
    vec3 n = landmarkFace.xyz;
    vColor.rgb = wall_lit(vColor.rgb);   // a gable end keeps the tone of the wall under it
    vec2 h = length(n.xy) > 0.01 ? normalize(n.xy) : vec2(0.0, 1.0);
    vec3 along = vec3(-h.y, h.x, 0.0), up = cross(n, along);
    lf_uv = vec2(dot(vertexPositions, along), dot(vertexPositions, up));
    lf_face = vec4(project_normal(n), landmarkFace.w);
    lf_v = project.cameraPosition - project_position(vec4(vertexPositions, 1.0), vertexPositions64Low).xyz;
  }
`;
const FACE_FS_DECL = /* glsl */ `
in vec4 lf_face;
in vec2 lf_uv;
in vec3 lf_v;
${FS_HELPERS}`;
const FACE_FS_MAIN_END = /* glsl */ `
  {
    float u = lf_uv.x / ${CURTAIN_MULLION_M.toFixed(2)}, v = abs(lf_uv.y) / ${CURTAIN_STOREY_M.toFixed(2)};
    float pv_ = fwidth(v);
    float lines = max(lm_lines(u, 0.05), lm_lines(v, 0.04));
    if (look.illustrative > 0.5 && lf_face.w > 0.5) {
      vec3 N = normalize(lf_face.xyz), V = normalize(lf_v);
      if (dot(N, V) < 0.0) N = -N;
      float fres = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
      vec3 env = look_env(reflect(-V, N), 0.3);
      env *= mix(0.80, 1.08, lm_noise(lf_uv / vec2(22.0, 34.0)));
      fragColor.rgb = mix(fragColor.rgb * 0.70, env, 0.35 + 0.55 * fres);
      float upright = 1.0 - smoothstep(0.35, 0.6, abs(N.z));   // floors show on a wall, not on a roof
      float spandrel = smoothstep(0.71 - pv_, 0.71 + pv_, fract(v)) * (1.0 - smoothstep(0.985 - pv_, 0.985 + pv_, fract(v)));
      float lod = 1.0 - smoothstep(0.25, 0.5, pv_);
      fragColor.rgb *= mix(1.0, mix(mix(1.0, 0.84, 0.27), mix(1.0, 0.84, spandrel), lod), upright) * (1.0 + 0.14 * lines);
    }
  }
`;

export class LandmarkFaceExtension extends LookExtension {
  static extensionName = 'LandmarkFaceExtension';
  static defaultProps = { getLandmarkFace: { type: 'accessor', value: [0, 0, 1, 0] } };
  initializeState(this: Layer): void {
    this.getAttributeManager()?.add({ landmarkFace: { size: 4, type: 'float32', stepMode: 'dynamic', accessor: 'getLandmarkFace' } });
  }
  getShaders(this: Layer): object {
    return { modules: [lookModule], inject: { 'vs:#decl': FACE_VS_DECL, 'vs:#main-end': FACE_VS_MAIN_END, 'fs:#decl': FACE_FS_DECL, 'fs:#main-end': FACE_FS_MAIN_END } };
  }
}

/** A roof face's normal and whether it is glass: its covering on a slope, else its wall. */
export function landmarkFace(r: { kind: string; material: number; normal: [number, number, number] }): [number, number, number, number] {
  const wall = LANDMARK_MATERIAL_ORDER[(r.material & 15) - 1] ?? '', cover = LANDMARK_ROOF_ORDER[(r.material >> 4) - 1];
  const of = r.kind === 'slope' && cover ? cover : wall;
  return [...r.normal, of.startsWith('glass') ? 1 : 0];
}
