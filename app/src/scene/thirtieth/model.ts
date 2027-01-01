/**
 * 30th Street Station in detail (detail/near.ts): its measured plan, roofs, parapets, courts, and columns (thirtieth.json,
 * written by tools/make_near_models.py from the 2024 LiDAR) dressed by rule with the order read from photographs: the
 * window bays between flat piers, the entablature, the attic's grilles, and the light courts. The dressing is illustrative
 * detail (DESIGN.md 2 rule 8; docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './thirtieth.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { cornice, entablature, mass, parapet, plate, plateWith, run, sash, sides, string } from '../detail/order';

export const THIRTIETH = spec;
const { hall: H, portico: P, wings: W, shed: D } = spec;

const STONE: RGB = [226, 214, 191], GRANITE: RGB = [178, 160, 148], BRICK: RGB = [205, 188, 158];
const ROOF: RGB = [170, 157, 142], WHITE: RGB = [212, 212, 208], GREY: RGB = [138, 133, 128], TAR: RGB = [88, 84, 80], BROWN: RGB = [120, 107, 94], PLANT: RGB = [176, 178, 178];

// Rule, from photographs (# heuristic): the walls stand behind the cornices' measured edges by this much; the window bays
const BACK = 0.75, WALL = W.x - BACK;
const BAY = { n: 6, w: 4.3, z0: 1.4, z1: 17.6 }, END = { w: 5.6, z0: 6.2 };

/** A tall bay: a recess in the wall with a metal window of several storeys behind it. */
function bay(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, o: { lights: number; storeys: number; spandrel?: number; bars?: number; depth?: number }): Opening {
  const e = o.depth ?? 0.75;
  b.with({ ao: 0.8 }, () => sash(b, f, d - e, c - w / 2, c + w / 2, z0, z1, o));
  b.box(f, c - w / 2, c + w / 2, d - e, d + 0.12, z0 - 0.35, z0, { bottom: true });
  return { c, w, z0, z1, depth: e, fill: 'open' };
}
/** A stone door case at the foot of a bay. */
function doorcase(b: Builder, f: Face, d: number, c: number, w: number, h: number): void {
  for (const e of [-1, 1]) b.box(f, c + e * (w / 2 + 0.3) - 0.3, c + e * (w / 2 + 0.3) + 0.3, d - 0.9, d + 0.22, 0, h);
  b.box(f, c - w / 2 - 0.7, c + w / 2 + 0.7, d - 0.9, d + 0.3, h, h + 0.75, { bottom: true });
  b.box(f, c - w / 2 - 0.85, c + w / 2 + 0.85, d - 0.9, d + 0.55, h + 0.75, h + 1.05, { bottom: true });
  b.with({ ao: 0.6 }, () => sash(b, f, d - 0.6, c - w / 2, c + w / 2, 0, h, { lights: 4, bars: 1 }));
}
/** The wings' crowning courses along an outside path: a fine moulding, the frieze, and a dentilled cornice. */
function wingCornice(b: Builder, path: P2[]): void {
  b.sweep(path, false, string(18.35, 0.42, 0.2));
  b.sweep(path, false, cornice(W.deck - 1.5, 1.5, BACK));
}
const dentils = (b: Builder, f: Face, s0: number, s1: number, d: number) => b.blocks(f, s0, s1, d, 0.3, W.deck - 1.3, W.deck - 0.86, 0.62, 0.55);

