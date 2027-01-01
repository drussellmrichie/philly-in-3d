/**
 * The U.S. Custom House in detail (detail/near.ts): a limestone base with tall windows between fluted piers, a cross-shaped
 * tower of red brick with limestone fronts, and a white terra cotta top that steps back to an eight-sided lantern. The masses,
 * their setbacks, and their heights are the City's 2025 LiDAR (custom_house.json); the bays, the storeys, and the dressings follow photographs
 * and are illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './custom_house.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { urn, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, plateWith, run, string } from '../detail/order';
import { rowsWall, sheet, sheetRect, stroke } from '../detail/storeys';

const [W, C, P, PH, CS, RZ, PZ, MZ] = spec.base, [H, LOW, LZ, LP] = spec.low, [UP, TER, BAL, AH, AZ, AP, FZ] = spec.high, [XR, XH, XZ, XP] = spec.crossing, [BR, BH, BP] = spec.bays, [Q, QP] = spec.square, [LR, LC, R2, Z2, R3, Z3] = spec.lantern, [DS, DD, DZ] = spec.dock;
const LIME: RGB = [198, 189, 171], PALE: RGB = [208, 200, 183], BRICK: RGB = [128, 70, 58], WHITE: RGB = [228, 224, 213], GRANITE: RGB = [160, 160, 158], METAL: RGB = [186, 180, 162], SPAN: RGB = [112, 112, 104], BRONZE: RGB = [66, 60, 48], DARK: RGB = [44, 46, 48], ROOF: RGB = [156, 153, 147], COPPER: RGB = [98, 128, 116];
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
const FACES: Face[] = [0, 90, 180, 270].map(d => face(d)), NORTH = 2, SOUTH = 0;
// # heuristic: read by eye on the photographs, against the measured heights
const FOOT = -5.6, BELT = 7.6, HEAD = 14.9, FRIEZE = 15.5, CORN = 16.5, PITCH = 3.717, PIER = 1.2, STOREY = 3.14, TOP = 42.1;
const bays = Array.from({ length: 6 }, (_, i) => PH + (i + 0.5) * PITCH), both = (l: number[]) => l.flatMap(s => [-s, s]);
const turn = (p: P2[]): P2[] => [0, 1, 2, 3].flatMap(k => p.map(([x, y]): P2 => k === 0 ? [x, y] : k === 1 ? [-y, x] : k === 2 ? [-x, -y] : [y, -x]));
/** The walls' outline, counter-clockwise from the south-west corner. */
const PLAN = turn([[-C, -C], [-CS, -C], [-CS, -W], [-PH, -W], [-PH, -P], [PH, -P], [PH, -W], [CS, -W], [CS, -C]]);
/** Walls along a closed outline, between two heights. */
const prism = (b: Builder, path: P2[], z0: number, z1: number) => path.forEach((p, i) => { const { f, l } = run(p, path[(i + 1) % path.length]); if (l > 0.01) b.rect(f, 0, l, 0, z0, z1); });

/** A tall window of three lights in three tiers, the middle one of dark panels, in its metal frame. */
function tall(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number): void {
  const h = (z1 - z0) / 3, l = w / 3;
  set(b, METAL, () => {
    b.rect(f, c - w / 2, c + w / 2, d - 0.16, z0 - 0.75, z1);
    for (let i = 0; i <= 3; i++) b.box(f, c - w / 2 + i * l - 0.07, c - w / 2 + i * l + 0.07, d - 0.16, d, z0 - 0.75, z1, { top: false });
    for (const z of [z0 - 0.75, z0 - 0.08, z0 + h, z0 + 2 * h - 0.1, z1 - 0.12]) b.box(f, c - w / 2, c + w / 2, d - 0.16, d - 0.02, z, z + 0.14, { bottom: true });
  });
  for (let i = 0; i < 3; i++) for (let k = 0; k < 3; k++) {
    const a = c - w / 2 + i * l + 0.08, e = a + l - 0.16, y = z0 + k * h + 0.1;
    if (k === 1) set(b, SPAN, () => b.rect(f, a, e, d - 0.14, y, y + h - 0.2)); else sheetRect(b, f, d - 0.14, a, e, y, y + h - 0.2);
  }
}
/** A fluted pier, `w` wide, with a band of leaves at its head. */
function pier(b: Builder, f: Face, c: number, d: number, w: number, p: number, z0: number, z1: number): void {
  set(b, PALE, () => { b.box(f, c - w / 2, c + w / 2, d, d + p, z0, z1, { top: false }); b.box(f, c - w / 2 - 0.06, c + w / 2 + 0.06, d, d + p + 0.06, z0, z0 + 0.3); b.box(f, c - w / 2 - 0.08, c + w / 2 + 0.08, d, d + p + 0.1, z1 - 0.42, z1, { bottom: true }); });
  b.with({ color: PALE, mat: MAT.plain, ao: 0.66 }, () => { for (let i = 0; i < 5; i++) { const s = c - w / 2 + (i + 0.5) * w / 5; b.rect(f, s - w * 0.055, s + w * 0.055, d + p + 0.03, z0 + 0.6, z1 - 0.7); } });
}
// ---- the base ----
/** The top of the granite foot on a stretch of a side: 0.9 m over the highest ground there, never over the sill of the doors.
 *  The ground's relief is drawn twice as high (GROUND_EXAG), and height 0 is 1.5 m under the ground at the door. # heuristic: 0.9 m */
