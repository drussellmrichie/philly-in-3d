/**
 * The PSFS Building in detail (docs/design/landmarks.md, "Landmarks in detail"): its measured slabs, roofs, and sign boards
 * (psfs.json, from the City's 2025 LiDAR), with the granite base and its round corner, the limestone piers and bands of
 * windows, the black shaft, the letters, and the mast read from its sources and photographs. The dressing is illustrative.
 */
import spec from './psfs.json';
import { at, Builder, face, MAT, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, parapet, plate, run, sides } from '../detail/order';
import { pane, rowsWall, stroke } from '../detail/storeys';

const LIME: RGB = [214, 205, 186], BUFF: RGB = [172, 156, 130], BLACK: RGB = [54, 56, 61], GRANITE: RGB = [70, 72, 77], ROOF: RGB = [150, 147, 140], STEEL: RGB = [150, 156, 160], BLUE: RGB = [30, 88, 160], WHITE: RGB = [246, 245, 240], RED: RGB = [186, 58, 44], SLOT: RGB = [26, 28, 32];
const [TX0, TY0, TX1, TY1, TZ] = spec.tower, [SX0, SY0, SX1, SY1] = spec.shaft, [BX, BZ] = spec.base, [WX, WZ] = spec.wing, HIGH = spec.high;
// Rule, from the photographs (# heuristic): storeys of one height from the overhang's foot to the board room; the piers' spacing and
// width; and where the granite, the banking hall's windows, and the shops begin and end
const HANG = 35, STOREY = 3.58, BOARD = HANG + 27 * STOREY, BAY = 5.5, PIER = 0.45, OUT = 0.38, FOOT = -3, HALL = [8.2, 16.6], CORNER = 4.5, BELT = 27.4, BACK = 43.3;
const PIERS = Array.from({ length: 7 }, (_, i) => TY1 - 2 - (6 - i) * BAY);
const sill = (n: number): [number, number] => { const z = HANG + (n - 6) * STOREY; return n === 21 ? [z + 1.7, z + 2.3] : [z + 1.0, z + 2.95]; };
const floors = (a: number, c: number) => Array.from({ length: c - a + 1 }, (_, i) => sill(a + i));
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
/** The tower's flank towards 12th Street (east) or the west: s runs along it, northward on the east side and southward on the west. */
const flank = (east: boolean) => ({ f: face(east ? 90 : 270), d: east ? TX1 : -TX0, s: (y: number) => (east ? y : -y) });

