import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { placeZoom, prepareAddresses, search, type AddressIndexFile } from '../src/hud/address';
import { NICKNAMES, nicknameFor } from '../src/hud/nicknames';

const FILE: AddressIndexFile = {
  origin: [-75, 40], m_per_deg: [85000, 111320], keys: ['TEMPLE RD'], names: ['Temple Rd'],
  name: [0], lf: [1], lt: [99], rf: [2], rt: [98], n: [2], xy: [0, 0, 200, 0],
  places: { kinds: ['neighborhood', 'landmark'], name: ['Temple University', 'Lincoln Financial Field', 'South Philadelphia', 'West Mount Airy', 'Tacony-Palmyra Bridge', 'Philadelphia Museum of Art'],
    alias: ['', '', '', '', '', 'Art Museum'], kind: [1, 1, 0, 0, 1, 1], x: [10, 20, 30, 40, 50, 60], y: [0, 0, 0, 0, 0, 0] },
};
const first = (q: string) => search(prepareAddresses(FILE, [-75, 40]), q)[0]?.label;

describe('everyday names', () => {
  it('lists the place a nickname stands for first, under its own name', () => {
    expect(first('the Linc')).toBe('Lincoln Financial Field');
    expect(first('temple')).toBe('Temple University');
    expect(first('Mt. Airy')).toBe('West Mount Airy');
    expect(nicknameFor('Navy Yard, Philadelphia PA')).toBe('philadelphia naval shipyard historic district');
    expect(nicknameFor('Market St')).toBeNull();
  });
  it('keeps the street of the same name in the list', () => {
    expect(search(prepareAddresses(FILE, [-75, 40]), 'temple').map(h => h.label)).toContain('Temple Rd');
  });
  it('frames a park by its size, and a point by its kind', () => {
    expect(placeZoom('park', 97)).toBeCloseTo(16.8, 1);   // Rittenhouse Square
    expect(placeZoom('park', 60)).toBe(17); expect(placeZoom('park', 3400)).toBe(13.5);
    expect(placeZoom('park', 0)).toBe(15.5); expect(placeZoom('landmark', 400)).toBe(16.5);
    expect(placeZoom('landmark', 1498)).toBeLessThan(14); expect(placeZoom('landmark', 3003)).toBe(13.5);   // the airports
  });
  it('reads "philly", a hyphen, and a leading "the"', () => {
    expect(first('south philly')).toBe('South Philadelphia');
    expect(first('tacony palmyra bridge')).toBe('Tacony-Palmyra Bridge');
    expect(first('the art museum')).toBe('Philadelphia Museum of Art');
  });
  // a full scene on this machine only (public/scene is a build product)
  const scene = new URL('../public/scene/addresses.json', import.meta.url);
  it.skipIf(!existsSync(scene))('every nickname finds a place in the scene on this machine', () => {
    const f = JSON.parse(readFileSync(scene, 'utf8')) as AddressIndexFile, ix = prepareAddresses(f, f.origin);
    if (!f.places) return;
    expect(NICKNAMES.filter(([n]) => search(ix, n)[0]?.how !== 'place').map(([n]) => n)).toEqual([]);
  });
});
