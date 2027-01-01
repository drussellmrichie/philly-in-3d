/**
 * The Barnes Foundation in detail (detail/near.ts): two long stone buildings side by side, clad in three tiers of limestone
 * panels with dark slots between, and the light box of milky glass that lies between and over them and stands out past their
 * west end, with a small stone building by it. Plans and heights are measured from the City's 2025 LiDAR (barnes.json). The tiers, the glass's bays, and the windows are read
 * from photographs, and where each slot falls is by rule (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './barnes.json';
import { at, face, MAT, type Builder, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, plate, sides } from '../detail/order';

const [GX0, GY0, GX1, GY1] = spec.gallery, [PX0, PY0, PX1, PY1] = spec.pavilion, [AX0, AY0, , AY1] = spec.arm, [LX0, LY0, LX1, LY1, LU, LR, LT] = spec.box, H = spec.stone, DECK = spec.deck, [QX0, QY0, QX1, QY1] = spec.well;
const STONES: RGB[] = [[196, 189, 174], [191, 185, 171], [200, 193, 177], [194, 186, 169], [187, 182, 169], [200, 190, 168]], COPE: RGB = [178, 176, 170], SLOT: RGB = [66, 61, 56], OAK: RGB = [142, 92, 54], GLASS: RGB = [48, 54, 58];
const MILK: RGB = [206, 219, 220], FIN: RGB = [172, 187, 190], WHITE: RGB = [222, 223, 219], SEDUM: RGB = [124, 110, 84], ZINC: RGB = [178, 183, 181], PANEL: RGB = [50, 60, 84], FOOT = -4;
const TIERS = [0.45, 4.25, 8.1, H - 0.12];   // # heuristic: three tiers of nearly one height over a low base, by eye
const S = face(0), E = face(90), N = face(180), W = face(270);
const flat = (b: Builder, color: RGB, g: () => void, mat: (typeof MAT)[keyof typeof MAT] = MAT.plain) => b.with({ color, mat, ledge: [0, 0] }, g);
/** The same number for the same place at every draw, 0 to 1. */
const chance = (i: number): number => { const v = Math.sin(i * 127.1 + 11.7) * 43758.5453; return v - Math.floor(v); };

