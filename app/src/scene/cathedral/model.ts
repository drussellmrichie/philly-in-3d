/**
 * The Cathedral Basilica of Saints Peter and Paul in detail (detail/near.ts): its nave, transept, aisles, apse, chapels, and
 * domed crossing as the City's 2025 LiDAR measures them (cathedral.json), dressed with the front's giant order, the drum's
 * twelve windows, and the ribbed copper read from photographs. The walls are nearly blind at the street, as the real ones
 * are. The dressing is illustrative (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './cathedral.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { arc, arcWall, blind, cross, keepIn, niche, outline, pane, ribs, slab, surround } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { cornice, entablature, mass, plate, sides, string } from '../detail/order';

const { nave: N, aisle: A, dome: D } = spec, [TX0, TX1, TY, TE, TR, TM] = spec.transept, [WX0, , WY, WZ] = spec.wing, [PX, PY, PR, PE, PT] = spec.apse, [FX, FY, FR, FE, FM] = spec.font;
const STONE: RGB = [168, 131, 113], RUBBLE: RGB = [143, 122, 111], GRANITE: RGB = [186, 184, 180], GREEN: RGB = [130, 166, 151], SEAM: RGB = [98, 130, 117], DARK: RGB = [66, 68, 66], SHINGLE: RGB = [106, 104, 102];
const BRONZE: RGB = [54, 58, 56], GILT: RGB = [226, 178, 70], BRICK: RGB = [150, 92, 74], FRAME: RGB = [70, 66, 60], TAR: RGB = [88, 88, 88], PINK: RGB = [184, 140, 118], DOOR: RGB = [38, 40, 40];
// Rule, from the front's photograph scaled to the measured gable (# heuristic): the granite base, the pedestals' top, the
// columns' cap, the four columns' places and girth; the wings' order; and the walls' set-back from the measured eaves
const FOOT = -6, BASE = 1.15, PED = 3.0, CAP = 21.2, COLS = [-8.42, -3.15, 3.15, 8.42], R = 0.9, FRONT = -N.front - 1.15, WALL = 38.1, WCAP = 12.7;
const f0 = face(0), f90 = face(90), f180 = face(180), f270 = face(270), SW = -WX0 - 0.7, CR = 4, WE = WY - 0.6, H = N.half - 0.3;

const arched = (c: number, w: number, z0: number, z1: number, rise = w / 2): Opening => ({ c, w, z0, z1, rise });
/** A window set in the wall: its pane, and the stone round it. */
function light(b: Builder, f: Face, d: number, o: Opening, w = 0.35, out = 0.2): void { pane(b, f, d + 0.04, o); b.with({ ledge: [0, 0] }, () => surround(b, f, d, o, w, out)); }
/** Copper on an eave: a gutter along a path. */
const gutter = (b: Builder, path: P2[], closed: boolean, z: number, out = 0.3): void => b.with({ color: GREEN, mat: MAT.plain, ledge: [0, 0] }, () => b.sweep(path, closed, [[0, z - 0.3], [out, z - 0.22], [out, z], [-0.7, z + 0.1]]));
const courses = (b: Builder, path: P2[], z: number): void => { b.sweep(path, false, cornice(z - 1.95, 0.75, 0.42)); gutter(b, path, false, z); };

