/**
 * The Second Bank of the United States in detail (detail/near.ts): a marble temple with a porch of eight fluted Doric columns
 * on each street, its triglyphed entablature carried all round, and a low copper roof between the two gables. The plan, the
 * floors, the eaves, the ridge, and the terraces are the City's 2025 LiDAR (second_bank.json); the columns, the openings, and
 * the entablature are read from photographs scaled to them (docs/design/landmarks.md, "Landmarks in detail").
 */
import spec from './second_bank.json';
import { at, face, MAT, type Builder, type Face, type Opening, type P2, type RGB } from '../detail/build';
import { seamed, window } from '../detail/brick_parts';
import type { NearModel } from '../detail/near';
import { cornice, mass, plate, sides } from '../detail/order';

const { eaves: [HE, LE], ridge: [ZE, ZR], floor: F, terrace: [TX, TY, TZ], steps: [Y0, Y1], stacks: ST } = spec;
const X = HE - 0.78, Y = LE - 0.68, W = Y - 4.35, CAP = 11.25, A1 = 12.1, FR = 13.4;   // the entablature's face, the porch's wall, and the heights over it
const MARBLE: RGB = [206, 199, 184], BASE: RGB = [186, 182, 172], PAVE: RGB = [168, 168, 162], COPPER: RGB = [148, 139, 126], DOOR: RGB = [104, 38, 36], FRAME: RGB = [226, 222, 210];
const PITCH = 3.63, AXES = [-3.32, -2.5, -1.5, -0.5, 0.5, 1.5, 2.5, 3.32].map(i => i * PITCH);
const stone = (b: Builder, g: () => void, color = MARBLE) => b.with({ color, mat: MAT.ashlar }, g), plain = (b: Builder, g: () => void, color = MARBLE) => b.with({ color, mat: MAT.plain }, g);