/** A window or a door in a wall: middle, width, sill, head, and its lights across and up. */
type Hole = [c: number, w: number, z0: number, z1: number, across: number, up: number];
/** A wall of stone panels: three tiers, each cut by upright slots of its own, and each panel laid in slabs of slightly different stone. */
function stones(b: Builder, f: Face, s0: number, s1: number, d: number, seed: number, holes: Hole[] = [], z0 = FOOT, skip?: (s: number, tier: number) => boolean): void {
  flat(b, SLOT, () => b.rect(f, s0, s1, d - 0.22, z0, H)); flat(b, COPE, () => b.box(f, s0, s1, d - 0.3, d - 0.05, z0, TIERS[0] - 0.05));
  for (let t = 0; t < 3; t++) {
    const lo = TIERS[t], hi = TIERS[t + 1] - 0.07, cut = [s0], mine = holes.filter(h => h[2] < hi && h[3] > lo);
    for (let s = s0, i = 0; ;) { s += 1.9 + 3.0 * chance(seed + t * 31 + i++); if (s > s1 - 1.4) break; for (const h of mine) if (Math.abs(s - h[0]) < h[1] / 2 + 0.35) s = h[0] + h[1] / 2 + 0.4; if (s < s1 - 0.8) cut.push(s); }
    cut.push(s1);
    for (let i = 0; i + 1 < cut.length; i++) {
      const w0 = i ? 0.07 + (chance(seed + t * 17 + i * 3) > 0.65 ? 0.16 : 0) : 0, a = cut[i] + w0, e = cut[i + 1] - (i + 2 < cut.length ? 0.06 : 0); if (skip?.((a + e) / 2, t)) continue;
      const own = mine.filter(h => h[0] > a && h[0] < e), k = seed * 7 + t * 57 + i * 13, half = a + (e - a) * (0.35 + 0.3 * chance(k)), rows = own.length ? 1 : 2 + (chance(k + 1) > 0.5 ? 1 : 0);
      const tone = (j: number): RGB => STONES[Math.floor(chance(k + j * 5 + 2) * STONES.length)];
      if (own.length) flat(b, tone(0), () => b.wall(f, d, a, e, lo, hi, own.map(([c, w, y0, y1]) => ({ c, w, z0: Math.max(lo, y0), z1: Math.min(hi, y1), depth: 0.2, fill: 'open' as const }))));
      else for (let r = 0; r < rows; r++) { const y0 = lo + (hi - lo) * r / rows, y1 = lo + (hi - lo) * (r + 1) / rows, m = r % 2 ? half : a + e - half; flat(b, tone(r * 2), () => b.rect(f, a, m, d, y0, y1)); flat(b, tone(r * 2 + 1), () => b.rect(f, m, e, d, y0, y1)); }
      flat(b, STONES[4], () => b.with({ ao: 0.75 }, () => { b.poly([at(f, a, d - 0.22, lo), at(f, a, d, lo), at(f, a, d, hi), at(f, a, d - 0.22, hi)]); b.poly([at(f, e, d, lo), at(f, e, d - 0.22, lo), at(f, e, d - 0.22, hi), at(f, e, d, hi)]); b.poly([at(f, a, d, hi), at(f, e, d, hi), at(f, e, d - 0.22, hi), at(f, a, d - 0.22, hi)]); }));
    }
  }
  for (const h of holes) glazed(b, f, d - 0.2, h);
  flat(b, COPE, () => b.box(f, s0 - 0.06, s1 + 0.06, d - 0.7, d + 0.06, H - 0.12, H, { bottom: true, back: true }));
  flat(b, COPE, () => b.with({ ao: 0.8 }, () => b.poly([at(f, s1, d - 0.7, DECK), at(f, s0, d - 0.7, DECK), at(f, s0, d - 0.7, H), at(f, s1, d - 0.7, H)])));
}
/** Glass in an oak frame. */
function glazed(b: Builder, f: Face, d: number, [c, w, z0, z1, n, m]: Hole): void {
  flat(b, GLASS, () => b.rect(f, c - w / 2, c + w / 2, d, z0, z1));
  flat(b, OAK, () => { for (let i = 0; i <= n; i++) { const s = c - w / 2 + i * w / n, t = i % n ? 0.045 : 0.09; b.box(f, s - t, s + t, d, d + 0.12, z0, z1); } for (let j = 0; j <= m; j++) { const z = z0 + j * (z1 - z0) / m, t = j % m ? 0.04 : 0.09; b.box(f, c - w / 2, c + w / 2, d, d + 0.13, z - t, z + t, { bottom: true }); } });
}

