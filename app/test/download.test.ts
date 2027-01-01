/** The rules of a download (src/download.ts): asked for again, picked up where it broke off, dropped when nothing comes, given up in the end. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { askFile, RULES } from '../src/download';

const was = { ...RULES };
beforeEach(() => Object.assign(RULES, { quietMs: 60, aloneMs: 100000, pausesMs: [1, 1, 1, 1], gainBytes: 4, tickMs: 10 }));
afterEach(() => { vi.unstubAllGlobals(); Object.assign(RULES, was); });

const FILE = Uint8Array.from({ length: 20 }, (_, i) => i);
type Ending = 'whole' | 'cut' | 'silent' | 'short';
/** An answer with bytes `from` to `to` of FILE, five at a time, and then its ending. */
function part(from: number, to: number, end: Ending, o: { status?: number; headers?: Record<string, string>; signal?: AbortSignal | null } = {}): Response {
  let at = from;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (at < to) { c.enqueue(FILE.slice(at, Math.min(to, at + 5))); at += 5; return; }
      if (end === 'cut') c.error(new TypeError('network error'));
      else if (end === 'silent') return new Promise<void>(r => o.signal?.addEventListener('abort', () => r()));
      else c.close();
    },
  });
  return new Response(body, { status: o.status ?? 200, headers: { 'content-length': String(FILE.length - (o.status === 206 ? from : 0)), etag: '"a"', ...(o.status === 206 ? { 'content-range': `bytes ${from}-19/20` } : {}), ...o.headers } });
}
type Ask = (init: RequestInit) => Response | Promise<Response>;
/** fetch, answering each ask in turn; the last answers all that follow. */
function serve(...asks: Ask[]) {
  const said: RequestInit[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => { said.push(init); return asks[Math.min(said.length, asks.length) - 1](init); });
  return said;
}
const range = (i: RequestInit) => (i.headers as Record<string, string> | undefined)?.Range;
const read = async (tries?: number) => new Uint8Array(await (await askFile('f.bin', { tries })).arrayBuffer());
const gone = (status: number): Ask => () => new Response('no', { status });
const never: Ask = i => new Promise((_, no) => i.signal!.addEventListener('abort', () => no(new DOMException('aborted', 'AbortError'))));

describe('a download', () => {
  it('is asked for once when it comes', async () => {
    const said = serve(() => part(0, 20, 'whole'));
    expect(await read()).toEqual(FILE);
    expect(said.length).toBe(1);
    expect(said[0].cache).toBeUndefined();
  });
  it('is asked for again when it drops or the server is unwell, past the browser\'s own store', async () => {
    const said = serve(() => Promise.reject(new TypeError('dropped')), gone(503), gone(429), () => part(0, 20, 'whole'));
    expect(await read()).toEqual(FILE);
    expect(said.map(i => i.cache)).toEqual([undefined, 'reload', 'reload', 'reload']);
  });
  it('fails when the tries are used up, with the reason', async () => {
    const said = serve(gone(500));
    await expect(read()).rejects.toThrow('f.bin answered 500');
    expect(said.length).toBe(5);
  });
  it('is asked for fewer times where the map can do without it', async () => {
    const said = serve(() => Promise.reject(new TypeError('dropped')));
    await expect(read(RULES.optionalTries)).rejects.toThrow('dropped');
    expect(said.length).toBe(3);
  });
  it('that the server does not have is asked for twice', async () => {
    const said = serve(gone(404));
    await expect(read()).rejects.toThrow('f.bin answered 404');
    expect(said.length).toBe(2);
  });
});

describe('a download that breaks off', () => {
  it('goes on from where it was', async () => {
    const said = serve(() => part(0, 10, 'cut'), () => part(10, 20, 'whole', { status: 206 }));
    expect(await read()).toEqual(FILE);
    expect(said.map(range)).toEqual([undefined, 'bytes=10-']);
  });
  it('keeps what it has where the server sends the whole file again', async () => {
    serve(() => part(0, 10, 'cut'), () => part(0, 20, 'whole'));
    expect(await read()).toEqual(FILE);
  });
  it('is not asked for in part where it comes compressed: the parts are of other bytes', async () => {
    const headers = { 'content-encoding': 'gzip', 'content-length': '7' };
    const said = serve(() => part(0, 10, 'cut', { headers }), () => part(0, 20, 'whole', { headers }));
    expect(await read()).toEqual(FILE);
    expect(said.map(range)).toEqual([undefined, undefined]);
  });
  it('is noticed when it ends short without an error', async () => {
    const said = serve(() => part(0, 10, 'short'), () => part(10, 20, 'whole', { status: 206 }));
    expect(await read()).toEqual(FILE);
    expect(said.length).toBe(2);
  });
  it('gets there on a line that keeps dropping, as each try brings more', async () => {
    const said = serve(...[0, 5, 10, 15].map(a => () => part(a, a + 5, a === 15 ? 'whole' : 'cut', { status: a ? 206 : 200 })));
    expect(await read(2)).toEqual(FILE);
    expect(said.length).toBe(4);
  });
  it('fails when no try brings more', async () => {
    const said = serve(() => part(0, 10, 'cut'), () => part(10, 10, 'cut', { status: 206 }));
    await expect(read(3)).rejects.toThrow('network error');
    expect(said.length).toBe(3);
  });
  it('is not joined to another version of the file', async () => {
    serve(() => part(0, 10, 'cut'), () => part(0, 20, 'whole', { headers: { etag: '"b"' } }));
    await expect(read()).rejects.toThrow('changed while it was coming');
  });
});

