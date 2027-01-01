import { describe, expect, it } from 'vitest';
import { dockMesh, farBike, kioskMesh, pieces, plateMesh, shareBike, withIndego, type IndegoData } from '../src/scene/indego';

const D: IndegoData = { pitch_m: 0.8, depth_m: 1.8, kiosk_m: 0.9, bike_share: 0.4,
  stations: [[3001, 0, 0, 0, 20, 1, 8, 2015], [3002, 400, 0, 1, 12, 2, -1, 2024.5], [3003, 5000, 0, 0, 10, 1, 5, 2015]] };
const OPT = { year: 2026, look: true, illustrative: true, origin: [-75.16, 39.95] as [number, number], eye: [0, 0, 50] as [number, number, number], shadows: 1 };
const len = (ls: ReturnType<typeof withIndego>, id: string) => (ls.find(l => l.id === `street-indego-${id}-solid`)?.props.data as { length: number } | undefined)?.length ?? 0;

describe('Indego stations', () => {
  it('draws every dock inside the plate, its kiosk between two of them, and the same bikes each time', () => {
    const a = pieces(D, D.stations[0]);
    expect(a.docks.length).toBe(20);
    expect(a.kiosk).not.toBeNull();
    const xs = [...a.docks.map(d => d.x - 0.4), ...a.docks.map(d => d.x + 0.4), a.kiosk!.x - 0.45, a.kiosk!.x + 0.45];
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(20 * 0.8 + 0.9, 5);
    expect(Math.max(...xs) + Math.min(...xs)).toBeCloseTo(0, 5);
    expect(a.docks.filter(p => p.x < a.kiosk!.x).length).toBe(8);
    expect(Math.min(...a.docks.map(p => Math.abs(p.x - a.kiosk!.x)))).toBeCloseTo(0.4 + 0.45, 5);
    expect(pieces(D, D.stations[0])).toEqual(a);
  });

  it('sets two rows front to front, and no kiosk where Indego has none', () => {
    const a = pieces(D, [1, 0, 0, 0, 12, 2, -1, 2015]);
    expect(a.kiosk).toBeNull();
    expect(a.plates).toEqual([]);
    expect(pieces(D, [1, 0, 0, 0, 12, 2, 3, 2015]).plates.map(p => p.y)).toEqual([-0.9, 0.9]);      // whole under the kiosk
    for (const p of a.docks) { expect(Math.abs(p.y)).toBeCloseTo(0.9, 5); expect(Math.sign(Math.sin(p.heading))).toBe(-Math.sign(p.y)); }
  });

  it('leaves out the docks a tree stands in, and moves no other', () => {
    const all = pieces(D, [1, 0, 0, 0, 12, 2, 3, 2015]).docks;
    expect(pieces(D, [1, 0, 0, 0, 12, 2, 3, 2015, [2, 7]]).docks).toEqual(all.filter((_, i) => i !== 2 && i !== 7));
  });

  it('fills about the share of docks the feed gives', () => {
    let docks = 0, bikes = 0;
    for (let id = 3000; id < 3300; id++) { const a = pieces(D, [id, 0, 0, 0, 18, 1, 1, 2015]); docks += a.docks.length; bikes += a.bikes.length; }
    expect(bikes / docks).toBeGreaterThan(0.37);
    expect(bikes / docks).toBeLessThan(0.43);
  });

  it('draws full bikes near the eye, simple ones farther off, and nothing past its reach', () => {
    const ls = withIndego([], D, OPT);
    expect(len(ls, 'dock')).toBe(32);
    expect(len(ls, 'bike')).toBe(pieces(D, D.stations[0]).bikes.length);
    expect(len(ls, 'farbike')).toBe(pieces(D, D.stations[1]).bikes.length);
    expect(len(ls, 'kiosk')).toBe(1);
  });

  it('is off with the illustrative switch, before a station opened, and from high up', () => {
    expect(withIndego([], D, { ...OPT, illustrative: false })).toEqual([]);
    expect(withIndego([], D, { ...OPT, eye: [0, 0, 5000] })).toEqual([]);
    expect(len(withIndego([], D, { ...OPT, year: 2020 }), 'dock')).toBe(20);
  });

  it('keeps its arrays while the camera moves less than a step', () => {
    const at = (x: number) => withIndego([], D, { ...OPT, eye: [x, 0, 50] }).find(l => l.id === 'street-indego-dock-solid')!.props.data;
    expect(at(0)).toBe(at(20));
  });

  it('every piece stands on the ground, within its triangle budget', () => {
    for (const [m, most] of [[dockMesh(0.8, 1.8), 36], [shareBike(), 200], [farBike(), 24], [kioskMesh(), 36], [plateMesh(0.9, 1.8), 12]] as const) {
      const z = m.positions.filter((_, i) => i % 3 === 2);
      expect(Math.min(...z)).toBeGreaterThanOrEqual(-0.001);
      expect(Math.min(...z)).toBeLessThan(0.1);
      expect(m.count / 3).toBeLessThanOrEqual(most);
    }
  });
});
