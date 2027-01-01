/**
 * The First Bank of the United States in detail (detail/near.ts): a marble front with a portico of six Corinthian columns and an
 * eagle in its gable, brick sides with marble lintels, a balustrade all round, and a low hipped roof between six chimneys. The
 * walls, the eaves, the balustrade, and the roofs are the City's 2025 LiDAR (first_bank.json); the front's and the sides' levels and bays
 * are scaled from the HABS elevations (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './first_bank.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { surround, window } from '../detail/brick_parts';
import { slab, temple } from '../detail/classic_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, sides } from '../detail/order';
import { sheet } from '../detail/storeys';

const { walls: [XW, XE, HY], eaves: [ZE, OUT], rail: ZB, roof: [Z0, ZR, RX, RS, RN], portico: [PX, PH, PZ], levels: [F, CAP, FR, CO], columns: COLS, bays: BAYS, sides: SIDES, stacks: STACKS, wing: WING } = spec;
const MARBLE: RGB = [203, 199, 190], PALE: RGB = [212, 207, 196], GREY: RGB = [176, 177, 175], BRICK: RGB = [150, 78, 64], WHITE: RGB = [226, 222, 210], ROOF: RGB = [132, 120, 108], LEAD: RGB = [112, 132, 122], DOOR: RGB = [74, 48, 38], IRON: RGB = [40, 40, 42], GOLD: RGB = [190, 150, 62];
const S: Face = face(0), E: Face = face(90), N: Face = face(180), W: Face = face(270);
const DROP = -2.7, BEAM = PH - 0.85, AX = PX - 1.31, OP = PX - OUT;   // the ground's fall, the portico's half width at its beam, the columns' line, and the beam's face
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
const LOW: P2 = [2.27, 5.16], HIGH: P2 = [7.84, 10.7], ATTIC: P2 = [11.75, 13.1], PANEL: P2 = [6.38, 7.03];

/** A marble window's dressing: its frame, a sill, and a shelf on two consoles. */
function dress(b: Builder, f: Face, d: number, c: number, w: number, [z0, z1]: P2): void {
  const h = w / 2, t = 0.17;
  set(b, PALE, () => {
    b.band(f, [[c - h, z0], [c - h, z1], [c + h, z1], [c + h, z0]], [[c - h - t, z0], [c - h - t, z1 + t], [c + h + t, z1 + t], [c + h + t, z0]], d, d + 0.09);
    b.box(f, c - h - 0.36, c + h + 0.36, d - 0.3, d + 0.2, z0 - 0.2, z0 + 0.01, { bottom: true });
    b.box(f, c - h - 0.36, c + h + 0.36, d, d + 0.16, z1 + t, z1 + t + 0.14, { bottom: true });
    b.box(f, c - h - 0.48, c + h + 0.48, d, d + 0.34, z1 + t + 0.14, z1 + t + 0.28, { bottom: true });
    for (const e of [-1, 1]) b.box(f, c + e * (h + 0.29) - 0.1, c + e * (h + 0.29) + 0.1, d, d + 0.2, z1 - 0.55, z1 + t, { bottom: true });
  });
}
/** The marble front: seven bays of two storeys between pilasters, with sunk panels between the storeys and an arched door. */
function front(b: Builder): void {
  const lo: Opening[] = [], hi: Opening[] = [], o = { lights: 4, bars: 6, depth: 0.28, frame: WHITE, sill: null };
  for (const c of BAYS.flatMap(s => [-s, s])) { lo.push(window(b, E, XE, c, 1.4, ...LOW, o)); hi.push(window(b, E, XE, c, 1.4, ...HIGH, o)); dress(b, E, XE, c, 1.4, LOW); }
  hi.push(window(b, E, XE, 0, 1.4, ...HIGH, o)); lo.push({ c: 0, w: 1.7, z0: F, z1: 4.45, rise: 0.85, depth: 0.55, fill: 'open' });
  for (const h of hi) dress(b, E, XE, h.c, 1.4, HIGH);
  set(b, MARBLE, () => { b.wall(E, XE, -HY, HY, F, 6.0, lo); b.rect(E, -HY, HY, XE, 6.0, 7.5); b.wall(E, XE, -HY, HY, 7.5, CO, hi); }, MAT.ashlar);
  // the panels, with carved swags under the portico
  for (const c of [0, ...BAYS.flatMap(s => [-s, s])]) {
    const under = Math.abs(c) < 5; b.with({ color: under ? PALE : GREY, mat: under ? MAT.carved : MAT.plain, ao: 0.86 }, () => b.rect(E, c - 0.68, c + 0.68, XE + 0.015, ...PANEL));
    set(b, PALE, () => { const [z0, z1] = PANEL; b.band(E, [[c - 0.68, z0], [c - 0.68, z1], [c + 0.68, z1], [c + 0.68, z0], [c - 0.68, z0]], [[c - 0.76, z0 - 0.08], [c - 0.76, z1 + 0.08], [c + 0.76, z1 + 0.08], [c + 0.76, z0 - 0.08], [c - 0.76, z0 - 0.08]], XE, XE + 0.05); });
  }
  // the door under its fan
  set(b, GREY, () => b.box(E, -0.85, 0.85, XE - 0.6, XE + 0.1, F - 0.2, F + 0.02));
  set(b, DOOR, () => { b.rect(E, -0.85, 0.85, XE - 0.5, F, 4.3); for (const e of [-1, 1]) for (const [a, c] of [[F + 0.2, F + 1.3], [F + 1.5, F + 2.9]]) b.box(E, e * 0.42 - 0.28, e * 0.42 + 0.28, XE - 0.5, XE - 0.45, a, c, { bottom: true }); b.box(E, -0.02, 0.02, XE - 0.5, XE - 0.44, F, 4.2); });
  sheet(b, E, XE - 0.48, Array.from({ length: 11 }, (_, i): P2 => [0.84 * Math.cos(i * Math.PI / 10), 4.45 + 0.84 * Math.sin(i * Math.PI / 10)]));
  set(b, WHITE, () => { b.box(E, -0.85, 0.85, XE - 0.5, XE - 0.36, 4.2, 4.45, { bottom: true }); for (let k = 1; k < 6; k++) { const a = k * Math.PI / 6; b.beam(at(E, 0, XE - 0.47, 4.45), at(E, 0.84 * Math.cos(a), XE - 0.47, 4.45 + 0.84 * Math.sin(a)), 0.05, 0.05, [1, 0, 0]); } });
  surround(b, E, XE, { c: 0, w: 1.7, z0: F, z1: 4.45, rise: 0.85 }, 0.3, { mat: MAT.plain, color: PALE }, PALE, F, 0.12);
  // the pilasters: two on each side of the portico, and one behind each of its columns
  set(b, PALE, () => { for (const c of [12.98, 9.67, COLS[2], COLS[1], COLS[0]]) for (const e of [-1, 1]) b.pilaster(E, e * c, XE, F, CAP, 1.02, 0.2); });
  // the basement's courses, and the corner's quoins on the brick sides
  set(b, GREY, () => { b.rect(E, -HY - 0.08, HY + 0.08, XE + 0.1, DROP, F - 0.12); b.box(E, -HY - 0.14, HY + 0.14, XE, XE + 0.2, F - 0.12, F + 0.02, { bottom: true }); }, MAT.rustic);
  set(b, PALE, () => { for (const f of [S, N]) for (let i = 0, z = F; z < CO - 0.3; i++, z += 0.4) { const w = i % 2 ? 0.5 : 0.95, s = f === S ? XE - w : -XE; b.box(f, s, s + w, HY, HY + 0.05, z, Math.min(CO, z + 0.38), { bottom: true }); } });
}
/** Volutes and leaves of a Corinthian capital stand out at its corners. */
function capital(b: Builder, y: number): void {
  const r = 0.51, z = CAP - 1.12;
  set(b, PALE, () => {
    for (const [i, k] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.lathe(AX + i * r * 0.98, y + k * r * 0.98, [[0.02, z + 0.5], [0.09, z + 0.62], [0.15, z + 0.78], [0.15, z + 0.9], [0.06, z + 1.02]], 7);
    for (let i = 0; i < 16; i++) { const a = (i + 0.5) * Math.PI / 8, q = i % 2 ? 1.12 : 1.02, h = i % 2 ? 0.62 : 0.36; b.lathe(AX + Math.cos(a) * r * q, y + Math.sin(a) * r * q, [[0.05, z], [0.08, z + h * 0.5], [0.13, z + h * 0.92], [0.02, z + h * 1.08]], 5); }
  });
}
function portico(b: Builder): void {
  for (const c of COLS) for (const e of [-1, 1]) { set(b, PALE, () => b.column(E, e * c, AX, F, CAP, 0.51, 24)); capital(b, e * c); }
  // the beam's back and underside, and the ceiling
  const back = OP - 1.15;
  b.with({ color: MARBLE, mat: MAT.plain, ao: 0.62 }, () => {
    const down = (x0: number, y0: number, x1: number, y1: number, z: number) => plate(b, x0, y0, x1, y1, z, true);
    down(back, -BEAM, OP, BEAM, CAP); down(XE, -BEAM, back, -BEAM + 1.1, CAP); down(XE, BEAM - 1.1, back, BEAM, CAP); down(XE, -BEAM + 1.1, back, BEAM - 1.1, FR);
    b.rect(W, -BEAM + 1.1, BEAM - 1.1, -back, CAP, FR); b.rect(N, -back, -XE, -BEAM + 1.1, CAP, FR); b.rect(S, XE, back, -BEAM + 1.1, CAP, FR);
  });
  set(b, MARBLE, () => temple(b, E, 0, PH, PX, RX, ZE, PZ, OUT, ROOF), MAT.plain);
  relief(b);
  // seven steps on three sides
  const n = 7, rise = F / n; set(b, GREY, () => { for (let i = 0; i < n; i++) { const g = (n - i) * 0.3; b.box(E, -PH + 0.35 - g, PH - 0.35 + g, XE, PX - 0.7 + g, i ? i * rise : DROP, (i + 1) * rise); } });
}
/** The gable's carving: an eagle with its wings spread, a shield, and a horn of plenty and leaves on either side. Shapes, not likenesses. */
function relief(b: Builder): void {
  const d = OP + 0.14, p = (s: number, z: number, r: number): [number, number, number, number] => [...at(E, s, d, ZE + z), r];
  set(b, PALE, () => {
    // the wings, two layers of feathers each; then the body, the head to one side, and the shield
    for (const e of [-1, 1]) for (const [k, t] of [[1, 0.1], [0.72, 0.2]]) {
      const w: P2[] = [[0.12, 1.45], [0.42, 1.78], [0.85, 1.98], [1.22, 1.88], [1.42, 1.62], [1.34, 1.3], [1.16, 1.28], [1.12, 1.06], [0.92, 1.08], [0.86, 0.88], [0.66, 0.92], [0.58, 0.74], [0.3, 0.82]], q = w.map(([s, z]): P2 => [e * (0.12 + (s - 0.12) * k * 1.22), ZE + 1.38 + (z - 1.45) * k]);
      const c = q.reduce((g, v): P2 => [g[0] + v[0] / q.length, g[1] + v[1] / q.length], [0, 0]); for (let i = 0; i < q.length; i++) { const u = q[i], v = q[(i + 1) % q.length], tri = [c, u, v]; if ((u[0] - c[0]) * (v[1] - c[1]) - (u[1] - c[1]) * (v[0] - c[0]) < 0) tri.reverse(); b.extrude(E, tri, d - 0.12, d + t); }
    }
    b.limb([p(0, 0.55, 0.12), p(0, 0.95, 0.27), p(0, 1.4, 0.27), p(-0.05, 1.72, 0.17), p(-0.1, 1.95, 0.15), p(-0.3, 1.93, 0.05)], 8);
    b.extrude(E, [[0.0, 0.28], [0.36, 0.52], [0.38, 1.0], [-0.38, 1.0], [-0.36, 0.52]].map(([s, z]): P2 => [s, ZE + z]), d - 0.1, d + 0.36);
    for (const e of [-1, 1]) { b.limb([p(e * 0.6, 0.55, 0.1), p(e * 1.5, 0.42, 0.16), p(e * 2.3, 0.55, 0.26)], 7); for (let k = 0; k < 11; k++) { const a = k * 2.4, q = 0.12 * Math.sqrt(k); b.limb([p(e * (2.65 + q * Math.cos(a) * 1.5), 0.62 + q * Math.sin(a), 0.14), p(e * (2.7 + q * Math.cos(a) * 1.6), 0.64 + q * Math.sin(a), 0.11)], 5); } b.limb([p(e * 3.0, 0.4, 0.12), p(e * 4.0, 0.28, 0.05)], 5); }
  });
}
/** The brick sides and back, with marble lintels stepped up over a keystone. */
function brick(b: Builder): void {
  const o = { lights: 4, bars: 6, depth: 0.16, frame: WHITE, sill: PALE }, W0 = 1.42;
  const wall = (f: Face, d: number, s0: number, s1: number, cs: number[], skip: (c: number, row: number) => boolean = () => false) => {
    const rows = [LOW, HIGH, ATTIC].map((z, i) => cs.filter(c => !skip(c, i)).map(c => window(b, f, d, c, W0, ...z, { ...o, bars: i === 2 ? 4 : 6 })));
    set(b, BRICK, () => { b.wall(f, d, s0, s1, F, 6.0, rows[0]); b.rect(f, s0, s1, d, 6.0, 7.5); b.wall(f, d, s0, s1, 7.5, 11.3, rows[1]); b.wall(f, d, s0, s1, 11.3, CO + 0.1, rows[2]); }, MAT.brick);
    b.with({ color: BRICK, mat: MAT.brick, ao: 0.72 }, () => { for (const c of cs) if (!skip(c, 0)) b.rect(f, c - 0.68, c + 0.68, d + 0.012, ...PANEL); });
    set(b, PALE, () => { for (const [i, z] of [[0, LOW[1]], [1, HIGH[1]]]) for (const c of cs) if (!skip(c, i)) { const h = W0 / 2; b.extrude(f, [[c - h, z], [c + h, z], [c + h + 0.17, z + 0.36], [c - h - 0.17, z + 0.36]], d - 0.05, d + 0.05); b.box(f, c - 0.3, c + 0.3, d, d + 0.055, z + 0.34, z + 0.44); b.box(f, c - 0.15, c + 0.15, d, d + 0.075, z + 0.1, z + 0.52, { bottom: true }); } });
    set(b, GREY, () => { b.rect(f, s0, s1, d + 0.08, DROP, F - 0.1); b.poly([at(f, s0, d + 0.08, F - 0.1), at(f, s1, d + 0.08, F - 0.1), at(f, s1, d, F), at(f, s0, d, F)]); }, MAT.ashlar);
  };
  wall(S, HY, XW, XE, SIDES.map(q => XE - q)); wall(N, HY, -XE, -XW, SIDES.map(q => -XE + q));
  wall(W, -XW, -HY, HY, [-11.0, -7.5, -3.75, 0, 3.8, 7.55, 11.1], (c, row) => row < 2 && -c > WING[2] - 1 && -c < WING[3] + 1);
  // the rain pipes
  set(b, WHITE, () => { for (const f of [S, N]) for (const q of [1.35, 11.28 + 1.9, 21.3]) { const s = f === S ? XE - q : -XE + q; b.box(f, s - 0.06, s + 0.06, HY, HY + 0.13, 0, CO, { top: false }); b.box(f, s - 0.13, s + 0.13, HY, HY + 0.22, CO - 0.45, CO, { bottom: true }); } });
}
/** The entablature of the front and its portico, the cornice all round with its brackets, and the balustrade over it. */
function order(b: Builder): void {
  const p = 0.07, line: P2[] = [[XE + p, -HY], [XE + p, -BEAM], [OP, -BEAM], [OP, BEAM], [XE + p, BEAM], [XE + p, HY]], ring: P2[] = [[XW, HY], [XW, -HY], ...line];
  set(b, MARBLE, () => { b.sweep(line, false, [[0, CAP], [0, CAP + 0.32], [0.05, CAP + 0.32], [0.05, FR - 0.14], [0.14, FR], [0, FR + 0.03], [0, CO]]); });
  set(b, PALE, () => b.sweep(ring, true, cornice(CO, ZE - CO - 0.14, OUT - 0.07)));
  // brackets under the cornice on every run
  set(b, PALE, () => { const zb = CO + (ZE - CO - 0.14) * 0.46; for (let i = 0; i < ring.length; i++) { const a = ring[i], c = ring[(i + 1) % ring.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]); if (l < 1) continue; const f = face(Math.atan2(c[1] - a[1], c[0] - a[0]) * 180 / Math.PI, a[0], a[1]); b.blocks(f, 0.1, l - 0.1, 0.1, 0.62, zb - 0.2, zb, 0.72, 0.4); b.blocks(f, 0, l, 0.02, 0.14, CO + 0.02, CO + 0.12, 0.24, 0.55); } });
  // the balustrade: panelled piers and turned balusters, let into the portico's roof
  const D = 0.1, x0 = XW + D, x1 = XE - D, y = HY - D;
  const run = (f: Face, d: number, s0: number, s1: number, n: number) => {
    const w = (s1 - s0) / n, h = 0.42;
    set(b, WHITE, () => {
      b.box(f, s0, s1, d - 0.35, d + 0.08, ZE - 0.1, ZE + 0.55, { back: true });
      b.box(f, s0, s1, d - 0.34, d + 0.07, ZB - 0.26, ZB - 0.04, { back: true, bottom: true });
      for (let i = 0; i <= n; i++) { const s = s0 + i * w; b.box(f, s - h, s + h, d - 0.46, d + 0.14, ZE - 0.1, ZB - 0.14, { back: true }); b.box(f, s - h - 0.07, s + h + 0.07, d - 0.53, d + 0.21, ZB - 0.14, ZB, { back: true, bottom: true }); }
      for (let i = 0; i < n; i++) { const a = s0 + i * w + h, c = a + w - 2 * h, k = Math.max(1, Math.round((c - a) / 0.36)); for (let j = 0; j < k; j++) { const [px, py] = at(f, a + (j + 0.5) * (c - a) / k, d - 0.13, 0); b.lathe(px, py, [[0.09, ZE + 0.55], [0.055, ZE + 0.66], [0.12, ZE + 0.86], [0.05, ZE + 1.2], [0.09, ZB - 0.26]], 6); } }
    });
    b.with({ color: WHITE, mat: MAT.plain, ao: 0.8 }, () => { for (let i = 0; i <= n; i++) { const s = s0 + i * w; b.rect(f, s - 0.27, s + 0.27, d + 0.15, ZE + 0.62, ZB - 0.32); } });
  };
  run(S, y, x0 + 0.4, x1 - 0.4, 6); run(N, y, -x1 + 0.4, -x0 - 0.4, 6); run(W, -x0, -y + 0.4, y - 0.4, 7);
  for (const e of [-1, 1]) run(E, x1, e < 0 ? -y + 0.4 : 5.9, e < 0 ? -5.9 : y - 0.4, 2);
}
function roof(b: Builder): void {
  const a = 1.0, x0 = XW + a, x1 = XE - a, y = HY - a, lo: P3[] = [[x0, -y, Z0], [x1, -y, Z0], [x1, y, Z0], [x0, y, Z0]], s: P3 = [RX, RS, ZR], n: P3 = [RX, RN, ZR];
  set(b, LEAD, () => { for (const q of sides(XW - OUT + 0.1, -HY - OUT + 0.1, XE + OUT - 0.1, HY + OUT - 0.1)) b.poly([at(q.f, q.s0, q.d, ZE - 0.125), at(q.f, q.s1, q.d, ZE - 0.125), at(q.f, q.s1 - 1.3, q.d - 1.3, ZE + 0.12), at(q.f, q.s0 + 1.3, q.d - 1.3, ZE + 0.12)]); plate(b, XW + 0.1, -HY + 0.1, XE - 0.1, HY - 0.1, ZE + 0.5); mass(b, x0, -y, x1, y, ZE + 0.5, Z0 + 0.02, { top: false }); }, MAT.copper);
  set(b, ROOF, () => { slab(b, [lo[0], lo[1], s]); slab(b, [lo[1], lo[2], n, s]); slab(b, [lo[2], lo[3], n]); slab(b, [lo[3], lo[0], s, n]); }, MAT.slate);
  set(b, LEAD, () => { for (const [p, q] of [[lo[0], s], [lo[1], s], [lo[2], n], [lo[3], n], [s, n]]) b.beam(p, q, 0.3, 0.07, [0, 0, 1]); }, MAT.copper);
  for (const x of STACKS) for (const e of [-1, 1]) {
    const c = e * (HY - 0.75); set(b, BRICK, () => mass(b, x - 0.72, c - 0.42, x + 0.72, c + 0.42, ZE, 18.5), MAT.brick);
    set(b, PALE, () => mass(b, x - 0.8, c - 0.5, x + 0.8, c + 0.5, 18.5, 18.64, { bottom: true }));
  }
}
/** The wing of 2026 behind, a gabled brick house joined to the bank by a slot of glass: its roof and its glazed flat are surveyed.
 *  # heuristic: its walls, after the published rendering of the design: a stone foot, two broad dark windows in the west gable
 *  with a stack of brick at each end of its flat top, the entrance under a canopy on the north, and blind panels on the south. */