function tower(b: Builder, east: boolean): void {
  const { f, d, s } = flank(east), foot = east ? BELT : WZ - 0.5, wall = (y0: number, y1: number, z0: number, z1: number, rows: [number, number][], spans: [number, number, number][], mat: Builder['mat'] = MAT.brick) =>
    set(b, BUFF, () => rowsWall(b, f, d, Math.min(s(y0), s(y1)), Math.max(s(y0), s(y1)), z0, z1, rows, spans), mat);
  const span = (y0: number, y1: number, n = 4): [number, number, number] => [Math.min(s(y0), s(y1)), Math.max(s(y0), s(y1)), n];
  const all = floors(east ? 4 : 6, 32), low = east ? TZ : HIGH;
  // the bay beside the shaft, the six between the piers, and the short end that hangs out over Market Street
  const edges = [TY0, ...PIERS];
  for (let i = 0; i < 7; i++) {
    const a = edges[i] + (i ? PIER : 0), c = edges[i + 1] - PIER, open = east && i >= 4;
    // the top storey's windows: metal, taller, and left out of a few bays, as on the photographs
    const top: [number, number][] = !open && !(east ? i === 3 : i >= 5) ? [[BOARD + 0.7, BOARD + 3.5]] : [];
    wall(a, c, foot, open ? BOARD : HIGH, [...all, ...top], [span(a + (i ? 0.12 : 0.5), c - 0.12)]);
  }
  wall(PIERS[6] + PIER, TY1, HANG, east ? BOARD : HIGH, floors(6, 32), [span(PIERS[6] + PIER + 0.1, TY1 - 0.02, 1)]);
  set(b, LIME, () => PIERS.forEach((y, i) => {
    b.box(f, s(y) - PIER, s(y) + PIER, d - 0.1, d + OUT, foot, east && i > 3 ? BOARD - 0.3 : HIGH + 0.15);
    if (east && i === 6 || !east && i === 6) b.rect(f, Math.min(s(y), s(BACK)), Math.max(s(y), s(BACK)), d, foot, HANG);
  }));
  if (east) {   // the board room's windows, set back behind a terrace, under a thin slab
    const y0 = PIERS[3] + PIER, e = d - 2.4;
    set(b, STEEL, () => { b.with({ mat: MAT.sash, color: [0, 32, 140] }, () => b.poly([at(f, y0, e, BOARD + 0.4), at(f, TY1 - 2.4, e, BOARD + 0.4), at(f, TY1 - 2.4, e, low - 0.7), at(f, y0, e, low - 0.7)], [[0, 0], [11, 0], [11, 1], [0, 1]])); plate(b, TX1 - 12.4, y0, d, TY1, BOARD); b.box(f, y0, TY1 + 0.5, e - 1, d + 0.4, low - 0.7, low - 0.35, { back: true, bottom: true }); });
    set(b, BUFF, () => { b.rect(face(180), -d, -e, y0, BOARD, HIGH); b.box(f, y0, TY1, d - 0.3, d + 0.02, BOARD, BOARD + 0.4, { back: true }); });
  }
}
function market(b: Builder): void {   // the front on Market Street: bands of windows from side to side
  const f = face(180), s0 = -TX1, s1 = -TX0, rows = floors(6, 32);
  set(b, BUFF, () => rowsWall(b, f, TY1, s0, s1, HANG + 0.5, BOARD, rows, [[s0 + 0.02, s1 - 0.02, 20]]), MAT.brick);
  set(b, LIME, () => { b.box(f, s0 - 0.12, s1 + 0.1, BACK - 1, TY1 + 0.12, HANG - 0.35, HANG + 0.55, { bottom: true }); });
  const mid = -TX1 + 12.4;   // the board room's glass to the corner, then brick up to the higher roof
  set(b, STEEL, () => b.with({ mat: MAT.sash, color: [0, 32, 140] }, () => b.poly([at(f, s0 + 2.4, TY1 - 2.4, BOARD + 0.4), at(f, mid, TY1 - 2.4, BOARD + 0.4), at(f, mid, TY1 - 2.4, TZ - 0.7), at(f, s0 + 2.4, TY1 - 2.4, TZ - 0.7)], [[0, 0], [7, 0], [7, 1], [0, 1]])));
  set(b, BUFF, () => { rowsWall(b, f, TY1, mid, s1, BOARD, HIGH, [[BOARD + 0.6, BOARD + 3.6]], [[mid + 0.2, s1 - 0.02, 9]]); b.rect(face(90), TY1 - 2.4, TY1, -mid, BOARD, HIGH); b.box(f, s0, mid, TY1 - 0.3, TY1 + 0.02, BOARD, BOARD + 0.4, { back: true }); }, MAT.brick);
  set(b, STEEL, () => { b.box(f, s0 - 0.4, mid, TY1 - 3.4, TY1 + 0.5, TZ - 0.7, TZ - 0.35, { back: true, bottom: true }); });
  // the fourth and fifth floors under the overhang, set back, their windows in groups; and the wing's to the west
  const low = (a: number, c: number, d: number, top: number, g: number) => {
    const w = (c - a) / g, spans = Array.from({ length: g }, (_, i): [number, number, number] => [a + i * w + 0.35, a + (i + 1) * w - 0.35, 5]);
    set(b, LIME, () => rowsWall(b, f, d, a, c, BELT, top, [sill(4), sill(5)], spans), MAT.ashlar);
    set(b, GRANITE, () => rowsWall(b, f, d, a, c, BZ - 1.6, BELT, [[BZ - 0.6, BZ + 1.5]], spans), MAT.iron);
  };
  low(s0, s1, BACK, HANG, 4); low(s1, -WX, BACK, WZ, 3);
}
/** The black brick shaft of lifts and stairs across the tower's south end, its three tops, and the open floors under its crown. */
function shaft(b: Builder): void {
  const rows = [...floors(4, 33), [HANG + 28 * STOREY + 1.2, HANG + 28 * STOREY + 2.4] as [number, number]], [a, c, e] = spec.shaft_tops, foot = FOOT;
  const E = face(90), W = face(270), S = face(0), N = face(180), step = -14.2, up = 3.6;
  set(b, BLACK, () => {
    rowsWall(b, E, SX1, SY0, SY1, foot, 139.6, rows, [[SY1 - 8.7, SY1 - 0.35, 8]]); rowsWall(b, W, -SX0, -SY1, -SY0, foot, e, rows, [[-SY1 + 1.7, -SY1 + 5, 3], [-SY0 - 4.6, -SY0 - 1.3, 3]]);
    rowsWall(b, N, SY1, -SX1, -TX1, foot, 139.6, rows, [[-SX1 + 1.1, -SX1 + 3.3, 2]]); b.rect(N, -TX1, -up, SY1, HIGH - 1, 139.6); rowsWall(b, N, SY1, -TX0, -SX0, WZ - 0.5, e, rows.slice(2), [[-TX0 + 5, -TX0 + 6.6, 2], [-SX0 - 3.2, -SX0 - 1.6, 2]]);
    rowsWall(b, S, -SY0, SX0, -12.5, foot, e, rows, [[SX0 + 0.5, -14.2, 4]]); rowsWall(b, S, -SY0, 13.8, SX1, foot, 139.6, rows, [[14.8, SX1 - 0.5, 3]]);
    b.box(S, -12.5, 13.8, -SY0 - 0.2, -SY0 + 0.45, foot, c - 0.2);
    // the crown's open floors: bands with dark gaps between them
    for (const [z0, z1] of [[140.9, 143.2], [144.4, 147.4]]) mass(b, up, SY0, SX1, SY1, z0, z1, { bottom: true });
    mass(b, step, SY0 + 0.05, up, SY1 - 0.05, 136, c); mass(b, SX0, SY0, step, SY1, e - 0.6, e); plate(b, up, SY0, SX1, SY1, 139.6);
  });
  set(b, SLOT, () => mass(b, up, SY0 + 1.1, SX1 - 1.1, SY1 - 1.1, 139.6, 147.4));
  set(b, BLACK, () => { for (const [x, y] of [[SX1 - 0.5, SY0 + 0.5], [SX1 - 0.5, SY1 - 0.5], [SX1 - 0.5, 0]]) mass(b, x - 0.45, y - 0.45, x + 0.45, y + 0.45, 139.6, 147.4); });
  set(b, [122, 132, 138], () => { mass(b, up, SY0, SX1, SY1, 147.4, a); }, MAT.metal);
  set(b, [206, 212, 214], () => { for (const { f, s0, s1, d } of sides(up, SY0, SX1, SY1)) { const n = Math.round((s1 - s0) / 1.9); for (let i = 0; i < n; i++) { const s = s0 + (i + 0.5) * (s1 - s0) / n; b.rect(f, s - 0.42, s + 0.42, d + 0.03, 148.1, 149); } } });
  set(b, [64, 74, 82], () => { for (const { f, s0, s1, d } of sides(up, SY0, SX1, SY1)) { const n = Math.round((s1 - s0) / 1.9); for (let i = 0; i < n; i++) { const s = s0 + (i + 0.5) * (s1 - s0) / n; b.rect(f, s - 0.27, s + 0.27, d + 0.05, 148.25, 148.85); } } });
  set(b, ROOF, () => { plate(b, up, SY0, SX1, SY1, a + 0.02); plate(b, step, SY0, up, SY1, c + 0.02); plate(b, SX0, SY0, step, SY1, e + 0.02); }, MAT.roof);
}
/** The granite base with its round corner: shops, a band, the banking hall's tall windows, and the plain wall over them. */
function base(b: Builder): void {
  const y1 = TY1 - 0.3, arc = Array.from({ length: 13 }, (_, i): P2 => { const t = i / 12 * Math.PI / 2; return [BX - CORNER + CORNER * Math.cos(t), y1 - CORNER + CORNER * Math.sin(t)]; });
  const path: P2[] = [[BX, SY1], ...arc, [WX, y1]], band = (p: P2[]) => b.sweep(path, false, p);
  set(b, GRANITE, () => { band([[0, FOOT], [0, 0.7], [-0.3, 0.7]]); band([[-0.3, 4.4], [0, 4.4], [0, HALL[0]], [-0.3, HALL[0]]]); band([[-0.3, HALL[1]], [0, HALL[1]], [0, BZ], [-0.5, BZ], [-0.5, BZ - 1]]); }, MAT.iron);
  // the glass, once round the corner in one line of panes
  let u = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const { f, l } = run(path[i], path[i + 1]), n = l / 1.55;
    for (const [z0, z1, rows, bars] of [[0.7, 4.4, 1, 0], [HALL[0], HALL[1], 1, 3]] as const) b.with({ mat: MAT.sash, color: [0, bars * 32, 155] }, () => b.poly([at(f, 0, -0.28, z0), at(f, l, -0.28, z0), at(f, l, -0.28, z1), at(f, 0, -0.28, z1)], [[u, 0], [u + n, 0], [u + n, rows], [u, rows]]));
    u += n;
  }
  set(b, GRANITE, () => {
    const E = face(90), N = face(180);
    for (const [f, d, list] of [[E, BX, [SY1 + 0.6, ...PIERS.slice(0, 5).map(y => y + 2.6)]], [N, y1, [-BX + CORNER + 1.2, -7.5, -1.5, 4.5, 11.2, -WX - 0.5]]] as const) for (const s of list) {
      b.box(f, s - 0.55, s + 0.55, d - 0.3, d + 0.01, HALL[0], HALL[1]); b.box(f, s - 0.55, s + 0.55, d - 0.3, d + 0.01, 0.7, 4.4);
    }
    // the tower's foot over the base, with a low strip of windows
    rowsWall(b, E, TX1 + 0.3, SY1, BACK, BZ - 0.4, BELT, [[BZ + 0.2, BZ + 1.4]], [[SY1 + 0.3, BACK - 0.1, 26]]); b.rect(N, -TX1 - 0.3, -TX1, BACK, BZ - 0.4, BELT);
    plate(b, TX1, SY1, TX1 + 0.3, BACK, BELT);
  }, MAT.iron);
  // the entrance hall's tall window on Market Street, and the canopy
  set(b, STEEL, () => { pane(b, face(180), y1 + 0.06, 12.2, 20.6, 0.6, 16.6, { lights: 5, bars: 6, dark: true, depth: 0.1 }); const [x0, x1, y, z] = spec.canopy; mass(b, x0, y1 - 0.2, x1, y, z - 0.55, z, { bottom: true }); }, MAT.metal);
  set(b, ROOF, () => { plate(b, TX1, SY1, BX, y1 - CORNER, BZ - 0.6); plate(b, TX1 - 3, BACK - 4, BX - CORNER + 0.2, y1, BZ - 0.6); b.poly([[BX - CORNER, y1 - CORNER, BZ - 0.6], ...arc.map(([x, y]): P3 => [x, y, BZ - 0.6])]); plate(b, WX, SY1, TX0, BACK + 0.2, WZ - 0.5); plate(b, TX0, BACK - 0.5, TX1, y1, BZ - 0.6); plate(b, WX, BACK - 0.5, TX0, y1, BZ - 0.6); }, MAT.roof);
  set(b, LIME, () => { b.rect(face(270), -BACK - 0.2, -SY0, -WX, BZ, WZ); b.box(face(180), -TX0, -WX, BACK - 0.2, BACK + 0.25, WZ - 0.5, WZ + 0.1, { back: true }); }); set(b, GRANITE, () => { b.rect(face(270), -y1, -SY0, -WX, FOOT, BZ); b.rect(face(0), WX, SX0 + 0.2, -SY0, FOOT, WZ); }, MAT.iron);
  set(b, [128, 132, 134], () => { for (const [x0, yy0, x1, yy1, z] of spec.wing_plant) mass(b, x0, yy0, x1, yy1, WZ - 0.5, z); }, MAT.metal);
}
/** The annex south of the shaft: plain granite with bands of windows. */
function annex(b: Builder): void {
  spec.annex.forEach(([x0, y0, x1, y1, z], i) => {
    if (i > 1) { set(b, ROOF, () => mass(b, x0, y0, x1, y1, 18, z), MAT.metal); return; }
    const rows = Array.from({ length: Math.floor((z - 5.6) / 3.9) }, (_, k): [number, number] => [6 + k * 3.9, 7.9 + k * 3.9]);
    for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) { const n = Math.max(1, Math.round((s1 - s0) / 5.6)), w = (s1 - s0) / n; set(b, GRANITE, () => { b.rect(f, s0, s1, d, FOOT, 0); rowsWall(b, f, d, s0, s1, 0, z, [[0.8, 4], ...rows], Array.from({ length: n }, (_, k): [number, number, number] => [s0 + k * w + 0.5, s0 + (k + 1) * w - 0.5, 4]), { dark: true }); }, MAT.iron); }
    set(b, GRANITE, () => parapet(b, x0, y0, x1, y1, z - 0.4, z + 0.5, 0.35)); set(b, ROOF, () => plate(b, x0, y0, x1, y1, z), MAT.roof);
  });
}
// ---- the sign ----
const H = 8.2, T = 0.68, arcs = (cx: number, cz: number, r: number, a: number, c: number, n = 14): P2[] => Array.from({ length: n + 1 }, (_, i) => { const t = (a + (c - a) * i / n) * Math.PI / 180; return [cx + r * Math.cos(t), cz + r * Math.sin(t)] as P2; });
const S = [...arcs(2.25, H - T / 2 - 1.93, 1.93, 8, 232), ...arcs(2.25, T / 2 + 1.93, 1.93, 52, -172)];
const LETTERS: Record<string, { w: number; lines: P2[][] }> = {
  P: { w: 4.8, lines: [[[T / 2, 0], [T / 2, H]], [[T, H - T / 2], ...arcs(2.55, 5.72, 2.14, 90, -90), [T, 3.58]]] },
  S: { w: 4.5, lines: [S] },
  F: { w: 4.3, lines: [[[T / 2, 0], [T / 2, H]], [[T, H - T / 2], [4.3, H - T / 2]], [[T, 4.1], [3.7, 4.1]]] },
};
function sign(b: Builder): void {
  const [z0, z1] = spec.sign.z, [w0, w1] = spec.sign.west as P2[], [e0, e1] = spec.sign.east as P2[];
  const nose = Array.from({ length: 7 }, (_, i): P2 => { const t = i / 6; return [e1[0] + (w0[0] - e1[0]) * t, e1[1] + 1.1 * Math.sin(Math.PI * t)]; }), line: P2[] = [e0, ...nose, w1];
  set(b, BLUE, () => b.sweep(line, false, [[0, z0], [0, z1], [-0.35, z1]]));
  set(b, [22, 72, 138], () => { for (const [p, q] of [[e0, e1], [w0, w1]] as const) { const { f, l } = run(p, q); for (let s = 0.5; s < l; s += 1.05) b.box(f, s - 0.06, s + 0.06, 0, 0.07, z0, z1); } });
  set(b, [92, 98, 104], () => b.sweep([...line].reverse(), false, [[0.35, z0], [0.35, z1]]), MAT.metal);
  for (const [p, q] of [[e0, e1], [w0, w1]] as const) {
    const { f, l } = run(p, q);
    [0.1, 0.37, 0.64, 0.9].forEach((k, i) => {
      const { w, lines } = LETTERS['PSFS'[i]], o = l * k - w / 2, move = (g: P2[]) => g.map(([s, z]): P2 => [o + s, z0 - 0.15 + z]);
      set(b, [52, 66, 88], () => { for (const z of [1.2, 3.4, 5.8]) b.box(f, o - 0.7, o + w + 0.5, 0.05, 0.5, z0 + z, z0 + z + 0.1, { bottom: true }); }, MAT.metal);
      set(b, WHITE, () => { for (const g of lines) stroke(b, f, move(g), T, 0.5, 1.0); });
    });
    set(b, STEEL, () => { for (let s = 1; s < l; s += 5.6) { b.box(f, s - 0.12, s + 0.12, -0.5, -0.2, HIGH - 0.4, z0 + 0.3, { back: true }); b.beam([...at(f, s, -0.3, z1 - 1)] as P3, [...at(f, s, -4, HIGH)] as P3, 0.14, 0.14, [0, 0, 1]); } }, MAT.metal);
  }
}
/** The television tower on the shaft: a lattice in bands of red and white. */
function mast(b: Builder): void {
  const [cx, cy, half, z0, z1] = spec.mast, r = (z: number) => { const t = (z - z0) / (z1 - z0); return t < 0.32 ? half + (0.75 - half) * t / 0.32 : 0.75 + (0.22 - 0.75) * (t - 0.32) / 0.68; };
  const zs: number[] = []; for (let z = z0; z < z1 - 1; z += Math.max(1.9, r(z) * 1.7)) zs.push(z); zs.push(z1);
  const c = (i: number, z: number): P3 => { const q = r(z), [x, y] = [[-1, -1], [1, -1], [1, 1], [-1, 1]][i % 4]; return [cx + x * q, cy + y * q, z]; };
  for (let k = 0; k + 1 < zs.length; k++) set(b, Math.floor((zs[k] - z0) / 11.3) % 2 ? WHITE : RED, () => {
    const w = 0.12 + r(zs[k]) * 0.05;
    for (let i = 0; i < 4; i++) { const out: P3 = [[0, -1, 0], [1, 0, 0], [0, 1, 0], [-1, 0, 0]][i] as P3; b.beam(c(i, zs[k]), c(i, zs[k + 1]), w * 1.5, w * 1.5, out); b.beam(c(i, zs[k]), c(i + 1, zs[k + 1]), w * 0.8, w * 0.8, out); b.beam(c(i, zs[k + 1]), c(i + 1, zs[k + 1]), w * 0.8, w * 0.8, out); }
  });
}
function roofs(b: Builder): void {
  const y = PIERS[3] + PIER;
  set(b, ROOF, () => { plate(b, TX0, TY0, TX1, y, HIGH - 0.5); plate(b, TX0, y, TX1 - 12.4, TY1, HIGH - 0.5); plate(b, TX1 - 12.4, y, TX1 + 0.4, TY1 + 0.5, TZ - 0.33); }, MAT.roof);
  set(b, BUFF, () => { b.rect(face(180), -TX1 + 0.1, -TX1 + 12.4, y, TZ - 0.4, HIGH); b.rect(face(90), y, TY1, TX1 - 12.4, TZ - 0.4, HIGH); for (const [f, d, a, c] of [[face(270), TX1 - 0.3, -y, -TY0], [face(90), TX0 + 0.3, TY0, TY1], [face(0), -TY1 + 0.3, TX0, TX1 - 12.4]] as const) b.rect(f, a, c, f.dx < 0 ? -d : d, HIGH - 0.5, HIGH); });
  set(b, LIME, () => { b.box(face(90), TY0, y, TX1 - 0.3, TX1 + 0.04, HIGH, HIGH + 0.12, { back: true }); b.box(face(270), -TY1, -TY0, -TX0 - 0.3, -TX0 + 0.04, HIGH, HIGH + 0.12, { back: true }); });
}

