/**
 * Brick walls and sash windows, for the near models' shader (layer.ts). In a film they are among the film's surfaces
 * (film_shader.ts); on the page a model that needs them carries them itself (`extra`; independence/page.ts), so City Hall's
 * and the rink's program stays as it is.
 */
import { m, type FilmShader } from './layer';

export const BRICK = /* glsl */ `  } else if (${m('brick')}) {
    vec3 c = ch_courses(q, vec2(0.215, 0.075), 0.005, vec2(px));
    base *= 0.93 + 0.14 * ch_noise(w * 0.6); base *= 1.0 + c.y * 0.2 + (ch_hash(floor(w * vec2(2.3, 6.0))) - 0.5) * 0.1 * (1.0 - smoothstep(0.1, 0.4, px));
    base = mix(base, base * 0.6 + 0.2, c.x * 0.7);
`;
export const SASH = /* glsl */ `  } else if (sashed) {
    // a tall window as one surface: aux counts its panes across and its storeys up; colour.r the metal spandrel's share of
    // a storey, colour.g its cross bars, colour.b a pane's width in cm
    vec2 p = min(max(fa, vec2(1e-4)), vec2(1.0));
    float row = floor(vAux.y), y = vAux.y - row, sp = row > 0.5 ? vColor.r : 0.0, bars = floor(vColor.g * 255.0 / 32.0 + 0.5) + 1.0;
    float far = smoothstep(0.35, 1.0, max(fa.x, fa.y)), up1 = sp > 0.0 ? 1.0 - smoothstep(sp - p.y * 0.5, sp + p.y * 0.5, y) : 0.0;
    float frame = ch_line(fract(vAux.x + 0.5) - 0.5, wooden ? 0.055 : min(0.05 / max(vColor.b * 2.55, 0.2), 0.12), p.x);
    float t = (y - sp) / (1.0 - sp) * bars; frame = max(frame, ch_line(fract(t + 0.5) - 0.5, 0.035 * bars, p.y * bars) * (1.0 - up1));
    if (wooden) frame = max(frame, ch_line(y - 0.5, 0.022, p.y));
    float room = mix(ch_hash(vec2(floor((vPos.x + vPos.y * 1.7) * 0.31), row)), 0.45, far);
    vec3 dark = mix(vec3(0.10, 0.12, 0.13), vec3(0.24, 0.25, 0.23), room * room);
    float fres = 0.15 + 0.6 * pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 pane = mix(dark, look_env(reflect(-v, n), 0.25), fres), iron = (wooden ? vec3(0.93, 0.91, 0.86) : vec3(0.33, 0.355, 0.33)) * (light + (wooden ? 0.0 : 0.12));
    float rib = 0.9 + 0.12 * cos(vAux.x * 6.2832 * 4.0) * (1.0 - smoothstep(0.08, 0.2, fa.x));
    fragColor = vec4(mix(mix(pane, iron, frame), iron * rib * 1.12, up1) * mix(0.7, 1.0, ao), 1.0);
`;

export const BRICK_SHADER: FilmShader = {
  flags: /* glsl */ `
  bool wooden = ${m('pane')}, sashed = ${m('sash')} || wooden;`,
  noLedge: ' && !sashed',
  surface: BRICK,
  wall: SASH,
};