function wing(b: Builder): void {
  const [x0, , y0, y1, e, r, a, c] = WING, g = 0.02, link = XW - 2.2, foot = 0.95, brickTone: RGB = [150, 92, 78], pts: P2[] = [[y0 - g, e], [y1 + g, e], [c, r], [a, r]];
  const m = -(a + c) / 2, dark = (f: Face, d: number, s0: number, s1: number, z0: number, z1: number, n: number, k: number): void => {
    set(b, IRON, () => b.box(f, s0, s1, d, d + 0.06, z0, z1, { bottom: true }), MAT.metal);
    b.with({ mat: MAT.sash, color: [0, 64, Math.round((s1 - s0) / n * 100)] }, () => b.poly([at(f, s0 + 0.12, d + 0.07, z0 + 0.1), at(f, s1 - 0.12, d + 0.07, z0 + 0.1), at(f, s1 - 0.12, d + 0.07, z1 - 0.1), at(f, s0 + 0.12, d + 0.07, z1 - 0.1)], [[0, 0], [n, 0], [n, k - 0.001], [0, k - 0.001]]));
  };
  set(b, brickTone, () => {
    b.poly(([[-y1, DROP], [-y0, DROP], [-y0, e], [-a, r - 0.01], [-c, r - 0.01], [-y1, e]] as P2[]).map(p => at(W, p[0], -x0, p[1])));
    b.poly([at(E, y0, link, DROP), at(E, y1, link, DROP), at(E, y1, link, e), at(E, c, link, r), at(E, a, link, r), at(E, y0, link, e)]);
    b.rect(S, x0, link, -y0, DROP, e); b.rect(N, -link, -x0, y1, DROP, e);
    // the stacks and the parapet between them on the west gable
    for (const y of [a, c]) mass(b, x0, y - 1.2, x0 + 0.9, y + 1.2, e + 2.6, r + 1.35); mass(b, x0, a, x0 + 0.5, c, r - 0.4, r + 0.55);
  }, MAT.brick);
  set(b, PALE, () => {
    for (const y of [a, c]) mass(b, x0 - 0.08, y - 1.28, x0 + 0.98, y + 1.28, r + 1.35, r + 1.5, { bottom: true }); mass(b, x0 - 0.06, a + 1.2, x0 + 0.56, c - 1.2, r + 0.55, r + 0.67, { bottom: true });
    // the gable's edge, and the eaves
    for (const [y, q] of [[y0, a], [y1, c]]) b.beam([x0 - 0.03, y, e + 0.02], [x0 - 0.03, q, r + 0.02], 0.12, 0.3, [0, 0, 1]);
    b.box(S, x0, link, -y0, -y0 + 0.22, e - 0.4, e, { bottom: true }); b.box(N, -link, -x0, y1, y1 + 0.22, e - 0.4, e, { bottom: true });
    for (const z of [1.7, 7.4]) { b.box(W, m - 2.4, m + 2.4, -x0, -x0 + 0.1, z - 0.2, z, { bottom: true }); b.box(W, m - 2.4, m + 2.4, -x0, -x0 + 0.1, z + 3.1, z + 3.4, { bottom: true }); }
    // the south side's blind panels
    for (const z of [1.7, 7.0]) for (const x of [link - 1.6]) { b.box(S, x - 0.6, x + 0.6, -y0, -y0 + 0.08, z - 0.15, z, { bottom: true }); b.box(S, x - 0.6, x + 0.6, -y0, -y0 + 0.08, z + 2.9, z + 3.15, { bottom: true }); }
  });
  set(b, GREY, () => { b.box(W, -y1, -y0, -x0, -x0 + 0.1, DROP, foot); b.box(S, x0, link, -y0, -y0 + 0.1, DROP, foot); b.box(N, -link, -x0, y1, y1 + 0.1, DROP, foot); });
  for (const z of [1.7, 7.4]) dark(W, -x0, m - 2.25, m + 2.25, z, z + 3.1, 4, 3);
  set(b, [112, 66, 56], () => { for (const z of [1.7, 7.0]) b.rect(S, link - 2.1, link - 1.1, -y0 + 0.01, z, z + 2.9); }, MAT.brick);
  // the entrance: glass doors in a stone frame, down past the ground, which falls away here, and a canopy hung over them
  const w = -(x0 + link) / 2;
  set(b, PALE, () => b.box(N, w - 2.4, w + 2.4, y1, y1 + 0.14, DROP, 5.9)); dark(N, y1 + 0.1, w - 1.9, w + 1.9, DROP, 5.5, 4, 6);
  set(b, IRON, () => { b.box(N, w - 3.6, w + 3.6, y1, y1 + 1.7, 2.62, 2.84, { bottom: true }); for (const s of [w - 3.2, w + 3.2]) b.beam(at(N, s, y1, 4.9), at(N, s, y1 + 1.6, 2.84), 0.05, 0.05, [0, 0, 1]); }, MAT.metal);
  // the slot of glass to the bank
  for (const [f, s0, s1, d] of [[S, link, XW, -y0 - 0.5], [N, -XW, -link, y1 - 0.5]] as [Face, number, number, number][]) dark(f, d, s0, s1, DROP, e - 0.3, 2, 5);
  set(b, IRON, () => plate(b, link, y0 + 0.5, XW, y1 - 0.5, e - 0.28), MAT.metal);
  set(b, [122, 150, 148], () => { slab(b, [[x0 + 0.02, pts[0][0], e], [link, pts[0][0], e], [link, a, r], [x0 + 0.02, a, r]]); slab(b, [[x0 + 0.02, pts[1][0], e], [link, pts[1][0], e], [link, c, r], [x0 + 0.02, c, r]]); plate(b, x0 + 0.02, a, link, c, r); }, MAT.copper);
  set(b, [100, 128, 127], () => { for (let x = x0 + 1; x < link; x += 0.6) for (const [y, q] of [[y0, a], [y1, c]]) b.beam([x, y, e + 0.02], [x, q, r + 0.02], 0.05, 0.05, [0, 0, 1]); });
  set(b, PALE, () => { for (const q of sides(x0 + 1.1, a + 0.4, link - 0.4, c - 0.4)) b.box(q.f, q.s0, q.s1, q.d - 0.3, q.d, r - 0.1, r + 0.5, { back: true }); });
  b.with({ mat: MAT.sash, color: [0, 0, 120] }, () => b.poly([[x0 + 1.3, a + 0.6, r + 0.3], [link - 0.6, a + 0.6, r + 0.3], [link - 0.6, c - 0.6, r + 0.3], [x0 + 1.3, c - 0.6, r + 0.3]], [[0, 0], [6, 0], [6, 3], [0, 3]]));
}
/** The two gateways beside the front: marble piers with urns, and iron gates under a gilded crest. */
function gates(b: Builder): void {
  for (const e of [-1, 1]) {
    for (const y of [HY + 0.95, HY + 4.6].map(q => q * e)) { set(b, GREY, () => { mass(b, XE - 0.75, y - 0.75, XE + 0.75, y + 0.75, DROP, 0.7); mass(b, XE - 0.6, y - 0.6, XE + 0.6, y + 0.6, 0.7, 3.1); mass(b, XE - 0.78, y - 0.78, XE + 0.78, y + 0.78, 3.1, 3.4, { bottom: true }); mass(b, XE - 0.5, y - 0.5, XE + 0.5, y + 0.5, 3.4, 3.55); }); set(b, PALE, () => b.lathe(XE, y, [[0.24, 3.55], [0.12, 3.72], [0.3, 3.92], [0.5, 4.25], [0.52, 4.4], [0.4, 4.45], [0.12, 4.72], [0.12, 4.8], [0.01, 4.95]], 12)); }
    const s0 = Math.min(e * (HY + 1.55), e * (HY + 4)), s1 = s0 + 2.45, m = (s0 + s1) / 2;
    set(b, IRON, () => { for (const z of [0.15, 1.3, 2.4]) b.box(E, s0, s1, XE - 0.03, XE + 0.03, z, z + 0.05, { back: true, bottom: true }); for (let i = 0; i <= 18; i++) { const s = s0 + i * 2.45 / 18; b.box(E, s - 0.016, s + 0.016, XE - 0.016, XE + 0.016, 0.1, 2.45, { back: true }); } const arch: P3[] = Array.from({ length: 9 }, (_, i) => at(E, s0 + i * 2.45 / 8, XE, 2.65 + 0.75 * Math.sin(i * Math.PI / 8))); for (let i = 0; i < 8; i++) b.beam(arch[i], arch[i + 1], 0.06, 0.06, [1, 0, 0]); }, MAT.iron);
    set(b, GOLD, () => { b.limb([[...at(E, m, XE, 2.7), 0.1], [...at(E, m, XE, 3.05), 0.14], [...at(E, m, XE, 3.3), 0.06]], 6); for (const q of [-1, 1]) b.limb([[...at(E, m, XE, 3.0), 0.09], [...at(E, m + q * 0.32, XE, 3.14), 0.08], [...at(E, m + q * 0.62, XE, 2.9), 0.03]], 5); }, MAT.metal);
  }
}

export const FIRST_BANK_NEAR: NearModel = {
  id: 'first-bank-near', place: spec.place as NearModel['place'], square: [-22, -18, 20, 18], roofs: 'first-bank', reach: 26, height: 19.5, stands: spec.stands as [number, number], clear: 0.65, near: 1800, make: 2800,
  steps: b => [() => front(b), () => portico(b), () => brick(b), () => order(b), () => { roof(b); wing(b); }, () => gates(b)],
  boxes: () => [[XW + 0.4, -HY + 0.4, XE - 0.4, HY - 0.4, ZE - 0.3], [XE - 0.6, -BEAM + 0.3, OP - 0.3, BEAM - 0.3, ZE - 0.2, CAP + 0.4], [RX - 6, -8, RX + 6, 8, 16.2], [WING[0] + 0.4, WING[2] + 0.4, XW, WING[3] - 0.4, WING[4] - 0.3], [XE, -PH + 0.5, PX - 0.9, PH - 0.5, F - 0.25]],
};
