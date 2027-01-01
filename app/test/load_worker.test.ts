/**
 * The load worker's answer (load_decode.ts answerAsk, as load_worker.ts posts it) against the page's own path
 * (load.ts with no worker, as in node), byte for byte: on a small layer made here, and on every binary layer of an
 * exported scene when one is on disk ($SCENE_DIR or app/public/scene; scene_files.ts).
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLayer, loadLayerFrom, loadWorkerOn, SCENE_FORMAT, type LayerData, type LayerManifest, type TypedArray } from '../src/load';
import { answerAsk, type LoadAnswer } from '../src/load_decode';
import { Scene, sceneDir } from './scene_files';

const ab = (u: Uint8Array) => u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer;

/** fetch over a map of URL to bytes, or over a folder for URLs under `base` */
function serve(files: Map<string, Uint8Array> | { base: string; dir: string }) {
  vi.stubGlobal('fetch', async (url: string) => {
    let b: Uint8Array | undefined;
    if (files instanceof Map) b = files.get(url);
    else if (url.startsWith(`${files.base}/`)) {
      const p = path.join(files.dir, url.slice(files.base.length + 1));
      if (existsSync(p)) b = readFileSync(p);
    }
    return b ? new Response(ab(b)) : new Response(null, { status: 404 });
  });
}
afterEach(() => { vi.unstubAllGlobals(); });

/** The answer as the page receives it: structured-cloned with its buffers transferred, as postMessage does. */
async function viaWorker(ask: Parameters<typeof answerAsk>[0]): Promise<{ got: LoadAnswer; sent: LoadAnswer }> {
  const { msg, transfer } = await answerAsk(ask);
  const before = Object.fromEntries(Object.entries(msg.arrays ?? {}).map(([k, a]) => [k, a.byteLength]));
  const got = structuredClone(msg, { transfer });
  // a transfer leaves the sender's buffers empty: nothing was copied
  for (const [k, a] of Object.entries(msg.arrays ?? {})) if (before[k] > 0) expect(a.byteLength, k).toBe(0);
  return { got, sent: msg };
}

function sameBytes(a: Record<string, TypedArray>, b: Record<string, TypedArray>) {
  expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
  for (const k of Object.keys(a)) {
    expect(a[k].constructor, k).toBe(b[k].constructor);
    expect(a[k].length, k).toBe(b[k].length);
    expect(Buffer.from(a[k].buffer, a[k].byteOffset, a[k].byteLength).equals(Buffer.from(b[k].buffer, b[k].byteOffset, b[k].byteLength)), k).toBe(true);
  }
}

describe('load worker against the page (a small layer)', () => {
  const B = 'http://x/scene';
  // delta-varint positions (the fixture of load.test.ts), gzipped in two parts; heights gzipped; ids as they are
  const varint = Uint8Array.from([246, 1, 113, 0, 0, 143, 137, 12, 148, 236, 18, 154, 135, 12, 161, 235, 18]);
  const heights = new Float32Array([3.5, 12, 0.25, 40]);
  const ids = new Uint32Array([7, 8, 9, 4294967295]);
  const files = new Map<string, Uint8Array>([
    [`${B}/p.0.bin`, gzipSync(varint.slice(0, 7))], [`${B}/p.1.bin`, gzipSync(varint.slice(7))],
    [`${B}/h.bin`, gzipSync(new Uint8Array(heights.buffer))], [`${B}/id.bin`, new Uint8Array(ids.buffer)],
  ]);
  const manifest: LayerManifest = {
    format: SCENE_FORMAT, count: 4, meta: { note: 'test' },
    arrays: {
      positions: { parts: ['p.0.bin', 'p.1.bin'], dtype: 'float32', size: 2, length: 8, encoding: 'gzip', codec: 'delta-varint', step: 0.1 },
      height: { file: 'h.bin', dtype: 'float32', size: 1, length: 4, encoding: 'gzip' },
      id: { file: 'id.bin', dtype: 'uint32', size: 1, length: 4 },
    },
  };
  files.set(`${B}/t.json`, new TextEncoder().encode(JSON.stringify(manifest)));

  it('node has no worker, so load.ts takes the page path here', () => { expect(loadWorkerOn()).toBe(false); });

  it('decodes the arrays of a JSON in hand to the same bytes, handed over without a copy', async () => {
    serve(files);
    const page = await loadLayerFrom(B, manifest);
    const { got } = await viaWorker({ id: 1, base: B, specs: manifest.arrays });
    expect(got.error).toBeUndefined();
    sameBytes(got.arrays!, page.arrays);
    expect(Array.from(page.arrays.id)).toEqual(Array.from(ids));
  });

  it('loads a layer by name to the same count, meta, and bytes', async () => {
    serve(files);
    const page = await loadLayer(B, 't');
    const { got } = await viaWorker({ id: 2, base: B, name: 't' });
    expect(got.count).toBe(page.count);
    expect(got.meta).toEqual(page.meta);
    sameBytes(got.arrays!, page.arrays);
  });

  it('refuses a layer of an older format, on the page and in the worker', async () => {
    const old = { ...manifest, format: undefined };
    serve(new Map(files).set(`${B}/old.json`, new TextEncoder().encode(JSON.stringify(old))));
    await expect(loadLayerFrom(B, old)).rejects.toThrow(/format 1.*reencode_scene/);
    await expect(loadLayer(B, 'old')).rejects.toThrow(/layer old is in format 1/);
    const { got } = await viaWorker({ id: 4, base: B, name: 'old' });
    expect(got.error).toMatch(/layer old is in format 1/);
  });

  it('answers a missing file with an error, not arrays', async () => {
    serve(files);
    const { got } = await viaWorker({ id: 3, base: B, name: 'nothing' });
    expect(got.id).toBe(3);
    expect(got.arrays).toBeUndefined();
    expect(got.error).toMatch(/404/);
  });
});

describe('load worker against the page (every binary layer of the exported scene)', () => {
  const dir = sceneDir();
  it.skipIf(!dir)('decodes each layer to the same bytes', async () => {
    const scene = new Scene(dir!);
    const B = 'http://x/scene';
    serve({ base: B, dir: dir! });
    let n = 0;
    for (const name of scene.manifest.layers) {
      if (!scene.has(`${name}.json`) || !scene.spec(name)) continue;
      const page: LayerData = await loadLayer(B, name);
      const { got } = await viaWorker({ id: ++n, base: B, name });
      expect(got.error, name).toBeUndefined();
      sameBytes(got.arrays!, page.arrays);
    }
    expect(n).toBeGreaterThan(0);
  }, 300_000);
});
