/**
 * The Philadelphia Museum of Art in detail (detail/near.ts): its measured roofs, terraces, and stair (museum.json, written
 * by tools/make_near_models.py from the 2024 LiDAR) dressed by rule with the order read from photographs: eight temple
 * fronts, the wings' two rows of windows between pilasters, the entablature round every roof, tiles with their ridge and
 * eaves ornaments, the bronze figures, and the paved court. The dressing is illustrative detail (DESIGN.md 2 rule 8;
 * docs/design/landmarks.md, "Landmarks in detail"). Heights are above the foot of the east stair.
 */
import spec from './museum.json';
import { at, Builder, face, MAT, type Face, type Opening, type P2, type P3, type RGB } from '../detail/build';
import { flat, ionic } from '../detail/film_parts';
import type { NearModel } from '../detail/near';
import { plate, run, sash } from '../detail/order';

export const MUSEUM = spec;
const { centre: C, range: G, terrace: T, stair: S, court: Q } = spec;

const STONE: RGB = [229, 200, 146], TILE: RGB = [104, 124, 120], TERRA: RGB = [172, 116, 92], RIDGE: RGB = [214, 200, 166], BRONZE: RGB = [98, 150, 136];
const BRICK: RGB = [168, 98, 80], LEAF: RGB = [186, 176, 128], TRIM: RGB = [150, 142, 112], BLUE: RGB = [44, 58, 112], GOLD: RGB = [214, 170, 96];
const TERRACE: RGB = [196, 184, 160], STEP: RGB = [208, 190, 156], SLATE: RGB = [142, 150, 152], PALE: RGB = [220, 208, 182], GREEN: RGB = [128, 152, 84], ASPHALT: RGB = [104, 106, 108], WATER: RGB = [128, 176, 204];

// Rule, from photographs (# heuristic): the walls and the entablature's face stand behind the measured roof edge
const OUT = 1.05, WALL = 1.45, PODIUM = 4.1, FLOOR = T.upper + PODIUM;
/** The low roofs' order: the cap of the pilasters and columns under an eave, and the entablature's height. */
const ENT = 3.3, ENT_C = 5.1, FLOOR_C = T.upper + 3.2;
/** The east porch's floor. The ground's own heights rise 3.6 m under it and are drawn doubled, as all the ground is, so the
 *  floor and its steps stand that much higher too, or the ground would come up through them. */
const FLOOR_E = T.upper + 7.1;

type Rect = number[];
/** An entablature under an eave at `z`, swept round the building's faces: architrave, painted band, frieze, dentils, cornice. */
function entablature(b: Builder, r: Rect, z: number, h: number): void {
  const [x0, y0, x1, y1] = [r[0] + OUT, r[1] + OUT, r[2] - OUT, r[3] - OUT], ring: P2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], a = z - h, k = h / 3.3;
  b.sweep(ring, true, [[-0.45, a], [0, a], [0, a + 0.95 * k], [0.1, a + 0.95 * k]]);
  b.with({ color: TRIM }, () => b.sweep(ring, true, [[0.1, a + 0.95 * k], [0.16, a + 1.25 * k], [0, a + 1.25 * k]]));
  b.with({ ledge: [z - 0.7 * k, OUT] }, () => b.sweep(ring, true, [[0, a + 1.25 * k], [0, z - 1.0 * k], [0.2, z - 0.95 * k], [0.24, z - 0.7 * k]]));
  b.with({ ao: 0.7 }, () => b.sweep(ring, true, [[0.24, z - 0.7 * k], [OUT - 0.12, z - 0.62 * k]]));
  b.sweep(ring, true, [[OUT - 0.12, z - 0.62 * k], [OUT - 0.1, z - 0.3 * k], [OUT + 0.06, z - 0.1 * k], [OUT + 0.06, z + 0.12], [-0.6, z + 0.12]]);
  for (const [f, s0, s1, d] of [[face(0), x0, x1, -y0], [face(90), y0, y1, x1], [face(180), -x1, -x0, y1], [face(270), -y1, -y0, -x0]] as [Face, number, number, number][]) {
    b.with({ color: [206, 176, 126] }, () => b.blocks(f, s0, s1, d + 0.2, 0.42, z - 0.98 * k, z - 0.68 * k, 0.72, 0.5));
  }
}