/** One of the two office wings. `g` is -1 for the south one and 1 for the north; `t` below is the distance out from the hall. */
function wing(b: Builder, g: -1 | 1): (() => void)[] {
  const S = g < 0 ? W.south : W.north, top = W.attic[1], t0 = H.y, tb = S.back, te = S.end - BACK, tp = S.pavilion_y;
  const box = (x0: number, a: number, x1: number, c: number): [number, number, number, number] => (g < 0 ? [x0, -c, x1, -a] : [x0, a, x1, c]);
  const ledge: [number, number] = [W.deck - 0.8, BACK];
  /** A wall between two points (x, t) with its outside toward `out`. */
  const wall = (x0: number, a: number, x1: number, c: number, out: (x: number, t: number) => boolean) => {
    const p: P2 = [x0, g * a], q: P2 = [x1, g * c], r = run(p, q), m = at(r.f, r.l / 2, 1, 0);
    return out(m[0], g * m[1]) ? r : run(q, p);
  };
  return [
    () => {   // the long sides
      for (const e of [-1, 1] as const) {
        const f = face(e > 0 ? 90 : 270), k = e * g, s = (t: number) => k * t, span = (a: number, c: number): [number, number] => (k > 0 ? [a, c] : [-c, -a]);
        const first = t0 + 2.2, pitch = (tp - 1.6 - first) / BAY.n, ops: Opening[] = [];
        for (let i = 0; i < BAY.n; i++) {
          const c = s(first + (i + 0.5) * pitch);
          ops.push(bay(b, f, WALL, c, BAY.w, BAY.z0, BAY.z1, { lights: 4, storeys: 4, spandrel: 0.3, bars: 1 }));
          if (g > 0 && i % 2 === 0) doorcase(b, f, WALL, c, 2.3, 3.4);
          // the piers' flat face, a hand's breadth proud, with a plain cap
          if (i) b.box(f, s(first + i * pitch) - 0.62, s(first + i * pitch) + 0.62, WALL, WALL + 0.14, 1.1, 18.35);
        }
        const c = s((tp + S.end) / 2);
        ops.push(bay(b, f, WALL, c, END.w, END.z0, BAY.z1, { lights: 5, storeys: 3, spandrel: 0.24, bars: 1 }));
        doorcase(b, f, WALL, c, 3.0, 4.2);
        const [a0, a1] = span(t0, te);
        b.with({ mat: MAT.ashlar, ledge }, () => b.wall(f, WALL, a0, a1, -2, W.deck, ops));
        b.with({ color: GRANITE }, () => { let p = a0; for (const o of [...ops].sort((x, y) => x.c - y.c)) { b.box(f, p, o.c - o.w / 2, WALL, WALL + 0.16, -2, 1.1); p = o.c + o.w / 2; } b.box(f, p, a1, WALL, WALL + 0.16, -2, 1.1); });
        dentils(b, f, a0, a1, WALL);
      }
    },
    () => {   // the ends of the corner pavilions, and the courses round them
      const f = face(g < 0 ? 0 : 180), m = (x: number) => (g < 0 ? x : -x);
      for (const [x0, x1] of S.pavilion) {
        const a = Math.min(m(Math.max(x0, -WALL)), m(Math.min(x1, WALL))), c = Math.max(m(Math.max(x0, -WALL)), m(Math.min(x1, WALL))), mid = (a + c) / 2, low = g < 0 ? -2 : 11;
        const o = g < 0 ? bay(b, f, te, mid, END.w, END.z0, BAY.z1, { lights: 5, storeys: 3, spandrel: 0.24, bars: 1 }) : bay(b, f, te, mid, END.w, 13.2, BAY.z1, { lights: 5, storeys: 1, bars: 1 });
        b.with({ mat: MAT.ashlar, ledge }, () => b.wall(f, te, a, c, low, W.deck, [o]));
        if (g < 0) { doorcase(b, f, te, mid, 3.0, 4.2); b.with({ color: GRANITE }, () => { b.box(f, a, mid - END.w / 2, te, te + 0.16, -2, 1.1); b.box(f, mid + END.w / 2, c, te, te + 0.16, -2, 1.1); }); }
        dentils(b, f, a, c, te);
        // the pavilion's inner side, over the lower roof beside it
        const xi = Math.abs(x0) < Math.abs(x1) ? x0 : x1, q = wall(xi, tb, xi, te, x => Math.abs(x) < Math.abs(xi));
        b.with({ mat: MAT.ashlar, ledge }, () => b.rect(q.f, 0, q.l, 0, 10.5, W.deck));
        const out = Math.sign(x0 + x1) * WALL, pts: P2[] = [[out, g * t0], [out, g * te], [xi, g * te], [xi, g * tb]];
        wingCornice(b, Math.sign(out) * g > 0 ? pts : pts.reverse());
        // its attic, a ring of parapet, and its roof
        const r = box(Math.max(x0, -W.attic[0]), tp, Math.min(x1, W.attic[0]), S.end - 1);
        b.with({ mat: MAT.ashlar }, () => parapet(b, ...r, W.deck, top, 1, 0.12, [], S.pavilion_roof));
        b.with({ mat: MAT.roof, color: g < 0 ? WHITE : GREY }, () => plate(b, r[0] + 1, r[1] + 1, r[2] - 1, r[3] - 1, S.pavilion_roof));
      }
      // the ledge between the walls' cornice and the attic behind it
      b.with({ color: [200, 190, 170] }, () => { for (const [x0, x1] of S.pavilion) plate(b, ...box(Math.max(x0, -WALL), tb, Math.min(x1, WALL), te), W.deck + 0.02); });
    },
    () => {   // the attic along the sides and across the end, the deck, and what stands on it
      for (const e of [-1, 1]) {
        const x = W.attic[0], q = box(e > 0 ? x - 1 : -x, t0, e > 0 ? x : -x + 1, tp);
        b.with({ mat: MAT.ashlar }, () => { for (const r of sides(...q)) if (Math.abs(r.f.dy) < 0.5) b.rect(r.f, r.s0, r.s1, r.d, W.deck, top - 0.3); });
        mass(b, q[0] - 0.12, q[1], q[2] + 0.12, q[3], top - 0.3, top, { bottom: true });
      }
      const xs = [S.pavilion[0][1], S.pavilion[1][0]], n = 13, f = face(g < 0 ? 0 : 180), end = g < 0 ? top : W.north.back_top;
      const [a, c] = g < 0 ? xs : [-xs[1], -xs[0]], low = g < 0 ? W.screen.roof : D.roof, p = (c - a) / n;
      b.with({ mat: MAT.ashlar, ledge }, () => b.wall(f, tb, a, c, low - 0.5, W.deck, Array.from({ length: n }, (_, i) => bay(b, f, tb, a + (i + 0.5) * p, 2.9, low + 1.6, 19.2, { lights: 3, storeys: 2, spandrel: 0.22, bars: 1, depth: 0.5 }))));
      const y1 = g * (tb - 1), q = box(xs[0], tb - 2, xs[1], tb - 1);
      b.with({ mat: MAT.ashlar }, () => { b.rect(f, a, c, Math.abs(y1), W.deck, end - 0.3); b.rect(face(g < 0 ? 180 : 0), -c, -a, -(tb - 2), W.deck, end - 0.3); });
      mass(b, q[0], q[1] - 0.12, q[2], q[3] + 0.12, end - 0.3, end, { bottom: true });
      b.sweep(g < 0 ? [[xs[0], -tb], [xs[1], -tb]] : [[xs[1], tb], [xs[0], tb]], false, cornice(W.deck - 1.0, 1.0, 0.45));
      const holes = S.court.holes.map(h => box(h[0], h[1], h[2], h[3]));
      b.with({ mat: MAT.roof, color: g < 0 ? WHITE : GREY }, () => {
        const r = box(-WALL, t0, WALL, tb); plateWith(b, r[0], r[1], r[2], r[3], W.deck, holes);
      });
      for (const [x0, a0, x1, a1] of S.blocks) {
        const r = box(Math.max(x0, -W.attic[0] + 1), a0, Math.min(x1, W.attic[0] - 1), a1);
        b.with({ mat: MAT.ashlar, ao: 0.92 }, () => mass(b, ...r, W.deck, top, { top: false }));
        b.with({ mat: MAT.roof, color: TAR }, () => plate(b, ...r, top - 0.02));
      }
      for (const [x0, a0, x1, a1, z] of S.plant) b.with({ mat: MAT.louver, color: PLANT }, () => mass(b, ...box(x0, a0, x1, a1), W.deck, z));
    },
    () => {   // the light court: brick walls with rows of small windows, and its floor
      const [A, B] = S.court.holes, z = S.court.z, inside = (x: number, t: number) => (x > A[0] && x < A[2] && t < A[3]) || (x > B[0] && x < B[2] && t < B[3]);
      const lines = [[A[0], t0, A[0], A[3]], [A[0], A[3], B[0], A[3]], [B[0], B[1], B[0], B[3]], [B[0], B[3], B[2], B[3]], [B[2], B[3], B[2], B[1]], [B[2], A[3], A[2], A[3]], [A[2], A[3], A[2], t0]];
      for (const [x0, a, x1, c] of lines) {
        const r = wall(x0, a, x1, c, inside), n = Math.max(1, Math.round(r.l / 3.2)), p = r.l / n, h = (W.deck - z) / 3;
        for (let k = 0; k < 3; k++) b.with({ mat: MAT.brick, color: BRICK, ao: 0.62 + 0.13 * k }, () => b.wall(r.f, 0, 0, r.l, z + k * h, z + (k + 1) * h,
          Array.from({ length: n }, (_, i) => ({ c: (i + 0.5) * p, w: 1.35, z0: z + k * h + 1.2, z1: z + k * h + 3.4, depth: 0.25 }))));
        b.with({ color: [214, 204, 184] }, () => b.box(r.f, -0.2, r.l + 0.2, -0.45, 0.08, W.deck - 0.1, W.deck + 0.5, { back: true, bottom: true }));
      }
      b.with({ mat: MAT.roof, color: TAR, ao: 0.72 }, () => { for (const h of S.court.holes) plate(b, ...box(h[0], h[1], h[2], h[3]), z); });
      const low = (S.court as { low?: number[] }).low;
      if (low) { b.with({ ao: 0.75, mat: MAT.brick, color: BRICK }, () => mass(b, ...box(low[0], low[1], low[2], low[3]), z, low[4], { top: false })); b.with({ ao: 0.8, mat: MAT.roof, color: GREY }, () => plate(b, ...box(low[0], low[1], low[2], low[3]), low[4])); }
    },
  ];
}

