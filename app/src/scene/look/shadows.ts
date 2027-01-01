/**
 * Drop shadows (DESIGN.md 10.4). The buildings layer is drawn once more, extruded, with every vertex pushed down to
 * the ground along the sunlight: a vertex at height z lands z * cot(sun altitude) away from the sun, the push capped at
 * SHADOW_MAX_M so a tower's shadow does not sweep across the frame. The projected roof and walls together cover
 * exactly the ground the building shades (the swept footprint), with no gap at the foot of a small house.
 *
 * Its faces overlap on the ground, and so do neighbours' shadows. The layer uses the stencil buffer so that each
 * ground pixel is shaded once: one even tone, however many faces cover it. The buildings, drawn after, stand on top.
 */
import type { Layer } from '@deck.gl/core';
import { SHADOW_ALPHA, SHADOW_COLOR, SHADOW_LIFT_M, SHADOW_MAX_M } from '../palette';
import { LookExtension, lookModule } from './uniforms';

export class ShadowExtension extends LookExtension {
  static extensionName = 'ShadowExtension';
  getShaders(this: Layer): object {
    const c = SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ');
    return {
      modules: [lookModule],
      inject: {
        // Buildings outside their years are culled by the data filter (gl_Position = 0). This code runs after that
        // and would bring every one of them back as a shadow to be rasterised and then discarded, so it keeps the cull.
        'vs:#main-end': /* glsl */ `
  if (dataFilter_value == 0.0) {
    gl_Position = vec4(0.0);
  } else {
#ifdef IS_SIDE_VERTEX
    vec3 sh_p = mix(vertexPositions, nextVertexPositions, positions.x);
    float sh_z = elevations * positions.y;
#else
    vec3 sh_p = vertexPositions;
    float sh_z = elevations;
#endif
    sh_z *= dataFilter_value;                        // the shadow rises with the building (1.5-year edge only)
    vec3 sd = look.sunDir.xyz;                       // the direction the light travels
    vec2 dir = normalize(sd.xy);
    float run = min(sh_z * length(sd.xy) / max(-sd.z, 0.05), ${SHADOW_MAX_M.toFixed(1)});
    vec3 g = vec3(sh_p.xy + dir * run, ${SHADOW_LIFT_M.toFixed(2)});
#ifdef TG_BASE
    g.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    gl_Position = project_position_to_clipspace(g, vec3(0.0), vec3(0.0), geometry.position);
  }
`,
        'fs:#main-end': `  fragColor = vec4(vec3(${c}), ${SHADOW_ALPHA.toFixed(3)} * fragColor.a);\n`,
      },
    };
  }
}