/** A gable roof over a rectangle, its ridge along x or y, with ornaments along the ridge and the eaves; `slots` cuts wells in it. */
function roof(b: Builder, r: Rect, eave: number, ridge: number, along: 'x' | 'y', slots?: { x: number[]; y: number[] }): void {
  // as seen looking along the ridge: `s` across it, `t` along
  const [s0, s1, t0, t1] = along === 'x' ? [r[1], r[3], r[0], r[2]] : [r[0], r[2], r[1], r[3]], mid = (s0 + s1) / 2, half = (s1 - s0) / 2;
  const z = (s: number) => ridge - (ridge - eave) * Math.abs(s - mid) / half + 0.14, p = (s: number, t: number, up = 0): P3 => (along === 'x' ? [t, s, z(s) + up] : [s, t, z(s) + up]);
  const slope = (a: number, c: number, u: number, v: number) => { const q = [p(a, u), p(c, u), p(c, v), p(a, v)]; b.poly((along === 'y') === (c > a) ? q : q.reverse()); };
  b.with({ mat: MAT.tile, color: TILE }, () => {
    for (const e of [-1, 1]) {
      const edge = mid + e * half;
      if (!slots) { if (e > 0) slope(mid, edge, t0, t1); else slope(edge, mid, t0, t1); continue; }
      const cut = (a: number, c: number, u: number, v: number) => (e > 0 ? slope(mid + a, mid + c, u, v) : slope(mid - c, mid - a, u, v));
      const [a, c] = slots.x, [u, v] = slots.y;
      cut(0, half, t0, u); cut(0, half, v, t1); cut(0, a, u, v); cut(c, half, u, v);
    }
  });
  if (slots) for (const e of [-1, 1]) {   // a long well over the skylights
    const [a, c] = slots.x, [u, v] = slots.y, x0 = mid + (e > 0 ? a : -c), x1 = mid + (e > 0 ? c : -a), zf = z(mid + c) - 1.5;
    b.with({ color: [120, 82, 66], ao: 0.6 }, () => {
      const w = (q: P2, h: P2) => { const g = run(q, h); b.poly([at(g.f, 0, 0, zf), at(g.f, g.l, 0, zf), [h[0], h[1], z(h[0])], [q[0], q[1], z(q[0])]]); };
      w([x0, v], [x0, u]); w([x1, u], [x1, v]); w([x1, v], [x0, v]); w([x0, u], [x1, u]);
    });
    b.with({ mat: MAT.dark, color: [70, 66, 64] }, () => plate(b, x0, u, x1, v, zf));
    b.with({ mat: MAT.water, color: [96, 108, 114] }, () => { for (let i = 0; i < 5; i++) { const t = u + 2 + i * (v - u - 1) / 5; plate(b, x0 + 0.35, t, x1 - 0.35, t + 4.4, zf + 0.7); } });
  }
  // round tiles along the ridge with a crest, and the painted ends of the tiles along the eaves
  const f = along === 'x' ? face(0) : face(90), u = along === 'x' ? 1 : -1, dm = -u * mid, len = t1 - t0;
  b.with({ color: RIDGE }, () => {
    b.box(f, t0, t1, dm - 0.24, dm + 0.24, ridge + 0.05, ridge + 0.46, { back: true });
    const n = Math.round(len / 1.3); for (let i = 0; i <= n; i++) { const c = t0 + 0.2 + (len - 0.4) * i / n; b.box(f, c - 0.1, c + 0.1, dm - 0.09, dm + 0.09, ridge + 0.46, ridge + 0.86, { back: true, ti: 0.04 }); }
  });
  for (const e of [-1, 1]) {
    const g = along === 'x' ? face(e > 0 ? 180 : 0) : face(e > 0 ? 90 : 270), edge = mid + e * half, d = along === 'x' ? e * edge : e * edge, w = (t: number) => (along === 'x' ? -e * t : e * t);
    const a = Math.min(w(t0), w(t1)), n = Math.round(len / 1.3);
    b.with({ color: [226, 214, 186] }, () => b.box(g, a, a + len, d - 0.42, d + 0.02, eave + 0.1, eave + 0.34, { back: true }));
    b.with({ color: TERRA }, () => { for (let i = 0; i <= n; i++) { const c = a + 0.25 + (len - 0.5) * i / n; b.box(g, c - 0.17, c + 0.17, d - 0.2, d - 0.02, eave + 0.34, eave + 0.86, { back: true, ti: 0.05 }); } });
  }
}

