/**
 * The two glass entrances to the subway on Dilworth Park (docs/design/landmarks.md, "Dilworth Park's glass entrances"), in
 * the film (detail/film.ts) and on the page near by (page_glass.ts). Each is a wedge of structural glass over a stair: open and at its full height at the end
 * away from City Hall's portal, its roof falling along the arc of one great circle to the pavement at the other, its joints
 * drawn toward that circle's centre. Plan and height are the scene's own; the arc is the architect's; the panes' number, the
 * handrails, and the stair's slope are illustrative. The glass is a layer of its own, drawn after the people behind it.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { CITY_HALL } from '../cityhall/model';
import { at, Builder, face, MAT, type Face, type Mesh, type P2, type P3, type RGB } from '../detail/build';
import { GLASS_SHADER, STEP } from '../detail/glass_shader';
import { NearModelLayer } from '../detail/layer';
import { RAIL_M } from '../detail/stair';
import { NO_DATA, placeOf, without, type Bin, type NearOptions } from '../detail/near';
import { HazeExtension } from '../look/uniforms';
import { SUN_DIRECTION } from '../palette';
import spec from './headhouses.json';
import type { Ground } from './winter';

const STEEL: RGB = [186, 190, 192], KERB: RGB = [168, 166, 160], EDGE: RGB = [150, 172, 176];
type House = (typeof spec.houses)[number];
/** How much of the sky the glass holds straight on, of 255: little, so that the stair is seen through it. # heuristic: by eye
 *  beside the architect's photographs, in which the glass is clear but for its joints and what it reflects. */
const WALL_SKY = 30, ROOF_SKY = 40;
const LOW = 0.22;   // the glass's lower edge at the shut end (m)