/** The front: four giant columns on pedestals, the wall behind them, the entablature, and the gable. */
function front(b: Builder): void {
  const f = f270, d = FRONT - R - 0.1, back = WALL;
  b.with({ ledge: [CAP, d - back], ao: 0.86 }, () => {
    b.with({ mat: MAT.ashlar }, () => b.wall(f, back, -H, H, FOOT, CAP, [arched(0, 2.35, 13.4, 17.4)].map(o => ({ ...o, fill: 'glass' as const, depth: 0.6 }))));
    surround(b, f, back, arched(0, 2.35, 13.4, 17.4), 0.75, 0.28);
    b.with({ mat: MAT.carved }, () => b.extrude(f, [[-0.35, 18.6], [0.35, 18.6], [0.6, 20.4], [-0.6, 20.4]], back, back + 0.7));
    b.box(f, -2.0, 2.0, back, back + 0.8, 11.9, 12.4, { bottom: true }); b.with({ mat: MAT.carved }, () => b.box(f, -1.8, 1.8, back, back + 0.5, 12.4, 13.4));
    for (const c of [-5.78, 5.78]) { niche(b, f, back, arched(c, 1.5, 11.8, 15.2), BRONZE); }
    for (const [c, w, z] of [[0, 3.1, 8.5], [-5.78, 2.1, 7.5], [5.78, 2.1, 7.5]]) {
      // the bronze doors, black with gilt panels, and the stone panel over each
      const o: Opening = { c, w, z0: BASE, z1: z }, n = w > 3 ? 3 : 2, rows = w > 3 ? 7 : 6;
      b.with({ color: DOOR, mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, c - w / 2, c + w / 2, back + 0.05, BASE, z));
      b.with({ color: GILT, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < n; i++) for (let j = 0; j < rows; j++) { const x = c - w / 2 + (i + 0.5) * w / n, y = BASE + (j + 0.5) * (z - BASE) / rows, p = w / n * 0.3, q = (z - BASE) / rows * 0.27; b.rect(f, x - p, x + p, back + 0.07, y - q, y + q); b.with({ color: DOOR }, () => b.rect(f, x - p + 0.07, x + p - 0.07, back + 0.09, y - q + 0.07, y + q - 0.07)); } });
      surround(b, f, back, o, 0.3, 0.22); b.box(f, c - w / 2 - 0.5, c + w / 2 + 0.5, back, back + 0.4, z + 0.3, z + 0.55, { bottom: true });
      surround(b, f, back, { c, w: w * 0.95, z0: w > 3 ? 9.6 : 8.7, z1: w > 3 ? 11.0 : 10.0 }, 0.25, 0.16);
    }
  });
  for (const s of COLS) {
    b.with({ color: GRANITE }, () => b.box(f, s - 1.3, s + 1.3, back, d + 1.3, FOOT, BASE, {}));
    b.box(f, s - 1.25, s + 1.25, back, d + 1.25, BASE, PED - 0.25, { top: false }); b.box(f, s - 1.36, s + 1.36, back, d + 1.36, PED - 0.25, PED, { bottom: true });
    b.column(f, s, d, PED, CAP, R, 20);
    b.with({ ao: 0.8 }, () => b.pilaster(f, s, back, PED, CAP, 1.5, 0.3));
  }
  // the steps between and before the pedestals
  b.with({ color: GRANITE, mat: MAT.plain }, () => { const n = 7; for (let i = 0; i < n; i++) b.box(f, -9.6, 9.6, back, d + 0.75 + (n - 1 - i) * 0.34, i ? BASE * i / n : FOOT, BASE * (i + 1) / n); });
  // the sides of the front, with the arched window over the wings' roofs
  for (const [g, s0, s1] of [[f0, -back, N.deep], [f180, -N.deep, back]] as [Face, number, number][]) {
    b.with({ mat: MAT.ashlar, ledge: [CAP, 0.5] }, () => b.rect(g, s0, s1, H, WZ - 0.3, CAP)); light(b, g, H, arched(g.sx * -36, 2.2, WZ + 0.4, 19.2, 0.9), 0.3);
    b.pilaster(g, g.sx * -(back - 0.2) + g.sx * 0.8, H, WZ, CAP, 1.4, 0.25);
  }
  const ent: P2[] = [[N.deep, H], [-FRONT, H], [-FRONT, -H], [N.deep, -H]], zc = N.ridge - N.gable * (N.ridge - N.eave) / N.half;
  b.with({ ao: 0.55 }, () => b.poly([at(f, -H, back, CAP), at(f, H, back, CAP), at(f, H, FRONT, CAP), at(f, -H, FRONT, CAP)]));
  b.sweep(ent, false, entablature(CAP, zc, 1.15, 0.1));
  b.with({ mat: MAT.carved }, () => { b.rect(f, -H + 0.3, H - 0.3, FRONT + 0.13, CAP + 1.45, CAP + 2.35); });
  for (const [g, s0, s1, dd] of [[f, -H, H, FRONT], [f0, -FRONT, N.deep, H], [f180, -N.deep, FRONT, H]] as [Face, number, number, number][]) b.blocks(g, s0, s1, dd + 0.2, 0.75, zc - 1.05, zc - 0.62, 1.15, 0.42);
  // the gable, its raking cornice with its own blocks, and the cross
  const top = N.ridge - 0.02, g = N.gable, rise = top - zc;
  b.with({ ao: 0.78, mat: MAT.ashlar }, () => b.poly([at(f, -g, FRONT + 0.1, zc), at(f, g, FRONT + 0.1, zc), at(f, 0, FRONT + 0.1, top)]));
  const k = 1.25; b.band(f, [[-g + k * g / rise, zc], [0, top - k], [g - k * g / rise, zc]], [[-g, zc], [0, top], [g, zc]], FRONT - 0.4, FRONT + 1.15);
  for (const e of [-1, 1]) for (let i = 1; i < 10; i++) { const s = i * 0.93, z = top - s * rise / g - k; b.with({ ao: 0.7 }, () => b.box(f, e * s - 0.2, e * s + 0.2, FRONT, FRONT + 0.85, z - 0.42, z + 0.05, { bottom: true, top: false })); }
  b.box(f, -0.75, 0.75, FRONT - 0.7, FRONT + 0.8, top - 0.5, top + 0.75, { back: true }); b.with({ color: GILT, mat: MAT.metal }, () => cross(b, f, 0, FRONT + 0.1, top + 0.75, top + 3.0, 0.72, 0.13));
}

