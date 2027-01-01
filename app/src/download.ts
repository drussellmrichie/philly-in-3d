/**
 * A file asked for until it is here, or until there is no point (reports/load_stall.md; docs/design/performance.md, "The load's downloads"):
 * - an ask that is refused or drops is made again after a pause, a limited number of times;
 * - one that brings nothing for a while is dropped and made again, so that a download nobody is sending does not hold the page for ever;
 * - what has arrived is kept: the next ask is for the rest of the file (`Range`), or, where the server or a compressed answer cannot
 *   give a part, the bytes already handed on are passed over. The reader sees one unbroken body.
 *
 * Used on the page and in the load's workers. Each of them watches its own downloads, and tells the others that something came in: on a
 * slow line a file may wait long for its turn behind the others, and that is no stall.
 */

/** # heuristic, all of them. */
export const RULES = {
  /** An ask is dropped when nothing of it came for this long and nothing of any other file did either. */
  quietMs: 8000,
  /** ... and after this long though others are coming in. That says nothing against the server, so it is not counted as a try. */
  aloneMs: 40000,
  /** Waits before the second ask, the third, and so on: one more ask than there are waits. */
  pausesMs: [800, 2000, 4000, 8000],
  /** Asks for a file the map can do without. Where several files stopped at once, the line is at fault and not this file: such a stop
   *  counts only against the full number. */
  optionalTries: 3,
  /** Asks of a file the server says it does not have, or will not give (a 4xx answer): a file just published may take a moment. */
  refusedTries: 2,
  /** A try that brought this many new bytes starts the count again: a line that keeps dropping still gets there. */
  gainBytes: 1 << 16,
  tickMs: 500,
};

export interface AskOptions { /** How many times to ask before giving up. */ tries?: number; /** Past the browser's own store, from the first ask on. */ fresh?: boolean }

// ---- what is being waited for, on this thread ----

/** Whose fault a stop looks like: this file's, the line's (others stopped with it), or nobody's (others are coming in). */
type Fault = 'file' | 'line' | 'none';
interface Watch { quiet: number; drop: (fault: Fault) => void }
const watching = new Set<Watch>();
let lineQuiet = 0, last = 0, told = 0, timer: ReturnType<typeof setInterval> | null = null;
let others: BroadcastChannel | null | undefined;

function theOthers(): BroadcastChannel | null {
  if (others !== undefined) return others;
  others = null;
  if (typeof location === 'undefined' || typeof BroadcastChannel === 'undefined') return null;   // node
  // another tab with the map open is heard too, rightly: it shares the line
  try { others = new BroadcastChannel('timelapse-line'); others.onmessage = () => { lineQuiet = 0; }; } catch { /* only this thread's own */ }
  return others;
}

/** Time is counted by ticks, each worth two at the most: a thread that was busy (or a laptop that slept) has not waited, as what came
 *  meanwhile has yet to be read. */
function tick(): void {
  const now = performance.now(), dt = Math.min(now - last, 2 * RULES.tickMs);
  last = now;
  if (!watching.size) { clearInterval(timer!); timer = null; return; }
  lineQuiet += dt;
  const fault = watching.size > 1 ? 'line' : 'file';
  for (const w of [...watching]) {
    w.quiet += dt;
    if (w.quiet >= RULES.quietMs && lineQuiet >= RULES.quietMs) w.drop(fault);
    else if (w.quiet >= RULES.aloneMs) w.drop('none');
  }
}

function cameIn(): void {
  lineQuiet = 0;
  const now = performance.now();
  if (now - told > 1000) { told = now; theOthers()?.postMessage(0); }
}

/** An ask dropped because nothing came. */
class Quiet extends Error { constructor(readonly fault: Fault) { super('nothing came'); } }
/** An error that asking again cannot mend. */
class Final extends Error {}

/** `p`, unless nothing comes for too long: then `ctl` ends the request. */
function guarded<T>(p: Promise<T>, ctl: AbortController): Promise<T> {
  if (!timer) { last = performance.now(); lineQuiet = 0; theOthers(); timer = setInterval(tick, RULES.tickMs); }
  return new Promise<T>((resolve, reject) => {
    const w: Watch = { quiet: 0, drop: fault => { watching.delete(w); reject(new Quiet(fault)); ctl.abort(); } };
    watching.add(w);
    p.then(v => { if (watching.delete(w)) cameIn(); resolve(v); }, e => { watching.delete(w); reject(e as Error); });
  });
}

