/**
 * Independence Hall in detail (detail/near.ts), with its arcades and wings, Congress Hall, and Old City Hall: their measured
 * plans, eaves, ridges, and tower stages (independence.json, written by tools/make_near_models.py) dressed by rule with what
 * photographs show: sash windows with their keystones, belt courses, the balustrades and chimney screens, the tower's
 * pilasters, clocks, and urns, and the two courthouses' pedimented fronts and cupolas. The dressing is illustrative detail
 * (DESIGN.md 2 rule 8; docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './independence.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, run, sides, string } from '../detail/order';

export const INDEPENDENCE = spec;
const { hall: H, tower: W, cupola: K } = spec;

const BRICK: RGB = [178, 92, 70], WHITE: RGB = [240, 235, 222], MARBLE: RGB = [226, 222, 210], SHINGLE: RGB = [134, 124, 112], DECK: RGB = [150, 178, 158], SOAP: RGB = [172, 168, 160];
const DIAL: RGB = [190, 214, 204], GOLD: RGB = [218, 178, 84], DARK: RGB = [44, 42, 42], DOOR: RGB = [232, 226, 212];

const white = (b: Builder, f: () => void) => b.with({ color: WHITE, mat: MAT.plain }, f);
/** Rows of shingles up a slope; `ps` runs along the eave first. */
const roof = (b: Builder, ...ps: P3[]) => b.with({ mat: MAT.slate, color: SHINGLE }, () => b.poly(ps));

/** A wooden sash window in a brick wall: its panes, white frame, sill, and the stone over it. Returns the hole to cut. */
function sashWindow(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, o: { lights?: number; bars?: number; rise?: number; key?: boolean; blocks?: boolean } = {}): Opening {
  const q: Opening = { c, w, z0, z1, rise: o.rise, depth: 0.16, fill: 'open' }, top = arcPoints(q), n = o.lights ?? 4, h = z1 + (o.rise ?? 0) - z0, e = d - 0.16;
  const uv = (s: number, z: number): P2 => [(s - c + w / 2) / w * n, Math.min(0.999, (z - z0) / h)];
  b.with({ mat: MAT.pane, ledge: [0, 0], ao: 0.9, color: [0, Math.min(6, o.bars ?? 5) * 32, 100] }, () => {
    for (let i = 0; i + 1 < top.length; i++) { const [s0, a] = top[i], [s1, k] = top[i + 1]; b.poly([at(f, s0, e, z0), at(f, s1, e, z0), at(f, s1, e, k), at(f, s0, e, a)], [uv(s0, z0), uv(s1, z0), uv(s1, k), uv(s0, a)]); }
  });
  white(b, () => {
    const t = 0.11, inner: P2[] = [[c - w / 2 + t, z0 + t], ...arcPoints(q, 10, -t), [c + w / 2 - t, z0 + t]], outer: P2[] = [[c - w / 2, z0], ...top, [c + w / 2, z0]];
    b.band(f, inner, outer, e, e + 0.09);
    b.box(f, c - w / 2 - 0.12, c + w / 2 + 0.12, e, d + 0.14, z0 - 0.17, z0 + 0.02, { bottom: true });
  });
  const zt = z1 + (o.rise ?? 0);
  b.with({ color: MARBLE, mat: MAT.plain }, () => {
    if (o.key !== false) b.extrude(f, [[c - 0.13, zt - 0.02], [c + 0.13, zt - 0.02], [c + 0.21, zt + 0.42], [c - 0.21, zt + 0.42]], d, d + 0.08);
    if (o.blocks) for (const k of [-1, 1]) b.box(f, c + k * (w / 2 + 0.17) - 0.17, c + k * (w / 2 + 0.17) + 0.17, d, d + 0.06, z1 - 0.12, z1 + 0.1, { bottom: true });
  });
  return q;
}
/** A panelled door in a white case with a cornice, or under a fanlight. */
function door(b: Builder, f: Face, d: number, c: number, w: number, h: number, fan = 0): Opening[] {
  const e = d - 0.3, out: Opening[] = [{ c, w, z0: 0, z1: h, rise: fan || undefined, depth: 0.3, fill: 'open' }];
  b.with({ color: DOOR, ao: 0.8, mat: MAT.plain }, () => { b.rect(f, c - w / 2, c + w / 2, e, 0, h); for (const k of [-1, 1]) for (const [a, g] of [[0.3, 1.1], [1.3, h - 0.3]]) b.with({ ao: 0.62 }, () => b.box(f, c + k * w / 4 - w * 0.17, c + k * w / 4 + w * 0.17, e, e + 0.03, a, g)); });
  if (fan) {
    const q = out[0], top = arcPoints(q);
    b.with({ mat: MAT.pane, ao: 0.85, color: [0, 32, 100] }, () => { for (let i = 0; i + 1 < top.length; i++) b.poly([at(f, top[i][0], e, h), at(f, top[i + 1][0], e, h), at(f, top[i + 1][0], e, top[i + 1][1]), at(f, top[i][0], e, top[i][1])], [[i * 0.6, 0.6], [(i + 1) * 0.6, 0.6], [(i + 1) * 0.6, 0.98], [i * 0.6, 0.98]]); });
    b.with({ color: MARBLE, mat: MAT.plain }, () => { const g = 0.42; b.band(f, [[c - w / 2, 0], ...top, [c + w / 2, 0]], [[c - w / 2 - g, 0], ...arcPoints(q, 10, g), [c + w / 2 + g, 0]], d - 0.05, d + 0.1); });
  } else white(b, () => {
    for (const k of [-1, 1]) b.box(f, c + k * (w / 2 + 0.24) - 0.2, c + k * (w / 2 + 0.24) + 0.2, d - 0.3, d + 0.24, 0, h + 0.15);
    b.box(f, c - w / 2 - 0.5, c + w / 2 + 0.5, d - 0.3, d + 0.28, h, h + 0.5, { bottom: true }); b.box(f, c - w / 2 - 0.66, c + w / 2 + 0.66, d - 0.3, d + 0.5, h + 0.5, h + 0.72, { bottom: true });
  });
  return out;
}
/** A white cornice on brackets under an eave, swept round a path. */
function eaves(b: Builder, path: P2[], closed: boolean, z: number, h: number, out: number): void {
  white(b, () => {
    b.sweep(path, closed, cornice(z - h, h, out).slice(0, -1));
    b.with({ ao: 0.75 }, () => b.sweep(path, closed, [[0, z - h - 0.28], [0.06, z - h - 0.26], [0.06, z - h]]));
    for (let i = 0; i < path.length - (closed ? 0 : 1); i++) { const r = run(path[i], path[(i + 1) % path.length]); if (r.l > 1.2) b.blocks(r.f, 0.1, r.l - 0.1, 0.05, out * 0.62, z - h * 0.72, z - h * 0.48, 0.55, 0.45); }
  });
}
/** A brick chimney with a corbelled head. */
function chimney(b: Builder, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number): void {
  b.with({ mat: MAT.brick, color: BRICK }, () => { mass(b, x0, y0, x1, y1, z0, z1 - 0.35, { top: false }); mass(b, x0 - 0.09, y0 - 0.09, x1 + 0.09, y1 + 0.09, z1 - 0.35, z1, { bottom: true }); });
  b.with({ color: DARK }, () => plate(b, x0 + 0.2, y0 + 0.2, x1 - 0.2, y1 - 0.2, z1 + 0.02));
}
/** A carved urn. */
const urn = (b: Builder, x: number, y: number, z: number, h: number) => b.lathe(x, y, [[h * 0.2, z], [h * 0.2, z + h * 0.18], [h * 0.09, z + h * 0.24], [h * 0.24, z + h * 0.52], [h * 0.2, z + h * 0.66], [h * 0.12, z + h * 0.72], [h * 0.1, z + h * 0.9], [0.001, z + h]], 8, [1, 1], 0, true);
/** Eight arches round an axis under a cornice, each face seen from outside and from inside. */
function arcade8(b: Builder, x: number, y: number, r: number, z0: number, z1: number, w: number, head: number): void {
  const half = r * Math.tan(Math.PI / 8);
  for (let i = 0; i < 8; i++) {
    const f = face(i * 45, x, y), g = face(i * 45 + 180, x, y), o: Opening = { c: 0, w, z0: z0 + 0.25, z1: z1 - head - w / 2, rise: w / 2, depth: 0.28, fill: 'open' };
    b.wall(f, r, -half, half, z0, z1, [o]);
    b.with({ ao: 0.6 }, () => b.wall(g, -(r - 0.28), -half * 0.9, half * 0.9, z0, z1, [{ ...o, depth: 0.001 }]));
    for (const e of [-1, 1]) b.box(f, e * half - (e > 0 ? 0.2 : 0.02), e * half + (e > 0 ? 0.02 : 0.2), r - 0.02, r + 0.09, z0, z1 - 0.3, { top: false });
  }
}
const vane = (b: Builder, x: number, y: number, z0: number, z1: number, r: number) => b.with({ color: GOLD, mat: MAT.metal }, () => {
  b.lathe(x, y, [[0.05, z0], [0.05, z1]], 6);
  const m = z0 + (z1 - z0) * 0.35; b.lathe(x, y, [[0.001, m - r], [r * 0.7, m - r * 0.7], [r, m], [r * 0.7, m + r * 0.7], [0.001, m + r]], 10, [1, 1], 0, true);
  const q: P3[] = [[x - 0.75, y, z1 - 0.45], [x + 0.75, y, z1 - 0.38], [x + 0.75, y, z1 - 0.2], [x - 0.75, y, z1 - 0.13]]; b.poly(q); b.poly(q.slice().reverse());
});

