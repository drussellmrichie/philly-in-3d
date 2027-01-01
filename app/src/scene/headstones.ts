/**
 * Standing headstones in the burial grounds near the eye (illustrative, DESIGN.md 2 rule 8; docs/osm_features.md section 2).
 * Where graves may stand is the pipeline's grave field (pipeline/osm_features.py: no path, building, wood, or water); the stones are
 * by rule, one at a share of the places along rows, in the row direction the layer carries. No stone here is a record of a
 * grave.
 *
 * The places are worked out here from the triangles already loaded, so the stones add nothing to the download. They are
 * the same places the lawn's shader paints from farther off (look/cemetery.ts), which fades its marks out where these stand.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { CEMETERY, cemeteryAngle, cemeteryHash, metaOf, STANDING, wander, type CemeteryMeta } from './look/cemetery';
import { HazeExtension } from './look/uniforms';
import { addProps, PROP_SHADOW, type Arrays } from './park_furniture';
import { StreetEntourageLayer, type StreetMode } from './streetsLayer';
import { Builder, type Mesh, type RGB } from './streetsMeshes';

/** Within this of the eye a stone has its own form and a shadow; from there to CEMETERY.standM it is a plain slab. # heuristic */
export const FORM_M = 60;
const STEP_M = 10, RAMP_M = 60, AHEAD_M = 150;
const C1 = -1 as const;

/** An outline in the stone's face (x across, z up; counter-clockwise from the front), `t` thick. */
function slab(b: Builder, o: number[][], t: number) {
  const h = t / 2, n = o.length;
  for (let i = 1; i < n - 1; i++) {
    b.tri([o[0][0], -h, o[0][1]], [o[i][0], -h, o[i][1]], [o[i + 1][0], -h, o[i + 1][1]], C1, [0, -1, 0]);
    b.tri([o[0][0], h, o[0][1]], [o[i + 1][0], h, o[i + 1][1]], [o[i][0], h, o[i][1]], C1, [0, 1, 0]);
  }
  for (let i = 1; i < n; i++) {      // not the foot, which is in the ground
    const j = (i + 1) % n;
    b.quad([o[i][0], -h, o[i][1]], [o[i][0], h, o[i][1]], [o[j][0], h, o[j][1]], [o[j][0], -h, o[j][1]], C1);
  }
}
const mesh = (f: (b: Builder) => void) => { const b = new Builder(); f(b); return b.done(); };

/** The stones' forms, in metres, the face along x. Sizes are # heuristic. */
export const STONES: Record<string, () => Mesh> = {
  slab: () => mesh(b => slab(b, [[-0.5, -0.2], [0.5, -0.2], [0.5, 1], [-0.5, 1]], 1)),       // a unit slab, sized by its instance
  tablet: () => mesh(b => slab(b, [[-0.3, -0.2], [0.3, -0.2], [0.3, 0.68], [0.17, 0.84], [-0.17, 0.84], [-0.3, 0.68]], 0.13)),
  block: () => mesh(b => { b.box(0, 0, -0.2, 0.95, 0.42, 0.2, C1); b.box(0, 0, 0.2, 0.74, 0.26, 0.86, C1); }),
  obelisk: () => mesh(b => {
    const sq = (r: number) => [[-r, -r], [r, -r], [r, r], [-r, r]];
    b.box(0, 0, -0.2, 0.8, 0.8, 0.5, C1); b.frustum(sq(0.24), 0.5, sq(0.15), 2.1, C1, null); b.frustum(sq(0.15), 2.1, sq(0.005), 2.35, C1, null);
  }),
  cross: () => mesh(b => { b.box(0, 0, -0.2, 0.6, 0.4, 0.22, C1); b.box(0, 0, 0.22, 0.15, 0.13, 1.4, C1); b.box(0, 0, 0.92, 0.62, 0.13, 1.07, C1); }),
};
/** Each form's share of the stones, and its size as a slab from farther off (across, thick, high). # heuristic */
export const FORMS: [string, number, [number, number, number]][] = [
  ['tablet', 0.76, [0.6, 0.13, 0.8]], ['block', 0.17, [0.8, 0.32, 0.86]], ['obelisk', 0.04, [0.42, 0.42, 2.1]], ['cross', 0.03, [0.3, 0.2, 1.3]],
];
/** The stones' tones by share: weathered marble, grey granite, brown and dark stone. # heuristic */
const TONES: [RGB, number][] = [[[206, 203, 194], 0.42], [[172, 171, 166], 0.3], [[142, 142, 142], 0.14], [[156, 136, 120], 0.08], [[92, 92, 96], 0.06]];
const byShare = <T extends readonly unknown[]>(rows: readonly T[], at: (r: T) => number, h: number): T => {
  for (const r of rows) { h -= at(r); if (h < 0) return r; }
  return rows[0];
};

