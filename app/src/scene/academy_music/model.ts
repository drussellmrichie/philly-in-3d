/**
 * The Academy of Music in detail (detail/near.ts): the brick front on Broad Street over its brownstone ground storey, with
 * tall round-arched windows, the long balcony on brackets, the deep cornice, and the attic, and the same order along Locust
 * Street. The plan, the eaves, and the roofs are the City's footprint and 2025 LiDAR (academy_music.json); the bays and the
 * heights between the ground and the eaves are read from photographs scaled to them (docs/design/landmarks.md,
 * "Landmarks in detail").
 */
import spec from './academy_music.json';
import { arcPoints, at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, run, string } from '../detail/order';

const { front: [XF, XE], middle: [C, HM], walls: [X0, Y0, Y1], eaves: E, stage: S } = spec;
const BRICK: RGB = [154, 90, 74], RUBBED: RGB = [164, 92, 74], STONE: RGB = [152, 137, 127], IRON: RGB = [112, 112, 104], FRAME: RGB = [206, 202, 192], DARK: RGB = [52, 48, 46], ROOF: RGB = [150, 152, 152], FOOT = -2, BELT = [6.75, 7.35], IMP = 12.3;
const brick = (b: Builder, g: () => void) => b.with({ color: BRICK, mat: MAT.brick }, g), rubbed = (b: Builder, g: () => void) => b.with({ color: RUBBED, mat: MAT.brick }, g), stone = (b: Builder, g: () => void) => b.with({ color: STONE, mat: MAT.plain }, g);
const circle = (c: number, z: number, r: number, n = 24): P2[] => Array.from({ length: n + 1 }, (_, i): P2 => [c - r * Math.cos(i * 2 * Math.PI / n), z + r * Math.sin(i * 2 * Math.PI / n)]);