/** One of the screens beside the front, `e` 1 to the north: pilasters, a statue in a niche, and a rounded corner with two columns. */
function wing(b: Builder, e: number): void {
  const f = f270, S = (y: number) => -y * e, cy = WE - CR, ce = arc(0, 0, CR, Math.PI / 2, Math.PI, 8);
  // its line on the ground from the aisle round the corner to the great columns, on the north and mirrored
  const line = ([[A.west[0] + 0.4, WE], ...ce.map(([x, y]) => [-SW + CR + x, cy + y] as P2), [-SW, H]] as P2[]).map(([x, y]) => [x, y * e] as P2), path = e > 0 ? line : line.reverse();
  const s0 = Math.min(S(H), S(cy)), s1 = Math.max(S(H), S(cy));
  const curve = (r: number, z0: number, z1: number) => { const c: P2 = [-SW + CR, cy * e]; arcWall(b, c[0], c[1], r, e > 0 ? Math.PI / 2 : Math.PI, e > 0 ? Math.PI : 1.5 * Math.PI, z0, z1, 10); };
  const side = e > 0 ? f180 : f0, q0 = e > 0 ? -(A.west[0] + 0.4) : -SW + CR, q1 = e > 0 ? SW - CR : A.west[0] + 0.4;
  for (const [mat, col, z0, z1, g] of [[MAT.ashlar, GRANITE, FOOT, BASE, 0.12], [MAT.ashlar, STONE, BASE, WCAP, 0], [MAT.ashlar, STONE, 15.0, WZ, -0.25]] as [typeof MAT.ashlar, RGB, number, number, number][]) b.with({ mat, color: col, ledge: z1 === WCAP ? [WCAP, 0.7] : [0, 0] }, () => {
    b.rect(f, s0, s1, SW + g, z0, z1); curve(CR + g, z0, z1); b.rect(side, q0, q1, WE + g, z0, z1);
  });
  b.sweep(path, false, string(BASE, 0.35, 0.22));
  b.sweep(path, false, entablature(WCAP, 15.1, 0.7, 0.08)); b.sweep(path, false, [[-0.25, WZ - 0.45], [0, WZ - 0.35], [0, WZ - 0.05], [-0.6, WZ]]);
  for (const y of [H + 1.35, 15.2, cy - 0.45]) { b.with({ ledge: [WCAP, 0.7] }, () => b.pilaster(f, S(y), SW, BASE + 0.35, WCAP, 1.05, 0.26)); b.box(f, S(y) - 0.5, S(y) + 0.5, SW - 0.3, SW, 15.2, WZ - 0.4); }
  b.with({ ledge: [WCAP, 0.7] }, () => niche(b, f, SW, arched(S(13.05), 1.35, 3.9, 7.3), BRONZE));
  // the corner's two columns, with slits of glass between
  for (const t of [0.24, 0.76]) { const a = Math.PI / 2 * (1 + t); b.with({ ledge: [0, 0] }, () => b.column({ ox: 0, oy: 0, sx: 1, sy: 0, dx: 0, dy: -1 }, -SW + CR + Math.cos(a) * (CR + 0.12), -(cy + Math.sin(a) * (CR + 0.12)) * e, BASE + 0.35, WCAP, 0.52, 14)); }
  { const a = Math.PI * 0.75, g = face(e > 0 ? 225 : 315, -SW + CR, cy * e); void a; for (const z of [3.4, 8.2]) pane(b, g, CR - 0.01, { c: 0, w: 0.4, z0: z, z1: z + 3 }); }
  b.with({ ledge: [WCAP, 0.7] }, () => b.pilaster(side, (q0 + q1) / 2 + (e > 0 ? -0.2 : 0.2), WE, BASE + 0.35, WCAP, 1.1, 0.26));
  // its flat roof, and the wall behind the parapet
  b.with({ color: GRANITE, mat: MAT.roof }, () => { const r = 0.55, c: P2 = [-SW + CR, cy * e], pts: P3[] = [[A.west[0] + 1, H * e, WZ - 0.08], [-SW + r, H * e, WZ - 0.08], ...arc(0, 0, CR - 0.2, Math.PI, Math.PI / 2, 8).map(([x, y]) => [c[0] + x, c[1] + y * e, WZ - 0.08] as P3), [A.west[0] + 1, (WE - 0.2) * e, WZ - 0.08]]; slab(b, pts); });
  b.with({ mat: MAT.ashlar }, () => b.rect(f90, Math.min(H * e, WE * e), Math.max(H * e, WE * e), A.west[0] + 0.4, A.low - 0.3, WZ));
}

