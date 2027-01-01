/**
 * The Cira Centre (docs/design/landmarks.md, "Landmarks in detail"): a slab of smooth glass with two opposite corners cut away from the
 * ground up, and a top of four tilted planes, two of glass and two of white louvres, with its covered footbridge to 30th Street
 * Station. Its corners and the bridge are measured (cira.json).
 * # heuristic: the glass's tone and joints, by eye on photographs.
 */
import { at, face, MAT, type Builder, type Mat, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { sheetRect } from '../detail/storeys';
import spec from './cira.json';

const GLASS: RGB = [122, 142, 166], ROOF_GLASS: RGB = [150, 176, 196], CANOPY: RGB = [98, 122, 132], LOUVRE: RGB = [216, 217, 213], EDGE: RGB = [206, 209, 210], METAL: RGB = [186, 189, 188], ROOF: RGB = [208, 209, 205], RIB: RGB = [176, 178, 176], FOOT = -9;
const foot = spec.foot as P2[], [SW, SE, NE, NW] = foot, [a, s, e, n, w, q] = spec.top as P3[], H = spec.storey, M = spec.module;
/** A flat piece of glass, counter-clockwise from outside: its joints run level, a module apart along it and a storey apart up it. */
function glass(b: Builder, ps: P3[], color: RGB, o: { up?: number; mod?: number; mat?: Mat } = {}): void {
  // its own level direction: across the slope of its plane
  let x = 0, y = 0, z = 0; for (let i = 0; i < ps.length; i++) { const p = ps[i], k = ps[(i + 1) % ps.length]; x += (p[1] - k[1]) * (p[2] + k[2]); y += (p[2] - k[2]) * (p[0] + k[0]); z += (p[0] - k[0]) * (p[1] + k[1]); }
  const l = Math.hypot(x, y) || 1, ux = -y / l, uy = x / l, len = Math.hypot(x, y, z) || 1, rise = l / len, mod = o.mod ?? M, up = o.up ?? H;
  const across = ps.map(p => p[0] * ux + p[1] * uy), lo = Math.min(...across);
  b.with({ mat: o.mat ?? MAT.skin, color, ledge: [0, 0] }, () => b.poly(ps, ps.map((p, i): P2 => [(across[i] - lo) / mod + 0.001, (p[2] - FOOT) / rise / up])));
}
const low = ([x, y]: P2, z = FOOT): P3 => [x, y, z];
function tower(b: Builder): void {
  glass(b, [low(SW), low(SE), s, a], GLASS);          // south
  glass(b, [low(SE), e, s], GLASS);                   // the south-east corner's cut
  glass(b, [low(SE), low(NE), n, e], GLASS);          // east
  glass(b, [low(NE), low(NW), w, n], GLASS);          // north
  glass(b, [low(NW), q, w], GLASS);                   // the north-west corner's cut
  glass(b, [low(NW), low(SW), a, q], GLASS);          // west
}
function top(b: Builder): void {
  glass(b, [w, e, n], ROOF_GLASS, { mod: 2.4, up: 2.4 }); glass(b, [a, s, q], ROOF_GLASS, { mod: 2.4, up: 2.4 });
  // the louvred planes: slats across them, over the dark of the plant below
  for (const t of [[w, q, e], [q, s, e]] as P3[][]) {
    b.with({ mat: MAT.plain, color: [120, 122, 122] }, () => b.poly(t));
    const [p0, p1, p2] = t, u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], v = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]], c: P3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...c), o = c.map(k => k / l) as P3;
    // slats run with the building's long side, `d` its short one
    const L = Math.hypot(SE[0] - SW[0], SE[1] - SW[1]), d: P2 = [-(SE[1] - SW[1]) / L, (SE[0] - SW[0]) / L], h = t.map(p => p[0] * d[0] + p[1] * d[1]), h0 = Math.min(...h), h1 = Math.max(...h);
    b.with({ mat: MAT.plain, color: LOUVRE }, () => { for (let k = h0 + 0.35; k < h1 - 0.1; k += 0.8) {
      const cut: P3[] = []; for (let i = 0; i < 3; i++) { const j = (i + 1) % 3, f = (k - h[i]) / (h[j] - h[i]); if (f > 0 && f < 1) cut.push([0, 1, 2].map(m => t[i][m] + (t[j][m] - t[i][m]) * f) as P3); }
      if (cut.length === 2) b.beam(cut[0], cut[1], 0.5, 0.16, o);
    } });
  }
  // the pale metal edges
  const up: P3 = [0, 0, 1]; b.with({ mat: MAT.plain, color: EDGE }, () => { for (const [p, k] of [[a, s], [s, e], [e, n], [n, w], [w, q], [q, a]]) b.beam([p[0], p[1], p[2] - 0.15], [k[0], k[1], k[2] - 0.15], 0.45, 0.4, up); for (const [p, k] of [[q, e], [w, e], [q, s]]) b.beam(p, k, 0.3, 0.2, up); });
}
function canopy(b: Builder): void {
  const [n0, t, s0, z] = spec.canopy as P3[], g = (p: P3): P3 => [p[0], p[1], -4];
  glass(b, [t, n0, z], CANOPY, { mod: 1.5, up: 1.5 }); glass(b, [s0, t, z], CANOPY, { mod: 1.5, up: 1.5 });
  b.with({ mat: MAT.plain, color: EDGE }, () => { b.beam(t, z, 0.18, 0.14, [0, 0, 1]); for (const [p, k] of [[s0, t], [t, n0]]) { b.beam(p, k, 0.3, 0.3, [0, 0, 1]); b.poly([g(p), g(k), k, p]); } });
}
/** The covered footbridge over Arch Street to 30th Street Station: glass sides in a pale frame under a low curved roof of ribbed
 *  metal. Its plan and roof are measured. # heuristic: the floor's height, the panes, and the tones, by eye on photographs. */
