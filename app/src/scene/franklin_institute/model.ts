/**
 * The Franklin Institute in detail (detail/near.ts): its two built wings, the porticoes toward 20th Street and the Parkway, the
 * Franklin memorial hall, the round west end, and the plain blocks behind, as the City's 2025 LiDAR measures them
 * (franklin_institute.json), dressed with the giant order, the bays, and the balustrades read from photographs. The dressing is
 * illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './franklin_institute.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { arc, arcWall, glassPeak, keepIn, slab, temple } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { cornice, entablature, mass, plate, string } from '../detail/order';

const [X0, Y0, X1, Y1, YS] = spec.wall, ZC = spec.cornice, ZP = spec.parapet, E = spec.east, N = spec.north, [SX0, SX1, SY0, SY1, FLOOR] = spec.steps, H = spec.hall, [DX, DY, DR, DZ] = spec.drum;
const STONE: RGB = [201, 193, 177], STEP: RGB = [196, 191, 180], ROOF: RGB = [150, 150, 146], TILE: RGB = [122, 122, 106], SLATE: RGB = [104, 108, 110], BRONZE: RGB = [62, 54, 42], IRON: RGB = [60, 74, 68], GLASS: RGB = [206, 216, 212], FRAME: RGB = [150, 156, 152];
// Rule, from the photographs scaled to the measured cornice (# heuristic): the base's top, the pilasters' foot and cap, the
// heights of the three rows of windows, the bays' spacing from each corner, and the six columns' places and girth
const FOOT = -6, BASE = 4.8, PIL = 5.5, CAP = 18.9, LOW = [0.7, 3.0], MAIN = [6.7, 11.0], HIGH = [13.5, 16.3], CORNER = 7.6, FIRST = 16.5, BAY = 4.66, COLS = [-10.7, -6.45, -2.2, 2.2, 6.45, 10.7], R = 0.68;
const f0 = face(0), f90 = face(90), f180 = face(180), f270 = face(270);

const win = (c: number, w: number, z: number[], trim: Opening['trim'] = 'frame'): Opening => ({ c, w, z0: z[0], z1: z[1], depth: 0.45, fill: 'glass', trim });
/** A stretch of a front from s0 to s1: the channelled base, the smooth wall with two rows of windows, and its pilasters. */
function stretch(b: Builder, f: Face, d: number, s0: number, s1: number, bays: [number, number][], pilasters: number[]): void {
  b.with({ mat: MAT.rustic }, () => b.wall(f, d + 0.22, s0, s1, FOOT, BASE - 0.4, bays.map(([c, w]) => win(c, w * 0.72, LOW, 'none'))));
  b.with({ mat: MAT.ashlar, ledge: [CAP, 0.5] }, () => { b.wall(f, d, s0, s1, BASE - 0.4, 12.3, bays.map(([c, w]) => win(c, w, MAIN))); b.wall(f, d, s0, s1, 12.3, CAP, bays.map(([c, w]) => win(c, w * 0.76, HIGH))); });
  b.with({ ledge: [CAP, 0.5] }, () => { for (const s of pilasters) b.pilaster(f, s, d, PIL, CAP, 1.15, 0.26); });
  for (const [c, w] of bays) b.box(f, c - w * 0.85, c + w * 0.85, d, d + 0.16, 12.2, 12.55, { bottom: true });
}
/** The parapet over a run of wall: solid, or with balusters over the five bays from s0 to s1. */
function crown(b: Builder, f: Face, d: number, s0: number, s1: number, open?: [number, number]): void {
  const solid = (a: number, c: number, z0 = ZC, z1 = ZP) => { if (c - a > 0.01) b.with({ mat: z1 === ZP ? MAT.ashlar : MAT.plain, ledge: [0, 0] }, () => b.box(f, a, c, d - 1.4, d - 0.4, z0, z1, { back: true })); };
  if (open) {
    const [a, c] = open, n = 5, p = (c - a) / n;
    solid(s0, a); solid(c, s1); solid(a, c, ZC, ZC + 0.9);
    for (let i = 0; i < n; i++) { const u = a + i * p, v = u + p; b.box(f, u - 0.01, u + 0.75, d - 1.3, d - 0.45, ZC + 0.9, ZP - 0.32, { back: true, top: false }); b.box(f, v - 0.75, v + 0.01, d - 1.3, d - 0.45, ZC + 0.9, ZP - 0.32, { back: true, top: false }); const m = Math.round((p - 1.5) / 0.46), q = (p - 1.5) / m; for (let j = 0; j < m; j++) { const s = u + 0.75 + (j + 0.5) * q; b.box(f, s - 0.11, s + 0.11, d - 0.98, d - 0.76, ZC + 0.9, ZP - 0.32, { back: true, top: false }); } }
    solid(a, c, ZP - 0.34, ZP - 0.02);
  } else solid(s0, s1);
  b.box(f, s0 - 0.08, s1 + 0.08, d - 1.48, d - 0.32, ZP - 0.3, ZP, { back: true, bottom: true });
}
/** A wing's front from a corner (`c`) toward a pavilion (`e` the way along the face): a bay by the corner, then five. */
function wing(b: Builder, f: Face, d: number, c: number, e: number, end: number): void {
  const p = (t: number) => c + e * t, row = Array.from({ length: 6 }, (_, i) => p(FIRST + i * BAY)), s0 = Math.min(c, end), s1 = Math.max(c, end);
  stretch(b, f, d, s0, s1, [[p(CORNER), 2.7], ...row.slice(1).map((s, i): [number, number] => [(s + row[i]) / 2, 2.15])], [p(CORNER - 2.4), p(CORNER + 2.4), ...row]);
  b.with({ mat: MAT.ashlar, ledge: [CAP, 0.4] }, () => b.box(f, Math.min(p(0), p(3.6)), Math.max(p(0), p(3.6)), d, d + 0.18, BASE, CAP, { top: false }));
  crown(b, f, d, s0, s1, [Math.min(row[0], row[5]), Math.max(row[0], row[5])]);
}

