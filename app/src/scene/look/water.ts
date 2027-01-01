/**
 * Water drawn as a map draws it (DESIGN.md 7, 10.2; docs/art_direction.md rule 1): one flat tone for every river,
 * creek, and pond, and a paler band inside the shore. The pipeline cuts the water WATER_SHORE_M from the shore of its
 * own dated state and gives every vertex its distance to that shore (`shore`, metres), held under WATER_SHORE_M in
 * every triangle of the band and never under it outside. The band's inner edge is therefore an edge of the geometry:
 * crisp at every zoom, and it follows the shoreline of the year on screen. The shore itself is a line of its own
 * (scene/layers.ts, the `shoreline` layer).
 *
 * Very near, the surface carries ripples (below): illustrative detail, which follows its switch.
 */
import { wholeNumber } from '../norm_attributes';
import type { Layer } from '@deck.gl/core';
import { WATER, WATER_SHALLOW, WATER_SHORE_M } from '../palette';
import { CANOPY_GLSL } from './canopy';
import { LookExtension, lookModule } from './uniforms';

const v3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const f = (x: number) => x.toFixed(4);

/** Ripples: wavelets about this long across and along (m), two layers at unlike sizes and angles so that no lattice
 *  shows; how far they move the tone; and the level of detail (DESIGN.md 10.1), in ripples per pixel: full under the
 *  first, none over the second, so they are drawn only where a ripple is several pixels long. # heuristic */
export const RIPPLE_M: [number, number] = [7, 16];
export const RIPPLE_SECOND = 2.3;
export const RIPPLE_TONE = 0.06;
export const RIPPLE_LOD: [number, number] = [0.10, 0.28];
/** The small wavelets drawn very near: how many to a ripple, and the ripples per pixel between which they fade out.
 *  # heuristic */
export const RIPPLE_FINE = 5.3;
export const RIPPLE_NEAR: [number, number] = [0.010, 0.035];
/** The shore line (scene/layers.ts): its width on the ground (m), held between these pixel widths, and the zooms over
 *  which it fades in, so that in a wide view a creek is not two dark lines. # heuristic */
export const SHORE_LINE_M = 2.5;
export const SHORE_LINE_PX: [number, number] = [0.9, 2.2];
export const SHORE_LINE_ZOOM: [number, number] = [11.0, 12.5];

export class WaterExtension extends LookExtension {
  static extensionName = 'WaterExtension';
  static defaultProps = { getShoreDist: { type: 'accessor', value: 0 } };
  initializeState(this: Layer): void {
    this.getAttributeManager()?.add({ shoreDist: { size: 1, type: 'unorm8', stepMode: 'dynamic', accessor: 'getShoreDist' } });
  }
  getShaders(this: Layer): object {
    // Ripples drift with the clock time; where the surface throws the sun at the camera it glints. Both are a function
    // of the camera, the sun, and the clock time, and both stop where a ripple is under a few pixels: from there out
    // the water is the flat tone, as on a map. The derivative is taken before the branch (CLAUDE.md gotchas).
    const fsSurface = /* glsl */ `
    {
      vec2 q = wa_world / vec2(${f(RIPPLE_M[0])}, ${f(RIPPLE_M[1])});
      float wa_px = fwidth(q.x);
      float lod = (look.illustrative > 0.5 ? 1.0 : 0.0) * (1.0 - smoothstep(${f(RIPPLE_LOD[0])}, ${f(RIPPLE_LOD[1])}, wa_px));
      if (lod > 0.0) {
        float t = look.seconds;
        vec2 a = q + vec2(0.050, 0.012) * t;
        vec2 b = mat2(0.82, -0.57, 0.57, 0.82) * q / ${f(RIPPLE_SECOND)} - vec2(0.030, 0.018) * t;
        float n0 = can_noise(a) * 0.6 + can_noise(b) * 0.4;
        // the slope that throws the sun: both layers', the second turned back to the first's axes, so that no square of
        // the noise's grid shows, and very near a third of small wavelets, which breaks a glint up into sparkles
        vec2 g = vec2(can_noise(a + vec2(0.25, 0.0)) - can_noise(a), can_noise(a + vec2(0.0, 0.25)) - can_noise(a)) * 0.6;
        g += vec2(can_noise(b + vec2(0.25, 0.0)) - can_noise(b), can_noise(b + vec2(0.0, 0.25)) - can_noise(b)) * mat2(0.82, -0.57, 0.57, 0.82) * 0.7;
        float near = 1.0 - smoothstep(${f(RIPPLE_NEAR[0])}, ${f(RIPPLE_NEAR[1])}, wa_px);
        if (near > 0.0) {
          vec2 c = mat2(0.57, 0.82, -0.82, 0.57) * q * vec2(${f(RIPPLE_FINE)}) + vec2(0.11, -0.07) * t;
          g += near * 0.45 * vec2(can_noise(c + vec2(0.25, 0.0)) - can_noise(c), can_noise(c + vec2(0.0, 0.25)) - can_noise(c));
        }
        fragColor.rgb *= 1.0 + (n0 - 0.5) * ${f(2 * RIPPLE_TONE)} * lod;
        vec3 N = normalize(vec3(-g * 0.55, 1.0));
        vec3 R = reflect(-normalize(wa_view), N);
        float sd = max(dot(R, -look.sunDir.xyz), 0.0);
        fragColor.rgb += lod * vec3(1.0, 0.95, 0.84) * (0.28 * pow(sd, 70.0) + 0.06 * pow(sd, 10.0));
      }
    }
`;
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': `in float shoreDist;${wholeNumber('shoreDist', 255)}\nout float wa_d;\nout vec3 wa_view;\nout vec2 wa_world;`,
        'vs:#main-end': '  wa_d = shoreDist;\n  wa_view = project.cameraPosition - geometry.position.xyz;\n  wa_world = vertexPositions.xy;\n',
        'fs:#decl': `in float wa_d;\nin vec3 wa_view;\nin vec2 wa_world;\n${CANOPY_GLSL}`,
        'fs:#main-end': `
  fragColor.rgb = wa_d < ${f(WATER_SHORE_M - 0.5)} ? ${v3(WATER_SHALLOW)} : ${v3(WATER)};
${fsSurface}
`,
      },
    };
  }
}
