/**
 * The Merchants' Exchange in detail (detail/near.ts): the marble block on Third Street with its four Corinthian columns under a
 * gable, and on Dock Street the round porch of eight columns, its two flights of steps with their lions, and the lantern
 * on the roof. The plan, the bays, and the heights of the storeys are the Historic American Buildings Survey's drawings,
 * set on the City's 2025 LiDAR, which also gives the lantern's place and height (merchants_exchange.json); the lantern and the windows
 * follow photographs of the building as it is now (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './merchants_exchange.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, run } from '../detail/order';

const { walls: [XW, XE, H], round: [CX, RE, RC, RW], floors: [BELT, F, CAP, EAVE], recess: [PH, PD], flat: [FX0, FX1, FY, ZF], gable: [GH, GZ], lantern: L, sides: BAYS, columns: ANG, stacks } = spec;
const MARBLE: RGB = [207, 201, 189], SHADE: RGB = [190, 186, 177], FRAME: RGB = [228, 224, 212], SLATE: RGB = [132, 133, 133], PALE: RGB = [204, 204, 200], WHITE: RGB = [226, 223, 213], COPPER: RGB = [150, 176, 160], FOOT = -1.2;
const rad = Math.PI / 180, on = (r: number, a: number, x = CX): P2 => [x + r * Math.cos(a * rad), r * Math.sin(a * rad)];
const stone = (b: Builder, g: () => void, color = MARBLE) => b.with({ color, mat: MAT.ashlar }, g), plain = (b: Builder, g: () => void, color = MARBLE) => b.with({ color, mat: MAT.plain }, g);
const UP = { lights: 3, bars: 6, depth: 0.26, frame: FRAME, sill: null } as const, SLIM = { ...UP, lights: 1 }, LOW = [5.55, 8.95], TOP = [10.65, 12.95];

/** Three lights side by side, the middle one wide: a row of the block's windows. */
const trio = (b: Builder, f: Face, d: number, c: number, [z0, z1]: number[], gap = 1.72, slim = 0.72): Opening[] => [window(b, f, d, c - gap, slim, z0, z1, SLIM), window(b, f, d, c, 1.45, z0, z1, UP), window(b, f, d, c + gap, slim, z0, z1, SLIM)];
/** The ground storey's opening: a glazed door between two windows, with stub pillars. */
function shop(b: Builder, f: Face, d: number, c: number, w = 4.5): Opening {
  const o: Opening = { c, w, z0: 0.2, z1: BELT - 0.25, depth: 0.45, fill: 'open' }, e = d - 0.45, l = c - w / 2, r = c + w / 2, z = o.z1;
  b.with({ color: [0, 0, 100], mat: MAT.pane, ao: 0.85 }, () => b.poly([at(f, l, e, 0.2), at(f, r, e, 0.2), at(f, r, e, z), at(f, l, e, z)], [[0, 0], [6, 0], [6, 1.999], [0, 1.999]]));
  plain(b, () => { for (const s of [-1, 1]) b.box(f, c + s * w * 0.21 - 0.05, c + s * w * 0.21 + 0.05, e, e + 0.1, 0.2, z); b.box(f, l, r, e, e + 0.09, z - 0.75, z - 0.63, { bottom: true }); b.rect(f, c - w * 0.18, c + w * 0.18, e + 0.03, 0.2, 1.2); }, FRAME);
  plain(b, () => { for (const s of [-1, 1]) { const q = c + s * w * 0.27; b.box(f, q - 0.17, q + 0.17, e, d - 0.02, FOOT, z - 0.3, { top: false }); b.box(f, q - 0.23, q + 0.23, e, d + 0.03, z - 0.3, z, { bottom: true }); } for (const [a, h] of [[l, l + w * 0.17], [r - w * 0.17, r]]) b.box(f, a, h, e, d - 0.1, FOOT, 0.95); });
  return o;
}
/** One wall of the block, three storeys high, with a trio of windows in each bay. */
function wall(b: Builder, f: Face, d: number, s0: number, s1: number, bays: number[]): void {
  stone(b, () => {
    b.rect(f, s0, s1, d + 0.08, FOOT, 0.2); b.wall(f, d + 0.08, s0, s1, 0.2, BELT, bays.map(c => shop(b, f, d + 0.08, c)));
    b.wall(f, d, s0, s1, F, 9.8, bays.flatMap(c => trio(b, f, d, c, LOW))); b.with({ ledge: [CAP, 0.1] }, () => b.wall(f, d, s0, s1, 9.8, CAP, bays.flatMap(c => trio(b, f, d, c, TOP))));
  });
  plain(b, () => { for (const c of bays) for (const [z0, z1] of [LOW, TOP]) b.box(f, c - 2.2, c + 2.2, d, d + 0.07, z0 - 0.16, z0, { bottom: true }); for (const c of bays) for (const s of [-1, 1]) { const q = c + s * 1.04; b.box(f, q - 0.13, q + 0.13, d, d + 0.05, LOW[0], LOW[1] - 0.2); b.box(f, q - 0.19, q + 0.19, d, d + 0.08, LOW[1] - 0.2, LOW[1], { bottom: true }); } });
}
const leaf = (b: Builder, f: Face, s: number, d: number, r = 0.47): void => plain(b, () => b.column(f, s, d, F, CAP, r, 14, MARBLE));