/** The hall itself: nine bays to Chestnut Street, three either side of the tower on the south. */
function hall(b: Builder): (() => void)[] {
  const [x0, y0, x1, y1] = H.at, zc = H.eave - 0.95, [d0, d1] = H.deck.y, N = face(180), S = face(0), out = 0.7, zd = H.deck.z, xm = (x0 + x1) / 2;
  const upper = [8.5, 11.05], lower = [2.0, 5.1], belt = 6.9;
  const front = (f: Face, d: number, s0: number, s1: number, n: number, doorAt: number, panels: boolean) => {
    const p = (s1 - s0) / n, ops: Opening[] = [], lo: Opening[] = [], up: Opening[] = [];
    for (let i = 0; i < n; i++) {
      const c = s0 + (i + 0.5) * p;
      up.push(sashWindow(b, f, d, c, 1.55, upper[0], upper[1], { key: true }));
      if (i === doorAt) lo.push(...door(b, f, d, c, 1.7, 3.3)); else lo.push(sashWindow(b, f, d, c, 1.55, lower[0], lower[1], { bars: 5 }));
      if (panels) b.with({ color: SOAP }, () => { b.box(f, c - 0.85, c + 0.85, d, d + 0.07, 5.75, 6.55, { bottom: true }); b.with({ ao: 0.8 }, () => b.box(f, c - 0.68, c + 0.68, d + 0.07, d + 0.09, 5.9, 6.4)); });
    }
    ops.push(...lo);
    b.with({ mat: MAT.brick, color: BRICK }, () => { b.wall(f, d, s0, s1, 0, belt, ops); b.with({ ledge: [zc + 0.4, out] }, () => b.wall(f, d, s0, s1, belt, H.eave, up)); b.rect(f, s0, s1, d, -2.5, 0); });
  };
  return [
    () => {
      front(N, y1, -x1, -x0, 9, 4, true);
      const [tx] = W.axis, h = W.brick[0];
      front(S, -y0, x0, tx - h, 3, -1, false); front(S, -y0, tx + h, x1, 3, -1, false);
      b.with({ mat: MAT.brick, color: BRICK }, () => { for (const [f, s0, s1, d] of [[face(90), y0, y1, x1], [face(270), -y1, -y0, -x0]] as [Face, number, number, number][]) b.rect(f, s0, s1, d, -2.5, H.eave); });
      // belts of brick and stone, the water table, and the soapstone quoins of the north corners
      b.with({ color: SOAP }, () => {
        b.sweep([[x1, y1], [x0, y1]], false, string(belt, 0.3, 0.09)); b.box(N, -x1 - 0.06, -x0 + 0.06, y1, y1 + 0.09, -2.5, 0.9);
        for (const e of [-1, 1]) for (let i = 0; i < 16; i++) { const w = i % 2 ? 0.5 : 0.8, z = 0.95 + i * 0.68, s = e > 0 ? -x0 - w : -x1; if (z + 0.6 < zc) b.box(N, s - (e > 0 ? 0 : 0.05), s + w + (e > 0 ? 0.05 : 0), y1, y1 + 0.05, z, z + 0.6, { bottom: true }); }
      });
      b.with({ color: BRICK, mat: MAT.brick }, () => { b.sweep([[x0, y0], [tx - h, y0]], false, string(belt, 0.25, 0.06)); b.sweep([[tx + h, y0], [x1, y0]], false, string(belt, 0.25, 0.06)); });
      eaves(b, [[x1, y1], [x0, y1]], false, H.eave, 0.95, out); eaves(b, [[x0, y0], [tx - h, y0]], false, H.eave, 0.95, out); eaves(b, [[tx + h, y0], [x1, y0]], false, H.eave, 0.95, out);
    },
    () => {   // the roof: two shingled slopes, a flat gable of copper between them, and the balustrades at its edges
      const e0 = y0 - out, e1 = y1 + out, a = x0 + 0.25, c = x1 - 0.25, z = H.eave - 0.02, ym = (d0 + d1) / 2;
      roof(b, [a, e0, z], [c, e0, z], [c, d0, zd], [a, d0, zd]); roof(b, [c, e1, z], [a, e1, z], [a, d1, zd], [c, d1, zd]);
      b.with({ mat: MAT.copper, color: DECK }, () => { b.poly([[a, d0, zd], [c, d0, zd], [c, ym, H.deck.ridge], [a, ym, H.deck.ridge]]); b.poly([[c, d1, zd], [a, d1, zd], [a, ym, H.deck.ridge], [c, ym, H.deck.ridge]]); });
      white(b, () => {
        for (const [f, d] of [[S, -d0], [N, d1]] as [Face, number][]) { const n = 8, l = c - a, s0 = f === S ? a : -c; for (let i = 0; i < n; i++) { const u = s0 + l * i / n; b.balustrade(f, u, u + l / n, d, zd - 0.1, 1.05, 0.34); b.box(f, u - 0.16, u + 0.16, d - 0.2, d + 0.2, zd - 0.2, zd + 1.05, { back: true }); } }
      });
      // the end walls up to the roof, and the chimneys with the arched screen between them
      const [c0, c1] = H.chimney.y, top = H.chimney.top, deep = H.chimney.deep;
      for (const [f, d, k] of [[face(90), x1, 1], [face(270), -x0, -1]] as [Face, number, number][]) {
        const s = (y: number) => k * y, line: P2[] = ([[y0 - 0.1, H.eave], [y1 + 0.1, H.eave], [d1, zd + 0.35], [d0, zd + 0.35]] as P2[]).map(([y, q]) => [s(y), q]);
        b.with({ mat: MAT.brick, color: BRICK }, () => {
          b.extrude(f, k > 0 ? line : line.reverse(), d - 0.45, d);
          const a0 = Math.min(s(c0), s(c1)), a1 = a0 + c1 - c0, n = 3, p = (a1 - a0 - 0.7) / n, ops: Opening[] = Array.from({ length: n }, (_, i) => ({ c: a0 + 0.35 + (i + 0.5) * p, w: 0.8, z0: 16.5, z1: 17.75, rise: 0.4, depth: deep, fill: 'open' }));
          b.wall(f, d, a0, a1, zd, top - 0.3, ops);
          b.wall(face(k > 0 ? 270 : 90), -(d - deep), -a1, -a0, zd, top - 0.3, ops.map(o => ({ ...o, c: -o.c, depth: 0.001 })));
          for (const q of [a0, a1]) b.poly((q === a1 ? [[deep, zd], [0, zd], [0, top - 0.3], [deep, top - 0.3]] : [[0, zd], [deep, zd], [deep, top - 0.3], [0, top - 0.3]]).map(([i, z1]) => at(f, q, d - i, z1)).reverse());
          b.box(f, a0 - 0.1, a1 + 0.1, d - deep - 0.1, d + 0.1, top - 0.3, top, { back: true, bottom: true });
        });
        b.with({ mat: MAT.plain, color: WHITE }, () => b.roundel(f, d, s((c0 + c1) / 2), 14.4, 0.42, 0.14));
      }
      // the tall-case clock on the west wall
      const [q0, r0, q1, r1, zq] = H.clock_case, f = face(270), m = -(r0 + r1) / 2, w = (r1 - r0) / 2;
      b.with({ color: [206, 196, 176], mat: MAT.ashlar }, () => { mass(b, q0 + 0.25, r0 + 0.35, q1, r1 - 0.35, -2.5, 9.4, { top: false }); mass(b, q0, r0, q1, r1, 9.4, zq - 0.7, { bottom: true, top: false }); });
      white(b, () => { mass(b, q0 - 0.2, r0 - 0.2, q1, r1 + 0.2, zq - 0.7, zq - 0.35, { bottom: true }); b.gable(f, -q0 - 0.3, m, zq - 0.35, 2 * w + 0.4, 0.75, 0.45); b.box(f, m - w - 0.1, m + w + 0.1, -q0, -q0 + 0.12, 9.2, 9.6, { bottom: true }); });
      dial(b, f, -q0, m, 12.0, 1.5);
      void xm;
    },
  ];
}
/** A clock's dial with a white ring round it. */
function dial(b: Builder, f: Face, d: number, c: number, z: number, r: number): void {
  const ring = (q: number, n = 32) => Array.from({ length: n + 1 }, (_, i): P2 => [c - q * Math.cos(2 * Math.PI * i / n), z + q * Math.sin(2 * Math.PI * i / n)]), q = ring(r), e = d + 0.06;
  b.with({ mat: MAT.clock, color: DIAL, ledge: [0, 0] }, () => { for (let i = 0; i + 1 < q.length; i++) b.poly([at(f, c, e, z), at(f, q[i + 1][0], e, q[i + 1][1]), at(f, q[i][0], e, q[i][1])], [[0, 0], [(q[i + 1][0] - c) / r, (q[i + 1][1] - z) / r], [(q[i][0] - c) / r, (q[i][1] - z) / r]]); });
  b.with({ mat: MAT.plain, color: WHITE }, () => b.band(f, q, ring(r + 0.14), d, d + 0.16));
}