/** The roof's line: how high it is `y` metres from the circle's axis, and the foot of the joint that meets it there. */
export function arc(h: House): { top: number; z: (y: number) => number; foot: (y: number) => number; joints: number[] } {
  const way = Math.sign(h.open), a = Math.abs(h.shut), R = spec.radius, H = h.height, top = Math.abs(h.open) * (R - H) / R;
  const z = (y: number) => LOW + (H - LOW) * (y * y - a * a) / (top * top - a * a);
  return { top: top * way, z, foot: y => y * R / (R - z(y)), joints: Array.from({ length: h.panes + 1 }, (_, i) => (a + (top - a) * i / h.panes) * way) };
}
/** Which faces of the glass and what stands under it, for one entrance: the opaque parts in `b`, the glass in `g`. */
function house(b: Builder, g: Builder, h: House, ground: Ground, sun: P2): void {
  const way = Math.sign(h.open), { z, foot, joints } = arc(h), [x0, x1] = h.x, cx = (x0 + x1) / 2, w = (x1 - x0) / 2;
  // everything stands on the plaza's highest ground at the house, so no pavement covers the stair
  const plaza = Math.max(...[h.open, (h.open + h.shut) / 2, h.shut].flatMap(y => [x0, cx, x1].map(x => ground(x, y)))), z0 = plaza + 0.12;
  const p = (x: number, y: number, v: number): P3 => [x, y, v + z0], yOut = h.open, len = Math.abs(h.open - h.shut);
  // the stair, from the landing's edge to the shut end, worked out in the shader; the landing is the plaza's own paving
  const top = yOut + way * -h.landing, q: P2[] = [[x0, yOut], [x1, yOut], [x1, h.shut], [x0, h.shut]], well: P2[] = [[x0, top], [x1, top], [x1, h.shut], [x0, h.shut]];
  b.with({ mat: MAT.well, color: [way < 0 ? 255 : 0, Math.round(w / 10 * 255), Math.round(h.depth / 10 * 255)], ao: (len - h.landing) / 40 },
    () => b.poly((way > 0 ? well.slice().reverse() : well).map(([x, y]) => p(x, y, 0.02)), (way > 0 ? well.slice().reverse() : well).map(([x, y]): P2 => [Math.abs(y - top), x - cx])));
  // the kerb the walls stand in
  for (const f of [face(90, x1), face(270, x0)]) { const s = f.dx > 0 ? [Math.min(yOut, h.shut), Math.max(yOut, h.shut)] : [-Math.max(yOut, h.shut), -Math.min(yOut, h.shut)]; b.with({ color: KERB }, () => b.box(f, s[0], s[1], -0.14, 0.14, z0 - 1.6, z0 + 0.13, { back: true })); }
  b.with({ color: KERB }, () => b.box(face(way > 0 ? 0 : 180, cx, h.shut), -w, w, -0.2, 0.2, z0 - 1.6, z0 + 0.22, { back: true }));
  // the glass: a wall each side and the roof, seen from both sides, one pane wide between joints
  const both = (ps: P3[], a: P2[]) => { g.poly(ps, a); g.poly(ps.slice().reverse(), a.slice().reverse()); };
  joints.slice(1).forEach((y, i) => {
    const y0 = joints[i];
    g.with({ mat: MAT.clear, color: [WALL_SKY, 0, 0] }, () => { for (const x of [x0, x1]) both([p(x, foot(y0), 0.1), p(x, foot(y), 0.1), p(x, y, z(y)), p(x, y0, z(y0))], [[i, 0], [i + 1, 0], [i + 1, 1], [i, 1]]); });
    g.with({ mat: MAT.clear, color: [ROOF_SKY, 0, 0] }, () => both([p(x0, y0, z(y0)), p(x1, y0, z(y0)), p(x1, y, z(y)), p(x0, y, z(y))], [[i, 0], [i, 1], [i + 1, 1], [i + 1, 0]]));
    // the seam where roof and wall meet
    b.with({ color: EDGE, mat: MAT.metal }, () => { for (const x of [x0, x1]) b.beam(p(x, y0, z(y0) - 0.02), p(x, y, z(y) - 0.02), 0.06, 0.05, [0, 0, 1]); });
  });
  // the open end's bare edges
  const ye = joints[h.panes], d: P3 = [0, way, 0];
  b.with({ color: STEEL, mat: MAT.metal }, () => {
    for (const x of [x0, x1]) b.beam(p(x, foot(ye), 0.1), p(x, ye, z(ye)), 0.07, 0.06, d);
    b.beam(p(x0, ye, z(ye)), p(x1, ye, z(ye)), 0.07, 0.06, d);
    // handrails outside both walls, and four down the stair: level to its top step, then with its slope until they pass
    // under the pavement, where the shader takes them on
    const post = (x: number, y: number, g0: number) => b.box(face(0, x, y) as Face, -0.03, 0.03, -0.03, 0.03, z0 + g0 - 1.2, z0 + g0, { back: true });
    for (const x of [x0 - 0.45, x1 + 0.45]) {
      const from = yOut + way * 0.4, to = h.shut + way, n = Math.max(2, Math.round(Math.abs(to - from) / 1.6));
      for (const u of [0.55, 0.95]) b.beam(p(x, from, u), p(x, to, u), 0.05, 0.05, [0, 0, 1]);
      for (let i = 0; i <= n; i++) post(x, from + (to - from) * i / n, 0.95);
    }
    for (const x of [x0 + 0.35, x1 - 0.35, cx - w / 3, cx + w / 3]) {
      const out = top + way * 0.45, under = top - way * RAIL_M * STEP.tread / STEP.riser;
      b.beam(p(x, out, RAIL_M), p(x, top, RAIL_M), 0.06, 0.05, [0, 0, 1]); b.beam(p(x, top, RAIL_M), p(x, under, 0), 0.06, 0.05, [0, 0, 1]);
      post(x, out, RAIL_M); post(x, top, RAIL_M);
    }
  });
  // the light shade glass throws: the wedge's own outline and its throw, the edges softer than a wall's
  const dx = sun[0] * h.height, dy = sun[1] * h.height, all: P2[] = [...q, [x0 + dx, joints[h.panes] + dy], [x1 + dx, joints[h.panes] + dy]];
  const turn = (o: P2, s: P2, t: P2) => (s[0] - o[0]) * (t[1] - o[1]) - (s[1] - o[1]) * (t[0] - o[0]), sorted = all.sort((s, t) => s[0] - t[0] || s[1] - t[1]);
  const half = (ps: P2[]) => { const o: P2[] = []; for (const s of ps) { while (o.length > 1 && turn(o[o.length - 2], o[o.length - 1], s) <= 0) o.pop(); o.push(s); } o.pop(); return o; };
  const hull = [...half(sorted), ...half([...sorted].reverse())];
  b.with({ mat: MAT.shade }, () => b.poly(hull.map(([x, y]) => [x, y, ground(x, y) + 0.115] as P3), hull.map((): P2 => [0.86, 0])));
}
export function headhouseMeshes(ground: Ground, sun: P2): { solid: Mesh; glass: Mesh } {
  const b = new Builder(), g = new Builder();
  for (const h of spec.houses) house(b, g, h, ground, sun);
  return { solid: b.mesh(), glass: g.mesh() };
}