/** The low screen along Market Street between the corner pavilions, and the roof behind it. */
function screen(b: Builder): void {
  const q = W.screen, f = face(0), d = q.y[1] - 0.5, n = 13, p = 2 * q.x / n;   // # heuristic: the count of windows, from an oblique photograph
  b.with({ mat: MAT.ashlar, ledge: [16.2, 0.5] }, () => b.wall(f, d, -q.x, q.x, -2, q.top - 0.3, Array.from({ length: n }, (_, i) => bay(b, f, d, -q.x + (i + 0.5) * p, 2.7, 1.6, 14.2, { lights: 3, storeys: 4, spandrel: 0.12, bars: 1 }))));
  for (let i = 1; i < n; i++) b.box(f, -q.x + i * p - 0.75, -q.x + i * p + 0.75, d, d + 0.14, 1.1, 14.9);
  b.with({ color: GRANITE }, () => b.box(f, -q.x, q.x, d, d + 0.05, -2, 1.1));
  b.sweep([[-q.x, -d], [q.x, -d]], false, entablature(14.9, 17.2, 0.5));
  b.rect(face(180), -q.x, q.x, -q.y[0], q.roof, q.top - 0.3);
  mass(b, -q.x, -d - 0.1, q.x, -q.y[0] + 0.1, q.top - 0.3, q.top, { bottom: true });
  b.with({ mat: MAT.roof, color: WHITE }, () => plate(b, -q.x, -q.y[0], q.x, -W.south.back, q.roof));
}