/** The building of the galleries, along the Parkway, with its two rows of oak windows. */
function gallery(b: Builder): void {
  // # heuristic: the windows' places, evened from two photographs that each show part of the front
  const m = (GX0 + GX1) / 2, low: Hole[] = [-27, -16.6, -12.8, -3.6, 0, 3.6, 12.8, 16.6, 27].map((s): Hole => [m + s, Math.abs(s) < 5 ? 1.9 : 1.5, 0.95, 3.95, 2, 4]), high: Hole[] = [-22, -16.6, -12.8, -3.6, 0, 3.6, 12.8, 16.6, 22].map((s): Hole => [m + s, 1.5, 8.35, 10.6, 2, 3]);
  stones(b, S, GX0, GX1, -GY0, 3, [...low, ...high]); stones(b, E, GY0, GY1, GX1, 101); stones(b, W, -GY1, -GY0, -GX0, 151, [[(-GY1 - GY0) / 2 - 2.6, 1.2, 4.7, 7.7, 1, 3]]);
  flat(b, [172, 172, 167], () => { for (const [x0, y0, x1, y1] of [[GX0, GY0, QX0, GY1], [QX1, GY0, GX1, GY1], [QX0, GY0, QX1, QY0], [QX0, QY1, QX1, GY1]]) plate(b, x0, y0, x1, y1, DECK); }, MAT.roof);
  // the garden inside, open to the sky
  flat(b, [92, 88, 66], () => plate(b, QX0, QY0, QX1, QY1, 0.6));
  for (const { f, s0, s1, d } of sides(QX0, QY0, QX1, QY1)) { const q = (s: number, z: number) => at(f, s, d, z); flat(b, [86, 92, 94], () => b.poly([q(s1, 0.6), q(s0, 0.6), q(s0, DECK), q(s1, DECK)])); flat(b, WHITE, () => b.box(f, s0 - 0.3, s1 + 0.3, d, d + 0.3, DECK, H, { back: true })); flat(b, OAK, () => { for (let i = 1; i < 4; i++) { const s = s0 + i * (s1 - s0) / 4; b.poly([at(f, s + 0.06, d - 0.05, 0.6), at(f, s - 0.06, d - 0.05, 0.6), at(f, s - 0.06, d - 0.05, DECK), at(f, s + 0.06, d - 0.05, DECK)]); } }); }
  // the raised skylights: seamed metal with a low hipped top
  for (const [x0, y0, x1, y1, z] of spec.lights) {
    const v = z - 0.75, k = Math.min(x1 - x0, y1 - y0) * 0.42; flat(b, ZINC, () => mass(b, x0, y0, x1, y1, DECK, v, { top: false }));
    const a: P3[] = [[x0, y0, v], [x1, y0, v], [x1, y1, v], [x0, y1, v]], c: P3[] = [[x0 + k, y0 + k, z], [x1 - k, y0 + k, z], [x1 - k, y1 - k, z], [x0 + k, y1 - k, z]];
    flat(b, [192, 197, 194], () => { for (let i = 0; i < 4; i++) b.poly([a[i], a[(i + 1) % 4], c[(i + 1) % 4], c[i]]); b.poly(c); });
    flat(b, [160, 166, 164], () => { for (let i = 0; i < 4; i++) { const p = a[i], q = a[(i + 1) % 4], r = c[i], s = c[(i + 1) % 4], n = Math.max(2, Math.round(Math.hypot(q[0] - p[0], q[1] - p[1]) / 0.9)); for (let j = 0; j <= n; j++) { const t = j / n, l = (u: P3, w: P3): P3 => [u[0] + (w[0] - u[0]) * t, u[1] + (w[1] - u[1]) * t, u[2]]; if (Math.hypot(l(r, s)[0] - l(p, q)[0], l(r, s)[1] - l(p, q)[1]) > 0.1) b.beam(l(p, q), l(r, s), 0.06, 0.05, [0, 0, 1]); } } });
  }
}
/** The pavilion, an L in plan, with the tall oak entrance on its long north side and grass on its roof. */
function pavilion(b: Builder): void {
  const c = -spec.door, corner: [number, number] = [-PX0 - 1.4, -PX0];
  const slits: Hole[] = [[c - 9.5, 0.5, 4.6, 7.8, 1, 2], [c + 11, 0.5, 8.4, 11.3, 1, 2], [c + 23, 0.5, 4.6, 7.8, 1, 2], [c + 38, 0.5, 8.4, 11.3, 1, 2]];
  stones(b, N, -PX1, -PX0, PY1, 211, [[c, 2.8, 0.45, 4.18, 2, 1], [c, 2.8, 4.25, 8.03, 2, 1], [-PX1 + 1.9, 2.4, 0.7, 1.9, 1, 1], ...slits], FOOT, (s, t) => t === 2 && s > corner[0]);
  // the entrance's one tall leaf of oak and bronze, over both tiers, in its reveal
  flat(b, [70, 48, 32], () => b.rect(N, c - 1.4, c + 1.4, PY1 - 0.2, 0.3, 8.0)); flat(b, OAK, () => { for (const s of [c - 1.4, c, c + 1.4]) b.box(N, s - 0.09, s + 0.09, PY1 - 0.2, PY1 + 0.08, 0.3, 8.05); for (const z of [2.75, 7.95]) b.box(N, c - 1.4, c + 1.4, PY1 - 0.2, PY1 + 0.08, z, z + 0.12, { bottom: true }); });
  flat(b, GLASS, () => b.rect(N, c - 1.3, c + 1.3, PY1 - 0.16, 0.3, 2.75)); flat(b, COPE, () => b.box(N, c - 2.2, c + 2.2, PY1, PY1 + 8.5, FOOT, 0.3));
  stones(b, E, AY0, PY1, PX1, 307, [[-9, 0.6, 4.6, 7.8, 1, 2]]); stones(b, S, AX0, PX1, -AY0, 401, [[43.5, 0.8, 4.6, 7.8, 1, 3]]); stones(b, W, -AY1, -AY0, -AX0, 449);
  stones(b, W, -PY1, -PY0, -PX0, 503, [], FOOT, (s, t) => t === 2 && s < -PY1 + 4.1);
  // the glass corner over the service court
  for (const [f, s0, s1, d, n] of [[W, -PY1, -PY1 + 4.1, -PX0, 3], [N, corner[0], corner[1], PY1, 1]] as [Face, number, number, number, number][]) { flat(b, [60, 72, 82], () => b.rect(f, s0, s1, d - 0.05, TIERS[2], H - 0.6)); flat(b, SLOT, () => { for (let i = 0; i <= n; i++) { const s = s0 + i * (s1 - s0) / n; b.box(f, s - 0.05, s + 0.05, d - 0.05, d + 0.03, TIERS[2], H - 0.6); } for (const z of [TIERS[2], (TIERS[2] + H - 0.6) / 2]) b.box(f, s0, s1, d - 0.05, d + 0.03, z, z + 0.1, { bottom: true }); }); flat(b, ZINC, () => b.box(f, s0, s1, d - 0.2, d + 0.02, H - 0.6, H - 0.1, { bottom: true })); }
  flat(b, SEDUM, () => { plate(b, PX0 + 0.7, PY0, PX1 - 0.7, PY1 - 0.7, DECK); plate(b, AX0 + 0.7, AY0 + 0.7, PX1 - 0.7, PY0, DECK); }, MAT.roof);
  spec.vents.forEach(([x, y, u, v], i) => { flat(b, i === 3 ? [188, 188, 182] : WHITE, () => mass(b, x - u, y - v, x + u, y + v, DECK, DECK + 0.8)); if (i < 3) flat(b, [58, 58, 58], () => plate(b, x - u + 0.3, y - v + 0.3, x + u - 0.3, y + v - 0.3, DECK + 0.83)); });
}
/** The light box: milky glass between upright fins, in two rows where it stands clear of the stone, with panels for the sun on its roof. */
function lightBox(b: Builder): void {
  const mid = (LU + LT) / 2, tone = (i: number): RGB => { const k = Math.round((chance(i) - 0.5) * 9); return [MILK[0] + k, MILK[1] + k, MILK[2] + k]; };
  sides(LX0, LY0, LX1, LY1).forEach(({ f, s0, s1, d }, q) => {
    const n = Math.round((s1 - s0) / 1.88), w = (s1 - s0) / n;
    for (let i = 0; i < n; i++) for (const [z0, z1] of [[LU, mid], [mid, LT - 0.12]]) flat(b, tone(q * 99 + i + z0), () => b.rect(f, s0 + i * w, s0 + (i + 1) * w, d, z0, z1));
    flat(b, FIN, () => { for (let i = 0; i <= n; i++) b.box(f, s0 + i * w - 0.035, s0 + i * w + 0.035, d, d + 0.16, LU, LT - 0.1, { bottom: true }); b.box(f, s0, s1, d, d + 0.05, mid - 0.05, mid + 0.05, { bottom: true }); });
    flat(b, [120, 126, 128], () => b.box(f, s0 - 0.05, s1 + 0.05, d - 0.35, d + 0.18, LT - 0.12, LT, { bottom: true, back: true })); flat(b, WHITE, () => b.poly([at(f, s1, d - 0.35, LR), at(f, s0, d - 0.35, LR), at(f, s0, d - 0.35, LT), at(f, s1, d - 0.35, LT)]));
    flat(b, [150, 154, 152], () => b.box(f, s0, s1, d - 0.1, d + 0.06, LU - 0.14, LU, { bottom: true }));
  });
  flat(b, [214, 211, 201], () => b.with({ ao: 0.85 }, () => plate(b, LX0, LY0, PX0 + 2, LY1, LU - 0.1, true)));
  flat(b, WHITE, () => plate(b, LX0 + 0.3, LY0 + 0.3, LX1 - 0.3, LY1 - 0.3, LR), MAT.roof);
  const n = 38, x0 = LX0 + 3.6, p = (LX1 - 4.6 - x0) / n, ya = LY0 + 1.9, yb = LY1 - 1.9;
  flat(b, PANEL, () => { for (let i = 0; i < n; i++) { const a = x0 + i * p, e = a + p * 0.76; b.poly([[a, ya, LR + 0.42], [e, ya, LR + 0.18], [e, yb, LR + 0.18], [a, yb, LR + 0.42]]); } });
  flat(b, [150, 152, 152], () => { for (let i = 0; i < n; i++) { const a = x0 + i * p; b.poly([[a, yb, LR], [a, ya, LR], [a, ya, LR + 0.42], [a, yb, LR + 0.42]]); } for (const t of [0.33, 0.67]) b.beam([x0, ya + (yb - ya) * t, LR + 0.34], [x0 + n * p, ya + (yb - ya) * t, LR + 0.34], 0.1, 0.1, [0, 0, 1]); });
}
/** Under the box: the glass end of the court between the two buildings, on the west terrace, and the way between them on the east. */
function court(b: Builder): void {
  const x = -PX0 - 3, y0 = -LY1, y1 = -LY0, n = 7, w = (y1 - y0) / n;
  flat(b, [76, 72, 64], () => b.rect(W, y0, y1, x, FOOT, LU)); flat(b, OAK, () => { for (let i = 0; i <= n; i++) b.box(W, y0 + i * w - 0.07, y0 + i * w + 0.07, x, x + 0.2, 0.2, LU); for (const z of [0.85, 3.1, 6.9]) b.box(W, y0, y1, x, x + 0.16, z, z + 0.14, { bottom: true }); });
  stones(b, S, PX0, PX0 + 3.1, -PY0, 601); flat(b, STONES[1], () => b.rect(S, PX0 + 2.9, GX0 + 0.1, -LY0, FOOT, LU));
  // # heuristic: the terrace's height, enough to stand clear of the ground's own rise there
  flat(b, STONES[2], () => mass(b, LX0 + 1.5, LY0 + 0.5, PX0 + 3, LY1 - 0.5, FOOT, 0.85));
  flat(b, SLOT, () => b.rect(S, GX1 - 0.2, AX0 + 0.2, -LY0 - 1.5, FOOT, LU));
}