/** A tall upper window: glazed doors under a pierced round head, in three brick arches. */
function tall(b: Builder, f: Face, d: number, c: number, w: number): Opening {
  const r = w / 2, o = window(b, f, d, c, w, 7.95, IMP, { rise: r, lights: 4, bars: 8, depth: 0.34, frame: FRAME, sill: STONE }), e = d - 0.34;
  b.with({ color: FRAME, mat: MAT.plain }, () => {
    b.box(f, c - r, c + r, e, e + 0.16, IMP - 0.42, IMP - 0.08, { bottom: true }); b.box(f, c - 0.09, c + 0.09, e, e + 0.12, 7.95, IMP - 0.4);
    // the head: a stone plate with a rose in the middle and a small eye either side
    b.extrude(f, [[c - r, IMP - 0.1], [c + r, IMP - 0.1], ...arcPoints(o, 14).reverse()], e, e + 0.05); b.with({ color: DARK }, () => { b.extrude(f, circle(c, IMP + r * 0.45, r * 0.36).slice(0, 24).reverse(), e + 0.05, e + 0.06); for (const k of [-1, 1]) b.extrude(f, circle(c + k * r * 0.65, IMP + r * 0.2, r * 0.14, 12).slice(0, 12).reverse(), e + 0.05, e + 0.06); });
    b.band(f, circle(c, IMP + r * 0.45, r * 0.36), circle(c, IMP + r * 0.45, r * 0.46), e + 0.05, e + 0.13); for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; b.beam(at(f, c, e + 0.06, IMP + r * 0.45), at(f, c + r * 0.36 * Math.cos(a), e + 0.06, IMP + r * 0.45 + r * 0.36 * Math.sin(a)), 0.05, 0.05, [f.dx, f.dy, 0]); }
  });
  rubbed(b, () => { b.band(f, arcPoints(o, 16), arcPoints(o, 16, 0.34), d, d + 0.06); b.band(f, arcPoints(o, 16, 0.34), arcPoints(o, 16, 0.7), d, d + 0.13); b.band(f, arcPoints(o, 16, 0.7), arcPoints(o, 16, 0.82), d, d + 0.2); });
  stone(b, () => { b.box(f, c - r, c + r, d - 0.3, d + 0.02, 7.35, 7.95); for (let i = -3; i <= 3; i++) b.with({ ao: 0.66 }, () => b.extrude(f, circle(c + i * w / 7.4, 7.62, 0.13, 10).slice(0, 10).reverse(), d + 0.02, d + 0.03)); });
  return o;
}
/** A ground-storey arch in brownstone: `door` for the dark glazed doors under the balcony, else a window with a panel. */
function ground(b: Builder, f: Face, d: number, c: number, w: number, door: boolean): Opening {
  const r = w / 2, z0 = door ? 0.95 : 1.3, z1 = 4.1, o: Opening = { c, w, z0, z1, rise: r, depth: 0.5, fill: 'open' }, e = d - 0.5, ink: RGB = door ? DARK : STONE;
  b.with({ color: [40, 44, 48], mat: MAT.glass }, () => b.extrude(f, [[c - r, z0], [c + r, z0], ...arcPoints(o, 14).reverse()], e - 0.02, e));
  b.with({ color: ink, mat: MAT.plain }, () => {
    b.box(f, c - r, c + r, e, e + 0.14, z1 - 0.24, z1, { bottom: true }); b.band(f, arcPoints(o, 14, -0.14), arcPoints(o, 14), e, e + 0.16);
    if (door) { for (const s of [-1, -0.34, 0.34, 1]) b.box(f, c + s * (r - 0.06) - 0.06, c + s * (r - 0.06) + 0.06, e, e + 0.12, z0, z1); b.box(f, c - r, c + r, e, e + 0.08, z0, z0 + 0.35); for (let k = 1; k < 6; k++) { const a = k * Math.PI / 6; b.beam(at(f, c + 0.45 * Math.cos(a), e, z1 + 0.45 * Math.sin(a)), at(f, c + (r - 0.1) * Math.cos(a), e, z1 + (r - 0.1) * Math.sin(a)), 0.05, 0.07, [f.dx, f.dy, 0]); } b.band(f, circle(c, z1, 0.45).slice(0, 13), circle(c, z1, 0.52).slice(0, 13), e, e + 0.08); }
    else { for (const s of [-1, 1]) { b.box(f, c + s * r * 0.42 - 0.07, c + s * r * 0.42 + 0.07, e, e + 0.18, z0, z1); b.box(f, c + s * (r - 0.08) - 0.08, c + s * (r - 0.08) + 0.08, e, e + 0.18, z0, z1); } b.band(f, circle(c, z1 + r * 0.5, r * 0.32), circle(c, z1 + r * 0.5, r * 0.42), e, e + 0.14); for (const s of [-1, 1]) b.band(f, circle(c + s * r * 0.64, z1 + r * 0.24, r * 0.16, 12), circle(c + s * r * 0.64, z1 + r * 0.24, r * 0.24, 12), e, e + 0.14); }
  });
  if (!door) b.with({ color: [120, 150, 164], mat: MAT.plain }, () => b.box(f, c - r * 0.34, c + r * 0.34, e, e + 0.1, z0 + 0.2, z1 - 0.4, { bottom: true }));
  stone(b, () => { b.band(f, arcPoints(o, 16), arcPoints(o, 16, 0.36), d, d + 0.07); b.band(f, arcPoints(o, 16, 0.36), arcPoints(o, 16, 0.48), d, d + 0.15); b.extrude(f, [[c - 0.18, z1 + r - 0.05], [c + 0.18, z1 + r - 0.05], [c + 0.3, z1 + r + 0.75], [c - 0.3, z1 + r + 0.75]], d, d + 0.3); if (!door) b.box(f, c - r - 0.15, c + r + 0.15, d - 0.4, d + 0.15, z0 - 0.2, z0, { bottom: true }); });
  return o;
}
/** A pair of brick pilasters over a channelled stone pier. */
function pair(b: Builder, f: Face, d: number, c: number, w = 1.15): void {
  for (const k of [-1, 1]) { const s = c + k * w * 0.58; rubbed(b, () => { b.box(f, s - w * 0.45, s + w * 0.45, d, d + 0.2, BELT[1], IMP - 0.35); b.box(f, s - w * 0.45, s + w * 0.45, d, d + 0.2, IMP + 0.1, 15.1); }); b.with({ color: BRICK, mat: MAT.brick, ao: 0.72 }, () => { b.box(f, s - w * 0.24, s + w * 0.24, d + 0.2, d + 0.205, 8.0, IMP - 0.8); b.box(f, s - w * 0.24, s + w * 0.24, d + 0.2, d + 0.205, IMP + 0.4, 14.8); }); }
  stone(b, () => { for (let i = 0; i < 9; i++) b.box(f, c - w * 1.12, c + w * 1.12, d, d + 0.17, 1.15 + i * 0.62, 1.15 + i * 0.62 + 0.52, { bottom: true, ti: 0.04 }); });
}
/** A wall in the front's order: stone below, brick above, arches, courses, and the bands under the eaves. */
function order(b: Builder, f: Face, d: number, s0: number, s1: number, bays: number[], piers: number[], w: number, door: boolean, lower: 'stone' | 'brick' = 'stone'): void {
  const low = bays.map(c => ground(b, f, d, c, w, door)), up = bays.map(c => tall(b, f, d, c, w));
  (lower === 'stone' ? stone : brick)(b, () => { b.rect(f, s0, s1, d, FOOT, 0); b.wall(f, d, s0, s1, 0, BELT[0], low); });
  brick(b, () => b.with({ ledge: [E - 1.5, 0.8] }, () => b.wall(f, d, s0, s1, BELT[0], E - 1.2, up)));
  for (const c of piers) pair(b, f, d, c);
  const cuts = [s0, ...bays.flatMap(c => [c - w / 2, c + w / 2]), s1];
  stone(b, () => { for (let i = 0; i < cuts.length; i += 2) if (cuts[i + 1] - cuts[i] > 0.05) { b.box(f, cuts[i], cuts[i + 1], d, d + 0.3, IMP - 0.36, IMP - 0.04, { bottom: true }); b.box(f, cuts[i], cuts[i + 1], d, d + 0.1, 3.95, 4.15, { bottom: true }); } });
  // the frieze: a row of rounds between two dentilled courses, all in brick
  rubbed(b, () => { b.box(f, s0, s1, d, d + 0.12, 15.05, 15.25, { bottom: true }); b.box(f, s0, s1, d, d + 0.14, 16.25, 16.5, { bottom: true }); b.blocks(f, s0, s1, d, 0.12, 14.75, 15.05, 0.42, 0.5); const n = Math.round((s1 - s0) / 0.95); for (let i = 0; i < n; i++) { const c = s0 + (i + 0.5) * (s1 - s0) / n; b.band(f, circle(c, 15.75, 0.24, 12), circle(c, 15.75, 0.38, 12), d, d + 0.1); } });
}