/** A bronze griffin seated on a corner, facing along the front. */
function griffin(b: Builder, f: Face, s: number, d: number, z: number, e: number): void {
  b.with({ color: BRONZE, mat: MAT.copper }, () => {
    b.box(f, s - 0.75, s + 0.75, d - 0.5, d + 0.5, z, z + 0.3, { back: true });
    b.limb([[...at(f, s - e * 0.6, d, z + 0.7), 0.42], [...at(f, s + e * 0.1, d, z + 1.0), 0.4], [...at(f, s + e * 0.45, d, z + 1.6), 0.28], [...at(f, s + e * 0.75, d, z + 2.05), 0.2]], 7);
    b.limb([[...at(f, s + e * 0.4, d + 0.2, z + 1.1), 0.16], [...at(f, s + e * 0.62, d + 0.2, z + 0.35), 0.12]], 5); b.limb([[...at(f, s + e * 0.4, d - 0.2, z + 1.1), 0.16], [...at(f, s + e * 0.62, d - 0.2, z + 0.35), 0.12]], 5);
    for (const k of [-0.22, 0.22]) { const q = [at(f, s + e * 0.2, d + k, z + 1.2), at(f, s - e * 0.7, d + k * 2, z + 1.5), at(f, s - e * 0.55, d + k * 2.2, z + 2.6), at(f, s + e * 0.05, d + k * 1.4, z + 2.1)]; b.poly(q); b.poly(q.slice().reverse()); }
  });
}
/** The palmette and its two griffins on a gable's peak. */
function crest(b: Builder, f: Face, s: number, d: number, z: number, k: number): void {
  b.with({ color: BRONZE, mat: MAT.copper }, () => {
    b.box(f, s - 0.9 * k, s + 0.9 * k, d - 0.5, d + 0.5, z - 0.4, z + 0.35, { back: true });
    const [x, y] = at(f, s, d, 0);
    b.lathe(x, y, [[0.3 * k, z + 0.3], [0.22 * k, z + 1.2 * k], [0.62 * k, z + 2.0 * k], [0.5 * k, z + 2.7 * k], [0.16 * k, z + 3.3 * k], [0.001, z + 3.8 * k]], 9, [1, 0.45], Math.atan2(f.sy, f.sx), true);
    for (const e of [-1, 1]) b.limb([[...at(f, s + e * 1.0 * k, d, z + 0.55), 0.3 * k], [...at(f, s + e * 0.62 * k, d, z + 1.0 * k), 0.3 * k], [...at(f, s + e * 0.72 * k, d, z + 1.75 * k), 0.18 * k]], 6);
  });
}