/** The small building at the west end: one tier of the same stone, with grass on its roof. */
function hut(b: Builder): void {
  const [x0, y0, x1, y1, z] = spec.hut;
  sides(x0, y0, x1, y1).forEach(({ f, s0, s1, d }, q) => {
    flat(b, SLOT, () => b.rect(f, s0, s1, d - 0.2, FOOT, z)); flat(b, COPE, () => b.box(f, s0, s1, d - 0.3, d - 0.05, FOOT, 0.4));
    const n = Math.round((s1 - s0) / 2.4), w = (s1 - s0) / n;
    for (let i = 0; i < n; i++) for (let r = 0; r < 2; r++) flat(b, STONES[Math.floor(chance(701 + q * 19 + i * 5 + r) * STONES.length)], () => b.box(f, s0 + i * w + (i ? 0.05 : 0), s0 + (i + 1) * w - (i + 1 < n ? 0.05 : 0), d - 0.2, d, r ? (z + 0.4) / 2 : 0.4, r ? z - 0.1 : (z + 0.4) / 2));
    flat(b, COPE, () => b.box(f, s0 - 0.06, s1 + 0.06, d - 0.5, d + 0.06, z - 0.12, z, { bottom: true, back: true }));
  });
  flat(b, SEDUM, () => plate(b, x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, z - 0.3), MAT.roof);
}

