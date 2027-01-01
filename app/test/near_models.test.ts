import { describe, expect, it } from 'vitest';
import { meshOf, NO_DATA, partsOf, placeOf, withNear, without, type NearModel } from '../src/scene/detail/near';
import { FILM_MODELS as NEAR_MODELS, lowerBlocks } from '../src/scene/detail/film';
import { NEAR_MODELS as PAGE_MODELS } from '../src/scene/detail/models';
import { arc, headhouseMeshes } from '../src/scene/dilworth/headhouses';
import headhouses from '../src/scene/dilworth/headhouses.json';
import { PAGE_GLASS } from '../src/scene/dilworth/page_glass';
import { GLASS_SHADER } from '../src/scene/detail/glass_shader';
import { FILM_SHADER } from '../src/scene/detail/film_shader';
import { GLASS_ASK_M, sinkCafe, SUNK_M } from '../src/scene/plaza_cafe/cafe_block';
import { BRICK, SASH } from '../src/scene/detail/brick_shader';
import { PAGE as PAGE_HALL } from '../src/scene/independence/page';
import cafe from '../src/scene/plaza_cafe/plaza_cafe.json';

/** The most triangles a model may have. */
const MOST: Record<string, number> = { 'city-hall': 320_000 };

describe("the landmarks' near models (docs/design/landmarks.md, Landmarks in detail)", () => {
  for (const m of NEAR_MODELS) it(`${m.id} is whole, inside its reach, and within its budget`, () => {
    const g = meshOf(m), pos = g.positions, idx = g.indices;
    let bad = 0, top = 0, out = 0, over = 0;
    for (let i = 0; i < pos.length; i += 3) {
      if (!Number.isFinite(pos[i] + pos[i + 1] + pos[i + 2])) bad++;
      top = Math.max(top, pos[i + 2]); out = Math.max(out, Math.hypot(pos[i], pos[i + 1]));
    }
    for (let i = 0; i < idx.length; i++) if (idx[i] >= g.vertices) over++;
    expect([bad, over]).toEqual([0, 0]);
    expect(top).toBeLessThanOrEqual(m.height); expect(out).toBeLessThanOrEqual(m.reach * 1.42);   // its box in view is square
    expect(g.triangles).toBeGreaterThan(400); expect(g.triangles).toBeLessThan(MOST[m.id] ?? 120_000);
    expect(g.aux.length).toBe(g.vertices * 2);
    expect(m.make).toBeGreaterThan(m.near);
  });
  it('has no more shade boxes than the shader holds, each the right way round', () => {
    for (const m of NEAR_MODELS) {
      const b = m.boxes();
      expect(b.length, m.id).toBeLessThanOrEqual(24);
      for (const q of b) { expect(q[2], m.id).toBeGreaterThan(q[0]); expect(q[3], m.id).toBeGreaterThan(q[1]); expect(q[4], m.id).toBeGreaterThan(q[5] ?? 0); }
    }
  });
  it("keeps to City Hall's model on the page: the rest are the film's (film.ts)", () => expect(PAGE_MODELS.map(m => m.id)).toEqual(['city-hall']));
  it("draws Dilworth Park's entrances as wedges on their own outlines, at their own height", () => {
    for (const h of headhouses.houses) {
      const a = arc(h);
      expect(a.z(a.top)).toBeCloseTo(h.height, 6); expect(a.foot(a.top)).toBeCloseTo(h.open, 1); expect(a.z(h.shut)).toBeLessThan(0.3);
      expect(a.joints.length).toBe(h.panes + 1);
    }
    const { solid, glass } = headhouseMeshes(() => 0, [0.5, 0.4]);
    let top = 0; for (let i = 2; i < glass.positions.length; i += 3) top = Math.max(top, glass.positions[i]);
    expect(top).toBeLessThan(5.7); expect(solid.triangles + glass.triangles).toBeLessThan(6000);
  });
  it("adds only the cafe's model on the page near Dilworth Park, from as far off as its block is sunk", () => {
    expect(PAGE_GLASS.map(m => m.id)).toEqual(['plaza-cafe-near']); expect(PAGE_GLASS[0].near).toBe(GLASS_ASK_M);
    expect(FILM_SHADER.wall.endsWith(GLASS_SHADER.wall)).toBe(true);   // one glass, on the page and in a film
  });
  it('draws Independence Hall without its courthouses on the page, with one brick for the page and a film', () => {
    const [PAGE_INDEPENDENCE] = PAGE_HALL;
    const film = NEAR_MODELS.find(m => m.id === 'independence-hall')!, page = meshOf(PAGE_INDEPENDENCE), whole = meshOf(film);
    let out = 0; for (let i = 0; i < page.positions.length; i += 3) out = Math.max(out, Math.abs(page.positions[i]));
    expect(out).toBeLessThan(44); expect(page.triangles).toBeLessThan(whole.triangles);
    expect(PAGE_INDEPENDENCE.under).toBeUndefined();
    expect(FILM_SHADER.surface.startsWith(BRICK)).toBe(true); expect(FILM_SHADER.wall.startsWith(SASH)).toBe(true);
  });
  it("sinks only the cafe's own block, in the heights given and not in the bundle's", () => {
    const origin = [-75.16, 39.98], [x, y] = placeOf(cafe.place, origin), box = (u: number) => [u - 9, y - 5, u - 9, y + 7, u + 9, y + 7, u + 9, y - 5, u - 9, y - 5];
    const d = { count: 3, arrays: { positions: new Float32Array([...box(x), ...box(x + 25), ...box(x)]), startIndices: new Uint32Array([0, 5, 10, 15]), tier: new Uint8Array([0, 0, 1]), height: new Float32Array([4.5, 9, 40]) } };
    const h = d.arrays.height.slice();
    sinkCafe(d, h, origin);
    expect([...h]).toEqual([-SUNK_M, 9, 40]); expect([...d.arrays.height]).toEqual([4.5, 9, 40]);
  });
  it('names each model once', () => expect(new Set(NEAR_MODELS.map(m => m.id)).size).toBe(NEAR_MODELS.length));

  const sq = (x: number, y: number) => [x, y, x + 2, y, x + 2, y + 2];
  const bin = () => ({ length: 2, startIndices: [0, 3, 6], raise: [0, 0], attributes: {
    getPolygon: { value: new Float32Array([...sq(0, 0), ...sq(110, 0)]), size: 2 },
    getFilterValue: { value: new Float32Array(12).fill(1900), size: 2 }, getTgBase: { value: new Float32Array([12, 12, 12, 9, 9, 9]), size: 1 } } });
  const A = { id: 'a', square: [-50, -50, 50, 50] as [number, number, number, number] }, B = { id: 'b', square: [-5, -50, 5, 50] as [number, number, number, number] };
  it("takes only a model's own parts out of the blocks, and only once for each set of models", () => {
    const data = bin(), at = [0, 0, 1, 0], far = [110, 0, 1, 0];
    expect(partsOf(data, A, at)).toEqual({ parts: [0], base: 12 });
    const one = without(data, [A], [at]), f = one.attributes.getFilterValue.value;
    expect(f[0]).toBeGreaterThan(1e5); expect(f[6]).toBe(1900);
    expect(data.attributes.getFilterValue.value[0]).toBe(1900);
    expect(without(data, [A], [at])).toBe(one);
    const both = without(data, [A, B], [at, far]).attributes.getFilterValue.value;
    expect(both[0]).toBeGreaterThan(1e5); expect(both[6]).toBeGreaterThan(1e5);
  });

  const m: NearModel = { ...NEAR_MODELS.find(q => q.id === 'thirtieth-street')!, roofs: 'x', near: 3600 };
  const o = { origin: m.place.origin, inView: () => true, now: true, ground: () => 7, exag: 2 };
  const layer = (id: string, data: unknown) => ({ id, props: { data }, clone: (p: { data: unknown }) => layer(id, p.data) });
  it('changes nothing with illustrative detail off, or from far away', () => {
    const l = [layer('landmarks', bin())] as never[];
    expect(withNear(l, [m], { ...o, on: false, eye: [0, 0, 100] })).toBe(l);
    expect(withNear(l, [{ ...m, id: 'never-made' }], { ...o, on: true, eye: [0, 0, 20_000] })).toBe(l);
    // once made, it stays as a layer that is not drawn, and the blocks are left whole
    meshOf(m);
    const far = withNear(l, [m], { ...o, on: true, eye: [0, 0, 20_000] }) as unknown as { props: { visible: boolean } }[];
    expect(far[0]).toBe(l[0]); expect(far[1].props.visible).toBe(false);
  });
  it('draws the model in place of its blocks and roofs, on its own ground, with nothing new from frame to frame', () => {
    const roofs = [{ id: 'x' }, { id: 'y' }], l = [layer('landmarks', bin()), layer('landmark-roofs', roofs)] as never[];
    const frame = () => withNear(l, [m], { ...o, on: true, eye: [0, 0, 100] }) as unknown as { id: string; props: Record<string, unknown> }[];
    const a = frame(), b = frame();
    expect(a.map(q => q.id)).toEqual(['landmarks', 'thirtieth-street', 'landmark-roofs']);
    expect(a[2].props.data).toEqual([{ id: 'y' }]);
    expect(a[1].props.base).toBe(7); expect(a[1].props.data).toBe(NO_DATA);
    a.forEach((q, i) => expect(b[i].props.data).toBe(q.props.data));
    expect(b[1].props.lift).toBe(a[1].props.lift);
  });
  it('draws a model that stands round an ordinary building, which has no block among the landmarks', () => {
    const l = [layer('landmarks', { ...bin(), length: 0, startIndices: [0] })] as never[], opt = { ...o, on: true, eye: [0, 0, 100] as [number, number, number] };
    const ids = (q: NearModel) => (withNear(l, [q], opt as never) as unknown as { id: string }[]).map(x => x.id);
    expect(ids(m)).toEqual(['landmarks']); expect(ids({ ...m, within: (x, y, h) => [x, y, h] })).toEqual(['landmarks', m.id]);
  });
  it('draws the ordinary buildings a model takes in to their eaves, and no others', () => {
    const p = { ...m, under: [[1.5, 0.5, 11]] }, data = { count: 2, arrays: { positions: new Float32Array([...sq(0, 0), ...sq(110, 0)]), startIndices: new Uint32Array([0, 3, 6]), height: new Float32Array([16, 16]), rise: new Float32Array([2, 2]) } };
    expect(placeOf(m.place, m.place.origin).slice(0, 2)).toEqual([0, 0]);
    const east = { ...p, place: { origin: m.place.origin, east: [m.place.origin[0] + 0.001, m.place.origin[1]] } };
    lowerBlocks(data, [east], m.place.origin);
    expect([...data.arrays.height]).toEqual([11, 16]); expect([...data.arrays.rise]).toEqual([0, 2]);
  });
  it('sets each building on its own axes', () => {
    for (const q of NEAR_MODELS) { const [, , c, s] = placeOf(q.place, q.place.origin); expect(Math.hypot(c, s)).toBeCloseTo(1, 9); }
  });
});
