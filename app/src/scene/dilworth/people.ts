/**
 * The people of Dilworth Park's winter scene (winter.ts): skaters going round the rink, people walking through the park,
 * people sitting at the tables and on the benches, and people standing at the rail, in line for skates, on the terrace, in twos to fives on the
 * plaza, and in the garden. Everyone's place is a function of the clock's seconds and their own number, so a frame is the
 * same whenever it is drawn. The walkers' starts are worked out so that no two ever meet (tools/make_dilworth_winter.py).
 * Metres in City Hall's own axes, headings from its east.
 */
import { ICE_M, PAVING_M, places, rinkGround, rounded, seats, WINTER, type Ground } from './winter';
import type { P2, RGB } from '../detail/build';

export const WALK = 0, SKATE = 1, STAND = 2, SPIN = 3, SIT = 4, WAVE = 5;
/** Values per person that change with the clock: x, y, z, heading, stride phase, how (WALK..), height over the figure's. */
export const LIVE = 7;
/** How somebody looks. */
export interface Folk { scale: number; coat: RGB; legs: RGB; skin: RGB; hat: RGB }
export interface Person extends Folk { how: number; pace: number; at: (t: number) => [number, number, number] }   // x, y, heading
const hash = (i: number, k: number) => { const v = Math.sin(i * 91.7 + k * 217.3 + 3.1) * 43758.5453; return v - Math.floor(v); };

// winter coats: about one in three dark, as in the photographs, and the rest in colours that carry from the air  # heuristic
const COATS: RGB[] = [[214, 46, 48], [38, 88, 168], [240, 176, 44], [30, 132, 112], [46, 48, 58], [136, 62, 138], [226, 220, 208], [70, 152, 206], [234, 116, 44], [66, 118, 64], [236, 96, 142], [36, 38, 48], [28, 44, 84], [128, 190, 72], [116, 42, 54], [188, 150, 108], [92, 98, 108], [198, 52, 92]];
const LEGS: RGB[] = [[44, 54, 82], [38, 40, 46], [72, 84, 110], [92, 80, 68], [56, 58, 62]];
const HATS: RGB[] = [[240, 236, 226], [214, 50, 52], [44, 98, 178], [244, 186, 58], [58, 56, 64], [48, 146, 112], [226, 118, 160], [240, 128, 52], [104, 70, 46], [48, 36, 30]];   // the last two pass for hair
const SKINS: RGB[] = [[232, 193, 160], [198, 139, 103], [143, 93, 62], [217, 167, 126], [107, 68, 48], [240, 205, 176]];

/** The point `s` metres round a closed loop, and the way it runs there. */
export function along(path: P2[], lens: number[], s: number): [number, number, number] {
  const L = lens[lens.length - 1]; s = ((s % L) + L) % L;
  let i = 1; while (i < lens.length - 1 && lens[i] < s) i++;
  const a = path[i - 1], b = path[i % path.length], t = (s - lens[i - 1]) / Math.max(lens[i] - lens[i - 1], 1e-6);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, Math.atan2(b[1] - a[1], b[0] - a[0])];
}
function lengths(p: P2[]): number[] { const out = [0]; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; out.push(out[i] + Math.hypot(q[0] - p[i][0], q[1] - p[i][1])); } return out; }

/** There and back along a line at an even pace, keeping to the right, with a half circle at each end. */
export function thereAndBack(a: P2, b: P2, lane: number): { path: P2[]; lens: number[] } {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]), u: P2 = [(b[0] - a[0]) / l, (b[1] - a[1]) / l], path: P2[] = [], n = 8;
  const p = (s: number, d: number) => path.push([a[0] + u[0] * s + u[1] * d, a[1] + u[1] * s - u[0] * d]);
  for (let i = 0; i <= n; i++) { const t = Math.PI * i / n; p(l + lane * Math.sin(t), lane * Math.cos(t)); }
  for (let i = 0; i <= n; i++) { const t = Math.PI * i / n; p(-lane * Math.sin(t), -lane * Math.cos(t)); }
  return { path, lens: lengths(path) };
}

