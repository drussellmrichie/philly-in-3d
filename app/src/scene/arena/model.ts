/**
 * The arena in South Philadelphia (Xfinity Mobile Arena) in detail (detail/near.ts), in place of its blocks: its white
 * drum under a curved roof, the four brown corner blocks, and the lower halls round them, on the plan and heights of
 * arena.json (the City's 2025 roof grid and aerial; docs/design/landmarks.md, "Stadiums in detail"). The dressing is
 * illustrative.
 */
import spec from './arena.json';
import { MAT, type Builder, type Face, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { run } from '../detail/order';
import { STADIUM_SHADER } from '../stadiums/seat_shader';
import { block, board, ccw, DARK, pane, type Plan } from '../stadiums/kit';

const plan = spec as unknown as Plan & {
  roof: { middle: number[]; a: number; b: number; turn: number; n: number; z: number; fall: number }; arch: { x: number[]; line: number[][] }; drum: { at: number[]; r: number; z: number };
};
const M = (n: string) => plan.masses.find(m => m.name === n)!;
// Colours by eye from photographs (# heuristic)
const WHITE: RGB = [222, 224, 222], ROOF: RGB = [236, 237, 234], BROWN: RGB = [128, 108, 94], GRAY: RGB = [178, 180, 178], GRAVEL: RGB = [150, 142, 128], JOINT: RGB = [178, 182, 182];
const FOOT = -3, DOCK = -14;   // the walls run down past the lowest ground drawn beside them; the loading dock on the north is dug
const { middle: [mx, my], a: A, b: B, turn, n: N, z: Z, fall } = plan.roof;

/** The roof's outline drawn in by `d` metres, `k` points round it, each with its x on the roof's own axes. */
function oval(d: number, k = 96): { p: P2; x: number; y: number }[] {
  return Array.from({ length: k }, (_, i) => {
    const t = i / k * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t), x = (A - d) * Math.sign(c) * Math.abs(c) ** (2 / N), y = (B - d) * Math.sign(s) * Math.abs(s) ** (2 / N);
    return { p: [mx + x * Math.cos(turn) - y * Math.sin(turn), my + x * Math.sin(turn) + y * Math.cos(turn)], x, y };
  });
}
const top = (x: number): number => Z - fall * x * x;
/** The roof: a shallow barrel, a thick white rim that stands out past the wall, and the wall under it in panels. */
function drum(b: Builder): void {
  const rim = oval(0), k = rim.length, wall = oval(2.6);
  b.with({ color: ROOF, mat: MAT.plain, ledge: [0, 0] }, () => {
    // strips across the barrel, so that no triangle spans its curve
    const half = k / 2, R = (i: number): P3 => { const o = rim[(i + k) % k]; return [...o.p, top(o.x)]; };
    for (let i = 0; i < half; i++) {   // from the east side round to the west, each strip from the north rim to the south
      const u = R(i), v = R(i + 1), w = R(-i - 1), z = R(-i);
      const cuts = Math.max(1, Math.round(Math.abs(rim[i].y) / 24)), mid = (p: P3, r: P3, t: number): P3 => [p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t, p[2] + (r[2] - p[2]) * t];
      for (let j = 0; j < cuts; j++) { const f = [mid(u, z, j / cuts), mid(v, w, j / cuts), mid(v, w, (j + 1) / cuts), mid(u, z, (j + 1) / cuts)]; b.poly(i === 0 ? [f[0], f[1], f[2]] : i === half - 1 ? [f[0], f[1], f[3]] : f); }
    }
  });
  for (let i = 0; i < k; i++) {
    const p = rim[i], r = rim[(i + 1) % k], u = wall[i], v = wall[(i + 1) % k], zp = top(p.x), zr = top(r.x), t = 1.5;
    b.with({ color: WHITE, mat: MAT.plain, ledge: [0, 0] }, () => b.poly([[...p.p, zp - t], [...r.p, zr - t], [...r.p, zr], [...p.p, zp]]));
    b.with({ color: GRAY, mat: MAT.plain, ledge: [0, 0], ao: 0.7 }, () => b.poly([[...u.p, zp - t - 0.6], [...v.p, zr - t - 0.6], [...r.p, zr - t], [...p.p, zp - t]]));
    const { f, l } = run(u.p, v.p), z1 = Math.min(zp, zr) - t - 0.5;
    b.with({ color: WHITE, mat: MAT.plain }, () => b.poly([[...u.p, FOOT], [...v.p, FOOT], [...v.p, zr - t - 0.6], [...u.p, zp - t - 0.6]]));
    b.with({ color: JOINT, mat: MAT.plain, ledge: [0, 0] }, () => { for (let z = 8; z < z1; z += 3.6) b.rect(f, 0, l, 0.03, z, z + 0.14); if (i % 2 === 0) b.rect(f, 0, 0.14, 0.03, 8, z1); });
  }
}
/** The lower ring on the north side: a white band over a long curved window. */
function ring(b: Builder): void {
  const o = oval(-2.4, 144), i0 = 24, i1 = 62, z = 19.4, inn = oval(3, 144);
  for (let i = i0; i < i1; i++) {
    const p = o[i].p, q = o[i + 1].p, { f, l } = run(p, q);
    b.with({ color: BROWN, mat: MAT.brick }, () => b.rect(f, 0, l, 0, DOCK, 2.4));
    b.with({ color: WHITE, mat: MAT.plain }, () => { b.rect(f, 0, l, 0, 2.4, 3.6); b.rect(f, 0, l, 0, 10, z); });
    b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, 0, l, -0.2, 3.6, 10));
    for (let k = 0; k < 4; k++) pane(b, f, 0.05, l - 0.05, 0, 3.7 + k * 1.58, 5.15 + k * 1.58);
    b.with({ color: JOINT, mat: MAT.plain, ledge: [0, 0] }, () => { b.rect(f, 0, l, 0.03, 13, 13.14); b.rect(f, 0, l, 0.03, 16.2, 16.34); });
    b.with({ color: GRAY, mat: MAT.roof, ledge: [0, 0] }, () => b.poly([[...p, z], [...q, z], [...inn[i + 1].p, z], [...inn[i].p, z]]));
  }
}
/** A wall in bands: white courses with long windows between them. */
function bands(b: Builder, f: Face, l: number, z0: number, z1: number, storey = 4.2, glass = 2.2, wall: RGB = WHITE): void {
  b.with({ color: wall, mat: MAT.plain }, () => b.rect(f, 0, l, 0, z0, z1));
  if (l < 3) return;
  const n = Math.max(1, Math.floor((z1 - 1) / storey)), k = Math.max(1, Math.round((l - 1.2) / 3)), w = (l - 1.2) / k;
  for (let i = 0; i < n; i++) {
    const z = z1 - 1 - glass - i * storey; if (z < 0.4) break;
    b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, 0.6, l - 0.6, 0.02, z, z + glass));
    for (let j = 0; j < k; j++) pane(b, f, 0.6 + j * w + 0.08, 0.6 + (j + 1) * w - 0.08, 0.05, z + 0.08, z + glass - 0.08);
  }
}
/** A brown corner block: courses of large masonry in a grid of pale joints. */
function brown(b: Builder, f: Face, l: number, z0: number, z1: number): void {
  b.with({ color: BROWN, mat: MAT.brick }, () => b.rect(f, 0, l, 0, z0, z1));
  b.with({ color: [150, 132, 118], mat: MAT.plain, ledge: [0, 0] }, () => {
    for (let z = 5.2; z < z1 - 1; z += 4.4) b.rect(f, 0, l, 0.04, z, z + 0.22);
    const n = Math.max(1, Math.round(l / 6)); for (let i = 1; i < n; i++) b.rect(f, i * l / n - 0.11, i * l / n + 0.11, 0.04, 0, z1);
  });
}
const NAVY: RGB = [40, 52, 96], VIOLET: RGB = [92, 62, 150], ORANGE: RGB = [206, 92, 44];