export interface Graves { count: number; arrays: Record<string, ArrayLike<number>>; meta: CemeteryMeta }
/** One stone: its place, the way its row runs, and its row's and its own number, which its form and tone come from. */
export type Stone = [x: number, y: number, angle: number, row: number, place: number, form: number, across: number, high: number, turn: number, r: number, g: number, b: number];

/** One run of the layer (a tile's triangles of one kind and ground): its box, its triangles, and, once asked for, its stones. */
interface Patch { run: number; from: number; to: number; box: [number, number, number, number]; stones?: Stone[] }
const patches = new WeakMap<object, Patch[]>();

/** The grave field's runs, found once: only those near the eye are looked into, so there is no work away from a cemetery. */
function patchesOf(g: Graves): Patch[] {
  const had = patches.get(g.arrays);
  if (had) return had;
  const { startIndices: si, positions: p, kind, indices } = g.arrays, out: Patch[] = [], n = indices ? indices.length / 3 : g.count;
  // the runs' triangles are in the runs' order (parking_mesh.ts runsFrom), so one pass finds each run its own
  for (let run = 0, t = 0; run < g.count; run++) {
    const from = t;
    if (indices) while (t < n && indices[3 * t] < si[run + 1]) t++; else t++;
    if (kind[run] !== CEMETERY.field && kind[run] !== CEMETERY.fieldShaded) continue;
    const box: Patch['box'] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let v = si[run]; v < si[run + 1]; v++) {
      box[0] = Math.min(box[0], p[2 * v]); box[1] = Math.min(box[1], p[2 * v + 1]); box[2] = Math.max(box[2], p[2 * v]); box[3] = Math.max(box[3], p[2 * v + 1]);
    }
    out.push({ run, from, to: t, box });
  }
  patches.set(g.arrays, out);
  return out;
}

/** The stones within `r` of (x, y). Each run's are worked out once, and one run a little farther off is made ready each time. */
export function stonesNear(g: Graves, year: number, x: number, y: number, r: number): Stone[] {
  const { start, end } = g.arrays, out: Stone[] = [];
  let ahead: Patch | undefined;
  for (const q of patchesOf(g)) {
    if (start[q.run] >= year || end[q.run] <= year) continue;
    const d = Math.hypot(Math.max(q.box[0] - x, 0, x - q.box[2]), Math.max(q.box[1] - y, 0, y - q.box[3]));
    if (d >= r) { if (!q.stones && d < r + AHEAD_M) ahead ??= q; continue; }
    for (const s of q.stones ??= stonesOf(g, q)) if ((s[0] - x) ** 2 + (s[1] - y) ** 2 < r * r) out.push(s);
  }
  if (ahead) ahead.stones = stonesOf(g, ahead);
  return out;
}

