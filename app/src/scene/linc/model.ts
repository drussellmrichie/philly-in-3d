/**
 * Lincoln Financial Field in detail (detail/near.ts), in place of its bands of roof height: its measured bowl, decks, wings,
 * and outer buildings (linc.json, from the City's 2025 LiDAR), dressed from its sources and photographs
 * (docs/design/landmarks.md, "Stadiums in detail"). The dressing is illustrative.
 */
import spec from './linc.json';
import { at, face, MAT, type Builder, type Face, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { STADIUM_SHADER } from '../stadiums/seat_shader';
import { bar, block, board, CONCRETE, DARK, deck, floors, gridiron, lawn, mast, PALE, sign, slab, STEEL, strip, letters, type Plan } from '../stadiums/kit';

const plan = spec as unknown as Plan & { wings: { side: number; inner: number[][]; ridge: number[][]; outer: number[][]; chord: number[][] }[] };
const D = (n: string) => plan.decks.find(d => d.name === n)!, M = (n: string) => plan.masses.find(m => m.name === n)!;
// Colours by eye from photographs (# heuristic): midnight green seats, the club level's grey-brown ones, dark metal panels
const GREEN: RGB = [44, 80, 82], CLUB: RGB = [112, 105, 101], PANEL: RGB = [112, 119, 124], BRICK: RGB = [150, 84, 62], WHITE: RGB = [228, 231, 231], PAD: RGB = [28, 74, 72], SOLAR: RGB = [52, 57, 68], GREY: RGB = [128, 133, 137], END: RGB = [16, 78, 80];
/** Under the stands' open ends: grey metal panels, as photographs from the air show them. */
const END_WALL = { color: PANEL, mat: MAT.iron };
const NIGHT: RGB = [16, 62, 62], SCREEN: RGB = [70, 80, 86];

/** A wall of dark panels in square bays, each with its crossed braces, as on the side to the expressway. */
function braced(b: Builder, f: Face, s0: number, s1: number, z0: number, z1: number): void {
  b.with({ color: PANEL, mat: MAT.iron, ledge: [0, 0] }, () => b.rect(f, s0, s1, 0.1, z0, z1));
  const n = Math.max(1, Math.round((s1 - s0) / 9)), r = Math.max(1, Math.round((z1 - z0) / 9)), w = (s1 - s0) / n, h = (z1 - z0) / r;
  b.with({ color: STEEL, mat: MAT.plain, ledge: [0, 0] }, () => {
    for (let i = 0; i <= n; i++) b.box(f, s0 + i * w - 0.3, s0 + i * w + 0.3, 0.1, 0.7, z0, z1);
    for (let j = 0; j <= r; j++) b.box(f, s0, s1, 0.1, 0.6, z0 + j * h - 0.3, z0 + j * h + 0.3, { bottom: true });
    for (let i = 0; i < n; i++) for (let j = 0; j < r; j++) for (const e of [0, 1]) bar(b, at(f, s0 + (i + e) * w, 0.35, z0 + j * h), at(f, s0 + (i + 1 - e) * w, 0.35, z0 + (j + 1) * h), 0.4);
  });
}
/** A long side's outer wall: tall brick piers, and floors of glass between them over an open ground storey. */
function piers(b: Builder, f: Face, l: number, z1: number): void {
  floors(b, f, l, 0.6, z1, 7.4, { slab: PANEL, post: STEEL, every: 7, deep: 1.6 });
  b.with({ color: [255, 0, 0], ledge: [0, 0] }, () => { for (let z = 9.4; z + 5.8 < z1; z += 7.4) b.with({ mat: MAT.glass, color: [120, 92, 0] }, () => { const n = Math.max(1, Math.round(l / 3.5)); for (let i = 0; i < n; i++) { const a = i * l / n, e = (i + 1) * l / n, c = (a + e) / 2; b.poly([at(f, a, -0.6, z), at(f, e, -0.6, z), at(f, e, -0.6, z + 5.75), at(f, a, -0.6, z + 5.75)], [[a - c, 0], [e - c, 0], [e - c, 5.75], [a - c, 5.75]]); } }); });
  b.with({ color: BRICK, mat: MAT.brick }, () => { const k = Math.max(1, Math.round(l / 14)); for (let i = 0; i <= k; i++) { const s = Math.max(1, Math.min(l - 1, i * l / k)); b.box(f, s - 1, s + 1, 0, 0.9, -2, z1 - 3.5); } });
  b.with({ color: PANEL, mat: MAT.iron }, () => b.rect(f, 0, l, 0.12, z1 - 3, z1));
}
const T = [0, 1, 2, 3], on = (line: number[][], t: number): P3 => { const i = Math.min(line.length - 2, Math.floor(t)), k = t - i, a = line[i], e = line[i + 1]; return [a[0] + (e[0] - a[0]) * k, a[1] + (e[1] - a[1]) * k, a[2] + (e[2] - a[2]) * k]; };
const mid = (a: P3, e: P3, k: number, dz = 0): P3 => [a[0] + (e[0] - a[0]) * k, a[1] + (e[1] - a[1]) * k, a[2] + (e[2] - a[2]) * k + dz];

/** A wing over a long side: its two leaves, the dark cells on its ends, the name along its middle, and its trusses. */
function wing(b: Builder, w: (typeof plan.wings)[number]): void {
  b.with({ color: WHITE, mat: MAT.plain, ledge: [0, 0] }, () => { slab(b, w.inner, w.ridge, 0.9, [176, 180, 181]); slab(b, w.ridge.map(p => [p[0], p[1], p[2] - 1.6]), w.outer, 0.6, [150, 155, 157]); });
  const patch = (t0: number, t1: number, k0: number, k1: number, k2: number, k3: number, color: RGB, dz: number) => b.with({ color, mat: MAT.plain, ledge: [0, 0] }, () => {
    const q = [mid(on(w.inner, t0), on(w.ridge, t0), k0, dz), mid(on(w.inner, t1), on(w.ridge, t1), k2, dz), mid(on(w.inner, t1), on(w.ridge, t1), k3, dz), mid(on(w.inner, t0), on(w.ridge, t0), k1, dz)];
    b.poly(q.reverse());
  });
  patch(1.02, 1.98, 0.02, 0.98, 0.02, 0.98, GREY, 0.15);
  for (const [a, e] of [[0.12, 0.95], [2.88, 2.05]]) for (let i = 0; i < 12; i++) { const t0 = a + (e - a) * i / 12, t1 = a + (e - a) * (i + 0.93) / 12; patch(Math.min(t0, t1), Math.max(t0, t1), 0.24, 0.80, 0.24, 0.80, SOLAR, 0.15); }
  const c = mid(on(w.inner, 1.5), on(w.ridge, 1.5), 0.5, 0.35);
  b.with({ color: [245, 246, 246], mat: MAT.plain, ledge: [0, 0] }, () => letters(b, 'LINCOLN FINANCIAL FIELD', c, [0, w.side, 0], [-w.side, 0, 0], 66, 6));
  b.with({ color: STEEL, mat: MAT.plain, ledge: [0, 0] }, () => {
    const n = 21;
    for (let i = 0; i < n; i++) {
      const t = 0.1 + 2.8 * i / (n - 1), I = on(w.inner, t), R = on(w.ridge, t), O = on(w.outer, t), C = on(w.chord, t), B: P3 = [O[0] - w.side * 0.6, O[1], 30], in2 = mid(I, R, 0.35, 0.3);
      bar(b, C, in2, 0.42); bar(b, C, [O[0], O[1], O[2]], 0.35);
      const deep = Math.min(1, Math.min(t, 3 - t) / 0.45);   // near the tips the wing overhangs with nothing under it
      if (deep > 0.95) { bar(b, B, C, 0.6); bar(b, [R[0] - w.side * 4, R[1], 39.5], [O[0], O[1], O[2] - 0.6], 0.5); bar(b, B, [R[0], R[1], R[2] - 0.9], 0.45); }
    }
    for (const i of T.slice(0, 3)) bar(b, w.chord[i] as P3, w.chord[i + 1] as P3, 0.5);
    for (const e of [0, 3]) { bar(b, w.chord[e] as P3, w.ridge[e] as P3, 0.4); bar(b, w.chord[e] as P3, w.inner[e] as P3, 0.4); }
  });
}
/** Dark glass under a deck's front: the suites and clubs there. */
function suites(b: Builder, name: string, z0: number, z1: number): void {
  const f = D(name).front;
  b.with({ color: [58, 70, 78], mat: MAT.metal, ledge: [0, 0], ao: 0.6 }, () => { for (let i = 0; i + 1 < f.length; i++) { const a = [f[i][0], f[i][1], z1], c = [f[i + 1][0], f[i + 1][1], z1], k = D(name).back[i], way = (c[0] - a[0]) * (k[1] - a[1]) - (c[1] - a[1]) * (k[0] - a[0]) > 0 ? 1 : -1; strip(b, a, c, z0, 0, way, -0.12); } });
}
/** A ramp or stair building: open floors on every side. */
const open = (b: Builder, name: string, storey = 4.6) => b.with({ color: CONCRETE, mat: MAT.plain }, () => block(b, M(name), { z0: 0, wall: (f, l) => floors(b, f, l, 0, M(name).z, storey, { every: 8 }) }));
const metal = (b: Builder, name: string, color: RGB = GREY) => b.with({ color, mat: MAT.iron }, () => block(b, M(name), { roof: PALE }));

export const LINC_NEAR: NearModel = {
  id: 'lincoln-financial-field', place: spec.place, square: [-136, -132, 140, 136], reach: 150, height: 62, near: 4200, make: 6500, stands: [0, 0], clear: 1, over: 0.5, extra: STADIUM_SHADER,
  sunk: true, spare: [[116, -80, 150, -24]],
  boxes: () => [
    // the wings, in three lengths each, clear of the ground
    [92.5, -36, 109, 36, 52, 49], [90, 38, 104, 72, 51.5, 49], [86, 74, 94, 108, 51, 49], [90, -74, 105, -38, 51.5, 49], [82, -112, 95, -76, 51, 49],
    [-104, -36, -86.5, 38, 52, 49], [-98, 40, -83, 76, 51.5, 49], [-87, 78, -75, 110, 51, 49], [-99, -74, -85, -38, 51.5, 49], [-90, -110, -79, -76, 51, 49],
    [90, -34, 111, 32, 29], [-103, -36, -88, 36, 29], [-42, -128, 44, -119, 30], [-40, -121, 42, -117, 38], [-19, 111, 40, 124, 27.5],
    [113.5, -16, 121, 1, 38], [119, 5, 128, 18, 33.5], [-114, 38, -104, 49, 38], [-112, 51, -102, 89, 28], [-115, -50, -105, -35, 38], [-116, -64, -103, -51, 33.5], [-84, -127, -45, -117, 27], [-32, 112, -25, 120, 32],
  ],
  steps: b => [
    () => {
      lawn(b, D('lower').front, 0, [92, 128, 66]);
      gridiron(b, 3, -0.5, 0.16, END, ['EAGLES', 'EAGLES']);
    },
    () => deck(b, D('lower'), { seat: GREEN, foot: -1, wall: PAD, rail: 0.5, rim: 0.6, shade: 0.2, sect: 12 }),
    () => {
      deck(b, D('club-east'), { seat: CLUB, foot: 7, wall: PALE, shade: 0.45, gang: [0.3, 2], ends: 7, endWall: END_WALL }); deck(b, D('club-west'), { seat: CLUB, foot: 7, wall: PALE, shade: 0.45, gang: [0.3, 2], ends: 7, endWall: END_WALL });
      deck(b, D('club-south'), { seat: GREEN, foot: 8, wall: DARK, shade: 0.3, ends: 8 }); deck(b, D('corner-south'), { seat: CLUB, foot: 7, wall: PALE, ends: 7 });
    },
    () => {
      const o = { seat: GREEN, foot: 20, wall: PALE, shade: 0.25, gang: [0.32, 1] as [number, number], ends: 7, endWall: END_WALL, behind: 30, behindMat: MAT.iron, behindColor: [104, 111, 116] as const };
      deck(b, D('upper-east'), o); deck(b, D('upper-west'), o); deck(b, D('upper-south'), { ...o, shade: 0.05 }); deck(b, D('upper-north'), { ...o, foot: 7, shade: 0.05, behind: 20 });
      suites(b, 'upper-east', 23.6, 27.2); suites(b, 'upper-west', 23.2, 27.2); suites(b, 'upper-south', 23, 27.2);
    },
    () => {
      board(b, face(0), -19, 39.5, -92.3, 10.8, 19.0, [[0, 0.18, SCREEN], [0.185, 0.815, NIGHT], [0.82, 1, SCREEN]], 'EAGLES');
      board(b, face(180), -13.6, 35.2, -98.8, 10.6, 18.8, [[0, 0.18, SCREEN], [0.185, 0.815, NIGHT], [0.82, 1, SCREEN]], 'EAGLES');
      for (const x of [-17, -5, 7, 19, 31, 43]) mast(b, face(0), x, -116.6, 40, 45, 3, 1.5);
      for (const x of [-36, -24, -12, 0, 12, 24, 36]) mast(b, face(180), -x, -121.4, 43, 48, 3, 1.5);
    },
    () => {
      b.with({ color: PALE, mat: MAT.plain }, () => { for (const n of ['plinth', 'plinth-south', 'plinth-west', 'steps-west']) block(b, M(n), { lip: 0.9 }); });
      for (const [n, e] of [['concourse-east', 1], ['concourse-west', -1]] as const) b.with({ color: PANEL }, () => block(b, M(n), { wall: (f, l) => { if (f.dx * e > 0.3 && l > 20) piers(b, f, l, M(n).z); else b.rect(f, 0, l, 0, 0, M(n).z); } }));
      for (const n of ['concourse-south', 'concourse-southeast']) b.with({ color: PANEL, mat: MAT.iron }, () => block(b, M(n), { wall: (f, l) => {
        const z = M(n).z;
        if (f.dy > -0.3 || l < 20) { b.rect(f, 0, l, 0, 0, z); return; }
        if (n === 'concourse-southeast') { braced(b, f, 0, l, 1, 30); b.rect(f, 0, l, 0.1, 30, z); b.with({ color: WHITE, mat: MAT.plain, ledge: [0, 0] }, () => { sign(b, 'HOME OF THE', f, l * 0.5, 0.3, 32.9, 14, 0.9); sign(b, 'PHILADELPHIA EAGLES', f, l * 0.5, 0.3, 31.4, 30, 1.7); }); return; }
        braced(b, f, l * 0.30, l * 0.62, 1, 28); for (const [a, e] of [[0, 0.3], [0.62, 1]]) floors(b, { ...f, ox: f.ox + f.sx * l * a, oy: f.oy + f.sy * l * a }, l * (e - a), 0, 28, 5.6, { slab: PANEL, every: 7 });
        b.rect(f, 0, l, 0.1, 28, z); b.with({ color: WHITE, mat: MAT.plain, ledge: [0, 0] }, () => sign(b, 'LINCOLN FINANCIAL FIELD', f, l * 0.46, 0.3, 30.2, 44, 2.2));
      } }));
    },
    () => {
      for (const n of ['ramp-southwest', 'ramp-northeast', 'ramp-west']) open(b, n);
      for (const n of ['building-north', 'building-northeast', 'room-west', 'room-west-2', 'room-east', 'booth-south']) metal(b, n, PANEL);
      for (const n of ['tower-west-1', 'tower-west-2', 'tower-west-3', 'tower-east-1', 'tower-east-2']) metal(b, n);
      for (const n of ['terrace-northeast', 'terrace-southwest', 'pavilion-northeast']) metal(b, n, n.startsWith('pav') ? WHITE : PALE);
      b.with({ color: PALE, mat: MAT.plain }, () => { block(b, M('drum'), { z0: 5, wall: (f, l) => floors(b, f, l, 7, 24, 4.2, { every: 4 }) }); });
      b.with({ color: PANEL, mat: MAT.iron }, () => block(b, M('garden-northwest'), { roof: [104, 134, 76], roofMat: MAT.turf }));
      open(b, 'tower-north', 5.4);
      // the lattice mast over the north-west corner's tower
      b.with({ color: STEEL, mat: MAT.plain, ledge: [0, 0] }, () => { const q = [[-32, 112], [-25.5, 112], [-25.5, 120], [-32, 120]]; q.forEach((p, i) => { const r = q[(i + 1) % 4]; bar(b, [p[0], p[1], 32.9], [p[0], p[1], 43], 0.5); for (const z of [38, 43]) bar(b, [p[0], p[1], z], [r[0], r[1], z], 0.35); bar(b, [p[0], p[1], 33], [r[0], r[1], 38], 0.3); bar(b, [p[0], p[1], 38], [r[0], r[1], 43], 0.3); }); });
    },
    () => plan.wings.forEach(w => wing(b, w)),
  ],
};
