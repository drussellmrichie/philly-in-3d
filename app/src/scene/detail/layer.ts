/**
 * A landmark's near model (near.ts) as one draw: its mesh, lit and patterned in the fragment shader. The stone's courses,
 * the slates, the clock's dial, and the windows' bars are drawn by rule there, each fading out where it would be finer
 * than a pixel; the shade is the scene's sun (palette.ts) with the building's own masses in its way (`shadeBoxes`),
 * the shade under each ledge, and the sky's light by the share each part sees.
 */
import { Layer, project32, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { SHADOW_ALPHA, SHADOW_COLOR, SUN_DIRECTION } from '../palette';
import { lookModule } from '../look/uniforms';
import { MAT, type Mesh } from './build';

/** Up to this many boxes cast the building's own shade (NearModel.boxes). */
export const SHADE_BOXES = 24;

/** Surfaces beyond City Hall's and the rink's: the film's (film_shader.ts), or one layer's own (`extra`; glass_shader.ts). */
export interface FilmShader { flags: string; noLedge: string; surface: string; wall: string }
let film: FilmShader | undefined;
/** Adds the film's surfaces to the shader: called before any model is drawn (film.ts). */
export function useFilmShader(f: FilmShader): void { film = f; }

const block = () => /* glsl */ `\
layout(std140) uniform cityHallUniforms {
  vec4 place;
  vec4 sun;
  float base;
  float boxCount;
${film ? '  vec2 lift;\n' : ''}  vec4 boxLo[${SHADE_BOXES}];
  vec4 boxHi[${SHADE_BOXES}];
} cityHall;
`;
type Props = { place: number[]; sun: number[]; base: number; boxCount: number; lift: number[]; boxLo: number[][]; boxHi: number[][] };
const hallModule = () => ({
  name: 'cityHall', vs: block(), fs: block(),
  uniformTypes: { place: 'vec4<f32>', sun: 'vec4<f32>', base: 'f32', boxCount: 'f32', ...(film ? { lift: 'vec2<f32>' } : {}), boxLo: ['vec4<f32>', SHADE_BOXES], boxHi: ['vec4<f32>', SHADE_BOXES] },
  getUniforms: (p?: Partial<Props>) => (p ?? {}),
}) as const;

const vs = () => /* glsl */ `\
#version 300 es
#define SHADER_NAME city-hall-vertex
in vec3 positions;
in vec4 normals;   // bytes read as -1..1 (norm_attributes.ts): w times 127 is the material
in vec4 colors;    // rgb, and the share of the sky
in vec2 aux;
out vec3 vPos;
out vec3 vNormal;
out vec4 vColor;
out vec2 vAux;
out float vMat;
out vec3 vView;
void main(void) {
  vec2 r = cityHall.place.zw;
  vec3 pos = vec3(cityHall.place.xy + vec2(positions.x * r.x - positions.y * r.y, positions.x * r.y + positions.y * r.x), cityHall.base + positions.z);
${film ? `  if (cityHall.lift.x > 0.0) pos.z += cityHall.lift.x * clamp(positions.z / cityHall.lift.y, 0.0, 1.0);\n` : ''}  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  vec3 v = project.cameraPosition - geometry.position.xyz;
  vView = vec3(v.x * r.x + v.y * r.y, -v.x * r.y + v.y * r.x, v.z);
  vPos = positions; vNormal = normals.xyz; vColor = colors; vAux = aux; vMat = floor(normals.w * 127.0 + 0.5);
}
`;

export const m = (k: keyof typeof MAT) => `abs(vMat - ${MAT[k].toFixed(1)}) < 0.5`;
const fs = (film?: FilmShader) => /* glsl */ `\
#version 300 es
#define SHADER_NAME city-hall-fragment
precision highp float;
in vec3 vPos;
in vec3 vNormal;
in vec4 vColor;
in vec2 vAux;
in float vMat;
in vec3 vView;
out vec4 fragColor;
float ch_hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float ch_noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ch_hash(i), ch_hash(i + vec2(1, 0)), f.x), mix(ch_hash(i + vec2(0, 1)), ch_hash(i + vec2(1, 1)), f.x), f.y);
}
// a line of half-width w round x = 0, softened over a pixel p, fainter where it is thinner than one
float ch_line(float x, float w, float p) { return (1.0 - smoothstep(w - p * 0.5, w + p * 0.7, abs(x))) * min(1.0, 2.0 * w / max(p, 1e-4)); }
// courses of blocks: x the joints, y a tone per block, z the way across the joint (-1 its lower edge, 1 its upper)
vec3 ch_courses(vec2 q, vec2 size, float w, vec2 fw) {
  float row = floor(q.y / size.y), x = q.x / size.x + 0.5 * mod(row, 2.0);
  vec2 f = vec2(fract(x) - 0.5, fract(q.y / size.y) - 0.5) * size;
  vec2 e = size * 0.5 - abs(f);
  float fade = 1.0 - smoothstep(0.25, 0.6, fw.y / size.y);
  float j = max(ch_line(e.y, w, fw.y), ch_line(e.x, w, fw.x)) * fade;
  return vec3(j, (ch_hash(vec2(floor(x), row)) - 0.5) * fade, e.y < w * 3.0 ? -sign(f.y) * fade * (1.0 - smoothstep(w, w * 3.0, e.y)) : 0.0);
}
// how much of the sun reaches a point past the building's own masses, soft with distance
float ch_sun(vec3 p, vec3 l) {
  float lit = 1.0;
  vec3 inv = 1.0 / l;
  int n = int(cityHall.boxCount + 0.5);
  for (int i = 0; i < ${SHADE_BOXES}; i++) {
    if (i >= n) break;
    vec3 a = (cityHall.boxLo[i].xyz - p) * inv, b = (cityHall.boxHi[i].xyz - p) * inv;
    vec3 lo = min(a, b), hi = max(a, b);
    float t0 = max(lo.x, max(lo.y, lo.z)), t1 = min(hi.x, min(hi.y, hi.z));
    if (t0 > 0.15) lit = min(lit, 1.0 - smoothstep(0.0, 0.15 + 0.03 * t0, t1 - t0));
  }
  return lit;
}
void main(void) {
  vec3 n = normalize(vNormal), v = normalize(vView), l = cityHall.sun.xyz;
  if (dot(n, v) < 0.0) n = mix(n, -n, step(0.6, -dot(n, v)));
  // across the surface, and up it
  vec2 hz = length(n.xy) > 0.05 ? normalize(vec2(-n.y, n.x)) : vec2(1.0, 0.0);
  bool level = abs(n.z) > 0.9;
  vec2 q = level ? vPos.xy : vec2(dot(vPos.xy, hz), vPos.z);
  // for the noises, which must not smear round a curve
  vec2 w = level ? vPos.xy : vec2(vPos.x + vPos.y * 1.3, vPos.z);
  float slope = level ? 1.0 : 1.0 / max(length(n.xy), 0.2);
  float px = length(vec2(length(fwidth(vPos.xy)), fwidth(vPos.z))) * 0.75;   // about a pixel, in metres
  vec2 fa = fwidth(vAux);
  vec3 base = vColor.rgb;
  float ao = vColor.a, up = n.z, spec = 0.0, bump = 0.0;
  bool glass = ${m('glass')}, metal = ${m('metal')};${film?.flags ?? ''}
  bool stone = vMat < 4.5;
  float ledge = vAux.y > 0.0 && vAux.x > -0.02 && !glass${film?.noLedge ?? ''} && !(${m('clock')}) ? vAux.y : 0.0, below = max(vAux.x, 0.0);

  if (stone) {
    // weathering: broad tone, streaks under the ledges, and a little grain close by
    float big = ch_noise(w * 0.11 + 7.0), streak = ch_noise(vec2(w.x * 1.7, w.y * 0.13)), grain = ch_noise(w * 5.0);
    base *= 0.95 + 0.1 * big;
    base *= 1.0 - 0.13 * smoothstep(0.45, 0.95, streak) * (ledge > 0.0 ? exp(-below * 0.35) + 0.35 : 0.5);
    base *= 1.0 + (grain - 0.5) * 0.07 * (1.0 - smoothstep(0.05, 0.25, px));
    if (up > 0.6) base *= 0.9;   // ledge tops hold soot
  }
  if (${m('ashlar')}) {
    vec3 c = ch_courses(q, vec2(1.35, 0.62), 0.012, vec2(px));
    base *= 1.0 + c.y * 0.09; base = mix(base, base * 0.68, c.x);
  } else if (${m('rustic')}) {
    vec3 c = ch_courses(q, vec2(1.5, 0.78), 0.05, vec2(px));
    base *= 1.0 + c.y * 0.12; base = mix(base, base * 0.52, c.x); bump = c.z * 0.22;
    base *= 1.0 + (ch_noise(w * 2.3) - 0.5) * 0.12;
  } else if (${m('carved')}) {
    // carving: relief lit from the upper left, as noise against itself a step away
    float k = 1.0 - smoothstep(0.06, 0.3, px); vec2 o = vec2(0.07, -0.09);
    float d = (ch_noise(w * 3.1) - ch_noise((w + o) * 3.1)) * 0.9 + (ch_noise(w * 7.0) - ch_noise((w + o * 0.5) * 7.0)) * 0.5;
    d *= k; base *= 0.96 + clamp(d, -0.45, 0.45) * 0.75; bump = d * 0.6;
  } else if (${m('flute')}) {
    float k = 1.0 - smoothstep(0.12, 0.4, fa.x * 18.0 / 6.2832), fl = 0.5 + 0.5 * cos(vAux.x * 18.0);
    base *= 1.0 - k * 0.34 * smoothstep(0.35, 1.0, fl);
  } else if (${m('slate')}) {
    vec3 c = ch_courses(vec2(q.x, q.y * slope), vec2(0.42, 0.3), 0.012, vec2(px, px));
    float tone = ch_noise(w * 0.5);
    base *= 0.9 + 0.22 * tone; base *= 1.0 + c.y * 0.17; base = mix(base, base * 0.7, c.x); spec = 0.04;
  } else if (${m('copper')}) {
    base *= 0.86 + 0.26 * ch_noise(w * vec2(2.5, 0.8)); 
  } else if (${m('roof')}) {
    base *= 0.92 + 0.14 * ch_noise(q * 0.35); 
    base = mix(base, base * 0.9, ch_line(fract(q.x / 6.0) * 6.0 - 3.0, 0.05, px) + ch_line(fract(q.y / 6.0) * 6.0 - 3.0, 0.05, px));
  } else if (${m('iron')} || ${m('louver')}) {
    base *= 0.96 + 0.07 * ch_noise(w * vec2(0.9, 0.25));
    if (${m('louver')}) {
      float f = fract(q.y / 0.55), k = 1.0 - smoothstep(0.12, 0.4, px / 0.55);
      base *= mix(0.88, mix(0.62, 1.04, smoothstep(0.08, 0.5, f)), k);
    } else { vec3 c = ch_courses(q, vec2(2.4, 1.9), 0.03, vec2(px)); base = mix(base, base * 0.8, c.x); }
  } else if (${m('clock')}) {
    // the dial: rings, twelve bold numerals as strokes, minute marks, tracery, and the hands at ten past ten
    float r = length(vAux), a = atan(vAux.x, vAux.y), p = max(fa.x, fa.y);
    vec3 ink = vec3(0.11, 0.13, 0.13);
    float hour = a / 6.2832 * 12.0, h = (fract(hour + 0.5) - 0.5) / 12.0 * 6.2832 * r, mn = (fract(a / 6.2832 * 60.0 + 0.5) - 0.5) / 60.0 * 6.2832 * r;
    float d = max(ch_line(r - 0.97, 0.022, p), max(ch_line(r - 0.88, 0.01, p), ch_line(r - 0.56, 0.012, p)));
    d = max(d, ch_line(mn, 0.008, p) * step(0.88, r) * step(r, 0.96));
    float idx = floor(hour + 0.5), bars = mod(idx + 12.0, 3.0) < 0.5 ? 1.0 : 0.0;
    float num = max(ch_line(abs(h) - 0.032, 0.014 + 0.006 * bars, p), ch_line(h, 0.012, p) * (1.0 - bars));
    d = max(d, num * smoothstep(0.62 - p, 0.62 + p, r) * (1.0 - smoothstep(0.84 - p, 0.84 + p, r)));
    d = max(d, 0.4 * ch_line(abs(length(vec2(abs(vAux.x), abs(vAux.y)) - 0.27) - 0.2), 0.012, p) * step(r, 0.55));
    vec2 mh = vec2(sin(1.0472), cos(1.0472)), hh = vec2(sin(-0.96), cos(-0.96));
    float alongM = dot(vAux, mh), alongH = dot(vAux, hh);
    float hand = max(ch_line(dot(vAux, vec2(mh.y, -mh.x)), 0.026 * (1.15 - alongM), p) * step(-0.18, alongM) * step(alongM, 0.86),
                     ch_line(dot(vAux, vec2(hh.y, -hh.x)), 0.05 * (1.0 - 0.8 * alongH), p) * step(-0.14, alongH) * step(alongH, 0.56));
    d = max(d, max(hand, 1.0 - smoothstep(0.06 - p, 0.06 + p, r)));
    base = mix(base, ink, d);
${film?.surface ?? ''}  } else if (metal) {
    spec = 0.5; base *= 0.85 + 0.3 * ch_noise(w * 1.3);
  }

  // the shade of the ledge above: the sun's shadow by its reach, and less sky
  vec2 lh = normalize(l.xy);
  float toward = dot(n.xy, l.xy), drop = toward > 0.02 ? ledge * l.z / max(toward, 0.08) : 0.0;
  float under = ledge > 0.0 ? 1.0 - 0.5 * exp(-below / max(ledge, 0.05) * 0.9) : 1.0;
  float sunny = ledge > 0.0 ? smoothstep(drop - max(px, 0.03), drop + max(px, 0.03), below) : 1.0;
  ao *= under;
  // a pavement's shade at the foot of the wall
  ao *= mix(0.78, 1.0, smoothstep(0.0, 5.0, vPos.z));

  float ndl = max(dot(n, l), 0.0) * (1.0 + bump);
  float lit = ndl > 0.0 && ao > 0.05 ? ch_sun(vPos + n * 0.3, l) * sunny : 0.0;
  lit *= mix(0.55, 1.0, smoothstep(0.3, 0.8, ao));
  vec3 sunC = vec3(1.0, 0.95, 0.855), skyC = vec3(0.95, 0.97, 1.02), warm = vec3(1.0, 0.92, 0.79);
  // the sky by how far a part faces up, the bright quarter of it to the south-west, and light back off the pavement
  float sky = 0.54 + 0.14 * up, west = max(dot(n, normalize(vec3(-0.75, -0.45, 0.42))), 0.0);
  vec3 light = sunC * ndl * lit * 0.63 + skyC * ao * sky * (1.0 - bump * 0.6) + vec3(0.98, 0.97, 0.96) * west * 0.32 * ao + warm * (0.5 - 0.5 * up) * 0.2 * ao;
  light *= 0.86;   // so that sunlit stone here is no lighter than the scene's own light stone in the same sun (look/)

  if (glass) {
    // panes: colour.r the width over 40, colour.g the height over 16; aux from the middle of the sill
    float gw = vColor.r * 255.0 / 40.0, h = vColor.g * 255.0 / 16.0, p = px;
    vec2 e = vec2(gw * 0.5 - abs(vAux.x), vAux.y);
    float frame = max(max(ch_line(e.x, 0.09, p), ch_line(e.y, 0.1, p)), max(ch_line(vAux.y - h * 0.5, 0.055, p), vColor.b < 0.5 ? ch_line(vAux.y - h, 0.1, p) : ch_line(vAux.y - h, 0.05, p)));
    if (gw > 1.2) frame = max(frame, ch_line(vAux.x, 0.035, p) * (1.0 - smoothstep(0.1, 0.4, p)));
    vec3 rl = reflect(-v, n);
    float fres = 0.16 + 0.6 * pow(1.0 - max(dot(n, v), 0.0), 3.0), room = ch_hash(floor(vec2(vPos.x + vPos.y * 1.7, vPos.z) * 0.31));
    vec3 dark = mix(vec3(0.10, 0.12, 0.14), vec3(0.27, 0.27, 0.25), room * room);
    // a blind part way down in some
    float blind = step(0.55, room) * smoothstep(-p, p, vAux.y - h * (0.35 + 0.5 * fract(room * 7.3)));
    dark = mix(dark, vec3(0.55, 0.53, 0.47), blind * 0.6);
    vec3 pane = mix(dark, look_env(rl, 0.25), fres);
    vec3 wood = vec3(0.32, 0.25, 0.20) * (light + 0.15);
    fragColor = vec4(mix(pane, wood, frame) * mix(0.75, 1.0, ao), 1.0);
${film?.wall ?? ''}  } else if (${m('glow')}) {
    fragColor = vec4(min(base * 1.08 + 0.02, vec3(1.0)), 1.0);
  } else if (${m('shade')}) {
    float r = dot(vAux, vAux);
    fragColor = vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, ${SHADOW_ALPHA.toFixed(3)} * (1.0 - smoothstep(0.35, 1.0, r)));
  } else if (${m('paving')}) {
    // laid over the scene's own ground, which keeps its colour and its shadows: aux.x fades the edges; aux.y 0 for the
    // joints and a tone per slab, 1 for a wash of the surface's own colour
    if (vAux.y > 0.5) fragColor = vec4(base, 0.5 * vAux.x);
    else {
      vec3 c = ch_courses(vPos.xy, vColor.rg * 255.0 / 100.0, 0.014, vec2(px));
      float k = 1.0 - smoothstep(0.08, 0.3, px);
      fragColor = vec4(c.y > 0.0 && c.x < 0.5 ? vec3(1.0) : vec3(0.22, 0.21, 0.20), max(c.x * 0.3, abs(c.y) * 0.11 * (1.0 - c.x)) * k * vAux.x);
    }
  } else if (${m('ice')}) {
    // ice: skate cuts as thin arcs, a worn track round the edge, a little depth, and the sky in it
    float k = 1.0 - smoothstep(0.05, 0.25, px), cuts = 0.0;
    for (int i = 0; i < 4; i++) {
      float fi = float(i); vec2 c = vec2(ch_hash(vec2(fi, 1.0)), ch_hash(vec2(fi, 2.0))) * 40.0 + vec2(-110.0, 5.0);
      float r = length(vPos.xy - c), t = fract(r / (0.9 + 0.3 * fi)) - 0.5;
      cuts += ch_line(t, 0.02, px) * step(0.5, ch_noise(vPos.xy * 0.35 + fi * 9.0));
    }
    float frost = ch_noise(vPos.xy * 0.45) * 0.6 + ch_noise(vPos.xy * 1.7) * 0.4;
    vec3 c = mix(base * vec3(0.86, 0.93, 0.98), vec3(0.97, 0.985, 1.0), frost * 0.7) * (0.70 + 0.28 * lit);
    c = mix(c, vec3(1.0), min(cuts, 1.0) * k * 0.55);
    vec3 rl = reflect(-v, vec3(0.0, 0.0, 1.0));
    float fres = 0.1 + 0.5 * pow(1.0 - max(v.z, 0.0), 3.0);
    c = mix(c, look_env(rl, 0.3), fres * 0.7) + pow(max(dot(rl, l), 0.0), 60.0) * 0.35 * lit;
    fragColor = vec4(c, 1.0);
  } else if (${m('dark')}) {
    fragColor = vec4(base * (0.45 + 0.4 * ao), 1.0);
  } else {
    vec3 c = base * light;
    if (spec > 0.0) { vec3 hv = normalize(l + v); c += spec * pow(max(dot(n, hv), 0.0), 24.0) * lit * sunC + spec * 0.16 * look_env(reflect(-v, n), 0.2) * ao; }
    fragColor = vec4(c, 1.0);
  }
  geometry.uv = q;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

export type NearModelLayerProps = LayerProps & {
  mesh: Mesh; boxes: number[][];
  /** The building's origin in scene metres, and its east as a direction. */
  place: [number, number, number, number];
  /** The height its pavement is drawn at. */
  base: number;
  /** On raised ground, which the page exaggerates: how much higher its top is drawn, and that top's height. */
  lift?: [number, number];
  /** Surfaces of this layer's own, in a program of its own. In a film every layer has the film's, which hold them too. */
  extra?: FilmShader | null;
};
const defaultProps: DefaultProps<NearModelLayerProps> = {
  mesh: { type: 'object', value: null as unknown as Mesh, compare: false }, boxes: { type: 'object', value: [], compare: false },
  place: { type: 'array', value: [0, 0, 1, 0], compare: true }, base: 0, lift: { type: 'array', value: [0, 1], compare: true }, extra: { type: 'object', value: null, compare: false },
};

export class NearModelLayer extends Layer<NearModelLayerProps> {
  static layerName = 'NearModelLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model };
  getShaders() { return super.getShaders({ vs: vs(), fs: fs(film ?? this.props.extra ?? undefined), modules: [project32, lookModule, hallModule()] }); }
  initializeState(): void {}
  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (!params.changeFlags.extensionsChanged && this.state.model && params.props.mesh === params.oldProps.mesh) return;
    this.state.model?.destroy();
    const g = this.props.mesh;
    this.state.model = new Model(this.context.device, {
      ...this.getShaders(), id: this.props.id, bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
      geometry: new Geometry({ topology: 'triangle-list', indices: { size: 1, value: g.indices } as never, attributes: {
        positions: { size: 3, value: g.positions }, normals: { size: 4, value: g.normals, normalized: true }, colors: { size: 4, value: g.colors, normalized: true }, aux: { size: 2, value: g.aux },
      } as never }),
    });
  }
  draw(): void {
    const { model } = this.state;
    if (!model) return;
    const { boxes, place, base, lift } = this.props, [, , c, s] = place, [x, y, z] = SUN_DIRECTION.map(k => -k), l = Math.hypot(x, y, z);
    const pad = (k: number) => Array.from({ length: SHADE_BOXES }, (_, i) => { const q = boxes[i]; return q ? (k ? [q[2], q[3], q[4], 0] : [q[0], q[1], q[5] ?? -5, 0]) : [0, 0, 0, 0]; });
    model.shaderInputs.setProps({ cityHall: { place, base, ...(film ? { lift: lift! } : {}), boxCount: Math.min(boxes.length, SHADE_BOXES), sun: [(x * c + y * s) / l, (-x * s + y * c) / l, z / l, 0], boxLo: pad(0), boxHi: pad(1) } } as never);
    model.draw(this.context.renderPass);
  }
}