/** A portico: six giant columns before a recess in the pavilion's front, their entablature, and the gable.
 *  `wall` the pavilion's front, `cols` the columns' axis, `back` the recess's wall, `foot` the floor, `ped` the pedestals' top. */
function portico(b: Builder, f: Face, c: number, half: number, edge: number, top: number, wall: number, back: number, s0: number, s1: number, foot: number, ped: number, door: boolean): void {
  const out = 0.95, arch = edge - out, cols = arch - R - 0.05, w = half - 0.95, dim = 0.62, rim: P2[] = [[wall - 0.6, -w], [arch, -w], [arch, w], [wall - 0.6, w]].map(([d, s]) => at(f, c + s, d, 0).slice(0, 2) as P2);
  // the pavilion's front on each side of the recess
  for (const [a, e] of [[s0, c - w], [c + w, s1]]) { b.with({ mat: MAT.rustic }, () => b.rect(f, a, e, wall + 0.2, FOOT, BASE - 0.4)); b.with({ mat: MAT.ashlar, ledge: [CAP, 0.7] }, () => b.rect(f, a, e, wall, BASE - 0.4, CAP)); }
  // the recess: floor, ceiling, sides, and its back wall with a pilaster behind each column
  b.with({ mat: MAT.ashlar, ao: dim }, () => {
    for (const e of [-1, 1]) { const q = [at(f, c + e * w, back, foot), at(f, c + e * w, wall, foot), at(f, c + e * w, wall, CAP), at(f, c + e * w, back, CAP)]; b.poly(e < 0 ? q.reverse() : q); }
    const mids = COLS.slice(1).map((s, i) => c + (s + COLS[i]) / 2);
    b.with({ ledge: [CAP, 2.5] }, () => {
      if (door) b.wall(f, back, c - w, c + w, foot, CAP);
      else { b.wall(f, back, c - w, c + w, foot, 12.3, mids.map(s => win(s, 2.1, [foot + 0.5, 10.8]))); b.wall(f, back, c - w, c + w, 12.3, CAP, mids.map(s => win(s, 1.7, HIGH))); }
      for (const s of COLS) b.pilaster(f, c + s, back, foot, CAP, 1.2, 0.3);
      if (door) {
        // the bronze doors in the middle under a glazed screen, and a stone panel in each bay beside them
        b.with({ color: BRONZE, mat: MAT.plain }, () => { b.rect(f, c - 1.35, c + 1.35, back + 0.05, foot, 7.3); for (const s of [-0.68, 0, 0.68]) b.box(f, c + s - 0.05, c + s + 0.05, back, back + 0.14, foot, 7.3); for (const z of [5.2, 6.4, 7.3]) b.box(f, c - 1.35, c + 1.35, back, back + 0.13, z - 0.05, z + 0.05); });
        b.wall(f, back + 0.02, c - 1.36, c + 1.36, 7.4, 11.4, [win(c, 2.3, [7.7, 11.0])]);
        for (const s of mids) if (Math.abs(s - c) > 1) { b.box(f, s - 1.3, s + 1.3, back, back + 0.12, 7.2, 10.6); b.box(f, s - 1.3, s + 1.3, back, back + 0.12, 12.4, 15.8); }
      }
    });
  });
  b.with({ mat: MAT.plain, ao: 0.9 }, () => b.poly([at(f, c - w - 0.3, arch + 0.4, foot), at(f, c + w + 0.3, arch + 0.4, foot), at(f, c + w + 0.3, back, foot), at(f, c - w - 0.3, back, foot)]));
  b.with({ mat: MAT.plain, ao: 0.5 }, () => b.poly([at(f, c - w, back, CAP), at(f, c + w, back, CAP), at(f, c + w, arch, CAP), at(f, c - w, arch, CAP)]));
  // the base the columns stand on
  b.with({ mat: MAT.rustic }, () => b.box(f, c - w - 0.35, c + w + 0.35, wall - 0.3, arch + 0.45, FOOT, foot - (door ? 0.02 : 0.45), { top: false }));
  if (!door) b.sweep(([[wall - 0.3, -w - 0.35], [arch + 0.45, -w - 0.35], [arch + 0.45, w + 0.35], [wall - 0.3, w + 0.35]] as P2[]).map(([d, s]) => at(f, c + s, d, 0).slice(0, 2) as P2), false, string(foot - 0.45, 0.45, 0.25));
  for (const s of COLS) { if (ped > foot + 0.2) { b.box(f, c + s - 1.02, c + s + 1.02, cols - 1.02, cols + 1.02, foot, ped - 0.2, { back: true, top: false }); b.box(f, c + s - 1.1, c + s + 1.1, cols - 1.1, cols + 1.1, ped - 0.2, ped, { back: true, bottom: true }); } b.column(f, c + s, cols, ped, CAP, R, 20); }
  b.sweep(rim, false, entablature(CAP, ZC, out, 0.1));
  for (const [g, a, e, d] of [[f, c - w, c + w, arch]] as [Face, number, number, number][]) b.blocks(g, a, e, d + 0.15, 0.62, ZC - 0.92, ZC - 0.6, 0.9, 0.45);
  temple(b, f, c, half, edge, wall - 0.2, ZC, top, out, ROOF);
}