const square = (h: number): P2[] => { const [x, y] = W.axis; return [[x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h]]; };
/** The tower: brick stages with pilasters, then the wooden steeple. */
function tower(b: Builder): (() => void)[] {
  const [x, y] = W.axis, F = [0, 90, 180, 270].map(a => face(a, x, y)), [h1, z1] = W.brick, [h2, z2] = W.second, [h3, z3] = W.third, [h4, z4] = W.plinth, [h5, z5] = W.clock, B = W.belfry, L = W.lantern;
  return [
    () => {
      // the stair hall: a door and a three-part window over it to the south, a sash window on either side
      const f = F[0], ops: Opening[] = [...door(b, f, h1, 0, 1.7, 3.6)];
      const v = [sashWindow(b, f, h1, 0, 1.75, 6.2, 9.4, { lights: 6, bars: 6, rise: 0.87, key: true }), ...[-1, 1].map(e => sashWindow(b, f, h1, e * 1.75, 0.8, 6.2, 8.9, { lights: 2, bars: 5, key: false }))];
      white(b, () => {
        for (const e of [-1, 1]) {
          for (const c of [1.12, 2.38]) b.pilaster(f, e * c, h1, 6.05, 9.1, 0.3, 0.12);
          b.box(f, e * 1.75 - 0.86, e * 1.75 + 0.86, h1, h1 + 0.2, 9.1, 9.42, { bottom: true }); b.box(f, e * 1.75 - 1.0, e * 1.75 + 1.0, h1, h1 + 0.42, 9.42, 9.64, { bottom: true });
        }
        b.box(f, -2.7, 2.7, h1, h1 + 0.24, 5.75, 6.05, { bottom: true });
        const o: Opening = { c: 0, w: 1.75, z0: 9.4, z1: 9.4, rise: 0.87 }; b.band(f, arcPoints(o), arcPoints(o, 10, 0.34), h1, h1 + 0.16);
      });
      b.with({ mat: MAT.brick, color: BRICK }, () => {
        b.wall(f, h1, -h1, h1, 0, 5.2, ops); b.with({ ledge: [z1 - 0.6, 0.7] }, () => b.wall(f, h1, -h1, h1, 5.2, z1, v)); b.rect(f, -h1, h1, h1, -2.5, 0);
        b.sweep(square(h1), true, string(5.2, 0.22, 0.06));
      });
      for (const g of [F[1], F[3]]) { const w = sashWindow(b, g, h1, g === F[1] ? -1.6 : 1.6, 1.55, 6.6, 9.4, {}); b.with({ mat: MAT.brick, color: BRICK }, () => { b.rect(g, -h1, h1, h1, -2.5, 5.2); b.with({ ledge: [z1 - 0.6, 0.7] }, () => b.wall(g, h1, -h1, h1, 5.2, z1, [w])); }); }
      eaves(b, square(h1), true, z1, 0.95, 0.7);
      // a shingled skirt from the cornice in to the stage above
      F.forEach(g => roof(b, at(g, -h1 - 0.7, h1 + 0.7, z1), at(g, h1 + 0.7, h1 + 0.7, z1), at(g, h2, h2, z1 + 0.55), at(g, -h2, h2, z1 + 0.55)));
    },
    () => {
      const za = z1 + 0.3, stage = (h: number, a: number, z: number, wood: number, draw: (g: Face) => Opening[]) => {
        for (const g of F) {
          const ops = draw(g);
          b.with({ mat: MAT.brick, color: BRICK }, () => {
            b.with({ ledge: [z - 0.7, 0.6] }, () => b.wall(g, h, -h, h, a, z, ops));
            for (const s of [-h + 0.42, -h * 0.5, h * 0.5, h - 0.42]) { b.box(g, s - 0.36, s + 0.36, h, h + 0.16, a + 0.7, z - wood); b.box(g, s - 0.46, s + 0.46, h, h + 0.24, a + 0.35, a + 0.7, { bottom: true }); }
          });
          white(b, () => { for (const s of [-h + 0.42, -h * 0.5, h * 0.5, h - 0.42]) b.box(g, s - 0.43, s + 0.43, h, h + 0.24, z - wood - 0.32, z - wood, { bottom: true }); });
        }
      };
      stage(h2, za, z2, 0.95, () => []);
      for (const g of F) white(b, () => { b.roundel(g, h2, 0, 14.95, 0.62, 0.26); for (const a of [0, 90, 180, 270]) { const s = 0.92 * Math.cos(a * Math.PI / 180), z = 14.95 + 0.92 * Math.sin(a * Math.PI / 180); b.box(g, s - 0.14, s + 0.14, h2, h2 + 0.32, z - 0.14, z + 0.14, { bottom: true }); } });
      eaves(b, square(h2 + 0.05), true, z2, 0.7, 0.6);
      F.forEach(g => { white(b, () => b.gable(g, h2 + 0.05, 0, z2, h2 * 1.16, 1.15, 0.62)); roof(b, at(g, -h2 - 0.65, h2 + 0.65, z2), at(g, h2 + 0.65, h2 + 0.65, z2), at(g, h3, h3, z2 + 0.4), at(g, -h3, h3, z2 + 0.4)); });
      stage(h3, z2 + 0.2, z3, 1.0, g => [sashWindow(b, g, h3, 0, 1.6, 18.2, 20.75, { lights: 4, bars: 5, key: true })]);
      eaves(b, square(h3 + 0.05), true, z3, 0.75, 0.6);
      roofs(b, h3 + 0.65, z3, h4, z3 + 0.25);
    },
    () => white(b, () => {
      // the white wooden steeple: a plinth with urns, the clock stage, a balustrade, and the open belfry
      const sq = square(h4), up = square(h5);
      b.sweep(sq, true, [[-0.1, z3], [-0.1, z3 + 0.8], [0.05, z3 + 0.85], [0.05, z3 + 1.0], [-0.35, z3 + 1.05], [-0.35, z4 - 0.35], [-0.1, z4 - 0.25], [-0.1, z4], [h5 - h4 - 0.05, z4 + 0.1]]);
      for (const g of F) for (const s of [-h3 - 0.2, -h3 * 0.42, h3 * 0.42]) { const p = at(g, s, h3 + 0.2, 0); b.box(g, s - 0.26, s + 0.26, h3 - 0.06, h3 + 0.46, z3, z3 + 0.75, { back: true }); urn(b, p[0], p[1], z3 + 0.75, 1.0); }
      for (const g of F) {
        b.with({ ledge: [z5 - 0.6, 0.55] }, () => b.rect(g, -h5, h5, h5, z4, z5));
        for (const s of [-h5 + 0.34, h5 - 0.34]) b.pilaster(g, s, h5, z4 + 0.1, z5 - 0.85, 0.62, 0.14);
        dial(b, g, h5, 0, z4 + 2.15, 1.42);
        // the carved wreath round the dial's lower half
        b.with({ mat: MAT.carved }, () => { const pts = Array.from({ length: 11 }, (_, i): P2 => { const a = Math.PI * (1.02 + 0.96 * i / 10); return [1.78 * Math.cos(a), z4 + 2.15 + 1.78 * Math.sin(a)]; }); for (const p of pts) b.box(g, p[0] - 0.2, p[0] + 0.2, h5, h5 + 0.16, p[1] - 0.2, p[1] + 0.2, { bottom: true, ti: 0.08 }); });
        b.blocks(g, -h5, h5, h5 + 0.1, 0.34, z5 - 0.5, z5 - 0.28, 0.45, 0.5);
      }
      b.sweep(up, true, cornice(z5 - 0.75, 0.75, 0.55));
      plate(b, x - h5, y - h5, x + h5, y + h5, z5 + 0.13);
      for (const g of F) { const d = h5 + 0.2; for (const [a, c] of [[-d, 0], [0, d]]) b.balustrade(g, a, c, d, z5 + 0.12, 0.95, 0.27); b.box(g, -0.2, 0.2, d - 0.2, d + 0.22, z5 + 0.1, z5 + 1.1, { back: true }); const p = at(g, d, d, 0); b.box(g, d - 0.24, d + 0.24, d - 0.24, d + 0.24, z5 + 0.1, z5 + 1.1, { back: true }); urn(b, p[0], p[1], z5 + 1.1, 0.95); }
      const h6 = B.r + 0.22; b.sweep(square(h6), true, [[0, z5 + 0.1], [0, B.sill - 0.35], [0.18, B.sill - 0.25], [0.18, B.sill - 0.05], [-0.1, B.sill]]); plate(b, x - h6, y - h6, x + h6, y + h6, B.sill);
      for (const g of F) { const p = at(g, h6 - 0.15, h6 - 0.15, 0); urn(b, p[0], p[1], B.sill, 0.95); }
    }),
    () => {
      const oct = (r: number): P2[] => Array.from({ length: 8 }, (_, i) => { const a = (i + 0.5) * Math.PI / 4, k = r / Math.cos(Math.PI / 8); return [x + k * Math.cos(a), y + k * Math.sin(a)]; });
      const zt = B.top - 0.75;
      white(b, () => { arcade8(b, x, y, B.r, B.sill, zt, 1.25, 0.5); b.sweep(oct(B.r), true, cornice(zt, 0.75, 0.5)); });
      b.with({ color: [120, 104, 62], mat: MAT.metal }, () => b.lathe(x, y, [[0.85, B.sill + 1.4], [0.72, B.sill + 1.7], [0.5, B.sill + 2.4], [0.3, B.sill + 2.75], [0.001, B.sill + 2.8]], 14, [1, 1], 0, true));
      const R = B.r + 0.48, dz = W.dome - B.top;
      b.with({ mat: MAT.slate, color: SHINGLE }, () => b.stack(x, y, 8, [[R, B.top], [R * 0.87, B.top + dz * 0.3], [R * 0.74, B.top + dz * 0.6], [R * 0.56, B.top + dz * 0.84], [L.r + 0.15, W.dome]]));
      white(b, () => {
        b.stack(x, y, 8, [[L.r + 0.3, W.dome - 0.25], [L.r + 0.3, W.dome + 0.2], [L.r, W.dome + 0.25]]);
        arcade8(b, x, y, L.r, W.dome + 0.2, L.top - 0.85, 0.42, 0.22);
        b.stack(x, y, 8, [[L.r, L.top - 0.85], [L.r + 0.3, L.top - 0.6], [L.r + 0.34, L.top - 0.42], [L.r * 0.95, L.top - 0.3], [L.r * 0.75, L.top + 0.35], [L.r * 0.42, L.top + 0.85], [L.r * 0.42, L.top + 1.3], [L.r * 0.3, L.top + 1.4], [L.r * 0.16, W.spire - 3.2], [L.r * 0.3, W.spire - 3.1], [L.r * 0.3, W.spire - 2.9], [0.05, W.spire - 2.8]]);
      });
      vane(b, x, y, W.spire - 2.9, W.spire, 0.36);
    },
  ];
}
function roofs(b: Builder, h0: number, z0: number, h1: number, z1: number): void {
  const [x, y] = W.axis; for (const a of [0, 90, 180, 270]) { const g = face(a, x, y); roof(b, at(g, -h0, h0, z0), at(g, h0, h0, z0), at(g, h1, h1, z1), at(g, -h1, h1, z1)); }
}

