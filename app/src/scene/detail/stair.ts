/**
 * A stair going down through the pavement, worked out along each ray of the eye in the fragment shader: treads, risers,
 * side walls, handrails, the floor at the bottom, and the sun that falls in. Both kinds of entrance to the subway use it:
 * Dilworth Park's (detail/glass_shader.ts) and the ones in the streets (look/stairs.ts). The scene's ground is several
 * draped and baked layers with no holes in them, so geometry under the pavement would be hidden; this needs only a flat
 * rectangle on it, and costs only that rectangle's pixels.
 *
 * STAIR_GLSL is a block of statements. It reads, declared before it by the shader that takes it:
 *   vec2 st_p    where the ray meets the pavement: metres along the way down from the top step's edge, and metres across
 *                from the middle
 *   vec3 st_d    the ray, on the same axes and z up, going down
 *   vec3 st_s    the way to the sun, on the same axes
 *   vec2 st_fp   a pixel's size on the pavement, along and across (fwidth of st_p, taken before any branch)
 *   float st_w, st_l, st_f    the opening's half width and length, and the floor's depth (m)
 *   float st_t, st_r    a step's tread and riser (m)
 *   vec4 st_y    where across the opening its handrails stand (m)
 *   vec3 st_stone, st_wall, st_floor    the colours of steps, walls, and floor;  float st_glow    how lit the station below is
 * and leaves the colour in vec3 st_c.
 */
/** The handrails' height over the steps' edges (m). # heuristic: the usual 34 to 38 in. */
export const RAIL_M = 0.92;
/** The height of the way on from the foot of a stair (m), under the wall over it. # heuristic */
export const DOOR_M = 2.3;

export const STAIR_GLSL = /* glsl */ `
#define ST_LINE(x, w, p) ((1.0 - smoothstep((w) - (p) * 0.5, (w) + (p) * 0.7, abs(x))) * min(1.0, 2.0 * (w) / max((p), 1e-4)))
    st_d.z = min(st_d.z, -0.02);
    float st_k = st_r / st_t, st_n = floor(st_f / st_r + 0.5), st_run = st_n * st_t, st_deep = st_n * st_r;
    float st_sW = abs(st_d.y) > 1e-3 ? (sign(st_d.y) * st_w - st_p.y) / st_d.y : 1e3;
    float st_sE = st_d.x > 1e-3 ? (st_l - st_p.x) / st_d.x : 1e3;
    // the floor past the last step, or the stair: the slope through the steps' edges first, then the step under it
    float st_sS = -st_deep / st_d.z, st_i = -1.0; bool st_riser = false;
    if (st_p.x + st_d.x * st_sS < st_run) {
      float st_q = st_d.z + st_k * st_d.x;
      if (st_q < -1e-4) {
        st_i = clamp(floor((st_p.x - st_d.x * st_k * st_p.x / st_q) / st_t), 0.0, st_n - 1.0);
        st_sS = -(st_i + 1.0) * st_r / st_d.z;
        if (st_p.x + st_d.x * st_sS < st_i * st_t) { st_riser = true; st_sS = (st_i * st_t - st_p.x) / st_d.x; }
      } else st_sS = 1e3;
    }
    float st_h = min(st_sS, min(st_sW, st_sE));
    vec3 st_q3 = vec3(st_p, 0.0) + st_d * st_h, st_nrm; vec3 st_c;
    float st_dn = max(-st_q3.z, 0.0);
    if (st_h == st_sS) {
      st_nrm = st_riser ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
      if (st_i < 0.0) st_c = st_floor;
      else {
        // each tread: a dark strip along its edge, and shade at the foot of the riser behind it
        float st_u = fract(st_q3.x / st_t), st_e = max(st_fp.x / st_t, 0.01), st_strip = 0.05 / st_t;
        float st_tone = mix(0.62, 1.0, smoothstep(0.0, 0.4, st_u)) * mix(1.0, 0.42, smoothstep(1.0 - st_strip - st_e, 1.0 - st_strip + 0.02, st_u));
        st_c = st_stone * (st_riser ? 0.72 : mix(st_tone, 0.80, smoothstep(0.35, 0.9, st_e)));
      }
    } else if (st_h == st_sW) {
      st_nrm = vec3(0.0, -sign(st_d.y), 0.0);
      float st_pz = st_fp.y * abs(st_d.z / st_d.y) + 0.004, st_up = st_q3.z + st_k * min(st_q3.x, st_run);
      st_c = st_wall * (1.0 - 0.28 * ST_LINE(fract(st_q3.x / 1.5) * 1.5 - 0.75, 0.012, st_fp.x));   // its panels' joints
      st_c = mix(st_c, st_wall * 0.5, 1.0 - smoothstep(0.14 - st_pz, 0.14 + st_pz, st_up));         // the skirting that follows the steps
    } else {
      // the end: a wall down to the way on into the station
      st_nrm = vec3(-1.0, 0.0, 0.0);
      float st_pz = st_fp.x * abs(st_d.z / st_d.x) + 0.004, st_in = 1.0 - smoothstep(-st_pz, st_pz, st_q3.z + st_deep - ${DOOR_M.toFixed(2)});
      st_c = mix(st_wall * 0.9, st_floor * 0.28, st_in);
    }
    // the light: the sky by how narrow and deep the opening is there, the sun where it reaches in past the rim, and the
    // station's own lamps at the bottom
    vec2 st_o = st_q3.xy + st_s.xy / max(st_s.z, 0.1) * st_dn;
    float st_edge = 0.02 + 0.05 * st_dn, st_sun = smoothstep(-st_edge, st_edge, min(min(st_w - abs(st_o.y), st_o.x), st_l - st_o.x)) * max(dot(st_nrm, st_s), 0.0);
    float st_sky = 0.16 + 0.84 * st_w / (st_w + 0.95 * st_dn);
    st_c *= vec3(0.62, 0.635, 0.66) * st_sky * (0.86 + 0.14 * st_nrm.z) + vec3(0.62, 0.585, 0.52) * st_sun + vec3(0.62, 0.50, 0.36) * st_glow * smoothstep(0.35, 1.0, st_dn / st_deep);
    // the handrails, in front of what is behind them
    for (int st_j = 0; st_j < 4; st_j++) {
      float st_g = abs(st_d.y) > 1e-3 ? (st_y[st_j] - st_p.y) / st_d.y : 1e3;
      if (st_g <= 0.0 || st_g >= st_h) continue;
      vec3 st_a = vec3(st_p, 0.0) + st_d * st_g;
      float st_pz = st_fp.y * abs(st_d.z / st_d.y) + st_fp.x * st_k, st_v = st_a.z + st_k * min(st_a.x, st_run) - ${RAIL_M.toFixed(2)};
      st_c = mix(st_c, vec3(0.80, 0.81, 0.82) * (0.45 + 0.55 * st_w / (st_w + 0.6 * max(-st_a.z, 0.0))), ST_LINE(st_v, 0.03, st_pz));
    }
`;