interface Front {
  f: Face; mid: number; half: number; d: number; floor: number; eave: number; ridge: number; ent: number; n: number; r: number; order: 'leaf' | 'ionic';
  /** How deep the porch is, from the entablature's face to the wall behind. */
  deep: number; field: 'brick' | 'painted'; crest: number;
  windows: (b: Builder, d: number) => Opening[];
}
/** A temple front: its columns, the wall behind, the ceiling, and the gable with its field. `d` is the roof's edge. */
function front(b: Builder, q: Front): void {
  const { f, mid: m, half, r } = q, dE = q.d - OUT, cap = q.eave - q.ent, w = half - OUT, back = dE - q.deep, floor = q.floor;
  const span = w - r * 1.02;   // the corner columns' axes
  for (let i = 0; i < q.n; i++) { const s = m - span + 2 * span * i / (q.n - 1); if (q.order === 'leaf') b.column(f, s, dE - r * 1.05, floor, cap, r, 20, LEAF); else ionic(b, f, s, dE - r * 1.05, floor, cap, r, 18); }
  // the porch's floor and ceiling, and the ends of the side walls
  b.with({ color: STEP }, () => b.box(f, m - w - 0.25, m + w + 0.25, back - 0.5, dE + 0.25, T.lower - 1, floor));
  b.with({ ao: 0.45 }, () => b.poly([at(f, m - w, back, cap + 0.02), at(f, m + w, back, cap + 0.02), at(f, m + w, dE, cap + 0.02), at(f, m - w, dE, cap + 0.02)]));
  const ante = dE - Math.max(3.2, q.deep * 0.55), wall = half - WALL;
  for (const e of [-1, 1]) {
    const s0 = e > 0 ? m + wall - 1.5 : m - wall, s1 = s0 + 1.5;
    b.with({ mat: MAT.ashlar, ao: 0.86 }, () => b.box(f, s0, s1, back - 0.1, ante, floor, cap, { top: false }));
    b.with({ mat: MAT.carved, color: LEAF }, () => b.box(f, s0 - 0.12, s1 + 0.12, back, ante + 0.12, cap - 1.5, cap - 0.02, { bottom: true, top: false }));
  }
  b.with({ mat: MAT.ashlar, ao: 0.72 }, () => { const ops = q.windows(b, back); b.wall(f, back, m - wall + 1.5, m + wall - 1.5, floor, cap, ops); });
  // the gable: the field set back, the raking cornice with its painted band, and the bronzes
  const z0 = q.eave + 0.1, rise = q.ridge - q.eave, dF = dE - 0.35, k = Math.hypot(half, rise) / half, th = 1.25 * k;
  const line = (drop: number): P2[] => { const u = half - drop * half / rise; return [[m - Math.max(0.1, u), Math.max(z0, z0)], [m, q.ridge + 0.1 - drop], [m + Math.max(0.1, u), z0]]; };
  b.with(q.field === 'painted' ? { color: BLUE, ao: 0.85 } : { color: BRICK, mat: MAT.brick, ao: 0.85 }, () => { const t = line(th * 0.8); b.poly(t.map(p => at(f, p[0], dF, p[1])).reverse()); });
  b.band(f, line(th), line(0.18), dF, q.d - 0.06);
  b.with({ color: TRIM }, () => b.band(f, line(th + 0.34), line(th), dF, dF + 0.42));
  b.with({ color: RIDGE }, () => b.band(f, line(0.18), [[m - half - 0.08, z0 + 0.06], [m, q.ridge + 0.5], [m + half + 0.08, z0 + 0.06]], q.d - 1.0, q.d + 0.12));
  if (q.field === 'painted') {   // Jennewein's thirteen figures, as outlines in their colours
    const tone: RGB[] = [GOLD, [196, 128, 92], [226, 206, 168], [150, 160, 96]];
    for (let i = -6; i <= 6; i++) { const s = m + i * half * 0.115, h = (rise - th - 0.5) * (1 - Math.abs(i) * 0.115 / 0.98) * 0.96; if (h > 0.4) b.with({ color: tone[(i + 12) % 4] }, () => b.figure(f, s, dF + 0.42, z0 + 0.05, h, i === 0 ? 1.15 : 1.3)); }
  }
  crest(b, f, m, q.d - 0.7, q.ridge + 0.5, q.crest);
  for (const e of [-1, 1]) griffin(b, f, m + e * (half - 0.9), q.d - 0.8, q.eave + 0.45, -e);
}
/** Tall windows in some of a front's bays, as one mullioned surface each. */
const tall = (f: Face, m: number, pitch: number, bays: number[], w: number, z0: number, z1: number, lights = 4) => (b: Builder, d: number): Opening[] => bays.map(i => {
  const c = m + i * pitch;
  b.with({ ao: 0.62 }, () => sash(b, f, d - 0.5, c - w / 2, c + w / 2, z0, z1, { lights, storeys: 3, bars: 3 }));
  return { c, w, z0, z1, depth: 0.5, fill: 'open' as const };
});

/** The gallery wings' wall: small windows in the podium, two rows above between pilasters, from s0 to s1 at the roof's edge `d`. */
function gallery(b: Builder, f: Face, s0: number, s1: number, d: number, eave: number, n: number): void {
  const w = d - WALL, p = (s1 - s0) / n, cap = eave - ENT, z = FLOOR, cs = Array.from({ length: n }, (_, i) => s0 + (i + 0.5) * p);
  const op = (z0: number, z1: number, ww: number): Opening[] => cs.map(c => ({ c, w: ww, z0, z1, depth: 0.4 }));
  b.with({ mat: MAT.ashlar }, () => { b.wall(f, w + 0.35, s0, s1, T.lower - 3, z - 0.35, op(T.upper + 0.7, T.upper + 2.6, 1.35)); });
  b.box(f, s0, s1, w, w + 0.5, z - 0.35, z, { bottom: true });
  b.with({ mat: MAT.ashlar, ledge: [cap + 2.6, OUT] }, () => {
    b.wall(f, w, s0, s1, z, z + 7.1, op(z + 2.3, z + 5.9, 1.6)); b.wall(f, w, s0, s1, z + 7.1, cap + 0.1, op(z + 8.2, z + 10.7, 1.6));
  });
  for (let i = 0; i <= n; i++) {
    const c = Math.min(s1 - 0.5, Math.max(s0 + 0.5, s0 + i * p));
    b.box(f, c - 0.5, c + 0.5, w, w + 0.2, z, cap - 0.62, { top: false });
    b.with({ mat: MAT.carved, color: LEAF }, () => b.box(f, c - 0.55, c + 0.55, w, w + 0.26, cap - 0.62, cap - 0.06, { bottom: true }));
  }
  for (const c of cs) b.box(f, c - 1.0, c + 1.0, w, w + 0.24, z + 2.05, z + 2.3, { bottom: true });
}
/** A plain ashlar wall on its podium. */
function blank(b: Builder, f: Face, s0: number, s1: number, d: number, eave: number, ent: number, floor = FLOOR): void {
  const w = d - WALL, cap = eave - ent;
  b.with({ mat: MAT.ashlar }, () => { b.rect(f, s0, s1, w + 0.35, T.lower - 3, floor - 0.35); b.with({ ledge: [cap + ent * 0.8, OUT] }, () => b.rect(f, s0, s1, w, floor, cap + 0.1)); });
  b.box(f, s0, s1, w, w + 0.5, floor - 0.35, floor, { bottom: true });
}

