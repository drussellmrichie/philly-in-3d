/**
 * The Bellevue-Stratford in detail (docs/design/landmarks.md, "Landmarks in detail"): the hotel's terra cotta fronts with
 * their columns of bay windows, the great cornice with its brackets, the slated mansard and its dormers over Broad and Walnut
 * Streets, and the two square domes of the ballrooms at the back. The walls, the heights, the domes' outline, and the dormers' places are
 * measured (bellevue.json, from the City's 2025 LiDAR); the windows' spacing and the dressings follow photographs and are
 * illustrative.
 */
import spec from './bellevue.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, sides, string } from '../detail/order';
import { pane, rowsWall } from '../detail/storeys';

const TERRA: RGB = [203, 192, 170], TRIM: RGB = [213, 203, 183], SLATE: RGB = [70, 74, 84], RIB: RGB = [168, 176, 178], STUCCO: RGB = [184, 174, 160], ROOF: RGB = [120, 118, 114], IRON: RGB = [40, 42, 46], GREEN: RGB = [34, 66, 54], PLANT: RGB = [176, 178, 178];
const [X0, Y0, X1, Y1] = spec.walls, { base: BASE, bays: BAYS, cornice: TOP, attic: ATTIC, eave: EAVE } = spec.heights;
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
const N = 8, STOREY = (BAYS - BASE) / N;   // the storeys counted on a photograph
/** Sills and heads of the storeys over the base: eight to the bays' tops, one plain, two between the consoles, and one of brackets. */
const ROWS = Array.from({ length: 12 }, (_, i): [number, number] => { const z = BASE + i * STOREY; return [z + 1.0, z + 3.15]; });

// ---- windows and walls ----
type Col = { c: number; kind: 'bay' | 'pair' | 'one' | 'three' };
/** The widths of each kind of window, as spans [s0, s1, panes]. */
const spansOf = (cols: Col[], bays: boolean): [number, number, number][] => cols.flatMap(({ c, kind }): [number, number, number][] =>
  kind === 'one' ? [[c - 0.55, c + 0.55, 1]] : kind === 'three' ? [-1.75, 0, 1.75].map(o => [c + o - 0.5, c + o + 0.5, 1]) : kind === 'bay' && bays ? [] : [[c - 1.45, c - 0.3, 1], [c + 0.3, c + 1.45, 1]]).sort((p, q) => p[0] - q[0]);
