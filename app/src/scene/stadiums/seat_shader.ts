/**
 * What the stadiums' near models draw beyond the shared surfaces (docs/design/landmarks.md, "Stadiums in detail"): banks of
 * seats (rows, aisles with their steps, single seats close by) and turf (mown stripes; a football field's lines). Each
 * line fades out where it would be finer than a pixel, so the stands are even from far off. In a film these are among the
 * film's surfaces (detail/film_shader.ts); on the page a stadium carries them itself (`extra`, STADIUM_SHADER).
 */
import { BRICK_SHADER } from '../detail/brick_shader';
import { MAT } from '../detail/build';
import { m, type FilmShader } from '../detail/layer';

/** Their shader coordinates are not a distance under a ledge. */
export const NO_LEDGE = ` && vMat < ${MAT.seat - 0.5}`;
/** Goes into the shader's `surface` chain: sets `base` before the light is taken. */
export const STANDS = /* glsl */ `  } else if (${m('seat')}) {
    // aux: sections across (a whole number at each aisle) and rows up; colour the seats'. The nearer to level the eye, the
    // more the seats hide the concrete between the rows
    float across = fract(vAux.x + 0.5) - 0.5, r = fract(vAux.y), pr = max(fa.y, 1e-4);
    float share = mix(0.92, 0.58, clamp(dot(n, v), 0.0, 1.0)), near = 1.0 - smoothstep(0.35, 0.9, pr);
    float seat = smoothstep(-pr * 0.5, pr * 0.5, share * 0.5 - abs(r - 0.5));
    seat = mix(share, seat, near);
    float one = fract(vAux.x * 24.0), gap = ch_line(one - 0.5, 0.09, fa.x * 24.0) * (1.0 - smoothstep(0.2, 0.6, fa.x * 24.0));
    float aisle = ch_line(across, 0.045, fa.x);
    vec3 tread = vec3(0.70, 0.68, 0.64) * (0.95 + 0.1 * ch_noise(w * 0.8));
    vec3 chair = base * (0.94 + 0.12 * ch_hash(vec2(floor(vAux.x * 24.0), floor(vAux.y))) * near) * (1.0 - 0.45 * gap);
    // each row's foot lies in the shade of the row before it
    chair *= mix(1.0, 0.8 + 0.4 * smoothstep(0.2, 0.75, r), near);
    base = mix(tread, chair, seat * (1.0 - aisle));
    base = mix(base, tread * mix(0.9, 0.78 + 0.3 * step(0.5, fract(vAux.y * 2.0)), 1.0 - smoothstep(0.2, 0.5, pr)), aisle);
  } else if (${m('turf')}) {
    // grass mown in stripes: aux.x counts them (a constant below zero for none)
    float s = smoothstep(-0.02 - fa.x, 0.02 + fa.x, abs(fract(vAux.x * 0.5) - 0.5) - 0.25) - 0.5;
    base *= 1.0 + (vAux.x < -0.5 ? 0.0 : 0.10 * s * (1.0 - smoothstep(0.4, 1.0, fa.x)));
    base *= 0.95 + 0.1 * ch_noise(vPos.xy * 0.35) + (ch_noise(vPos.xy * 6.0) - 0.5) * 0.10 * (1.0 - smoothstep(0.05, 0.25, px));
  } else if (${m('gridiron')}) {
    // a football field: aux in yards from its middle, across and along; goal lines at 50, sidelines at 26.67
    vec2 a = abs(vAux), p = max(fa, vec2(1e-4)); float inside = step(a.x, 26.67);
    base *= 1.0 + 0.07 * (smoothstep(-0.02, 0.02, sin(vAux.y * 0.62832)) - 0.5) * 2.0 * step(a.y, 50.0);
    base *= 0.96 + 0.08 * ch_noise(vPos.xy * 0.35);
    float five = (fract(vAux.y / 5.0 + 0.5) - 0.5) * 5.0, one = fract(vAux.y + 0.5) - 0.5;
    float white = ch_line(five, 0.07, p.y) * inside * step(a.y, 50.2);
    float hash = max(ch_line(a.x - 3.08, 0.33, p.x), ch_line(a.x - 26.0, 0.33, p.x));
    white = max(white, ch_line(one, 0.06, p.y) * hash * step(a.y, 49.5));
    white = max(white, ch_line(a.y - 50.0, 0.11, p.y) * inside);
    // the white border, six feet wide
    float bx = max(a.x - 26.67, a.y - 60.0);
    white = max(white, smoothstep(-0.5, 0.5, bx / max(max(p.x, p.y), 0.02)) * smoothstep(-0.5, 0.5, (2.0 - bx) / max(max(p.x, p.y), 0.02)));
    base = mix(base, vec3(0.93), white * 0.92);
`;

/** A stadium's surfaces for the page: brick, sash windows, seats, and turf, in a program of their own. */
export const STADIUM_SHADER: FilmShader = { ...BRICK_SHADER, noLedge: BRICK_SHADER.noLedge + NO_LEDGE, surface: BRICK_SHADER.surface + STANDS };
