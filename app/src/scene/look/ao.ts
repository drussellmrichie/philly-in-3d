/**
 * Contact shading (DESIGN.md 10.4): the ground is a little darker at the foot of
 * every wall, as it is under an open sky, where a wall hides part of the sky from the ground beside it. The buildings
 * layer is drawn once more with each wall laid flat on the ground, outward from its foot, dark at the wall and
 * clear at its outer edge. The strip is as wide as about half the wall's height, between AO_MIN_M and AO_MAX_M.
 * Strips of walls that face each other across an alley overlap and add, as the real effect does.
 * It is a look, not a measurement, and it moves no footprint.
 */
import type { Layer } from '@deck.gl/core';
import { AO_ALPHA, AO_MAX_M, AO_MIN_M, SHADOW_COLOR, SHADOW_LIFT_M } from '../palette';
import { LookExtension, lookModule } from './uniforms';

export class ContactShadeExtension extends LookExtension {
  static extensionName = 'ContactShadeExtension';
  getShaders(this: Layer): object {
    const c = SHADOW_COLOR.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ');
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out float ao_t;\n',
        // keeps the data filter's cull (DESIGN.md 10.6); roofs are not drawn at all
        'vs:#main-end': /* glsl */ `
  ao_t = 1.0;
#ifdef IS_SIDE_VERTEX
  if (dataFilter_value == 0.0) {
    gl_Position = vec4(0.0);
  } else {
    vec2 ao_d = nextVertexPositions.xy - vertexPositions.xy;
    vec2 ao_n = vec2(-ao_d.y, ao_d.x) / max(length(ao_d), 1e-3);   // outward, for a clockwise ring
    float ao_w = clamp(elevations * 0.55, ${AO_MIN_M.toFixed(1)}, ${AO_MAX_M.toFixed(1)}) * dataFilter_value;
    ao_t = positions.y;
    vec3 ao_p = vec3(mix(vertexPositions.xy, nextVertexPositions.xy, positions.x) + ao_n * positions.y * ao_w, ${(SHADOW_LIFT_M + 0.05).toFixed(2)});
#ifdef TG_BASE
    ao_p.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    gl_Position = project_position_to_clipspace(ao_p, vec3(0.0), vec3(0.0), geometry.position);
  }
#else
  gl_Position = vec4(0.0);
#endif
`,
        'fs:#decl': 'in float ao_t;\n',
        'fs:#main-end': `  fragColor = vec4(vec3(${c}), ${AO_ALPHA.toFixed(3)} * (1.0 - ao_t) * (1.0 - ao_t) * fragColor.a);\n`,
      },
    };
  }
}