/** An arcade between the hall and a wing: three arches through it, under a low gable. */
function arcade(b: Builder, q: (typeof INDEPENDENCE.arcades)[number]): void {
  const [x0, x1] = q.x, [y0, y1] = q.y, n = 3, p = (x1 - x0) / n, ym = (y0 + y1) / 2;   // # heuristic: the count of arches
  const ops = (m: (x: number) => number): Opening[] => Array.from({ length: n }, (_, i) => ({ c: m(x0 + (i + 0.5) * p), w: 2.35, z0: 0.02, z1: 3.1, rise: 1.17, depth: 0.42, fill: 'open' as const }));
  b.with({ mat: MAT.brick, color: BRICK }, () => {
    b.wall(face(0), -y0, x0, x1, 0, q.eave, ops(x => x)); b.wall(face(180), y1, -x1, -x0, 0, q.eave, ops(x => -x));
    b.with({ ao: 0.55 }, () => { b.wall(face(180), y0 + 0.42, -x1, -x0, 0, q.eave, ops(x => -x).map(o => ({ ...o, depth: 0.001 }))); b.wall(face(0), -(y1 - 0.42), x0, x1, 0, q.eave, ops(x => x).map(o => ({ ...o, depth: 0.001 }))); });
    b.rect(face(0), x0, x1, -y0, -2.5, 0); b.rect(face(180), -x1, -x0, y1, -2.5, 0);
  });
  b.with({ color: [170, 120, 98], ao: 0.7 }, () => plate(b, x0, y0, x1, y1, 0.03));
  b.with({ ao: 0.5, color: WHITE }, () => plate(b, x0, y0, x1, y1, q.eave - 0.5, true));
  b.with({ color: MARBLE }, () => { for (const [f, d, k] of [[face(0), -y0, 1], [face(180), y1, -1]] as [Face, number, number][]) for (let i = 0; i < n; i++) { const c = k * (x0 + (i + 0.5) * p); b.extrude(f, [[c - 0.13, 4.24], [c + 0.13, 4.24], [c + 0.2, 4.7], [c - 0.2, 4.7]], d, d + 0.08); for (const e of [-1, 1]) b.box(f, c + e * 1.36 - 0.19, c + e * 1.36 + 0.19, d - 0.3, d + 0.07, 3.0, 3.2, { bottom: true }); } });
  eaves(b, [[x0, y0], [x1, y0]], false, q.eave, 0.45, 0.35); eaves(b, [[x1, y1], [x0, y1]], false, q.eave, 0.45, 0.35);
  roof(b, [x0, y0 - 0.35, q.eave], [x1, y0 - 0.35, q.eave], [x1, ym, q.ridge], [x0, ym, q.ridge]); roof(b, [x1, y1 + 0.35, q.eave], [x0, y1 + 0.35, q.eave], [x0, ym, q.ridge], [x1, ym, q.ridge]);
}
/** A hipped roof over a rectangle (its eaves' edge), its ridge from r0 to r1 along x. */
function hip(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, top: number, r0: number, r1: number, m: number): void {
  roof(b, [x0, y0, z], [x1, y0, z], [r1, m, top], [r0, m, top]); roof(b, [x1, y1, z], [x0, y1, z], [r0, m, top], [r1, m, top]);
  roof(b, [x1, y0, z], [x1, y1, z], [r1, m, top]); roof(b, [x0, y1, z], [x0, y0, z], [r0, m, top]);
}
/** One of the two storeyed wings. */
function wing(b: Builder, q: (typeof INDEPENDENCE.wings)[number]): void {
  const [x0, y0, x1, y1] = q.at, e = 0.45;
  for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) {   // # heuristic: five bays to the street and the yard, two on the ends
    const long = f.dx === 0, n = long ? 5 : 2, p = (s1 - s0) / n, lo: Opening[] = [], up: Opening[] = [];
    for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * p; up.push(sashWindow(b, f, d, c, 1.0, 3.95, 5.4, { lights: 4, bars: 3, key: false })); lo.push(...(long && i === 2 ? door(b, f, d, c, 1.15, 2.4) : [sashWindow(b, f, d, c, 1.1, 1.0, 2.85, { lights: 4, bars: 4, key: true })])); }
    b.with({ mat: MAT.brick, color: BRICK }, () => { b.wall(f, d, s0, s1, 0, 3.45, lo); b.with({ ledge: [q.eave - 0.4, e] }, () => b.wall(f, d, s0, s1, 3.45, q.eave, up)); b.rect(f, s0, s1, d, -2.5, 0); });
  }
  b.with({ mat: MAT.brick, color: BRICK }, () => b.sweep([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, string(3.4, 0.2, 0.06)));
  eaves(b, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, q.eave, 0.5, e);
  const k = (y1 - y0) / 2 + e; hip(b, x0 - e, y0 - e, x1 + e, y1 + e, q.eave, q.ridge, x0 - e + k * 0.85, x1 + e - k * 0.85, (y0 + y1) / 2);
}