/** Every place along the rows inside a run's triangles that has a stone. */
function stonesOf(g: Graves, q: Patch): Stone[] {
  const { startIndices: si, positions: p, angle, share, indices } = g.arrays, { rowM, pitchM, stoneW, stoneD } = g.meta, out: Stone[] = [], run = q.run;
  for (let t = q.from; t < q.to; t++) {
    const a = indices ? indices[3 * t] : si[t], b = indices ? indices[3 * t + 1] : a + 1, c = indices ? indices[3 * t + 2] : a + 2;
    const X = [p[2 * a], p[2 * b], p[2 * c]], Y = [p[2 * a + 1], p[2 * b + 1], p[2 * c + 1]];
    const full = share ? share[run] : g.meta.keep * 100, stray = wander(full), an = cemeteryAngle(angle[run]), ux = Math.cos(an), uy = Math.sin(an);
    const U = X.map((q, i) => q * ux + Y[i] * uy), V = X.map((q, i) => -q * uy + Y[i] * ux);
    // where a line along the rows at `w` lies in the triangle, each side counted in one of the two triangles that share it
    const span = (w: number): [number, number] => {
      let u0 = Infinity, u1 = -Infinity;
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3;
        if ((V[i] <= w) === (V[j] <= w)) continue;
        const u = U[i] + (U[j] - U[i]) * (w - V[i]) / (V[j] - V[i]);
        u0 = Math.min(u0, u); u1 = Math.max(u1, u);
      }
      return [u0, u1];
    };
    const lo = Math.min(...V), hi = Math.max(...V), left = Math.min(...U), right = Math.max(...U);
    for (let row = Math.floor((lo - stoneD / 2 - stray) / rowM); row * rowM + stoneD / 2 <= hi; row++) {
      const v = row * rowM + stoneD / 2, off = cemeteryHash(row, 0) * pitchM - stoneW / 2;
      if (v + stray < lo) continue;
      const whole = stray ? undefined : span(v);
      for (let k = Math.ceil(((whole?.[0] ?? left) + off) / pitchM); k * pitchM - off < (whole?.[1] ?? right); k++) {
        if (cemeteryHash(row, k) >= full / 100) continue;
        const u = k * pitchM - off, w = v + stray * cemeteryHash(row + 217, k + 119);
        if (!whole) { const [u0, u1] = span(w); if (u < u0 || u >= u1) continue; }
        const px = u * ux - w * uy, py = u * uy + w * ux;
        out.push([px, py, an, row, k, ...(full >= 100 ? ALIKE : formOf(row, k))]);
      }
    }
  }
  return out;
}

/** The stones of a ground whose places are all filled (a national cemetery): one pale tablet. # heuristic */
const ALIKE: [number, number, number, number, number, number, number] = [0, 0.8, 0.95, 0, 222, 220, 212];
/** A stone's form (its place in FORMS), sizes against its mesh, turn, and tone, from its row and place. */
function formOf(row: number, k: number): [number, number, number, number, number, number, number] {
  const h = (i: number) => cemeteryHash(row + 31 * i, k + 17 * i), big = 0.8 + 0.42 * h(3), l = 0.9 + 0.16 * h(5), tone = byShare(TONES, q => q[1], h(2))[0];
  return [FORMS.indexOf(byShare(FORMS, q => q[1], h(1))), big, big * (0.85 + 0.35 * h(4)), (h(6) - 0.5) * 0.14, tone[0] * l, tone[1] * l, tone[2] * l];
}

/** The stones as instances: the forms near the eye, and slabs beyond FORM_M. */
export function stoneArrays(stones: Stone[], x: number, y: number, r: number): Record<string, Arrays> {
  const names = [...FORMS.map(f => f[0]), 'slab'], far = FORMS.length, by: Stone[][] = names.map(() => []);
  for (const s of stones) by[(s[0] - x) ** 2 + (s[1] - y) ** 2 > FORM_M * FORM_M ? far : s[5]].push(s);
  const out: Record<string, Arrays> = {};
  by.forEach((v, f) => {
    const n = v.length;
    if (!n) return;
    const pos = new Float32Array(n * 3), head = new Float32Array(n), scale = new Float32Array(n * 3), a = new Uint8Array(n * 4).fill(255);
    for (let i = 0; i < n; i++) {
      const s = v[i], o = 3 * i;
      pos[o] = s[0]; pos[o + 1] = s[1]; head[i] = s[2] + s[8];
      if (f === far) {
        const size = FORMS[s[5]][2], rise = Math.min(1, Math.max(0.05, (r - Math.hypot(s[0] - x, s[1] - y)) / RAMP_M));      // the farthest come up out of the grass, so none pops in
        scale[o] = size[0] * s[6]; scale[o + 1] = size[1] * s[6]; scale[o + 2] = size[2] * s[7] * rise;
      } else { scale[o] = scale[o + 1] = s[6]; scale[o + 2] = s[7]; }
      a[4 * i] = s[9]; a[4 * i + 1] = s[10]; a[4 * i + 2] = s[11];
    }
    out[names[f]] = { length: n, attributes: {
      instancePositions: { value: pos, size: 3 }, instanceHeadings: { value: head, size: 1 }, instanceScales: { value: scale, size: 3 },
      instanceColors: { value: a, size: 4, normalized: true }, instanceColors2: { value: a, size: 4, normalized: true }, instanceShade: { value: new Float32Array(n), size: 1 },
    } };
  });
  return out;
}