/** The outer walls of the two wings, with the entablature along all of them. */
function fronts(b: Builder): void {
  wing(b, f90, X1, Y1, -1, E[3] - 0.2); wing(b, f90, X1, Y0, 1, E[1] + 0.2);
  wing(b, f180, Y1, -X1, 1, -N[2] + 0.2); wing(b, f180, Y1, -X0, -1, -N[0] - 0.2);
  // the south end: a corner bay like the others, then a plain wall
  stretch(b, f0, -Y0, -1.7, X1, [[X1 - CORNER, 2.7]], [X1 - CORNER - 2.4, X1 - CORNER + 2.4, 30, 5, 0]); crown(b, f0, -Y0, 28.6, X1);
  stretch(b, f270, -X0, -Y1, -YS, [[-(Y1 + YS) / 2, 2.7]], [-(Y1 + YS) / 2 - 2.4, -(Y1 + YS) / 2 + 2.4]); crown(b, f270, -X0, -Y1, -YS);
  // the north wing's plain side to the yard
  b.with({ mat: MAT.ashlar }, () => b.wall(f0, -YS, X0, N[0], FOOT, ZC - 1.2, [])); for (const z of [LOW, MAIN, HIGH]) b.with({ mat: MAT.ashlar }, () => { for (let i = 0; i < 7; i++) b.wall(f0, -YS + 0.02, X0 + 2.6 + i * 5.4, X0 + 5.4 + i * 5.4, z[0] - 0.5, z[1] + 0.5, [win(X0 + 4 + i * 5.4, 2.0, z)]); });
  crown(b, f0, -YS, X0, N[0]);
}
function order(b: Builder): void {
  const line: P2[] = [[-1.7, Y0], [X1, Y0], [X1, E[1] + 0.2], [E[2] - 0.1, E[1] + 0.2], [E[2] - 0.1, E[3] - 0.2], [X1, E[3] - 0.2], [X1, Y1], [N[2] - 0.2, Y1], [N[2] - 0.2, N[3] - 0.1], [N[0] + 0.2, N[3] - 0.1], [N[0] + 0.2, Y1], [X0, Y1], [X0, YS], [N[0], YS]];
  const base = line.slice(0, 13);
  // over the porticoes' openings the base's moulding stops, so it is drawn in runs between them
  b.sweep(line, false, entablature(CAP, ZC, 1.05, 0.12));
  for (const run of [[...base.slice(0, 4), [E[2] - 0.1, spec.porch.east[0] - 11.6]], [[E[2] - 0.1, spec.porch.east[0] + 11.6], ...base.slice(4, 9), [spec.porch.north[0] + 11.6, N[3] - 0.1]], [[spec.porch.north[0] - 11.6, N[3] - 0.1], ...base.slice(9)]] as P2[][]) b.sweep(run, false, [[0.22, BASE - 0.45], [0.42, BASE - 0.35], [0.42, BASE - 0.05], [0.24, BASE + 0.05], [0.2, PIL - 0.1], [0, PIL]]);
  for (const [f, s0, s1, d] of [[f90, Y0, E[1], X1], [f90, E[1] + 0.2, E[3] - 0.2, E[2] - 0.1], [f90, E[3], Y1, X1], [f180, -X1, -N[2], Y1], [f180, -N[2] + 0.2, -N[0] - 0.2, N[3] - 0.1], [f180, -N[0], -X0, Y1], [f0, 0, X1, -Y0], [f270, -Y1, -YS, -X0]] as [Face, number, number, number][]) b.blocks(f, s0, s1, d + 0.17, 0.66, ZC - 0.92, ZC - 0.6, 0.95, 0.45);
  // the pavilions' sides, and the attic on each
  for (const [q, sidesOf] of [[E, [[f0, 40, E[2] - 0.1, -E[1] - 0.2], [f180, -E[2] + 0.1, -40, E[3] - 0.2]]], [N, [[f90, 48, N[3] - 0.1, N[2] - 0.2], [f270, -N[3] + 0.1, -48, -N[0] - 0.2]]]] as [number[], [Face, number, number, number][]][]) {
    b.with({ mat: MAT.ashlar }, () => { for (const [f, a, c, d] of sidesOf) { b.rect(f, a, c, d, FOOT, CAP); } mass(b, q[0], q[1], q[2], q[3], 20.5, q[4] - 0.6, { top: false }); });
    const ring: P2[] = [[q[0], q[1]], [q[2], q[1]], [q[2], q[3]], [q[0], q[3]]];
    b.sweep(ring, true, string(ZC + 0.1, 0.5, 0.2)); b.sweep(ring, true, [...cornice(q[4] - 0.7, 0.7, 0.4).slice(0, 8), [-0.7, q[4]], [-0.7, q[4] - 0.4]]);
    b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, q[0] + 0.6, q[1] + 0.6, q[2] - 0.6, q[3] - 0.6, q[4] - 0.4));
  }
}

