/**
 * The exported scene's data, checked without a browser (scene_checks.ts): $SCENE_DIR, else app/public/scene of this
 * checkout; skipped when there is neither. To check another export:
 *   $env:SCENE_DIR = 'C:\path\to\scene'; npx vitest run test/scene_data.test.ts
 */
import { describe, expect, it } from 'vitest';
import { SCENE_FORMAT } from '../src/load';
import * as C from './scene_checks';
import { Scene, sceneDir } from './scene_files';

const dir = sceneDir();
const s = dir ? new Scene(dir) : null;
const binary = s ? s.binaryLayers() : [];
const has = (n: string) => !!s && s.manifest.layers.includes(n);

describe.skipIf(!s)(`exported scene (${dir ?? 'none'})`, () => {
  it('has every file the manifest and the layers name', () => {
    expect(C.checkFiles(s!)).toEqual([]);
  });

  describe.each(binary)('%s', name => {
    it('arrays match the JSON (bytes, length, one per feature or vertex)', () => {
      expect(C.checkArrays(s!, name)).toEqual([]);
    });
    it('rings run from 0 to the vertex count with 2 or more vertices each', () => {
      expect(C.checkRings(s!, name)).toEqual([]);
    });
    it("is in the page's format, a mesh's triangles each in their own run", () => {
      expect(s!.spec(name)!.format).toBe(SCENE_FORMAT);
      expect(C.checkMesh(s!, name)).toEqual([]);
    });
    it('has no NaN, and finite positions', () => {
      expect(C.checkFinite(s!, name)).toEqual([]);
    });
    it('starts no later than it ends', () => {
      expect(C.reversedYears(s!, name)).toEqual([]);
    });
  });

  it.skipIf(!has('terrain_profiles'))("profiles' src stays inside the line they replace", () => {
    expect(C.checkProfiles(s!)).toEqual([]);
  });
  it.skipIf(!has('buildings'))("buildings' anchors name a building's first ring", () => {
    expect(C.checkAnchors(s!)).toEqual([]);
  });
  it("trees' and parked cars' tile indexes add up to their files", () => {
    expect(C.checkTiledPoints(s!)).toEqual([]);
  });
});
