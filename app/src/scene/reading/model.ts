/**
 * The headhouse of Reading Terminal in detail (docs/design/landmarks.md, "Landmarks in detail"): the front on Market Street of
 * pink brick and cream terra cotta over a stone ground storey, with its two pavilions, the arcade between them, the round
 * corner at 12th Street, and the great cornice; and the low building between it and the train shed. The plan and the heights
 * are measured (reading.json, from the City's 2025 LiDAR); the storeys and the dressings follow photographs and are illustrative.
 */
import spec from './reading.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { flat } from '../detail/film_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, string } from '../detail/order';
import { rowsWall } from '../detail/storeys';

const BRICK: RGB = [180, 118, 96], CREAM: RGB = [216, 202, 166], STONE: RGB = [180, 158, 138], ROOF: RGB = [150, 148, 144], DARK: RGB = [44, 42, 42], GREEN: RGB = [28, 84, 66], PLANT: RGB = [178, 180, 180];
const [X0, Y0, X1, Y1] = spec.walls, [R0, R1, RY] = spec.recess, [CX, CY] = spec.corner, [EX, EY] = spec.setback, TOP = spec.top;
const [Z1, Z2, Z3, Z4, Z5] = spec.storeys, FLOOR = (Z4 - Z3) / 4;
const set = (b: Builder, color: RGB, f: () => void, mat: Builder['mat'] = MAT.plain) => b.with({ color, mat }, f);
/** The walls' outline, counter-clockwise from the round corner. */
const PLAN: P2[] = [[CX, CY], [CX, Y0], [R0, Y0], [R0, RY], [R1, RY], [R1, Y0], [EX, Y0], [EX, EY], [X1, EY], [X1, Y1], [X0, Y1], [X0, CY]];
interface Run { f: Face; d: number; s0: number; s1: number; bays: number[]; plain?: boolean; low?: boolean; single?: boolean }
const row = (s0: number, s1: number, n: number, m = 0): number[] => Array.from({ length: n }, (_, i) => s0 + m + (i + 0.5) * (s1 - s0 - 2 * m) / n);
const S = face(0), E = face(90), N = face(180), W = face(270);
const RUNS: Run[] = [
  { f: S, d: -Y0, s0: CX, s1: R0, bays: row(CX, R0, 3, 1.2) }, { f: S, d: -RY, s0: R0, s1: R1, bays: row(R0, R1, 6, 0.6), low: true }, { f: S, d: -Y0, s0: R1, s1: EX, bays: row(R1, EX, 3, 1.2) },
  { f: S, d: -EY, s0: EX, s1: X1, bays: [(EX + X1) / 2], single: true }, { f: W, d: -X0, s0: -Y1, s1: -CY, bays: row(-Y1, -CY, 5, 0.6) },
  { f: N, d: Y1, s0: -X1, s1: -X0, bays: row(-X1, -X0, 14), plain: true }, { f: E, d: X1, s0: EY, s1: Y1, bays: [], plain: true },
  { f: E, d: EX, s0: Y0, s1: EY, bays: [], plain: true }, { f: E, d: R0, s0: Y0, s1: RY, bays: [], plain: true }, { f: W, d: -R1, s0: -RY, s1: -Y0, bays: [], plain: true },
  { f: W, d: -CX, s0: -CY, s1: -Y0, bays: [], plain: true }, { f: S, d: -CY, s0: X0, s1: CX, bays: [], plain: true }];
const twin = (r: Run, w: number, z0: number, z1: number, rise = 0): Opening[] => r.bays.flatMap(c => (r.single ? [0] : [-1, 1]).map((e): Opening => ({ c: c + e * (w / 2 + 0.24), w, z0, z1, rise, depth: 0.4 })));