/** The main hall between its porticos: the tall windows over the courts, the entablature, the attic, and the roof. */
function hall(b: Builder): (() => void)[] {
  const [c0, c1] = H.cornice, out = (H.ledge[0] - H.x + H.ledge[1] - H.y) / 2, ring: P2[] = [[-H.x, -H.y], [H.x, -H.y], [H.x, H.y], [-H.x, H.y]];
  return [
    () => {
      const n = 11, p = 2 * P.back / n;   // the Register nomination: eleven bays on a side
      for (const f of [face(0), face(180)]) {
        const ops: Opening[] = [], grilles: Opening[] = [];
        for (let i = 0; i < n; i++) {
          const c = -P.back + (i + 0.5) * p;
          grilles.push({ c, w: 3.5, z0: 29.7, z1: 32.9, depth: 0.45, fill: 'louver' });
          if (i > 0 && i < n - 1) ops.push(bay(b, f, H.y, c, 5.5, 9.0, 20.6, { lights: 5, storeys: 4, bars: 1, depth: 0.9 }));
          for (const e of [-1, 1]) b.box(f, c + e * 2.35 - 0.42, c + e * 2.35 + 0.42, H.y, H.y + 0.18, 29.1, 33.6);
          if (i) b.box(f, c - p / 2 - 1.1, c - p / 2 + 1.1, H.y, H.y + 0.2, 7.0, P.top);
        }
        b.with({ mat: MAT.ashlar, ledge: [c0, out] }, () => b.wall(f, H.y, -P.return.x, P.return.x, -2, P.top, ops));
        b.with({ mat: MAT.ashlar, ledge: [34.1, 0.35] }, () => b.wall(f, H.y, -H.x, H.x, c1, 34.1, grilles));
      }
      for (const f of [face(90), face(270)]) b.with({ mat: MAT.ashlar, ledge: [34.1, 0.35] }, () => b.rect(f, -H.y, H.y, H.x, c1, 34.1));
    },
    () => {
      b.sweep(ring, true, entablature(P.top, c1, out, 0.1));
      b.sweep(ring, true, [[0.55, c1 + 0.1], [0.55, 28.35], [0.3, 28.45], [0.3, 28.95], [0, 29.1]]);
      b.sweep(ring, true, [[0, 33.9], [0.12, 34.0], [0.3, 34.2], [0.3, 34.72], [0.12, H.parapet], [-0.85, H.parapet], [-0.85, H.roof]]);
      for (const q of sides(-H.x, -H.y, H.x, H.y)) b.blocks(q.f, q.s0, q.s1, q.d + 0.1, 0.42, c0 - 0.05, c0 + 0.55, 0.78, 0.55);
      const [gx0, gy0, gx1, gy1, gz] = H.grid, e = 0.85;
      b.with({ mat: MAT.roof, color: ROOF }, () => plateWith(b, -H.x + e, -H.y + e, H.x - e, H.y - e, H.roof, [[gx0, gy0, gx1, gy1]]));
      // the open grid at the north-east corner: a well with beams across it
      b.with({ ao: 0.6 }, () => { for (const q of sides(gx0, gy0, gx1, gy1)) b.poly([at(q.f, q.s1, q.d, gz), at(q.f, q.s0, q.d, gz), at(q.f, q.s0, q.d, H.roof), at(q.f, q.s1, q.d, H.roof)]); });
      b.with({ mat: MAT.roof, color: TAR, ao: 0.6 }, () => plate(b, gx0, gy0, gx1, gy1, gz));
      b.with({ color: [170, 176, 164] }, () => { for (let i = 1; i < 7; i++) { const x = gx0 + (gx1 - gx0) * i / 7; mass(b, x - 0.22, gy0, x + 0.22, gy1, H.roof - 1.0, H.roof - 0.1, { bottom: true }); } });
      for (const [x0, y0, x1, y1, z] of H.plant) b.with({ mat: MAT.louver, color: PLANT }, () => mass(b, x0, y0, x1, y1, H.roof, z));
      // the walkways on the roof, from the aerial photograph
      b.with({ color: [206, 200, 190] }, () => { for (const q of [[-30, -9.6, 57, -8.6], [56, -8.6, 57, 15], [-32.6, -7, -31.6, 12], [-46, 12.6, -31.6, 13.6]]) mass(b, q[0], q[1], q[2], q[3], H.roof, H.roof + 0.2); });
    },
  ];
}