/** A ground's wall (data/manual/cemeteries.yaml), its line in scene metres. */
export interface Wall { kind?: string; h: number; t: number; from: number; line: [number, number][] }
/** Walls are drawn in pieces about this long, each following the ground, within WALL_M of the eye. # heuristic */
const PIECE_M = 4, WALL_M = 900;
const FIELDSTONE: RGB[] = [[134, 126, 114], [116, 110, 102], [150, 141, 126], [124, 112, 98], [104, 100, 96]], COPING: RGB = [128, 78, 64];

/** One piece, a metre long, thick, and high, its length along x: rough stones on both faces, and bricks on edge along the top. */
export const wallPiece = (): Mesh => mesh(b => {
  const rows = 4, top = 0.86, deep = -0.5;
  for (const side of [-1, 1]) for (let r = 0; r < rows; r++) {
    const n = 6 + Math.floor(cemeteryHash(r, side + 5) * 3), z0 = r ? (r / rows) * top : deep, z1 = ((r + 1) / rows) * top;
    const at = (i: number) => (i === 0 || i === n ? i / n : (i + (cemeteryHash(r + 9 * side, i) - 0.5) * 0.6) / n) - 0.5;
    for (let i = 0; i < n; i++) b.quad([-side * at(i), side * 0.5, z0], [-side * at(i + 1), side * 0.5, z0], [-side * at(i + 1), side * 0.5, z1], [-side * at(i), side * 0.5, z1], FIELDSTONE[Math.floor(cemeteryHash(r + 3 * side, i + 40) * 5)]);
  }
  b.box(0, 0, top, 1, 1.16, 1, COPING);
  for (const e of [-0.5, 0.5]) b.quad([e, -0.5, deep], [e, 0.5, deep], [e, 0.5, top], [e, -0.5, top], FIELDSTONE[1]);
});

/** The same in brick, under a flat stone coping: a few tones of brick in courses, as the eye takes them from a few metres off. */
const BRICKS: RGB[] = [[134, 74, 60], [122, 66, 56], [146, 84, 68], [128, 78, 66], [112, 64, 56]], CAPSTONE: RGB = [196, 190, 176];
export const brickPiece = (): Mesh => mesh(b => {
  const rows = 12, n = 12, top = 0.94, deep = -0.5;
  for (const side of [-1, 1]) for (let r = 0; r < rows; r++) for (let i = 0; i < n; i++) {
    const z0 = r ? (r / rows) * top : deep, z1 = ((r + 1) / rows) * top, a = i / n - 0.5, e = (i + 1) / n - 0.5;
    b.quad([-side * a, side * 0.5, z0], [-side * e, side * 0.5, z0], [-side * e, side * 0.5, z1], [-side * a, side * 0.5, z1], BRICKS[Math.floor(cemeteryHash(r + 17 * side, i + 60) * 5)]);
  }
  b.box(0, 0, top, 1, 1.24, 1, CAPSTONE);
  for (const e of [-0.5, 0.5]) b.quad([e, -0.5, deep], [e, 0.5, deep], [e, 0.5, top], [e, -0.5, top], BRICKS[1]);
});

