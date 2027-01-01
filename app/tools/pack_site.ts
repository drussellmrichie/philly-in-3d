/**
 * Packs the hosted site's two largest layers, today's buildings and the terrain, in the entropy coder of src/entropy.ts (docs/deploy.md,
 * Compression). tools/assemble_site.py runs it on the site's scene folder, before the other binaries are gzipped:
 *
 *   node node_modules/vite-node/vite-node.mjs tools/pack_site.ts <site>/scene
 *
 * The files they are made from stay beside them, for a fast line (src/line_speed.ts).
 * Each file is read back here by the page's own reader and compared with what went in: a difference stops the assembly.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { packBuildings, PACKED, PackedBuildings, WHOLE_BEFORE } from '../src/buildings_pack';
import { decodeArray, type LayerManifest, type TypedArray } from '../src/load_decode';
import { decodeTerrainDetail, PackedDetail, packDetail, type TerrainMeta } from '../src/scene/terrain_data';

const dir = process.argv[2], file = (n: string): string => join(dir, n);
const json = <T>(n: string): T => JSON.parse(readFileSync(file(n), 'utf8')) as T;
const bytes = (n: string): Uint8Array => new Uint8Array(readFileSync(file(n)));
const MiB = (n: number): string => (n / 2 ** 20).toFixed(1);
/** A file's bytes in the pieces a download brings, so that the reader is checked as the page runs it. */
function* pieces(b: Uint8Array): Generator<Uint8Array> { for (let i = 0; i < b.length; i += 65521) yield b.slice(i, i + 65521); }

function terrain(): void {
  const m = json<TerrainMeta>('terrain.json');
  if (m.format !== 'planar-detail-zlib' || !m.detail) { console.log(`  terrain: format ${m.format} left as it is`); return; }
  const was = bytes(m.file), payload = new Uint8Array(inflateSync(was)), out = packDetail(payload, m.nx, m.ny, m.step_m, m.detail);
  const want = decodeTerrainDetail(payload.buffer as ArrayBuffer, m.nx, m.ny, m.step_m, m.detail), r = new PackedDetail(m.nx, m.ny, m.step_m, m.detail);
  for (const p of pieces(out)) {
    r.push(p);
    for (let s = r.next(); s; s = r.next()) for (let i = 0, o = s.y * m.nx * 2; i < s.rg.length; i++) if (s.rg[i] !== want[o + i]) throw new Error(`terrain: a different value in row ${s.y + Math.floor(i / 2 / m.nx)}`);
  }
  r.end();
  writeFileSync(file('terrain.pack.bin'), out);
  writeFileSync(file('terrain.json'), JSON.stringify({ ...m, packed: 'terrain.pack.bin' }));
  console.log(`  terrain packed: ${MiB(was.length)} -> ${MiB(out.length)} MiB`);
}

function buildings(): void {
  const m = json<LayerManifest>('buildings.json'), names = Object.keys(m.arrays);
  const other = [...names.filter(k => !(PACKED as readonly string[]).includes(k)), ...PACKED.filter(k => !m.arrays[k])];
  if (other.length) { console.log(`  buildings left as they are: ${other.join(', ')} not as the pack has them`); return; }
  const a: Record<string, TypedArray> = {};
  for (const k of ['startIndices', ...names.filter(k => k !== 'startIndices')]) {
    const s = m.arrays[k], parts = (s.parts ?? [s.file as string]).map(bytes), b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { b.set(p, at); at += p.length; }
    a[k] = decodeArray(b, s, a.startIndices as Uint32Array);
  }
  const { bytes: out, heights } = packBuildings(a, m.arrays.positions.step as number);
  const start = Float32Array.from(a.start, x => (x < WHOLE_BEFORE ? Math.floor(x) : x)), r = new PackedBuildings(m.arrays, { file: '', heights });
  for (const p of pieces(out)) { r.push(p); while (r.next()); }
  const got = r.arrays();
  for (const k of names) {
    const x = got[k], y = k === 'start' ? start : a[k];
    if (x.length !== y.length || x.constructor !== y.constructor) throw new Error(`buildings: ${k} comes back as another array`);
    for (let i = 0; i < y.length; i++) if (!Object.is(x[i], y[i])) throw new Error(`buildings: ${k}[${i}] is ${y[i]} and comes back ${x[i]}`);
  }
  m.packed = { file: 'buildings.pack.bin', heights };
  writeFileSync(file(m.packed.file), out);
  writeFileSync(file('buildings.json'), JSON.stringify(m));
  console.log(`  buildings packed: ${MiB(out.length)} MiB in one file`);
}

terrain();
buildings();
