/**
 * Four more towers of the skyline in detail, for the film (detail/film.ts): One and Two Commerce Square with the diamonds on
 * their crowns, Three Logan Square, and the G. Fred DiBona Jr. Building. Each is a stack of slabs whose plans and roofs are
 * measured (towers.json, from the City's 2025 LiDAR), as are the diamonds and the DiBona Building's gable; the stone's
 * colour, windows, notched parapets, and slits follow photographs in kind and are illustrative (docs/design/landmarks.md).
 */
import spec from './towers.json';
import { at, Builder, face, MAT, type P2, type P3, type RGB } from '../detail/build';
import type { NearModel } from '../detail/near';
import { mass, sides } from '../detail/order';
import { box, deck, pane, type Skin } from './model';

type Q = readonly number[];
const TAUPE: RGB = [150, 136, 126], ROSE: RGB = [158, 122, 112], PALE: RGB = [178, 172, 168], BLUE: RGB = [80, 106, 138], NIGHT: RGB = [52, 62, 78], SLIT: RGB = [40, 50, 66], EDGE: RGB = [150, 160, 170];
/** A block standing just inside the walls: for the shade, and for the ordinary building's own blocks. */
const inner = ([x0, y0, x1, y1, z]: Q): number[] => [x0 + 0.4, y0 + 0.4, x1 - 0.4, y1 - 0.4, z - 0.6];
/** Puts a corner of the ordinary building's blocks inside the nearest of the slabs that reach its height. */
const into = (slabs: Q[]) => (x: number, y: number, h: number): P3 => {
  let best: P3 = [x, y, h], far = Infinity;
  const top = Math.max(...slabs.map(q => q[4]));
  for (const q of slabs) {
    if (q[4] < Math.min(h - 4, top)) continue;
    const [x0, y0, x1, y1, z] = inner(q), px = Math.max(x0, Math.min(x1, x)), py = Math.max(y0, Math.min(y1, y)), d = Math.hypot(px - x, py - y);
    if (d < far) { far = d; best = [px, py, Math.min(h, z)]; }
  }
  return best;
};
const stone = (b: Builder, color: RGB, f: () => void) => b.with({ color, mat: MAT.plain }, f);

// ---- Commerce Square ----
function commerce(T: typeof spec.commerce_one): (b: Builder) => (() => void)[] {
  const wall: Skin = { mat: MAT.punch, color: TAUPE, mod: 2.4, storey: T.storey, four: true }, [cx0, cy0, cx1, cy1, cz] = T.crown, [dz, r, thick] = T.diamond;
  const m = (cy0 + cy1) / 2, top = T.slabs[T.slabs.length - 1];
  return b => [
    () => { for (const q of T.slabs) { box(b, q, 0, q[4], wall); deck(b, q[0], q[1], q[2], q[3], q[4], 0.6); notches(b, q, q[4], 2.2); } },
    () => {
      // the crown's wall and its notches
      stone(b, TAUPE, () => mass(b, cx0, cy0, cx1, cy1, top[4], cz)); notches(b, [cx0, cy0, cx1, cy1], cz, 1.9);
      for (const [f, d, end] of [[face(270), -top[0], -1], [face(90), top[2], 1]] as const) {
        // each end: a flat pier with two columns of small windows, a dark slot on either side at the top, and the diamond
        const c = f.sy * m;
        stone(b, TAUPE, () => b.box(f, c - 3.4, c + 3.4, d - 0.3, d + 0.35, 0, top[4] + 2.2, { back: true }));
        stone(b, SLIT, () => {
          for (let z = 34; z < top[4] - 6; z += T.storey) for (const e of [-1, 1]) b.rect(f, c + e * 1.5 - 0.65, c + e * 1.5 + 0.65, d + 0.39, z, z + 1.9);
          for (const e of [-1, 1]) b.rect(f, c + e * 2.6 - 0.6, c + e * 2.6 + 0.6, d + 0.39, top[4] - 3.6, top[4] + 1.6);
        });
        const x0 = end < 0 ? -d - 0.1 : d + 0.1 - thick, x1 = x0 + thick, hole = 0.9, ring = (q: number): P2[] => [[0, -q], [q, 0], [0, q], [-q, 0]];
        stone(b, TAUPE, () => {
          const O = ring(r), I = ring(hole);
          for (const [x, turn] of [[x0, false], [x1, true]] as const) for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4, p = [O[i], O[j], I[j], I[i]].map(([y, z]): P3 => [x, m + y, dz + z]); b.poly(turn ? p : p.reverse());
          }
          for (let i = 0; i < 4; i++) {
            const j = (i + 1) % 4, e = (q: P2[], a: number, x: number): P3 => [x, m + q[a][0], dz + q[a][1]];
            b.poly([e(O, i, x0), e(O, i, x1), e(O, j, x1), e(O, j, x0)].reverse()); b.poly([e(I, i, x0), e(I, i, x1), e(I, j, x1), e(I, j, x0)]);
          }
          mass(b, x0 + 0.1, m - 1.7, x1 - 0.1, m + 1.7, top[4], dz - r + 2);
        });
      }
    },
  ];
  /** A parapet's teeth. */
  function notches(b: Builder, q: Q, z: number, h: number): void {
    stone(b, TAUPE, () => {
      for (const { f, s0, s1, d } of sides(q[0], q[1], q[2], q[3])) {
        b.box(f, s0, s1, d - 0.5, d + 0.02, z - 0.4, z + h * 0.6, { back: true });
        const n = Math.max(2, Math.round((s1 - s0) / 2.6)), w = (s1 - s0) / n;
        for (let i = 0; i < n; i++) b.box(f, s0 + i * w, s0 + (i + 0.62) * w, d - 0.5, d + 0.02, z + h * 0.6, z + h, { back: true });
      }
    });
  }
}