/** The flight up to the 20th Street portico between its cheek walls, and the low wall round the lawns. */
function steps(b: Builder): void {
  const f = f90, a = SY0 + 0.9, c = SY1 - 0.9, n1 = 8, land = 2.75, n2 = 16, run1 = 2.8, d1 = SX0 + run1 + 1.6;
  b.with({ color: STEP, mat: MAT.plain }, () => {
    for (let i = 0; i < n1; i++) b.box(f, a, c, SX0 - 1.2, SX0 + (n1 - 1 - i) * run1 / (n1 - 1), land + (FLOOR - land) * i / n1, land + (FLOOR - land) * (i + 1) / n1);
    b.box(f, a, c, SX0, d1, FOOT, land);
    for (let i = 0; i < n2; i++) b.box(f, a, c, d1 - 1, d1 + (n2 - i) * (SX1 + 0.8 - d1) / n2, i ? land * i / n2 : FOOT, land * (i + 1) / n2);
  });
  for (const s of [SY0, SY1]) {
    b.with({ mat: MAT.ashlar }, () => { b.box(f, s - 0.9, s + 0.9, SX0 - 1, SX0 + 2.6, FOOT, FLOOR + 0.05); b.box(f, s - 0.9, s + 0.9, SX0 + 2.6, SX1 - 3.2, FOOT, 3.0); b.box(f, s - 0.9, s + 0.9, SX1 - 3.2, SX1 + 0.4, FOOT, 1.6); });
    for (const [d0, d2, z] of [[SX0 - 1, SX0 + 2.7, FLOOR + 0.05], [SX0 + 2.6, SX1 - 3.1, 3.0], [SX1 - 3.2, SX1 + 0.5, 1.6]]) b.box(f, s - 1.0, s + 1.0, d0, d2, z, z + 0.25, { bottom: true });
    // the iron rail down each side of the steps
    const t = s < (a + c) / 2 ? a + 0.35 : c - 0.35, pts: P3[] = [[SX0 + 0.2, t, FLOOR + 1], [SX0 + run1, t, land + 1.05], [d1, t, land + 1], [SX1 + 0.6, t, 1.1]];
    b.with({ color: IRON, mat: MAT.plain }, () => { for (let i = 0; i < 3; i++) { b.beam(pts[i], pts[i + 1], 0.09, 0.07, [0, 0, 1]); } for (const p of pts) b.box(face(0), p[0] - 0.04, p[0] + 0.04, -t - 0.04, -t + 0.04, p[2] - 1.2, p[2], { back: true }); });
  }
  b.with({ mat: MAT.ashlar }, () => { for (const [p, q, d, g] of [[-67.8, SY0 - 0.9, SX1, f90], [SY1 + 0.9, 55.5, SX1, f90], [-SX1, -4, 55.5, f180]] as [number, number, number, Face][]) { b.box(g, p, q, d - 0.45, d, FOOT, 0.95, { back: true, top: false }); b.box(g, p - 0.05, q + 0.05, d - 0.52, d + 0.07, 0.95, 1.15, { back: true, bottom: true }); } });
}

