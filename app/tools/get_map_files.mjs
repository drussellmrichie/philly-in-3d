#!/usr/bin/env node
/**
 * Gets the finished map files (the buildings, streets, trees, and ground the page draws) into public/scene.
 *
 *   npm run map-files                          # download, check, and unpack them
 *   npm run map-files -- --from <file.tar>     # the same from a file you already have
 *
 * They are too big to keep in the repository, so they are a separate download on its releases page. map_files.json says
 * which one goes with this code, and its checksum: a file that does not match is not unpacked.
 * Needs Node 20 or later, and `tar`, which Windows 10 and later, macOS, and Linux all have.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const want = JSON.parse(readFileSync(path.join(app, 'map_files.json'), 'utf8'));
const scene = path.join(app, 'public', 'scene'), work = path.join(app, '.map_files');
const stop = why => { throw new Error(why); };
process.on('uncaughtException', e => { console.error(e.message); process.exitCode = 1; });
const MB = n => `${(n / 1e6).toFixed(0)} MB`;

const at = process.argv.indexOf('--from');
if (at >= 0 && !process.argv[at + 1]) stop('--from needs a file');
let file = at >= 0 ? path.resolve(process.env.INIT_CWD ?? process.cwd(), process.argv[at + 1]) : path.join(work, 'map_files.tar');

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
if (at < 0) {
  console.log(`downloading ${want.url} (${MB(want.bytes)})`);
  const r = await fetch(want.url).catch(e => stop(`the download failed: ${e.cause?.message ?? e.message}`));
  if (!r.ok) stop(`the download failed: ${r.status} ${r.statusText}`);
  let got = 0, said = 0;
  const count = new Transform({ transform(b, _, next) {
    got += b.length;
    if (got - said > want.bytes / 10) { said = got; console.log(`  ${MB(got)}`); }
    next(null, b);
  } });
  await pipeline(Readable.fromWeb(r.body), count, createWriteStream(file)).catch(e => stop(`the download broke off: ${e.message}. Run it again.`));
} else if (!existsSync(file)) stop(`no such file: ${file}`);

const hash = createHash('sha256');
await pipeline(createReadStream(file), hash);
if (hash.digest('hex') !== want.sha256) stop(`${file} is not the file this version of the code expects (its checksum differs), so it was not unpacked.`);

// fed to tar as its input, in the folder to fill: versions of tar disagree on how a Windows path is written
const input = openSync(file, 'r');
const t = spawnSync('tar', ['-xf', '-'], { cwd: work, stdio: [input, 'inherit', 'inherit'] });
closeSync(input);
if (t.error || t.status !== 0) stop(`tar could not unpack it${t.error ? `: ${t.error.message}` : ''}`);
if (!existsSync(path.join(work, 'scene', 'manifest.json'))) stop('the download holds no map');
rmSync(scene, { recursive: true, force: true });
mkdirSync(path.dirname(scene), { recursive: true });
renameSync(path.join(work, 'scene'), scene);
rmSync(work, { recursive: true, force: true });
console.log(`${readdirSync(scene).length} map files are in public/scene. Next: npm run dev`);
