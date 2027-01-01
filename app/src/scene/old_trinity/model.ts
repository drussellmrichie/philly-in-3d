/**
 * Old Trinity Church, Oxford, in detail (detail/near.ts): the brick church of 1711 with its lozenges of black headers, its
 * porch, the transepts of 1833, the chancel of 1839, and the corner tower of 1875 with its belfry, slate spire, and cross.
 * Plan and openings are the Historic American Buildings Survey's drawings of 1936 (PA-17), set on the City's 2025 LiDAR
 * (old_trinity.json); docs/design/landmarks.md, "Landmarks in detail".
 */
import spec from './old_trinity.json';
import { arcPoints, at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { mass } from '../detail/order';

const { nave: [NX, NE, NS, NN], transept: [TX, TE, TS, TN], chancel: [, CE, CS, CN], tower: [WX, WE, WS, WN], porch: [PX, PE, PS], nave_roof: NR, transept_roof: TR, chancel_roof: CR, porch_roof: PR, link_roof: LR, belfry: [STRING, EAVE, PEAK], spire: [S0, SR, S1, SQ], cap: CAP, cross: CROSS, chimneys } = spec;
const OLD: RGB = [118, 68, 57], BRICK: RGB = [132, 72, 60], BLACK: RGB = [50, 42, 44], WHITE: RGB = [232, 229, 220], STUCCO: RGB = [214, 208, 192], RUBBLE: RGB = [142, 134, 118], SLATE: RGB = [98, 97, 101], SPIRE: RGB = [92, 82, 80], TIN: RGB = [146, 56, 48], MARBLE: RGB = [206, 203, 194];
const FOOT = -1.2, NC = (NS + NN) / 2, TC = (TX + TE) / 2, WCX = (WX + WE) / 2, WCY = (WS + WN) / 2, WH = (WE - WX) / 2, PC = (PX + PE) / 2;
const SOUTH = face(0), EAST = face(90), NORTH = face(180), WEST = face(270);   // `s` is x, y, -x, and -y; `d` is -y, x, y, and -x
const brick = (b: Builder, g: () => void, color: RGB = BRICK) => b.with({ color, mat: MAT.brick }, g), white = (b: Builder, g: () => void) => b.with({ color: WHITE, mat: MAT.plain }, g), stone = (b: Builder, g: () => void) => b.with({ color: MARBLE, mat: MAT.plain }, g);
const slate = (b: Builder, g: () => void) => b.with({ color: SLATE, mat: MAT.slate }, g);

/** A half disc or a disc of panes, louvres, or white board on a wall, in a white ring. */
function disc(b: Builder, f: Face, d: number, c: number, z: number, r: number, ring: number, whole: boolean, fill: 'pane' | 'board'): void {
  const n = whole ? 20 : 10, line = (q: number): P2[] => Array.from({ length: n + 1 }, (_, i) => { const a = Math.PI - i * (whole ? 2 : 1) * Math.PI / n; return [c + q * Math.cos(a), z + q * Math.sin(a)]; });
  const p = line(r).slice(0, whole ? n : n + 1).reverse();
  if (fill === 'pane') b.with({ color: [0, 0, 100], mat: MAT.pane }, () => b.poly(p.map(q => at(f, q[0], d + 0.02, q[1])), p.map(q => [1.5 + (q[0] - c) / r, 0.5 + (q[1] - z) / r * 0.45])));
  else white(b, () => b.poly(p.map(q => at(f, q[0], d + 0.02, q[1]))));
  white(b, () => { b.band(f, line(r), line(r + ring), d, d + 0.07); if (!whole) b.box(f, c - r - ring, c + r + ring, d, d + 0.12, z - 0.12, z, { bottom: true }); });
}
/** A round-headed sash window in a white frame, with its shutters folded back on the wall when it has them. */
function arched(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, shut = true): Opening {
  const r = w / 2, o = window(b, f, d, c, w, z0, z1, { rise: r, lights: 4, bars: 6, depth: 0.14, frame: WHITE, sill: MARBLE }), t = 0.09, l = r + 0.02;
  white(b, () => {
    b.band(f, [[c - r, z0], ...arcPoints(o), [c + r, z0]], [[c - r - t, z0], ...arcPoints(o, 10, t), [c + r + t, z0]], d, d + 0.05);
    // a leaf's tall edge is the one that meets its fellow when shut, so folded back its curve rises away from the window
    if (shut) for (const s of [-1, 1]) {
      const a = c + s * (r + t + 0.03), q: P2[] = [[a, z0], [a + s * l, z0]];
      for (let i = 0; i <= 5; i++) { const k = i / 5 * Math.PI / 2; q.push([a + s * l * (1 - Math.sin(k)), z1 + r * Math.cos(k)]); }
      b.extrude(f, s > 0 ? q : q.reverse(), d, d + 0.06);
      b.with({ ao: 0.8 }, () => { const h = z1 - z0; for (const [p, e] of [[0.1, 0.32], [0.38, 0.62], [0.68, 0.98]]) b.rect(f, Math.min(a + s * 0.09, a + s * (l - 0.09)), Math.max(a + s * 0.09, a + s * (l - 0.09)), d + 0.065, z0 + h * p, z0 + h * e); });
    }
  });
  return o;
}
/** A panelled door under a fanlight, on stone steps from the ground: returns the hole to cut for it. */
function door(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, fan: boolean): Opening {
  const e = d - 0.16, r = w / 2, o: Opening = { c, w, z0, z1, rise: fan ? r : undefined, depth: 0.16, fill: 'open' }, t = 0.13;
  white(b, () => {
    b.rect(f, c - r, c + r, e, z0, z1);
    const ring = fan ? [arcPoints(o), arcPoints(o, 10, t)] : [[[c - r, z1], [c + r, z1]], [[c - r - t, z1 + t], [c + r + t, z1 + t]]] as P2[][];
    b.band(f, [[c - r, z0], ...ring[0], [c + r, z0]], [[c - r - t, z0], ...ring[1], [c + r + t, z0]], d, d + 0.06);
    if (fan) b.box(f, c - r, c + r, e, e + 0.06, z1 - 0.04, z1 + 0.05, { bottom: true });
    b.with({ ao: 0.76 }, () => { for (const s of [-1, 1]) for (const [p, q] of [[0.06, 0.3], [0.36, 0.68], [0.74, 0.94]]) b.rect(f, c + s * r * 0.48 - r * 0.33, c + s * r * 0.48 + r * 0.33, e + 0.01, z0 + (z1 - z0) * p, z0 + (z1 - z0) * q); });
  });
  if (fan) b.with({ color: [0, 0, 100], mat: MAT.pane }, () => { const q = arcPoints(o); for (let i = 0; i + 1 < q.length; i++) b.poly([at(f, q[i][0], e, z1), at(f, q[i + 1][0], e, z1), at(f, q[i + 1][0], e, q[i + 1][1]), at(f, q[i][0], e, q[i][1])], [[0.2 + i * 0.28, 0.1], [0.48 + i * 0.28, 0.1], [0.48 + i * 0.28, 0.44], [0.2 + i * 0.28, 0.44]]); });
  stone(b, () => { for (let i = 0; i < 2; i++) b.box(f, c - r - 0.35, c + r + 0.35, d, d + 0.35 + (1 - i) * 0.32, FOOT, z0 - (1 - i) * 0.18); });
  return o;
}
/** Black headers laid up in a lozenge, `cross` with a lozenge's own lattice inside it. */
function lozenge(b: Builder, f: Face, d: number, c: number, z: number, w: number, h: number, cross: boolean): void {
  const n = Math.round(h / 0.075), put = (i: number, s: number) => b.rect(f, c + s - 0.055, c + s + 0.055, d + 0.014, z - h / 2 + i * h / n + 0.006, z - h / 2 + (i + 1) * h / n - 0.006);
  b.with({ color: BLACK, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, e = w / 2 * (1 - Math.abs(2 * t - 1)); put(i, -e); if (e > 0.03) put(i, e);
      if (cross && Math.abs(t - 0.5) < 0.25) { const q = w * Math.abs(t - 0.5); put(i, q); if (q > 0.03) put(i, -q); }
    }
  });
}
/** The end of a pitched roof: the brick within its white raking boards and the returns at their feet. `h` is the wall's half width. */
function gable(b: Builder, f: Face, d: number, c: number, h: number, [z0, z1]: number[], o: number, out: number, color: RGB, from = z0 - 0.4): void {
  const w = h + o, k = (z1 - z0) / w, q = (t: number): P2[] => [[c - w + t / k, z0], [c, z1 - t], [c + w - t / k, z0]], y = z0 + k * o;
  brick(b, () => b.extrude(f, [[c - h, from], [c + h, from], [c + h, y - 0.05], [c, z1 - 0.05], [c - h, y - 0.05]], d - 0.25, d), color);
  white(b, () => {
    b.band(f, q(0.5), q(0), d, d + 0.08); b.band(f, q(0.2), q(-0.02), d + 0.08, d + out);
    for (const s of [-1, 1]) b.box(f, s < 0 ? c - w : c + h - 0.45, s < 0 ? c - h + 0.45 : c + w, d, d + out, z0 - 0.3, z0, { bottom: true });
  });
}
/** An eave's white cornice along a wall, from the ground path whose outside is on its right. */
const eave = (b: Builder, path: P2[], z: number, o: number) => white(b, () => b.sweep(path, false, [[0, z - 0.42], [0.08, z - 0.38], [0.1, z - 0.2], [o - 0.06, z - 0.16], [o, z - 0.08], [o, z + 0.02]]));
/** A run of wall from the ground; `rock` is the height of the rubble foundation under it. */
function wall(b: Builder, f: Face, d: number, s0: number, s1: number, top: number, ops: Opening[], color: RGB = BRICK, rock = 0): void {
  if (rock) b.with({ color: RUBBLE, mat: MAT.rustic }, () => { let s = s0; for (const o of ops.filter(q => q.z0 <= rock).sort((p, q) => p.c - q.c)) { b.box(f, s, o.c - o.w / 2, d, d + 0.05, FOOT, rock); s = o.c + o.w / 2; } b.box(f, s, s1, d, d + 0.05, FOOT, rock); });
  brick(b, () => b.with({ ledge: [top, 0.4] }, () => b.wall(f, d, s0, s1, FOOT, top, ops)), color);
}