/** The front on Third Street: a wing either side of four columns set in line with the wall, under a gable. */
function west(b: Builder): void {
  const f = face(270), d = -XW, back = d - PD, wing = (H + PH) / 2;
  wall(b, f, d, -H, -PH, [-wing]); wall(b, f, d, PH, H, [wing]);
  // the wall behind the columns, its two ends, the floor, and the ceiling
  const row = (z: number[]): Opening[] => [-6.7, 0, 6.7].map(c => window(b, f, back, c, 1.45, z[0], z[1], UP)).concat([-4.2, 4.2, -1.45, 1.45].map(c => window(b, f, back, c, 0.72, z[0], z[1], SLIM)));
  b.with({ ao: 0.8 }, () => {
    stone(b, () => { b.wall(f, back, -PH, PH, F, 9.8, row(LOW)); b.wall(f, back, -PH, PH, 9.8, CAP, row(TOP)); });
    stone(b, () => { b.poly([[XW, -PH, F], [XW + PD, -PH, F], [XW + PD, -PH, CAP], [XW, -PH, CAP]].reverse() as P3[]); b.poly([[XW, PH, F], [XW + PD, PH, F], [XW + PD, PH, CAP], [XW, PH, CAP]] as P3[]); });
    plain(b, () => plate(b, XW, -PH, XW + PD, PH, CAP, true));
  });
  plain(b, () => plate(b, XW, -PH, XW + PD, PH, F), SHADE);
  for (const s of [-4.97, -1.64, 1.64, 4.97]) leaf(b, f, s, d - 0.5);
  for (const s of [-1, 1]) plain(b, () => b.pilaster(f, s * (PH + 0.48), d, F, CAP, 0.95, 0.12));
  // the ground storey between the wings: two stub columns before a deep doorway, and a window either side
  const low: Opening[] = [{ c: 0, w: 4.6, z0: 0.2, z1: BELT - 0.25, depth: 1.2, fill: 'dark' }, ...[-5.9, 5.9].map(c => window(b, f, d + 0.08, c, 2.6, 1.2, BELT - 0.35, { ...UP, lights: 5 }))];
  stone(b, () => { b.rect(f, -PH, PH, d + 0.08, FOOT, 0.2); b.wall(f, d + 0.08, -PH, PH, 0.2, BELT, low); });
  plain(b, () => { for (const s of [-1.64, 1.64]) { const [x, y] = at(f, s, d - 0.45, 0); b.lathe(x, y, [[0.6, FOOT], [0.6, 0.5], [0.52, 0.55], [0.47, BELT - 0.75], [0.6, BELT - 0.5]], 14); b.box(f, s - 0.62, s + 0.62, d - 1.05, d + 0.08, BELT - 0.5, BELT - 0.25, { bottom: true }); } });
  // the gable over the cornice
  const rise = GZ - EAVE, k = rise / GH;
  stone(b, () => b.extrude(f, [[-GH + 1.2, EAVE - 0.1], [GH - 1.2, EAVE - 0.1], [0, GZ - 1.2 * k - 0.05]], d - 0.4, d + 0.02));
  plain(b, () => { b.band(f, [[-GH + 1.7, EAVE], [0, GZ - 1.7 * k], [GH - 1.7, EAVE]], [[-GH, EAVE], [0, GZ], [GH, EAVE]], d, d + 0.42); b.band(f, [[-GH + 0.8, EAVE], [0, GZ - 0.8 * k], [GH - 0.8, EAVE]], [[-GH, EAVE], [0, GZ], [GH, EAVE]], d + 0.42, d + 0.75); });
}
/** The round porch on Dock Street, from the pavement to the ceiling. */
function round(b: Builder): void {
  const step = ANG[1] - ANG[0], bay = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(i => i * step), o = (a: number): Face => face(90 + a, CX, 0), w = (r: number, a: number) => 2 * r * Math.sin(a / 2 * rad), flat = (r: number, a: number) => r * Math.cos(a / 2 * rad);
  // piers under the columns, and an opening between each pair: the middle one a pair of plain doors
  const pier = 8.4, gap = step - pier, r = RE + 0.25;
  for (const a of [...ANG, ...ANG.map(x => -x)]) { const f = o(a), h = w(r, pier) / 2; stone(b, () => { b.rect(f, -h, h, flat(r, pier), FOOT, BELT); }); stone(b, () => { const [x0, y0] = on(r, a - pier / 2), [x1, y1] = on(r - 0.6, a - pier / 2), [x2, y2] = on(r, a + pier / 2), [x3, y3] = on(r - 0.6, a + pier / 2); b.poly([[x1, y1, FOOT], [x0, y0, FOOT], [x0, y0, BELT], [x1, y1, BELT]]); b.poly([[x2, y2, FOOT], [x3, y3, FOOT], [x3, y3, BELT], [x2, y2, BELT]]); }, SHADE); }
  for (const a of bay) {
    const f = o(a), q = r - 0.6, h = w(q, gap) / 2, d = flat(q, gap);
    if (a === 0) { plain(b, () => { b.rect(f, -h, h, d, FOOT, BELT); b.with({ ao: 0.7 }, () => { for (const s of [-1, 0, 1]) b.box(f, s * h * 0.5 - 0.02, s * h * 0.5 + 0.02, d, d + 0.02, 0.1, BELT - 0.5); }); }, [214, 208, 184]); continue; }
    b.with({ color: [0, 0, 100], mat: MAT.pane, ao: 0.8 }, () => b.poly([at(f, -h, d, 1.3), at(f, h, d, 1.3), at(f, h, d, BELT), at(f, -h, d, BELT)], [[0, 0], [4, 0], [4, 1.999], [0, 1.999]]));
    plain(b, () => { b.rect(f, -h, h, d + 0.01, FOOT, 1.3); b.box(f, -h, h, d, d + 0.08, 1.25, 1.35, { bottom: true }); b.box(f, -0.07, 0.07, d, d + 0.1, 0, BELT); b.box(f, -h, h, d, d + 0.3, BELT - 0.35, BELT, { bottom: true }); }, [214, 208, 184]);
  }
  // the wall behind the columns: tall windows, and a blind panel over each
  for (const a of bay) {
    const f = o(a), h = w(RW, step) / 2, d = flat(RW, step);
    b.with({ ao: 0.84 }, () => { stone(b, () => { b.wall(f, d, -h, h, F, 9.9, [window(b, f, d, 0, 1.5, F + 0.15, 9.0, { ...UP, bars: 10 })]); b.rect(f, -h, h, d, 9.9, CAP); }); plain(b, () => { b.band(f, [[-0.7, 10.6], [-0.7, 12.1], [0.7, 12.1], [0.7, 10.6], [-0.7, 10.6]], [[-0.88, 10.42], [-0.88, 12.28], [0.88, 12.28], [0.88, 10.42], [-0.88, 10.42]], d, d + 0.08); }, SHADE); });
  }
  const fan = 24, a0 = -93, da = 186 / fan;
  for (let i = 0; i < fan; i++) {
    const u = a0 + i * da, v = u + da, ring = (r0: number, r1: number, z: number, down: boolean) => { const q = [[...on(r0, u), z], [...on(r1, u), z], [...on(r1, v), z], [...on(r0, v), z]] as P3[]; b.poly(down ? q.reverse() : q); };
    plain(b, () => ring(RW - 0.3, RE + 0.3, F, false), SHADE); b.with({ ao: 0.62 }, () => plain(b, () => ring(RW - 0.3, RE, CAP, true)));
  }
  for (const a of [...ANG, ...ANG.map(x => -x)]) leaf(b, o(a), 0, RC);
}
/** The two ends of the block beside the round porch: a pilaster at the corner, a blind door, and the steps with their lions. */
function east(b: Builder): void {
  const f = face(90), d = XE, y0 = 10.4;
  for (const s of [-1, 1]) {
    const lo = s < 0 ? -H : y0, hi = s < 0 ? -y0 : H, m = s * 12.35;
    stone(b, () => b.rect(f, lo, hi, d, FOOT, CAP)); plain(b, () => b.pilaster(f, s * (H - 0.5), d, F, CAP, 0.95, 0.16));
    plain(b, () => { b.box(f, m - 0.95, m + 0.95, d, d + 0.1, F, 9.0); b.rect(f, m - 0.72, m + 0.72, d + 0.11, F, 8.75); b.box(f, m - 0.9, m + 0.9, d, d + 0.08, 10.45, 12.2, { bottom: true }); }, [214, 208, 188]);
    // the flight: its steps, its outer wall, and the block the lion lies on
    const n = 22, x0 = XE + 1.9, run = 0.27, a = s < 0 ? -H + 0.75 : 10.0, e = s < 0 ? -10.0 : H - 0.75;
    plain(b, () => { b.box(f, a, e, XE, x0, FOOT, F); for (let i = 0; i < n; i++) b.box(f, a, e, x0 + i * run - 0.4, x0 + (i + 1) * run, FOOT, F - (i + 1) * F / (n + 1)); }, SHADE);
    const w0 = s < 0 ? -H : H - 0.75, w1 = w0 + 0.75, end = x0 + n * run; stone(b, () => { const g = face(s < 0 ? 0 : 180), sg = g.sx, dd = H; b.extrude(g, (sg > 0 ? [[XE, FOOT], [end - 1.2, FOOT], [end - 1.2, 2.3], [x0, F + 0.5], [XE, F + 0.5]] : [[-(end - 1.2), FOOT], [-XE, FOOT], [-XE, F + 0.5], [-x0, F + 0.5], [-(end - 1.2), 2.3]]) as P2[], dd - 0.75, dd); b.poly([[x0, w0, F + 0.5], [end - 1.2, w0, 2.3], [end - 1.2, w1, 2.3], [x0, w1, F + 0.5]]); plate(b, XE, w0, x0, w1, F + 0.5); });
    const lx = end - 0.35, ly = s * (H - 0.55);
    stone(b, () => { mass(b, lx - 1.0, ly - 0.7, lx + 1.0, ly + 0.7, FOOT, 2.7, { top: false }); mass(b, lx - 1.12, ly - 0.82, lx + 1.12, ly + 0.82, 2.7, 2.95, { bottom: true }); });
    // a lion lying down with its head up, facing the square
    b.with({ color: WHITE, mat: MAT.carved }, () => { const egg = (x: number, z: number, rx: number, rz: number, k: number) => b.lathe(x, ly, [[0.001, z - rz], [rx * 0.8, z - rz * 0.6], [rx, z], [rx * 0.8, z + rz * 0.6], [0.001, z + rz]], 8, [1, k], 0, true); egg(lx - 0.3, 3.25, 0.62, 0.32, 0.45); egg(lx + 0.35, 3.5, 0.36, 0.45, 0.85); egg(lx + 0.5, 3.85, 0.27, 0.27, 0.85); for (const t of [-1, 1]) mass(b, lx + 0.4, ly + t * 0.24 - 0.09, lx + 0.98, ly + t * 0.24 + 0.09, 2.95, 3.14); });
  }
}
/** The outline the belt and the entablature follow: the block and the round porch. */
function outline(r: number, grow = 0): P2[] {
  const end = Math.acos((XE + grow - CX) / r) / rad, n = 32;
  return [[XW - grow, -H - grow], [XE + grow, -H - grow], ...Array.from({ length: n + 1 }, (_, i) => on(r, -end + 2 * end * i / n)), [XE + grow, H + grow], [XW - grow, H + grow]];
}
function courses(b: Builder): void {
  const e = outline(RE), g = outline(RE + 0.25, 0.08);
  plain(b, () => {
    b.sweep(g, true, [[0, BELT], [0.1, BELT + 0.05], [0.1, BELT + 0.4], [0.24, BELT + 0.5], [0.24, F], [-0.4, F + 0.02]]);
    b.sweep(e, true, [[0, CAP], [0, CAP + 0.3], [0.05, CAP + 0.3], [0.05, CAP + 0.6], [0.14, CAP + 0.66], [0.14, CAP + 0.74], [0.02, CAP + 0.76], ...cornice(CAP + 1.2, EAVE - CAP - 1.34, 0.78)]);
    e.forEach((p, i) => { const { f, l } = run(p, e[(i + 1) % e.length]); if (l > 0.5) b.blocks(f, 0, l, 0.03, 0.2, CAP + 1.24, CAP + 1.42, 0.27, 0.55); });
    // a row of upright leaves on the gutter round the porch and the block's east end
    const q = outline(RE + 0.62, 0.62); for (let i = 1; i < q.length - 2; i++) { const { f, l } = run(q[i], q[i + 1]), n = Math.max(1, Math.round(l / 0.78)); for (let k = 0; k < n; k++) { const c = (k + 0.5) * l / n; b.extrude(f, [[c - 0.15, EAVE], [c + 0.15, EAVE], [c + 0.2, EAVE + 0.25], [c, EAVE + 0.48], [c - 0.2, EAVE + 0.25]], -0.09, 0.03); } }
  });
}
function roof(b: Builder): void {
  const o = 0.7, z = EAVE - 0.05, x0 = XW - o, x1 = XE + o, y = H + o;
  b.with({ color: SLATE, mat: MAT.roof }, () => {
    b.poly([[x0, -y, z], [x1, -y, z], [FX1, -FY, ZF], [FX0, -FY, ZF]]); b.poly([[x1, y, z], [x0, y, z], [FX0, FY, ZF], [FX1, FY, ZF]]); b.poly([[x1, -y, z], [x1, y, z], [FX1, FY, ZF], [FX1, -FY, ZF]]); b.poly([[x0, y, z], [x0, -y, z], [FX0, -FY, ZF], [FX0, FY, ZF]]);
    b.poly([[x0, -GH, EAVE], [L[0], -GH, EAVE], [L[0], 0, GZ], [x0, 0, GZ]]); b.poly([[L[0], GH, EAVE], [x0, GH, EAVE], [x0, 0, GZ], [L[0], 0, GZ]]);
    // the porch's roof, gathered to the ring the lantern stands in
    const n = 32, end = 96, lo = (a: number): P3 => [...on(RE + o, a), z + 0.02] as P3, hi = (a: number): P3 => [...on(L[1], a, L[0]), L[2]] as P3;
    for (let i = 0; i < n; i++) { const u = -end + 2 * end * i / n, v = u + 2 * end / n; b.poly([lo(u), lo(v), hi(v)]); b.poly([lo(u), hi(v), hi(u)]); }
    b.with({ color: [112, 113, 113], mat: MAT.plain }, () => { for (let i = 1; i < 2 * n; i++) { const a = -end + end * i / n; b.beam(lo(a), hi(a), 0.05, 0.05, [0, 0, 1]); } for (let x = x0 + 2; x < x1; x += 1.6) for (const s of [-1, 1]) { const t = Math.min(1, (x - x0) / (FX0 - x0), (x1 - x) / (x1 - FX1)); b.beam([x, s * y, z], [x, s * (y + (FY - y) * t), z + (ZF - z) * t], 0.05, 0.05, [0, 0, 1]); } });
  });
  b.with({ color: PALE, mat: MAT.plain }, () => { for (const s of [-1, 1]) plate(b, FX0, Math.min(s * 1.2, s * FY), FX1, Math.max(s * 1.2, s * FY), ZF + 0.02); for (const x of stacks) mass(b, x - 0.55, -0.9, x + 0.55, 0.9, ZF, 19.2); });
}
/** The lantern: a drum, eight engaged columns with a window between each pair, and a copper dome with a gilded vane. */
function lantern(b: Builder): void {
  const [x, ring, z0, drum, z1, r, z2, z3, eave] = L, n = 32;
  b.with({ color: PALE, mat: MAT.plain }, () => b.lathe(x, 0, [[ring, z0 - 0.6], [ring, z0], [drum, z0 + 0.03]], n));
  plain(b, () => b.lathe(x, 0, [[drum, z0 - 0.5], [drum, z1 - 0.4], [drum + 0.12, z1 - 0.32], [drum + 0.2, z1 - 0.1], [drum + 0.2, z1], [r - 0.3, z1 + 0.08]], n), WHITE);
  for (let i = 0; i < 8; i++) {
    const f = face(90 + 45 * i, x, 0), g = face(90 + 45 * i + 22.5, x, 0), h = (r - 0.1) * Math.tan(22.5 * rad), d = r - 0.1;
    plain(b, () => b.wall(f, d, -h, h, z1, z2, [window(b, f, d, 0, 1.15, z1 + 0.75, z2 - 2.0, { lights: 3, bars: 8, depth: 0.16, frame: WHITE, sill: WHITE }), window(b, f, d, 0, 1.15, z2 - 1.55, z2 - 0.8, { lights: 3, bars: 2, depth: 0.16, frame: WHITE, sill: null })]), WHITE);
    b.with({ color: WHITE, mat: MAT.plain }, () => b.column(g, 0, d + 0.24, z1 + 0.05, z2, 0.27, 10, WHITE));
  }
  plain(b, () => b.lathe(x, 0, [[r - 0.2, z2], [r + 0.42, z2], [r + 0.42, z2 + 0.3], [r + 0.48, z2 + 0.32], [r + 0.4, z2 + 0.42], [r + 0.4, z3 - 0.65], [r + 0.52, z3 - 0.55], [r + 0.58, z3 - 0.35], [eave - 0.12, z3 - 0.28], [eave, z3 - 0.05], [eave, z3], [eave - 0.3, z3 + 0.05]], n), WHITE);
  plain(b, () => { for (let i = 0; i < 28; i++) { const f = face(90 + i * 360 / 28, x, 0); b.extrude(f, [[-0.12, z3], [0.12, z3], [0.16, z3 + 0.2], [0, z3 + 0.38], [-0.16, z3 + 0.2]], eave - 0.2, eave - 0.1); } for (let i = 0; i < 16; i++) b.box(face(90 + i * 22.5, x, 0), -0.24, 0.24, r + 0.38, r + 0.45, z2 + 0.55, z3 - 0.8, { bottom: true }); }, WHITE);
  const t = z3 + 1.75, e = eave - 0.3; b.with({ color: COPPER, mat: MAT.copper }, () => b.lathe(x, 0, [[e, z3 + 0.03], [e * 0.86, z3 + 0.22], [e * 0.72, z3 + 0.6], [e * 0.55, z3 + 1.12], [e * 0.36, z3 + 1.5], [e * 0.15, t]], 16));
  plain(b, () => b.lathe(x, 0, [[0.5, t - 0.1], [0.5, t + 0.15], [0.3, t + 0.25], [0.26, t + 0.6], [0.42, t + 0.7], [0.42, t + 0.85], [0.24, t + 0.95], [0.3, t + 1.35], [0.5, t + 1.6], [0.001, t + 1.75]], 12), WHITE);
  b.with({ color: [176, 142, 70], mat: MAT.metal }, () => { b.lathe(x, 0, [[0.04, t + 1.6], [0.04, t + 3.1]], 6); b.beam([x - 0.8, 0, t + 2.6], [x + 0.8, 0, t + 2.6], 0.05, 0.1, [0, 0, 1]); for (const s of [1, -1]) { const q: P3[] = [[x - 0.8, 0, t + 2.4], [x - 0.3, 0, t + 2.65], [x - 0.8, 0, t + 2.9]]; b.poly(s > 0 ? q : q.reverse()); } });
}