/** A portico: six columns between solid corner piers, two at each side, and the bay behind them with its doors. */
function portico(b: Builder, side: 'east' | 'west'): void {
  const f = face(side === 'east' ? 90 : 270), k = side === 'east' ? 1 : -1, Q = P[side], [r0, r1] = [H.y - P.return.th, H.y], floor = 0.3, beam = 1.9, lid = P.top + 1.3;
  b.with({ color: GRANITE }, () => { b.box(f, -H.y - 0.5, H.y + 0.5, P.back, H.x + 0.5, -2, floor - 0.15); b.box(f, -H.y, H.y, P.back, H.x + 0.05, floor - 0.15, floor); });
  for (const e of [-1, 1]) {
    const p = e > 0 ? [P.pier.y, H.y] : [-H.y, -P.pier.y], q = e > 0 ? [r0, r1] : [-r1, -r0];
    b.with({ mat: MAT.ashlar, ledge: [H.cornice[0], 1.6] }, () => { b.box(f, p[0], p[1], P.pier.x, H.x, floor, P.top, { back: true, top: false }); b.box(f, q[0], q[1], P.back, P.return.x, floor, P.top, { top: false }); });
    b.box(f, p[0] - 0.12, p[1] + 0.12, P.pier.x - 0.12, H.x + 0.12, floor, 1.5, { back: true });
    b.box(f, p[0] - 0.14, p[1] + 0.14, P.pier.x - 0.14, H.x + 0.14, P.top - 0.7, P.top - 0.02, { back: true, bottom: true });
    for (const d of Q.side) b.column(f, e * (H.y - 0.95), d, floor, P.top, Q.r, 24);
  }
  for (const y of Q.front) b.column(f, k * y, Q.x, floor, P.top, Q.r, 24);
  // the underside: the beams over the columns, and the coffered lid between them
  b.with({ ao: 0.42 }, () => {
    const down = (s0: number, s1: number, d0: number, d1: number, z: number) => b.poly([at(f, s0, d0, z), at(f, s1, d0, z), at(f, s1, d1, z), at(f, s0, d1, z)]);
    down(-H.y, H.y, H.x - beam, H.x, P.top); down(-H.y, -H.y + beam, P.back, H.x - beam, P.top); down(H.y - beam, H.y, P.back, H.x - beam, P.top);
    down(-H.y + beam, H.y - beam, P.back, H.x - beam, lid);
    b.poly([at(f, H.y - beam, H.x - beam, P.top), at(f, -H.y + beam, H.x - beam, P.top), at(f, -H.y + beam, H.x - beam, lid), at(f, H.y - beam, H.x - beam, lid)]);
    for (const e of [-1, 1]) { const s = e * (H.y - beam), q = [at(f, s, P.back, P.top), at(f, s, H.x - beam, P.top), at(f, s, H.x - beam, lid), at(f, s, P.back, lid)]; b.poly(e > 0 ? q.reverse() : q); }
    for (let i = -2; i <= 3; i++) b.box(f, i * 5.8 - 2.9 - 0.45, i * 5.8 - 2.9 + 0.45, P.back, H.x - beam, P.top + 0.45, lid, { bottom: true, top: false });
  });
  // the wall behind: the Register nomination's five bays of windows and doors
  const ops: Opening[] = [], d = P.back;
  b.with({ ao: 0.66 }, () => {
    for (let i = -2; i <= 2; i++) {
      const c = i * 5.8;
      ops.push(bay(b, f, d, c, 3.9, 6.4, 20.0, { lights: 4, storeys: 5, bars: 1 }), { c: c, w: 3.9, z0: floor, z1: 4.6, fill: 'open', depth: 0.6 });
      b.with({ ao: 0.5 }, () => sash(b, f, d - 0.6, c - 1.95, c + 1.95, floor, 4.6, { lights: 6, bars: 1 }));
      b.box(f, c - 2.5, c + 2.5, d, d + 0.55, 4.6, 5.2, { bottom: true });
    }
    b.with({ mat: MAT.ashlar }, () => {
      b.wall(f, d, -r0, r0, floor, 5.4, ops.filter(o => o.z0 < 1)); b.wall(f, d, -r0, r0, 5.4, lid, ops.filter(o => o.z0 > 1));
    });
  });
}

