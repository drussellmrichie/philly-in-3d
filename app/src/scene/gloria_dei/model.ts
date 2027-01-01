/**
 * Gloria Dei (Old Swedes') Church in detail (detail/near.ts): the brick church of 1700 with its three-sided apse, its two
 * wings, and the west tower, whose white belfry and spire stand on a shingled box that comes down into the roof.
 * Plan, openings, and heights are the Historic American Buildings Survey's drawings of 1936 (PA-120), set on the City's 2025
 * LiDAR (gloria_dei.json); colours, shutters, and shingles are read by eye from photographs of 2014 (docs/sources.md).
 */
import spec from './gloria_dei.json';
import { arcPoints, at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { mass } from '../detail/order';

const { nave: [, XC, W], apse: [XE, EH], tower: [WX, T, TH], north: [NX0, NX1, NY], south: [SX0, SX1, SY], roof: [RIDGE, K, O, RE], wing_ridge: WR, tower_eave: TE,
  belfry: [BX, BH, BASE, SILL, CORN, TOP], spire: [S0, SR, S1], vane: VANE, chimney: [CX, CY, CZ] } = spec;
/** # heuristic, every tone: by eye from the photographs of 2014. The glazed black headers make the walls grey-brown from any distance. */
const BRICK: RGB = [112, 82, 72], RED: RGB = [140, 78, 62], CREAM: RGB = [230, 222, 202], WHITE: RGB = [238, 237, 231], FIELD: RGB = [146, 136, 116], SHINGLE: RGB = [122, 114, 98],
  CEDAR: RGB = [112, 74, 52], DOOR: RGB = [142, 30, 32], BLACK: RGB = [50, 42, 44], GOLD: RGB = [206, 164, 62], STONE: RGB = [196, 190, 176];
const FOOT = -2.2, BED = 0.22, EAVE = RIDGE - K * (W + O);   // EAVE: the roof's edge
const SOUTH = face(0), EAST = face(90), NORTH = face(180), WEST = face(270), SE = face(45), NE = face(135), R2 = Math.SQRT2;
type Hole = { o: Opening; w: number };
const brick = (b: Builder, g: () => void, color: RGB = BRICK) => b.with({ color, mat: MAT.brick }, g), wood = (b: Builder, g: () => void, color: RGB = CREAM) => b.with({ color, mat: MAT.plain }, g);
const shingle = (b: Builder, g: () => void, color: RGB = SHINGLE) => b.with({ color, mat: MAT.slate }, g);

/** A run of brick wall on its fieldstone foundation. */
function wall(b: Builder, f: Face, d: number, s0: number, s1: number, top: number, ops: Opening[] = []): void {
  b.with({ color: FIELD, mat: MAT.rustic }, () => { let s = s0; for (const o of ops.filter(q => q.z0 <= BED).sort((p, q) => p.c - q.c)) { b.box(f, s, o.c - o.w / 2, d, d + 0.06, FOOT, BED); s = o.c + o.w / 2; } b.box(f, s, s1, d, d + 0.06, FOOT, BED); });
  brick(b, () => b.with({ ledge: [top, 0.5] }, () => b.wall(f, d, s0, s1, FOOT, top, ops)));
}
/** A sash window in its wooden frame under a flat arch of upright bricks, with panelled shutters folded back when it has them. */
function sash(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, lights: number, bars: number, shut = true, arch = true): Opening {
  const o = window(b, f, d, c, w, z0, z1, { lights, bars, depth: 0.12, frame: CREAM, sill: CREAM }), r = w / 2, t = 0.11, l = r + 0.02;
  wood(b, () => b.band(f, [[c - r, z0], [c - r, z1], [c + r, z1], [c + r, z0]], [[c - r - t, z0], [c - r - t, z1 + t], [c + r + t, z1 + t], [c + r + t, z0]], d, d + 0.05));
  if (arch) b.with({ color: [116, 66, 56], mat: MAT.plain, ledge: [0, 0] }, () => b.extrude(f, [[c - r - t, z1 + t], [c + r + t, z1 + t], [c + r + 0.34, z1 + t + 0.3], [c - r - 0.34, z1 + t + 0.3]], d, d + 0.012));
  if (shut) wood(b, () => {
    for (const s of [-1, 1]) {
      const a = c + s * (r + t + 0.02), e = a + s * l, h = z1 - z0; b.box(f, Math.min(a, e), Math.max(a, e), d, d + 0.06, z0, z1 + 0.05, { bottom: true });
      b.with({ ao: 0.84 }, () => { for (const [p, q] of [[0.04, 0.22], [0.27, 0.56], [0.61, 0.97]]) b.rect(f, Math.min(a, e) + 0.12, Math.max(a, e) - 0.12, d + 0.065, z0 + h * p, z0 + h * q); });
    }
  }, WHITE);
  return o;
}
/** A red panelled door in its white casing: the hole to cut for it. `leaves` 1 or 2; `rows` its panels, as shares of its height. */
function door(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, leaves: number, color: RGB, transom = 0): Opening {
  const e = d - 0.22, r = w / 2, h = z1 - transom - z0, o: Opening = { c, w, z0, z1, depth: 0.22, fill: 'open' };
  wood(b, () => {
    b.rect(f, c - r, c + r, e, z0, z1 - transom);
    b.with({ ao: 0.72 }, () => {
      if (leaves === 2) b.rect(f, c - 0.015, c + 0.015, e + 0.01, z0, z1 - transom);
      const n = leaves * 2, q = w / n;
      for (let i = 0; i < n; i++) for (const [p, k] of [[0.05, 0.27], [0.37, 0.46], [0.5, 0.71], [0.75, 0.96]]) b.rect(f, c - r + (i + 0.17) * q, c - r + (i + 0.83) * q, e + 0.01, z0 + h * p, z0 + h * k);
    });
  }, color);
  if (transom) { b.with({ color: [0, 0, 100], mat: MAT.pane }, () => b.poly([at(f, c - r, e, z1 - transom), at(f, c + r, e, z1 - transom), at(f, c + r, e, z1), at(f, c - r, e, z1)], [[0, 0], [8, 0], [8, 0.49], [0, 0.49]])); wood(b, () => b.box(f, c - r, c + r, e, e + 0.06, z1 - transom - 0.05, z1 - transom + 0.03, { bottom: true })); }
  b.with({ color: STONE, mat: MAT.plain }, () => b.box(f, c - r - 0.3, c + r + 0.3, d - 0.22, d + 0.42, FOOT, z0));
  return o;
}
const casing = (b: Builder, f: Face, d: number, c: number, r: number, z0: number, z1: number, t: number) => wood(b, () => { b.band(f, [[c - r, z0], [c - r, z1], [c + r, z1], [c + r, z0]], [[c - r - t, z0], [c - r - t, z1 + t], [c + r + t, z1 + t], [c + r + t, z0]], d, d + 0.1); });
/** Black headers laid up in a diamond. */
function diamond(b: Builder, f: Face, d: number, c: number, z: number, w: number, h: number): void {
  const n = Math.round(h / 0.075);
  b.with({ color: BLACK, mat: MAT.plain, ledge: [0, 0] }, () => { for (let i = 0; i < n; i++) { const e = w / 2 * (1 - Math.abs(2 * (i + 0.5) / n - 1)); for (const s of e > 0.03 ? [-e, e] : [0]) b.rect(f, c + s - 0.06, c + s + 0.06, d + 0.014, z - h / 2 + i * h / n + 0.006, z - h / 2 + (i + 1) * h / n - 0.006); } });
}
/** A gable's brick within its raking boards: the wall's half width `h`, its foot, the roof's edge (half width, height), and the ridge. */
function gable(b: Builder, f: Face, d: number, c: number, h: number, foot: number, [w, z0, z1]: number[], out: number): void {
  const k = (z1 - z0) / w, y = z1 - k * h, rake = (t: number): P2[] => [[c - w, z0 - t], [c, z1 - t], [c + w, z0 - t]];
  brick(b, () => b.extrude(f, [[c - h, foot], [c + h, foot], [c + h, y - 0.05], [c, z1 - 0.05], [c - h, y - 0.05]], d - 0.25, d));
  wood(b, () => { b.band(f, rake(0.42), rake(0), d, d + 0.07); b.band(f, rake(0.2), rake(-0.02), d + 0.07, d + out); });
}

/** The church's walls; every window is HABS PA-120's, sheets 2 to 5. */
function sides(b: Builder): void {
  const top = EAVE - 0.55, big = (f: Face, d: number, c: number, w = 1.62) => sash(b, f, d, c, w, 1.02, 4.28, 6, 8), x0 = -3.8, x1 = 5.6;
  wall(b, SOUTH, W, T, SX0, top, [big(SOUTH, W, x0)]); wall(b, SOUTH, W, SX1, XC, top, [big(SOUTH, W, x1)]);
  wall(b, NORTH, W, -NX0, -T, top, [big(NORTH, W, -x0)]); wall(b, NORTH, W, -XC, -NX1, top, [big(NORTH, W, -x1)]);
  const d = (XC + W) / R2, s0 = (XC - W) / R2, s1 = (XE - EH) / R2;
  wall(b, SE, d, s0, s1, top, [big(SE, d, (s0 + s1) / 2)]); wall(b, NE, d, -s1, -s0, top, [big(NE, d, -(s0 + s1) / 2)]);
  wall(b, EAST, XE, -EH, EH, top, [big(EAST, XE, 0)]);
}
/** The nave's west wall either side of the tower, a window in each half, under the slope of the roof. */
function west(b: Builder): void {
  // the eave's cornice ends here in a short return
  wood(b, () => { for (const s of [-1, 1]) b.box(WEST, s < 0 ? -W - O : W - 0.02, s < 0 ? -W + 0.02 : W + O, -T - 0.05, -T + 0.3, EAVE - 0.42, EAVE + 0.02, { bottom: true, back: true }); });
  const f = WEST, d = -T, z = (s: number) => RIDGE - K * Math.abs(s) - 0.06, mid = 4.0;
  for (const s of [-1, 1]) {
    const c = s * 3.5, a = s < 0 ? -W : TH, e = s < 0 ? -TH : W;
    wall(b, f, d, a, e, mid, []); const low = z(W);
    brick(b, () => { b.wall(f, d, a, e, mid, low, [sash(b, f, d, c, 1.15, mid + 0.02, low - 0.02, 4, 4, false, false)]); });
    brick(b, () => b.extrude(f, s < 0 ? [[-W, low], [-TH, low], [-TH, z(TH)]] : [[TH, low], [W, low], [TH, z(TH)]], d - 0.2, d));
    const p = (t: number): P2[] => [[s * TH, RIDGE - K * TH - t], [s * (W + O), EAVE - t]];
    wood(b, () => { const lo = p(0.42), hi = p(0); if (s < 0) { lo.reverse(); hi.reverse(); } b.band(f, lo, hi, d, d + 0.07); const l2 = p(0.2), h2 = p(-0.02); if (s < 0) { l2.reverse(); h2.reverse(); } b.band(f, l2, h2, d + 0.07, d + 0.3); });
  }
}
/** The eave's cornice all round, with its brackets, and the wide board under it. */
function cornice(b: Builder): void {
  const z = EAVE + 0.02;
  const path: P2[] = [[T, -W], [SX0, -W], [SX0, SY], [SX1, SY], [SX1, -W], [XC, -W], [XE, -EH], [XE, EH], [XC, W], [NX1, W], [NX1, NY], [NX0, NY], [NX0, W], [T, W]];
  wood(b, () => {
    b.sweep(path, false, [[0, z - 0.86], [0.05, z - 0.84], [0.05, z - 0.46], [0.14, z - 0.4], [0.14, z - 0.27], [O - 0.12, z - 0.25], [O - 0.12, z - 0.14], [O, z - 0.05], [O, z + 0.03]]);
    path.slice(1).forEach((q, i) => {
      const p = path[i], l = Math.hypot(q[0] - p[0], q[1] - p[1]), f = face(Math.atan2(q[1] - p[1], q[0] - p[0]) * 180 / Math.PI), s = p[0] * f.sx + p[1] * f.sy, d = (q[1] - p[1]) / l * p[0] - (q[0] - p[0]) / l * p[1], n = Math.max(2, Math.round(l / 0.62));
      for (let k = 0; k < n; k++) { const c = s + (k + 0.5) * l / n; b.box(f, c - 0.07, c + 0.07, d + 0.14, d + O - 0.16, z - 0.4, z - 0.26, { bottom: true }); }
    });
  });
}
function wings(b: Builder): void {
  const top = EAVE - 0.55, w = (NX1 - NX0) / 2 + O, r = [w, EAVE, WR];
  // south: the entrance, a double door under a pediment (sheet 9)
  const c = (SX0 + SX1) / 2, d = -SY, o = door(b, SOUTH, d, c, 2.1, -0.1, 2.86, 2, DOOR, 0.3);
  wall(b, SOUTH, d, SX0, SX1, top, [o]); casing(b, SOUTH, d, c, 1.05, -0.1, 2.86, 0.3);
  wood(b, () => {
    b.box(SOUTH, c - 1.38, c + 1.38, d, d + 0.12, 3.16, 3.44); b.box(SOUTH, c - 1.62, c + 1.62, d, d + 0.3, 3.44, 3.6, { bottom: true }); b.box(SOUTH, c - 1.84, c + 1.84, d, d + 0.46, 3.6, 3.74, { bottom: true });
    b.extrude(SOUTH, [[c - 1.5, 3.74], [c + 1.5, 3.74], [c, 4.5]], d, d + 0.1);
    b.band(SOUTH, [[c - 1.56, 3.74], [c, 4.48], [c + 1.56, 3.74]], [[c - 1.88, 3.74], [c, 4.64], [c + 1.88, 3.74]], d, d + 0.46);
  });
  gable(b, SOUTH, d, c, (SX1 - SX0) / 2, EAVE - 0.05, r, 0.45);
  shingle(b, () => { for (const [f, q, m] of [[SOUTH, d, c], [NORTH, NY, -(NX0 + NX1) / 2]] as [Face, number, number][]) b.poly([at(f, m - w, q + O, EAVE + 0.04), at(f, m + w, q + O, EAVE + 0.04), at(f, m + w - 0.4, q, EAVE + 0.38), at(f, m - w + 0.4, q, EAVE + 0.38)]); });
  wall(b, WEST, -SX0, W, -SY, top); wall(b, EAST, SX1, SY, -W, top);
  // north: the vestry, with its small door and its shuttered window to the west
  const e = (NX0 + NX1) / 2, v = door(b, NORTH, NY, -e, 0.98, -0.3, 1.62, 1, DOOR);
  wall(b, NORTH, NY, -NX1, -NX0, top, [v]); casing(b, NORTH, NY, -e, 0.49, -0.3, 1.62, 0.12); gable(b, NORTH, NY, -e, (NX1 - NX0) / 2, EAVE - 0.05, r, 0.45);
  wall(b, WEST, -NX0, -NY, -W, top, [sash(b, WEST, -NX0, -7.3, 0.8, 0.45, 1.62, 3, 4, true, false)]); wall(b, EAST, NX1, W, NY, top);
}
function roofs(b: Builder): void {
  const w = W + O, e = EAVE, d = (XC + W) / R2 + O, xa = R2 * d - w, xe = XE + O, ya = R2 * d - xe, R: P3 = [RE, 0, RIDGE], x0 = T - 0.3;
  shingle(b, () => {
    b.poly([[x0, -w, e], [xa, -w, e], R, [x0, 0, RIDGE]]); b.poly([[xa, w, e], [x0, w, e], [x0, 0, RIDGE], R]);
    b.poly([[xa, -w, e], [xe, -ya, e], R]); b.poly([[xe, -ya, e], [xe, ya, e], R]); b.poly([[xe, ya, e], [xa, w, e], R]);
    // the wings, run on under the nave's slope
    for (const [a, z, y, s] of [[SX0, SX1, SY - 0.45, 1], [NX0, NX1, NY + 0.45, -1]]) {
      const m = (a + z) / 2, h = (z - a) / 2 + O, in_ = -s * 2.6;
      const p: P3[] = [[m + h, y, e], [m + h, in_, e], [m, in_, WR], [m, y, WR]], q: P3[] = [[m - h, in_, e], [m - h, y, e], [m, y, WR], [m, in_, WR]];
      b.poly(s > 0 ? p : p.reverse()); b.poly(s > 0 ? q : q.reverse());
    }
    // the tower's, in the nave's own slope
    const t = TH + 0.42, z = RIDGE - K * t; b.poly([[WX - 0.36, -t, z], [T + 0.1, -t, z], [T + 0.1, 0, RIDGE], [WX - 0.36, 0, RIDGE]]); b.poly([[T + 0.1, t, z], [WX - 0.36, t, z], [WX - 0.36, 0, RIDGE], [T + 0.1, 0, RIDGE]]);
  });
  brick(b, () => { mass(b, CX - 0.32, CY - 0.3, CX + 0.32, CY + 0.3, EAVE - 0.3, CZ - 0.3); mass(b, CX - 0.38, CY - 0.36, CX + 0.38, CY + 0.36, CZ - 0.3, CZ - 0.16, { bottom: true }); mass(b, CX - 0.32, CY - 0.3, CX + 0.32, CY + 0.3, CZ - 0.16, CZ); }, RED);
}
function tower(b: Builder): void {
  const f = WEST, d = -WX, z = RIDGE - K * (TH + 0.42), eave = TE, o = door(b, f, d, 0, 1.82, -0.05, 2.85, 2, DOOR);
  wall(b, f, d, -TH, TH, 3.3, [o]);
  brick(b, () => b.wall(f, d, -TH, TH, 3.3, 6.4, [sash(b, f, d, 0, 0.98, 3.66, 5.62, 4, 6, false, false)]));
  brick(b, () => b.wall(f, d, -TH, TH, 6.4, eave - 0.4, [sash(b, f, d, 0, 0.74, 6.9, 8.1, 3, 4, false, false)]));
  casing(b, f, d, 0, 0.91, -0.05, 2.85, 0.28); wood(b, () => { b.box(f, -1.34, 1.34, d, d + 0.16, 3.13, 3.36, { bottom: true }); b.box(f, -1.46, 1.46, d, d + 0.28, 3.36, 3.48, { bottom: true }); });
  for (const s of [-1, 1]) diamond(b, f, d, s * 1.86, 1.2, 0.62, 0.86);
  wall(b, SOUTH, TH, WX, T, z + 0.1); wall(b, NORTH, TH, -T, -WX, z + 0.1);
  // the cornice, the strip of shingles over it on the west, and the gable
  wood(b, () => b.sweep([[T, TH], [WX, TH], [WX, -TH], [T, -TH]], false, [[0, eave - 0.62], [0.05, eave - 0.6], [0.05, eave - 0.4], [0.2, eave - 0.3], [0.36, eave - 0.1], [0.42, z], [0.42, z + 0.02]]));
  shingle(b, () => b.poly([at(f, -TH - 0.42, d + 0.42, z), at(f, TH + 0.42, d + 0.42, z), at(f, TH + 0.1, d, z + 0.36), at(f, -TH - 0.1, d, z + 0.36)]));
  gable(b, f, d, 0, TH, eave - 0.4, [TH + 0.42, z, RIDGE], 0.36);
}
/** The belfry on its shingled box, whose foot is below the roof on every side of it; its cap, spire, ball, and vane. */
function steeple(b: Builder): void {
  const h = BH + 0.02, foot = RIDGE - K * (h + 0.4);
  shingle(b, () => mass(b, BX - h, -h, BX + h, h, foot, BASE), CEDAR);
  const ring = (r: number): P2[] => [[BX - r, -r], [BX + r, -r], [BX + r, r], [BX - r, r]];
  wood(b, () => {
    b.sweep(ring(BH), true, [[0, BASE - 0.02], [0.2, BASE + 0.02], [0.2, BASE + 0.12], [0.08, BASE + 0.2], [0.08, SILL - 0.12], [0.15, SILL - 0.08], [0.15, SILL], [0, SILL + 0.03]]);
    b.sweep(ring(BH), true, [[0, CORN - 0.02], [0.07, CORN], [0.07, CORN + 0.2], [0.16, CORN + 0.26], [0.16, CORN + 0.36], [0.44, CORN + 0.4], [0.44, CORN + 0.52], [0.54, TOP - 0.04], [0.54, TOP]]);
    ([[SOUTH, BX, BH], [EAST, 0, BX + BH], [NORTH, -BX, BH], [WEST, 0, BH - BX]] as [Face, number, number][]).forEach(([f, c, d]) => {
      const o: Opening = { c, w: 0.92, z0: SILL + 0.12, z1: SILL + 1.38, rise: 0.46, depth: 0.14, fill: 'open' }, e = d - 0.13, q = arcPoints(o), u = (s: number, z: number): P2 => [s - c, z - o.z0];
      b.wall(f, d, c - BH, c + BH, SILL, CORN, [o]);
      for (const s of [-1, 1]) b.box(f, c + s * (BH - 0.09) - 0.09, c + s * (BH - 0.09) + 0.09, d, d + 0.04, SILL, CORN);
      b.band(f, [[c - 0.46, o.z0], ...q, [c + 0.46, o.z0]], [[c - 0.6, o.z0], ...arcPoints(o, 10, 0.14), [c + 0.6, o.z0]], d, d + 0.06);
      b.extrude(f, [[c - 0.07, o.z1 + 0.44], [c + 0.07, o.z1 + 0.44], [c + 0.11, o.z1 + 0.68], [c - 0.11, o.z1 + 0.68]], d, d + 0.11);
      b.with({ color: [120, 122, 116], mat: MAT.louver }, () => {
        const p = (s: number, z: number) => at(f, s, e, z); b.poly([p(c - 0.46, o.z0), p(c + 0.46, o.z0), p(c + 0.46, o.z1), p(c - 0.46, o.z1)], [u(c - 0.46, o.z0), u(c + 0.46, o.z0), u(c + 0.46, o.z1), u(c - 0.46, o.z1)]);
        for (let k = 0; k + 1 < q.length; k++) b.poly([p(q[k][0], o.z1), p(q[k + 1][0], o.z1), p(...q[k + 1]), p(...q[k])], [u(q[k][0], o.z1), u(q[k + 1][0], o.z1), u(...q[k + 1]), u(...q[k])]);
      });
      for (let k = 0; k < 7; k++) { const s = c - BH - 0.3 + (k + 0.5) * (2 * BH + 0.6) / 7; b.box(f, s - 0.06, s + 0.06, d + 0.16, d + 0.4, CORN + 0.28, CORN + 0.4, { bottom: true }); }
    });
    b.stack(BX, 0, 4, [[BH + 0.54, TOP], [BH + 0.36, TOP + 0.1], [BH + 0.12, TOP + 0.3], [BH - 0.08, TOP + 0.56], [BH - 0.2, S0 - 0.06], [0.3, S0]]);
  }, WHITE);
  shingle(b, () => b.stack(BX, 0, 8, [[SR, S0 - 0.08], [SR * 0.86, S0 + 0.45], [0.1, S1]]), [226, 226, 222]);
  wood(b, () => b.lathe(BX, 0, [[0.1, S1 - 0.02], [0.15, S1 + 0.05], [0.07, S1 + 0.12], [0.05, S1 + 0.2]], 8), WHITE);
  b.with({ color: GOLD, mat: MAT.plain }, () => {
    b.lathe(BX, 0, [[0.03, S1 + 0.16], [0.15, S1 + 0.24], [0.2, S1 + 0.38], [0.15, S1 + 0.52], [0.03, S1 + 0.6]], 10);
    const m = S1 + 1.55; b.box(SOUTH, BX - 0.5, BX + 0.12, -0.02, 0.02, m - 0.11, m + 0.11, { back: true, bottom: true }); b.extrude(SOUTH, [[BX + 0.4, m - 0.14], [BX + 0.72, m], [BX + 0.4, m + 0.14]], -0.02, 0.02); b.box(SOUTH, BX, BX + 0.45, -0.02, 0.02, m - 0.025, m + 0.025, { back: true, bottom: true });
    b.lathe(BX, 0, [[0.03, VANE - 0.3], [0.1, VANE - 0.18], [0.03, VANE]], 6);
  });
  b.with({ color: [60, 58, 54], mat: MAT.plain }, () => { b.lathe(BX, 0, [[0.03, S1 + 0.5], [0.025, VANE - 0.25]], 6); for (const g of [SOUTH, EAST]) { const c = g === SOUTH ? BX : 0, d = g === SOUTH ? 0 : BX; b.box(g, c - 0.5, c + 0.5, d - 0.02, d + 0.02, S1 + 0.98, S1 + 1.03, { back: true, bottom: true }); } });
}

export const GLORIA_DEI_NEAR: NearModel = {
  id: 'gloria-dei-near', place: spec.place as NearModel['place'], square: [-14, -10.5, 14, 10.5], roofs: 'gloria-dei', reach: 15, height: 26, stands: spec.stands as [number, number], near: 1200, make: 2000,
  steps: b => [() => sides(b), () => west(b), () => cornice(b), () => wings(b), () => roofs(b), () => tower(b), () => steeple(b)],
  boxes: () => [[T, -W + 0.4, XC, W - 0.4, 4.9], [T, -2.6, RE, 2.6, 8.8], [XC, -EH, XE - 0.4, EH, 4.9], [NX0 + 0.4, 0, NX1 - 0.4, NY - 0.4, 4.9], [SX0 + 0.4, SY + 0.4, SX1 - 0.4, 0, 4.9], [WX + 0.4, -TH + 0.4, T, TH - 0.4, 8.6], [BX - 0.8, -0.8, BX + 0.8, 0.8, 15.2]],
};