export const EXCHANGE_NEAR: NearModel = {
  id: 'merchants-exchange-near', place: spec.place as NearModel['place'], square: [-24, -18, 28, 18], roofs: 'merchants-exchange', reach: 32, height: 36, stands: spec.stands as [number, number], near: 1800, make: 2800,
  steps: b => [
    () => wall(b, face(0), H, XW, XE, BAYS), () => wall(b, face(180), H, -XE, -XW, BAYS.map(x => -x)), () => west(b), () => round(b), () => east(b), () => courses(b), () => roof(b), () => lantern(b),
  ],
  boxes: () => [[XW + PD + 0.4, -H + 0.5, XE - 0.4, H - 0.5, EAVE - 0.3], [XW + 0.4, -H + 0.5, XE - 0.4, H - 0.5, EAVE - 0.3, CAP + 0.3], [FX0, -FY, FX1, FY, ZF - 0.3], ...[-7, -3.5, 3.5, 7].map(a => [CX, Math.min(0, a), CX + Math.sqrt(RW * RW - a * a) - 0.5, Math.max(0, a), F - 0.2]), [CX, -5.6, CX + 5.6, 5.6, EAVE - 0.3], [CX - 1, -7.2, CX + 7.2, 7.2, EAVE - 0.2, CAP + 0.4], [L[0] - 2.6, -2.6, L[0] + 2.6, 2.6, L[4]], [L[0] - 1.8, -1.8, L[0] + 1.8, 1.8, L[7] + 0.8]],
};