/** The roofs: the wings' flat ones with their skylights, and the Franklin memorial's tiled gable with its square of glass. */
function roofs(b: Builder): void {
  const z = spec.roof;
  b.with({ color: ROOF, mat: MAT.roof }, () => { plate(b, X0 + 1, YS + 1, N[0], Y1 - 1, z); plate(b, N[2], 31, X1 - 1, Y1 - 1, z); plate(b, 29, E[3], X1 - 1, 31, z); plate(b, -1.2, Y0 + 0.8, X1 - 1, E[1], z - 0.4); });
  b.with({ mat: MAT.ashlar }, () => { b.rect(f270, -E[1], -Y0, 1.7, FOOT, z); b.rect(f0, N[2], 30, -31, 14, z); b.rect(f270, -31, -E[3], -29, 14, z); });
  // the row of sloped lights over the east wing, and the two long ones
  for (let i = 0; i < 5; i++) { const y = 12.5 + i * 4.7; b.with({ color: GLASS, mat: MAT.plain }, () => { slab(b, [[33, y - 1.7, z + 0.2], [41, y - 1.7, z + 0.2], [41, y + 1.1, z + 2], [33, y + 1.1, z + 2]]); }); b.with({ color: FRAME, mat: MAT.plain }, () => { b.rect(f180, -41, -33, y + 1.1, z, z + 2); for (const [f, d] of [[f90, 41], [f270, -33]] as [Face, number][]) { const s = f === f90 ? 1 : -1, q = [at(f, s * (y - 1.7), d, z), at(f, s * (y + 1.1), d, z), at(f, s * (y + 1.1), d, z + 2), at(f, s * (y - 1.7), d, z + 0.2)]; b.poly(s > 0 ? q : q.reverse()); } for (let k = 1; k < 4; k++) b.beam([33 + 2 * k, y - 1.7, z + 0.2], [33 + 2 * k, y + 1.1, z + 2], 0.08, 0.05, [0, -0.5, 0.85]); }); }
  { const [a, c, p, q, r] = [31, -56, 39.5, -43, z - 0.4]; b.with({ mat: MAT.ashlar }, () => mass(b, a, c, p, q, r, r + 0.7, { top: false })); glassPeak(b, [[a, c], [p, c], [p, c + 7], [a, c + 7]], r + 0.7, [(a + p) / 2, c + 4, r + 2.6], GLASS, FRAME, 6); b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, a, c + 7, p, q, r + 0.7)); }
  const [x0, y0, x1, y1, ze, zr] = H, m = (y0 + y1) / 2, k = (zr - ze) / (y1 - m);
  b.with({ mat: MAT.ashlar, ledge: [ze - 0.6, 0.5] }, () => { b.rect(f0, x0, x1, -y0 - 0.5, 18, ze); b.rect(f180, -x1, -x0, y1 - 0.5, 18, ze); for (const [f, d, s] of [[f90, x1 - 0.5, 1], [f270, -x0 - 0.5, -1]] as [Face, number, number][]) { const q = [at(f, s * y0, d, 18), at(f, s * y1, d, 18), at(f, s * y1, d, ze), at(f, s * m, d, zr - 0.15), at(f, s * y0, d, ze)]; b.poly(s > 0 ? q : q.reverse()); } });
  for (const [f, d, s] of [[f90, x1, 1], [f270, -x0, -1]] as [Face, number, number][]) { const c = s * m, h = (y1 - y0) / 2; b.band(f, [[c - h + 2, ze], [c, zr - 0.75], [c + h - 2, ze]], [[c - h, ze - 0.1], [c, zr], [c + h, ze - 0.1]], d - 0.8, d); }
  for (const [f, a, c, d] of [[f0, x0, x1, -y0], [f180, -x1, -x0, y1]] as [Face, number, number, number][]) b.box(f, a, c, d - 0.6, d, ze - 0.7, ze - 0.1, { bottom: true });
  b.with({ color: TILE, mat: MAT.slate }, () => { for (const y of [y0, y1]) slab(b, [[x0, y, ze], [x1, y, ze], [x1, m, zr], [x0, m, zr]]); });
  const g = spec.lights, cx = (x0 + x1) / 2, up = (y: number) => zr - Math.abs(y - m) * k + 0.12;
  for (const e of [-1, 1]) { const n: P3 = [0, e * 0.36, 0.93]; b.with({ color: [150, 166, 160], mat: MAT.plain }, () => slab(b, [[cx - g, m, up(m)], [cx + g, m, up(m)], [cx + g, m + e * g, up(m + g)], [cx - g, m + e * g, up(m + g)]])); b.with({ color: [104, 116, 110], mat: MAT.plain }, () => { for (let i = 0; i <= 8; i++) b.beam([cx - g + i * g / 4, m, up(m)], [cx - g + i * g / 4, m + e * g, up(m + g)], 0.12, 0.08, n); for (let i = 0; i <= 3; i++) b.beam([cx - g, m + e * i * g / 3, up(m + i * g / 3)], [cx + g, m + e * i * g / 3, up(m + i * g / 3)], 0.12, 0.08, n); }); }
}