/** The nave and choir over the aisles, one roof from the gable to the apse. */
function body(b: Builder): void {
  const e = N.eave, dz = (N.ridge - e) / N.half, runs: [number, number][] = [[N.deep, TX0 + 0.4], [TX1 - 0.4, N.east]];
  for (const [g, k] of [[f0, 1], [f180, -1]] as [Face, number][]) {
    for (const [a, c] of runs) { const [s0, s1] = k > 0 ? [a, c] : [-c, -a]; b.with({ mat: MAT.ashlar, ledge: [e - 1.95, 0.42] }, () => b.rect(g, s0, s1, H, A.low, e - 0.3)); }
    for (const c of [-29.3, -21.7, -14.0]) light(b, g, H, arched(k * c, 2.9, 19.0, 19.7), 0.32);
    light(b, g, H, arched(k * 19.5, 2.4, 19.0, 21.0), 0.32);
  }
  for (const [a, c] of runs) for (const k of [-1, 1]) courses(b, k < 0 ? [[a, -H], [c, -H]] : [[c, H], [a, H]], e);
  b.with({ color: SHINGLE, mat: MAT.slate }, () => { for (const k of [-1, 1]) { slab(b, [[N.front + 1.1, k * 0.001, N.ridge], [N.front + 1.1, k * N.half, e + 0.1], [N.east, k * N.half, e + 0.1], [N.east, 0, N.ridge]]); slab(b, [[N.front, 0, N.ridge + 0.02], [N.front, k * N.gable, N.ridge - N.gable * dz + 0.12], [N.deep + 0.3, k * N.gable, N.ridge - N.gable * dz + 0.12], [N.deep + 0.3, 0, N.ridge + 0.02]]); } });
  b.with({ color: GREEN, mat: MAT.plain }, () => {
    b.beam([N.front, 0, N.ridge], [N.east, 0, N.ridge], 0.45, 0.12, [0, 0, 1]);
    for (const k of [-1, 1]) { b.beam([N.front + 0.1, 0, N.ridge + 0.1], [N.front + 0.1, k * N.gable, N.ridge - N.gable * dz + 0.15], 0.5, 0.14, [0, k * 0.42, 0.9]); b.box(k > 0 ? f180 : f0, k > 0 ? -N.deep - 0.3 : N.front, k > 0 ? -N.front : N.deep + 0.3, N.gable - 0.4, N.gable + 0.05, N.ridge - N.gable * dz - 0.05, N.ridge - N.gable * dz + 0.2); }
    for (let i = 0; i < 5; i++) { const x = -31.5 + i * 4.9, y = -3.4, z = N.ridge - 3.4 * dz; b.box(f0, x - 0.7, x + 0.7, 2.7, 4.2, z - 0.8, z + 0.35, { back: true }); void y; }   // the five hatches on the south slope
  });
  // the apse, with its three round-headed windows, and its half-cone of a roof
  const h = PR - 0.5;
  b.with({ mat: MAT.ashlar, ledge: [e - 1.95, 0.42] }, () => arcWall(b, PX, PY, h, -Math.PI / 2, Math.PI / 2, FOOT, e - 0.3, 28));
  b.with({ color: GRANITE }, () => arcWall(b, PX, PY, h + 0.25, -Math.PI / 2, Math.PI / 2, FOOT, 1.6, 28));
  courses(b, arc(PX, PY, h, -Math.PI / 2, Math.PI / 2, 28), PE);
  for (const a of [-62, 0, 62]) { const g = face(90 + a, PX, PY), o = arched(0, 2.5, 4.9, 10.8); pane(b, g, h + 0.03, o); surround(b, g, h - 0.1, o, 0.75, 0.35); b.box(g, -0.3, 0.3, h, h + 0.55, 12.0, 13.0, { bottom: true }); b.box(g, -1.7, 1.7, h - 0.1, h + 0.4, 4.5, 4.9, { bottom: true }); }
  b.with({ color: SHINGLE, mat: MAT.slate }, () => b.lathe(PX, PY, [[PR, PE], [0.01, PT + 0.2]], 40));
  const [vx, vy, vr, vz] = spec.vent;
  b.with({ color: DARK, mat: MAT.louver }, () => b.lathe(vx, vy, [[vr - 0.15, PT - 1.2], [vr - 0.15, vz - 0.7]], 20)); b.with({ color: GREEN, mat: MAT.plain }, () => b.lathe(vx, vy, [[vr - 0.15, vz - 0.8], [vr + 0.1, vz - 0.7], [vr + 0.1, vz - 0.5], [0.12, vz], [0.05, vz + 0.7]], 20));
}

/** The transept, taller than the aisles, with a half-round window high in each end. */
function transept(b: Builder): void {
  const x0 = TX0 + 0.3, x1 = TX1 - 0.3, y = TY - 0.3, m = (TX0 + TX1) / 2, wall = (f: Face, s0: number, s1: number, d: number) => b.with({ mat: MAT.ashlar, ledge: [TE - 1.95, 0.42] }, () => b.rect(f, s0, s1, d, FOOT, TE - 0.3));
  for (const [f, k] of [[f0, 1], [f180, -1]] as [Face, number][]) {
    wall(f, k > 0 ? x0 : -x1, k > 0 ? x1 : -x0, y);
    light(b, f, y, arched(k * m, 4.4, 19.4, 19.7), 0.4);
    b.with({ color: GRANITE }, () => b.box(f, (k > 0 ? x0 : -x1) - 0.12, (k > 0 ? x1 : -x0) + 0.12, y - 1, y + 0.15, FOOT, 1.1));
  }
  for (const [f, k, d] of [[f90, 1, x1], [f270, -1, -x0]] as [Face, number, number][]) for (const e of [-1, 1]) {
    const s = k * e; wall(f, s > 0 ? H : -y, s > 0 ? y : -H, d); blind(b, f, d, arched(s * 14.8, 3.0, 18.6, 20.6));
  }
  for (const e of [-1, 1]) courses(b, e < 0 ? [[x0, -H], [x0, -y], [x1, -y], [x1, -H]] : [[x1, H], [x1, y], [x0, y], [x0, H]], TE);
  b.with({ color: SHINGLE, mat: MAT.slate }, () => { for (const e of [-1, 1]) { const a: P3 = [TX0, e * TY, TE + 0.1], c: P3 = [TX1, e * TY, TE + 0.1], r: P3 = [m, e * TM, TR], o: P3 = [m, 0, TR]; slab(b, [a, c, r]); slab(b, [a, r, o, [TX0, 0, TE + 0.1]]); slab(b, [c, r, o, [TX1, 0, TE + 0.1]]); } });
  b.with({ color: GREEN, mat: MAT.plain }, () => { for (const e of [-1, 1]) { const r: P3 = [m, e * TM, TR]; for (const x of [TX0, TX1]) b.beam([x, e * TY, TE + 0.1], r, 0.4, 0.12, [0, 0, 1]); b.beam(r, [m, 0, TR], 0.4, 0.12, [0, 0, 1]); } });
}