const plinth = (i: number, k: number): number => Math.min(2.38, 2 * spec.ground[i][k] + 1.5 + 0.9);
function side(b: Builder, i: number): void {
  const f = FACES[i], north = i === NORTH, dock = i === SOUTH, arch: { rise: number; lights: number; bars: number; depth: number; frame: RGB; sill: RGB } = { rise: 0.85, lights: 3, bars: 4, depth: 0.42, frame: METAL, sill: LIME };
  const low = (d: number, s0: number, s1: number, cs: number[]) => {
    const cut = cs.filter(c => !dock || Math.abs(c) > DS).map((c): Opening => north && Math.abs(c) < PH ? { c, w: 1.75, z0: 2.4, z1: 5.0, rise: 0.87, depth: 0.7, fill: 'open' } : window(b, f, d, c, 1.7, 3.2, 5.0, arch));
    set(b, LIME, () => b.wall(f, d, s0, s1, FOOT, BELT - 0.2, cut), MAT.rustic);
    // a low granite foot, stepping down with the pavement
    set(b, GRANITE, () => spec.ground[i].forEach((_, k) => { const a = Math.max(s0, (k - 4) * 12), e = Math.min(s1, (k - 3) * 12); if (e > a) b.box(f, a, e, d, d + 0.14, FOOT, plinth(i, k)); }), MAT.ashlar);
  };
  low(W, -CS, -PH, bays.map(s => -s).reverse()); low(W, PH, CS, bays); low(C, -C, -CS, [-(CS + C) / 2]); low(C, CS, C, [(CS + C) / 2]); low(P, -PH, PH, [-3.85, 0, 3.85]);
  // the wings: a tall window in brick between fluted piers
  const upper = (d: number, s0: number, s1: number, cs: number[], w: number) => {
    set(b, LIME, () => b.wall(f, d, s0, s1, BELT, CORN, cs.map((c): Opening => ({ c, w, z0: BELT + 0.35, z1: HEAD, depth: 0.45, fill: 'open' }))), MAT.ashlar);
    for (const c of cs) {
      const h = w / 2, k = 1.02; set(b, BRICK, () => b.band(f, [[c - k, BELT + 0.35], [c - k, HEAD - 0.55], [c + k, HEAD - 0.55], [c + k, BELT + 0.35]], [[c - h, BELT + 0.35], [c - h, HEAD], [c + h, HEAD], [c + h, BELT + 0.35]], d - 0.45, d - 0.36), MAT.brick);
      tall(b, f, d - 0.4, c, 2 * k, BELT + 1.15, HEAD - 0.55);
    }
  };
  const w = PITCH - PIER;
  upper(W, -CS, -PH, bays.map(s => -s).reverse(), w); upper(W, PH, CS, bays, w); upper(C, -C, -CS, [-(CS + C) / 2], 2.8); upper(C, CS, C, [(CS + C) / 2], 2.8);
  set(b, PALE, () => { for (const c of both(bays)) b.box(f, c - w / 2, c + w / 2, W - 0.5, W + 0.02, BELT + 0.1, BELT + 0.36); for (const e of [-1, 1]) { const c = e * (CS + C) / 2; b.box(f, c - 1.4, c + 1.4, C - 0.5, C + 0.02, BELT + 0.1, BELT + 0.36); } b.box(f, -6.6, 6.6, P - 1.1, P + 0.02, BELT, BELT + 0.31); });
  for (let k = 1; k < 6; k++) for (const e of [-1, 1]) pier(b, f, e * (PH + k * PITCH), W, PIER, 0.12, BELT + 0.3, FRIEZE);
  // the middle pavilion: three windows behind four fluted piers
  const r = 6.6, back = P - 1.0;
  set(b, LIME, () => { b.wall(f, P, -PH, PH, BELT, CORN, [{ c: 0, w: 2 * r, z0: BELT + 0.3, z1: FRIEZE, depth: 1.0, fill: 'open' }]); b.rect(f, -r, r, back, BELT + 0.3, FRIEZE); }, MAT.ashlar);
  for (const c of [-3.9, 0, 3.9]) tall(b, f, back + 0.2, c, 2.3, BELT + 1.2, HEAD);
  for (const c of both([1.95, 5.85])) pier(b, f, c, back, 1.15, 0.9, BELT + 0.3, FRIEZE);
  // the attic: brick panels over the bays, and carved ones on the corners and the pavilion
  set(b, LIME, () => { for (const [d, s0, s1, z] of [[W - 0.05, -CS, -PH, PZ], [W - 0.05, PH, CS, PZ], [C - 0.05, -C + 0.05, -CS, PZ], [C - 0.05, CS, C - 0.05, PZ], [P - 0.05, -PH, PH, 19.5], [P, -6.5, 6.5, MZ]] as const) { b.box(f, s0, s1, d - 0.45, d, z === MZ ? 19.4 : CORN - 0.1, z - 0.25, { back: true }); b.box(f, s0 - 0.04, s1 + 0.04, d - 0.5, d + 0.08, z - 0.25, z, { back: true, bottom: true }); } }, MAT.ashlar);
  set(b, BRICK, () => { for (const c of both(bays)) b.rect(f, c - 1.3, c + 1.3, W - 0.035, 17.1, 18.0); }, MAT.brick);
  set(b, PALE, () => { for (const c of both(bays)) b.band(f, [[c - 1.3, 17.1], [c - 1.3, 18.0], [c + 1.3, 18.0], [c + 1.3, 17.1], [c - 1.3, 17.1]], [[c - 1.38, 17.02], [c - 1.38, 18.08], [c + 1.38, 18.08], [c + 1.38, 17.02], [c - 1.38, 17.02]], W - 0.05, W + 0.02); });
  b.with({ color: LIME, mat: MAT.carved, ao: 0.78 }, () => { for (const e of [-1, 1]) { const c = e * (CS + C) / 2; b.rect(f, c - 1.5, c + 1.5, C - 0.03, 16.95, 18.1); for (const k of [-2.6, 2.6]) b.rect(f, c + k - 0.25, c + k + 0.25, C - 0.03, 16.95, 18.1); b.rect(f, e * 8.2 - 0.5, e * 8.2 + 0.5, P - 0.03, 17.2, 19.0); } });
  if (north) entrance(b, f);
}
/** Letters as strokes on a grid one unit high. */
const GLYPH: Record<string, P2[][]> = {
  U: [[[0, 1], [0, 0.25], [0.12, 0.05], [0.3, 0], [0.48, 0.05], [0.6, 0.25], [0.6, 1]]], N: [[[0, 0], [0, 1], [0.62, 0], [0.62, 1]]], I: [[[0, 0], [0, 1]]], T: [[[0, 1], [0.64, 1]], [[0.32, 1], [0.32, 0]]], E: [[[0.5, 1], [0, 1], [0, 0], [0.5, 0]], [[0, 0.52], [0.42, 0.52]]],
  D: [[[0, 0], [0, 1], [0.32, 1], [0.58, 0.8], [0.64, 0.5], [0.58, 0.2], [0.32, 0], [0, 0]]], S: [[[0.5, 0.86], [0.27, 1], [0.05, 0.86], [0.05, 0.66], [0.48, 0.36], [0.5, 0.16], [0.27, 0], [0.02, 0.14]]], A: [[[0, 0], [0.33, 1], [0.66, 0]], [[0.12, 0.34], [0.54, 0.34]]],
  C: [[[0.62, 0.8], [0.38, 1], [0.1, 0.82], [0, 0.5], [0.1, 0.18], [0.38, 0], [0.62, 0.2]]], O: [[[0.36, 0], [0.08, 0.18], [0, 0.5], [0.08, 0.82], [0.36, 1], [0.64, 0.82], [0.72, 0.5], [0.64, 0.18], [0.36, 0]]], M: [[[0, 0], [0.06, 1], [0.4, 0.15], [0.74, 1], [0.8, 0]]], H: [[[0, 0], [0, 1]], [[0.6, 0], [0.6, 1]], [[0, 0.52], [0.6, 0.52]]],
};
const wide = (t: string) => Math.max(...GLYPH[t].flat().map(p => p[0]));
/** A word between two points on a face, its letters spread evenly. */
function word(b: Builder, f: Face, t: string, s0: number, s1: number, z: number, h: number, d: number): void {
  const l = [...t], gap = (s1 - s0 - l.reduce((a, c) => a + wide(c) * h, 0)) / (l.length - 1); let s = s0;
  for (const c of l) { for (const g of GLYPH[c]) stroke(b, f, g.map(([x, y]): P2 => [s + x * h, z + y * h]), 0.12, d, d + 0.05); s += wide(c) * h + gap; }
}
/** The front on Chestnut Street: three doors up a few steps, two bronze lanterns, the name, and the seal. */
function entrance(b: Builder, f: Face): void {
  for (const c of [-3.85, 0, 3.85]) {
    set(b, PALE, () => { b.rect(f, c - 0.88, c + 0.88, P - 0.66, 2.4, 4.6); b.band(f, arcOf(c, 0.9), arcOf(c, 1.12), P, P + 0.08); b.extrude(f, [[c - 0.3, 6.1], [c + 0.3, 6.1], [c + 0.36, 6.95], [c - 0.36, 6.95]], P, P + 0.3); });
    for (const e of [-1, 1]) sheetRect(b, f, P - 0.64, c + e * 0.42 - 0.3, c + e * 0.42 + 0.3, 2.6, 4.3);
    b.with({ color: SPAN, mat: MAT.carved, ao: 0.7 }, () => b.poly([...arcOf(c, 0.87)].reverse().map(([s, z]) => at(f, s, P - 0.64, z)))); set(b, METAL, () => b.box(f, c - 0.88, c + 0.88, P - 0.66, P - 0.5, 4.45, 5.03, { bottom: true }));
  }
  set(b, GRANITE, () => { b.box(f, -4.9, 4.9, P - 0.75, P + 0.01, 2.2, 2.42); for (let i = 0; i < 4; i++) b.box(f, -8.2 + i * 0.05, 8.2 - i * 0.05, P, P + 2.9 - i * 0.55, i ? 1.5 + i * 0.22 : FOOT, 1.72 + i * 0.22); });
  set(b, BRONZE, () => { for (const c of [-7.7, 7.7]) { const [x, y] = at(f, c, P + 0.55, 0); b.stack(x, y, 8, [[0.05, 3.3], [0.3, 3.6], [0.42, 3.7], [0.42, 5.4], [0.5, 5.5], [0.4, 5.7], [0.12, 6.0], [0.01, 6.3]]); b.box(f, c - 0.1, c + 0.1, P, P + 0.6, 3.9, 4.05, { bottom: true }); } }, MAT.iron);
  set(b, SPAN, () => { word(b, f, 'UNITED', -5.6, -1.75, 18.25, 0.62, P); word(b, f, 'STATES', 1.75, 5.4, 18.25, 0.62, P); word(b, f, 'CUSTOM', -5.6, -1.75, 17.2, 0.62, P); word(b, f, 'HOUSE', 1.75, 5.4, 17.2, 0.62, P); });
  const ring = (r: number): P2[] => Array.from({ length: 25 }, (_, i) => [-r * Math.cos(i * Math.PI / 12), 18.05 + r * Math.sin(i * Math.PI / 12)]);
  set(b, PALE, () => { b.band(f, ring(1.02), ring(1.22), P, P + 0.1); b.band(f, ring(0.68), ring(0.76), P, P + 0.08); for (const e of [-1, 1]) b.limb([[...at(f, 0, P + 0.05, 17.85), 0.12], [...at(f, e * 0.3, P + 0.05, 18.3), 0.1], [...at(f, e * 0.52, P + 0.05, 18.45), 0.04]], 5); });
  b.with({ color: LIME, mat: MAT.carved, ao: 0.82 }, () => b.poly(ring(1.02).slice(0, 24).reverse().map(([s, z]) => at(f, s, P + 0.02, z))));
}
const arcOf = (c: number, r: number): P2[] => Array.from({ length: 13 }, (_, i) => [c - r * Math.cos(i * Math.PI / 12), 5.0 + r * Math.sin(i * Math.PI / 12)]);
function base(b: Builder): void {
  set(b, PALE, () => { b.sweep(PLAN, true, string(BELT - 0.3, 0.6, 0.2)); b.sweep(PLAN, true, cornice(FRIEZE + 0.15, CORN - FRIEZE - 0.15, 0.5)); });
  set(b, LIME, () => PLAN.forEach((p, i) => { const { f, l } = run(p, PLAN[(i + 1) % PLAN.length]); if (l < 1.6) b.rect(f, 0, l, 0, FOOT, RZ + 0.05); }), MAT.ashlar);
  set(b, ROOF, () => {
    const holes = [...spec.wells.map(q => q.slice(0, 4)), [-H, -LOW, H, LOW], [-LOW, -H, LOW, H]].sort((p, q) => p[0] - q[0]);
    plateWith(b, -W, -W, W, W, RZ, holes); for (const [x0, y0, x1, y1, z] of spec.wells) plate(b, x0, y0, x1, y1, z);
    for (const f of FACES) b.poly([at(f, -PH, W - 0.1, RZ + 0.02), at(f, PH, W - 0.1, RZ + 0.02), at(f, PH, P - 0.4, RZ + 0.02), at(f, -PH, P - 0.4, RZ + 0.02)].reverse());
  }, MAT.roof);
  set(b, BRICK, () => { for (const [x0, y0, x1, y1, z] of spec.wells) { b.rect(face(90), y0, y1, x0, z, RZ); b.rect(face(270), -y1, -y0, -x1, z, RZ); b.rect(face(0), x0, x1, -y1, z, RZ); b.rect(face(180), -x1, -x0, y0, z, RZ); } }, MAT.brick);
  // the loading dock behind
  const f = FACES[SOUTH]; set(b, LIME, () => { b.box(f, -DS, DS, W, DD, FOOT, DZ); b.box(f, -DS - 0.1, DS + 0.1, W, DD + 0.12, DZ - 0.5, DZ + 0.02, { bottom: true }); }, MAT.ashlar);
  set(b, DARK, () => { for (let i = 0; i < 10; i++) { const c = -DS + (i + 0.5) * 2 * DS / 10; b.rect(f, c - 1.7, c + 1.7, DD + 0.02, 0, 4.4); } }, MAT.louver);
}
// ---- the tower ----
const rows = Array.from({ length: 6 }, (_, i): [number, number] => { const z = TOP - (5 - i) * STOREY; return [z - 1.02, z + 1.02]; });
/** Limestone frames round windows in a brick wall. */
const frames = (b: Builder, f: Face, d: number, cs: number[], rs: [number, number][], w: number) => set(b, PALE, () => { for (const c of cs) for (const [a, z] of rs) { b.box(f, c - w / 2 - 0.14, c + w / 2 + 0.14, d, d + 0.1, a - 0.18, a, { bottom: true }); b.band(f, [[c - w / 2, a], [c - w / 2, z], [c + w / 2, z], [c + w / 2, a]], [[c - w / 2 - 0.12, a], [c - w / 2 - 0.12, z + 0.12], [c + w / 2 + 0.12, z + 0.12], [c + w / 2 + 0.12, a]], d, d + 0.05); } });
/** An eight-sided window in a stone ring. */
function eye(b: Builder, f: Face, d: number, c: number, z: number): void {
  const oct = (r: number): P2[] => Array.from({ length: 9 }, (_, i) => { const a = (i + 0.5) * Math.PI / 4; return [c - r * Math.cos(a), z + r * Math.sin(a)]; });
  set(b, PALE, () => b.band(f, oct(0.4), oct(0.66), d, d + 0.08)); sheet(b, f, d + 0.015, oct(0.41).slice(0, 8).reverse());
}
function arms(b: Builder, f: Face): void {
  const wW = 1.3, cols = [0, 1, 2, 3, 4].map(i => UP - 1.6 - i * 2.75), lowRows: [number, number][] = [[19.1, 21.1], [22.2, 24.2]], sp = (cs: number[]) => cs.map((c): [number, number, number] => [c - wW / 2, c + wW / 2, 1]).sort((p, q) => p[0] - q[0]);
  for (const e of [-1, 1]) {   // the brick flanks of the two arms that this side sees
    const cs = cols.map(c => e * c), [s0, s1] = e < 0 ? [-UP, -H] : [H, UP], [l0, l1] = e < 0 ? [-LOW, -H] : [H, LOW], lo = [...cs, e * (LOW - 1.7), e * (LOW - 4.6)];
    set(b, BRICK, () => { rowsWall(b, f, H, l0, l1, RZ, LZ, lowRows, sp(lo), { bars: 2, depth: 0.2 }); rowsWall(b, f, H, s0, s1, LZ, BAL - 0.7, rows, sp(cs), { bars: 2, depth: 0.2 }); }, MAT.brick);
    frames(b, f, H, lo, lowRows, wW); frames(b, f, H, cs, rows, wW); for (const c of cs) eye(b, f, H, c, 45.2);
    set(b, PALE, () => { b.box(f, s0, s1, H, H + 0.12, 43.85, 44.1, { bottom: true }); b.box(f, s0, s1, H - 0.5, H + 0.14, BAL - 1.45, TER + 0.1, { bottom: true }); b.balustrade(f, s0, s1, H - 0.1, TER + 0.05, BAL - TER - 0.05, 0.5); for (let i = 0; i <= 5; i++) { const c = e * Math.min(UP - 0.3, UP - 0.25 - i * 2.75); b.box(f, c - 0.25, c + 0.25, H - 0.35, H + 0.12, TER, BAL + 0.02, { back: true }); } const [p0, p1] = e < 0 ? [-LOW, -UP] : [UP, LOW]; b.rect(FACES[(FACES.indexOf(f) + 2) % 4], -p1, -p0, -H + 0.4, LZ, 25.8); b.box(f, p0, p1, H - 0.4, H + 0.1, 25.2, 25.8, { back: true, bottom: true }); });
    // the attic behind the balustrade, with round-headed windows
    const cut = cs.map(c => window(b, f, AH, c, 1.25, TER + 0.95, 48.7, { rise: 0.62, lights: 2, bars: 2, depth: 0.2, frame: WHITE, sill: PALE }));
    set(b, LIME, () => { b.wall(f, AH, s0, s1, TER, AP - 0.3, cut); b.box(f, s0, s1, AH - 0.4, AH + 0.08, AP - 0.3, AP, { back: true, bottom: true }); b.box(f, s0, s1, AH, AH + 0.1, 50.2, 50.4, { bottom: true }); b.rect(FACES[(FACES.indexOf(f) + 2) % 4], -s1, -s0, -AH + 0.35, AZ, AP); }, MAT.ashlar);
    b.with({ color: PALE, mat: MAT.flute, ao: 0.8 }, () => b.rect(f, s0 + 0.5, s1 - 0.5, AH + 0.012, 50.55, 51.25));
  }
  // the end: brick shoulders, and a limestone front between them
  const sh = [-9.25, 9.25], side = [-5.8, 5.8], mid = [-2.33, 0, 2.33], d = UP + 0.35, S = 7.75, M = 3.95;
  set(b, BRICK, () => { for (const e of [-1, 1]) { const [a, c] = e < 0 ? [-H, -S] : [S, H]; rowsWall(b, f, UP, a, c, LZ, BAL - 0.7, rows, sp([e * 9.25]), { bars: 2, depth: 0.2 }); rowsWall(b, f, LOW, a, c, RZ, LP - 1.4, lowRows, sp([e * 9.25]), { bars: 2, depth: 0.2 }); } }, MAT.brick);
  frames(b, f, UP, sh, rows, wW); frames(b, f, LOW, sh, lowRows, wW); for (const c of sh) eye(b, f, UP, c, 45.2);
  set(b, PALE, () => { for (const e of [-1, 1]) { const [a, c] = e < 0 ? [-H, -S] : [S, H]; b.box(f, a, c, UP, UP + 0.12, 43.85, 44.1, { bottom: true }); b.box(f, a, c, UP - 0.4, UP + 0.14, BAL - 0.9, BAL, { bottom: true, back: true }); } });
  set(b, LIME, () => {
    for (const e of [-1, 1]) {
      const [a, c] = e < 0 ? [-S, -M] : [M, S]; rowsWall(b, f, d, a, c, LZ, AP - 0.3, [...rows, [48.0, 50.0]], sp([e * 5.8]), { bars: 2, depth: 0.25 }); b.box(f, a - 0.05, c + 0.05, d - 0.6, d + 0.1, AP - 0.3, AP, { back: true, bottom: true }); b.box(f, a, c, d, d + 0.14, 46.6, 46.95, { bottom: true });
      b.rect(f, ...(e < 0 ? [-AH, -S] : [S, AH]) as P2, UP, TER, AP - 0.1);
      b.box(f, a, c, d - 0.6, d - 0.3, AZ - 0.1, AP - 0.3, { back: true }); const box = (p: number, q: number, d0: number, d1: number, z0: number, z1: number, back = false) => b.box(f, Math.min(e * p, e * q), Math.max(e * p, e * q), d0, d1, z0, z1, { back }); box(S - 0.2, S, UP - 0.9, d - 0.004, LZ, AP - 0.3, true); box(M, M + 0.2, d - 0.6, d - 0.004, LZ, AP - 0.3); box(S - 0.2, S, LOW - 0.2, LOW + 0.296, RZ, LP - 0.25, true); box(S - 0.2, AH, UP - 0.4, UP - 0.004, TER, AP, true);
    }
    // the middle: three windows wide, a little back, between narrow piers, under three arches
    const m = d - 0.2, top = mid.map(c => window(b, f, m, c, 1.3, TER + 1.0, 48.9, { rise: 0.65, lights: 2, bars: 4, depth: 0.35, frame: WHITE, sill: null }));
    rowsWall(b, f, m, -M, M, LZ, 44.4, rows, sp(mid), { bars: 2, depth: 0.25 }); b.rect(f, -M, M, m, 44.4, TER); b.wall(f, m, -M, M, TER, FZ - 0.3, top); b.box(f, -M, M, d - 0.8, d, FZ - 0.3, FZ, { back: true, bottom: true });
    b.box(f, -M, M, d - 0.75, m - 0.4, AZ, FZ - 0.3, { back: true }); for (const e of [-1, 1]) b.box(f, e * M - 0.1, e * M + 0.1, d - 0.75, d - 0.002, AP - 0.3, FZ - 0.3, { back: true });
    for (const c of both([1.165, 3.5])) b.box(f, c - 0.22, c + 0.22, m, d + 0.02, LZ, 46.3); for (const c of mid) b.balustrade(f, c - 0.9, c + 0.9, m + 0.12, TER, 1.0, 0.36);
    // the lower arm's front and its parapet
    rowsWall(b, f, LOW + 0.3, -S, S, RZ, LP - 0.25, lowRows, sp([...side, ...mid]), { bars: 2, depth: 0.25 }); b.box(f, -S, S, LOW - 0.25, LOW + 0.2, LZ - 0.1, LP - 0.25, { back: true }); b.box(f, -S - 0.05, S + 0.05, LOW - 0.3, LOW + 0.4, LP - 0.25, LP, { back: true, bottom: true });
    for (const e of [-1, 1]) { const [a, c] = e < 0 ? [-H, -S] : [S, H]; b.box(f, a, c, LOW - 0.4, LOW + 0.1, LP - 1.4, LP - 0.5, { back: true, bottom: true }); }
  }, MAT.ashlar);
  b.with({ color: DARK, mat: MAT.plain }, () => { for (const c of mid) b.rect(f, c - 0.3, c + 0.3, d - 0.18, 44.85, 45.55); });
  b.with({ color: LIME, mat: MAT.carved, ao: 0.78 }, () => { for (const c of side) b.rect(f, c - 1.2, c + 1.2, d + 0.02, 44.8, 45.6); });
  b.with({ color: PALE, mat: MAT.flute, ao: 0.8 }, () => { for (const c of side) b.rect(f, c - 1.6, c + 1.6, d + 0.012, 50.6, 51.2); });
  // the shield and its garlands
  set(b, PALE, () => { const y = d + 0.12, q = (s: number, z: number, r: number): [number, number, number, number] => [...at(f, s, y, z), r]; const sh: P2[] = [[0, 50.9], [0.7, 51.5], [0.95, 52.6], [0.75, 53.7], [0.3, 54.1], [-0.3, 54.1], [-0.75, 53.7], [-0.95, 52.6], [-0.7, 51.5]]; b.extrude(f, sh, d - 0.6, d + 0.3); b.poly([...sh].reverse().map(([s, z]) => at(f, s, d - 0.6, z))); b.limb([q(-0.6, 53.9, 0.25), q(0, 54.3, 0.36), q(0.6, 53.9, 0.25)], 6); for (const e of [-1, 1]) b.limb([q(e * 0.9, 53.0, 0.24), q(e * 1.6, 52.1, 0.3), q(e * 2.3, 52.35, 0.26), q(e * 2.8, 51.9, 0.2), q(e * 2.8, 51.2, 0.08)], 6); });
}
const cross = (r: number, h: number): P2[] => turn([[-h, -r], [h, -r], [h, -h]]);
/** The crossing's brick and white terrace, the bays and the square over it, and their eagles and urns. */
function crossing(b: Builder): void {
  set(b, ROOF, () => { plate(b, -AH, -UP, AH, UP, AZ); for (const e of [-1, 1]) { plate(b, Math.min(e * AH, e * UP), -AH, Math.max(e * AH, e * UP), AH, AZ); plate(b, Math.min(e * H, e * LOW), -H, Math.max(e * H, e * LOW), H, LZ); plate(b, -H, Math.min(e * H, e * LOW), H, Math.max(e * H, e * LOW), LZ); } plate(b, -H, -UP, H, UP, TER); plate(b, -UP, -H, UP, H, TER); }, MAT.roof);
  const x = cross(XR, XH), t = cross(BR, BH), caps = (r: number, h: number, z: number) => { plate(b, -h, -r, h, r, z); for (const e of [-1, 1]) plate(b, Math.min(e * h, e * r), -h, Math.max(e * h, e * r), h, z); };
  set(b, BRICK, () => prism(b, x, TER, 52.4), MAT.brick);
  set(b, WHITE, () => { prism(b, x, 52.4, XZ + 0.1); b.sweep(x, true, string(52.2, 0.5, 0.16)); b.sweep(x, true, string(XZ - 0.35, 0.45, 0.16)); for (const [i, p] of x.entries()) { const { f, l } = run(p, x[(i + 1) % x.length]); if (l < 0.5) continue; if (l > 4) { const n = 5, g = l / n; for (let k = 0; k < n; k++) if (k % 2) b.balustrade(f, k * g, (k + 1) * g, -0.2, XZ, XP - XZ, 0.42); else b.box(f, k * g, (k + 1) * g, -0.4, 0, XZ, XP, { back: true }); for (const k of [1, 4]) { const [a, c] = at(f, k * g, -0.2, 0); b.lathe(a, c, [[0.2, XP], [0.18, XP + 0.12], [0.42, XP + 0.4], [0.42, XP + 0.65], [0.2, XP + 0.9], [0.01, XP + 0.95]], 8, [1, 1], 0, true); } } else b.box(f, 0, l, -0.4, 0, XZ, XP, { back: true }); } caps(XR, XH, XZ); });
  // the bays, with three windows each, against a brick square with a white head
  set(b, BRICK, () => mass(b, -Q, -Q, Q, Q, XZ, 65.0, { top: false }), MAT.brick);
  for (const f of FACES) {
    set(b, WHITE, () => { rowsWall(b, f, BR, -BH, BH, XZ, BP - 0.3, [[57.0, 60.4]], [[-2.75, -1.55, 1], [-0.6, 0.6, 1], [1.55, 2.75, 1]], { bars: 4, depth: 0.3 }); b.box(f, -BH - 0.06, BH + 0.06, BR - 0.5, BR + 0.1, BP - 0.3, BP, { back: true, bottom: true }); b.box(f, -BH, BH, BR, BR + 0.14, 61.0, 61.3, { bottom: true }); for (const e of [-1, 1]) b.box(f, e * 4.5 - 1.1, e * 4.5 + 1.1, BR, BR + 0.18, XZ, 61.0); });
    for (const c of both([1.075, 3.1])) set(b, WHITE, () => b.box(f, c - 0.25, c + 0.25, BR, BR + 0.1, 56.2, 61.0)); b.with({ color: WHITE, mat: MAT.carved, ao: 0.8 }, () => { for (const c of [-2.3, 0, 2.3]) b.rect(f, c - 0.75, c + 0.75, BR + 0.015, 61.9, 63.2); });
  }
  set(b, WHITE, () => { prism(b, t, XZ, XZ + 0.02); for (const f of FACES) { for (const e of [-1, 1]) { b.rect(f, ...(e < 0 ? [-BR, -Q + 0.5] : [Q - 0.5, BR]) as P2, BH, XZ, BP); } } caps(BR, BH, BP - 0.001); });
  set(b, WHITE, () => { mass(b, -Q, -Q, Q, Q, 65.0, QP - 0.02); b.sweep(turn([[-Q, -Q]]), true, string(64.9, 0.4, 0.14)); b.sweep(turn([[-Q, -Q]]), true, string(QP - 0.6, 0.6, 0.2)); });
  b.with({ color: WHITE, mat: MAT.carved, ao: 0.8 }, () => { for (const f of FACES) for (const e of [-1, 1]) b.rect(f, e * 7.1 - 1.0, e * 7.1 + 1.0, Q + 0.015, 65.6, 66.8); });
  // eagles on globes at the terrace's four corners, and lamps at the square's
  for (const [i, k] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const cx = i * 9.5, cy = k * 9.5, a = Math.atan2(k, i), s: P2 = [-Math.sin(a), Math.cos(a)], o: P2 = [Math.cos(a), Math.sin(a)], q = (u: number, v: number, z: number, r: number): [number, number, number, number] => [cx + s[0] * u + o[0] * v, cy + s[1] * u + o[1] * v, z, r];
    set(b, WHITE, () => {
      mass(b, cx - 1.0, cy - 1.0, cx + 1.0, cy + 1.0, XZ, 56.2); b.lathe(cx, cy, [[0.6, 56.2], [0.4, 56.4], [0.65, 56.7], [0.75, 57.1], [0.65, 57.5], [0.25, 57.8]], 12, [1, 1], 0, true);
      b.limb([q(0, -0.1, 57.5, 0.22), q(0, 0, 58.2, 0.42), q(0, 0.1, 59.2, 0.4), q(0, 0.16, 59.75, 0.22), q(0, 0.25, 60.1, 0.24), q(0, 0.6, 60.0, 0.05)], 7);
      const g = face(a * 180 / Math.PI + 90, cx, cy); for (const e of [-1, 1]) for (const w of [[[0.2, 59.5], [0.8, 60.1], [1.5, 60.3], [1.45, 59.6]], [[0.2, 59.5], [1.45, 59.6], [1.2, 58.8], [0.25, 58.5]], [[0.25, 58.5], [1.2, 58.8], [0.8, 58.1], [0.3, 57.9]]]) b.extrude(g, (e < 0 ? w : [...w].reverse()).map(([s0, z]): P2 => [e * s0, z]), -0.2, 0.0), b.extrude(face(a * 180 / Math.PI + 270, cx, cy), (e > 0 ? w : [...w].reverse()).map(([s0, z]): P2 => [-e * s0, z]), 0.0, 0.2);
      const ux = i * 6.0, uy = k * 6.0; mass(b, ux - 0.75, uy - 0.75, ux + 0.75, uy + 0.75, QP - 0.4, 68.6); b.lathe(ux, uy, [[0.32, 68.6], [0.22, 68.9], [0.52, 69.3], [0.52, 70.5], [0.62, 70.6], [0.4, 70.9], [0.12, 71.2], [0.01, 71.5]], 10);
    });
  }
}
/** The eight-sided lantern with its tall grilles, its stepped top, and the metal crown. */
function lantern(b: Builder): void {
  const z0 = QP - 0.3, half = LR * Math.tan(Math.PI / 8), oct = (r: number): P2[] => Array.from({ length: 8 }, (_, i) => { const a = (i - 0.5) * Math.PI / 4, k = r / Math.cos(Math.PI / 8); return [k * Math.cos(a), k * Math.sin(a)]; });
  for (let i = 0; i < 8; i++) {
    const f = face(i * 45), axis = i % 2 === 0, holes: Opening[] = axis ? ([{ c: 0, w: 1.05, z0: 69.6, z1: 74.2, rise: 0.52, depth: 0.4, fill: 'open' }, ...[-1, 1].map((e): Opening => ({ c: e * 1.12, w: 0.72, z0: 69.6, z1: 73.9, depth: 0.4, fill: 'open' }))] as Opening[]).sort((p, q) => p.c - q.c) : [{ c: 0, w: 0.9, z0: 70.4, z1: 73.6, rise: 0.45, depth: 0.4, fill: 'open' }];
    set(b, WHITE, () => { b.wall(f, LR, -half, half, z0, LC - 1.4, holes); for (const e of [-1, 1]) for (const [c, w, p] of [[1.95, 0.5, 0.28], [2.42, 0.42, 0.42]]) b.box(f, e * c - w / 2, e * c + w / 2, LR, LR + p, z0, LC - 1.5); b.box(f, -half, half, LR, LR + 0.3, z0, 69.0); });
    set(b, DARK, () => b.rect(f, -1.6, 1.6, LR - 0.4, 69.5, 74.8));
    set(b, WHITE, () => { for (const o of holes) { const n = Math.round((o.z1 + (o.rise ?? 0) - o.z0) / 0.62), h = (o.z1 + (o.rise ?? 0) - o.z0) / n; for (let k = 0; k < n; k++) for (const e of [-1, 1]) { const za = o.z0 + k * h, r = k === n - 1 && o.rise ? 0.55 : 1; b.beam(at(f, o.c - e * o.w / 2, LR - 0.18, za), at(f, o.c + e * o.w / 2 * r, LR - 0.18, za + h * r), 0.1, 0.08, [f.dx, f.dy, 0]); } b.box(f, o.c - o.w / 2 - 0.08, o.c + o.w / 2 + 0.08, LR, LR + 0.1, o.z0 - 0.16, o.z0, { bottom: true }); } });
    b.with({ color: WHITE, mat: MAT.carved, ao: 0.8 }, () => b.rect(f, -1.6, 1.6, LR + 0.015, 75.5, 76.5));
    // the ribs on the stepped top
    set(b, WHITE, () => { for (const c of [-1.3, 0, 1.3]) b.box(f, c - 0.24, c + 0.24, R2 - 0.2, R2 + 0.75, LC, 80.6); for (const c of [-0.95, 0, 0.95]) b.box(f, c - 0.2, c + 0.2, R3 - 0.2, R3 + 0.55, Z2, Z3 - 1.1); });
  }
  set(b, WHITE, () => {
    b.sweep(oct(LR), true, [[0, LC - 1.7], [0.45, LC - 1.65], [0.45, LC - 1.0], [0.55, LC - 0.8], [0.8, LC - 0.45], [0.8, LC - 0.1], [-0.4, LC]]);
    b.stack(0, 0, 8, [[LR + 0.2, LC - 0.05], [R2 + 0.35, LC], [R2 + 0.35, 79.6], [R2 + 0.05, 79.8], [R2, Z2 - 0.3], [R2 + 0.15, Z2 - 0.25], [R2 + 0.15, Z2], [R3 + 0.1, Z2 + 0.02], [R3, Z3 - 0.4], [R3 + 0.14, Z3 - 0.3], [R3 + 0.14, Z3], [0.01, Z3 + 0.1]]);
    for (const [x, y] of oct(LR + 0.1)) urn(b, x, y, LC - 0.05, 1.7, 8);
  });
  set(b, COPPER, () => {   // # heuristic: the crown's hoops, and the height of its point from the building's published 287 ft
    const ring = (r: number, z: number): P3[] => Array.from({ length: 17 }, (_, i) => [r * Math.cos(i * Math.PI / 8), r * Math.sin(i * Math.PI / 8), z]);
    for (const [r, z] of [[3.0, Z3 + 0.15], [2.75, Z3 + 0.75], [1.9, Z3 + 1.35]]) { const p = ring(r, z); for (let i = 0; i < 16; i++) b.beam(p[i], p[i + 1], 0.1, 0.1, [0, 0, 1]); }
    for (let i = 0; i < 16; i++) { const c = Math.cos(i * Math.PI / 8), s = Math.sin(i * Math.PI / 8); b.limb([[3.0 * c, 3.0 * s, Z3 + 0.1, 0.05], [2.75 * c, 2.75 * s, Z3 + 0.75, 0.05], [1.9 * c, 1.9 * s, Z3 + 1.35, 0.05], [0.1 * c, 0.1 * s, Z3 + 1.65, 0.05]], 4); }
    b.limb([[0, 0, Z3, 0.09], [0, 0, 87.5, 0.04]], 5);
  }, MAT.metal);
}
const inset = (x0: number, y0: number, x1: number, y1: number, z: number): number[] => [x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, z - 0.4];
export const CUSTOM_HOUSE_NEAR: NearModel = {
  id: 'custom-house-near', place: spec.place as NearModel['place'], square: [-44, -46, 44, 44], reach: 62, height: 88, near: 3600, make: 6500, stands: [0, 46], clear: -1.5, sunk: true, over: 6,
  steps: b => [...FACES.map((_, i) => () => side(b, i)), () => base(b), ...FACES.map(f => () => arms(b, f)), () => crossing(b), () => lantern(b)],
  boxes: () => [inset(-W, -W, W, 10.7, RZ), inset(-W, 24.2, W, W, RZ), inset(-W, 10, -16.7, 25, RZ), inset(-11, 10, 11, 25, RZ), inset(16.7, 10, W, 25, RZ), inset(-H, -LOW, H, LOW, LZ), inset(-LOW, -H, LOW, H, LZ), inset(-H, -UP, H, UP, TER), inset(-UP, -H, UP, H, TER), inset(-AH, -UP, AH, UP, AP), inset(-UP, -AH, UP, AH, AP),
    inset(-XR, -XH, XR, XH, XZ), inset(-XH, -XR, XH, XR, XZ), inset(-BR, -BH, BR, BH, BP), inset(-BH, -BR, BH, BR, BP), inset(-Q, -Q, Q, Q, QP), inset(-LR, -3, LR, 3, LC), inset(-3, -LR, 3, LR, LC), inset(-4.9, -4.9, 4.9, 4.9, LC), inset(-R2, -R2, R2, R2, Z2 - 1)],
};