/** The roof over the suburban platforms: its edge on piers, the glazed monitors, and its towers. */
function shed(b: Builder): void {
  const [x0, x1] = D.x, [y0, y1] = D.y, z = D.roof, N = D.north;
  b.with({ mat: MAT.roof, color: BROWN }, () => plate(b, x0 + 0.5, y0, x1 - 0.5, y1 - 0.5, z));
  const edge = (p: P2, q: P2) => {
    const r = run(p, q), n = Math.max(1, Math.round(r.l / 9.4));
    b.with({ mat: MAT.ashlar }, () => b.box(r.f, 0, r.l, -0.5, 0, z - 2.4, z + 0.35, { bottom: true, back: true }));
    b.with({ mat: MAT.dark, color: [70, 68, 66], ao: 0.5 }, () => b.rect(r.f, 0, r.l, -1.4, -15, z - 2.4));
    for (let i = 0; i <= n; i++) { const s = Math.min(r.l - 0.55, Math.max(0.55, r.l * i / n)); b.box(r.f, s - 0.55, s + 0.55, -1.4, -0.02, -15, z - 2.4, { top: false }); }
  };
  edge([x0, y0], [-W.x, y0]); edge([x1, W.north.end], [x1, y1]); edge([N.x, y1], [x0, y1]); edge([x0, y1], [x0, y0]);
  // the higher wall along the north side of its eastern half
  b.with({ mat: MAT.ashlar, ledge: [N.top - 0.4, 0.3] }, () => mass(b, N.x, y1 - 0.5, x1, N.y, -4, N.top - 0.3, { top: false }));
  mass(b, N.x, y1 - 0.7, x1 + 0.15, N.y + 0.2, N.top - 0.3, N.top, { bottom: true });
  for (const [a, c, e, g, t] of D.towers) {
    b.with({ mat: MAT.ashlar, ledge: [t - 0.4, 0.3] }, () => mass(b, a, c, e, g + 0.1, -4, t - 1, { top: false }));
    b.with({ mat: MAT.ashlar }, () => parapet(b, a, c, e, g + 0.1, t - 1, t, 0.6, 0.12)); b.with({ mat: MAT.roof, color: GREY }, () => plate(b, a + 0.6, c + 0.6, e - 0.6, g - 0.5, t - 0.9));
  }
  const [m0, m1] = D.monitor_x;
  for (const [a, c, t] of D.monitors) {   // sloped glass either side of a flat ridge
    const w = 1.1, zf = z + 0.35, zt = t - 0.25, n = Math.round((m1 - m0) / 1.5), code: RGB = [0, 32, 150];
    for (const e of [-1, 1]) {
      const y = e < 0 ? a : c, f = face(e < 0 ? 0 : 180), s = (x: number) => (e < 0 ? x : -x), l = Math.min(s(m0), s(m1)), r = Math.max(s(m0), s(m1)), dd = e < 0 ? -y : y;
      b.rect(f, l, r, dd + w, z, zf);
      b.with({ mat: MAT.sash, color: code }, () => b.poly([at(f, l, dd + w, zf), at(f, r, dd + w, zf), at(f, r - 1.2, dd - 0.2, zt), at(f, l + 1.2, dd - 0.2, zt)], [[0, 0], [n, 0], [n - 0.8, 1], [0.8, 1]]));
    }
    for (const e of [-1, 1]) {
      const f = face(e < 0 ? 270 : 90), d = e < 0 ? -m0 : m1, s0 = e < 0 ? -c - w : a - w, s1 = e < 0 ? -a + w : c + w;
      b.rect(f, s0, s1, d, z, zf);
      b.with({ mat: MAT.sash, color: code }, () => b.poly([at(f, s0, d, zf), at(f, s1, d, zf), at(f, s1 - w - 0.2, d - 1.2, zt), at(f, s0 + w + 0.2, d - 1.2, zt)], [[0, 0], [3, 0], [2, 1], [1, 1]]));
    }
    b.with({ color: [205, 184, 148] }, () => mass(b, m0 + 1.0, a, m1 - 1.0, c, zt - 0.05, t, { bottom: true }));
  }
}

