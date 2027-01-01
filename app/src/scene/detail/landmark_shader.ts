/**
 * The surfaces of the finished landmarks beyond brick and sash windows (brick_shader.ts): round tiles, water, and the glass
 * towers' walls, for the near models' shader (layer.ts). On the page every landmark that needs one of them shares this one
 * program (`extra`; museum/page.ts, towers/page.ts), so City Hall's and Independence Hall's stay as they are; in a film they
 * are among the film's surfaces (film_shader.ts).
 */
import { BRICK, SASH } from './brick_shader';
import { m, type FilmShader } from './layer';

export const LANDMARK_SHADER: FilmShader = {
  flags: /* glsl */ `
  bool wooden = ${m('pane')}, sashed = ${m('sash')} || wooden, masonry = ${m('punch')}, tower = masonry || (vMat > 22.5 && vMat < 25.5);`,
  noLedge: ' && !sashed && !tower',
  surface: /* glsl */ `${BRICK}  } else if (${m('tile')}) {
    // rows of round tiles down the slope, their courses, and a drift of colour from tile to tile
    float k = 1.0 - smoothstep(0.1, 0.4, px / 0.38), run = q.y * slope, r = 0.5 + 0.5 * cos(q.x / 0.38 * 6.2832);
    base *= 0.86 + 0.28 * ch_noise(w * 0.45); base *= 1.0 + (ch_hash(floor(vec2(q.x / 0.38, run / 0.6))) - 0.5) * 0.26 * k;
    base *= mix(0.86, 0.62 + 0.46 * r, k) * (1.0 - 0.25 * ch_line(fract(run / 0.6) - 0.5, 0.05, px / 0.6) * k); spec = 0.10;
`,
  wall: /* glsl */ `${SASH}  } else if (tower) {
    // a glass tower's wall: aux counts its modules across (below zero: a heavier band every fourth storey, not every third)
    // and its storeys up; the colour is the glass's own. curtain: bright fins and bands; ribbon: courses of stone between
    // strips of glass, the stone thinner up the tower; skin: smooth glass with fine joints
    vec2 p = min(max(fa, vec2(1e-4)), vec2(1.0));
    float across = abs(vAux.x), y = fract(vAux.y), group = vAux.x < 0.0 ? 4.0 : 3.0, near = 1.0 - smoothstep(0.25, 0.7, max(p.x, p.y));
    vec2 id = vec2(floor(across), floor(vAux.y));
    float tilt = ch_hash(id + 3.0), room = ch_hash(id * 1.7 + 11.0);
    vec3 nj = normalize(n + vec3(tilt - 0.5, ch_hash(id + 9.0) - 0.5, ch_hash(id + 5.0) - 0.5) * 0.035 * near);
    vec3 rl = reflect(-v, nj);
    float fres = 0.30 + 0.6 * pow(1.0 - max(dot(n, v), 0.0), 3.0);
    vec3 tint = masonry ? vec3(0.20, 0.25, 0.31) : base;
    vec3 env = look_env(rl, 0.1), own = tint * (0.44 + 0.40 * lit * ndl + 0.16 * (room - 0.5) * near) * (0.55 + 0.45 * ao);
    vec3 pane = mix(own, env * mix(vec3(1.0), tint * 1.7, 0.55), fres) + pow(max(dot(rl, l), 0.0), 90.0) * 0.35 * lit;
    // the Liberty towers' bands and fins are grey granite and dull metal, the others' brighter steel
    vec3 steel = (vAux.x < 0.0 ? vec3(0.55, 0.57, 0.59) : vec3(0.62, 0.65, 0.68)) * light;
    float joint = ch_line(fract(across + 0.5) - 0.5, 0.035, p.x), floorLine = ch_line(fract(vAux.y + 0.5) - 0.5, 0.05, p.y);
    vec3 c;
    if (masonry) {
      // stone of the colour given: windows in pairs, or (aux.x below zero) in strips between bands, the band above each
      // fourth storey deeper
      bool strip = vAux.x < 0.0;
      float ex = max(p.x, 0.02), ey = max(p.y, 0.02), hx = 0.36, hy = strip ? 0.20 : 0.30, dx = abs(fract(across) - 0.5);
      float wide = strip ? 1.0 - joint * 0.5 : smoothstep(ex * 0.5, -ex * 0.5, dx - hx) * smoothstep(-ex * 0.5, ex * 0.5, dx - 0.035);
      wide = mix(wide, strip ? 0.95 : 0.65, smoothstep(0.35, 0.9, p.x));
      float tall = mix(smoothstep(ey * 0.5, -ey * 0.5, abs(y - 0.5) - hy), hy * 2.0, smoothstep(0.35, 0.9, p.y));
      vec3 rock = base * light * (0.97 + 0.06 * room * near) * (1.0 - 0.16 * floorLine * (1.0 - smoothstep(0.3, 0.8, p.y)));
      c = mix(rock, pane * 0.72, wide * tall);
    } else if (${m('ribbon')}) {
      float share = mix(0.46, 0.26, smoothstep(40.0, 200.0, vPos.z)), e = max(p.y, 0.02);
      float stone = smoothstep(-e * 0.5, e * 0.5, share * 0.5 - abs(y - 0.5));
      stone = mix(stone, share, smoothstep(0.35, 0.9, p.y));
      vec3 rock = (vAux.x < 0.0 ? vec3(0.80, 0.80, 0.79) : vec3(0.515, 0.51, 0.50)) * light * (1.0 - 0.18 * ch_line(y - 0.5, 0.03, p.y));
      c = mix(mix(pane, steel * 0.5, joint * 0.6), rock, stone);
    } else if (${m('curtain')}) {
      float band = ch_line(fract(vAux.y / group + 0.5) - 0.5, 0.055, p.y / group);
      float fin = ch_line(fract(across + 0.5) - 0.5, 0.075, p.x);
      c = mix(pane, pane * 0.66, floorLine * 0.8);
      c = mix(c, steel, max(fin * (vAux.x < 0.0 ? 0.42 : 0.62), band * 0.92));
    } else {
      float sp = smoothstep(0.24 + p.y * 0.5, 0.24 - p.y * 0.5, y) * (1.0 - smoothstep(0.4, 0.9, p.y));
      c = mix(pane, pane * 0.84 + 0.02, sp);
      c = mix(c, c * 0.62, max(joint * 0.7, floorLine * 0.55));
    }
    fragColor = vec4(c, 1.0);
  } else if (${m('water')}) {
    vec3 rn = normalize(vec3((ch_noise(vPos.xy * 1.3) - 0.5) * 0.10, (ch_noise(vPos.yx * 1.3 + 9.0) - 0.5) * 0.10, 1.0));
    float fres = 0.12 + 0.6 * pow(1.0 - max(v.z, 0.0), 3.0);
    fragColor = vec4(mix(base * (0.62 + 0.34 * lit), look_env(reflect(-v, rn), 0.15), fres), 1.0);
`,
};