// ---- Three Logan Square ----
const LOGAN = spec.logan;
const logan = (b: Builder): (() => void)[] => {
  const wall: Skin = { mat: MAT.punch, color: ROSE, mod: 3.0, storey: LOGAN.storey }, [x0, y0, x1, y1, z] = LOGAN.crown, last = LOGAN.slabs[LOGAN.slabs.length - 1][4];
  return [
    () => { for (const q of LOGAN.slabs) { box(b, q, 0, q[4], wall); deck(b, q[0], q[1], q[2], q[3], q[4], 0.2); stone(b, ROSE, () => { for (const { f, s0, s1, d } of sides(q[0], q[1], q[2], q[3])) b.box(f, s0, s1, d - 0.45, d + 0.12, q[4] - 0.6, q[4] + 1, { back: true, bottom: true }); }); } },
    () => {   // the crown: pale ribs round the plant
      stone(b, NIGHT, () => mass(b, x0 + 0.3, y0 + 0.3, x1 - 0.3, y1 - 0.3, last, z - 0.5));
      stone(b, PALE, () => { for (const { f, s0, s1, d } of sides(x0, y0, x1, y1)) { const n = Math.round((s1 - s0) / 1.5); for (let i = 0; i <= n; i++) { const s = s0 + 0.25 + i * (s1 - s0 - 0.5) / n; b.box(f, s - 0.3, s + 0.3, d - 0.35, d, last, z); } b.box(f, s0, s1, d - 0.5, d + 0.05, z - 0.7, z, { back: true, bottom: true }); } });
    },
  ];
};