function steps(b: Builder): (() => void)[] {
  const c = C.at, g = G.at, hc = (c[2] - c[0]) / 2, S0 = face(0), E = face(90), N = face(180), W = face(270);
  const pc = 2 * (hc - OUT - 1.12) / 7, pw = 2 * (hc - OUT - 1.12) / 5, cap = C.eave - ENT_C;
  const out: (() => void)[] = [
    () => {   // the centre block
      entablature(b, c, C.eave, ENT_C); roof(b, c, C.eave, C.ridge, 'y', C.slots);
      blank(b, E, c[1] + 7, c[3] - 7, c[2], C.eave, ENT_C, FLOOR_C); blank(b, W, -c[3] + 7, -c[1] - 7, -c[0], C.eave, ENT_C, FLOOR_C);
      front(b, { f: S0, mid: 0, half: hc, d: -c[1], floor: FLOOR_E, eave: C.eave, ridge: C.ridge, ent: ENT_C, n: 8, r: 1.1, order: 'leaf', deep: 7, field: 'brick', crest: 1.15,
        windows: tall(S0, 0, 1, [0], pc * 1.62, FLOOR_E + 0.02, cap - 3.2, 5) });
      front(b, { f: N, mid: 0, half: hc, d: c[3], floor: FLOOR_C, eave: C.eave, ridge: C.ridge, ent: ENT_C, n: 6, r: 1.1, order: 'leaf', deep: 7, field: 'brick', crest: 1.15,
        windows: tall(N, 0, pw, [-2, -1, 0, 1, 2], 3.0, FLOOR_C + 1.0, cap - 3.2, 4) });
    },
    () => {   // the range across the back
      entablature(b, g, G.eave, ENT); roof(b, g, G.eave, G.ridge, 'x');
      const [l, r] = MUSEUM.wings.map(q => q.at);
      gallery(b, S0, l[2] - WALL, c[0] + WALL, -g[1], G.eave, 7); gallery(b, S0, c[2] - WALL, r[0] + WALL, -g[1], G.eave, 7);
      gallery(b, N, -g[2] + 5, c[0] + WALL, g[3], G.eave, 13); gallery(b, N, c[2] - WALL, -g[0] - 5, g[3], G.eave, 13);
      blank(b, S0, g[0] + 4, l[0] + WALL, -g[1], G.eave, ENT); blank(b, S0, r[2] - WALL, g[2] - 4, -g[1], G.eave, ENT);
      ends(b, g, G.eave, G.ridge, [false, false], false);
    },
  ];
  MUSEUM.wings.forEach((q, i) => out.push(() => {
    const p = MUSEUM.pavilions[i], r = q.at, a = p.at, f0 = i ? W : E, f1 = i ? E : W, d0 = i ? -r[0] : r[2], d1 = i ? r[2] : -r[0], s = (f: Face, y0: number, y1: number): [number, number] => (f === E ? [y0, y1] : [-y1, -y0]);
    entablature(b, r, q.eave, ENT); roof(b, r, q.eave, q.ridge, 'y');
    gallery(b, f0, ...s(f0, a[3] - WALL, g[1] + WALL), d0, q.eave, 10); gallery(b, f1, ...s(f1, a[3] - WALL, g[1] + WALL), d1, q.eave, 10);
    entablature(b, a, p.eave, ENT); roof(b, a, p.eave, p.ridge, 'x');
    blank(b, S0, a[0] + 4, a[2] - 4, -a[1], p.eave, ENT); blank(b, N, -a[2] + 4, -a[0] - 4, a[3], p.eave, ENT);
    // the painted gable looks across the court from the north-east pavilion
    ends(b, a, p.eave, p.ridge, [i === 1, false], true);
  }));
  out.push(() => terraces(b), () => court(b));
  return out;
}
/** The two gable ends of a low roof whose ridge runs along x, each a front of six Ionic columns: the west end, then the east. */
function ends(b: Builder, a: Rect, eave: number, ridge: number, painted: boolean[], _pavilion: boolean): void {
  const half = (a[3] - a[1]) / 2, r = 0.78, p = 2 * (half - OUT - r * 1.02) / 5;
  for (const [f, m, d, k] of [[face(270), -(a[1] + a[3]) / 2, -a[0], painted[0]], [face(90), (a[1] + a[3]) / 2, a[2], painted[1]]] as [Face, number, number, boolean][]) {
    front(b, { f, mid: m, half, d, floor: FLOOR, eave, ridge, ent: ENT, n: 6, r, order: 'ionic', deep: 4.4, field: k ? 'painted' : 'brick', crest: 0.9, windows: tall(f, m, p, [-1, 0, 1], 2.7, FLOOR + 1.5, eave - ENT - 1.9, 4) });
    // the podium's front and its small windows
    b.with({ mat: MAT.ashlar }, () => b.wall(f, d - OUT + 0.3, m - half + OUT - 0.3, m + half - OUT + 0.3, T.lower - 3, FLOOR - 0.35, Array.from({ length: 5 }, (_, i) => ({ c: m + (i - 2) * p, w: 1.45, z0: T.upper + 0.6, z1: T.upper + 2.7, depth: 0.4 }))));
    b.box(f, m - half + OUT - 0.4, m + half - OUT + 0.4, d - OUT, d - OUT + 0.5, FLOOR - 0.35, FLOOR + 0.02, { bottom: true });
  }
}