function west(b: Builder): void {
  const f = WEST, d = -NX, c = -NC, h = (NN - NS) / 2;
  wall(b, f, d, c - h, c + h, 4.2, [door(b, f, d, c, 1.15, 0.55, 2.65, false)], OLD, 0.53);
  gable(b, f, d, c, h, NR, 0.45, 0.4, OLD, 4.2);
  disc(b, f, d, c, 2.98, 0.68, 0.1, false, 'board'); disc(b, f, d, c, 5.05, 0.4, 0.2, true, 'pane'); disc(b, f, d, c, 7.05, 0.5, 0.12, false, 'board');
  white(b, () => { for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; b.beam(at(f, c + 0.1 * Math.cos(a), d + 0.03, 5.05 + 0.1 * Math.sin(a)), at(f, c + 0.4 * Math.cos(a), d + 0.03, 5.05 + 0.4 * Math.sin(a)), 0.045, 0.03, [f.dx, f.dy, 0]); } });
  for (const s of [-1, 1]) { lozenge(b, f, d, c + s * 2.27, 3.73, 1.2, 1.35, true); lozenge(b, f, d, c + s * 2.27, 2.6, 0.62, 0.9, false); }
}
function naveSides(b: Builder): void {
  const n = NN, s = -NS, x = [NX + 2.5, NX + 8.4], y = [NX + 2.5, NX + 8.72], ops = y.map(c => arched(b, SOUTH, s, c, 1.2, 1.14, 2.85));
  wall(b, SOUTH, s, NX, TX, 4.2, [...ops, porchDoor(b)], OLD, 0.53);
  wall(b, NORTH, n, -TX, -NX, 4.2, x.map(c => arched(b, NORTH, n, -c, 1.2, 1.14, 2.85)), OLD, 0.53);
  brick(b, () => { b.rect(SOUTH, NX, TE, s, 4.2, NR[0] + 0.45); b.rect(NORTH, -TE, -NX, n, 4.2, NR[0] + 0.45); }, OLD);
  // four pairs of small lozenges and the outline of a door bricked up, on the north side
  for (const c of [-1.44, -4.76, -7.38, -10.53]) for (const z of [2.95, 2.3]) lozenge(b, NORTH, n, -c, z, 0.5, 0.56, false);
  brick(b, () => b.box(NORTH, 5.85, 6.75, n, n + 0.03, 0.55, 2.45), [126, 78, 66]);
}
/** The door inside the porch, its hole in the nave's wall. */
function porchDoor(b: Builder): Opening {
  const f = SOUTH, d = -NS;
  b.with({ color: STUCCO, mat: MAT.plain, ao: 0.62 }, () => { b.rect(f, PX + 0.3, PC - 0.9, d + 0.02, FOOT, 3.2); b.rect(f, PC + 0.9, PE - 0.3, d + 0.02, FOOT, 3.2); b.rect(f, PC - 0.9, PC + 0.9, d + 0.02, 2.75, 3.2); });
  const o: Opening = { c: PC, w: 1.8, z0: 0.5, z1: 2.75, depth: 0.12, fill: 'open' };
  b.with({ color: WHITE, mat: MAT.plain, ao: 0.72 }, () => { b.rect(f, PC - 0.9, PC + 0.9, d - 0.12, 0.5, 2.75); b.with({ ao: 0.52 }, () => { b.rect(f, PC - 0.012, PC + 0.012, d - 0.11, 0.55, 2.7); for (const s of [-1, 1]) for (const [p, q] of [[0.7, 1.25], [1.38, 2.0], [2.12, 2.6]]) b.rect(f, PC + s * 0.45 - 0.29, PC + s * 0.45 + 0.29, d - 0.108, p, q); }); });
  return o;
}
function porch(b: Builder): void {
  const f = SOUTH, d = -PS, w = (PE - PX) / 2, arch: Opening = { c: PC, w: 2.2, z0: 0.35, z1: 2.0, rise: 1.08, depth: 0.32, fill: 'open' }, o = 0.3, k = (PR[1] - PR[0]) / (w + o), y = (s: number) => PR[1] - k * s - 0.04, top = 3.16;
  brick(b, () => {
    b.wall(f, d, PC - 1.1, PC + 1.1, FOOT, top, [arch]); b.extrude(f, [[PC - 1.1, top], [PC + 1.1, top], [PC + 1.1, y(1.1)], [PC, y(0)], [PC - 1.1, y(1.1)]], d - 0.3, d);
    b.poly([at(f, PC - w, d, FOOT), at(f, PC - 1.1, d, FOOT), at(f, PC - 1.1, d, y(1.1)), at(f, PC - w, d, y(w))]); b.poly([at(f, PC + 1.1, d, FOOT), at(f, PC + w, d, FOOT), at(f, PC + w, d, y(w)), at(f, PC + 1.1, d, y(1.1))]);
    b.rect(EAST, PS, NS, PE, FOOT, y(w)); b.rect(WEST, -NS, -PS, -PX, FOOT, y(w));
  }, OLD);
  // inside: the plastered sides, seen through the arch, and the brick floor
  b.with({ color: STUCCO, mat: MAT.plain, ao: 0.6 }, () => { b.rect(EAST, PS + 0.3, NS, PX + 0.3, 0.3, 3.2); b.rect(WEST, -NS, -PS - 0.3, -PE + 0.3, 0.3, 3.2); });
  brick(b, () => b.poly([[PX, PS, 0.35], [PE, PS, 0.35], [PE, NS, 0.35], [PX, NS, 0.35]]), OLD);
  stone(b, () => b.box(f, PC - 1.25, PC + 1.25, d, d + 0.35, FOOT, 0.2));
  slate(b, () => { const e = PS - 0.25; b.poly([[PX - o, NS, PR[0]], [PX - o, e, PR[0]], [PC, e, PR[1]], [PC, NS, PR[1]]]); b.poly([[PE + o, e, PR[0]], [PE + o, NS, PR[0]], [PC, NS, PR[1]], [PC, e, PR[1]]]); });
  white(b, () => { b.band(f, [[PC - w - o + 0.2, PR[0]], [PC, PR[1] - 0.17], [PC + w + o - 0.2, PR[0]]], [[PC - w - o, PR[0]], [PC, PR[1]], [PC + w + o, PR[0]]], d, d + 0.25); });
  eave(b, [[PX, NS], [PX, PS]], PR[0], o); eave(b, [[PE, PS], [PE, NS]], PR[0], o);
}
function transepts(b: Builder): void {
  const h = (TE - TX) / 2;
  for (const [f, d, c] of [[SOUTH, -TS, TC], [NORTH, TN, -TC]] as [Face, number, number][]) {
    wall(b, f, d, c - h, c + h, 4.5, [door(b, f, d, c, 0.95, 0.97, 2.4, true)]); gable(b, f, d, c, h, TR, 0.35, 0.32, BRICK, 4.5); disc(b, f, d, c, 4.45, 0.62, 0.1, false, 'pane');
  }
  wall(b, WEST, -TX, -NS, -TS, 5.05, [arched(b, WEST, -TX, 7.28, 1.2, 1.54, 3.1)]); wall(b, WEST, -TX, -TN, -NN, 5.05, [arched(b, WEST, -TX, -5.2, 1.2, 1.54, 3.1)]);
  wall(b, EAST, TE, CN, TN, 5.05, [arched(b, EAST, TE, 5.3, 1.2, 1.54, 3.1)]); wall(b, EAST, TE, TS, CS, 5.05, []);
  eave(b, [[TX, NS], [TX, TS]], TR[0], 0.35); eave(b, [[TX, TN], [TX, NN]], TR[0], 0.35); eave(b, [[TE, CN], [TE, TN]], TR[0], 0.35); eave(b, [[TE, TS], [TE, WS]], TR[0], 0.35);
  // old gravestones fastened to the south gable's wall
  stone(b, () => { for (const [s, w, z] of [[-2.35, 0.62, 2.1], [-1.5, 0.5, 1.85], [1.5, 0.56, 1.95], [2.35, 0.6, 2.2]]) { const q: Opening = { c: TC + s, w, z0: 0.7, z1: z, rise: w * 0.3 }; b.extrude(SOUTH, [[q.c + w / 2, 0.7], ...arcPoints(q, 6).reverse(), [q.c - w / 2, 0.7]].reverse() as P2[], -TS, -TS + 0.08); } });
}
function chancel(b: Builder): void {
  const c = (CS + CN) / 2, h = (CN - CS) / 2, east: Opening = { c, w: 3.1, z0: 3.6, z1: 5.0, rise: 0.75, depth: 0.2, fill: 'open' }, side: Opening = { c: -8.75, w: 1.95, z0: 2.15, z1: 3.75, rise: 0.32, depth: 0.2, fill: 'open' };
  const glass = (f: Face, d: number, o: Opening, lights: number) => window(b, f, d, o.c, o.w, o.z0, o.z1, { rise: o.rise, lights, bars: 4, depth: 0.2, frame: WHITE, sill: MARBLE });
  wall(b, EAST, CE, CS, CN, 5.9, [glass(EAST, CE, east, 6)]); gable(b, EAST, CE, c, h, CR, 0.45, 0.4, BRICK, 5.9);
  wall(b, NORTH, CN, -CE, -TE, 5.05, [glass(NORTH, CN, side, 5)]); brick(b, () => b.rect(SOUTH, TE, CE, -CS, FOOT, 5.05));
  eave(b, [[CE, CN], [TE, CN]], CR[0], 0.45);
  brick(b, () => { for (const [f, s, d] of [[EAST, CS + 0.2, CE], [EAST, CN - 0.2, CE], [NORTH, -CE + 0.2, CN]] as [Face, number, number][]) b.box(f, s - 0.2, s + 0.2, d, d + 0.1, FOOT, CR[0] - 0.35); });
  stone(b, () => b.rect(EAST, c - 0.35, c + 0.35, CE + 0.012, 2.55, 2.8));
}
function roofs(b: Builder): void {
  slate(b, () => {
    const g = (x0: number, x1: number, y: number, w: number, [z0, z1]: number[]) => { b.poly([[x0, y - w, z0], [x1, y - w, z0], [x1, y, z1], [x0, y, z1]]); b.poly([[x1, y + w, z0], [x0, y + w, z0], [x0, y, z1], [x1, y, z1]]); };
    g(NX - 0.4, TE + 0.1, NC, (NN - NS) / 2 + 0.45, NR); g(TE, CE + 0.4, (CS + CN) / 2, (CN - CS) / 2 + 0.45, CR);
    const w = (TE - TX) / 2 + 0.35, y0 = TS - 0.32, y1 = TN + 0.32;
    b.poly([[TC + w, y0, TR[0]], [TC + w, y1, TR[0]], [TC, y1, TR[1]], [TC, y0, TR[1]]]); b.poly([[TC - w, y1, TR[0]], [TC - w, y0, TR[0]], [TC, y0, TR[1]], [TC, y1, TR[1]]]);
  });
  // the nave's end above the chancel's lower roof, and its eaves
  brick(b, () => { const h = (NN - NS) / 2, k = (NR[1] - NR[0]) / (h + 0.45); b.poly([at(EAST, NC - h, TE + 0.1, NR[1] - k * h), at(EAST, NC + h, TE + 0.1, NR[1] - k * h), at(EAST, NC, TE + 0.1, NR[1] - 0.03)]); });
  eave(b, [[NX, NS], [TX, NS]], NR[0], 0.45); eave(b, [[TX, NN], [NX, NN]], NR[0], 0.45);
  for (const [x0, x1, y0, y1, z] of chimneys) brick(b, () => { const h = z > 9.6 ? 0.75 : 0.3; mass(b, x0, y0, x1, y1, z > 9.6 ? FOOT : 7.6, z - h); mass(b, x0 - 0.07, y0 - 0.07, x1 + 0.07, y1 + 0.07, z - h, z - 0.18, { bottom: true }); mass(b, x0, y0, x1, y1, z - 0.18, z); });
}
/** The tower, with the narrow link beside it: two arched stages, the belfry's four gables, and the eight-sided spire. */
function tower(b: Builder): void {
  brick(b, () => { b.rect(SOUTH, TE, WX, -WS - 0.3, FOOT, LR); }); white(b, () => b.box(SOUTH, TE + 0.33, TE + 0.67, -WS - 0.3, -WS - 0.24, 1.7, 3.4, { bottom: true })); b.with({ color: [0, 0, 60], mat: MAT.pane }, () => b.poly([at(SOUTH, TE + 0.38, -WS - 0.23, 1.76), at(SOUTH, TE + 0.62, -WS - 0.23, 1.76), at(SOUTH, TE + 0.62, -WS - 0.23, 3.34), at(SOUTH, TE + 0.38, -WS - 0.23, 3.34)], [[0, 0], [1, 0], [1, 1.99], [0, 1.99]]));
  b.with({ color: TIN, mat: MAT.plain }, () => { const y0 = WS + 0.2, y1 = CS + 0.6; b.poly([[TE - 0.3, y0, LR + 0.25], [WX, y0, LR], [WX, y1, LR], [TE - 0.3, y1, LR + 0.25]]); b.poly([[TE, CS - 0.1, LR + 0.9], [WE, CS - 0.1, LR], [WE, CS + 0.9, LR + 0.9], [TE, CS + 0.9, LR + 0.9]]); });
  const fs: [Face, number, number][] = [[SOUTH, WCX, -WS], [EAST, WCY, WE], [NORTH, -WCX, WN], [WEST, -WCY, -WX]];
  fs.forEach(([f, c, d], i) => {
    const lit = i < 2, s0 = c - WH, s1 = c + WH, w = 1.2;
    const low = i === 0 ? [door(b, f, d, c, w, 0.95, 3.0, true)] : i === 1 ? [arched(b, f, d, c, 1.25, 1.7, 3.45, false)] : [];
    brick(b, () => { b.wall(f, d, s0, s1, FOOT, 5.2, low); b.with({ ledge: [9.4, 0.25] }, () => b.wall(f, d, s0, s1, 5.2, 9.45, lit ? [arched(b, f, d, c, w, 5.8, 7.45, false)] : [])); });
    // the belfry: a pair of louvred arches under a round window or the date
    const pair = [-0.62, 0.62].map((q): Opening => ({ c: c + q, w: 0.9, z0: STRING + 0.3, z1: 11.4, rise: 0.45, depth: 0.14, fill: 'louver' }));
    b.with({ color: BRICK, mat: MAT.brick, ledge: [EAVE, 0.35] }, () => b.wall(f, d, s0, s1, 9.45, EAVE - 0.35, [pair[0], pair[1]].map(o => ({ ...o, fill: 'open' }))));
    white(b, () => { for (const o of pair) { b.band(f, [[o.c - 0.45, o.z0], ...arcPoints(o), [o.c + 0.45, o.z0]], [[o.c - 0.53, o.z0], ...arcPoints(o, 10, 0.08), [o.c + 0.53, o.z0]], d, d + 0.06); b.with({ mat: MAT.louver }, () => { const q = arcPoints(o); b.poly([at(f, o.c - 0.45, d - 0.13, o.z0), at(f, o.c + 0.45, d - 0.13, o.z0), at(f, o.c + 0.45, d - 0.13, o.z1), at(f, o.c - 0.45, d - 0.13, o.z1)], [[-0.45, 0], [0.45, 0], [0.45, 1.6], [-0.45, 1.6]]); for (let k = 0; k + 1 < q.length; k++) b.poly([at(f, q[k][0], d - 0.13, o.z1), at(f, q[k + 1][0], d - 0.13, o.z1), at(f, q[k + 1][0], d - 0.13, q[k + 1][1]), at(f, q[k][0], d - 0.13, q[k][1])], [[q[k][0] - o.c, 1.6], [q[k + 1][0] - o.c, 1.6], [q[k + 1][0] - o.c, q[k + 1][1] - o.z0], [q[k][0] - o.c, q[k][1] - o.z0]]); }); } });
    gable(b, f, d, c, WH, [EAVE, PEAK], 0.35, 0.35, BRICK, EAVE - 0.35);
    if (i === 1) stone(b, () => b.rect(f, c - 0.42, c + 0.42, d + 0.015, 12.45, 12.75)); else disc(b, f, d, c, 12.62, 0.24, 0.1, true, 'pane');
  });
  white(b, () => b.sweep([[WX, WS], [WE, WS], [WE, WN], [WX, WN]], true, [[0, 9.3], [0.08, 9.34], [0.1, 9.5], [0.26, 9.58], [0.28, 9.74], [0, 9.84]]));
  b.with({ color: TIN, mat: MAT.plain }, () => {
    const w = WH + 0.35, c: P3 = [WCX, WCY, PEAK];
    for (let i = 0; i < 4; i++) {
      const cs = [1, 0, -1, 0][i], sn = [0, 1, 0, -1][i], q = (x: number, y: number, z: number): P3 => [WCX + x * cs - y * sn, WCY + x * sn + y * cs, z];
      b.poly([q(w, -w, EAVE), q(w, 0, PEAK), c]); b.poly([q(w, 0, PEAK), q(w, w, EAVE), c]);
    }
  });
  b.with({ color: SPIRE, mat: MAT.slate }, () => b.stack(WCX, WCY, 8, [[SR, S0], [SQ, S1]]));
  b.with({ color: TIN, mat: MAT.plain }, () => { const k = 1 / Math.cos(Math.PI / 8); for (let i = 0; i < 8; i++) { const a = (i + 0.5) * Math.PI / 4, c = Math.cos(a), s = Math.sin(a), p = (r: number, z: number): P3 => [WCX + r * k * c, WCY + r * k * s, z]; b.beam(p(SR, S0), p(SQ, S1), 0.1, 0.05, [c, s, 0.2]); } });
  white(b, () => { b.stack(WCX, WCY, 8, [[SQ + 0.02, S1 - 0.15], [0.6, S1 + 0.05], [0.6, S1 + 0.2], [0.42, S1 + 0.32], [0.36, S1 + 0.95], [0.52, S1 + 1.05], [0.52, S1 + 1.2], [0.24, S1 + 1.35], [0.12, CAP]]);
    // the cross, its arms north and south
    const f = EAST, c = WCY, z = CROSS - 0.68; b.box(f, c - 0.09, c + 0.09, WCX - 0.09, WCX + 0.09, CAP - 0.1, CROSS - 0.12, { back: true }); b.box(f, c - 0.5, c + 0.5, WCX - 0.09, WCX + 0.09, z - 0.09, z + 0.09, { back: true, bottom: true });
    for (const [s, h] of [[c - 0.55, z], [c + 0.55, z], [c, CROSS - 0.13]]) b.box(f, s - 0.13, s + 0.13, WCX - 0.11, WCX + 0.11, h - 0.13, h + 0.13, { back: true, bottom: true }); });
}

export const OLD_TRINITY_NEAR: NearModel = {
  id: 'old-trinity-near', place: spec.place as NearModel['place'], square: [-13, -10.5, 13, 9.5], roofs: 'old-trinity', reach: 14, height: 23, stands: spec.stands as [number, number], near: 1200, make: 2000,
  steps: b => [() => west(b), () => naveSides(b), () => porch(b), () => transepts(b), () => chancel(b), () => roofs(b), () => tower(b)],
  boxes: () => [[NX + 0.4, NS + 0.4, TE, NN - 0.4, 4.2], [NX + 0.4, NC - 1.8, TE, NC + 1.8, 6.6], [TX + 0.4, TS + 0.4, TE - 0.4, TN - 0.4, 4.6], [TE, CS + 0.4, CE - 0.4, CN - 0.4, 4.4], [WX + 0.3, WS + 0.3, WE - 0.3, WN - 0.3, 12.5], [WCX - 0.9, WCY - 0.9, WCX + 0.9, WCY + 0.9, 16]],
};