/** The aisles under their lean-to copper roofs, and the round chapel on the south one. */
function aisles(b: Builder): void {
  const h = A.half - 0.4, lean = (x0: number, x1: number, e: number) => {
    b.with({ color: GREEN, mat: MAT.plain }, () => {
      slab(b, [[x0, e * H, A.high], [x1, e * H, A.high], [x1, e * A.half, A.low], [x0, e * A.half, A.low]]);
      b.with({ color: SEAM }, () => { for (let x = x0 + 0.6; x < x1; x += 0.9) b.beam([x, e * A.half, A.low], [x, e * H, A.high], 0.09, 0.05, [0, e * 0.24, 0.97]); });
    });
    gutter(b, e < 0 ? [[x0, -h], [x1, -h]] : [[x1, h], [x0, h]], false, A.low, 0.45);
  };
  for (const e of [-1, 1]) for (const [x0, x1] of [[A.west[0] + 0.3, A.west[1] + 0.4], [A.east[0] - 0.4, A.east[1] - 0.3]]) {
    const f = e < 0 ? f0 : f180, k = f.sx;
    b.with({ mat: MAT.ashlar, ledge: [A.low - 0.3, 0.45] }, () => b.rect(f, Math.min(k * x0, k * x1), Math.max(k * x0, k * x1), h, FOOT, A.low - 0.3));
    b.with({ color: GRANITE }, () => b.box(f, Math.min(k * x0, k * x1), Math.max(k * x0, k * x1), h - 0.5, h + 0.14, FOOT, 1.1));
    lean(x0, x1, e);
  }
  for (const c of [-17.6, -10.6]) blind(b, f0, h, arched(c, 2.5, 5.2, 11.4));
  // the east ends of the aisles
  for (const e of [-1, 1]) { const x = A.east[1] - 0.3; b.with({ mat: MAT.ashlar }, () => { const p = [at(f90, H * e, x, FOOT), at(f90, h * e, x, FOOT), at(f90, h * e, x, A.low - 0.2), at(f90, H * e, x, A.high - 0.1)]; b.poly(e > 0 ? p : p.reverse()); }); }
  const r = FR - 0.35;
  b.with({ mat: MAT.ashlar, color: [170, 146, 132], ledge: [FE - 0.3, 0.4] }, () => arcWall(b, FX, FY + 0.4, r, Math.PI, 2 * Math.PI, FOOT, FE - 0.3, 24));
  b.with({ color: GRANITE }, () => arcWall(b, FX, FY + 0.4, r + 0.16, Math.PI, 2 * Math.PI, FOOT, 1.1, 24));
  gutter(b, arc(FX, FY + 0.4, r, Math.PI, 2 * Math.PI, 24), false, FE, 0.4);
  b.with({ color: GREEN, mat: MAT.plain }, () => { b.lathe(FX, FY + 0.4, [[FR + 0.02, FE + 0.05], [0.01, FM + 0.15]], 32); slab(b, [[FX - FR, -A.half, FE + 0.1], [FX, -A.half + 0.2, FM + 0.2], [FX, -14, FM + 1.1]]); slab(b, [[FX + FR, -A.half, FE + 0.1], [FX, -A.half + 0.2, FM + 0.2], [FX, -14, FM + 1.1]]); });
  const g = face(0, FX, FY + 0.4), o = arched(0, 1.8, 5.2, 11.2); pane(b, g, r + 0.02, o); surround(b, g, r - 0.1, o, 0.5, 0.32); b.box(g, -1.5, 1.5, r - 0.2, r + 0.4, 4.8, 5.2, { bottom: true });
}