/** Belts of moulded terra cotta across a wall, broken at its openings. */
function belts(b: Builder, r: Run, zs: number[], ops: Opening[]): void {
  set(b, CREAM, () => { for (const z of zs) { let s = r.s0; for (const o of ops.filter(q => q.z0 < z + 0.3 && q.z1 + (q.rise ?? 0) > z).sort((p, q) => p.c - q.c)) { const l = o.c - o.w / 2; if (l - s > 0.1) b.box(r.f, s, l, r.d, r.d + 0.09, z, z + 0.28, { bottom: true }); s = o.c + o.w / 2; } if (r.s1 - s > 0.1) b.box(r.f, s, r.s1, r.d, r.d + 0.09, z, z + 0.28, { bottom: true }); } });
}
function lower(b: Builder, r: Run): void {
  if (r.plain && !r.bays.length) { set(b, STONE, () => b.rect(r.f, r.s0, r.s1, r.d, -3, Z1), MAT.rustic); set(b, BRICK, () => b.rect(r.f, r.s0, r.s1, r.d, Z1, Z3), MAT.brick); if (r.s1 - r.s0 < 8) belts(b, r, [9, 10.2, 11.4, 12.6, 15, 16.2, 17.4], []); return; }
  if (r.plain) { set(b, BRICK, () => b.rect(r.f, r.s0, r.s1, r.d, -3, spec.link[1]), MAT.brick); return; }
  if (r.low) return;
  const shop = r.bays.map((c): Opening => ({ c, w: r.single ? 1.9 : 3.6, z0: 0.3, z1: 5.0, rise: r.single ? 0.5 : 0.95, depth: 0.7 }));
  set(b, STONE, () => b.wall(r.f, r.d, r.s0, r.s1, -3, Z1, shop), MAT.rustic);
  if (r.f === S && !r.single) set(b, GREEN, () => { for (const { c, w } of shop) b.poly([at(r.f, c - w / 2, r.d + 1.0, 2.7), at(r.f, c + w / 2, r.d + 1.0, 2.7), at(r.f, c + w / 2, r.d + 0.02, 4.1), at(r.f, c - w / 2, r.d + 0.02, 4.1)]); });
  const arch = twin(r, 1.45, Z1 + 1.5, Z1 + 4.3, 0.72), sq = twin(r, 1.4, Z2 + 0.9, Z2 + 3.9);
  set(b, BRICK, () => { b.wall(r.f, r.d, r.s0, r.s1, Z1, Z2, arch); b.wall(r.f, r.d, r.s0, r.s1, Z2, Z3, sq); }, MAT.brick);
  belts(b, r, [1.6, 2.7, 3.8].map(z => Z1 + z), arch); belts(b, r, [1.2, 2.2, 3.2].map(z => Z2 + z), sq);
  set(b, CREAM, () => {
    for (const o of arch) b.band(r.f, arcPoints(o), arcPoints(o, 10, 0.24), r.d, r.d + 0.14);
    for (const o of sq) { b.box(r.f, o.c - o.w / 2 - 0.2, o.c + o.w / 2 + 0.2, r.d, r.d + 0.16, o.z1, o.z1 + 0.35, { bottom: true }); b.box(r.f, o.c - o.w / 2 - 0.2, o.c + o.w / 2 + 0.2, r.d, r.d + 0.2, o.z0 - 0.25, o.z0, { bottom: true }); }
    for (const c of r.bays) { const h = r.single ? 1.1 : 2.1; for (const e of [-1, 1]) b.box(r.f, c + e * h * 0.7 - 0.2, c + e * h * 0.7 + 0.2, r.d, r.d + 0.7, Z3 - 1.0, Z3 - 0.1, { bottom: true, ti: 0.02 }); b.box(r.f, c - h, c + h, r.d, r.d + 0.95, Z3 - 0.15, Z3 + 0.2, { bottom: true }); b.balustrade(r.f, c - h, c + h, r.d + 0.78, Z3 + 0.2, 0.95, 0.36); }
  });
}
/** The four storeys of twin arches in strips of terra cotta between piers of brick, the storey of square windows, and the frieze. */
function upper(b: Builder, r: Run): void {
  if (r.plain) {
    const from = r.bays.length ? spec.link[1] : Z3, rows = Array.from({ length: 6 }, (_, i): [number, number] => [18 + i * 3.95, 20.1 + i * 3.95]);
    set(b, BRICK, () => { if (r.bays.length) rowsWall(b, r.f, r.d, r.s0, r.s1, from, Z5, rows, r.bays.map((c): [number, number, number] => [c - 0.65, c + 0.65, 1]), { bars: 1 }); else b.rect(r.f, r.s0, r.s1, r.d, from, r.s1 - r.s0 < 8 ? Z4 : Z5); }, MAT.brick);
    if (!r.bays.length && r.s1 - r.s0 < 8) set(b, CREAM, () => b.rect(r.f, r.s0, r.s1, r.d, Z4, Z5));
    set(b, CREAM, () => b.rect(r.f, r.s0, r.s1, r.d, Z5, TOP - 2)); return;
  }
  const h = r.single ? 1.15 : 2.15, edges = r.bays.flatMap(c => [c - h, c + h]);
  set(b, BRICK, () => { let s = r.s0; for (let i = 0; i < edges.length; i += 2) { b.rect(r.f, s, edges[i], r.d, Z3, Z4); s = edges[i + 1]; } b.rect(r.f, s, r.s1, r.d, Z3, Z4); }, MAT.brick);
  set(b, CREAM, () => {
    for (let i = 0; i < 4; i++) {
      const z = Z3 + i * FLOOR, ops = twin(r, r.single ? 1.4 : 1.3, z + 0.75, z + FLOOR - 1.35, 0.65);
      r.bays.forEach((c, k) => { const n = ops.length / r.bays.length; b.wall(r.f, r.d, c - h, c + h, z, z + FLOOR, ops.slice(k * n, k * n + n)); b.box(r.f, c - h, c + h, r.d, r.d + 0.12, z + FLOOR - 0.24, z + FLOOR, { bottom: true }); });
      for (const o of ops) b.band(r.f, arcPoints(o), arcPoints(o, 10, 0.2), r.d, r.d + 0.13);
      if (!r.single) for (const c of r.bays) { const [x, y] = at(r.f, c, r.d + 0.08, 0); b.lathe(x, y, [[0.13, z + 0.75], [0.11, z + FLOOR - 1.6], [0.2, z + FLOOR - 1.35]], 7); }
    }
    for (const s of edges) b.box(r.f, s - 0.14, s + 0.14, r.d, r.d + 0.16, Z3, Z4);
    const sq = twin(r, 1.3, Z4 + 0.9, Z4 + 3.3); b.wall(r.f, r.d, r.s0, r.s1, Z4, Z5, sq); b.rect(r.f, r.s0, r.s1, r.d, Z5, TOP - 2);
    for (const o of sq) b.band(r.f, [[o.c - o.w / 2, o.z0], [o.c - o.w / 2, o.z1], [o.c + o.w / 2, o.z1], [o.c + o.w / 2, o.z0]], [[o.c - o.w / 2 - 0.18, o.z0], [o.c - o.w / 2 - 0.18, o.z1 + 0.18], [o.c + o.w / 2 + 0.18, o.z1 + 0.18], [o.c + o.w / 2 + 0.18, o.z0]], r.d, r.d + 0.12);
  });
  // carved panels between the square windows, and the frieze with a round window over each bay's edge
  set(b, CREAM, () => { for (const s of [r.s0, ...r.bays.slice(1).map((c, i) => (c + r.bays[i]) / 2), r.s1]) { const a = Math.max(r.s0 + 0.15, s - 0.75), c = Math.min(r.s1 - 0.15, s + 0.75); b.box(r.f, a, c, r.d, r.d + 0.12, Z4 + 0.8, Z4 + 3.5, { bottom: true }); } b.rect(r.f, r.s0, r.s1, r.d + 0.03, Z5 + 0.35, TOP - 2.1); }, MAT.carved);
  set(b, CREAM, () => { for (const c of r.bays) b.roundel(r.f, r.d + 0.06, c, (Z5 + TOP - 1.7) / 2, 0.42, 0.2); });
}
/** The round corner at 12th Street, which ends in a balcony under the square corner of the storeys above. */
function corner(b: Builder): void {
  const r = spec.corner[2], top = spec.corner[3], ring = (color: RGB, mat: Builder['mat'], prof: P2[]) => set(b, color, () => b.lathe(CX, CY, prof, 28), mat);
  ring(STONE, MAT.plain, [[r, -3], [r, Z1 - 0.5], [r + 0.4, Z1 - 0.3], [r + 0.4, Z1]]);
  ring(BRICK, MAT.plain, [[r, Z1], [r, top - 1.3]]);
  for (const z of [1.6, 2.7, 3.8, 7.6, 8.6, 9.6]) ring(CREAM, MAT.plain, [[r, Z1 + z], [r + 0.09, Z1 + z], [r + 0.09, Z1 + z + 0.28], [r, Z1 + z + 0.28]]);
  ring(CREAM, MAT.plain, [[r, Z3 - 0.3], [r + 0.4, Z3 - 0.1], [r + 0.4, Z3 + 0.25], [r, Z3 + 0.3]]); ring(CREAM, MAT.plain, [[r, top - 1.5], [r + 0.15, top - 1.3], [r + 0.5, top - 0.5], [r + 0.5, top - 0.2], [0.01, top - 0.2]]);
  ring(CREAM, MAT.plain, [[r + 0.3, top - 0.2], [r + 0.3, top + 0.7], [r + 0.42, top + 0.7], [r + 0.42, top + 0.9], [r + 0.1, top + 0.9], [r + 0.1, top - 0.2]]);
  for (const [z0, z1, rise] of [[Z1 + 1.5, Z1 + 4.3, 0.6], [Z2 + 0.9, Z2 + 3.9, 0], [Z3 + 1.0, top - 2.9, 0.6]]) for (const a of [191, 225, 259]) {
    const f = face(a + 90, CX, CY), o: Opening = { c: 0, w: 1.15, z0, z1, rise, depth: 0.01 };
    set(b, CREAM, () => { b.box(f, -0.8, 0.8, r - 0.3, r + 0.1, z0 - 0.25, z1 + rise + 0.3, { bottom: true }); b.wall(f, r + 0.12, -0.575, 0.575, z0, z1 + rise + 0.05, [o]); });
  }
}
/** The arcade between the pavilions: stone piers, great arches of banded brick on columns, and a balustrade along its top. */
function arcade(b: Builder): void {
  const d = spec.arcade[0], z = spec.arcade[1], cs = row(R0, R1, 6, 0.4), w = 3.5;
  set(b, DARK, () => { b.rect(S, R0, R1, -RY, -3, z); }, MAT.dark);
  for (const c of cs) { set(b, [120, 104, 82], () => b.rect(S, c - 1.5, c + 1.5, -RY + 0.05, 0.1, 4.6), MAT.glass); set(b, CREAM, () => { b.wall(S, -RY + 0.5, c - 2.3, c + 2.3, Z1 + 0.2, 16.5, [-1, 1].map((e): Opening => ({ c: c + e * 0.95, w: 1.5, z0: Z1 + 1.2, z1: 13.2, rise: 0.75, depth: 0.3 }))); }); }
  set(b, STONE, () => b.wall(S, d, R0, R1, -3, Z1, cs.map((c): Opening => ({ c, w, z0: 0, z1: 4.9, rise: 1.1, depth: 0.9, fill: 'open' }))), MAT.rustic);
  const big = cs.map((c): Opening => ({ c, w, z0: Z1 + 0.9, z1: 13.4, rise: 1.75, depth: 0.7, fill: 'open' }));
  set(b, BRICK, () => b.wall(S, d, R0, R1, Z1, z, big), MAT.brick);
  set(b, STONE, () => { plate(b, R0, -d, R1, RY, Z1); plate(b, R0, -d + 0.7, R1, RY, z - 0.6, true); });
  belts(b, { f: S, d, s0: R0, s1: R1, bays: [] }, [9.1, 10.2, 11.3, 12.4, 13.5, 16.6], big);
  set(b, CREAM, () => {
    for (const o of big) { b.band(S, arcPoints(o), arcPoints(o, 10, 0.32), d, d + 0.16); b.box(S, o.c - w / 2, o.c + w / 2, d - 0.5, d + 0.1, Z1 + 0.05, Z1 + 0.9, { back: true }); for (const e of [-1, 1]) b.column(S, o.c + e * (w / 2 - 0.1), d + 0.12, Z1 + 0.9, 13.4, 0.26, 10); }
    b.sweep([[R0, -d], [R1, -d]], false, string(Z1 - 0.4, 0.6, 0.35)); b.sweep([[R0, -d], [R1, -d]], false, cornice(z - 0.9, 0.9, 0.55)); b.balustrade(S, R0, R1, d - 0.05, z, 1.0, 0.5);
  });
  set(b, ROOF, () => plate(b, R0, -d, R1, RY, z), MAT.roof);
}
function top(b: Builder): void {
  const street = PLAN.slice(0, 9), west = PLAN.slice(10), path: P2[] = [...west, ...street, [X1, Y1]];
  set(b, CREAM, () => {
    b.sweep(path, false, string(Z4 - 0.25, 0.55, 0.32)); b.sweep(path, false, string(Z5 - 0.2, 0.5, 0.28)); b.sweep(path, false, cornice(TOP - 2.1, 2.1, 1.5));
    b.sweep([[X1, Y1], [X0, Y1]], false, cornice(TOP - 0.9, 0.9, 0.4)); b.with({}, () => b.rect(N, -X1, -X0, Y1, TOP - 2, TOP - 0.8));
    for (const r of RUNS) if (!r.plain || r.s1 - r.s0 < 8) b.blocks(r.f, r.s0, r.s1, r.d, 1.15, TOP - 1.45, TOP - 1.0, 0.85, 0.45);
    for (const r of RUNS) if (!r.plain && !r.low) b.box(r.f, r.s0, r.s1, r.d, r.d + 0.45, Z1 - 0.45, Z1 + 0.1, { bottom: true });
    for (const r of RUNS) if (!r.plain && !r.low) b.box(r.f, r.s0, r.s1, r.d, r.d + 0.18, Z3 - 0.35, Z3, { bottom: true });
  });
  set(b, ROOF, () => { flat(b, PLAN, TOP + 0.02); const [y1, z] = spec.link; mass(b, X0 + 1.2, Y1 - 0.1, X1 - 0.6, y1, -3, z); }, MAT.roof);
  for (const [x0, y0, x1, y1] of spec.skylights) { set(b, CREAM, () => mass(b, x0, y0, x1, y1, spec.link[1], spec.link[1] + 0.8, { top: false })); b.with({ mat: MAT.sash, color: [0, 0, 130] }, () => { const z = spec.link[1] + 0.75, q: P3[] = [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]]; b.poly(q, [[0, 0], [5, 0], [5, 3], [0, 3]]); }); }
  for (const [x0, y0, x1, y1, z, kind] of spec.houses) set(b, kind ? PLANT : [160, 140, 124], () => mass(b, x0, y0, x1, y1, TOP, z), kind ? MAT.louver : MAT.plain);
}
export const READING_NEAR: NearModel = {
  id: 'reading-headhouse-near', place: spec.place as NearModel['place'], square: [-44, -33, 44, 12], reach: 56, height: 51, stands: [0, Y0], near: 3600, make: 6500,
  // the City's outline of the headhouse runs on over the shed's south end
  within: (x, y, h) => [Math.max(R0 + 0.6, Math.min(X1 - 0.6, x)), Math.max(RY + 0.6, Math.min(Y1 - 0.6, y)), Math.min(h, TOP - 0.6)],
  boxes: () => [[X0 + 0.5, CY + 0.5, X1 - 0.5, Y1 - 0.5, TOP - 0.5], [CX + 0.5, Y0 + 0.5, R0 - 0.5, CY + 0.5, TOP - 0.5], [R1 + 0.5, Y0 + 0.5, EX - 0.5, RY, TOP - 0.5], [R0, -spec.arcade[0] + 0.3, R1, RY, spec.arcade[1], spec.arcade[1] - 2], [X0 + 2, Y1 - 1, X1 - 1, spec.link[0] - 0.5, spec.link[1] - 0.4], ...spec.houses.map(([x0, y0, x1, y1, z]) => [x0 + 0.2, y0 + 0.2, x1 - 0.2, y1 - 0.2, z - 0.2])],
  steps: b => [() => { for (const r of RUNS) lower(b, r); corner(b); }, () => { for (const r of RUNS.slice(0, 3)) upper(b, r); }, () => { for (const r of RUNS.slice(3)) upper(b, r); }, () => arcade(b), () => top(b)],
};