export const BARNES_NEAR: NearModel = {
  id: 'barnes-near', place: spec.place as NearModel['place'], square: [-62, -36, 56, 14], reach: 62, height: 21, stands: [0, -36], near: 4000, make: 5000, over: 3,
  within: (x, y, h) => [Math.max(GX0 + 0.8, Math.min(PX1 - 0.8, x)), Math.max(x > GX1 - 0.5 ? AY0 + 0.8 : GY0 + 0.8, Math.min(PY1 - 0.8, y)), Math.min(h, DECK - 0.8)],
  steps: b => [() => gallery(b), () => pavilion(b), () => { lightBox(b); court(b); hut(b); }],
  boxes: () => [[GX0 + 0.3, GY0 + 0.3, QX0, GY1, H - 0.2], [QX1, GY0 + 0.3, GX1 - 0.3, GY1, H - 0.2], [QX0, GY0 + 0.3, QX1, QY0, H - 0.2], [QX0, QY1, QX1, GY1, H - 0.2], [PX0 + 0.3, PY0, PX1 - 0.3, PY1 - 0.3, H - 0.8], [AX0 + 0.3, AY0 + 0.3, PX1 - 0.3, AY1, H - 0.8], [LX0 + 0.1, LY0 + 0.1, LX1 - 0.1, LY1 - 0.1, LR - 0.1, LU + 0.2]],
};