/** The walls' pieces as instances. */
export function wallArrays(walls: Wall[]): Arrays {
  const q: number[][] = [];
  for (const w of walls) for (let i = 1; i < w.line.length; i++) {
    const [ax, ay] = w.line[i - 1], [bx, by] = w.line[i], l = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.round(l / PIECE_M));
    for (let k = 0; k < n; k++) q.push([ax + (bx - ax) * (k + 0.5) / n, ay + (by - ay) * (k + 0.5) / n, Math.atan2(by - ay, bx - ax) + (k % 2) * Math.PI, l / n + 0.02, w.t, w.h]);
  }
  const n = q.length, white = new Uint8Array(4 * n).fill(255);
  return { length: n, attributes: {
    instancePositions: { value: new Float32Array(q.flatMap(p => [p[0], p[1], 0])), size: 3 }, instanceHeadings: { value: new Float32Array(q.map(p => p[2])), size: 1 },
    instanceScales: { value: new Float32Array(q.flatMap(p => p.slice(3))), size: 3 }, instanceColors: { value: white, size: 4, normalized: true },
    instanceColors2: { value: white, size: 4, normalized: true }, instanceShade: { value: new Float32Array(n), size: 1 },
  } };
}

let kept: { g: unknown; key: string; data: Record<string, Arrays> } | undefined;
let keptWall: { g: unknown; kinds: [form: string, make: () => Mesh, walls: Wall[], data: Arrays][] } | undefined;
const meshes: Record<string, Mesh> = {};
const haze = new HazeExtension(), hazeAlpha = new HazeExtension({ alpha: true });

/** The layers with the stones and the walls near the eye. */
export function withHeadstones(layers: Layer[], g: { count: number; arrays: Record<string, ArrayLike<number>>; meta?: unknown } | undefined,
  opt: { year: number; look: boolean; illustrative: boolean; origin: [number, number]; eye: [number, number, number]; shadows: number }): Layer[] {
  const R = CEMETERY.standM;
  if (!STANDING || !g?.count || !opt.look || !opt.illustrative || opt.eye[2] >= WALL_M) return layers;
  const solids: Layer[] = [], shadows: Layer[] = [];
  const add = (form: string, make: () => Mesh, data: Arrays, shadow: boolean) => {
    const mk = (id: string, mode: StreetMode, rest: object) => new StreetEntourageLayer({ id, data, mode, mesh: meshes[form] ??= make(), foot: [0.6, 0.2], blob: 0, pickable: false,
      coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0], ...rest } as never);
    // the id is in the terrain step's solid class (terrain.ts SOLID), so each stands on the drawn ground
    solids.push(mk(`street-grave-${form}-solid`, 'solid', { extensions: [haze], parameters: { cullMode: 'none' } }));
    if (shadow && opt.shadows > 0.01) shadows.push(mk(`street-grave-${form}-shadow`, 'shadow', { extensions: [hazeAlpha], opacity: 1, parameters: PROP_SHADOW }));
  };
  if (keptWall?.g !== g) {
    const walls = (g.meta as { walls?: Wall[] }).walls ?? [];
    const kinds = ([['wall', wallPiece, walls.filter(w => w.kind !== 'brick')], ['brickwall', brickPiece, walls.filter(w => w.kind === 'brick')]] as [string, () => Mesh, Wall[]][]).filter(k => k[2].length);
    keptWall = { g, kinds: kinds.map(k => [...k, wallArrays(k[2])]) };
  }
  for (const [form, make, walls, data] of keptWall!.kinds) if (walls.some(w => w.from < opt.year && w.line.some(p => Math.hypot(p[0] - opt.eye[0], p[1] - opt.eye[1]) < WALL_M))) add(form, make, data, true);
  if (opt.eye[2] >= R) return addProps(layers, solids, shadows);
  const [x, y] = [0, 1].map(i => Math.round(opt.eye[i] / STEP_M) * STEP_M), key = `${x},${y},${Math.floor(opt.year)}`;
  if (!kept || kept.g !== g || kept.key !== key) kept = { g, key, data: stoneArrays(stonesNear({ ...g, meta: metaOf(g.meta) }, opt.year, x, y, R), x, y, R) };
  for (const [form, data] of Object.entries(kept.data)) add(form, STONES[form], data, form !== 'slab');
  return addProps(layers, solids, shadows);
}
