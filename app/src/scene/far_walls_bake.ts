/**
 * The low buildings' far walls, worked out (scene/far_walls.ts has the whole story). A pure function of one tile's arrays,
 * run on a worker's thread: which walls can be seen at all, what of each, and its tone once its windows are too small to show.
 *
 * A wall against a neighbour is left out up to the neighbour's top; walls that go on in one line are one. The outlines are
 * the buildings' own, so a far wall stands where the near one stands and meets the same roof.
 *
 * The tone is the mean of what look/buildings.ts draws on that wall where the storeys are under two pixels: keep the two in
 * step. What turns with the view (the glass's reflection, the sun's glint) is left to the shader, so a wall carries the share
 * of it that is glass.
 */
import { SHADE, SKY_LIGHT, SUN_DIRECTION, SUN_LIGHT } from './palette';
import { FACADE } from './look/facade';
import { BAY_SHADE, FINISH, finishShare, PALE_FRONT } from './look/fronts';
import { roofLit } from './look/roof_light';

export interface FarWallsJob {
  key: number;
  /** The tile's outlines: vertex starts, XY a vertex, and each outline's wall height, base, and years standing. */
  starts: Uint32Array; xy: Float32Array; height: Float32Array; base: Float32Array; years: Float32Array;
  /** An outline's surfaces as the walls' shader takes them: the colour as built (rgba), surfWall (rgba), surfRoofA and surfRoofB (rgba), buildingLook (3). */
  fill: Uint8Array; wall: Uint8Array; roofA: Uint8Array; roofB: Uint8Array; look: Float32Array;
  /** Each outline's hash (look/buildings.ts sf_seed) as the graphics card works it out: fract(sin(x) * 43758) is another number in another precision. */
  seed?: Float32Array;
  /** Of each vertex, the code of the wall from it to the next. */
  code: Uint8Array;
  /** The first outline of each block (building_cut.ts Blocks), and the count at the end. */
  first: Uint32Array;
  /** The scene's year, and its fade. */
  year: number; fade: number;
  /** For trials (far_walls.ts `line`, `least`): how far a corner may lie off the line of two walls made one (m; LINE_M where not given), and the length under
   *  which a wall is left out (m; none where not given). */
  lineM?: number; leastLenM?: number;
}
export interface FarWallsResult {
  key: number;
  /** Four numbers a wall (packing below), and the first wall of each block with the count at the end. */
  data: Uint32Array; first: Uint32Array;
  /** Two numbers a vertex of the outlines, for the roofs: its place, and the roof's height and tone (packing below; NO_ROOF where none stands). */
  tops: Uint32Array;
  /** 1 for a block that must be drawn near: a building in it is part way through its fade. */
  busy: Uint8Array;
  /** 1 for a block whose roofs stay near: one of its flat roofs is over WIDE_ROOF_M2, where the near shader's patches of covering still show. */
  wide: Uint8Array;
  /** Metres from the scene's origin of the packed corner (0, 0), and a step (m). */
  x0: number; y0: number; step: number;
  /** For the checks: walls there were, and walls dropped as covered. */
  walls: number; covered: number; ms: number;
}

/** A wall's own light (layers.ts BUILDING_MATERIAL): ambient, and diffuse in the sun. */
const AMBIENT = [0, 1, 2].map(k => 0.45 * SKY_LIGHT.intensity * SKY_LIGHT.color[k] / 255);
const SUN = [0, 1, 2].map(k => 0.6 * SUN_LIGHT.intensity * SUN_LIGHT.color[k] / 255);
/** The year a later surface's byte counts from (look/materials.ts SURF_YEAR0), and how long it takes to come in (look/buildings.ts SWITCH_YEARS):
 *  here too, since those modules lead back to this one's users. */
export const YEAR0 = 1800, SWITCH_YEARS = 1.5;
/** A wall's height and base are packed in steps of this (m) from BASE_FROM. */
export const Z_STEP = 0.02, BASE_FROM = -100;
/** A roof's height is packed in steps of this (m) from BASE_FROM, in 12 bits, over its tone in 7, 7, and 6. */
export const TOP_STEP = 0.1, NO_ROOF = 0xffffffff;
/** A flat roof over this (m2) keeps its block's roofs near: the near shader lays patches of covering 9 by 22 m over a roof (palette.ts ROOF_CALM.sheetM),
 *  which show from far off on a roof several patches wide and not on a house's. # heuristic */
