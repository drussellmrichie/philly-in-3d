/**
 * Where the painted canopy gives way to the measured 3D trees near the camera (scene/trees.ts): GLSL and the mask's
 * texture for the look extensions that paint trees (look/canopy.ts ParkTreesExtension, NeighbourhoodTreesExtension).
 * Kept apart from scene/trees.ts, which imports look/canopy.ts.
 */
import { dropPixels, spentImage } from '../gpu_data';
import type { Layer } from '@deck.gl/core';
import type { TreesData } from '../trees';

/** The 3D trees' band thins out (and the painted canopy comes back) from this share of its radius outward. */
export const TREE_FADE_INNER = 0.75;

/** The painted canopy's share given over to the 3D trees at a ground point (0 to 1): GLSL for a look extension whose
 *  shader has CANOPY_GLSL (can_noise) and binds `trees_mask` (bindTreesMask). */
export function treesHideGlsl(d: TreesData): string {
  const [x0, y0, x1, y1] = d.maskBounds;
  return /* glsl */ `
uniform sampler2D trees_mask;
float trees_hide(vec2 w) {
  if (look.trees.w <= 0.0) return 0.0;
  float d = length(vec3(w - look.trees.xy, look.trees.z));
  float band = 1.0 - smoothstep(look.trees.w * ${TREE_FADE_INNER.toFixed(2)}, look.trees.w, d);
  if (band <= 0.0) return 0.0;
  vec2 uv = vec2((w.x - ${x0.toFixed(1)}) / ${(x1 - x0).toFixed(1)}, (${y1.toFixed(1)} - w.y) / ${(y1 - y0).toFixed(1)});
  float m = textureLod(trees_mask, uv, 0.0).r;
  float t = clamp((look.year - ${(d.measuredFrom - d.blendYears).toFixed(1)}) / ${d.blendYears.toFixed(1)}, 0.0, 1.0) * 1.2 - 0.1;
  float nb = can_noise(w / 45.0 + 9.0);
  return band * smoothstep(0.35, 0.65, m) * smoothstep(nb - 0.03, nb + 0.03, t);
}
`;
}

const maskTextures = new WeakMap<TreesData, unknown>();
/** Make (once) the mask's texture for a layer's device. */
export function treesMaskTexture(layer: Layer, d: TreesData | undefined): void {
  if (!d || maskTextures.has(d)) return;
  const size = spentImage(d.mask);
  maskTextures.set(d, dropPixels(layer.context.device.createTexture({
    data: d.mask, width: d.mask.width, height: d.mask.height,
    sampler: { minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' },
  })));
  d.mask = size;
}
/** Bind the mask, making its texture if needed: on the page the trees arrive after the first frame, and the layers are
 *  given a new extension then, whose initializeState deck.gl does not call. A model without the binding is not drawn. */
export function bindTreesMask(layer: Layer, d: TreesData | undefined): void {
  treesMaskTexture(layer, d);
  const tex = d ? maskTextures.get(d) : undefined;
  if (tex) for (const m of layer.getModels()) m.setBindings({ trees_mask: tex as never });
}
