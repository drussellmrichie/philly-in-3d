/**
 * The people of Dilworth Park's winter scene as instances of one figure (people.ts). The vertex shader walks, skates, or
 * stands it: the legs swing from the hip and bend at the knee, the arms from the shoulder and the elbow, each by the
 * person's own stride. One draw; the shadow is a soft patch along the scene's sun.
 */
import { Layer, project32, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import type { Buffer } from '@luma.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { SHADOW_ALPHA, SHADOW_COLOR, SUN_DIRECTION } from '../palette';
import { figure, FIGURE_M, LIVE, people, type Folk } from './people';

const block = /* glsl */ `\
layout(std140) uniform plazaUniforms {
  vec4 place;
  vec4 sun;
  float base;
  float size;
} plaza;
`;
const plazaModule = {
  name: 'plaza', vs: block, fs: block, uniformTypes: { place: 'vec4<f32>', sun: 'vec4<f32>', base: 'f32', size: 'f32' },
  getUniforms: (p?: Record<string, unknown>) => (p ?? {}),
} as const;

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME plaza-people-vertex
in vec3 positions;
in vec3 normals;
in vec2 parts;            // the limb, and the colour's slot
in vec4 instanceStands;   // x, y, z in the building's axes, and the heading
in vec3 instanceStrides;  // the stride's phase, how they move, their size
in vec3 instanceCoats;
in vec3 instanceLegs;
in vec3 instanceSkins;
in vec3 instanceHats;
out vec4 vColor;
out vec3 vUv;
// turned forward by a about the axis across the body at height h
void swing(inout vec3 p, inout vec3 n, float h, float a) {
  float c = cos(a), s = sin(a), z = p.z - h;
  p = vec3(p.x * c - z * s, p.y, h + p.x * s + z * c);
  n = vec3(n.x * c - n.z * s, n.y, n.x * s + n.z * c);
}
void aside(inout vec3 p, inout vec3 n, vec2 at, float a) {
  float c = cos(a), s = sin(a); vec2 q = p.yz - at;
  p.yz = at + vec2(q.x * c - q.y * s, q.x * s + q.y * c); n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
}
void main(void) {
  float ph = instanceStrides.x, how = instanceStrides.y, k = instanceStrides.z * plaza.size, limb = parts.x;
  vec3 p = positions, n = normals;
  bool walk = how < 0.5, skate = how > 0.5 && how < 1.5, spin = how > 2.5 && how < 3.5, sit = how > 3.5 && how < 4.5, wave = how > 4.5;
  float side = limb < 1.5 || (limb > 2.5 && limb < 3.5) ? 1.0 : -1.0, f = ph + (side > 0.0 ? 0.0 : 3.14159);
  float drop = 0.0, lean = walk ? 0.05 : skate ? 0.30 : spin ? 0.0 : 0.02;
  if (limb > 0.5 && limb < 2.5) {
    float push = max(0.0, sin(f));
    float hip = walk ? 0.46 * sin(f) : skate ? 0.42 - 0.95 * push : spin ? 0.05 : sit ? 1.45 : 0.03 * side;
    float knee = walk ? 0.12 + 0.8 * max(0.0, cos(f)) * (0.5 + 0.5 * cos(f)) : skate ? 0.62 * (1.0 - push) : sit ? 1.4 : 0.04;
    swing(p, n, 0.49, -knee * smoothstep(0.56, 0.42, p.z));
    swing(p, n, 0.92, hip * smoothstep(1.0, 0.84, positions.z));
    if (skate) aside(p, n, vec2(0.09 * side, 0.92), side * 0.34 * push * smoothstep(1.0, 0.84, positions.z));
  } else if (limb > 2.5 && limb < 4.5) {
    bool up = wave && side > 0.0;   // one arm up, waving
    float bend = up ? 0.35 : walk ? 0.45 : skate ? 0.5 : spin ? 0.1 : 1.15, reach = up ? 2.75 : walk ? -0.42 * sin(f) : skate ? -0.62 * sin(f) - 0.1 : spin ? 0.0 : 0.12;
    swing(p, n, 1.12, bend * smoothstep(1.18, 1.05, p.z));
    swing(p, n, 1.39, reach);
    aside(p, n, vec2(0.2 * side, 1.39), side * (spin ? 1.35 : skate ? 0.28 : up ? 0.12 + 0.16 * sin(ph * 4.0) : 0.06));
  }
  if (limb < 0.5 || limb > 2.5) swing(p, n, 0.92, -lean * smoothstep(0.7, 1.05, positions.z));
  drop = walk ? 0.86 * (1.0 - cos(0.46 * sin(ph))) * 0.8 : skate ? 0.075 : sit ? 0.92 - 0.54 / instanceStrides.z : 0.0;   // (a seat's height, whoever sits on it)
  p.z -= drop;
  float c = cos(instanceStands.w), s = sin(instanceStands.w);
  vec3 q = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z) * k;
  vec3 m = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
  bool shadow = limb > 4.5;
  if (shadow) {
    vec2 d = -normalize(plaza.sun.xy); float l = ${FIGURE_M.toFixed(2)} * (sit ? 0.72 : 1.0) * length(plaza.sun.xy) / plaza.sun.z, a = positions.x * 0.5 * (l + 0.4) + l * 0.5, w = positions.y * 0.34;
    q = vec3(d * a + vec2(-d.y, d.x) * w, 0.0) * k; q.z = skate || spin ? -0.02 : 0.08;
  }
  vec3 local = vec3(instanceStands.xy + q.xy, plaza.base + instanceStands.z + q.z);
  vec2 r = plaza.place.zw;
  vec3 pos = vec3(plaza.place.xy + vec2(local.x * r.x - local.y * r.y, local.x * r.y + local.y * r.x), local.z);
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  float slot = parts.y;
  vec3 base = slot < 0.5 ? instanceCoats : slot < 1.5 ? instanceLegs : slot < 2.5 ? instanceSkins : slot < 3.5 ? instanceHats : slot < 4.5 ? vec3(0.16, 0.14, 0.14) : vec3(0.24, 0.17, 0.13);
  float ndl = max(dot(normalize(m), plaza.sun.xyz), 0.0);
  vec3 light = vec3(1.0, 0.95, 0.86) * ndl * 0.62 + vec3(0.95, 0.97, 1.02) * (0.52 + 0.16 * m.z) * mix(0.75, 1.0, smoothstep(0.0, 1.2, positions.z));
  vColor = shadow ? vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, ${(SHADOW_ALPHA * 1.1).toFixed(3)}) : vec4(base * light, 1.0);
  vUv = vec3(positions.xy, shadow ? 1.0 : 0.0);
  DECKGL_FILTER_COLOR(vColor, geometry);
}
`;
const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME plaza-people-fragment
precision highp float;
in vec4 vColor;
in vec3 vUv;
out vec4 fragColor;
void main(void) {
  fragColor = vColor;
  if (vUv.z > 0.5) {
    fragColor.a *= 1.0 - smoothstep(0.3, 1.0, dot(vUv.xy, vUv.xy));
    if (fragColor.a < 0.02) discard;
  }
  geometry.uv = vec2(0.0);
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

/** `folk`: how each of them looks; the park's own people without it. */
export type PlazaPeopleProps = LayerProps & { folk?: Folk[] | null; live: Float32Array; place: [number, number, number, number]; base: number; size: number };
const defaultProps: DefaultProps<PlazaPeopleProps> = { folk: { type: 'object', value: null, optional: true }, live: { type: 'object', value: new Float32Array(0), compare: true }, place: { type: 'array', value: [0, 0, 1, 0], compare: true }, base: 0, size: 1 };

export class PlazaPeopleLayer extends Layer<PlazaPeopleProps> {
  static layerName = 'PlazaPeopleLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model; live?: Buffer; looks?: Buffer };
  getShaders() { return super.getShaders({ vs, fs, modules: [project32, plazaModule] }); }
  initializeState(): void {}
  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    const { device } = this.context, { live } = this.props;
    if (params.changeFlags.extensionsChanged || !this.state.model) {
      this.state.model?.destroy(); this.state.live?.destroy(); this.state.looks?.destroy();
      const f = figure(), all = this.props.folk ?? people(), look = new Float32Array(all.length * 12);
      all.forEach((p, i) => look.set([...p.coat, ...p.legs, ...p.skin, ...p.hat].map(v => v / 255), i * 12));
      this.state.live = device.createBuffer({ data: live }); this.state.looks = device.createBuffer({ data: look });
      const v3 = (attribute: string, byteOffset: number, format = 'float32x3') => ({ attribute, format, byteOffset });
      this.state.model = new Model(device, {
        ...this.getShaders(), id: this.props.id, isInstanced: true, instanceCount: all.length,
        geometry: new Geometry({ topology: 'triangle-list', indices: { size: 1, value: f.indices } as never, attributes: {
          positions: { size: 3, value: f.positions }, normals: { size: 3, value: f.normals }, parts: { size: 2, value: f.parts } } as never }),
        bufferLayout: [
          { name: 'live', stepMode: 'instance', byteStride: LIVE * 4, attributes: [v3('instanceStands', 0, 'float32x4'), v3('instanceStrides', 16)] },
          { name: 'looks', stepMode: 'instance', byteStride: 48, attributes: [v3('instanceCoats', 0), v3('instanceLegs', 12), v3('instanceSkins', 24), v3('instanceHats', 36)] }] as never,
        attributes: { live: this.state.live, looks: this.state.looks },
      });
    } else if (live !== params.oldProps.live) this.state.live!.write(live);
  }
  finalizeState(context: never): void { super.finalizeState(context); this.state.model?.destroy(); this.state.live?.destroy(); this.state.looks?.destroy(); }
  draw(): void {
    const { model } = this.state;
    if (!model) return;
    const { place, base, size } = this.props, [, , c, s] = place, [x, y, z] = SUN_DIRECTION.map(k => -k), l = Math.hypot(x, y, z);
    model.shaderInputs.setProps({ plaza: { place, base, size, sun: [(x * c + y * s) / l, (-x * s + y * c) / l, z / l, 0] } } as never);
    model.setInstanceCount((this.props.folk ?? people()).length);   // (deck.gl sets it from `data`, which is empty)
    model.draw(this.context.renderPass);
  }
}
