/**
 * Town ground, sidewalks, and road tone (DESIGN.md 7, 10.2).
 *
 * Town ground: each block's ground is drawn at a strength that rises in a straight line over the interval in which the
 * block filled (`groundSpan`: the previous map epoch, then the block's own) and then stays. Within the block it is
 * drawn only near buildings: `ground_near.png` (pipeline/land.py) holds, on a 20 m grid, the first year a building
 * stands within GROUND_NEAR_M, and the ground comes in there over the 1.5 years after that year. So a block with three
 * houses at one corner shows town ground at that corner, and the rest of it stays field until it is built on.
 * Its tone eases from packed earth to paving between TOWN_TONE_FROM and TOWN_TONE_TO (# heuristic: style, not a claim
 * about any street). With illustrative detail on it is drawn as yards instead (YARD, YARD_PAVED), and a sidewalk band
 * runs along each street where the same map says there is town (SidewalkExtension). Roads ease from an earth grey to
 * asphalt over the same years.
 */
import type { Layer } from '@deck.gl/core';
import {
  BEYOND_TOWN, OPEN_GRASS, ROAD_EARTH, SIDEWALK_EARTH, SIDEWALK_PAVED, TOWN_EARTH, TOWN_PAVED, TOWN_TONE_FROM, TOWN_TONE_TO,
  YARD_PAVED,
} from '../palette';
import { EDGE_WARP_GLSL } from './landcover';
import { dropPixels, spentImage } from '../gpu_data';
import { LookExtension, lookModule } from './uniforms';
import { YARD_GLSL } from './yard';

const vec3 = (c: readonly number[]) => `vec3(${c.slice(0, 3).map(v => (v / 255).toFixed(4)).join(', ')})`;
const paving = `clamp((look.year - ${TOWN_TONE_FROM.toFixed(1)}) / ${(TOWN_TONE_TO - TOWN_TONE_FROM).toFixed(1)}, 0.0, 1.0)`;

/** The near-building map: the image, its bounds in scene metres [x0, y0, x1, y1], and its 8-bit year code. */
export interface GroundNear { image: ImageBitmap; bounds: [number, number, number, number]; year0: number; yearSpan: number }

/** `pave`: circles (x, y, radius) whose open ground is paved, in one tone, not yards: a film's (film_streets.ts). */
type GroundOpts = { near?: GroundNear; pave?: [number, number, number][] };
/** One texture per near-building map, shared by every layer and extension that reads it, made on first use. */
const textures = new WeakMap<GroundNear, object>();