const near: NearModel = {
  id: 'psfs-near', place: spec.place as NearModel['place'], square: [-24, -51, 24, 53], roofs: 'psfs', reach: 52, height: 230, stands: [21, 30], near: 9000, make: 14000,
  boxes: () => [[TX0 + 0.5, TY0, TX1 - 0.5, TY1 - 0.6, HIGH - 1, HANG], [TX0 + 0.5, TY0, TX1 - 0.5, BACK - 0.6, HANG], [SX0 + 0.5, SY0 + 0.5, SX1 - 0.6, SY1 - 0.5, 143], [4, SY0 + 0.6, SX1 - 1.2, SY1 - 1.2, 149.5, 143], [WX + 0.5, SY1, BX - 5, TY1 - 1, BZ - 1], [BX - 6, SY1, BX - 0.5, TY1 - 5, BZ - 1], [WX + 0.5, SY1, TX0, BACK - 0.5, WZ - 1],
    ...spec.annex.slice(0, 2).map(([x0, y0, x1, y1, z]) => [x0 + 0.5, y0 + 0.5, x1 - 0.5, y1 - 0.5, z - 0.6])],
  steps: b => [() => { b.foot = 0; tower(b, true); }, () => tower(b, false), () => { market(b); roofs(b); }, () => shaft(b), () => { base(b); annex(b); }, () => { sign(b); mast(b); }],
};
export const PSFS_NEAR = near;