export const ARENA_NEAR: NearModel = {
  id: 'arena', place: spec.place, square: [-96, -80, 82, 92], reach: 125, height: 39, near: 4200, make: 6500, stands: [0, 0], clear: 0.1, over: 0.5, extra: STADIUM_SHADER,
  sunk: true,
  boxes: () => [
    [-48, -40, 24, 60, 31.5], [-56, -26, 34, 44, 28.5], [-36, -56, 8, 72, 32.5], [-62, -10, 39, 24, 26],
    [-66.5, 30, -48, 67, 28], [8, 62, 27, 80, 28], [27, 40, 48, 74, 28], [24, -51.5, 48, -14, 28], [-66.5, -59, -44, -22, 28], [-46, -65.5, -7, -56, 28],
    [50.5, 55.5, 78, 86, 20], [54.5, 10, 71, 55.5, 12], [41, -10, 54.5, 56, 17], [-46.5, -76.5, 39, -60, 9.5], [-83.5, 22, -76, 44, 21], [-73, -44, -58, 30, 19], [-83, 58, -30, 82, 4.4],
  ],
  steps: b => [
    () => { drum(b); ring(b); },
    () => {
      for (const [n, z0] of [['block-northwest', DOCK], ['block-northeast', DOCK], ['block-southeast', FOOT], ['block-southwest', FOOT]] as const) b.with({ color: BROWN, mat: MAT.brick }, () => block(b, M(n), { z0, roof: [206, 206, 202], lip: 0.9, wall: (f, l) => brown(b, f, l, z0, M(n).z) }));
      b.with({ color: WHITE, mat: MAT.plain }, () => block(b, M('tower-north'), { z0: DOCK, roof: ROOF, wall: (f, l) => {
        b.rect(f, 0, l, 0, DOCK, 30); if (f.dy < 0.5) return;
        b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, l * 0.25, l * 0.75, 0.02, 3, 26));
        for (let z = 3; z < 25; z += 2.3) pane(b, f, l * 0.25 + 0.1, l * 0.75 - 0.1, 0.05, z + 0.08, z + 2.2);
      } }));
    },
    () => {
      const w = (n: string, z0 = FOOT, storey = 4.2, glass = 2.2, roof: RGB = GRAVEL) => b.with({ color: WHITE, mat: MAT.plain }, () => block(b, M(n), { z0, roof, lip: 0.6, wall: (f, l) => bands(b, f, l, z0, M(n).z, storey, glass) }));
      w('offices-north', DOCK, 5, 2.6); w('offices-east', FOOT, 5.4, 2.8); w('link-northeast', DOCK); w('link-southeast', FOOT, 4.2, 2.2, ROOF); w('link-southwest', FOOT, 4.2, 2.2, ROOF); w('link-northwest', FOOT, 4.6, 2.4, ROOF);
      w('hall-east', FOOT, 5, 2.8, GRAY); w('glass-west', FOOT, 4.4, 3.7, GRAY); w('front', FOOT, 4.4, 2, [214, 214, 210]); w('porch-southeast', FOOT, 5, 2.4, ROOF); w('stores-northwest', DOCK, 9, 1.4, ROOF); w('canopy-west', FOOT, 5, 3, GRAVEL); w('porch-west', FOOT, 5, 3, ROOF);
      for (const n of ['offices-roof', 'plant-west', 'skylight-east', 'canopy-east']) b.with({ color: n === 'offices-roof' || n === 'plant-west' ? GRAY : WHITE, mat: MAT.plain }, () => block(b, M(n), { z0: n === 'offices-roof' ? 19 : FOOT, roof: n === 'offices-roof' || n === 'plant-west' ? GRAY : ROOF }));
      b.with({ color: WHITE, mat: MAT.plain }, () => block(b, M('sign-wall'), { z0: FOOT, roof: ROOF, lip: 0.4 }));
    },
    () => {
      // the round lobby: three bands of windows
      const { at: [x, y], r, z } = plan.drum, c = Array.from({ length: 28 }, (_, i) => [x + r * Math.cos(i / 28 * 2 * Math.PI), y + r * Math.sin(i / 28 * 2 * Math.PI)]);
      b.with({ color: WHITE, mat: MAT.plain }, () => block(b, { name: 'drum', ring: c, z }, { z0: FOOT, roof: ROOF, lip: 0.3, wall: (f, l) => {
        b.rect(f, 0, l, 0, FOOT, z);
        for (const q of [0.4, 4, 7.6]) { b.with({ color: DARK, mat: MAT.plain, ledge: [0, 0] }, () => b.rect(f, 0, l, 0.02, q, q + 2)); pane(b, f, 0.06, l - 0.06, 0.05, q + 0.06, q + 1.94); }
      } }));
      // the hall on the east side under its arched roof
      const [x0, x1] = plan.arch.x, L = plan.arch.line;
      for (let i = 0; i + 1 < L.length; i++) {
        const [ya, za] = L[i], [yb, zb] = L[i + 1];
        b.with({ color: ROOF, mat: MAT.plain, ledge: [0, 0] }, () => { b.poly([[x0, yb, zb], [x1 + 0.6, yb, zb], [x1 + 0.6, ya, za], [x0, ya, za]]); b.poly([[x1 + 0.6, yb, zb - 1], [x1 + 0.6, ya, za - 1], [x1 + 0.6, ya, za], [x1 + 0.6, yb, zb]]); });
        b.with({ color: WHITE, mat: MAT.plain }, () => b.poly([[x1, yb, FOOT], [x1, ya, FOOT], [x1, ya, za - 0.5], [x1, yb, zb - 0.5]]));
      }
      const [ys, zs] = L[L.length - 1], [yn, zn] = L[0];
      b.with({ color: WHITE, mat: MAT.plain }, () => { b.poly([[x0, ys, FOOT], [x1, ys, FOOT], [x1, ys, zs], [x0, ys, zs]]); b.poly([[x1, yn, FOOT], [x0, yn, FOOT], [x0, yn, zn], [x1, yn, zn]]); });
    },
    () => {
      // the video boards: on the corner blocks toward the north-east and the south-west, and over the south front
      // # heuristic: their sizes and places on the walls, by eye from photographs; plain fields of colour, and the name
      const on = (n: string, i: (f: Face) => boolean, s0: number, s1: number, z0: number, z1: number, c: RGB, words?: string) => { const r = ccw(M(n).ring); r.forEach((p, k) => { const { f, l } = run(p, r[(k + 1) % r.length]); if (l > 15 && i(f)) board(b, f, s0 < 0 ? l + s0 : s0, s1 <= 0 ? l + s1 : s1, 0.1, z0, z1, [[0, 1, c]], words); }); };
      const south = (f: Face) => f.dy < -0.9, east = (f: Face) => f.dx > 0.9, west = (f: Face) => f.dx < -0.9;
      on('block-southwest', f => south(f), 24, -3, 13.5, 25.5, ORANGE); on('block-northeast', east, 4, 22, 14, 26, NAVY); on('sign-wall', west, 1.5, 20.5, 9, 18, VIOLET, 'ARENA');
      const { f, l } = run([-6, -65.9], [16, -61.5]); board(b, f, 0.5, l - 0.5, 0.6, 15, 24, [[0, 1, VIOLET]], 'ARENA');
    },
  ],
};