let made: Person[] | undefined;
/** `n` more people's looks, from the same wardrobe (a film's sidewalks: film_streets.ts). */
export const folkOf = (n: number, from: number): Folk[] => Array.from({ length: n }, (_, j) => {
  const i = from + j, pick = <T,>(a: T[], k: number) => a[Math.floor(hash(i, k) * a.length)];
  return { scale: hash(i, 1) < 0.08 ? 0.68 + 0.12 * hash(i, 2) : 0.94 + 0.12 * hash(i, 2), coat: pick(COATS, 3), legs: pick(LEGS, 4), hat: pick(HATS, 5), skin: pick(SKINS, 6) };
});
export function people(): Person[] {
  if (made) return made;
  const out: Person[] = [], R = WINTER.rink, C = WINTER.cabin;
  const add = (how: number, at: Person['at'], child = 0.12, pace = 0) => {
    const i = out.length, pick = <T,>(a: T[], k: number) => a[Math.floor(hash(i, k) * a.length)];
    out.push({ how, at, pace, scale: hash(i, 1) < child ? 0.68 + 0.12 * hash(i, 2) : 0.94 + 0.12 * hash(i, 2), coat: pick(COATS, 3), legs: pick(LEGS, 4), hat: pick(HATS, 5), skin: pick(SKINS, 6) });
  };
  WINTER.skaters.forEach(([inset, v, n], k) => {
    const path = rounded(R.x, R.y, R.w, R.l, R.corner, -Math.min(inset, R.corner - 0.8)).map(([x, y]): P2 => {
      const m = Math.max(0, inset - (R.corner - 0.8)); return [x - Math.sign(x - R.x) * m, y - Math.sign(y - R.y) * m]; }), lens = lengths(path), L = lens[lens.length - 1];
    for (let i = 0; i < n; i++) {
      const s0 = (i + 0.45 * hash(i, 20 + k)) / n * L, w = hash(i, 30 + k) * 6.28;
      // half a metre of sway across the lane is a skater's own; the pace is the lane's, so nobody runs into the next
      add(SKATE, t => { const [x, y] = along(path, lens, s0 + v * t), a = along(path, lens, s0 + v * t - 0.5), b = along(path, lens, s0 + v * t + 0.9), h = Math.atan2(b[1] - a[1], b[0] - a[0]), q = 0.16 * Math.sin(t * 1.9 + w); return [x - q * Math.sin(h), y + q * Math.cos(h), h]; }, 0.25);
    }
  });
  for (const [dx, dy, w] of [[0.3, 6.5, 2.6], [-0.8, -4, -1.9]]) add(SPIN, t => [R.x + dx + 0.25 * Math.sin(t * 0.4), R.y + dy + 0.4 * Math.cos(t * 0.3), t * w], 0);
  const [near, wide] = WINTER.walk_lanes;
  WINTER.walks.forEach(([a, b, , laps], k) => {
    const own = thereAndBack(a as P2, b as P2, near), beside = thereAndBack(a as P2, b as P2, wide), turns = (laps as number) / WINTER.walk_period_s;
    for (const [s0, two] of WINTER.walkers[k]) for (const { path, lens } of two ? [own, beside] : [own]) {
      const L = lens[lens.length - 1];
      // (somebody beside them is on the outside, abreast on the straight, and often a child)
      add(WALK, t => along(path, lens, (s0 + turns * t) % 1 * L), path === own.path ? 0.06 : 0.45, L * turns);
    }
  });
  const stand = (x: number, y: number, tx: number, ty: number, child = 0.12) => { const i = out.length, h = Math.atan2(ty - y, tx - x) + (hash(i, 7) - 0.5) * 0.5; add(hash(i, 9) < 0.06 ? WAVE : STAND, t => [x, y, h + 0.12 * Math.sin(t * 0.5 + i)], child); };
  // at the rail, on the deck, close together in places, and clear of the posts
  const rail = rounded(R.x, R.y, R.w, R.l, R.corner, 0.62), rl = lengths(rail), n = WINTER.watchers;
  for (let i = 0; i < n; i++) { const u = i / n, [x, y] = along(rail, rl, (u + 0.011 * Math.sin(u * 44) + 0.25 * hash(i, 60) / n) * rl[rl.length - 1]); stand(x, y, x + (R.x - x) * 0.2, y + (R.y - y) * 0.2, 0.25); }
  // round the terrace's tables and fires
  const ty = (C.y0 + R.y + R.l / 2 + R.deck) / 2, cx = (C.x0 + C.x1) / 2;
  for (let i = 0; i < 7; i++) for (let k = 0; k < 3; k++) { const a = i * 1.3 + k * 2.1, r = i % 2 ? 1.15 : 0.78, x = cx + (i - 3) * 2.9; stand(x + r * Math.cos(a), ty + r * Math.sin(a), x, ty); }
  // in line for skates, and at the tents
  { const [a, b, count] = WINTER.line as [P2, P2, number]; for (let i = 0; i < count; i++) { const u = i / (count - 1); stand(a[0] + (b[0] - a[0]) * u + 0.3 * (hash(i, 90) - 0.5), a[1] + (b[1] - a[1]) * u, a[0], a[1] + 6, 0.2); } }
  WINTER.tents.forEach(([x0, y0, , y1], i) => { const q = i ? 2 : 8; for (let k = 0; k < q; k++) stand(x0 - 0.26 - 0.06 * hash(k, 70 + i), y0 + (y1 - y0) * (k + 0.5) / q, x0 + 2, y0 + (y1 - y0) * (k + 0.45) / q); });
  // in twos to fives, facing one another
  WINTER.groups.forEach(([x, y, count], i) => { const r = 0.42 + 0.07 * count, a0 = 6.28 * hash(i, 91); for (let k = 0; k < count; k++) { const a = a0 + 6.2832 * (k + 0.3 * (hash(k, 92 + i) - 0.5)) / count; stand(x + r * Math.cos(a), y + r * Math.sin(a), x, y, 0.28); } });
  const G = WINTER.garden, mid = (G.x0 + G.x1) / 2, step = (G.y1 - G.y0) / G.rows;
  for (let i = 1; i < G.rows; i++) for (const e of [-1, 1]) for (const d of i % 2 ? [0] : [0, 0.75]) stand(mid + e * (2.6 + 3.0 * hash(i, 80 + e) + d), G.y0 + i * step, mid + e * 3, G.y0 + i * step + (i % 2 ? 3 : -3), 0.3);
  // at the tables
  const sit = ([x, y, h]: [number, number, number], i: number) => add(SIT, t => [x, y, h + 0.05 * Math.sin(t * 0.4 + i)], 0.15);
  seats().forEach((q, i) => { if (hash(i, 93) < WINTER.seated) sit(q, i); });
  // on the benches in company more often than alone: the places come in threes, more of them empty or full than not
  places().forEach((q, i) => { if (0.6 * hash(Math.floor(i / 3), 95) + 0.4 * hash(i, 94) < WINTER.benched) sit(q, i); });
  return (made = out);
}