type Court = (typeof INDEPENDENCE.courts)[number];
/** Congress Hall or Old City Hall: brick, five bays with a pedimented centre to the street, a bay in three sides at the rear. */
function court(b: Builder, q: Court): void {
  const [x0, y0, x1, y1] = q.at, [cx, cy] = q.cupola, z = q.eave, e = 0.55, hw = 4.7, pj = 0.22, bw = 4.75, bd = 2.5, belt = 6.7, [r0, r1] = q.ridge_y, k = (q.ridge - z) / ((x1 - x0) / 2 + e);
  const ring: P2[] = [[x0, y0], [cx - bw, y0], [cx - bw + 2.6, y0 - bd], [cx + bw - 2.6, y0 - bd], [cx + bw, y0], [x1, y0], [x1, y1], [cx + hw, y1], [cx + hw, y1 + pj], [cx - hw, y1 + pj], [cx - hw, y1], [x0, y1]];
  const bays: number[] = [1, 1, 1, 1, 1, q.side, 1, 0, 3, 0, 1, q.side];
  ring.forEach((p, i) => {
    const { f, l } = run(p, ring[(i + 1) % ring.length]), n = bays[i], w = l / Math.max(n, 1), lo: Opening[] = [], up: Opening[] = [], front = i === 8;
    for (let j = 0; j < n; j++) {
      const c = (j + 0.5) * w;
      up.push(front && j === 1 ? sashWindow(b, f, 0, c, 1.6, 7.7, 10.55, { lights: 4, bars: 6, key: true }) : sashWindow(b, f, 0, c, 1.42, 8.1, 10.55, { key: true }));
      if (front && j === 1) lo.push(...door(b, f, 0, c, 1.8, 3.6, 0.9)); else lo.push(sashWindow(b, f, 0, c, 1.42, 2.3, 4.55, { lights: 4, bars: 5, rise: 0.71, key: true, blocks: true }));
    }
    b.with({ mat: MAT.brick, color: BRICK }, () => { b.wall(f, 0, 0, l, 0, belt, lo); b.with({ ledge: [z - 0.6, e] }, () => b.wall(f, 0, 0, l, belt, z, up)); b.rect(f, 0, l, 0, -2.5, 0); });
  });
  b.with({ color: MARBLE }, () => { b.sweep(ring, true, [[0, belt - 0.02], [0.07, belt], [0.07, belt + 0.3], [0, belt + 0.32]]); b.sweep(ring, true, [[0.08, -2.5], [0.08, 0.75], [0, 0.85]]); });
  // the steps up to the door, and the iron balcony over it
  const N = face(180), dn = y1 + pj;
  b.with({ color: MARBLE }, () => { for (let i = 0; i < 4; i++) b.box(N, -cx - 1.8 - i * 0.2, -cx + 1.8 + i * 0.2, dn - 0.1, dn + 1.0 + i * 0.32, -1.6, 0.55 - i * 0.18); });
  if (q.name === 'Congress Hall') white(b, () => { b.box(N, -cx - 1.5, -cx + 1.5, dn, dn + 0.95, 7.3, 7.5, { bottom: true }); b.balustrade(N, -cx - 1.5, -cx + 1.5, dn + 0.9, 7.5, 1.0, 0.2); });
  eaves(b, ring, true, z, 0.95, e);
  // the roof: hipped, with the pediment's gable run back into it, a small one at the rear, and the bay's own
  const a = x0 - e, c = x1 + e, s = y0 - e, t = y1 + e;
  roof(b, [c, s, z], [c, t, z], [cx, r1, q.ridge], [cx, r0, q.ridge]); roof(b, [a, t, z], [a, s, z], [cx, r0, q.ridge], [cx, r1, q.ridge]);
  roof(b, [c, t, z], [a, t, z], [cx, r1, q.ridge]); roof(b, [a, s, z], [c, s, z], [cx, r0, q.ridge]);
  const g = q.gable, w = hw + e, yf = dn + e, back = t - (g - z) / ((q.ridge - z) / (t - r1));
  roof(b, [cx + w, t, z + 0.03], [cx + w, yf, z + 0.03], [cx, yf, g + 0.03], [cx, back, g + 0.03]); roof(b, [cx - w, yf, z + 0.03], [cx - w, t, z + 0.03], [cx, back, g + 0.03], [cx, yf, g + 0.03]);
  b.with({ mat: MAT.brick, color: BRICK, ao: 0.85 }, () => b.poly([at(N, -cx - w + 0.6, dn + 0.02, z), at(N, -cx + w - 0.6, dn + 0.02, z), at(N, -cx, dn + 0.02, g - 0.3)]));
  white(b, () => {
    b.band(N, [[-cx - w + 1.1, z], [-cx, g - 0.52], [-cx + w - 1.1, z]], [[-cx - w, z], [-cx, g + 0.02], [-cx + w, z]], dn, yf);
    const o: Opening = { c: -cx, w: 1.5, z0: z + 0.22, z1: z + 0.22, rise: 0.75 }; b.band(N, arcPoints(o), arcPoints(o, 10, 0.16), dn, dn + 0.12); b.box(N, -cx - 1.0, -cx + 1.0, dn, dn + 0.16, z + 0.06, z + 0.22, { bottom: true });
    b.with({ mat: MAT.pane, color: [0, 32, 100] }, () => { const p = arcPoints(o); for (let i = 0; i + 1 < p.length; i++) b.poly([at(N, -cx, dn + 0.04, z + 0.22), at(N, p[i + 1][0], dn + 0.04, p[i + 1][1]), at(N, p[i][0], dn + 0.04, p[i][1])], [[i * 0.6 + 0.3, 0.3], [(i + 1) * 0.6, 0.4], [i * 0.6, 0.4]]); });
  });
  const rz = 15.2, rw = 1.7, ry = s + 0.4;   // the rear gable
  roof(b, [cx + rw, ry, 14.2], [cx + rw, r0 + 1, 14.2], [cx, r0 + 1, rz], [cx, ry, rz]); roof(b, [cx - rw, r0 + 1, 14.2], [cx - rw, ry, 14.2], [cx, ry, rz], [cx, r0 + 1, rz]);
  b.with({ mat: MAT.brick, color: BRICK }, () => b.poly([[cx - rw + 0.2, ry + 0.25, z], [cx + rw - 0.2, ry + 0.25, z], [cx + rw - 0.2, ry + 0.25, 14.25], [cx, ry + 0.25, rz - 0.05], [cx - rw + 0.2, ry + 0.25, 14.25]]));
  const o = ring.slice(1, 5).map(([x, y], i): P2 => [x + [-0.25, -0.2, 0.2, 0.25][i] * 2, y - (i === 0 || i === 3 ? 0 : e)]);
  roof(b, [o[0][0], o[0][1], z], [o[1][0], o[1][1], z], [cx, y0, z + 1.2]); roof(b, [o[1][0], o[1][1], z], [o[2][0], o[2][1], z], [cx, y0, z + 1.2]); roof(b, [o[2][0], o[2][1], z], [o[3][0], o[3][1], z], [cx, y0, z + 1.2]);
  void k;
  for (const [side, y] of q.chimneys) { const m = side > 0 ? x1 - 0.75 : x0 + 0.75; chimney(b, m - 0.55, y - 0.95, m + 0.55, y + 0.95, z - 0.4, 15.9); }
  // the cupola: eight open arches on an octagonal base under a bell-shaped roof
  const oct = (r: number): P2[] => Array.from({ length: 8 }, (_, i) => { const a1 = (i + 0.5) * Math.PI / 4, m = r / Math.cos(Math.PI / 8); return [cx + m * Math.cos(a1), cy + m * Math.sin(a1)]; });
  white(b, () => {
    b.stack(cx, cy, 8, [[K.r + 0.15, 14.5], [K.r + 0.15, K.sill - 0.3], [K.r + 0.3, K.sill - 0.2], [K.r + 0.3, K.sill], [0.001, K.sill + 0.02]]);
    arcade8(b, cx, cy, K.r, K.sill, K.top - 0.55, 0.85, 0.35); b.sweep(oct(K.r), true, cornice(K.top - 0.55, 0.55, 0.38));
  });
  b.with({ mat: MAT.copper, color: [176, 190, 178] }, () => b.stack(cx, cy, 8, [[K.r + 0.36, K.top], [K.r * 0.95, K.top + 0.35], [K.r * 0.72, K.top + 0.85], [K.r * 0.36, K.dome - 0.35], [0.16, K.dome]]));
  vane(b, cx, cy, K.dome - 0.1, K.dome + 1.9, 0.24);
}

