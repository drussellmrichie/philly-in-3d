/**
 * Block-scale entourage drawn as instances of one code-made mesh per kind (streetsMeshes.ts), on
 * the pattern of the traffic layer (trafficBoxes.ts). The same layer draws a kind three ways:
 *
 * - `solid`: the mesh, lit by the scene's sun and sky (gouraud, as the buildings and traffic are). An instance that
 *   stands in a building's shadow (`shade`) loses most of its sun.
 * - `shadow`: the mesh pushed down to the ground along the sunlight, as the buildings' drop shadows are
 *   (look/shadows.ts), in the same tone and with the same stencil, so that a car's shadow inside a building's shadow
 *   does not darken it twice. Drawn after the building shadows.
 * - `blob`: a soft dark patch under the footprint, the contact shade where a thing meets the ground (DESIGN.md 10.4).
 *
 * The data is static per picture: built once and kept (the data identity rule, DESIGN.md 14.1).
 */
import { Layer, gouraudMaterial, project32, type DefaultProps, type LayerProps, type UpdateParameters } from '@deck.gl/core';
import { Geometry, Model } from '@luma.gl/engine';
import { SHADOW_ALPHA, SHADOW_COLOR, SHADOW_LIFT_M, SUN_DIRECTION } from './palette';
import type { Mesh } from './streetsMeshes';

export type StreetMode = 'solid' | 'shadow' | 'blob';

const uniformBlock = /* glsl */ `\
layout(std140) uniform streetsUniforms {
  float mode;
  float blob;
  vec2 foot;
  vec4 sunDir;
} streets;
`;

type StreetProps = { mode: number; blob: number; foot: [number, number]; sunDir: number[] };
const streetsModule = {
  name: 'streets',
  vs: uniformBlock,
  fs: uniformBlock,
  uniformTypes: { mode: 'f32', blob: 'f32', foot: 'vec2<f32>', sunDir: 'vec4<f32>' },
  getUniforms: (p?: Partial<StreetProps>) => (p ?? {}),
} as const;

const vs = /* glsl */ `\
#version 300 es
#define SHADER_NAME street-entourage-vertex
in vec3 positions;
in vec3 normals;
in vec4 colors;
in vec3 instancePositions;   // the thing's foot, scene metres from the origin
in float instanceHeadings;   // radians from +x
in vec3 instanceScales;
in vec4 instanceColors;
in vec4 instanceColors2;
in float instanceShade;      // 0 in the sun, 1 in a building's shadow
out vec4 vColor;
out vec2 vUv;
void main(void) {
  float c = cos(instanceHeadings), s = sin(instanceHeadings);
  vec3 local = positions * instanceScales;
  if (streets.mode > 1.5) local = vec3(positions.xy * streets.foot * 1.35, 0.02);   // blob: a quad under the footprint
  vec3 pos = instancePositions + vec3(local.x * c - local.y * s, local.x * s + local.y * c, local.z);
  vUv = positions.xy * 2.0;
  if (streets.mode > 0.5 && streets.mode < 1.5) {
    // shadow: along the light to the ground, as look/shadows.ts pushes the buildings
    vec3 sd = streets.sunDir.xyz;
    vec2 dir = normalize(sd.xy);
    float run = pos.z * length(sd.xy) / max(-sd.z, 0.05);
    pos = vec3(pos.xy + dir * run, ${SHADOW_LIFT_M.toFixed(2)});
  }
  geometry.worldPosition = pos;
  gl_Position = project_position_to_clipspace(pos, vec3(0.0), vec3(0.0), geometry.position);
  DECKGL_FILTER_GL_POSITION(gl_Position, geometry);
  vec3 base = colors.a < 0.25 ? instanceColors.rgb : (colors.a < 0.75 ? instanceColors2.rgb : colors.rgb);
  if (streets.mode < 0.5) {
    vec3 n = vec3(normals.x * c - normals.y * s, normals.x * s + normals.y * c, normals.z);
    geometry.normal = project_normal(n);
    vec3 lit = lighting_getLightColor(base, project.cameraPosition, geometry.position.xyz, geometry.normal);
    // in a building's shadow the sun's part goes: about the sky's share of the light is left
    vColor = vec4(mix(lit, base * 0.62, instanceShade * 0.85), 1.0);
  } else if (streets.mode < 1.5) {
    vColor = vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, ${SHADOW_ALPHA.toFixed(3)});
  } else {
    vColor = vec4(${SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')}, streets.blob);
  }
  DECKGL_FILTER_COLOR(vColor, geometry);
}
`;