function boxes(): number[][] {
  const m = 1, out: number[][] = [[-P.back + m, -H.y + m, P.back - m, H.y - m, H.roof - 0.6]];
  for (const e of [-1, 1]) {
    const x = (a: number, c: number) => (e > 0 ? [a, c] : [-c, -a]);
    const [a, c] = x(P.back - 2, H.x - 0.6); out.push([a, -H.y + 0.6, c, H.y - 0.6, H.roof - 0.6, P.top + 1.6]);
    for (const g of [-1, 1]) { const [p, q] = x(P.pier.x + 0.4, H.x - 0.4); out.push([p, g > 0 ? P.pier.y + 0.4 : -H.y + 0.4, q, g > 0 ? H.y - 0.4 : -P.pier.y - 0.4, P.top]); }
  }
  for (const g of [-1, 1]) {
    const S = g < 0 ? W.south : W.north, B = S.court.holes[1], y = (a: number, c: number) => (g > 0 ? [a, c] : [-c, -a]);
    const [a, c] = y(S.court.holes[0][3] + 0.3, S.pavilion_y), [p, q] = y(B[3] + 0.3, S.back - 1), [v, w] = y(S.pavilion_y, S.end - 2);
    out.push([-WALL + m, a, B[0] - 0.3, c, W.deck - 0.4], [B[2] + 0.3, a, WALL - m, c, W.deck - 0.4], [B[0] - 1, p, B[2] + 1, q, W.deck - 0.4]);
    for (const [x0, x1] of S.pavilion) out.push([x0 + 1.8, v, x1 - 1.8, w, W.deck - 0.4]);
  }
  out.push([D.x[0] + m, D.y[0] + 3, D.x[1] - m, D.y[1] - m, D.roof - 0.6]);
  return out;
}

export const THIRTIETH_NEAR: NearModel = {
  id: 'thirtieth-street', place: spec.place, square: [-145, -80, 76, 122], reach: 185, height: 40, near: 3600, make: 6500, stands: [0, 0],
  steps: b => { b.color = STONE; return [...hall(b), () => portico(b, 'east'), () => portico(b, 'west'), ...wing(b, -1), ...wing(b, 1), () => { screen(b); shed(b); }]; }, boxes,
};
