import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatView, inReach, parseFlags, parseView, stateUrl, UrlSync } from '../src/url_state';

const V = { longitude: -75.163512345, latitude: 39.952598765, zoom: 15.23456, pitch: 49.6, bearing: -20.4 };

describe('view in the address', () => {
  it('rounds to about a metre, a thousandth of a zoom level, and a tenth of a degree', () => {
    expect(formatView(V)).toBe('-75.16351,39.9526,15.235,49.6,-20.4');
  });
  it('writes bearing in (-180, 180]', () => {
    expect(formatView({ ...V, bearing: 340 })).toBe('-75.16351,39.9526,15.235,49.6,-20');
    expect(formatView({ ...V, bearing: -0.02 })).toBe('-75.16351,39.9526,15.235,49.6,0');
  });
  it('reads back what it writes', () => {
    const r = parseView(formatView(V))!;
    expect(r.longitude).toBeCloseTo(V.longitude, 4);
    expect(r.latitude).toBeCloseTo(V.latitude, 4);
    expect(r.zoom).toBeCloseTo(15.235, 5);
    expect([r.pitch, r.bearing]).toEqual([49.6, -20.4]);
  });
  it('takes pitch and bearing as optional, clamps zoom and pitch, and refuses junk', () => {
    expect(parseView('-75.16,39.95,14')).toEqual({ longitude: -75.16, latitude: 39.95, zoom: 14, pitch: 0, bearing: 0 });
    expect(parseView('-75.16,39.95,30,80,0')).toMatchObject({ zoom: 22, pitch: 80 });   // close to the ground (look_up.ts)
    expect(parseView('-75.16,39.95,14,80,0')).toMatchObject({ zoom: 14, pitch: 75 });
    for (const bad of [null, '', '-75.16,39.95', 'a,b,c', '-75.16,39.95,14,0,0,1', '200,39,14', '-75,95,14']) expect(parseView(bad)).toBeNull();
  });
});

describe('stateUrl', () => {
  it('sets the view and keeps other parameters', () => {
    const u = new URL(stateUrl('https://x.test/index.html?scene=sample&card=0', { view: V })).searchParams;
    expect([u.get('scene'), u.get('card'), u.get('view')]).toEqual(['sample', '0', '-75.16351,39.9526,15.235,49.6,-20.4']);
  });
  it('writes the commas unescaped', () => {
    expect(stateUrl('https://x.test/', { view: V })).toContain('view=-75.16351,39.9526,15.235,49.6,-20.4');
  });
});

describe('switches in the address', () => {
  it('reads back every combination it writes, with the view', () => {
    for (const labels of [true, false]) for (const illustrative of [true, false]) {
      const u = new URL(stateUrl('https://x.test/?scene=sample', { view: V, flags: { labels, illustrative } }));
      expect(parseFlags(u.searchParams)).toEqual({ labels, illustrative });
      expect(parseView(u.searchParams.get('view'))).toMatchObject({ zoom: 15.235, pitch: 49.6, bearing: -20.4 });
      expect(u.searchParams.get('scene')).toBe('sample');
    }
  });
  it('writes only switches off their default, and removes one turned back', () => {
    const on = new URL(stateUrl('https://x.test/?labels=0', { view: V, flags: { labels: true, illustrative: true } }));
    expect(on.search).toBe('?view=-75.16351,39.9526,15.235,49.6,-20.4');
    const off = new URL(stateUrl('https://x.test/', { view: V, flags: { labels: false, illustrative: false } })).searchParams;
    expect([off.get('labels'), off.get('illus'), off.has('illustrative')]).toEqual(['0', '0', false]);
  });
  it('leaves the switches alone when none are given', () => {
    expect(new URL(stateUrl('https://x.test/?illustrative=0&labels=0', { view: V })).searchParams.get('labels')).toBe('0');
  });
});

describe('UrlSync', () => {
  afterEach(() => vi.useRealTimers());
  it('writes the latest state at most once per interval, and not when nothing changed', () => {
    vi.useFakeTimers();
    let href = 'https://x.test/?scene=sample';
    const writes: string[] = [];
    const sync = new UrlSync(u => { writes.push(u); href = u; }, () => href, 500);
    for (let zoom = 12; zoom <= 16; zoom++) sync.note({ view: { ...V, zoom } });
    expect(writes).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(writes.length).toBe(1);
    expect(parseView(new URL(writes[0]).searchParams.get('view'))!.zoom).toBe(16);
    sync.note({ view: { ...V, zoom: 16 } });
    vi.advanceTimersByTime(500);
    expect(writes.length).toBe(1);
  });
});

describe('a link to a place far outside the city', () => {
  it('has no view of its own', () => {
    expect(inReach(parseView('-74.006,40.713,14'))).toBeNull();
    expect(inReach(parseView('-75.12,39.945,14'))).not.toBeNull();   // Camden's waterfront
    expect(inReach(null)).toBeNull();
  });
});