/** A three-sided bay from the base's cornice to its balcony. */
function bay(b: Builder, f: Face, d: number, c: number): void {
  const w = 2.15, n = 1.25, o = 0.95, p: P2[] = [[c - w, d], [c - n, d + o], [c + n, d + o], [c + w, d]];
  for (let i = 0; i < 3; i++) {
    const [s0, d0] = p[i], [s1, d1] = p[i + 1], a = at(f, s0, d0, 0), e = at(f, s1, d1, 0), l = Math.hypot(e[0] - a[0], e[1] - a[1]);
    const g = face(Math.atan2(e[1] - a[1], e[0] - a[0]) * 180 / Math.PI, a[0], a[1]), m = l / 2, h = i === 1 ? 0.62 : 0.42;
    rowsWall(b, g, 0, 0, l, BASE, BAYS, ROWS.slice(0, N), i === 1 ? [[m - 1.02, m - 0.12, 1], [m + 0.12, m + 1.02, 1]] : [[m - h, m + h, 1]], { bars: 1, depth: 0.16 });
  }
  const path = p.map(q => at(f, q[0], q[1], 0).slice(0, 2) as P2);
  for (let i = 0; i < N; i++) b.sweep(path, false, string(BASE + i * STOREY + 0.55, 0.3, 0.14));
  b.sweep(path, false, string(BAYS - 0.3, 0.6, 0.45));
  const over = (z: number, down = false) => { const q = p.map(([s, e]): P3 => at(f, s, e, z)); b.poly(down ? q.reverse() : q); }; over(BAYS + 0.3); over(BASE, true);
  set(b, IRON, () => { for (let i = 0; i < 3; i++) { const a = at(f, ...p[i], 0), e = at(f, ...p[i + 1], 0), l = Math.hypot(e[0] - a[0], e[1] - a[1]), g = face(Math.atan2(e[1] - a[1], e[0] - a[0]) * 180 / Math.PI, a[0], a[1]); b.box(g, 0, l, 0.12, 0.18, BAYS + 0.3, BAYS + 1.15, { back: true }); } }, MAT.louver);
  for (const s of [c - 0.95, c + 0.95]) b.box(f, s - 0.2, s + 0.2, d, d + 0.7, BASE - 1.1, BASE, { bottom: true });   // the corbels under it
}
/** A front from the base's cornice to the great one. */
function front(b: Builder, f: Face, d: number, s0: number, s1: number, cols: Col[], rich: boolean): void {
  const low = spansOf(cols, true), all = spansOf(cols, false);
  set(b, TERRA, () => {
    rowsWall(b, f, d, s0, s1, BASE, BAYS, ROWS.slice(0, N), low, { bars: 1 });
    rowsWall(b, f, d, s0, s1, BAYS, TOP - 1.9, ROWS.slice(N), all, { bars: 1 });
  }, MAT.ashlar);
  set(b, TRIM, () => {
    for (const [p, q] of low) for (const [a, z] of ROWS.slice(0, N)) { b.box(f, p - 0.16, q + 0.16, d, d + 0.16, a - 0.2, a, { bottom: true }); b.box(f, p - 0.16, q + 0.16, d, d + 0.12, z, z + 0.26, { bottom: true }); }
    for (const { c, kind } of cols) if (kind === 'bay') bay(b, f, d, c);
    if (!rich) return;
    // the consoles at the head of the two storeys, and the swagged brackets under the cornice
    for (const { c, kind } of cols) if (kind !== 'one') for (const e of [-1, 1]) {
      b.box(f, c + e * 2.0 - 0.3, c + e * 2.0 + 0.3, d, d + 0.5, BAYS + STOREY * 3 - 1.7, BAYS + STOREY * 3 - 0.1, { bottom: true, ti: 0.05 });
      b.box(f, c + e * 2.0 - 0.38, c + e * 2.0 + 0.38, d, d + 0.75, TOP - 3.3, TOP - 1.7, { bottom: true }); b.box(f, c + e * 2.0 - 0.24, c + e * 2.0 + 0.24, d, d + 0.4, TOP - 4.3, TOP - 3.3, { bottom: true });
    }
    b.blocks(f, s0, s1, d, 0.75, TOP - 1.75, TOP - 1.05, 0.95, 0.4);
  });
}
/** The two storeys on the ground: square windows under awnings, and arched ones over them. */
function foot(b: Builder, f: Face, d: number, s0: number, s1: number, skip?: [number, number]): void {
  const n = Math.max(1, Math.round((s1 - s0 - 1.6) / 2.75)), p = (s1 - s0 - 1.6) / n, cs = Array.from({ length: n }, (_, i) => s0 + 0.8 + (i + 0.5) * p), open = (c: number) => skip && c > skip[0] && c < skip[1];
  set(b, TERRA, () => {
    b.wall(f, d, s0, s1, -3, 6.3, cs.filter(c => !open(c)).map((c): Opening => ({ c, w: 1.55, z0: 1.5, z1: 5.1, depth: 0.4 })));
    b.wall(f, d, s0, s1, 6.3, BASE, cs.map((c): Opening => ({ c, w: 1.55, z0: 7.5, z1: 10.0, rise: 0.77, depth: 0.45 })));
  }, MAT.rustic);
  set(b, GREEN, () => { for (const c of cs) if (!open(c)) b.poly([at(f, c - 0.85, d + 1.0, 3.3), at(f, c + 0.85, d + 1.0, 3.3), at(f, c + 0.85, d + 0.02, 4.6), at(f, c - 0.85, d + 0.02, 4.6)]); });
  set(b, IRON, () => { for (const c of cs) b.box(f, c - 0.85, c + 0.85, d + 0.05, d + 0.12, 7.5, 8.3); }, MAT.louver);
}
// ---- the plan ----
const [WN, WS] = [spec.domes[0], spec.domes[1]], MID = spec.middle, BACK = spec.back;
/** The outline of the walls, counter-clockwise from the south-west corner, with the two narrow courts at the back. */
const PLAN: P2[] = [[X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [X0, WN[1]], [BACK, WN[1]], [BACK, MID[3]], [MID[0], MID[3]], [MID[0], MID[1]], [BACK, MID[1]], [BACK, WS[3]], [X0, WS[3]]];
const EAST: Col[] = [{ c: 0, kind: 'pair' }, ...[-1, 1].flatMap((e): Col[] => [{ c: 4.9 * e, kind: 'bay' }, { c: 9.55 * e, kind: 'pair' }, { c: 14.2 * e, kind: 'bay' }, { c: 18.7 * e, kind: 'one' }, { c: 23.2 * e, kind: 'bay' }])];
const MIDDLE = (Y0 + Y1) / 2;
function walls(b: Builder): void {
  const [S, E, NO, W] = sides(X0, Y0, X1, Y1), side = [-8.6, -3.7, 1.2, 6.1, 11, 15.9, 20.8, 25.2];
  front(b, E.f, E.d, E.s0, E.s1, EAST.map(q => ({ ...q, c: q.c + MIDDLE })), true); foot(b, E.f, E.d, E.s0, E.s1, [MIDDLE - 5.6, MIDDLE + 5.6]);
  const dome = (c: number): Col[] => [{ c: c - 6.2, kind: 'pair' }, { c, kind: 'three' }, { c: c + 6.2, kind: 'pair' }], cx = (X0 + WN[2]) / 2;
  front(b, S.f, S.d, S.s0, S.s1, [...dome(cx), ...side.map((c): Col => ({ c, kind: 'pair' }))], true); foot(b, S.f, S.d, S.s0, S.s1);
  front(b, NO.f, NO.d, NO.s0, NO.s1, [...dome(-cx), ...side.map((c): Col => ({ c: -c, kind: 'pair' }))], true); foot(b, NO.f, NO.d, NO.s0, NO.s1);
  for (const q of [WN, WS]) { const a = q === WN ? -Y1 : -WS[3], c = q === WN ? -WN[1] : -Y0; front(b, W.f, W.d, a, c, dome((a + c) / 2), true); foot(b, W.f, W.d, a, c); }
  front(b, W.f, -MID[0], -MID[3], -MID[1], [-4.2, 0, 4.2].map((o): Col => ({ c: -(MID[1] + MID[3]) / 2 + o, kind: 'pair' })), false); foot(b, W.f, -MID[0], -MID[3], -MID[1]);
  // the plain walls of the courts at the back
  set(b, STUCCO, () => {
    for (const [y0, y1, z] of [[MID[3], WN[1], 82.4], [WS[3], MID[1], 84]]) b.rect(W.f, -y1, -y0, -BACK, -3, z);
    for (const y of [WN[1], MID[1]]) b.rect(S.f, X0 - 1, BACK, -y, -3, EAVE); for (const y of [MID[3], WS[3]]) b.rect(NO.f, -BACK, -X0 + 1, y, -3, EAVE);
  });
}
/** The string courses, and the great cornice with its cresting. */
function courses(b: Builder): void {
  set(b, TRIM, () => {
    b.sweep(PLAN, true, string(6.1, 0.4, 0.2)); b.sweep(PLAN, true, cornice(BASE - 1.0, 1.0, 0.7));
    b.sweep(PLAN, true, string(BASE + STOREY - 0.1, 0.45, 0.16)); b.sweep(PLAN, true, string(BAYS - 0.25, 0.5, 0.28)); b.sweep(PLAN, true, string(BAYS + STOREY - 0.2, 0.5, 0.35)); b.sweep(PLAN, true, string(BAYS + STOREY * 3 - 0.2, 0.55, 0.4));
    const street: P2[] = [[X0, WS[3]], [X0, Y0], [X1, Y0], [X1, Y1], [X0, Y1], [X0, WN[1]]]; b.sweep(street, false, cornice(TOP - 1.9, 1.9, 1.15));
  });
  set(b, TRIM, () => { for (const { f, s0, s1, d } of sides(X0, Y0, X1, Y1)) if (f.dx > -0.5) b.blocks(f, s0, s1, d + 0.75, 0.3, TOP + 0.1, TOP + 0.55, 2.2, 0.3); });
}
/** The entrance on Broad Street: two pairs of columns under a balcony. */
function porch(b: Builder): void {
  const f = face(90), c = MIDDLE, h = 5.4, o = 2.5;
  set(b, IRON, () => b.rect(f, c - h, c + h, X1 + 0.03, 0, 5.4), MAT.dark);
  for (const e of [-3.5, 0, 3.5]) set(b, [120, 96, 60], () => { b.rect(f, c + e - 1.2, c + e + 1.2, X1 + 0.06, 0.1, 4.4); }, MAT.glass);
  set(b, TRIM, () => {
    for (const e of [-4.7, -1.9, 1.9, 4.7]) b.column(f, c + e, X1 + o - 0.5, 0.2, 5.5, 0.42, 12);
    b.box(f, c - h, c + h, X1, X1 + o, 5.5, 6.5, { bottom: true }); b.sweep(b.jut(f, c - h, c + h, X1, o), false, cornice(6.3, 0.5, 0.35)); b.balustrade(f, c - h, c + h, X1 + o - 0.2, 6.8, 1.0, 0.5);
    b.box(f, c - h - 0.2, c + h + 0.2, X1, X1 + o + 0.3, -1, 0.2);
  });
}
// ---- the roof ----
/** Four slopes from one rectangle up to another. */
function slopes(b: Builder, [a0, c0, a1, c1]: readonly number[], z0: number, [p0, q0, p1, q1]: readonly number[], z1: number): void {
  const l: P3[] = [[a0, c0, z0], [a1, c0, z0], [a1, c1, z0], [a0, c1, z0]], u: P3[] = [[p0, q0, z1], [p1, q0, z1], [p1, q1, z1], [p0, q1, z1]];
  for (let i = 0; i < 4; i++) b.poly([l[i], l[(i + 1) % 4], u[(i + 1) % 4], u[i]]);
}
/** A dormer: a stone front with its window under a bowed or a pointed pediment, and its roof running back into the slope. */
function dormer(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, back: number, bow: boolean, lights: number): void {
  const h = w / 2, rise = w * (bow ? 0.24 : 0.28), e = z1 - rise, p = h - (lights > 1 ? 0.75 : 0.42);
  set(b, TRIM, () => {
    const tall = lights > 1;
    rowsWall(b, f, d, c - h, c + h, z0, e - 0.5, tall ? [[z0 + 0.6, z0 + 3.2], [z0 + 4.7, e - 0.8]] : [[z0 + 0.55, e - 0.75]], [[c - p, c + p, tall ? 2 : 1]], { bars: 1, depth: 0.25 });
    if (tall) { b.box(f, c - h - 0.35, c + h + 0.35, d - 0.3, d + 0.45, z0 + 3.8, z0 + 4.2, { bottom: true }); for (const s of [-1, 1]) b.box(f, c + s * (h + 0.3) - 0.35, c + s * (h + 0.3) + 0.35, d - 1.6, d + 0.1, z0, z0 + 3.8, { bottom: true }); }
    for (const s of [-1, 1]) b.rect(face(s > 0 ? Math.atan2(f.dy, f.dx) * 180 / Math.PI + 180 : Math.atan2(f.dy, f.dx) * 180 / Math.PI, ...at(f, c + s * h, d, 0).slice(0, 2) as P2), s > 0 ? 0 : -back, s > 0 ? back : 0, 0, z0, e);
    for (const s of [-1, 1]) b.box(f, c + s * (h - 0.2) - 0.18, c + s * (h - 0.2) + 0.18, d, d + 0.22, z0, e - 0.5);
    b.box(f, c - h - 0.2, c + h + 0.2, d - 0.3, d + 0.42, e - 0.5, e, { bottom: true });
    if (bow) b.bow(f, d, c, e, w + 0.4, rise, 0.42); else b.gable(f, d, c, e, w + 0.4, rise, 0.42);
    if (lights > 1) b.box(f, c - 0.35, c + 0.35, d, d + 0.55, z1 - 0.9, z1 + 0.5);   // its cartouche
  });
  set(b, SLATE, () => { const t = bow ? arcPoints({ c, w: w + 0.4, z0: e, z1: e, rise }, 6) : [[c - h - 0.2, e], [c, z1], [c + h + 0.2, e]] as P2[]; for (let i = 0; i + 1 < t.length; i++) b.poly([at(f, t[i][0], d, t[i][1]), at(f, t[i + 1][0], d, t[i + 1][1]), at(f, t[i + 1][0], d - back, t[i + 1][1]), at(f, t[i][0], d - back, t[i][1])]); });
}
function attic(b: Builder): void {
  const g = 0.35, r = [X0 + g, Y0 + g, X1 - g, Y1 - g] as const, rows: [number, number][] = [[TOP + 0.9, TOP + 3.1], [TOP + 5.2, TOP + 7.3]];
  sides(...r).forEach(({ f, s0, s1, d }, i) => {
    if (i === 3) return;
    const cut = WN[2] + 0.3, [a, c] = i === 0 ? [cut, s1] : i === 2 ? [s0, -cut] : [s0, s1], n = Math.round((c - a) / 2.45), p = (c - a) / n;
    const spans = Array.from({ length: n }, (_, k): [number, number, number] => { const m = a + (k + 0.5) * p; return [m - 0.52, m + 0.52, 1]; });
    set(b, TERRA, () => rowsWall(b, f, d, a, c, TOP - 0.1, ATTIC, rows, spans, { bars: 1 }), MAT.ashlar);
    set(b, TRIM, () => { for (const [z, h, o] of [[TOP + 4.0, 0.4, 0.22], [ATTIC - 0.55, 0.55, 0.42]]) b.box(f, a, c + (i === 0 ? o : 0), d, d + o, z, z + h, { bottom: true }); });
  });
  set(b, ROOF, () => plate(b, WN[2] - 4, Y0 + g, X1 - g, Y1 - g, ATTIC), MAT.roof);
}
const M = spec.mansard, PV = spec.pavilions;
function mansard(b: Builder): void {
  const lo = [M.from, Y0 + 1.5, X1 - 1.5, Y1 - 1.5], hi = [M.from, M.south[1], M.east, M.north[0]];
  set(b, SLATE, () => { slopes(b, lo, ATTIC, hi, M.deck); for (const p of PV) slopes(b, [p[0] - 2.6, p[1] - 2.6, X1 - 1.1, p[3] + 2.6].map((v, i) => i === 1 && p[1] < 0 ? Y0 + 1.1 : i === 3 && p[3] > 0 ? Y1 - 1.1 : v), ATTIC, p, 84.2); }, MAT.slate);
  // the flat roofs, higher over the two wings, with the light courts between them
  const holes = spec.courts.map(q => q.slice(0, 4));
  set(b, ROOF, () => { plateWithZ(b, M.from - 3, M.south[1], M.east, M.north[0], M.deck, holes); for (const [a, c] of [M.north, M.south]) { const [y0, y1] = a < c ? [a, c] : [c, a], n = y0 > 0; b.extrude(face(90), n ? [[M.inner[1], M.deck], [y1, M.deck], [y1 - 2.4, 83.4], [y1 - 5.4, 84.8], [M.inner[1] + 2.4, 84.8], [M.inner[1], 82.6]] : [[y0, M.deck], [M.inner[0], M.deck], [M.inner[0], 83.2], [M.inner[0] - 3.4, 84.8], [y0 + 5.4, 84.8], [y0 + 2.4, 83.4]], M.from - 3, 22); } }, MAT.roof);
  set(b, STUCCO, () => { for (const [x0, y0, x1, y1] of spec.courts) { b.rect(face(0), x0, x1, -y1, 78, M.deck + 0.02); b.rect(face(180), -x1, -x0, y0, 78, M.deck + 0.02); b.rect(face(90), y0, y1, x0, 78, M.deck + 0.02); b.rect(face(270), -y1, -y0, -x1, 78, M.deck + 0.02); } });
  for (const [x0, y0, x1, y1, z] of spec.courts) b.with({ mat: MAT.sash, color: [0, 0, 120] }, () => b.poly([[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]], [[0, 0], [(x1 - x0) / 1.2, 0], [(x1 - x0) / 1.2, 3], [0, 3]]));
  // the corner pavilions' pale hips and crests
  for (const [x0, y0, x1, y1] of PV) {
    set(b, TRIM, () => { const s = y0 < 0, foot: P3 = [X1 - 1.1, s ? Y0 + 1.1 : Y1 - 1.1, ATTIC], top: P3 = [x1, s ? y0 : y1, 84.2]; b.beam(foot, top, 0.9, 0.5, [1, s ? -1 : 1, 0.6]);
      b.sweep([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, cornice(84.0, 1.3, 0.55)); });
    set(b, ROOF, () => plate(b, x0, y0, x1, y1, 84.4), MAT.roof); set(b, TRIM, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) b.rect(face(Math.atan2(-f.sy, -f.sx) * 180 / Math.PI), -s1, -s0, -(d - 0.12), 84.4, 85.4); });
  }
  for (const [side, c, w, z] of spec.dormers as [string, number, number, number][]) {
    const e = side === 'E', f = face(e ? 90 : side === 'N' ? 180 : 0), d = (e ? X1 : side === 'N' ? Y1 : -Y0) - (w > 3 ? 1.0 : 0.9), big = w > 3;
    dormer(b, f, d, side === 'N' ? -c : c, w, ATTIC - 0.1, z, big ? 5 : 3, big || (Math.round(c) & 1) === 0, big ? 3 : 1);
  }
}
/** The level surface of a roof, with the light courts cut out of it. */
function plateWithZ(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, holes: number[][]): void {
  const ys = [...new Set([y0, y1, ...holes.flatMap(h => [h[1], h[3]])])].sort((p, q) => p - q);
  for (let i = 0; i + 1 < ys.length; i++) { const m = (ys[i] + ys[i + 1]) / 2; let x = x0; for (const h of holes.filter(q => q[1] < m && q[3] > m).sort((p, q) => p[0] - q[0])) { plate(b, x, ys[i], h[0], ys[i + 1], z); x = h[2]; } plate(b, x, ys[i], x1, ys[i + 1], z); }
}
/** A square dome over its ballroom, with its pale ribs, its eight-sided crest, and a great arched window to each open side. */
function dome(b: Builder, q: readonly number[], north: boolean): void {
  const x0 = X0, x1 = q[2], y0 = north ? WN[1] : Y0, y1 = north ? Y1 : WS[3], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, hx = (x1 - x0) / 2, hy = (y1 - y0) / 2;
  const f4 = sides(x0, y0, x1, y1), open = [!north, false, north, true];
  f4.forEach(({ f, s0, s1, d }, i) => { if (!open[i]) { set(b, STUCCO, () => b.rect(f, s0, s1, d, TOP, EAVE)); return; }
    const m = (s0 + s1) / 2, out = 0.35, rows: [number, number][] = [[TOP + 1.3, TOP + 3.4], [TOP + 5.4, TOP + 7.5], [TOP + 9.5, TOP + 11.6]];
    set(b, TERRA, () => rowsWall(b, f, d, s0, s1, TOP - 0.1, EAVE, rows, [[m - 7.1, m - 5.7, 2], [m + 5.7, m + 7.1, 2]], { bars: 1 }), MAT.ashlar);
    // the middle of the front stands out, and ends in the arch
    const big: Opening = { c: m, w: 7.4, z0: 78.6, z1: 80.3, rise: 3.6, depth: 0.7, fill: 'open' }, ring = arcPoints({ ...big, w: 9.4, rise: 4.6 }, 16);
    set(b, TERRA, () => { rowsWall(b, f, d + out, m - 4.7, m + 4.7, TOP - 0.1, 78.6, rows, [-1.9, 0, 1.9].map(o => [m + o - 0.55, m + o + 0.55, 1]), { bars: 1 }); for (const s of [-1, 1]) b.rect(face(Math.atan2(f.sy, f.sx) * 180 / Math.PI + 90 * s, ...at(f, m + s * 4.7, d + out, 0).slice(0, 2) as P2), s > 0 ? -out - 0.01 : 0, s > 0 ? 0 : out + 0.01, 0, TOP, 80.3); }, MAT.ashlar);
    const inner: P2[] = [[m - 3.7, 78.6], ...arcPoints(big, 16), [m + 3.7, 78.6]], outer: P2[] = [[m - 4.7, 78.6], ...ring, [m + 4.7, 78.6]];
    set(b, TRIM, () => { b.band(f, inner, outer, d - 0.6, d + out + 0.3); b.box(f, m - 0.75, m + 0.75, d, d + 1.0, 83.6, 85.8, { bottom: true }); b.extrude(f, [[m - 4.4, 77.6], [m + 4.4, 77.6], [m + 4.4, 78.1], [m - 4.4, 78.1]], d + out, d + 1.5); });
    const g = d + 0.02, a = arcPoints(big, 16); b.with({ mat: MAT.sash, color: [0, 64, 125] }, () => { const uv = ([s, z]: P2): P2 => [(s - m + 3.7) / 1.23, (z - 78.6) / 5.4]; for (let i2 = 0; i2 + 1 < a.length; i2++) { const p: P2[] = [[a[i2][0], 78.6], [a[i2 + 1][0], 78.6], a[i2 + 1], a[i2]]; b.poly(p.map(([s, z]) => at(f, s, g, z)), p.map(uv)); } });
    set(b, [214, 208, 184], () => { for (const o of [-1.45, 1.45]) b.box(f, m + o - 0.14, m + o + 0.14, g, g + 0.2, 78.6, 82.6); b.box(f, m - 3.5, m + 3.5, g, g + 0.2, 80.9, 81.15, { bottom: true }); });
    set(b, IRON, () => { b.box(f, m - 4.2, m + 4.2, d + 1.35, d + 1.42, 78.1, 79.1, { back: true }); }, MAT.louver);
    set(b, SLATE, () => { for (let k = 0; k + 1 < ring.length; k++) b.poly([at(f, ring[k][0], d - 0.5, ring[k][1]), at(f, ring[k + 1][0], d - 0.5, ring[k + 1][1]), at(f, ring[k + 1][0], d - 5, ring[k + 1][1]), at(f, ring[k][0], d - 5, ring[k][1])]); });
    set(b, TRIM, () => b.box(f, s0, s1, d, d + 0.4, EAVE - 0.7, EAVE, { bottom: true }));
  });
  const prof = spec.dome as [number, number][], n = prof.length, at4 = (r: number, z: number): P3[] => { const u = hx - r, v = hy - r; return [[cx - u, cy - v, z], [cx + u, cy - v, z], [cx + u, cy + v, z], [cx - u, cy + v, z]]; };
  set(b, SLATE, () => { for (let k = 0; k + 1 < n; k++) { const l = at4(...prof[k]), u = at4(...prof[k + 1]); for (let i = 0; i < 4; i++) b.poly([l[i], l[(i + 1) % 4], u[(i + 1) % 4], u[i]]); } b.poly(at4(...prof[n - 1])); }, MAT.slate);
  set(b, RIB, () => { for (let k = 0; k + 1 < n; k++) { const l = at4(...prof[k]), u = at4(...prof[k + 1]); for (let i = 0; i < 4; i++) { const sx = i === 0 || i === 3 ? -1 : 1, sy = i < 2 ? -1 : 1; b.beam(l[i], u[i], 1.1, 0.35, [sx, sy, 0.8]); } } });
  set(b, RIB, () => { b.stack(cx, cy, 8, [[3.1, 88.6], [3.1, 89.6], [3.4, 89.8], [3.4, 90.2], [2.7, 90.4], [2.7, 90.9], [3.0, 91.0], [0.01, 91.1]]); });
  // an urn at each corner
  set(b, TRIM, () => { for (const [x, y] of [[x0 + 0.7, y0 + 0.7], [x0 + 0.7, y1 - 0.7], [x1 - 0.7, north ? y1 - 0.7 : y0 + 0.7]]) b.lathe(x, y, [[0.45, EAVE], [0.45, EAVE + 0.5], [0.25, EAVE + 0.7], [0.55, EAVE + 1.3], [0.6, EAVE + 1.8], [0.3, EAVE + 2.2], [0.35, EAVE + 2.4], [0.01, EAVE + 2.8]], 8); });
}
/** Between the domes: a loggia of three arches under a mansard of its own, and the plant on the roof behind. */
function pavilion(b: Builder): void {
  const [x0, y0, x1, y1] = MID, w = 84.4, f = face(270), m = -(y0 + y1) / 2;
  set(b, STUCCO, () => { for (const s of sides(x0, y0, x1, y1)) if (s.f.dx > -0.5) b.rect(s.f, s.s0, s.s1, s.d, TOP, w); });
  set(b, TERRA, () => {
    rowsWall(b, f, -x0, -y1, -y0, TOP - 1.9, 76.6, [[TOP + 1.2, TOP + 3.3], [TOP + 5.2, TOP + 7.3], [TOP + 9.2, TOP + 11.3]], [-4.2, 0, 4.2].flatMap(o => [[m + o - 1.3, m + o - 0.25, 1], [m + o + 0.25, m + o + 1.3, 1]] as [number, number, number][]), { bars: 1 });
    b.rect(f, -y1, -y0, -x0, 76.6, w);
    b.wall(f, -x0 + 0.9, m - 6, m + 6, 77.4, 82.4, [-3.7, 0, 3.7].map((o): Opening => ({ c: m + o, w: 2.3, z0: 78.4, z1: 80.4, rise: 1.15, depth: 0.5, trim: 'arch' })));
    b.box(f, m - 6, m + 6, -x0, -x0 + 0.35, 76.7, 82.4, { bottom: true });
  });
  set(b, TRIM, () => { b.box(f, m - 6.2, m + 6.2, -x0, -x0 + 1.2, 76.9, 77.4, { bottom: true }); for (const o of [-5.4, -1.85, 1.85, 5.4]) { b.box(f, m + o - 0.35, m + o + 0.35, -x0, -x0 + 0.8, 75.6, 76.9, { bottom: true }); const [x, y] = at(f, m + o, -x0 + 1.05, 0); b.lathe(x, y, [[0.22, 78.2], [0.2, 80.6], [0.3, 80.9]], 8); } b.sweep([[x1, y1], [x0, y1], [x0, y0], [x1, y0]], false, cornice(w - 0.6, 0.7, 0.45)); });
  set(b, [66, 58, 52], () => { b.poly([at(f, m - 6.3, -x0 + 1.3, 82.3), at(f, m + 6.3, -x0 + 1.3, 82.3), at(f, m + 6, -x0, 83.7), at(f, m - 6, -x0, 83.7)]); });
  set(b, SLATE, () => { slopes(b, [x0, y0, x1, y1], w, [x0 + 2.4, y0 + 0.6, x1, y1 - 0.6], 89); plate(b, x0 + 2.4, y0 + 0.6, x1, y1 - 0.6, 89); });
  for (const [a0, c0, a1, c1, z, kind] of spec.houses) set(b, kind ? PLANT : STUCCO, () => mass(b, a0, c0, a1, c1, 79, z), kind ? MAT.louver : MAT.plain);
}
export const BELLEVUE_NEAR: NearModel = {
  id: 'bellevue-near', place: spec.place as NearModel['place'], square: [-31, -36, 31, 28], roofs: 'bellevue-stratford', reach: 50, height: 94, near: 3600, make: 6500,
  boxes: () => [[X0 + 0.5, Y0 + 0.5, X1 - 0.5, Y1 - 0.5, TOP - 0.5], [WN[2], Y0 + 2, X1 - 2, Y1 - 2, ATTIC - 0.3], [M.from, M.south[1] + 0.5, M.east - 0.5, M.north[0] - 0.5, M.deck - 0.5],
    ...[[WN[1], Y1], [Y0, WS[3]]].flatMap(([a, c]) => [[X0 + 0.6, a + 0.6, WN[2] - 0.6, c - 0.6, 81], [X0 + 3, a + 3, WN[2] - 3, c - 3, 87.5]]), [MID[0] + 0.5, MID[1] + 0.5, MID[2], MID[3] - 0.5, 84], ...PV.map(([x0, y0, x1, y1]) => [x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, 84]), ...spec.houses.map(([x0, y0, x1, y1, z]) => [x0 + 0.3, y0 + 0.3, x1 - 0.3, y1 - 0.3, z - 0.3])],
  steps: b => [() => walls(b), () => courses(b), () => { porch(b); attic(b); }, () => mansard(b), () => { dome(b, WN, true); dome(b, WS, false); }, () => pavilion(b)],
};
