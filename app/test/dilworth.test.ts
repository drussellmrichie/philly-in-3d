import { diffProps } from '../node_modules/@deck.gl/core/dist/lifecycle/props.js';
import { describe, expect, it } from 'vitest';
import { isTraffic } from '../src/scene/keep_still';
import { figure, LIVE, people, placePeople, SIT, SKATE, SPIN, WALK } from '../src/scene/dilworth/people';
import { withWinter } from '../src/scene/dilworth/scene';
import { places, planters, RESURFACER, rims, rounded, seats, WINTER, winterMesh } from '../src/scene/dilworth/winter';
import { CITY_HALL_NEAR } from '../src/scene/cityhall/scene';
import { withNear } from '../src/scene/detail/near';
import { CITY_HALL } from '../src/scene/cityhall/model';

const flat = () => 0, R = WINTER.rink, C = WINTER.cabin;
/** How far a point is inside the rink's boards (negative outside). */
function inside(x: number, y: number): number {
  const dx = Math.abs(x - R.x) - (R.w / 2 - R.corner), dy = Math.abs(y - R.y) - (R.l / 2 - R.corner);
  return R.corner - (Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0));
}
describe('Dilworth Park in winter (docs/design/landmarks.md)', () => {
  const times = Array.from({ length: 60 }, (_, i) => i * 7.3 + 86_000 * (i % 2));
  it('is the size its source gives, 60 by 120 ft', () => { expect(R.w / 0.3048).toBeCloseTo(60, 0); expect(R.l / 0.3048).toBeCloseTo(120, 0); });
  it('keeps skaters on the ice, and everyone else off it and out of the tents, the planters, and the headhouses', () => {
    // (the glass entrances with the ground before their open ends, where the stairs come up; City Hall's west portal and its wall stand out to 72.1 m and 66.7 m from its middle: cityhall/model.ts)
    const boxes = [[C.x0, C.y0, C.x1, C.y1], [-108.8, -26.5, -101.9, -3.9], [-108.8, 4.3, -101.6, 34], [-72.2, 2.4, -60, 14], [-72.2, -14, -60, -2.4], [-66.8, 14, -60, 70], [-66.8, -70, -60, -14], ...WINTER.tents, ...planters()];
    for (const t of times) {
      const live = placePeople(t, flat);
      people().forEach((p, i) => {
        const x = live[i * LIVE], y = live[i * LIVE + 1], d = inside(x, y);
        if (p.how === SKATE) expect(d, `skater ${i} at ${t}`).toBeGreaterThan(0.4);
        else if (p.how !== SPIN) expect(d, `person ${i} at ${t}`).toBeLessThan(-0.3);
        const hit = boxes.some(([x0, y0, x1, y1]) => x > x0 && x < x1 && y > y0 && y < y1);
        if (hit) expect.fail(`person ${i} (how ${p.how}) at ${t} in a building: ${x.toFixed(1)}, ${y.toFixed(1)}`);
      });
    }
  });
  it('keeps everyone clear of the trees, the tables, and what else stands on the plaza', () => {
    const posts = [...WINTER.trees.map(p => [...p, 0.35]), ...WINTER.lit_trees.map(([x, y]) => [x, y, 0.8]), ...WINTER.pots.map(([x, y]) => [x, y, 0.5]), ...WINTER.lamps.map(p => [...p, 0.4]), [...RESURFACER, 1.3], [RESURFACER[0], RESURFACER[1] - 1.4, 1.2], [RESURFACER[0], RESURFACER[1] + 1.4, 1.2], ...WINTER.tubs.map(([x, y, r]) => [x, y, r + 0.25])];
    // the benches and the seats round the beds as rows of posts, for whoever is not sitting on one
    const row = (a: number[], b: number[]) => { const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.3); return Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, 0.65]); };
    const low = [...WINTER.benches.flatMap(([a, b, c, d]) => row([a, b], [c, d])), ...rims().flatMap(p => p.slice(1).flatMap((q, i) => row(p[i], q))), ...WINTER.picnic.flatMap(([x, y]) => [-0.7, 0, 0.7].map(s => [x + s, y, 1.1]))];
    const tables = WINTER.tables.map(p => [...p, 1.25]), bad = new Set<string>();
    for (const t of times) { const l = placePeople(t, flat); people().forEach((p, i) => { const x = l[i * LIVE], y = l[i * LIVE + 1]; for (const [a, b, r] of p.how === SIT ? posts : [...posts, ...low, ...tables]) if (Math.hypot(x - a, y - b) < r) bad.add(`how ${p.how} at ${x.toFixed(1)}, ${y.toFixed(1)}: ${a}, ${b}`); }); }
    expect([...bad]).toEqual([]);
    for (const [x, y] of WINTER.tables) for (const [a, b, r] of [...posts, ...low]) expect(Math.hypot(x - a, y - b), `table ${x}, ${y} by ${a}, ${b}`).toBeGreaterThan(r + 0.95);
    for (const [x, y] of WINTER.tables) for (const [a, b] of WINTER.tables) if (x !== a || y !== b) expect(Math.hypot(x - a, y - b), `tables ${x}, ${y} and ${a}, ${b}`).toBeGreaterThan(2.5);
    expect(new Set(seats().map(q => q.map(v => v.toFixed(2)).join())).size).toBe(WINTER.tables.length * 4);
  });
  it('has the three benches north of the garden where the aerial photograph shows them, and people on the benches', () => {
    expect(WINTER.benches.slice(0, 3).map(([a, , c]) => c - a).map(v => +v.toFixed(1))).toEqual([3.6, 7.9, 3.7]);
    const on = places().map(p => p.slice(0, 2).join()), sat = people().filter(p => p.how === SIT).map(p => p.at(0).slice(0, 2).join());
    const taken = sat.filter(q => on.includes(q)).length / on.length;
    expect(taken).toBeGreaterThan(0.2); expect(taken).toBeLessThan(0.6);
  });
  it('lets nobody on foot walk into another, at any time: the walks repeat', () => {
    const who = people().flatMap((p, i) => (p.how === SKATE || p.how === SPIN ? [] : [i])), walks = who.filter(i => people()[i].how === WALK), T = WINTER.walk_period_s, bad = new Set<string>();
    const l = new Float32Array(people().length * LIVE);
    const still = who.filter(i => people()[i].how !== WALK);
    placePeople(0, flat, l);
    for (const i of still) for (const j of still) if (i < j && Math.hypot(l[i * LIVE] - l[j * LIVE], l[i * LIVE + 1] - l[j * LIVE + 1]) < 0.4) bad.add(`${i} and ${j} stand at ${l[i * LIVE].toFixed(1)}, ${l[i * LIVE + 1].toFixed(1)}`);
    for (let t = 0; t < T; t += 0.25) {
      for (const i of walks) { const [x, y] = people()[i].at(t); l[i * LIVE] = x; l[i * LIVE + 1] = y; }
      for (const i of walks) for (const j of who) if (i !== j) { const dx = l[i * LIVE] - l[j * LIVE], dy = l[i * LIVE + 1] - l[j * LIVE + 1]; if (dx * dx + dy * dy < 0.16) bad.add(`${i} and ${j} at ${l[i * LIVE].toFixed(1)}, ${l[i * LIVE + 1].toFixed(1)}`); }
    }
    expect([...bad].slice(0, 30)).toEqual([]);
    for (const i of walks) { const a = people()[i].at(3), b = people()[i].at(3 + T); expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(0.01); }
  });
  it('lets no skater run into another', () => {
    const who = people().flatMap((p, i) => (p.how === SKATE ? [i] : []));
    let close = 0, n = 0;
    for (const t of times) { const l = placePeople(t, flat); for (const a of who) for (const b of who) if (a < b) { n++; if (Math.hypot(l[a * LIVE] - l[b * LIVE], l[a * LIVE + 1] - l[b * LIVE + 1]) < 0.4) close++; } }
    expect(close / n).toBeLessThan(0.0005);
  });
  it('is the same whenever it is drawn, and moves without a jump', () => {
    expect([...placePeople(12.5, flat)]).toEqual([...placePeople(12.5, flat)]);
    for (const t of times) { const a = placePeople(t, flat), b = placePeople(t + 1 / 30, flat); people().forEach((_, i) => expect(Math.hypot(a[i * LIVE] - b[i * LIVE], a[i * LIVE + 1] - b[i * LIVE + 1])).toBeLessThan(0.2)); }
  });
  it('has a whole mesh of a modest size, and a modest number of people', () => {
    const m = winterMesh(flat, [0.1, 1]), f = figure();
    expect(m.positions.every(Number.isFinite)).toBe(true);
    expect(m.triangles).toBeLessThan(125_000);
    expect(f.indices.length / 3 * people().length).toBeLessThan(660_000);
    expect(people().length).toBeLessThan(515);
    expect(rounded(0, 0, 10, 20, 2).every(([x, y]) => Math.abs(x) <= 5.001 && Math.abs(y) <= 10.001)).toBe(true);
  });
  it('is not drawn with illustrative detail off, in years without a sourced season, or from far away', () => {
    const l: never[] = [], o = { origin: CITY_HALL.place.origin, inView: () => true, seconds: 0, ground: flat, groundKey: 1 };
    expect(withWinter(l, { ...o, on: false, year: 2026, eye: [0, 0, 100] })).toBe(l);
    expect(withWinter(l, { ...o, on: true, year: 2045, eye: [0, 0, 100] })).toBe(l);
    expect(withWinter(l, { ...o, on: true, year: 2026, eye: [0, 0, 9000] })).toBe(l);
    const near = withWinter(l, { ...o, on: true, year: 2026, eye: [0, 0, 100] }).map(q => q.id);
    expect(near).toEqual(['dilworth-winter', 'traffic-dilworth-people']);
    expect(near.map(isTraffic)).toEqual([false, true]);   // the people alone are redrawn over a kept scene
  });
  it('leaves nothing but the people changed from one frame to the next, so the still scene can be kept', () => {
    const blocks = { id: 'landmarks', props: { data: { length: 1, startIndices: [0, 1], attributes: { getPolygon: { value: new Float32Array(2), size: 2 }, getFilterValue: { value: new Float32Array(2), size: 2 } } } }, clone: () => ({ id: 'landmarks' }) };
    const o = { on: true, origin: CITY_HALL.place.origin, inView: () => true, ground: flat, groundKey: 1, year: 2026, now: true, eye: [0, 0, 100] as [number, number, number] };
    const frame = (seconds: number) => withWinter(withNear([blocks] as never[], [CITY_HALL_NEAR], o), { ...o, seconds }).filter(l => l.id !== 'landmarks');
    const a = frame(1), b = frame(2);
    expect(a.map(l => l.id).sort()).toEqual(['city-hall', 'dilworth-winter', 'traffic-dilworth-people']);
    a.forEach((l, i) => { if (!isTraffic(l.id)) expect(diffProps(b[i].props, l.props), l.id).toMatchObject({ dataChanged: false, propsChanged: false, extensionsChanged: false }); });
  });
});
