/**
 * The look's shared shader module (DESIGN.md 10.6): one uniform block read by every look extension, holding the scene
 * year, the clock time, the sun, the haze, and the illustrative-detail switch. Never compile a year into shader
 * source: each new value would be a new shader.
 *
 * Each extension's `draw` sets the module's props from `lookState`, which `makeLayers` fills before every frame, the
 * same way DataFilterExtension sets its own uniforms.
 */
import { LayerExtension, type Layer } from '@deck.gl/core';
import { HAZE_COLOR, HAZE_FAR, HAZE_HORIZON, hazeHorizonFar, HAZE_HORIZON_FAR, HAZE_MAX, HAZE_NEAR, SUN_DIRECTION } from '../palette';

export interface LookState {
  /** Scene year (decimal). */
  year: number;
  /** Clock time in seconds: drives motion (traffic), never existence. */
  seconds: number;
  /** Illustrative detail (DESIGN.md 2, rule 8): facades, roof forms, rule-drawn land cover, traffic. */
  illustrative: boolean;
  /** Far shade for town ground and roads at this zoom (palette.ts farShade; DESIGN.md 10.4). */
  farShade: number;
  /** Block scale: 0 below palette.ts NEAR_ZOOM, 1 above it, eased between (the near tier, docs/art_direction_street.md). */
  near: number;
  /** The band round the camera where the measured 3D trees stand (scene/trees.ts): the eye's x and y in scene metres,
   *  its height above the ground, and the band's outer radius (0: no 3D trees this frame). */
  trees: [number, number, number, number];
  /** Always false here. It lets a feature with a year past PROPOSED_YEAR hold, and no data of this map has one. */
  proposed: boolean;
  /** No haze (the ground bake's passes draw the ground's colour; the ring hazes it: scene/ground_bake.ts). */
  noHaze?: boolean;
}

/** A start or end year at or past this holds only with look.proposed on. No data of this map has one. */
export const PROPOSED_YEAR = 10000;

/** GLSL: a start (`off` 1e6, never) or end (`off` 9999, never ends) year as it holds this frame. Needs the look module. */
export const PROPOSED_YEAR_GLSL = /* glsl */ `
float look_year(float y, float off) {
  return y > ${(PROPOSED_YEAR - 0.5).toFixed(1)} ? (look.proposed > 0.5 ? y - ${PROPOSED_YEAR.toFixed(1)} : off) : y;
}
`;

export const lookState: LookState = { year: 1600, seconds: 0, illustrative: true, farShade: 0, near: 0, trees: [0, 0, 0, 0], proposed: false };

// std140: four scalars fill one 16-byte slot, then each vec4 its own; a scalar after them starts a new slot (farShade,
// near, and proposed share one, and trees starts the next). sunDir.w: the depth at which the haze is full (palette.ts
// hazeHorizonFar).
const block = /* glsl */ `\
layout(std140) uniform lookUniforms {
  float year;
  float seconds;
  float illustrative;
  float hazeMax;
  vec4 sunDir;
  vec4 hazeColor;
  float farShade;
  float near;
  float proposed;
  vec4 trees;
} look;
`;

