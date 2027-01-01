import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

/** Where reports land: `feedback/` at the repo root (gitignored). */
const FEEDBACK_DIR = fileURLToPath(new URL('../feedback/', import.meta.url));
/** A report's picture is one canvas as a PNG data URL: tens of MB at most on a large screen. */
const MAX_BYTES = 64 * 2 ** 20;

/** `2026-12-16T21-04-05-123Z`: an ISO time a Windows file name can hold. */
export function feedbackStamp(d: Date): string {
  return d.toISOString().replace(/[:.]/g, '-');
}

/**
 * "Report a problem" (src/hud/report.ts) on the dev server and on `vite preview`: a POST to `/__feedback` writes
 * `feedback/<time>.json` (the note and the view) and `feedback/<time>.png` (the map), and answers `{"saved": ...}`.
 * The hosted static site has no such endpoint, and the page falls back to the clipboard there.
 */
function feedback(): Plugin {
  const handle = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? '').split('?')[0];
    if (!path.endsWith('/__feedback')) return next();
    if (req.method !== 'POST') { res.statusCode = 405; res.end(); return; }
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => { size += c.length; if (size <= MAX_BYTES) chunks.push(c); });
    req.on('end', () => {
      try {
        if (size > MAX_BYTES) throw new Error('report too large');
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        const stamp = feedbackStamp(new Date());
        mkdirSync(FEEDBACK_DIR, { recursive: true });
        const shot = typeof body.screenshot === 'string' ? body.screenshot : '';
        const png = shot.startsWith('data:image/png;base64,') ? Buffer.from(shot.slice(22), 'base64') : null;
        if (png) writeFileSync(`${FEEDBACK_DIR}${stamp}.png`, png);
        const { screenshot: _, ...rest } = body;
        writeFileSync(`${FEEDBACK_DIR}${stamp}.json`, JSON.stringify({ ...rest, screenshot: png ? `${stamp}.png` : null }, null, 2) + '\n');
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ saved: `feedback/${stamp}.json` }));
      } catch (e) {
        res.statusCode = 400;
        res.setHeader('content-type', 'text/plain');
        res.end(String(e));
      }
    });
  };
  return {
    name: 'openphilly-feedback',
    configureServer(server) { server.middlewares.use(handle); },
    configurePreviewServer(server) { server.middlewares.use(handle); },
  };
}

/** The page's public address, with no slash at the end: a change of domain is this line and nothing else. */
export const SITE_URL = 'https://openphilly.org';

/** What a shared link and a search result say of the page. */
const DESCRIPTION = 'Fly around Philadelphia as it stands today, in 3D: its buildings, streets, trees, and parks, drawn from public records.';

/** Fills index.html: the site's address (a shared link's preview needs whole addresses) and the description. */
function indexText(): Plugin {
  return { name: 'openphilly-index', transformIndexHtml: { order: 'pre', handler: html => html
    .replaceAll('%SITE_URL%', SITE_URL).replaceAll('%DESCRIPTION%', DESCRIPTION) } };
}

/** The site's address in the built about.html, which Vite copies as it is. */
function pagesText(): Plugin {
  let out = '';
  return {
    name: 'openphilly-pages', apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir); },
    closeBundle() {
      const about = path.join(out, 'about.html');
      writeFileSync(about, readFileSync(about, 'utf8').replaceAll('%SITE_URL%', SITE_URL));
    },
  };
}

export default defineConfig({
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
  server: { port: 5173 },
  plugins: [indexText(), pagesText(), feedback()],
  test: { environment: 'node' },
});