/** The file at `url`: an answer that is `ok`, whose body asks again by itself where it breaks off. Rejects when the tries are used up. */
export async function askFile(url: string, { tries = RULES.pausesMs.length + 1, fresh = false }: AskOptions = {}): Promise<Response> {
  let ctl = new AbortController(), used = 0, line = 0, asked = 0, refused = 0;   // tries used: by this file's faults, and by the line's
  let at = 0;                    // bytes of the body handed on
  let since = 0;                 // ... when the count of tries last began
  let ranged = false;            // the rest can be asked for by itself: the body is the file's own bytes
  let tag: string | null = null;

  /** Waits and says true, or says false: no more tries. */
  const again = async (e: unknown): Promise<boolean> => {
    if (e instanceof Final) return false;
    if (at - since >= RULES.gainBytes) used = line = 0;
    since = at;
    const fault = e instanceof Quiet ? e.fault : 'file';
    if (fault === 'file') used++; else if (fault === 'line') line++;
    if (used >= tries || used + line >= Math.max(tries, RULES.pausesMs.length + 1) || refused >= RULES.refusedTries) return false;
    await new Promise(r => setTimeout(r, RULES.pausesMs[Math.min(Math.max(used + line, 1), RULES.pausesMs.length) - 1]));
    return true;
  };
  const once = async (): Promise<Response> => {
    ctl = new AbortController();
    const init: RequestInit = { signal: ctl.signal };
    // past the browser's own store, which may have kept a refusal, or hold the broken file open
    if (asked++ || fresh) init.cache = 'reload';
    if (at && ranged) init.headers = { Range: `bytes=${at}-` };
    const r = await guarded(fetch(url, init), ctl);
    if (r.ok) return r;
    void r.body?.cancel().catch(() => {});   // an answer left unread keeps its connection
    if (r.status >= 400 && r.status < 500 && ![408, 425, 429].includes(r.status)) refused++;
    throw new Error(`${url} answered ${r.status}`);
  };
  const open = async (): Promise<Response> => {
    for (;;) try { return await once(); } catch (e) { if (!(await again(e))) throw e instanceof Quiet ? new Error(`${url} stopped coming`) : e; }
  };

  const first = await open();
  if (!first.body) return first;
  tag = first.headers.get('etag');
  const plain = !first.headers.get('content-encoding'), length = first.headers.get('content-length');
  const total = plain && length !== null ? Number(length) : null;
  ranged = plain;
  let from = first.body.getReader(), over = 0;   // over: bytes still to pass over, which were handed on before
  const body = new ReadableStream<Uint8Array>({
    async pull(c) {
      for (;;) try {
        const { done, value } = await guarded(from.read(), ctl);
        if (done) {
          if (total !== null && at < total) throw new Error(`${url} broke off at ${at} of ${total} bytes`);
          c.close();
          return;
        }
        if (value.length <= over) { over -= value.length; continue; }
        const part = over ? value.subarray(over) : value;
        over = 0; at += part.length;
        c.enqueue(part);
        return;
      } catch (e) {
        if (total !== null && at === total) { c.close(); return; }   // it all came; only the end of it did not
        if (!(await again(e))) { c.error(e instanceof Quiet ? new Error(`${url} stopped coming`) : e); return; }
        try {
          const r = await open(), now = r.headers.get('etag'), bare = (t: string) => t.replace(/^W\//, '');
          if (tag && now && bare(tag) !== bare(now)) throw new Final(`${url} changed while it was coming`);
          const start = r.status === 206 ? Number(/^bytes (\d+)-/.exec(r.headers.get('content-range') ?? '')?.[1] ?? NaN) : 0;
          if (!(start <= at)) throw new Final(`${url} answered with another part`);
          if (!r.body) throw new Final(`${url} answered with nothing`);
          over = at - start;
          from = r.body.getReader();
        } catch (e2) { ctl.abort(); c.error(e2); return; }
      }
    },
    cancel() { ctl.abort(); },
  }, { highWaterMark: 0 });
  const r = new Response(body, { status: 200, headers: first.headers });
  Object.defineProperty(r, 'url', { value: first.url });   // a made answer has none; deck.gl's image loader reads it
  Object.defineProperty(r, 'json', { value: () => readJson(url, r, { tries, fresh }) });
  return r;
}

/** `r.json()` of the answer `r` to `url`. JSON that does not read is asked for again: it comes compressed, and Firefox ends a compressed answer
 *  that was cut off as if it were whole, where the length says nothing (it is of the compressed bytes). */
async function readJson(url: string, r: Response, how: AskOptions, n = 1): Promise<unknown> {
  try { return await Response.prototype.json.call(r); } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    if (n >= RULES.optionalTries) throw new Error(`${url} came broken: ${e.message}`);
    await new Promise(go => setTimeout(go, RULES.pausesMs[n - 1]));
    return readJson(url, await askFile(url, { ...how, fresh: true }), how, n + 1);
  }
}