/** The dome: a drum sheathed in dark metal, twelve arched windows at the copper dome's foot, its ribs, and the lantern. */
function dome(b: Builder): void {
  const [x, y] = D.at, [dr, dz] = D.drum, C = D.curve as P2[], turn = Math.PI / 12, metal = (g: () => void) => b.with({ color: DARK, mat: MAT.metal, ledge: [0, 0] }, g);
  metal(() => { b.lathe(x, y, [[dr - 0.55, 26], [dr - 0.55, 31.2], [dr - 0.3, 31.3], [dr - 0.3, 31.6], [dr - 0.6, 31.7], [dr - 0.6, 34.0], [dr - 0.4, 34.2], [dr, 34.6], [dr, dz], [C[0][0], dz + 0.1]], 60); ribs(b, x, y, [[dr - 0.57, 28], [dr - 0.57, 31.2]], Array.from({ length: 48 }, (_, i) => i * Math.PI / 24), 0.1, 0.07); ribs(b, x, y, [[dr - 0.6, 31.7], [dr - 0.6, 34]], Array.from({ length: 48 }, (_, i) => i * Math.PI / 24), 0.1, 0.07); });
  b.with({ color: GREEN, mat: MAT.plain, ledge: [0, 0] }, () => {
    b.lathe(x, y, [[C[0][0], dz], ...C], 72, [1, 1], 0, true);
    // the seams between the sheets, then the ribs in pairs
    b.with({ color: SEAM }, () => ribs(b, x, y, C.filter((_, i) => i > 2), Array.from({ length: 72 }, (_, i) => i).filter(i => i % 6 !== 3).map(i => i * Math.PI / 36), 0.11, 0.05, 0.5));
    const mid = Array.from({ length: 12 }, (_, i) => turn + i * Math.PI / 6), R1 = C.slice(0);
    b.with({ color: SEAM }, () => ribs(b, x, y, R1, mid, 1.3, 0.05, 0.42)); ribs(b, x, y, R1, mid, 0.9, 0.12, 0.42); for (const e of [-1, 1]) ribs(b, x, y, R1, mid.map(a => a + e * 0.037), 0.28, 0.3, 0.6);
    const L = D.lantern as P2[];
    b.lathe(x, y, [[C[C.length - 1][0] + 0.15, C[C.length - 1][1] - 0.15], ...L.slice(0, 3)], 32);
    b.lathe(x, y, [[2.35, 50.4], [2.1, 51.0], [2.2, 51.4], [2.6, 51.8], [L[3][0] + 0.08, 52.5], [L[3][0], 53.0], [2.05, 53.6], [1.4, 53.95], [L[4][0], 54.2], [0.95, 54.8], [0.85, 55.5]], 32, [1, 1], 0, true);
    b.lathe(x, y, [[0.85, 55.5], [1.12, 55.65], [1.12, 55.95], [0.75, 56.1], [0.6, 57.0], [0.85, 57.15], [0.85, 57.35], [0.45, 57.6], [0.4, 58.4]], 20);
  });
  for (let i = 0; i < 12; i++) {
    const f = face(i * 30, x, y), o = arched(0, 2.15, 35.95, 38.1), d = C[0][0] + 0.18;
    b.with({ color: GREEN, mat: MAT.plain, ledge: [0, 0] }, () => { const ps = outline(o, 0.5).map(([s, z]) => [s, z] as P2); ps[0][1] = ps[ps.length - 1][1] = 35.5; b.extrude(f, ps, d - 1.5, d); });
    b.with({ color: FRAME, mat: MAT.plain, ledge: [0, 0] }, () => { surround(b, f, d, o, 0.34, 0.12); b.box(f, -1.6, 1.6, d - 0.2, d + 0.16, 35.55, 35.95); });
    pane(b, f, d + 0.03, o);
    b.with({ color: [40, 44, 46], mat: MAT.plain, ledge: [0, 0] }, () => { for (const s of [-0.36, 0.36]) b.box(f, s - 0.035, s + 0.035, d, d + 0.08, 35.95, 39.0); for (const z of [36.7, 37.4, 38.1]) b.box(f, -1.07, 1.07, d, d + 0.08, z - 0.035, z + 0.035); });
  }
  const [bz, br] = D.ball;
  b.with({ color: GILT, mat: MAT.metal }, () => { b.lathe(x, y, Array.from({ length: 11 }, (_, i): P2 => { const t = -Math.PI / 2 + i * Math.PI / 10; return [Math.max(0.001, br * Math.cos(t)), bz + br * Math.sin(t)]; }), 24, [1, 1], 0, true); cross(b, face(270, x, y), 0, 0, bz + br - 0.1, D.cross, 1.1, 0.17); });
}