/** A flight of steps down a face, from (d0, z0) to (d1, z1). */
function flight(b: Builder, f: Face, s0: number, s1: number, d0: number, z0: number, d1: number, z1: number, n: number): void {
  for (let i = 0; i < n; i++) {
    const a = d0 + (d1 - d0) * i / n, c = d0 + (d1 - d0) * (i + 1) / n, z = z0 + (z1 - z0) * (i + 1) / n, up = z0 + (z1 - z0) * i / n;
    b.with({ ao: 0.8 }, () => b.rect(f, s0, s1, a, z, up));
    b.poly([at(f, s0, c, z), at(f, s1, c, z), at(f, s1, a, z), at(f, s0, a, z)]);
  }
}
function terraces(b: Builder): void {
  const wall = (ring: P2[], z0: number, z1: number) => ring.forEach((p, i) => { const r = run(p, ring[(i + 1) % ring.length]); b.with({ mat: MAT.ashlar }, () => b.rect(r.f, 0, r.l, 0, z0, z1)); if (r.l > 1.5) b.box(r.f, 0, r.l, -0.5, 0.08, z1 - 0.05, z1 + 0.55, { back: true, bottom: true }); });
  b.with({ color: TERRACE }, () => {
    wall(T.lower_at as P2[], -14, T.lower); wall(T.upper_at as P2[], T.lower - 0.2, T.upper);
    b.with({ mat: MAT.roof }, () => { flat(b, T.lower_at as P2[], T.lower); flat(b, T.upper_at as P2[], T.upper); });
    b.with({ mat: MAT.roof, color: ASPHALT }, () => { for (const q of T.drives) flat(b, q as P2[], T.lower + 0.12); });
  });
  // the grand stair: flights between the levels the survey found, the steps by rule
  const f = face(0), [x0, x1] = S.x, L = S.levels;
  b.with({ color: STEP }, () => {
    b.with({ mat: MAT.roof }, () => plate(b, x0, L[0][0], x1, -76.8, T.upper + 0.03));
    flight(b, f, x0, x1, -L[0][0] - 3, T.upper, -L[0][0], T.lower, 6);
    for (let i = 0; i + 1 < L.length; i++) {
      const [ya, za] = L[i], [yb, zb] = L[i + 1];
      if (za === zb) b.with({ mat: MAT.roof }, () => plate(b, x0, yb, x1, ya, za)); else flight(b, f, x0, x1, -ya, za, -yb, zb, Math.round((za - zb) / 0.14));
    }
    // what carries it, and the walls and pools of the cascades at its sides
    for (const e of [-1, 1]) {
      const cx = e > 0 ? x1 : x0;
      for (const [a, y0, c, y1, z] of S.pools) {
        const p = e > 0 ? cx + 0.2 : cx - 0.2 - (c - a), q = p + c - a;
        b.with({ mat: MAT.ashlar }, () => { for (const [u, v, w, h] of [[p, y0, q, y0 + 0.8], [p, y1 - 0.8, q, y1], [p, y0 + 0.8, p + 0.8, y1 - 0.8], [q - 0.8, y0 + 0.8, q, y1 - 0.8]]) b.box(f, u, w, -h, -v, -4, z + 0.7, { back: true }); });
        b.with({ mat: MAT.water, color: WATER }, () => plate(b, p + 0.8, y0 + 0.8, q - 0.8, y1 - 0.8, z + 0.25));
      }
      for (const [x, y, z] of S.bastions) b.with({ mat: MAT.ashlar }, () => { const X = e > 0 ? x : -x; b.lathe(X, y, [[4.6, -4], [4.6, z + 1.0]], 24); b.with({ mat: MAT.plain }, () => { b.lathe(X, y, [[4.6, z + 1.0], [4.8, z + 1.0], [4.8, z + 1.35], [3.9, z + 1.35], [3.9, z + 0.2]], 24); }); b.with({ mat: MAT.roof, color: GREEN }, () => b.lathe(X, y, [[3.9, z + 0.4], [0.001, z + 0.5]], 24)); });
      const g = face(e > 0 ? 90 : 270), dd = Math.abs(cx);
      for (let i = 0; i + 1 < L.length; i++) { const [ya, za] = L[i], [yb, zb] = L[i + 1], q: P3[] = [at(g, e * yb, dd, -4), at(g, e * ya, dd, -4), at(g, e * ya, dd, za), at(g, e * yb, dd, zb)]; b.with({ mat: MAT.ashlar }, () => b.poly(e > 0 ? q : q.reverse())); }
    }
  });
  // the steps up to the two porches, between stepped blocks
  const c = C.at, hw = c[2] - 0.6;
  for (const [g, d, run1] of [[face(0), -c[1] - OUT + 0.25, 14.5], [face(180), c[3] - OUT + 0.25, 6]] as [Face, number, number][]) b.with({ color: STEP }, () => {
    const top = run1 > 8 ? FLOOR_E : FLOOR_C;
    flight(b, g, -hw, hw, d, top, d + run1, T.upper, run1 > 8 ? 34 : 20);
    for (const e of [-1, 1]) for (let i = 0; i < 4; i++) { const s = e > 0 ? hw : -hw - 4.2; b.with({ mat: MAT.ashlar }, () => b.box(g, s, s + 4.2, d - 2, d + run1 * 0.9 * (i + 1) / 4, T.upper + (top - T.upper) * (3 - i) / 4 - (i === 3 ? 0.2 : 0), T.upper + (top - T.upper) * (4 - i) / 4)); }
  });
}