/** Haze with view depth, in screen heights (1.5 at the centre of the frame; DESIGN.md 10.4). 0 near, hazeMax far. */
const fsFunctions = /* glsl */ `
float look_hazeAmount() {
  float d = 1.0 / gl_FragCoord.w;
  // past the far edge of a frame at pitch 60 (HAZE_FAR), a low view's land goes on into the haze the sky starts from
  float h = smoothstep(${HAZE_NEAR.toFixed(2)}, ${HAZE_FAR.toFixed(2)}, d) * look.hazeMax;
  return mix(h, ${HAZE_HORIZON.toFixed(2)}, smoothstep(${HAZE_FAR.toFixed(2)}, look.sunDir.w, d) * step(1e-3, look.hazeMax));
}
vec3 look_haze(vec3 color) { return mix(color, look.hazeColor.rgb, look_hazeAmount()); }
// What glass reflects, stylised (no scene is traced; DESIGN.md 10.3, glass): looking down, the city below, a warm mid
// grey; toward the horizon, the haze tone; above it, the sky. 'up' (0 to 1) pales it toward the horizon, as a
// reflection higher on a wall reaches farther.
vec3 look_env(vec3 r, float up) {
  vec3 city = vec3(${(104 / 255).toFixed(3)}, ${(104 / 255).toFixed(3)}, ${(102 / 255).toFixed(3)});
  vec3 horizon = look.hazeColor.rgb;
  vec3 zenith = vec3(${(126 / 255).toFixed(3)}, ${(162 / 255).toFixed(3)}, ${(206 / 255).toFixed(3)});
  float t = clamp(1.0 + r.z * 1.8 + up, 0.0, 1.0);
  return r.z < 0.0 ? mix(city, horizon, t * t) : mix(horizon, zenith, sqrt(clamp(r.z, 0.0, 1.0)));
}
`;

type LookProps = {
  year: number; seconds: number; illustrative: number; hazeMax: number; sunDir: number[]; hazeColor: number[]; farShade: number; near: number;
  proposed: number; trees: number[];
};

export const lookModule = {
  name: 'look',
  vs: block,
  fs: block + fsFunctions,
  uniformTypes: {
    year: 'f32', seconds: 'f32', illustrative: 'f32', hazeMax: 'f32', sunDir: 'vec4<f32>', hazeColor: 'vec4<f32>', farShade: 'f32', near: 'f32', proposed: 'f32', trees: 'vec4<f32>',
  },
  getUniforms: (p?: Partial<LookProps>) => (p ?? {}),
} as const;

function currentProps(viewport?: { height: number; metersPerPixel: number }): LookProps {
  return {
    year: lookState.year, seconds: lookState.seconds, illustrative: lookState.illustrative ? 1 : 0,
    hazeMax: lookState.noHaze ? 0 : HAZE_MAX, sunDir: [...SUN_DIRECTION, viewport ? hazeHorizonFar(viewport) : HAZE_HORIZON_FAR], hazeColor: [...HAZE_COLOR.map(c => c / 255), 1],
    farShade: lookState.farShade, near: lookState.near, proposed: lookState.proposed ? 1 : 0, trees: lookState.trees,
  };
}

/** Base for every look extension: brings the shared module and sets its uniforms on each draw. */
export class LookExtension<Opts extends object = object> extends LayerExtension<Opts> {
  static extensionName = 'LookExtension';
  // deck.gl's LayerExtension leaves `opts` unset when none are given
  constructor(opts?: Opts) { super((opts ?? {}) as Opts); }
  getShaders(this: Layer, _extension: LookExtension<Opts>): object {
    return { modules: [lookModule] };
  }
  draw(this: Layer, _params?: unknown, _extension?: unknown): void {
    (this as unknown as { setShaderModuleProps(p: object): void }).setShaderModuleProps({ look: currentProps(this.context.viewport) });
  }
}

/**
 * Haze for a layer drawn in opaque colours: the colour eases toward the haze tone with depth. With `alpha: true`
 * (dark overlays such as the relief and the drop shadows) the overlay fades out instead, so far ground is not
 * lightened by a pale wash.
 */
export class HazeExtension extends LookExtension<{ alpha?: boolean }> {
  static extensionName = 'HazeExtension';
  getShaders(this: Layer, extension: HazeExtension): object {
    const code = extension.opts?.alpha
      ? '  fragColor.a *= max(0.0, 1.0 - look_hazeAmount() / max(look.hazeMax, 1e-3));\n'
      : '  fragColor.rgb = look_haze(fragColor.rgb);\n';
    return { modules: [lookModule], inject: { 'fs:#main-end': code } };
  }
}