/** The chapel of 1955, the rectory on Race Street, and the low flat roofs between. */
function besides(b: Builder): void {
  const [x0, y0, x1, y1, e, r] = spec.chapel, m = (y0 + y1) / 2, f = f270, w0 = -y1 + 0.35, w1 = -y0 + 0.2, d = -x0;
  b.with({ color: BRICK, mat: MAT.ashlar }, () => b.rect(f180, -x1, -x0, y1 - 0.35, FOOT, e));
  b.with({ color: BRICK, mat: MAT.ashlar }, () => { b.poly([at(f90, y0, x1, FOOT), at(f90, y1 - 0.35, x1, FOOT), at(f90, y1 - 0.35, x1, e), at(f90, m, x1, r - 0.1), at(f90, y0, x1, e)]); });
  for (let i = 0; i < 6; i++) { const c = -x1 + 5.5 + i * 5.5; if (c < -x0 - 2) light(b, f180, y1 - 0.35, arched(c, 1.5, 4.2, 8.0), 0.2, 0.12); }
  b.with({ color: SHINGLE, mat: MAT.slate }, () => { for (const [ya, za] of [[y0, e + 0.1], [y1, e + 0.1]]) slab(b, [[x0 + 0.4, ya, za], [x1, ya, za], [x1, m, r], [x0 + 0.4, m, r]]); });
  b.with({ color: PINK }, () => {
    b.with({ mat: MAT.ashlar, ledge: [e - 0.9, 0.35] }, () => b.poly([at(f, w0, d, FOOT), at(f, w1, d, FOOT), at(f, w1, d, e), at(f, -m, d, r + 0.3), at(f, w0, d, e)]));
    b.band(f, [[w0 + 0.2, e - 0.3], [-m, r - 0.3], [w1 - 0.2, e - 0.3]], [[w0 - 0.35, e], [-m, r + 0.5], [w1 + 0.1, e]], d - 0.6, d + 0.45);
    b.box(f, w0 - 0.2, w1, d, d + 0.35, e - 1.0, e - 0.4, { bottom: true });
    for (const c of [w0 + 0.7, w1 - 0.7]) b.box(f, c - 0.6, c + 0.6, d, d + 0.25, FOOT, e - 1.0, { top: false });
    const big = arched(-m, 5.2, 0.5, 6.0); surround(b, f, d, big, 0.55, 0.3); b.roundel(f, d + 0.05, -m, 6.2, 1.25, 0.3);
    b.with({ color: [150, 88, 44], mat: MAT.plain }, () => b.rect(f, -m - 1.5, -m + 1.5, d + 0.04, 0.4, 3.4)); surround(b, f, d, { c: -m, w: 3, z0: 0.4, z1: 3.4 }, 0.3, 0.18);
    cross(b, f, -m, d - 0.2, r + 0.4, r + 1.9, 0.45, 0.1);
  });
  for (const [i, [a, c, p, q, z]] of spec.low.entries()) { b.with({ color: i < 2 ? RUBBLE : BRICK, mat: MAT.ashlar }, () => mass(b, a, c, p, q, i === 3 ? 7 : FOOT, z, { top: false })); b.with({ color: TAR, mat: MAT.roof }, () => plate(b, a, c, p, q, z)); if (i < 3) b.with({ color: i < 2 ? RUBBLE : BRICK }, () => { for (const { f: g, s0, s1, d: dd } of sides(a, c, p, q)) b.box(g, s0, s1, dd - 0.35, dd + 0.05, z, z + 0.45, { back: true }); }); }
  for (const s of [22.5, 26.5, 30.5]) for (const z of [1.5, 5.0]) light(b, f90, 25.2, { c: s, w: 1.4, z0: z, z1: z + 1.9 }, 0.18, 0.1);
  // the rectory: three storeys, the lowest channelled, under a deep cornice; seven bays to the street
  const [a, c, p, q, zc, zr] = spec.rectory, o = 0.95, R0 = [a + o, c + o, p - o, q - o] as const, ring: P2[] = [[R0[0], R0[1]], [R0[2], R0[1]], [R0[2], R0[3]], [R0[0], R0[3]]];
  b.with({ color: [168, 138, 122] }, () => {
    for (const { f: g, s0, s1, d: dd } of sides(...R0)) {
      const n = Math.abs(s1 - s0) > 20 ? 7 : 3, at0 = (i: number) => s0 + (s1 - s0) * (i + 0.5) / n, south = g === f0 || (g.dy < -0.5);
      b.with({ mat: MAT.rustic }, () => b.wall(g, dd, s0, s1, FOOT, 5.7, Array.from({ length: n }, (_, i): Opening => ({ c: at0(i), w: 1.55, z0: 2.2, z1: 4.4, rise: 0.35, depth: 0.35, fill: 'glass', trim: 'frame' })).filter((_, i) => !(south && i === 3))));
      b.with({ mat: MAT.ashlar, ledge: [zc - 1.6, 0.9] }, () => { b.wall(g, dd, s0, s1, 5.7, 10.4, Array.from({ length: n }, (_, i): Opening => ({ c: at0(i), w: 1.5, z0: 6.9, z1: 9.5, depth: 0.3, fill: 'glass', trim: 'frame' }))); b.wall(g, dd, s0, s1, 10.4, zc - 1.2, Array.from({ length: n }, (_, i): Opening => ({ c: at0(i), w: 1.45, z0: 10.9, z1: 12.7, depth: 0.3, fill: 'glass', trim: 'frame' }))); });
      for (let i = 0; i < n; i++) b.box(g, at0(i) - 1.2, at0(i) + 1.2, dd, dd + 0.45, 9.95, 10.2, { bottom: true });
      if (south) { const s = at0(3); b.with({ color: [70, 50, 40], mat: MAT.plain }, () => b.rect(g, s - 0.9, s + 0.9, dd + 0.05, 1.0, 4.3)); for (const k of [-1, 1]) b.column(g, s + k * 1.7, dd + 0.9, 1.0, 4.9, 0.3, 12); b.box(g, s - 2.3, s + 2.3, dd, dd + 1.5, 4.9, 5.6, { bottom: true }); b.balustrade(g, s - 2.1, s + 2.1, dd + 1.2, 5.6, 0.9); b.with({ color: GRANITE }, () => { for (let i = 0; i < 5; i++) b.box(g, s - 2.2, s + 2.2, dd, dd + 1.5 + (4 - i) * 0.32, i ? i * 0.2 : FOOT, (i + 1) * 0.2); }); }
      b.blocks(g, s0, s1, dd + 0.1, 0.6, zc - 0.95, zc - 0.6, 0.8, 0.45);
    }
    b.sweep(ring, true, string(5.6, 0.5, 0.25)); b.sweep(ring, true, cornice(zc - 1.35, 1.35, 0.95));
    for (const { f: g, s0, s1, d: dd } of sides(R0[0] + 0.3, R0[1] + 0.3, R0[2] - 0.3, R0[3] - 0.3)) b.box(g, s0, s1, dd - 0.4, dd, zc, zc + 0.95, { back: true });
  });
  b.with({ color: TAR, mat: MAT.roof }, () => { const u = R0[0] + 0.6, v = R0[1] + 0.6, s = R0[2] - 0.6, t = R0[3] - 0.6, k = 5, z = zc + 0.75; plate(b, u + k, v + k, s - k, t - k, zr); slab(b, [[u, v, z], [s, v, z], [s - k, v + k, zr], [u + k, v + k, zr]]); slab(b, [[u, t, z], [s, t, z], [s - k, t - k, zr], [u + k, t - k, zr]]); slab(b, [[u, v, z], [u, t, z], [u + k, t - k, zr], [u + k, v + k, zr]]); slab(b, [[s, v, z], [s, t, z], [s - k, t - k, zr], [s - k, v + k, zr]]); });
}