export const WIDE_ROOF_M2 = 600;
/** The glass's share is packed in 31 steps up to this. */
export const GLASS_MAX = 0.62;
/** How far outside a wall a neighbour is looked for (m), how much less than a neighbour's top a wall may start (m), the least
 *  height worth a wall (m), and how far a corner may lie off the line of two walls made one (m). # heuristic: all well
 *  under a pixel where these walls are drawn. */
const BESIDE_M = 0.4, UNDER_M = 0.3, LEAST_M = 0.5, LINE_M = 0.2;
/** The grid the neighbours are found by (m). */
const CELL_M = 24;

const clamp = (x: number, a: number, b: number): number => Math.min(b, Math.max(a, x));
const fract = (x: number): number => x - Math.floor(x);
const smooth = (a: number, b: number, x: number): number => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const lum = (c: number[]): number => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;

/** What of an outline's walls does not depend on the wall. */
interface House { tone: number[]; material: number; roofClass: number; seed: number; row: boolean; nx: number; ny: number; shop: boolean; model: boolean;
  frame: number[]; paint: number[]; windows: number; between: number; /** The ground floor's height where it shows darker (m; 0 none), and by how much. */ groundM: number; ground: number; baseTone: number[] | null; baseM: number; /** A front painted or refaced by rule (look/fronts.ts): its kind (0 none) and tone. */ finish: number; finishTone: number[]; top: number; roof: number[] }

const CORNICE: [number, number[]][] = [[0.38, [0.63, 0.62, 0.58]], [0.54, [0.30, 0.24, 0.20]], [0.68, [0.46, 0.46, 0.45]], [0.80, [0.19, 0.19, 0.19]], [0.92, [0.52, 0.47, 0.39]], [2, [0.22, 0.28, 0.25]]];

function houseOf(j: FarWallsJob, i: number): House {
  let code = j.look[i * 3]; const angle = j.look[i * 3 + 1], offset = j.look[i * 3 + 2], top = j.height[i];
  code -= Math.floor(code / 64 + 0.0078) * 64;
  const rest = Math.floor(code / 2 + 0.25), roofClass = rest % 4, material = Math.floor(rest / 4 + 0.0625), shop = code % 2 > 0.5;
  const seed = j.seed ? j.seed[i] : fract(Math.sin(offset * 0.0137 + angle * 91.7) * 43758.5453);
  const rgb = (a: Uint8Array): number[] => [a[i * 4] / 255, a[i * 4 + 1] / 255, a[i * 4 + 2] / 255];
  const fill = rgb(j.fill), later = rgb(j.wall), sy = j.wall[i * 4 + 3], wk = sy > 0 ? clamp((j.year - (YEAR0 + sy)) / SWITCH_YEARS, 0, 1) : 0;
  const tone = fill.map((v, k) => v + (later[k] - v) * wk), model = j.roofB[i * 4 + 3] >= 253;
  const b = fill.map(v => Math.floor(v * 255 + 0.5)), rk = 0.999 * fract(b[0] * 0.1347 + b[1] * 0.3719 + b[2] * 0.2293), k3 = fract(rk * 17.3);
  const frame = k3 < 0.80 ? [0.76, 0.76, 0.74] : k3 < 0.92 ? [0.17, 0.17, 0.16] : [0.42, 0.36, 0.28];
  let paint = CORNICE.find(([u]) => rk < u)![1];
  if (material > 1.5) paint = paint.map((v, k) => v + ([0.60, 0.57, 0.51][k] - v) * 0.75);
  // the window pattern by material, as FS_MAIN_END has it: storey, and the windows' share of a storey's wall
  let storey = 3.2, wu = 0.28, s0 = 0.30, s1 = 0.82, mode = 0;
  if (material === 1) { storey = 3.0; wu = 0.32; } else if (material === 2) { storey = 4.2; wu = 0.30; s0 = 0.22; s1 = 0.86; }
  else if (material === 3) { storey = 3.9; wu = 0.18; s0 = 0.28; } else if (material === 4) mode = 3; else if (material === 5) mode = 2;
  else if (material === 6) { if (seed < 0.5) { storey = 3.7; mode = 1; s0 = 0.40; s1 = 0.80; } else { storey = 3.6; wu = 0.14; s0 = 0.30; s1 = 0.80; } }
  else if (material >= 7) mode = 4;
  // a big front's order (look/facade.ts): its windows, and spandrels set back between piers in the second
  let between = 1;
  if (top >= FACADE.bigFromM && material < 3.5 && mode < 2) {
    const k1 = fract(seed * 31.7), [o1, o2, o3] = FACADE.orders, order = k1 < o1 ? 0 : k1 < o1 + o2 ? 1 : k1 < o1 + o2 + o3 ? 2 : 3;
    wu = FACADE.bays[order][1]; if (order < 3) { s0 = 0.26; s1 = 0.80; }
    if (order === 1) between = 1 - 0.30 * (1 - 2 * wu) + 0.05 * 2 * wu;
  }
  const share = (mode === 1 ? 1 : 1 - 2 * wu) * (s1 - s0) * (model ? 0.35 : 1);
  // the share of a wall that is window: the near shader's own once they are too fine to draw, which is the same at every height (its `winFar`)
  const windows = mode === 3 ? 0.95 : mode > 1 ? 0 : share;
  const bc = j.roofB[i * 4 + 3], based = bc > 0 && bc <= 200;
  const ra = rgb(j.roofA), rb = rgb(j.roofB), roof = ra.map((v, k) => { const t = v + (rb[k] - v) * wk; return material === 0 ? t + (tone[k] - t) * 0.04 : t; });
  return { tone, material, roofClass, seed, row: angle > 8, nx: Math.cos(angle), ny: Math.sin(angle), shop, model, frame, paint, windows, between, groundM: material === 4 || material === 5 || material > 6.5 ? 0 : shop && top > 4 ? 3.9 : top > FACADE.far.groundFromM ? storey * 1.05 : 0, ground: shop && top > 4 ? FACADE.far.shop : FACADE.far.ground,
    baseTone: based ? later : null, baseM: based ? bc * 0.05 : 0, finish: bc >= FINISH.front && bc <= FINISH.upper ? bc : 0, finishTone: later, top, roof };
}