/** The court: slate paving with its lattice of pale lines, the pale borders, the fountain's ring, and the planted beds. */
function court(b: Builder): void {
  const z = T.upper, y0 = Q.fountain.y, oct = (r: number, cy = y0): P2[] => Array.from({ length: 8 }, (_, i) => { const a = (i + 0.5) * Math.PI / 4; return [r / Math.cos(Math.PI / 8) * Math.cos(a), cy + r / Math.cos(Math.PI / 8) * Math.sin(a)]; });
  // the great octagon, its outline read off the aerial photograph: (half width, half depth, corner cut)
  const X = 33, Y = 30, K = 17, big = (g: number): P2[] => { const x = X + g, y = Y + g, k = K + g * 0.6; return [[-x + k, y0 - y], [x - k, y0 - y], [x, y0 - y + k], [x, y0 + y - k], [x - k, y0 + y], [-x + k, y0 + y], [-x, y0 + y - k], [-x, y0 - y + k]]; };
  b.with({ color: PALE, mat: MAT.roof }, () => flat(b, big(3.4), z + 0.05));
  b.with({ color: SLATE, mat: MAT.roof }, () => flat(b, big(0), z + 0.1));
  // a dashed key along the border
  b.with({ color: SLATE }, () => { const o = big(1.7); o.forEach((p, i) => { const r = run(p, o[(i + 1) % 8]), n = Math.round(r.l / 1.9); for (let j = 0; j < n; j++) { const s = (j + 0.5) * r.l / n; b.poly([at(r.f, s - 0.55, -0.5, z + 0.09), at(r.f, s - 0.55, 0.5, z + 0.09), at(r.f, s + 0.55, 0.5, z + 0.09), at(r.f, s + 0.55, -0.5, z + 0.09)].reverse()); } }); });
  // the lattice, on the diagonals, clipped to the octagon
  const inside = big(0), lim = (x: number, y: number) => inside.every((p, i) => { const q = inside[(i + 1) % 8]; return (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]) >= 0; });
  b.with({ color: [214, 214, 206] }, () => {
    for (const e of [-1, 1]) for (let k = -12; k <= 12; k++) {
      const c = k * 6.2; let t0 = NaN, t1 = NaN;   // the line x = c + t, y = y0 + e t
      for (let t = -70; t <= 70; t += 0.25) if (lim(c + t, y0 + e * t)) { if (Number.isNaN(t0)) t0 = t; t1 = t; }
      if (!(t1 > t0 + 1)) continue;
      const w = 0.24, q: P3[] = [[c + t0 + w, y0 + e * t0 - e * w, z + 0.15], [c + t1 + w, y0 + e * t1 - e * w, z + 0.15], [c + t1 - w, y0 + e * t1 + e * w, z + 0.15], [c + t0 - w, y0 + e * t0 + e * w, z + 0.15]];
      b.poly(e > 0 ? q : q.reverse());
    }
  });
  const R = Q.fountain.ring - 0.7, r = Q.fountain.pool;
  b.with({ color: PALE }, () => flat(b, oct(R), z + 0.21));
  b.with({ color: [196, 176, 138] }, () => { const a = oct(R - 1.6), c = oct(r + 1.9); for (let i = 0; i < 8; i++) { const j = (i + 1) % 8, m = (p: P2, q: P2, t: number): P3 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, z + 0.27]; b.poly([m(c[i], c[j], 0.1), m(a[i], a[j], 0.1), m(a[i], a[j], 0.9), m(c[i], c[j], 0.9)]); } });
  b.lathe(0, y0, [[r + 0.5, z + 0.2], [r + 0.5, z + 0.75], [r, z + 0.75], [r, z + 0.4]], 40);
  b.with({ mat: MAT.water, color: WATER }, () => b.lathe(0, y0, [[r, z + 0.55], [0.001, z + 0.56]], 40));
  b.with({ color: BRONZE, mat: MAT.copper }, () => { b.lathe(0, y0, [[1.5, z + 0.5], [1.3, z + 1.0], [0.5, z + 1.3], [0.42, z + 2.1], [0.9, z + 2.6], [0.5, z + 3.2], [0.001, z + 3.8]], 12, [1, 1], 0, true); });
  b.with({ color: GREEN, mat: MAT.copper }, () => { for (const q of Q.beds) flat(b, q as P2[], z + 0.2); });
}