const [cx0, cy0, cx1, cy1, ce] = spec.chapel, [rx0, ry0, rx1, ry1, rz] = spec.rectory;
// The volumes its blocks are kept in, inside its walls
const RECTORY = keepIn([{ box: [rx0 + 1.6, ry0 + 1.6, rx1 - 1.6, ry1 - 1.6, rz - 2.5] }]);
const CHURCH = keepIn([{ box: [-36.6, -8.4, 27, 8.4, 23] }, { box: [TX0 + 1.2, -TY + 1.2, TX1 - 1.2, TY - 1.2, 23] }, { round: [PX, PY, 8.6, 23] }, { round: [D.at[0], D.at[1], 9, 36] }, { round: [D.at[0], D.at[1], 5.5, 43] },
    { box: [-36.6, -18.8, 24, 18.8, 12.2] }, { round: [FX, FY, 3.2, 12] }, { box: [cx0 + 0.9, cy0 - 2.6, cx1 - 0.6, cy1 - 1, ce - 2.5] }, { box: [rx0 + 1.6, ry0 + 1.6, rx1 - 1.6, ry1 - 1.6, rz - 2.5] }, ...spec.low.slice(0, 3).map(([a, c, p, q, z]) => ({ box: [a + 0.7, c + 0.7, p - 0.7, q - 0.7, z - 3] }))]);
export const CATHEDRAL_NEAR: NearModel = {
  id: 'cathedral-near', place: spec.place, square: [-46, -47, 41, 40], reach: 58, height: 66, stands: [-46, 0], clear: 0.3, near: 3600, make: 6500, over: 1,
  // (the blocks stand on the lowest ground under them, which the page's relief can put up to 2 m over the model's own)
  within: (x, y, h) => (y < -22 && x > 0 && h > 8 && h < 20 ? RECTORY : CHURCH)(x, y, h),
  boxes: () => [[-37.8, -H + 0.3, N.east, H - 0.3, N.eave - 0.2], [N.front + 1.4, -H + 0.3, -37.8, H - 0.3, 25.4, CAP + 0.2], ...COLS.map(s => [-FRONT + 0.3, -s - 0.7, -FRONT + 1.7, -s + 0.7, CAP]), [-37.8, -4.5, N.east, 4.5, 28.3], [TX0 + 0.6, -TY + 0.6, TX1 - 0.6, TY - 0.6, TE - 0.2], [0, -14, 8, 14, 28.6],
    [-37.7, -16, -34, 16, WZ - 0.3], [-34.5, -19.6, -33.6, 19.6, WZ - 0.4], [-33.5, -19.6, 24.6, 19.6, A.low - 0.4], [PX, -8.4, PX + 5, 8.4, 25.8], [PX + 5, -6, PX + 8, 6, 25.8], [FX - 2.8, -23, FX + 2.8, -19.5, FE - 0.4],
    ...[[9.9, 3.6, 34.9], [7.4, 7.4, 34.9], [3.6, 9.9, 34.9], [8.6, 3.2, 41], [6.4, 6.4, 41], [3.2, 8.6, 41], [4.6, 4.6, 46]].map(([h, k, z]) => [D.at[0] - h, D.at[1] - k, D.at[0] + h, D.at[1] + k, z]),
    [cx0 + 0.6, cy0 + 1, cx1 - 0.6, cy1 - 0.8, ce], [rx0 + 1.4, ry0 + 1.4, rx1 - 1.4, ry1 - 1.4, rz - 0.6]],
  steps: b => {
    const stone = (g: () => void) => () => b.with({ color: STONE }, g), rubble = (g: () => void) => () => b.with({ color: RUBBLE }, g);
    return [stone(() => front(b)), stone(() => { wing(b, 1); wing(b, -1); }), rubble(() => body(b)), rubble(() => { transept(b); aisles(b); }), () => dome(b), () => besides(b)];
  },
};