/** The tone of an outline's flat roof, as look/buildings.ts draws it where its seams and stains are too small; a pitched one with no slopes of its own
 *  (the slopes are a layer of theirs) takes the mean of the two its ridge would part (lod.ts). */
function roofTone(h: House): number[] {
  const c = roofLit(h.roof.map(v => v * 255 * (1 + (h.seed - 0.5) * 0.22)));
  if (h.roofClass > 0) return c;
  const p = 35 * Math.PI / 180, L = SUN_DIRECTION.map(v => -v), side = (k: number): number => 0.55 + 0.65 * Math.max((h.nx * L[0] + h.ny * L[1]) * Math.sin(p) * k + L[2] * Math.cos(p), 0);
  return c.map(v => v * 0.5 * (side(1) + side(-1)) / (0.55 + 0.65 * Math.max(L[2], 0)));
}
/** Whether a wall of this code shows its building's darker ground floor: a street front, or one not judged. */
const grounded = (h: House, code: number): boolean => h.groundM > 0 && (code === 0 || code === 1);
/** The tone of an outline's wall that runs (dx, dy), from `from` metres up to its top: rgb 0 to 1, and the share that is glass. */
function wallTone(h: House, code: number, dx: number, dy: number, from: number): [number, number, number, number] {
  const L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, sx = -SUN_DIRECTION[0], syy = -SUN_DIRECTION[1];
  const lamb = Math.max(0, nx * sx + ny * syy), span = Math.max(h.top - from, 0.01), top = h.top;
  let c = h.tone.map((v, k) => v * (AMBIENT[k] + SUN[k] * lamb));
  // out of the sun a wall keeps its material's colour (palette.ts SHADE)
  const sh = 1 - smooth(0, SHADE.sunFull, nx * sx + ny * syy), shaded = (c: number[], pale = 0, l = lum(c)): number[] => (sh > 0 ? c.map((v, k) => v + (Math.max(l + (v - l) * (SHADE.chroma + (PALE_FRONT.chroma - SHADE.chroma) * pale), 0) * (SHADE.bounce[k] + (PALE_FRONT.bounce[k] - SHADE.bounce[k]) * pale) - v) * sh) : c);
  const lit0 = c;
  c = shaded(c);
  let wc = code; const based = wc === 255 || wc === 1, step = wc === 254;
  if (wc === 255) wc = 3; if (step) wc = 2;
  // the step of a measured roof is by now near its roof's own tone (look/buildings.ts ROOF_STEP)
  if (step) { const r = roofLit(h.roof.map(v => v * 255)); c = c.map((v, k) => v + (r[k] / 255 * 0.86 - v) * 0.85); }
  const long = h.row && Math.abs(dx * h.nx + dy * h.ny) > 0.8 * L;
  const blankTo = wc > 3.5 ? wc - 4 : wc === 2 ? 1e4 : wc === 1 ? 0 : long ? 1e4 : 0, front = wc < 0.5 ? 0.5 : wc === 1 ? 1 : 0;
  if (based && h.baseTone) { const k = clamp((h.baseM - from) / span, 0, 1); c = c.map((v, q) => v * (1 + (h.baseTone![q] / Math.max(h.tone[q], 0.02) - 1) * k)); }
  if (wc === 1 && h.finish) { const s = finishShare(h.finish, top, L, from); const f = shaded(lit0.map((v, q) => v * h.finishTone[q] / Math.max(h.tone[q], 0.02)), smooth(PALE_FRONT.from, PALE_FRONT.full, lum(h.finishTone))); c = c.map((v, q) => (v + (f[q] - v) * s.paint) * (1 - BAY_SHADE * s.shade)); }
  const lit = FACADE.light[0] + FACADE.light[1] * lamb;
  let glass = 0;
  if (blankTo < top) {
    const up = Math.max(from, blankTo), s = h.windows * (top - up) / span;
    if (h.material === 4) {   // a glass front: its body, and what it reflects
      const body = clamp(0.34 / Math.max(lum(c), 0.01), 0.55, 0.95);
      c = c.map(v => v * body * 0.45); glass = GLASS_MAX;
    } else {
      if (h.material < 3.5 || h.material > 5.5) { const k = 1 + FACADE.far.side * (front < 0.25 ? -1 : front > 0.75 ? 1 : 0); c = c.map(v => v * k); }
      const w = 1.1, t = 1.7, m = clamp(2 * FACADE.sashM / w + 2 * FACADE.sashM / t, 0, 0.4), b = FACADE.blinds * 0.5 * 0.55;
      const blind = [0.52, 0.50, 0.45];
      c = c.map((v, k) => v * h.between * (1 - s) + s * (m * h.frame[k] * lit + (1 - m) * b * blind[k] * lit));
      glass = s * (1 - m) * (1 - b);
    }
  }
  // the cornice of a flat roof before 1950 over a street front, else a parapet's coping
  if (h.roofClass > 0 && h.material < 3.5 && !step) {
    if (h.roofClass === 1 && front > 0.25 && blankTo <= top) {
      const q = Math.min(1, clamp(top * 0.05, 0.45, 1.1) / span);
      c = c.map((v, k) => (v * (1 - q) + q * h.paint[k] * lit * (0.34 * 1.18 + 0.66 * 0.79)) * (1 - 0.34 * q * 0.5)); glass *= 1 - q;
    } else { const q = Math.min(1, 0.16 / span); c = c.map((v, k) => v * (1 - 0.8 * q) + 0.8 * q * [0.50, 0.49, 0.47][k] * lit); }
  }
  // the darker foot: the mean of mix(0.86, 1, smoothstep(0, 2.5, y)) over what stands above `from`
  const k = 1 - 0.14 * footUnder(from) / span;
  return [c[0] * k, c[1] * k, c[2] * k, glass * k];
}
/** The integral of 1 - smoothstep(0, 2.5, y) from `from` up. */
const footUnder = (from: number): number => { const t = clamp(from / 2.5, 0, 1); return 2.5 * (0.5 - (t - t * t * t + t * t * t * t / 2)); };