function boxes(): number[][] {
  const m = 2.2, out: number[][] = [], add = (a: Rect, z: number, z0?: number) => out.push(z0 === undefined ? [a[0] + m, a[1] + m, a[2] - m, a[3] - m, z] : [a[0] + m, a[1] + m, a[2] - m, a[3] - m, z, z0]);
  const c = C.at, cap = C.eave - ENT_C;
  add([c[0], c[1] + 7, c[2], c[3] - 7], C.eave - 0.4); add(c, C.eave - 0.4, cap + 0.8); add([c[0] + 8, c[1], c[2] - 8, c[3]], C.eave + 3);
  for (const [a, e] of [[G.at, G.eave], ...MUSEUM.pavilions.map(p => [p.at, p.eave])] as [Rect, number][]) {
    add([a[0] + 4.4, a[1], a[2] - 4.4, a[3]], e - 0.4); add(a, e - 0.4, e - ENT + 0.8); add([a[0], a[1] + 6, a[2], a[3] - 6], e + 2.2, e - 1);
  }
  for (const q of MUSEUM.wings) { add(q.at, q.eave - 0.4); add([q.at[0] + 6, q.at[1], q.at[2] - 6, q.at[3]], q.eave + 2.2); }
  return out;
}

export const MUSEUM_NEAR: NearModel = {
  id: 'art-museum-near', place: spec.place, square: [-100, -140, 100, 100], roofs: 'art-museum', reach: 160, height: 60, near: 3600, make: 6500, stands: [0, -142], clear: 1.2, terrace: T.upper,
  steps: b => { b.color = STONE; return steps(b); }, boxes,
};