/** A fluted Greek Doric column with no base: the shaft, the swelling cushion, and the square slab. */
function doric(b: Builder, f: Face, s: number, d: number): void {
  const [x, y] = at(f, s, d, 0), r = 0.69, h = CAP - F;
  b.with({ color: MARBLE, mat: MAT.flute }, () => b.lathe(x, y, [[r, F], [r * 0.975, F + h * 0.35], [r * 0.8, CAP - 0.88]], 20));
  plain(b, () => { b.lathe(x, y, [[r * 0.8, CAP - 0.88], [r * 0.84, CAP - 0.74], [r * 1.1, CAP - 0.42], [r * 1.12, CAP - 0.3]], 20); b.box(f, s - 0.79, s + 0.79, d - 0.79, d + 0.79, CAP - 0.3, CAP, { back: true, bottom: true }); });
}
/** A moulded frame round a blind or glazed place in the porch's wall. */
function framed(b: Builder, f: Face, d: number, c: number, w: number, z0: number, z1: number, fill: 'blind' | 'door' | 'sash', sill: boolean): void {
  const t = 0.26, l = c - w / 2, r = c + w / 2;
  plain(b, () => { b.band(f, sill ? [[l, z0], [l, z1], [r, z1], [r, z0], [l, z0]] : [[l, z0], [l, z1], [r, z1], [r, z0]], sill ? [[l - t, z0 - t], [l - t, z1 + t], [r + t, z1 + t], [r + t, z0 - t], [l - t, z0 - t]] : [[l - t, z0], [l - t, z1 + t], [r + t, z1 + t], [r + t, z0]], d, d + 0.13); if (!sill) b.box(f, l - t - 0.08, r + t + 0.08, d, d + 0.2, z1 + t, z1 + t + 0.14, { bottom: true }); });
  if (fill === 'sash') { b.with({ color: [0, 0, 100], mat: MAT.pane }, () => b.poly([at(f, l, d + 0.02, z0), at(f, r, d + 0.02, z0), at(f, r, d + 0.02, z1), at(f, l, d + 0.02, z1)], [[0, 0], [5, 0], [5, 2.999], [0, 2.999]])); return; }
  b.with({ color: fill === 'door' ? DOOR : MARBLE, mat: MAT.plain, ao: 0.82 }, () => b.rect(f, l, r, d + 0.02, z0, z1));
  if (fill === 'door') b.with({ color: [70, 26, 26], mat: MAT.plain }, () => b.box(f, c - 0.02, c + 0.02, d + 0.02, d + 0.04, z0, z1));
  else if (sill) plain(b, () => b.band(f, [[l + 0.34, z0 + 0.3], [l + 0.34, z1 - 0.3], [r - 0.34, z1 - 0.3], [r - 0.34, z0 + 0.3], [l + 0.34, z0 + 0.3]], [[l + 0.24, z0 + 0.2], [l + 0.24, z1 - 0.2], [r - 0.24, z1 - 0.2], [r - 0.24, z0 + 0.2], [l + 0.24, z0 + 0.2]], d, d + 0.08));
}
/** A front: the wall behind, eight columns, the gable, and the flight of steps between its two blocks. */
function porch(b: Builder, deg: number): void {
  const f = face(deg), south = deg === 0, wx = X - 0.55;
  b.with({ ao: 0.86 }, () => stone(b, () => b.rect(f, -wx, wx, W, F, A1)));
  for (const i of [-2, -1, 0, 1, 2]) {
    const c = i * PITCH;
    if (south || i % 2 === 0) { framed(b, f, W, c, i === 0 ? 1.75 : 1.7, F, F + 3.2, i === 0 ? 'door' : south && i % 2 ? 'sash' : 'blind', false); framed(b, f, W, c, 1.7, 8.75, 10.35, 'blind', true); }
  }
  stone(b, () => { for (const s of [-1, 1]) { b.box(f, s * (wx - 0.62) - 0.68, s * (wx - 0.62) + 0.68, W, W + 0.16, F, CAP - 0.35); b.box(f, s * (wx - 0.62) - 0.78, s * (wx - 0.62) + 0.78, W, W + 0.28, CAP - 0.35, CAP, { bottom: true }); } });
  for (const s of AXES) doric(b, f, s, Y - 0.72);
  // the beam's back and underside, and the ceiling behind it
  b.with({ ao: 0.6 }, () => plain(b, () => { const y = Y - 1.4; b.poly([at(f, X, y, CAP), at(f, -X, y, CAP), at(f, -X, y, A1), at(f, X, y, A1)]); b.poly([at(f, -X, y, CAP), at(f, X, y, CAP), at(f, X, Y, CAP), at(f, -X, Y, CAP)]); b.poly([at(f, -X, W, A1), at(f, X, W, A1), at(f, X, y, A1), at(f, -X, y, A1)]); }));
  // the gable: a plain field under a raking cornice
  const slope = (ZR - ZE) / HE, top = (s: number) => ZR - Math.abs(s) * slope;
  stone(b, () => b.extrude(f, [[-X, ZE - 0.05], [X, ZE - 0.05], [X, top(X) - 0.3], [0, ZR - 0.3], [-X, top(X) - 0.3]], Y - 0.35, Y - 0.05));
  plain(b, () => {
    b.band(f, [[-HE + 0.9, ZE - 0.02], [0, ZR - 0.6], [HE - 0.9, ZE - 0.02]], [[-HE, ZE - 0.04], [0, ZR - 0.04], [HE, ZE - 0.04]], Y - 0.1, LE - 0.12);
    b.band(f, [[-HE, ZE - 0.3], [0, ZR - 0.3], [HE, ZE - 0.3]], [[-HE, ZE], [0, ZR], [HE, ZE]], LE - 0.12, LE);
  });
  // the steps and the blocks at their ends
  const n = 11, rise = (F - TZ) / n, run = (Y1 - Y0) / n;
  b.with({ color: PAVE, mat: MAT.plain }, () => { for (let i = 0; i < n; i++) b.box(f, -11.1, 11.1, Y0 - 0.3, Y1 - i * run, TZ + i * rise, TZ + (i + 1) * rise); });
  stone(b, () => { b.rect(f, -X, -11.1, Y0, TZ, F); b.rect(f, 11.1, X, Y0, TZ, F); for (const s of [-1, 1]) { b.box(f, s * 12.15 - 1.05, s * 12.15 + 1.05, Y0 - 0.4, Y1 - 0.25, TZ, F - 0.12); b.box(f, s * 12.15 - 1.12, s * 12.15 + 1.12, Y0 - 0.4, Y1 - 0.18, F - 0.12, F + 0.12, { bottom: true }); } }, BASE);
  plain(b, () => plate(b, -X, Math.min(f.dy * W, f.dy * (Y0 + 0.05)), X, Math.max(f.dy * W, f.dy * (Y0 + 0.05)), F), PAVE);
}
/** A long side: the basement, two rows of windows either side of a great double window under a fan, and the courses. */
function flank(b: Builder, deg: number): void {
  const f = face(deg), d = X - 0.55, lo: Opening[] = [], hi: Opening[] = [], cellar: Opening[] = [], opts = { lights: 2, bars: 2, depth: 0.3, frame: FRAME, sill: BASE };
  for (const s of [-1, 1]) {
    for (const c of [8.0, 12.1, 16.2]) { lo.push(window(b, f, d, s * c, 1.3, 4.3, 6.9, opts)); hi.push(window(b, f, d, s * c, 1.3, 8.6, 11.0, opts)); cellar.push({ c: s * c, w: 1.2, z0: 1.75, z1: 2.55, depth: 0.25, fill: 'dark' }); }
    lo.push(window(b, f, d, s * 3.5, 1.2, 4.3, 6.9, opts)); hi.push({ c: s * 3.5, w: 1.2, z0: 9.4, z1: 11.0, depth: 0.12, fill: 'open' }); cellar.push({ c: s * 3.5, w: 0.5, z0: 1.75, z1: 2.55, depth: 0.25, fill: 'dark' });
    b.with({ color: BASE, mat: MAT.plain, ao: 0.8 }, () => b.rect(f, s * 3.5 - 0.6, s * 3.5 + 0.6, d - 0.12, 9.4, 11.0));
  }
  lo.push(window(b, f, d, 0, 2.7, 4.3, 7.8, { ...opts, lights: 6, bars: 6 })); cellar.push({ c: 0, w: 1.3, z0: 1.75, z1: 2.55, depth: 0.25, fill: 'dark' });
  const fan = window(b, f, d, 0, 2.5, 9.5, 9.55, { rise: 1.25, lights: 5, bars: 2, depth: 0.25, frame: FRAME, sill: null }); hi.push(fan);
  plain(b, () => { b.box(f, -0.13, 0.13, d - 0.3, d - 0.1, 4.3, 7.8); b.box(f, -1.35, 1.35, d - 0.3, d - 0.12, 6.75, 6.93, { bottom: true }); for (let k = 1; k < 6; k++) { const a = k * Math.PI / 6; b.beam(at(f, 0, d - 0.24, 9.55), at(f, 1.2 * Math.cos(a), d - 0.24, 9.55 + 1.2 * Math.sin(a)), 0.05, 0.05, [f.dx, f.dy, 0]); } }, FRAME);
  stone(b, () => { b.rect(f, -W, W, d + 0.1, 0, 1.7); b.wall(f, d + 0.1, -W, W, 1.7, 2.6, cellar); b.rect(f, -W, W, d + 0.1, 2.6, 3.75); }, BASE);
  stone(b, () => { b.poly([at(f, -W, d + 0.1, 3.75), at(f, W, d + 0.1, 3.75), at(f, W, d, 3.8), at(f, -W, d, 3.8)]); b.wall(f, d, -W, W, 3.75, 8.2, lo); b.wall(f, d, -W, W, 8.2, CAP, hi); });
  plain(b, () => { b.box(f, -1.35, 1.35, d, d + 0.06, 8.3, 9.0, { bottom: true }); }, BASE);
  b.with({ color: [74, 70, 66], mat: MAT.iron }, () => { for (const s of [-1, 1]) b.box(f, s * 5.9 - 0.07, s * 5.9 + 0.07, d, d + 0.14, TZ, CAP, { top: false }); });
  // the underside of the entablature where it stands over the wall
  b.with({ ao: 0.6 }, () => plain(b, () => b.poly([at(f, -W, d, CAP), at(f, W, d, CAP), at(f, W, X, CAP), at(f, -W, X, CAP)])));
}
/** The entablature all round: a plain beam, the frieze with its triglyphs over the porches, and the cornice. */
function order(b: Builder): void {
  const ring: P2[] = [[-X, -Y], [X, -Y], [X, Y], [-X, Y]];
  stone(b, () => { for (const { f, s0, s1, d } of sides(-X, -Y, X, Y)) { b.rect(f, s0, s1, d, CAP, A1); b.rect(f, s0, s1, d, A1, FR); } });
  plain(b, () => {
    b.sweep(ring, true, [[0, A1 - 0.13], [0.08, A1 - 0.13], [0.08, A1], [0, A1]]); b.sweep(ring, true, cornice(FR, ZE - FR - 0.14, 0.68));
    for (const deg of [0, 180]) { const f = face(deg); for (let i = -7; i <= 7; i++) { const s = Math.max(-X + 0.42, Math.min(X - 0.42, i * PITCH / 2)); for (const k of [-1, 0, 1]) b.box(f, s + k * 0.26 - 0.1, s + k * 0.26 + 0.1, Y, Y + 0.08, A1, FR - 0.14, { top: false }); b.box(f, s - 0.42, s + 0.42, Y, Y + 0.1, FR - 0.14, FR, { bottom: true }); b.box(f, s - 0.4, s + 0.4, Y, Y + 0.09, A1 - 0.24, A1 - 0.13, { bottom: true }); b.box(f, s - 0.42, s + 0.42, Y + 0.1, Y + 0.5, FR + 0.17, FR + 0.27, { bottom: true, top: false }); } }
  });
}
function roof(b: Builder): void {
  seamed(b, [HE, -LE, ZE], [HE, LE, ZE], [0, LE, ZR], [0, -LE, ZR], COPPER, 2.1); seamed(b, [-HE, LE, ZE], [-HE, -LE, ZE], [0, -LE, ZR], [0, LE, ZR], COPPER, 2.1);
  b.with({ color: COPPER, mat: MAT.copper }, () => { b.beam([0, -LE, ZR + 0.03], [0, LE, ZR + 0.03], 0.3, 0.12, [0, 0, 1]); for (const [x, y] of [[-4.2, -15], [-4.2, 15]]) mass(b, x - 0.75, y - 0.6, x + 0.75, y + 0.6, ZE + 1.6, ZE + 2.9); });
  stone(b, () => { for (const x of [-1, 1]) for (const y of ST) { const c = x * (HE - 1.35); mass(b, c - 0.45, y - 1.05, c + 0.45, y + 1.05, ZE, 16.2); mass(b, c - 0.55, y - 1.15, c + 0.55, y + 1.15, 16.2, 16.4, { bottom: true }); } });
}
/** The paved terrace all round, and the iron fence on Library Street. */
function ground(b: Builder): void {
  stone(b, () => { mass(b, -TX, -TY, TX, TY, -2, TZ - 0.16, { top: false }); mass(b, -TX - 0.06, -TY - 0.06, TX + 0.06, TY + 0.06, TZ - 0.16, TZ, { top: false, bottom: true }); }, BASE);
  plain(b, () => plate(b, -TX - 0.06, -TY - 0.06, TX + 0.06, TY + 0.06, TZ), PAVE);
  b.with({ color: [44, 44, 46], mat: MAT.iron }, () => {
    const f = face(0), d = TY - 0.2;
    for (const [a, c] of [[-TX, -1.3], [1.3, TX]]) { for (const z of [0.12, 1.0]) b.box(f, a, c, d - 0.03, d + 0.03, TZ + z, TZ + z + 0.05, { back: true, bottom: true }); const n = Math.round((c - a) / 0.42); for (let i = 0; i <= n; i++) { const s = a + (c - a) * i / n, w = i % 4 ? 0.018 : 0.04; b.box(f, s - w, s + w, d - w, d + w, TZ, TZ + (i % 4 ? 1.12 : 1.25), { back: true }); } }
  });
}

export const SECOND_BANK_NEAR: NearModel = {
  id: 'second-bank-near', place: spec.place as NearModel['place'], square: [-20, -34, 20, 34], roofs: 'second-bank', reach: 38, height: 18, stands: spec.stands as [number, number], near: 1800, make: 2800,
  steps: b => [() => porch(b, 180), () => porch(b, 0), () => flank(b, 90), () => flank(b, 270), () => order(b), () => roof(b), () => ground(b)],
  boxes: () => [[-X + 0.8, -W + 0.3, X - 0.8, W - 0.3, ZE - 0.3], [-X + 4, -Y + 0.5, X - 4, Y - 0.5, ZE + 1.6, CAP + 0.6], [-X + 0.4, -Y + 0.4, X - 0.4, Y - 0.4, ZE - 0.4, CAP + 0.6], [-12.9, W, 12.9, Y0 - 0.4, F - 0.3], [-12.9, -Y0 + 0.4, 12.9, -W, F - 0.3]],
};