const haze = new HazeExtension(), OURS = { id: 'dilworth-headhouses', square: [-112, -36, -99, 42] as [number, number, number, number] };
let made: { key: unknown; solid: Mesh; glass: Mesh; base: number } | undefined;
const clones = new WeakMap<Layer, Layer>(), NO_BOXES: number[][] = [];

export function withHeadhouses(layers: Layer[], opt: Omit<NearOptions, 'now' | 'ground'> & { ground: (x: number, y: number) => number; groundKey: unknown; near: number }): Layer[] {
  if (!opt.on) return layers;
  const place = placeOf(CITY_HALL.place, opt.origin), [ox, oy, c, s] = place, w = (x: number, y: number): P2 => [ox + x * c - y * s, oy + x * s + y * c], mid = w(-105, 3);
  if (Math.hypot(opt.eye[0] - mid[0], opt.eye[1] - mid[1], opt.eye[2]) > opt.near) return layers;
  if (!made || made.key !== opt.groundKey) {
    const up = (x: number, y: number) => opt.ground(...w(x, y)), base = up(-105, 3), [x, y, z] = SUN_DIRECTION;
    made = { key: opt.groundKey, base, ...headhouseMeshes((u, v) => up(u, v) - base, [(x * c + y * s) / -z, (-x * s + y * c) / -z]) };
  }
  const common = { coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], pickable: false, extensions: [haze], data: NO_DATA, place, base: made.base,
    boxes: NO_BOXES, extra: GLASS_SHADER, visible: opt.inView([mid[0] - 40, mid[1] - 40, mid[0] + 40, mid[1] + 40], 8) };
  const out = layers.map(l => {
    // their blocks, the blocks' shade, and the plain stair openings the scene draws at each entrance on the map
    if (l.id !== 'landmarks' && l.id !== 'landmark-shadows' && l.id !== 'entrances') return l;
    const d = (l.props as unknown as { data?: Bin }).data;
    if (!d?.attributes?.getFilterValue) return l;
    let q = clones.get(l); if (!q) clones.set(l, q = l.clone({ data: without(d, [OURS], [place]) } as never) as Layer);
    return q;
  });
  out.splice(out.findIndex(l => l.id === 'landmarks') + 1 || out.length, 0, new NearModelLayer({ ...common, id: 'dilworth-headhouses', mesh: made.solid, parameters: { cullMode: 'back' } } as never));
  const last = Math.max(out.findIndex(l => l.id === 'traffic-dilworth-people'), out.findIndex(l => l.id === 'dilworth-headhouses'));
  out.splice(last + 1, 0, new NearModelLayer({ ...common, id: 'dilworth-headhouse-glass', mesh: made.glass, parameters: { cullMode: 'back', depthWriteEnabled: false } } as never));
  return out;
}
