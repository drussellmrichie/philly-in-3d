/**
 * The shader warm-up's work on one WebGL 2 context (scene/warm_shaders.ts has the whole story): start every program on
 * the list with KHR_parallel_shader_compile, never wait on one, and poll which are done. Shared by the warm-up's worker
 * (warm_worker.ts), where it normally runs, and the page, where a browser gives a worker no WebGL 2.
 */
import { decodeSources, gpuOf, type WarmList } from './warm_list';

/** What the warm-up reports as it goes. Times are ms since the epoch (performance.timeOrigin + now), as a worker's
 *  clock starts at its own creation; warm_shaders.ts turns them into the page's. */
export interface WarmProgress {
  state: 'running' | 'skipped' | 'done' | 'failed';
  reason?: string;
  gpu?: string;
  n: number;
  done: number;
  failed: number;
  /** how many of the list's first programs are done, counted in the list's order (the page waits on a prefix) */
  prefix: number;
  /** how many of the list's programs the load links (WarmList.load) */
  load: number;
  /** epoch ms: the last link issued, all done (NaN until then) */
  kicked: number;
  end: number;
}

export interface WarmControl {
  /** resolves when the page lets the rest of the list start (after its first frame), unless `rest` is 'done' */
  released: Promise<void>;
  rest: 'frame' | 'done';
  cap: number;
  /** the rest at most this many in flight at once (0: all) */
  restCap: number;
}

const epoch = () => performance.timeOrigin + performance.now();

/** Runs the warm-up on `gl` from `list`, calling `report` on every change. Never throws. */
export async function runWarm(gl: WebGL2RenderingContext | null, list: WarmList, ctl: WarmControl,
  report: (p: WarmProgress) => void): Promise<void> {
  const P: WarmProgress = { state: 'running', n: 0, done: 0, failed: 0, prefix: 0, load: 0, kicked: NaN, end: NaN };
  const stop = (state: WarmProgress['state'], reason?: string) => { P.state = state; if (reason) P.reason = reason; P.end = epoch(); report({ ...P }); };
  try {
    if (!gl) return stop('skipped', 'no WebGL2');
    // without the extension each link would hold up the GPU process for the page's context too; leave it to luma.gl
    const K = gl.getExtension('KHR_parallel_shader_compile') as { COMPLETION_STATUS_KHR: number } | null;
    if (!K) return stop('skipped', 'no KHR_parallel_shader_compile');
    // the cache key covers the context's extensions: ask for the page's, in its order
    for (const e of list.exts) gl.getExtension(e);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    P.gpu = gpuOf(String(gl.getParameter(dbg ? dbg.UNMASKED_VENDOR_WEBGL : gl.VENDOR) || gl.getParameter(gl.VENDOR)),
      String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || gl.getParameter(gl.RENDERER)));
    const srcs = decodeSources(list, P.gpu);
    const shaders = new Map<string, WebGLShader>();
    const shader = (kind: number, i: number) => {
      const key = `${kind}:${i}`;
      let sh = shaders.get(key);
      if (!sh) { sh = gl.createShader(kind)!; gl.shaderSource(sh, srcs[i]); gl.compileShader(sh); shaders.set(key, sh); }
      return sh;
    };
    const start = ([v, f]: [number, number]) => {
      const p = gl.createProgram()!;
      gl.attachShader(p, shader(gl.VERTEX_SHADER, v)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, f)); gl.linkProgram(p);
      return p;
    };
    P.n = list.programs.length;
    P.load = Math.min(list.load ?? P.n, P.n);
    let released = ctl.rest === 'done';
    let wake = () => {};
    void ctl.released.then(() => { released = true; wake(); });
    let next = 0;
    const left = new Map<WebGLProgram, number>();   // program -> its place in the list
    const finished = new Uint8Array(P.n);
    const first = Math.min(list.first ?? P.n, P.n);
    // in the order the page links them, so the first paint's programs are done first; the rest wait for release (all at
    // once held up the page's own setup in the GPU process, and its first frame came about a second later)
    const fill = () => {
      const room = (cap: number) => cap <= 0 || left.size < cap;
      while (next < P.n && (next < first ? room(ctl.cap) : released && room(ctl.restCap))) { left.set(start(list.programs[next]), next); next++; }
      if (next === P.n && Number.isNaN(P.kicked)) P.kicked = epoch();
    };
    fill();
    report({ ...P });
    while (left.size || next < P.n) {
      // between phases nothing is in flight: wait for the release rather than poll
      await new Promise<void>(r => { if (!left.size && !released) wake = r; else setTimeout(r, 20); });
      if (gl.isContextLost()) return stop('failed', 'context lost');
      let changed = false;
      for (const [p, i] of left) {
        if (!gl.getProgramParameter(p, K.COMPLETION_STATUS_KHR)) continue;
        // done: reading the status no longer waits, and lets the browser store the program in its cache
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) P.failed++;
        P.done++; left.delete(p); gl.deleteProgram(p); finished[i] = 1; changed = true;
      }
      while (P.prefix < P.n && finished[P.prefix]) P.prefix++;
      fill();
      if (changed) report({ ...P });
    }
    for (const sh of shaders.values()) gl.deleteShader(sh);
    stop('done');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch (err) {
    stop('failed', String(err));
  }
}