const fs = /* glsl */ `\
#version 300 es
#define SHADER_NAME street-entourage-fragment
precision highp float;
in vec4 vColor;
in vec2 vUv;
out vec4 fragColor;
void main(void) {
  fragColor = vColor;
  if (streets.mode > 1.5) {
    float r2 = dot(vUv, vUv);
    if (r2 > 1.0) discard;
    float k = 1.0 - r2;
    fragColor.a *= k * k;
  }
  geometry.uv = vUv;
  DECKGL_FILTER_COLOR(fragColor, geometry);
}
`;

export type StreetLayerProps = LayerProps & { mesh: Mesh; mode: StreetMode; foot: [number, number]; blob: number; material?: unknown };

const defaultProps: DefaultProps<StreetLayerProps> = {
  mesh: { type: 'object', value: null as unknown as Mesh, compare: false },
  mode: 'solid',
  foot: { type: 'array', value: [1, 1], compare: true },
  blob: 0.4,
  material: true,
};

const QUAD: Mesh = (() => {
  const p = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0];
  return { positions: new Float32Array(p), normals: new Float32Array(18).map((_, i) => (i % 3 === 2 ? 1 : 0)), colors: new Float32Array(24), count: 6 };
})();

export class StreetEntourageLayer extends Layer<StreetLayerProps> {
  static layerName = 'StreetEntourageLayer';
  static defaultProps = defaultProps;
  declare state: { model?: Model };

  getShaders() {
    return super.getShaders({ vs, fs, modules: [project32, gouraudMaterial, streetsModule] });
  }

  initializeState(): void {
    this.getAttributeManager()!.addInstanced({
      instancePositions: { size: 3, type: 'float32', accessor: 'getPosition' },
      instanceHeadings: { size: 1, type: 'float32', accessor: 'getHeading' },
      instanceScales: { size: 3, type: 'float32', accessor: 'getScale', defaultValue: [1, 1, 1] },
      instanceColors: { size: 4, type: 'unorm8', accessor: 'getColor', defaultValue: [128, 128, 128, 255] },
      instanceColors2: { size: 4, type: 'unorm8', accessor: 'getColor2', defaultValue: [128, 128, 128, 255] },
      instanceShade: { size: 1, type: 'float32', accessor: 'getShade', defaultValue: 0 },
    });
  }

  updateState(params: UpdateParameters<this>): void {
    super.updateState(params);
    if (params.changeFlags.extensionsChanged || !this.state.model || params.props.mesh !== params.oldProps.mesh || params.props.mode !== params.oldProps.mode) {
      this.state.model?.destroy();
      const m = this.props.mode === 'blob' ? QUAD : this.props.mesh;
      this.state.model = new Model(this.context.device, {
        ...this.getShaders(),
        id: this.props.id,
        bufferLayout: this.getAttributeManager()!.getBufferLayouts(),
        geometry: new Geometry({
          topology: 'triangle-list',
          attributes: { positions: { size: 3, value: m.positions }, normals: { size: 3, value: m.normals }, colors: { size: 4, value: m.colors } },
        }),
        isInstanced: true,
      });
      this.getAttributeManager()!.invalidateAll();
    }
  }

  draw(): void {
    const { model } = this.state;
    if (!model) return;
    const mode = this.props.mode === 'solid' ? 0 : this.props.mode === 'shadow' ? 1 : 2;
    model.shaderInputs.setProps({ streets: { mode, blob: this.props.blob, foot: this.props.foot, sunDir: [...SUN_DIRECTION, 0] } });
    model.setInstanceCount(this.getNumInstances());
    model.draw(this.context.renderPass);
  }
}