/** The hall's, tower's, wings', and arcades' boxes: the page's model (page.ts). */
export function hallBoxes(): number[][] {
  const out: number[][] = [], m = 0.35, [x, y] = W.axis, sq = (h: number, z: number, z0?: number) => out.push(z0 === undefined ? [x - h, y - h, x + h, y + h, z] : [x - h, y - h, x + h, y + h, z, z0]);
  const [x0, y0, x1, y1] = H.at;
  out.push([x0 + m, y0 + m, x1 - m, y1 - m, H.eave - 0.5], [x0 + m, H.deck.y[0], x1 - m, H.deck.y[1], H.deck.z - 0.2]);
  sq(W.brick[0] - m, W.brick[1] - 0.4); sq(W.second[0] - m, W.second[1] - 0.3); sq(W.third[0] - m, W.third[1] - 0.3); sq(W.clock[0] - m, W.clock[1] - 0.2); sq(1.7, W.dome - 0.6, W.belfry.top - 1.2); sq(0.6, W.lantern.top, W.dome);
  for (const [a, c] of [[x0, x0 + H.chimney.deep], [x1 - H.chimney.deep, x1]]) out.push([a + 0.2, H.chimney.y[0] + 0.2, c - 0.2, H.chimney.y[1] - 0.2, H.chimney.top - 0.3]);
  for (const q of INDEPENDENCE.wings) out.push([q.at[0] + m, q.at[1] + m, q.at[2] - m, q.at[3] - m, q.eave - 0.3]);
  for (const q of INDEPENDENCE.arcades) out.push([q.x[0], q.y[0] + 0.5, q.x[1], q.y[1] - 0.5, q.eave - 0.2, 4.4]);
  return out;
}
function boxes(): number[][] {
  const out = hallBoxes(), m = 0.35;
  for (const q of INDEPENDENCE.courts) { const [a, c, d, e] = q.at, [u, v] = q.cupola; out.push([a + m, c + m, d - m, e - m, q.foot + q.eave - 0.5], [a + 4.5, q.ridge_y[0], d - 4.5, q.ridge_y[1], q.foot + 14.2], [u - 1.3, v - 1.3, u + 1.3, v + 1.3, q.foot + K.dome - 0.7]); }
  return out;
}

/** The hall, its tower, the wings, and the arcades, without the two courthouses. */
export function hallSteps(b: Builder): (() => void)[] {
  b.color = WHITE;
  return [...hall(b), ...tower(b), () => { INDEPENDENCE.wings.forEach(q => wing(b, q)); INDEPENDENCE.arcades.forEach(q => arcade(b, q)); }];
}

export const INDEPENDENCE_NEAR: NearModel = {
  id: 'independence-hall', place: spec.place, square: [-44, -19, 43, 9], reach: 70, height: 52, near: 2600, make: 5000, stands: [0, 14],
  roofs: 'independence-hall',
  under: INDEPENDENCE.courts.map(q => [q.cupola[0], q.cupola[1] - 4, 11.4, q.at[0] + 0.3, q.at[1] + 0.3, q.at[2] - 0.3, q.at[3] - 0.3]),
  steps: b => [...hallSteps(b), ...INDEPENDENCE.courts.map(q => () => { b.foot = q.foot; court(b, q); b.foot = 0; })],
  boxes,
};