/** The front's plan with its long middle standing out, for the courses that run round it. */
const RING: P2[] = [[X0, Y0], [XE, Y0], [XE, C - HM], [XF, C - HM], [XF, C + HM], [XE, C + HM], [XE, Y1], [X0, Y1]];
function broad(b: Builder): void {
  const f = face(90), p = 2 * 12.4 / 5, mid = [-2, -1, 0, 1, 2].map(i => C + i * p);
  order(b, f, XF, C - HM, C + HM, mid, [C - HM + 1.45, C + HM - 1.45], 2.55, true);
  for (const [a, c] of [[Y0, C - HM], [C + HM, Y1]]) { const m = (a + c) / 2, out = a === Y0 ? a + 1.35 : c - 1.35; order(b, f, XE, a, c, [m + (a === Y0 ? 0.75 : -0.75)], [out], 2.6, false); }
  for (const [g, y] of [[face(0), C - HM], [face(180), C + HM]] as [Face, number][]) { const s0 = g.sx > 0 ? XE : -XF, s1 = g.sx > 0 ? XF : -XE, d = Math.abs(y) * Math.sign(g.sx > 0 ? -y : y); stone(b, () => b.rect(g, s0, s1, d, FOOT, BELT[0])); brick(b, () => b.rect(g, s0, s1, d, BELT[0], E - 1)); }
  // the balcony on its brackets, five flights of low steps, and the lamps
  const h = 13.4, out = 1.7;
  stone(b, () => {
    b.box(f, C - h, C + h, XF, XF + out, 6.85, 7.3, { bottom: true }); b.box(f, C - h + 0.1, C + h - 0.1, XF, XF + out - 0.15, 6.6, 6.85, { bottom: true });
    for (let i = 0; i <= 10; i++) { const s = C - h + 0.7 + i * (2 * h - 1.4) / 10; b.box(f, s - 0.17, s + 0.17, XF, XF + out - 0.3, 6.2, 6.6, { bottom: true }); b.box(f, s - 0.17, s + 0.17, XF, XF + 0.7, 5.75, 6.2, { bottom: true }); }
    const rail = (g: Face, a: number, c: number, d: number, n: number) => { b.box(g, a, c, d - 0.22, d, 7.3, 7.45, { back: true }); b.box(g, a, c, d - 0.26, d + 0.05, 8.12, 8.28, { back: true, bottom: true }); const u = (c - a) / n; for (let i = 0; i < n; i++) { const m = a + (i + 0.5) * u; for (let k = 0; k < 4; k++) { const q = m + (k - 1.5) * (u - 0.5) / 4; b.band(g, circle(q, 7.785, 0.2, 10), circle(q, 7.785, 0.33, 10), d - 0.18, d - 0.04); } } for (let i = 0; i <= n; i++) b.box(g, Math.max(a, a + i * u - 0.22), Math.min(c, a + i * u + 0.22), d - 0.28, d + 0.06, 7.3, 8.36, { back: true }); };
    rail(f, C - h, C + h, XF + out, 11); rail(face(0), XF, XF + out, -(C - h), 1); rail(face(180), -XF - out, -XF, C + h, 1);
  });
  stone(b, () => { for (let i = 0; i < 6; i++) b.box(f, C - 13.2 - (5 - i) * 0.3, C + 13.2 + (5 - i) * 0.3, XF - 0.6, XF + 0.7 + (5 - i) * 0.36, FOOT, 0.16 * (i + 1)); });
  b.with({ color: DARK, mat: MAT.iron }, () => { for (let i = 0; i < 6; i++) { const [x, y] = at(f, C + (i - 2.5) * p, XF + 0.55, 0); b.lathe(x, y, [[0.03, 3.1], [0.14, 3.3], [0.1, 3.5], [0.24, 4.15], [0.27, 4.2], [0.08, 4.5], [0.02, 4.75]], 6); b.box(f, C + (i - 2.5) * p - 0.04, C + (i - 2.5) * p + 0.04, XF, XF + 0.55, 3.2, 3.28, { bottom: true }); } });
}
/** The deep bracketed cornice all round, the attic over the middle of the front, and the roofs. */
function top(b: Builder): void {
  b.with({ color: IRON, mat: MAT.plain }, () => { b.sweep(RING, true, [[0, E - 1.55], [0.1, E - 1.5], [0.1, E - 1.0], ...cornice(E - 1.05, 0.95, 1.15).slice(1, -1), [-0.5, E + 0.08]]); RING.forEach((p, i) => { if (i === 7) return; const { f, l } = run(p, RING[(i + 1) % 8]); if (l > 2) b.blocks(f, 0.1, l - 0.1, 0.08, 0.82, E - 1.02, E - 0.6, 0.62, 0.45); }); });
  const f = face(90), d = XF - 0.7, h = 14.2;
  brick(b, () => { b.box(f, C - h, C + h, d - 0.6, d, E, 19.1, { back: true }); for (const s of [-1, 1]) for (const [q, w] of [[h - 1.1, 1.1], [8.6, 0.35], [3.4, 0.35]]) b.box(f, C + s * q - w, C + s * q + w, d - 0.75, d + 0.15, E, 19.45, { back: true }); b.extrude(f, [[C - 3.2, 19.1], [C + 3.2, 19.1], [C, 20.05]], d - 0.6, d + 0.05); });
  stone(b, () => { for (const s of [-1, 1]) { b.box(f, Math.min(C + s * 3.4, C + s * h), Math.max(C + s * 3.4, C + s * h), d - 0.7, d + 0.1, 19.1, 19.28, { back: true, bottom: true }); b.beam(at(f, C + s * 3.6, d - 0.3, 19.2), at(f, C, d - 0.3, 20.15), 0.95, 0.2, [0, 0, 1]); for (const [q, w] of [[h - 1.1, 1.2], [8.6, 0.45], [3.4, 0.45]]) b.box(f, C + s * q - w, C + s * q + w, d - 0.85, d + 0.25, 19.45, 19.65, { back: true, bottom: true }); } b.with({ mat: MAT.carved }, () => b.extrude(f, [[C - 2.4, 18.45], [C + 2.4, 18.45], [C + 2.4, 19.1], [C, 19.75], [C - 2.4, 19.1]], d, d + 0.1)); });
  const [ym, zr] = spec.ridge, [sx, sy0, sy1, sz0, sz1, szr] = S, xh = spec.hip;
  b.with({ color: ROOF, mat: MAT.roof }, () => {
    const e = E + 0.02, xe = XE + 0.2; b.poly([[X0, Y0, e], [xe, Y0, e], [xh, ym, zr], [X0, ym, zr]]); b.poly([[xe, Y1, e], [X0, Y1, e], [X0, ym, zr], [xh, ym, zr]]); b.poly([[xe, Y0, e], [xe, Y1, e], [xh, ym, zr]]); plate(b, XE - 0.5, C - HM, XF, C + HM, E + 0.03);
    b.poly([[X0, sy0 - 0.3, sz0], [sx, sy0 - 0.3, sz0], [sx, ym, szr], [X0, ym, szr]]); b.poly([[sx, sy1 + 0.3, sz1], [X0, sy1 + 0.3, sz1], [X0, ym, szr], [sx, ym, szr]]);
    b.with({ color: [128, 130, 130] }, () => { for (let y = Y0 + 1.4; y < Y1; y += 1.4) { const u = Math.min(1, y < ym ? (y - Y0) / (ym - Y0) : (Y1 - y) / (Y1 - ym)); b.beam([xe, y, e], [xe + (xh - xe) * u, y, e + (zr - e) * u], 0.07, 0.07, [0, 0, 1]); } for (let x = X0 + 1.4; x < xe; x += 1.4) { const t = Math.min(1, (xe - x) / (xe - xh)); for (const y of [Y0, Y1]) b.beam([x, y, e], [x, y + (ym - y) * t, e + (zr - e) * t], 0.07, 0.07, [0, 0, 1]); } });
  });
  brick(b, () => { b.rect(face(0), X0, sx, -sy0, 17, sz0); b.rect(face(180), -sx, -X0, sy1, 17, sz1); b.poly([[sx, sy0, 17], [sx, sy1, 17], [sx, sy1, sz1], [sx, ym, szr], [sx, sy0, sz0]]); b.poly([[X0, sy1, 17], [X0, sy0, 17], [X0, sy0, sz0], [X0, ym, szr], [X0, sy1, sz1]]); });
  // the vent over the hall's chandelier, and the stair block to the south
  const [vx, vy, vh, vz] = spec.vent; b.with({ color: [172, 170, 162], mat: MAT.plain }, () => { mass(b, vx - vh, vy - vh, vx + vh, vy + vh, 24, vz - 1.6); for (const g of [0, 90, 180, 270]) b.with({ mat: MAT.louver, color: [120, 118, 112] }, () => b.rect(face(g, vx, vy), -vh + 0.5, vh - 0.5, vh + 0.02, vz - 4.6, vz - 2.2)); }); b.with({ color: ROOF, mat: MAT.roof }, () => { const e = vh + 0.4, q: P3[] = [[vx - e, vy - e, vz - 1.6], [vx + e, vy - e, vz - 1.6], [vx + e, vy + e, vz - 1.6], [vx - e, vy + e, vz - 1.6]]; for (let i = 0; i < 4; i++) b.poly([q[i], q[(i + 1) % 4], [vx, vy, vz]]); });
  for (const [x0, y0, x1, y1, z] of spec.blocks) { brick(b, () => mass(b, x0, y0, x1, y1, FOOT, z, { top: false })); stone(b, () => b.sweep([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, string(z - 0.3, 0.35, 0.18))); b.with({ color: ROOF, mat: MAT.roof }, () => plate(b, x0, y0, x1, y1, z)); }
}

export const ACADEMY_NEAR: NearModel = {
  id: 'academy-music-near', place: spec.place as NearModel['place'], square: [-51, -28, 28, 27], roofs: 'academy-of-music', reach: 57, height: 36, stands: [30, 1.5], near: 1600, make: 3000,
  steps: b => {
    const n = face(180), s = face(0), w = face(270), len = XE - X0, k = 13, p = len / k, bay = Array.from({ length: k }, (_, i) => -XE + (i + 0.5) * p), pier = Array.from({ length: k - 1 }, (_, i) => -XE + (i + 1) * p);
    return [
      () => broad(b), () => order(b, n, Y1, -XE, -XE + 2 * p, bay.slice(0, 2), [-XE + 1.0, ...pier.slice(0, 1)], 2.1, false), () => order(b, n, Y1, -XE + 2 * p, -X0, bay.slice(2), [], 2.1, false, 'brick'),
      () => { rubbed(b, () => { for (const c of pier.slice(1)) b.box(n, c - 0.75, c + 0.75, Y1, Y1 + 0.2, 0.9, 15.1); }); stone(b, () => { b.box(n, -XE, -X0, Y1 - 0.1, Y1 + 0.16, FOOT, 0.9); }); },
      () => {   // the alley's side and the back, plain brick with segment-headed windows
        const plain = (f: Face, d: number, a: number, c: number) => { const m = Math.max(1, Math.round((c - a) / 5)), u = (c - a) / m, os = (z0: number, z1: number) => Array.from({ length: m }, (_, i) => window(b, f, d, a + (i + 0.5) * u, 1.3, z0, z1, { rise: 0.25, lights: 2, bars: 4, frame: FRAME, sill: STONE })); brick(b, () => { b.rect(f, a, c, d, FOOT, 0); b.wall(f, d, a, c, 0, 6.7, os(2.0, 4.6)); b.wall(f, d, a, c, 6.7, 12, os(8.0, 10.6)); b.wall(f, d, a, c, 12, E - 1, os(12.8, 15)); }); };
        plain(s, -Y0, X0, XE); plain(w, -X0, -Y1, -Y0);
      },
      () => stone(b, () => { b.sweep(RING, true, [[0, 0.75], [0.2, 0.75], [0.2, 1.0], [0, 1.15]]); b.sweep(RING, true, string(BELT[0], BELT[1] - BELT[0], 0.32)); }),
      () => top(b),
    ];
  },
  boxes: () => [[X0 + 0.5, Y0 + 0.5, XE - 0.6, Y1 - 0.5, E - 0.5], [XE - 1, C - HM + 0.5, XF - 0.6, C + HM - 0.5, E - 0.5], [X0 + 2, spec.ridge[0] - 11, spec.hip + 6, spec.ridge[0] + 11, 22.4], [X0 + 0.5, S[1] + 0.5, S[0] - 0.5, S[2] - 0.5, S[4] - 0.6], [spec.vent[0] - 2.4, spec.vent[1] - 2.4, spec.vent[0] + 2.4, spec.vent[1] + 2.4, spec.vent[3] - 2], ...spec.blocks.map(([a, c, e, g, z]) => [a + 0.4, c + 0.4, e - 0.4, g - 0.4, z - 0.4])],
};