/** The plain blocks behind, the round west end with its five-sided roof, and the glass pyramid over the court. */
function behind(b: Builder): void {
  for (const [i, [a, c, p, q, z]] of spec.blocks.entries()) {
    b.with({ mat: MAT.ashlar }, () => mass(b, a, c, p, q, FOOT, z, { top: false })); b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, a, c, p, q, z));
    if (i < 4) b.sweep([[a, c], [p, c], [p, q], [a, q]], true, [[0, z - 0.7], [0.14, z - 0.6], [0.14, z + 0.35], [-0.4, z + 0.4], [-0.4, z]]);
  }
  for (const [f, s0, n, d] of [[f0, -25, 5, 44.6], [f270, 20, 4, 44.7]] as [Face, number, number, number][]) for (let i = 0; i < n; i++) for (const z of [2.2, 8.4]) b.with({ mat: MAT.ashlar }, () => b.wall(f, d + 0.02, s0 + i * 5, s0 + i * 5 + 3, z - 0.4, z + 3.4, [win(s0 + i * 5 + 1.5, 1.7, [z, z + 2.8])]));
  const [a, c, p, q, z] = spec.plant; b.with({ color: [150, 150, 146], mat: MAT.louver }, () => mass(b, a, c, p, q, 18, z, { top: false })); b.with({ color: [96, 98, 98], mat: MAT.roof }, () => plate(b, a, c, p, q, z - 0.3));
  const [sx0, sy, sx1, sz] = spec.south; b.with({ mat: MAT.ashlar, ledge: [sz - 0.8, 0.4] }, () => b.wall(f0, -sy, sx0, sx1, FOOT, sz, [])); b.with({ mat: MAT.ashlar }, () => { b.rect(f90, sy, Y0, sx1, FOOT, sz); b.rect(f270, -Y0, -sy, -sx0, FOOT, sz); }); plate(b, sx0, sy, sx1, Y0, sz); b.sweep([[sx0, Y0], [sx0, sy], [sx1, sy], [sx1, Y0]], false, cornice(sz - 0.9, 0.9, 0.45)); b.sweep([[sx0, Y0], [sx0, sy], [sx1, sy], [sx1, Y0]], false, string(BASE - 0.4, 0.5, 0.2));
  // the round end
  const a0 = Math.PI * 0.42, a1 = Math.PI * 1.58;
  b.with({ mat: MAT.ashlar, ledge: [DZ - 1.6, 0.6] }, () => arcWall(b, DX, DY, DR - 0.5, a0, a1, FOOT, DZ - 0.4, 36));
  b.sweep(arc(DX, DY, DR - 0.5, a0, a1, 36), false, cornice(DZ - 1.5, 1.1, 0.5)); b.sweep(arc(DX, DY, DR - 0.5, a0, a1, 36), false, string(BASE - 0.4, 0.5, 0.2));
  const rim = arc(DX, DY, DR - 0.4, a0, a1, 36), last = rim[rim.length - 1], first = rim[0];
  b.with({ color: ROOF, mat: MAT.roof }, () => slab(b, [...rim, [-28, last[1]] as P2, [-28, first[1]] as P2].map(([x, y]) => [x, y, DZ - 0.35] as P3)));
  b.with({ mat: MAT.ashlar }, () => { b.rect(f180, 28, -first[0], first[1], FOOT, DZ - 0.4); b.rect(f0, last[0], -28, -last[1], FOOT, DZ - 0.4); });
  const five = spec.peak.slice(0, 5) as P2[], [px, py, pz] = spec.peak[5];
  b.with({ color: SLATE, mat: MAT.slate }, () => five.forEach((u, i) => { const v = five[(i + 1) % 5]; slab(b, [[u[0], u[1], DZ - 0.3], [v[0], v[1], DZ - 0.3], [px, py, pz]]); }));
  b.with({ color: [88, 92, 94], mat: MAT.plain }, () => five.forEach(u => b.beam([u[0], u[1], DZ - 0.3], [px, py, pz], 0.4, 0.12, [0, 0, 1])));
  const [gx0, gy0, gx1, gy1, gz, gt] = spec.pyramid;
  b.with({ mat: MAT.ashlar }, () => mass(b, gx0 - 0.3, gy0 - 0.3, gx1 + 0.3, gy1 + 0.3, gz, spec.blocks[5][4] + 0.4, { top: false }));
  glassPeak(b, [[gx0, gy0], [gx1, gy0], [gx1, gy1], [gx0, gy1]], spec.blocks[5][4] + 0.4, [(gx0 + gx1) / 2, (gy0 + gy1) / 2, gt + 0.6], GLASS, FRAME, 8);
}