export function nearTexture(layer: Layer, near: GroundNear | undefined): void {
  if (near && !textures.has(near)) {
    const size = spentImage(near.image);
    textures.set(near, dropPixels(layer.context.device.createTexture({
      data: near.image, width: near.image.width, height: near.image.height,
      sampler: { minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' },
    })));
    near.image = size;
  }
}

export function bindNear(layer: Layer, near: GroundNear | undefined): void {
  const tex = near ? textures.get(near) : undefined;
  if (tex) for (const m of layer.getModels()) m.setBindings({ ground_near: tex as never });
}

/** GLSL: `near_alpha(world)`, how far town ground has come in at a world point by the scene year (0 to 1), from the
 *  near-building map. "Never" (code 255) stays never in the years after the scene's present, where it
 *  would otherwise decode to a past year. Takes derivatives (edge_warp): call it in uniform control flow. */
export function nearGlsl(near: GroundNear): string {
  const [x0, y0, x1, y1] = near.bounds;
  const cell = (x1 - x0) / near.image.width;
  // the 8-bit year code (pipeline/land.py _year_byte): 255 is "never", which decodes to just past the scene's end
  return /* glsl */ `
uniform sampler2D ground_near;
${EDGE_WARP_GLSL}
// how green the ground round the buildings is (the map's green channel; pipeline/open_ground.py lots), 0 to 1
float near_green(vec2 world) {
  vec2 gp = world + edge_warp(world, ${cell.toFixed(3)});
  return smoothstep(0.1, 0.9, edge_read(ground_near, vec2((gp.x - ${x0.toFixed(1)}) / ${(x1 - x0).toFixed(1)}, (${y1.toFixed(1)} - gp.y) / ${(y1 - y0).toFixed(1)})).g);
}
float near_alpha(vec2 world) {
  // soft data edges (illustrative; look/landcover.ts EDGE_WARP_GLSL): the near-building map is read at a point moved by
  // a smooth noise, so the town ground's edge on open land wanders instead of stepping along the 20 m grid
  vec2 gp = world + edge_warp(world, ${cell.toFixed(3)});
  vec2 uv = vec2((gp.x - ${x0.toFixed(1)}) / ${(x1 - x0).toFixed(1)}, (${y1.toFixed(1)} - gp.y) / ${(y1 - y0).toFixed(1)});
  // and read smoothly (edge_read), so its contours are rounded where the warp has faded out
  float code = edge_read(ground_near, uv).r;
  float yNear = ${near.year0.toFixed(1)} + code * 255.0 / 254.0 * ${near.yearSpan.toFixed(1)};
  return clamp((look.year - yNear) / 1.5, 0.0, 1.0) * step(code, 254.5 / 255.0);
}
`;
}

export class GroundExtension extends LookExtension<GroundOpts> {
  static extensionName = 'GroundExtension';
  static defaultProps = { getGroundSpan: { type: 'accessor', value: [0, 0] } };
  initializeState(this: Layer, _context: unknown, extension: LookExtension<GroundOpts>): void {
    this.getAttributeManager()?.add({ groundSpan: { size: 2, stepMode: 'dynamic', accessor: 'getGroundSpan' } });
    nearTexture(this, extension.opts.near);
  }
  draw(this: Layer, params?: unknown, extension?: unknown): void {
    LookExtension.prototype.draw.call(this);
    bindNear(this, (extension as LookExtension<GroundOpts> | undefined)?.opts.near);
  }
  getShaders(this: Layer, extension: LookExtension<GroundOpts>): object {
    const { near, pave } = extension.opts;
    return {
      modules: [lookModule],
      inject: {
        // the land beyond the county is one polygon whose span starts and ends at once (pipeline/land.py export_ground);
        // a block's span never does. Compared with a margin, not ==, as varyings are (CLAUDE.md, no flat varyings)
        'vs:#decl': 'in vec2 groundSpan;\nout float ground_k;\nout float gr_beyond;\nout vec2 gr_world;\n',
        'vs:#main-end': 'ground_k = clamp((look.year - groundSpan.x) / max(groundSpan.y - groundSpan.x, 1.0), 0.0, 1.0);\n'
          + '  gr_beyond = step(abs(groundSpan.y - groundSpan.x), 0.5);\n'
          + '  gr_world = vertexPositions.xy;\n',
        'fs:#decl': `in float ground_k;\nin float gr_beyond;\nin vec2 gr_world;\n${YARD_GLSL}${near ? nearGlsl(near) : ''}`,
        'fs:#main-end': `  {
    // taken before any branch: both take derivatives
    vec3 yard = yard_tone(gr_world);
${(pave ?? []).map(([x, y, r]) => `    yard = mix(${vec3(YARD_PAVED)}, yard, smoothstep(${(r * 0.8).toFixed(1)}, ${r.toFixed(1)}, distance(gr_world, vec2(${x.toFixed(1)}, ${y.toFixed(1)}))));\n`).join('')}    float nearA = ${near ? 'near_alpha(gr_world)' : '1.0'};
    vec3 town = mix(mix(${vec3(TOWN_EARTH)}, ${vec3(TOWN_PAVED)}, ${paving}), yard, step(0.5, look.illustrative));
${near ? `    town = mix(town, ${vec3(OPEN_GRASS)}, near_green(gr_world));   // lawns, where the land cover has grass or trees\n` : ''}    fragColor.rgb = mix(town * (1.0 - look.farShade), ${vec3(BEYOND_TOWN)}, step(0.5, gr_beyond));
    fragColor.a *= ground_k * nearA;
  }
`,
      },
    };
  }
}

/** Sidewalks (illustrative): drawn on a path layer of the streets at their width plus a band each side, under the
 *  streets, and only where the near-building map says there is town, so a road through fields has none. The band takes
 *  the street's own point on the map (the path's centreline), close enough on a 20 m grid. */
export class SidewalkExtension extends LookExtension<{ near: GroundNear }> {
  static extensionName = 'SidewalkExtension';
  initializeState(this: Layer, _context: unknown, extension: LookExtension<{ near: GroundNear }>): void {
    nearTexture(this, extension.opts.near);
  }
  draw(this: Layer, params?: unknown, extension?: unknown): void {
    LookExtension.prototype.draw.call(this);
    bindNear(this, (extension as LookExtension<{ near: GroundNear }> | undefined)?.opts.near);
  }
  getShaders(this: Layer, extension: LookExtension<{ near: GroundNear }>): object {
    return {
      modules: [lookModule],
      inject: {
        'vs:#decl': 'out vec2 sw_world;\n',
        'vs:#main-end': '  sw_world = geometry.worldPosition.xy;\n',
        'fs:#decl': `in vec2 sw_world;\n${nearGlsl(extension.opts.near)}`,
        'fs:#main-end': `  {
    float nearA = near_alpha(sw_world);
    fragColor.rgb = mix(${vec3(SIDEWALK_EARTH)}, ${vec3(SIDEWALK_PAVED)}, ${paving}) * (1.0 - look.farShade);
    fragColor.a *= nearA;
  }
`,
      },
    };
  }
}

/** Roads: an earth grey before paving, the layer's own colour after. Expressways come after the easing ends. Both
 *  take the far shade, as town ground does (DESIGN.md 10.4). */
export class RoadToneExtension extends LookExtension {
  static extensionName = 'RoadToneExtension';
  getShaders(this: Layer): object {
    return { modules: [lookModule], inject: {
      'fs:#main-end': `  fragColor.rgb = mix(${vec3(ROAD_EARTH)}, fragColor.rgb, ${paving}) * (1.0 - look.farShade);\n`,
    } };
  }
}
