/**
 * A reader for an exported scene on disk (app/public/scene, an assembled site/scene, or a dist/scene), for the
 * browser-free checks in scene_data.test.ts. It reads the files as the page does (src/load.ts): `parts` joined in order,
 * gzipped files inflated, coded arrays decoded.
 *
 * The scene is the folder in $SCENE_DIR, else app/public/scene of this checkout; with neither, `sceneDir()` is null and
 * the checks skip.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { decodeArray, type LayerData, type LayerManifest, type TypedArray } from '../src/load';

const here = path.dirname(fileURLToPath(import.meta.url));

export function sceneDir(): string | null {
  const dir = process.env.SCENE_DIR ? path.resolve(process.env.SCENE_DIR) : path.resolve(here, '..', 'public', 'scene');
  return existsSync(path.join(dir, 'manifest.json')) ? dir : null;
}

export interface SceneManifest {
  origin: { lon: number; lat: number };
  bbox: number[];
  layers: string[];
  content: string[];
  first_year: number;
}

export const DTYPE_BYTES: Record<string, number> = { float32: 4, float64: 8, uint8: 1, uint16: 2, uint32: 4, int32: 4 };
const CTORS: Record<string, new (b: ArrayBuffer) => TypedArray> = {
  float32: Float32Array, float64: Float64Array, uint8: Uint8Array, uint16: Uint16Array, uint32: Uint32Array, int32: Int32Array,
};

/** The arrays that hold one value (of `size`) per vertex; `startIndices` holds count + 1; every other array one per
 *  feature. From the layers' own notes (buildings `walls`, markings and profiles `tgz`, `tgo`, `dist`, water `shore`)
 *  and src/scene/layers.ts, which passes these through without expanding them (DESIGN.md 14.1). */
export const PER_VERTEX = new Set(['positions', 'walls', 'tgz', 'tgo', 'dist', 'shore']);

export class Scene {
  readonly manifest: SceneManifest;
  private cache = new Map<string, LayerData>();
  constructor(readonly dir: string) {
    this.manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  }
  has(file: string): boolean { return existsSync(path.join(this.dir, file)); }
  json<T = Record<string, unknown>>(name: string): T { return JSON.parse(readFileSync(path.join(this.dir, `${name}.json`), 'utf8')); }
  /** A file's bytes as the page gets them: inflated when the site's assembly gzipped it. */
  bytes(file: string): Uint8Array {
    const b = readFileSync(path.join(this.dir, file));
    return b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b;
  }
  /** Size on disk (not inflated). */
  size(file: string): number { return statSync(path.join(this.dir, file)).size; }
  /** The layer's JSON, or null for a layer that is not a binary bundle (no `arrays`). */
  spec(name: string): LayerManifest | null {
    const j = this.json<LayerManifest>(name);
    return j && typeof j === 'object' && 'arrays' in j && 'count' in j ? j : null;
  }
  /** One array as the page decodes it, plus the decoded byte count before typing (for the length checks). */
  raw(spec: LayerManifest['arrays'][string], starts?: Uint32Array): { bytes: Uint8Array; values: TypedArray } {
    const files = spec.parts ?? [spec.file as string];
    const parts = files.map(f => this.bytes(f));
    const total = parts.reduce((n, p) => n + p.length, 0);
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const p of parts) { bytes.set(p, at); at += p.length; }
    if (spec.codec) return { bytes, values: decodeArray(bytes, spec, starts) };
    const per = DTYPE_BYTES[spec.dtype];
    // a typed array needs whole elements; a short or ragged file is reported by the test, not thrown here
    const whole = bytes.byteLength - (bytes.byteLength % per);
    return { bytes, values: new CTORS[spec.dtype](bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + whole)) };
  }
  /** The whole layer, decoded (cached: the buildings are read by several checks). */
  layer(name: string): LayerData {
    const hit = this.cache.get(name);
    if (hit) return hit;
    const spec = this.spec(name);
    if (!spec) throw new Error(`${name} is not a binary layer`);
    const arrays: Record<string, TypedArray> = {};
    const starts = spec.arrays.startIndices ? this.raw(spec.arrays.startIndices).values as Uint32Array : undefined;
    for (const [k, s] of Object.entries(spec.arrays)) arrays[k] = k === 'startIndices' ? starts! : this.raw(s, starts).values;
    const d = { count: spec.count, arrays, meta: spec.meta };
    this.cache.set(name, d);
    return d;
  }
  /** Every manifest layer that is a binary bundle. */
  binaryLayers(): string[] { return this.manifest.layers.filter(n => this.has(`${n}.json`) && this.spec(n)); }
}