// ---- the G. Fred DiBona Jr. Building ----
const DIB = spec.dibona;
const dibona = (b: Builder): (() => void)[] => {
  const K = DIB.storey, glass: Skin = { mat: MAT.skin, color: BLUE, mod: 1.5, storey: K }, course: Skin = { mat: MAT.ribbon, color: BLUE, mod: 1.5, storey: K }, [x0, y0, x1, y1, ez, rz] = DIB.gable, cx = (x0 + x1) / 2;
  return [
    () => { for (const q of DIB.slabs) { box(b, q, 0, 84, course); box(b, q, 84, q[4], glass); deck(b, q[0], q[1], q[2], q[3], q[4], 0.7); } },
    () => {
      for (const f of [face(90), face(270)]) { const d = f.dx > 0 ? x1 : -x0, s = f.sy > 0 ? [y0, y1] : [-y1, -y0]; pane(b, f, d, s[0], s[1], 0, 84, course); pane(b, f, d, s[0], s[1], 84, ez, glass); }
      for (const [f, d] of [[face(0), -y0], [face(180), y1]] as const) {
        const c = f.sx * cx, h = (x1 - x0) / 2;
        pane(b, f, d, c - h, c + h, 0, 84, course); pane(b, f, d, c - h, c + h, 84, ez, glass);
        b.with({ mat: glass.mat, color: BLUE }, () => { const q: P2[] = [[c - h, ez], [c + h, ez], [c, rz]]; b.poly(q.map(([s, z]) => at(f, s, d, z)), q.map(([s, z]): P2 => [(s - c) / glass.mod + 200, z / K])); });
        // the slits up the middle, tallest at the centre, and the blue cross above them
        stone(b, SLIT, () => { for (const [i, z] of [[0, 172], [1, 167], [2, 158]]) for (const e of i ? [-1, 1] : [1]) b.rect(f, c + e * i * 2.6 - 0.5, c + e * i * 2.6 + 0.5, d + 0.05, 40, z); });
        stone(b, [92, 190, 240], () => { b.box(f, c - 0.9, c + 0.9, d - 0.1, d + 0.3, 174.6, 181.4, { bottom: true }); for (const e of [-1, 1]) b.box(f, e > 0 ? c + 0.9 : c - 3.4, e > 0 ? c + 3.4 : c - 0.9, d - 0.1, d + 0.3, 177.1, 178.9, { bottom: true }); });
      }
      for (const e of [-1, 1]) {   // the roof's two slopes, ribbed, with their eaves
        const ex = e < 0 ? x0 : x1, p: P3[] = [[ex, y0, ez], [ex, y1, ez], [cx, y1, rz], [cx, y0, rz]], up: P3 = [e * 0.77, 0, 0.64];
        stone(b, NIGHT, () => b.poly(e < 0 ? [...p].reverse() : p));
        stone(b, [84, 98, 118], () => { for (let i = 0; i <= 30; i++) { const y = y0 + 0.3 + i * (y1 - y0 - 0.6) / 30; b.beam([ex, y, ez], [cx, y, rz], 0.32, 0.3, up); } });
        stone(b, EDGE, () => b.beam([ex, y0, ez], [ex, y1, ez], 0.9, 0.5, up));
      }
      stone(b, EDGE, () => b.beam([cx, y0, rz], [cx, y1, rz], 1.2, 0.5, [0, 0, 1]));
    },
  ];
};
const gable = [[...DIB.gable.slice(0, 4), DIB.gable[4]], [DIB.gable[0] + 5, DIB.gable[1], DIB.gable[2] - 5, DIB.gable[3], (DIB.gable[4] + DIB.gable[5]) / 2]];

const model = (id: string, T: { place: NearModel['place'] }, slabs: Q[], height: number, steps: NearModel['steps']): NearModel => {
  const lo = (i: number) => Math.min(...slabs.map(q => q[i])), hi = (i: number) => Math.max(...slabs.map(q => q[i])), y0 = lo(1);
  return { id, place: T.place, square: [lo(0) - 3, y0 - 3, hi(2) + 3, hi(3) + 3], reach: 60, height, stands: [(lo(0) + hi(2)) / 2, y0], near: 9000, make: 14000, within: into(slabs), steps, boxes: () => slabs.map(inner) };
};
const one = spec.commerce_one, two = spec.commerce_two;
export const MARKET_NEAR: NearModel[] = [
  model('commerce-one-near', one, [...one.slabs, one.crown], 172, commerce(one)), model('commerce-two-near', two, [...two.slabs, two.crown], 171, commerce(two)),
  model('logan-three-near', LOGAN, [...LOGAN.slabs, LOGAN.crown], 223, logan), model('dibona-near', DIB, [...DIB.slabs, ...gable], 192, dibona),
];
