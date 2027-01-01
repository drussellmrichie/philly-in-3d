/**
 * The addresses of the scene's files. The assembled site (tools/assemble_site.py) lists each file's version, a hash of
 * its bytes, in index.html (`<script type="application/json" id="scene-files">`), and the page asks for
 * `scene/<file>?v=<version>`: a browser can then keep a file without asking again, and a file that changes has a new
 * address. Without the list (the dev server, app/dist) the addresses are plain. No page is needed here, so the load
 * worker uses it too; the page hands it the list (load.ts).
 */
import { askFile, RULES, type AskOptions } from './download';

export type FileVersions = Record<string, string>;
let versions: FileVersions | undefined;

/** The list the page carries, read once; empty where there is none. */
export function fileVersions(): FileVersions {
  if (versions) return versions;
  const text = typeof document === 'undefined' ? null : document.getElementById('scene-files')?.textContent;
  try { versions = text ? JSON.parse(text) as FileVersions : {}; } catch { versions = {}; }
  return versions;
}

export function setFileVersions(v: FileVersions): void { versions = v; }

/** `file` ('buildings.json') under `base`, with its version if the site gives one. The site holds its data images as
 *  lossless WebP: where it lists `x.webp`, that is the address of `x.png`. */
export function sceneUrl(base: string, file: string): string {
  const webp = file.replace(/\.png$/, '.webp');
  if (webp !== file && fileVersions()[webp]) file = webp;
  const v = fileVersions()[file];
  return v ? `${base}/${file}?v=${v}` : `${base}/${file}`;
}

/** For a layer that is given a picture's address: deck.gl then asks for it as the page asks for the rest. */
export const IMAGE_LOAD = { fetch: (url: string): Promise<Response> => askFile(url, { tries: RULES.optionalTries }) };

export { askFile, RULES, type AskOptions };