describe('a download that stops', () => {
  it('before its answer is dropped and asked for again', async () => {
    const said = serve(never, () => part(0, 20, 'whole'));
    expect(await read()).toEqual(FILE);
    expect(said[0].signal!.aborted).toBe(true);
  });
  it('half way goes on from there', async () => {
    const said = serve(i => part(0, 10, 'silent', { signal: i.signal }), () => part(10, 20, 'whole', { status: 206 }));
    expect(await read()).toEqual(FILE);
    expect(said.map(range)).toEqual([undefined, 'bytes=10-']);
  });
  it('for good fails, and says so', async () => {
    const said = serve(never);
    await expect(read(3)).rejects.toThrow('f.bin stopped coming');
    expect(said.length).toBe(3);
  });
  it('with others is asked for the full number of times, though the map can do without it: the line is at fault', async () => {
    const asks: Record<string, number> = {};
    vi.stubGlobal('fetch', async (url: string, i: RequestInit) => { asks[url] = (asks[url] ?? 0) + 1; return asks[url] < 5 ? never(i) : part(0, 20, 'whole'); });
    const got = await Promise.all(['a.bin', 'b.bin'].map(async u => (await askFile(u, { tries: RULES.optionalTries })).arrayBuffer()));
    expect(got.map(b => b.byteLength)).toEqual([20, 20]);
    expect(asks).toEqual({ 'a.bin': 5, 'b.bin': 5 });
  });
  it('is left alone while other files come in: it waits its turn', async () => {
    let end = false;
    const said: string[] = [];
    vi.stubGlobal('fetch', async (url: string, i: RequestInit) => {
      said.push(url);
      if (url === 'late.bin') { await new Promise(r => setTimeout(r, 250)); end = true; return part(0, 20, 'whole'); }
      return new Response(new ReadableStream<Uint8Array>({ async pull(c) { await new Promise(r => setTimeout(r, 15)); if (end) c.close(); else c.enqueue(FILE.slice(0, 1)); } }), { headers: { etag: String(i.cache) } });
    });
    await Promise.all(['late.bin', 'busy.bin'].map(async u => (await askFile(u)).arrayBuffer()));
    expect(said).toEqual(['late.bin', 'busy.bin']);
  });
  it('alone is asked for again after a longer wait, without using up its tries', async () => {
    Object.assign(RULES, { quietMs: 40, aloneMs: 80 });
    let end = false, asks = 0;
    vi.stubGlobal('fetch', async (url: string, i: RequestInit) => {
      if (url === 'stuck.bin') { if (++asks < 4) return never(i); end = true; return part(0, 20, 'whole'); }
      return new Response(new ReadableStream<Uint8Array>({ async pull(c) { await new Promise(r => setTimeout(r, 10)); if (end) c.close(); else c.enqueue(FILE.slice(0, 1)); } }));
    });
    const [got] = await Promise.all(['stuck.bin', 'busy.bin'].map(async u => (await askFile(u, { tries: 1 })).arrayBuffer()));
    expect(new Uint8Array(got)).toEqual(FILE);
    expect(asks).toBe(4);
  });
  it('is not taken for stopped while its reader is busy elsewhere', async () => {
    const said = serve(() => part(0, 20, 'whole'));
    const from = (await askFile('f.bin')).body!.getReader();
    let n = (await from.read()).value!.length;
    await new Promise(r => setTimeout(r, 200));   // longer than quietMs
    for (;;) { const { done, value } = await from.read(); if (done) break; n += value.length; }
    expect(n).toBe(20);
    expect(said.length).toBe(1);
  });
});

describe('a JSON file', () => {
  const json = async () => (await askFile('f.json')).json();
  it('that ends short without an error is asked for again, past the browser\'s own store', async () => {
    const said = serve(() => new Response('{"a": [1, '), () => new Response('{"a": [1, 2]}'));
    expect(await json()).toEqual({ a: [1, 2] });
    expect(said.map(i => i.cache)).toEqual([undefined, 'reload']);
  });
  it('that is broken each time fails, and says so', async () => {
    const said = serve(() => new Response('<html>'));
    await expect(json()).rejects.toThrow('f.json came broken');
    expect(said.length).toBe(3);
  });
  it('that the server does not have is not asked for beyond askFile\'s own tries', async () => {
    const said = serve(gone(404));
    await expect(json()).rejects.toThrow('f.json answered 404');
    expect(said.length).toBe(2);
  });
});