const [EC, EH, ED, ET] = spec.porch.east, [NC, NH, ND, NT] = spec.porch.north, B = spec.blocks;
export const FRANKLIN_INSTITUTE_NEAR: NearModel = {
  id: 'franklin-institute-near', place: spec.place, square: [-72, -70, 56, 58], reach: 92, height: 36, stands: [58, -32], near: 3600, make: 6500, over: 1,
  within: keepIn([{ box: [1.2, Y0 + 1.6, X1 - 1.8, 6, 20.5] }, { box: [31, 5, X1 - 1.8, Y1 - 1.8, 20.5] }, { box: [0, 34, X1 - 1.8, Y1 - 1.8, 20.5] }, { box: [X0 + 1.8, YS + 1.6, 0, Y1 - 1.8, 20.5] }, { box: [E[0] + 1.5, E[1] + 1.8, 43.2, E[3] - 1.8, 25] }, { box: [N[0] + 1.8, N[1] + 1.8, N[2] - 1.8, 48.8, 25] },
    { box: [H[0] + 1.8, H[1] + 2, H[2] - 1.8, H[3] - 2, 27.5] }, { round: [DX, DY, DR - 1.8, DZ - 2] }, ...B.slice(0, 6).map(([a, c, p, q, z], i) => ({ box: [a + 1, c + 1, i === 1 ? 1.4 : p - 1, q - 1, i === 0 || i === 2 ? 11.5 : z - 2.5] })), { box: [-46, -10, -28, 17, 11.5] }]),
  boxes: () => [[1, Y0 + 0.4, X1 - 0.4, Y1 - 0.4, ZC - 0.1], [X0 + 0.4, YS + 0.4, 1, Y1 - 0.4, ZC - 0.1], [42, Y0 + 1, X1 - 0.6, E[1], ZP - 0.1], [42, E[3], X1 - 0.6, Y1 - 1, ZP - 0.1], [N[2], Y1 - 1.6, X1 - 1, Y1 - 0.6, ZP - 0.1], [X0 + 1, Y1 - 1.6, N[0], Y1 - 0.6, ZP - 0.1],
    [E[0], E[1] + 0.4, 44, E[3] - 0.4, E[4] - 0.4], [44, E[1] + 0.4, E[2] - 0.5, E[3] - 0.4, E[4] - 0.4, CAP + 0.2], [N[0] + 0.4, N[1] + 0.4, N[2] - 0.4, 49.8, N[4] - 0.4], [N[0] + 0.4, 49.8, N[2] - 0.4, N[3] - 0.5, N[4] - 0.4, CAP + 0.2],
    [E[2] - 0.6, EC - EH + 1.2, ED - 1.1, EC + EH - 1.2, 22.4, CAP + 0.1], [E[2] - 0.6, EC - 5.5, ED - 1.1, EC + 5.5, 24.2, 22.4], [NC - NH + 1.2, N[3] - 0.6, NC + NH - 1.2, ND - 1.1, 22.4, CAP + 0.1], [NC - 5.5, N[3] - 0.6, NC + 5.5, ND - 1.1, 24.2, 22.4],
    [H[0] + 0.7, H[1] + 0.7, H[2] - 0.7, H[3] - 0.7, H[4]], [H[0] + 0.7, -13, H[2] - 0.7, 0.3, 32.2], [B[1][0] + 0.3, B[1][1] + 0.3, B[1][2] - 0.3, B[1][3] - 0.3, B[1][4]], [B[2][0] + 0.3, B[2][1] + 0.3, B[2][2], B[2][3] - 0.3, B[2][4]], [B[0][0], B[0][1] + 0.3, B[0][2], B[0][3] - 0.3, B[0][4]],
    [DX - 10, DY - 10, -30, DY + 10, DZ - 0.8], [DX - 14, DY - 4.5, DX, DY + 4.5, DZ - 0.8], [DX - 4.5, DY - 13.6, DX + 6, DY + 13.6, DZ - 0.8], [DX - 3, DY - 3, DX + 3, DY + 3, (DZ + spec.peak[5][2]) / 2 - 0.5]],
  steps: b => {
    const s = (g: () => void) => () => b.with({ color: STONE }, g);
    return [s(() => fronts(b)), s(() => order(b)), s(() => portico(b, f90, EC, EH, ED, ET, E[2] - 0.1, 44.2, E[1] + 0.2, E[3] - 0.2, FLOOR, 6.0, true)), s(() => portico(b, f180, -NC, NH, ND, NT, N[3] - 0.1, 49.9, -N[2] + 0.2, -N[0] - 0.2, 5.0, 5.4, false)), s(() => northDoors(b)), s(() => steps(b)), s(() => roofs(b)), s(() => behind(b))];
  },
};
/** The three doors in the base of the Parkway portico, and the iron balconies between its columns. */
function northDoors(b: Builder): void {
  const f = f180, c = -NC, d = ND - 0.95 + 0.45;
  for (const s of [-4.3, 0, 4.3]) { b.with({ color: [40, 38, 34], mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, c + s - 1.05, c + s + 1.05, d + 0.03, -2, 3.3)); b.with({ mat: MAT.glow, color: [120, 92, 52] }, () => b.rect(f, c + s - 0.85, c + s + 0.85, d + 0.05, 2.2, 3.1)); b.with({ mat: MAT.plain }, () => { for (const e of [-1, 1]) b.box(f, c + s + e * 1.2 - 0.16, c + s + e * 1.2 + 0.16, d, d + 0.14, -2, 3.3, { top: false }); b.box(f, c + s - 1.36, c + s + 1.36, d, d + 0.18, 3.3, 3.75, { bottom: true }); }); }
  for (const s of [-9.2, 9.2]) b.with({ mat: MAT.rustic }, () => b.wall(f, d + 0.02, c + s - 1.2, c + s + 1.2, 0.4, 3.4, [win(c + s, 1.3, [1.0, 2.8], 'none')]));
  b.with({ color: IRON, mat: MAT.plain }, () => { for (let i = 0; i < 5; i++) { const a = c + COLS[i] + 1.0, e = c + COLS[i + 1] - 1.0, dd = ND - 0.95 - R; for (const z of [5.05, 6.0]) b.box(f, a, e, dd - 0.04, dd + 0.04, z, z + 0.08, { back: true, bottom: true }); for (let k = 0; k <= 9; k++) { const s = a + (e - a) * k / 9; b.box(f, s - 0.03, s + 0.03, dd - 0.03, dd + 0.03, 5.1, 6.0, { back: true, top: false }); } } });
}
