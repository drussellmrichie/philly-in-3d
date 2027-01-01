/**
 * The two surfaces of Dilworth Park's glass entrances (dilworth/headhouses.ts), clear glass and a stair going down, for
 * the near models' shader (layer.ts). On the page only the entrances' own layers carry them (`extra`), so City Hall's and
 * the rink's program stays as it is; in a film they are among the film's surfaces (film_shader.ts).
 */
import { m, type FilmShader } from './layer';
import { STAIR_GLSL } from './stair';

/** One step of the park's stairs (m). # heuristic: a broad public stair's (6 in up, 13 in along). */
export const STEP = { tread: 0.33, riser: 0.152 };

export const GLASS_SHADER: FilmShader = {
  flags: /* glsl */ `
  bool clearer = ${m('clear')}, well = ${m('well')};`,
  noLedge: ' && !clearer && !well',
  surface: '',
  wall: /* glsl */ `  } else if (clearer) {
    // structural glass, seen through: aux.x counts its panes along, aux.y up the pane; colour.r the share of the sky it
    // holds straight on
    vec2 p = min(max(fa, vec2(1e-4)), vec2(1.0));
    vec3 rl = reflect(-v, n);
    float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0), joint = ch_line(fract(vAux.x + 0.5) - 0.5, 0.016, p.x);
    vec3 c = mix(vec3(0.70, 0.83, 0.87), look_env(rl, 0.08), 0.62) + pow(max(dot(rl, l), 0.0), 60.0) * 0.6;
    float a = clamp(vColor.r + 0.62 * fres + pow(max(dot(rl, l), 0.0), 60.0) * 0.5, 0.0, 0.92);
    fragColor = vec4(mix(c, vec3(0.42, 0.50, 0.53), joint * 0.7), max(a, joint * 0.85));
  } else if (well) {
    // a stair going down through the pavement (stair.ts): aux.x metres along it from its top step's edge, aux.y metres from its
    // middle; colour.r which way it runs (north or south), g its half width over 10 m, b the floor's depth over 10 m, and
    // its share of sky the opening's length over 40 m
    float way = vColor.r > 0.5 ? 1.0 : -1.0, st_w = vColor.g * 10.0, st_l = vColor.a * 40.0, st_f = vColor.b * 10.0, st_t = ${STEP.tread.toFixed(3)}, st_r = ${STEP.riser.toFixed(3)}, st_glow = 0.5;
    vec2 st_p = vAux, st_fp = fa;
    vec3 st_d = vec3(-v.y * way, -v.x, -v.z), st_s = vec3(l.y * way, l.x, l.z);
    vec4 st_y = vec4(st_w - 0.35, 0.35 - st_w, st_w / 3.0, -st_w / 3.0);
    vec3 st_stone = vec3(0.80, 0.79, 0.76), st_wall = vec3(0.80, 0.79, 0.77), st_floor = vec3(0.52, 0.36, 0.29);
${STAIR_GLSL}
    fragColor = vec4(st_c, 1.0);
`,
};
