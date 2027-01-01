/** Illustrative traffic (DESIGN.md 10.5): placement is deterministic and never shows a kind outside its years. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classAt, hash01, lineReach, pickKind, placeTraffic, prepareTraffic, reachAt, type TrafficData } from '../src/scene/traffic';

const data = JSON.parse(readFileSync(new URL('../public/scene/traffic.json', import.meta.url), 'utf8')) as TrafficData;
const t = prepareTraffic(data);
const everywhere = { bounds: [-1e6, -1e6, 1e6, 1e6] as [number, number, number, number], center: [0, 0] as [number, number], metresPerPixel: 1 };

describe('traffic', () => {
  it('hashes deterministically into [0, 1)', () => {
    expect(hash01(3, 7)).toBe(hash01(3, 7));
    for (let i = 0; i < 1000; i++) { const h = hash01(i, 5); expect(h).toBeGreaterThanOrEqual(0); expect(h).toBeLessThan(1); }
  });

  it('never picks a kind before its first year', () => {
    for (const cls of ['ship', 'train', 'road'] as const) {
      for (let year = 1600; year <= 2026; year += 1) {
        const row = classAt(t, cls, year);
        for (let u = 0; u < 1; u += 0.05) {
          const k = pickKind(t, row, u);
          if (k) expect(year, `${k.id} in ${year}`).toBeGreaterThanOrEqual(k.not_before);
        }
      }
    }
  });

  it('places nothing of a class before its first kind', () => {
    const first = (cls: string) => Math.min(...data.kinds.filter(k => k.class === cls).map(k => k.not_before));
    const before = (cls: 'ship' | 'train' | 'road') => placeTraffic(t, first(cls) - 1, 0, everywhere)[cls].length;
    expect(before('ship')).toBe(0);
    expect(before('train')).toBe(0);
    expect(before('road')).toBe(0);
  });

  it('is the same frame for the same year, time, and view', () => {
    const a = placeTraffic(t, 1900, 123.4, everywhere), b = placeTraffic(t, 1900, 123.4, everywhere);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('keeps to TRAFFIC_MAX objects in view', () => {
    expect(placeTraffic(t, 2020, 0, everywhere).objects).toBe(data.params.TRAFFIC_MAX);
  });

  it('draws on each reach only the kinds that may run there (DESIGN.md 10.5)', () => {
    const reaches = data.table.ship_reaches ?? [];
    expect(reaches.length).toBeGreaterThan(0);
    const allowed = (ri: number, id: string) => reaches[ri].kinds.includes(id);
    for (let year = 1600; year <= 2026; year += 3) {
      for (let ri = 0; ri < reaches.length; ri++) {
        const row = reachAt(t, ri, year);
        for (let u = 0; u < 1; u += 0.02) {
          const k = pickKind(t, row, u);
          if (k) { expect(allowed(ri, k.id)).toBe(true); expect(year).toBeGreaterThanOrEqual(k.not_before); }
        }
      }
    }
    const schuylkill = reaches.map((r, i) => [r.id, i] as const).filter(([id]) => id.startsWith('schuylkill'));
    expect(schuylkill.length).toBeGreaterThan(0);
    for (const [, i] of schuylkill) expect(reaches[i].kinds).not.toContain('container');
  });

  it('gives every berth and every stretch of the channel a reach', () => {
    for (const b of data.berths) expect(b[8]).toBeGreaterThanOrEqual(0);
    for (const l of data.channel?.lines ?? []) {
      expect(lineReach(l.reaches as [number, number][], 0)).toBeGreaterThanOrEqual(0);
      expect(lineReach(l.reaches as [number, number][], l.length)).toBeGreaterThanOrEqual(0);
    }
  });
});
