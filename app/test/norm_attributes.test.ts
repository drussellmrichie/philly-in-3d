import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PathLayer, SolidPolygonLayer } from '@deck.gl/layers';
import { normalizeWholeNumbers, readBack } from '../src/scene/norm_attributes';

const deck = (f: string) => readFileSync(new URL(`../node_modules/@deck.gl/layers/dist/${f}`, import.meta.url), 'utf8');

describe('whole-number attributes read back in the shader', () => {
  // if deck.gl renames or retypes one, the patch would leave its bytes read as 0 to 1: caps and walls drawn wrong
  for (const [file, layer, name, type, max] of [
    ['path-layer/path-layer-vertex.glsl.js', 'path-layer/path-layer.js', 'instanceTypes', 'uint8', 255],
    ['solid-polygon-layer/solid-polygon-layer-vertex-side.glsl.js', 'solid-polygon-layer/solid-polygon-layer.js', 'instanceVertexValid', 'uint16', 65535],
  ] as const) {
    it(`${name} is declared once, before its uses`, () => {
      const src = deck(file), out = readBack(src, name, max);
      expect(out).toContain(`in float ${name};\n#define ${name} floor(${name} * ${max}.0 + 0.5)`);
      expect(src.match(new RegExp(`in float ${name};`, 'g'))).toHaveLength(1);
      expect(src.indexOf(name)).toBe(src.indexOf(`in float ${name};`) + 'in float '.length);
      expect(deck(layer)).toMatch(new RegExp(`${name}['\\]]*: \\{\\s*size: 1,\\s*type: [^,]*'${type}'`));
    });
  }
  it('leaves a shader without the attribute alone', () => { expect(readBack('in vec3 a;', 'instanceTypes', 255)).toBe('in vec3 a;'); });

  // the shader multiplies the attribute back, so one still sent as plain numbers would lose line ends and walls
  it("both reach deck.gl's attribute manager normalized, whichever way the layer adds them", () => {
    normalizeWholeNumbers();
    for (const [layer, name, type] of [[PathLayer, 'instanceTypes', 'unorm8'], [SolidPolygonLayer, 'instanceVertexValid', 'unorm16']] as const) {
      const got: Record<string, { type?: string }> = {};
      class Manager { add(a: object) { Object.assign(got, a); } addInstanced(a: object) { Object.assign(got, a); } remove() {} }
      const am = Object.seal(new Manager());   // as deck.gl seals its own
      const self = Object.assign(Object.create(layer.prototype) as object, { context: { device: { type: 'webgl' }, viewport: { projectFlat: () => [0, 0], projectPosition: () => [0, 0] } }, props: { colorFormat: 'RGBA' },
        getAttributeManager: () => am, use64bitPositions: () => false, setState: () => {} });
      // the attributes are added first; what follows needs a real layer's state
      try { (layer.prototype as unknown as { initializeState(): void }).initializeState.call(self); } catch { /* past the adding */ }
      expect(got[name]?.type).toBe(type);
    }
  });
});