/** Everyone at a time, written into `out` (LIVE values each), standing on the ground `g` (over the scene's base). */
export function placePeople(t: number, g: Ground, out: Float32Array = new Float32Array(people().length * LIVE)): Float32Array {
  const ice = rinkGround(g) + ICE_M + 0.045, R = WINTER.rink, deck = rinkGround(g) + 0.2;
  people().forEach((p, i) => {
    const [x, y, h] = p.at(t), o = i * LIVE, onDeck = Math.abs(x - R.x) < R.w / 2 + R.deck && Math.abs(y - R.y) < R.l / 2 + R.deck;
    out[o] = x; out[o + 1] = y; out[o + 2] = p.how === SKATE || p.how === SPIN ? ice : onDeck ? deck : g(x, y) + PAVING_M - 0.03; out[o + 3] = h;
    out[o + 4] = (t * (p.how === WALK ? 4.4 * p.pace / Math.sqrt(p.scale) : p.how === SKATE ? 3.3 : 1) + hash(i, 8) * 6.2832) % 6.2832;
    out[o + 5] = p.how; out[o + 6] = p.scale;
  });
  return out;
}

// ---- the figure -----------------------------------------------------------------------------------------------------
/** What a vertex belongs to: 0 the body, 1 and 2 the left and right leg, 3 and 4 the arms, 5 the shadow. */
export interface Figure { positions: Float32Array; normals: Float32Array; parts: Float32Array; indices: Uint16Array }
export const FIGURE_M = 1.74;
/** One figure facing +x, 1.74 m tall, its colours by slot (0 coat, 1 legs, 2 skin, 3 hat, 4 shoes, 5 hair). */
export function figure(): Figure {
  const pos: number[] = [], nrm: number[] = [], par: number[] = [], idx: number[] = [];
  type Ring = [number, number, number, number, number];   // z, x, y, radius fore and aft, radius across
  const tube = (rings: Ring[], part: number, slot: number, n = 9) => {
    const v0 = pos.length / 3;
    rings.forEach(([z, x, y, rx, ry], i) => {
      const a = rings[Math.max(0, i - 1)], b = rings[Math.min(rings.length - 1, i + 1)], dr = ((b[3] + b[4]) - (a[3] + a[4])) / 2, dz = b[0] - a[0] || 1e-3, l = Math.hypot(dr, dz), up = -dr / l * Math.sign(dz), hz = Math.abs(dz) / l;
      for (let k = 0; k < n; k++) { const t = 2 * Math.PI * k / n, c = Math.cos(t), s = Math.sin(t); pos.push(x + rx * c, y + ry * s, z); nrm.push(c * hz, s * hz, up); par.push(part, slot); }
    });
    for (let i = 0; i + 1 < rings.length; i++) for (let k = 0; k < n; k++) { const a = v0 + i * n + k, b = v0 + i * n + (k + 1) % n; idx.push(a, b, b + n, a, b + n, a + n); }
  };
  const ball = (x: number, y: number, z: number, rx: number, ry: number, rz: number, part: number, slot: number, from = -1, m = 6, n = 9) =>
    tube(Array.from({ length: m + 1 }, (_, i): Ring => { const a = Math.asin(from) + (Math.PI / 2 - Math.asin(from)) * i / m, c = Math.max(Math.cos(a), 0.02); return [z + rz * Math.sin(a), x, y, rx * c, ry * c]; }), part, slot, n);
  // the shadow first: a square the shader lays along the light
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(u, v, 0); nrm.push(0, 0, 1); par.push(5, 0); }
  idx.push(0, 1, 2, 0, 2, 3);
  for (const [part, y] of [[1, 0.092], [2, -0.092]]) {
    tube([[0.07, 0, y, 0.052, 0.05], [0.22, -0.005, y, 0.062, 0.058], [0.36, -0.005, y, 0.068, 0.062], [0.48, 0.004, y, 0.066, 0.064], [0.6, 0.004, y, 0.078, 0.072], [0.78, 0, y, 0.09, 0.084], [0.96, 0, y * 0.9, 0.1, 0.09]], part, 1);
    ball(0.05, y, 0.045, 0.145, 0.056, 0.062, part, 4, -0.7, 4);
    tube([[0.0, 0.03, y, 0.15, 0.007], [-0.045, 0.03, y, 0.16, 0.007]], part, 5, 4);   // a blade, under the ground on foot
  }
  tube([[0.72, 0, 0, 0.15, 0.2], [0.78, 0, 0, 0.155, 0.202], [0.96, 0, 0, 0.142, 0.184], [1.08, 0, 0, 0.136, 0.172], [1.26, 0.006, 0, 0.142, 0.196], [1.38, 0, 0, 0.122, 0.196], [1.44, 0, 0, 0.09, 0.14], [1.475, 0, 0, 0.055, 0.06]], 0, 0, 12);
  ball(0.012, 0, 1.6, 0.095, 0.08, 0.118, 0, 2, -1, 7, 10);
  ball(-0.02, 0, 1.612, 0.1, 0.09, 0.118, 0, 5, -0.8, 6, 10);            // hair, behind the face
  tube([[1.43, 0, 0, 0.1, 0.1], [1.47, 0.006, 0, 0.106, 0.104], [1.52, 0.004, 0, 0.084, 0.084]], 0, 3);   // a scarf
  ball(-0.004, 0, 1.645, 0.108, 0.096, 0.108, 0, 3, 0.05, 5, 10); ball(-0.004, 0, 1.768, 0.03, 0.03, 0.03, 0, 3, -1, 4, 6);
  for (const [part, y] of [[3, 0.225], [4, -0.225]]) {
    tube([[1.425, 0, y * 0.86, 0.04, 0.03], [1.39, 0, y * 0.97, 0.062, 0.05], [1.26, 0, y, 0.056, 0.05], [1.12, 0, y * 1.03, 0.05, 0.047], [0.98, 0, y * 1.04, 0.045, 0.042], [0.88, 0, y * 1.04, 0.04, 0.038]], part, 0);
    ball(0.004, y * 1.04, 0.84, 0.042, 0.032, 0.055, part, 3, -1, 4, 7);
  }
  return { positions: new Float32Array(pos), normals: new Float32Array(nrm), parts: new Float32Array(par), indices: new Uint16Array(idx) };
}