function bridge(b: Builder): void {
  const { line: [p, q], half, eave, crown } = spec.bridge, dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy), f = face(Math.atan2(dy, dx) * 180 / Math.PI, p[0], p[1]), g = face(Math.atan2(-dy, -dx) * 180 / Math.PI, q[0], q[1]);
  const under = 4.6, floor = 5.6, N = 10, bays = Math.round(L / 3);
  for (const k of [f, g]) {
    b.with({ mat: MAT.plain, color: METAL }, () => {
      b.box(k, 0, L, half - 0.25, half, under, floor); b.box(k, 0, L, half - 0.2, half + 0.12, eave - 0.45, eave, { bottom: true });
      for (let i = 0; i <= bays; i++) { const c = i * L / bays; b.rect(k, Math.max(0, c - 0.12), Math.min(L, c + 0.12), half + 0.02, floor, eave - 0.45); }
      b.rect(k, 0, L, half + 0.015, floor + 2.3, floor + 2.42);
    });
    for (let i = 0; i < bays; i++) sheetRect(b, k, half - 0.04, i * L / bays + 0.1, (i + 1) * L / bays - 0.1, floor, eave - 0.45);
  }
  const at2 = (s: number, d: number, z: number): P3 => at(f, s, d, z), rise = (t: number) => eave + (crown - eave) * (1 - t * t);
  b.with({ mat: MAT.plain, color: [132, 132, 128], ao: 0.7 }, () => b.poly([at2(0, -half, under), at2(L, -half, under), at2(L, half, under), at2(0, half, under)]));
  // the ends: closed by the station's tower and by the glass, so plain
  b.with({ mat: MAT.plain, color: METAL }, () => { for (const [k, s] of [[f, 0], [g, 0]] as const) { const e = face(Math.atan2(k.sy, k.sx) * 180 / Math.PI - 90, k.ox, k.oy); b.rect(e, -half, half, s, under, eave); } });
  for (let i = 0; i < N; i++) {
    const t0 = -1 + 2 * i / N, t1 = -1 + 2 * (i + 1) / N, w = half + 0.25;
    b.with({ mat: MAT.plain, color: ROOF }, () => b.poly([at2(0, t1 * w, rise(t1)), at2(L, t1 * w, rise(t1)), at2(L, t0 * w, rise(t0)), at2(0, t0 * w, rise(t0))]));
  }
  b.with({ mat: MAT.plain, color: RIB }, () => { for (let c = 0.6; c < L; c += 1.2) for (let i = 0; i < N; i++) { const t0 = -1 + 2 * i / N, t1 = -1 + 2 * (i + 1) / N, w = half + 0.25, o = 0.03; b.poly([at2(c - 0.05, t1 * w, rise(t1) + o), at2(c + 0.05, t1 * w, rise(t1) + o), at2(c + 0.05, t0 * w, rise(t0) + o), at2(c - 0.05, t0 * w, rise(t0) + o)]); } });
}
/** Boxes inside the walls, stepping with the cut corners. */
const inside = (): number[][] => [[-31, -10, 32, 10, 108], [-24, -15, 24, 15, 108], [-12, -8, 32, 6, 120]];
export const CIRA_NEAR: NearModel = {
  id: 'cira-near', place: spec.place, square: [-42, -26, 42, 27], roofs: 'cira-centre', reach: 62, height: 135, stands: [30, -30], near: 14_000, make: 16_000,
  boxes: inside, steps: b => [() => tower(b), () => top(b), () => canopy(b), () => bridge(b)],
};