/** The far walls of a tile. */
export function bakeFarWalls(j: FarWallsJob): FarWallsResult {
  const at0 = performance.now(), { starts, xy, height, base, years, code } = j, n = starts.length - 1, nb = j.first.length - 1;
  const standing = new Uint8Array(n), busy = new Uint8Array(nb), wide = new Uint8Array(nb);
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = 0; k < nb; k++) for (let i = j.first[k]; i < j.first[k + 1]; i++) {
    const riseQ = Math.floor(j.look[i * 3] / 64 + 0.0078), a = years[i * 2], z = years[i * 2 + 1];
    if (a > j.year || z < j.year || !(height[i] > 0) || starts[i + 1] - starts[i] < 4) continue;
    standing[i] = 1;
    if (a + Math.max(riseQ * 0.25, j.fade) > j.year || z < j.year + j.fade) busy[k] = 1;
    for (let v = starts[i]; v < starts[i + 1]; v++) { const x = xy[v * 2], y = xy[v * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (!(x1 >= x0)) return { key: j.key, data: new Uint32Array(0), first: new Uint32Array(nb + 1), tops: new Uint32Array(starts[n] * 2).fill(NO_ROOF), busy, wide, x0: 0, y0: 0, step: 1, walls: 0, covered: 0, ms: 0 };
  // the outlines by the cells they lie over: counts, then lists
  const W = Math.floor((x1 - x0) / CELL_M) + 1, H = Math.floor((y1 - y0) / CELL_M) + 1, at = new Uint32Array(W * H + 1), box = new Float32Array(n * 4);
  const cells = (i: number, f: (q: number) => void): void => {
    const a = Math.floor((box[i * 4] - x0) / CELL_M), b = Math.floor((box[i * 4 + 1] - y0) / CELL_M), c = Math.floor((box[i * 4 + 2] - x0) / CELL_M), d = Math.floor((box[i * 4 + 3] - y0) / CELL_M);
    for (let y = b; y <= d; y++) for (let x = a; x <= c; x++) f(y * W + x);
  };
  for (let i = 0; i < n; i++) if (standing[i]) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let v = starts[i]; v < starts[i + 1]; v++) { const x = xy[v * 2], y = xy[v * 2 + 1]; if (x < a) a = x; if (x > c) c = x; if (y < b) b = y; if (y > d) d = y; }
    box[i * 4] = a; box[i * 4 + 1] = b; box[i * 4 + 2] = c; box[i * 4 + 3] = d;
    cells(i, q => { at[q + 1]++; });
  }
  for (let q = 0; q < W * H; q++) at[q + 1] += at[q];
  const list = new Uint32Array(at[W * H]), fillAt = at.slice();
  for (let i = 0; i < n; i++) if (standing[i]) cells(i, q => { list[fillAt[q]++] = i; });
  const inside = (i: number, x: number, y: number): boolean => {
    let c = false;
    for (let v = starts[i]; v < starts[i + 1] - 1; v++) {
      const ay = xy[v * 2 + 1], by = xy[v * 2 + 3];
      if (ay > y !== by > y && x < ((xy[v * 2 + 2] - xy[v * 2]) * (y - ay)) / (by - ay) + xy[v * 2]) c = !c;
    }
    return c;
  };
  /** How high (above the terrain's zero) the neighbours of a stretch of outline `i`'s wall stand, at the least of three places along it. */
  const cover = (i: number, ax: number, ay: number, dx: number, dy: number, L: number): number => {
    let least = Infinity;
    for (let t = 0; t < 3; t++) {
      const s = t === 0 ? 0.12 : t === 1 ? 0.5 : 0.88, x = ax + dx * s - (dy / L) * BESIDE_M, y = ay + dy * s + (dx / L) * BESIDE_M;
      let top = -Infinity; const cx = Math.floor((x - x0) / CELL_M), cy = Math.floor((y - y0) / CELL_M);
      if (cx >= 0 && cy >= 0 && cx < W && cy < H) for (let q = at[cy * W + cx]; q < at[cy * W + cx + 1]; q++) {
        const o = list[q], z = base[o] + height[o];
        // a flat roof lies up to a metre under its walls' top (look/facade.ts parapet); its own wall stands there, so the top counts
        if (o !== i && z > top && x >= box[o * 4] && x <= box[o * 4 + 2] && y >= box[o * 4 + 1] && y <= box[o * 4 + 3] && inside(o, x, y)) top = z;
      }
      if (top < least) least = top;
      if (least <= base[i] + UNDER_M) return -Infinity;
    }
    return least;
  };
  const lineM = j.lineM ?? LINE_M, leastLen = Math.max(0.05, j.leastLenM ?? 0);
  const step = Math.max(x1 - x0, y1 - y0, 1) / 65535, out: number[] = [], first = new Uint32Array(nb + 1), tops = new Uint32Array(starts[n] * 2).fill(NO_ROOF);
  let walls = 0, covered = 0;
  const px = (x: number): number => Math.round((x - x0) / step), py = (y: number): number => Math.round((y - y0) / step);
  for (let k = 0; k < nb; k++) {
    for (let i = j.first[k]; i < j.first[k + 1]; i++) {
      if (!standing[i]) continue;
      const h = houseOf(j, i), b = base[i], top = b + height[i], e = starts[i + 1] - 1, sd = Math.min(7, Math.floor(h.seed * 8));
      walls += e - starts[i];
      {
        const c = roofTone(h), down = h.roofClass > 0 ? clamp(height[i] * FACADE.parapet.share, FACADE.parapet.minM, FACADE.parapet.maxM) : 0, z = clamp(Math.round((top - down - BASE_FROM) / TOP_STEP), 0, 4094);
        const word = ((z << 20) | (Math.round(clamp(c[0], 0, 255) * 127 / 255) << 13) | (Math.round(clamp(c[1], 0, 255) * 127 / 255) << 6) | Math.round(clamp(c[2], 0, 255) * 63 / 255)) >>> 0;
        for (let v = starts[i]; v <= e; v++) { tops[v * 2] = (px(xy[v * 2]) | (py(xy[v * 2 + 1]) << 16)) >>> 0; tops[v * 2 + 1] = word; }
        if (h.roofClass > 0 && !wide[k]) { let a2 = 0; for (let v = starts[i]; v < e; v++) a2 += xy[v * 2] * xy[v * 2 + 3] - xy[v * 2 + 2] * xy[v * 2 + 1]; if (Math.abs(a2) > 2 * WIDE_ROOF_M2) wide[k] = 1; }
      }
      for (let v = starts[i]; v < e;) {
        // this wall, and those that go on in its line with the same code
        const ax = xy[v * 2], ay = xy[v * 2 + 1];
        let w = v + 1;
        for (; w < e && code[w] === code[v] && w - v < 12; w++) {
          const dx = xy[w * 2 + 2] - ax, dy = xy[w * 2 + 3] - ay, L = Math.hypot(dx, dy);
          if (L < 0.05) break;
          let ok = true;
          for (let q = v + 1; ok && q <= w; q++) { const rx = xy[q * 2] - ax, ry = xy[q * 2 + 1] - ay, along = (rx * dx + ry * dy) / L; ok = Math.abs(rx * dy - ry * dx) / L < lineM && along > 0 && along < L; }
          if (!ok) break;
        }
        const from = v; v = w;
        const bx = xy[w * 2], by = xy[w * 2 + 1], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy);
        if (L < leastLen) { if (L >= 0.05) covered++; continue; }
        const cv = L > 0.6 ? cover(i, ax, ay, dx, dy, L) : -Infinity;
        const foot = cv > -Infinity ? cv - UNDER_M : b;
        if (top - foot - (cv > -Infinity ? UNDER_M : 0) < (cv > -Infinity ? LEAST_M : 0.05)) { covered++; continue; }
        const c = wallTone(h, code[from], dx, dy, foot - b), up = grounded(h, code[from]) && height[i] > h.groundM ? h.groundM : 0;
        // a darker ground floor is a wall of its own under the rest, whose mean stays what it was
        const a = up ? h.ground : 0, over = 1 + a * up / height[i], band = up > foot - b + 0.3 ? b + up : -Infinity;
        const put = (z0: number, z1: number, k: number): void => { out.push((px(ax) | (py(ay) << 16)) >>> 0, (px(bx) | (py(by) << 16)) >>> 0, (clamp(Math.round((z0 - BASE_FROM) / Z_STEP), 0, 65535) | (clamp(Math.round((z1 - BASE_FROM) / Z_STEP), 0, 65535) << 16)) >>> 0,
          (Math.round(clamp(c[0] * k, 0, 1) * 255) | (Math.round(clamp(c[1] * k, 0, 1) * 255) << 8) | (Math.round(clamp(c[2] * k, 0, 1) * 255) << 16)
            | ((Math.round(clamp(c[3] * k / GLASS_MAX, 0, 1) * 31) | (sd << 5)) << 24)) >>> 0); };
        if (band > foot) { put(foot, band, over * (1 - a)); put(band, top, over); } else put(foot, top, over);
      }
    }
    first[k + 1] = out.length / 4;
  }
  return { key: j.key, data: Uint32Array.from(out), first, tops, busy, wide, x0, y0, step, walls, covered, ms: performance.now() - at0 };
}
