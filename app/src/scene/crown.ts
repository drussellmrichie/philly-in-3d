/**
 * The measured trees' crown (scene/trees.ts): its meshes, and the rule that breaks it into lobes. A crown is a unit
 * sphere of directions; along each the surface stands where the outermost of CROWN_LOBES does, a few balls that overlap
 * inside the sphere, so the crown is a clump of rounded masses with creases between them, as a broadleaf tree's is; the
 * whole is fitted to the width (the mean over all headings) and height the LiDAR gave the tree. A rule, not a record of any tree's form (DESIGN.md 2 rule 8): with
 * illustrative detail off the crown is the plain rounded one. The lobes are broken again into clumps of leaves.
 *
 * On the page this is worked out once: the mesh's corners stand where the lobes do, and a small picture over the sphere
 * of directions (crownPicture) holds the way the leaves face and how open they are to the sky, so a pixel costs one
 * lookup, a crown takes about as many triangles as a smooth ball, and far crowns read the picture's smaller copies and do not
 * shimmer. Every tree then has one crown, seen from its own side. A film (film.ts) works it out for each tree, the
 * upper balls turned against the lower by the tree's hash and the clumps in the outline too, in a program of its own that the page never links (CROWN_GLSL, CROWN_FILM_GLSL).
 */
import { TREE_CROWN_BASE } from './streetsMeshes';

type V = [number, number, number];
/** Each ball: its centre in the unit sphere, and its radius. The centre's distance and the radius add to at most 1, and the
 *  crown's middle lies in every big ball, so each direction has one surface. The first CROWN_LOW go round the crown, the
 *  rest over its top (and one under it), and the small ones fill the deepest hollows. # heuristic */
export const CROWN_LOBES: [number, number, number, number][] = [
  [0.44, 0.00, -0.04, 0.555], [0.17, 0.39, -0.12, 0.54], [-0.36, 0.24, 0.02, 0.56], [-0.34, -0.27, -0.12, 0.55], [0.12, -0.42, 0.00, 0.56],
  [0.10, 0.02, 0.43, 0.555], [-0.17, 0.30, 0.27, 0.53], [-0.12, -0.29, 0.29, 0.52], [0.0, 0.0, -0.34, 0.52],
  [0.31, 0.36, 0.28, 0.34], [-0.40, -0.02, 0.39, 0.32], [0.39, -0.25, 0.27, 0.35],
];
export const CROWN_LOW = 5;

/** The crown's surface along a unit direction (its distance from the middle), as crown_at below; `turn` turns the upper balls. */
export function crownAt(d: V, turn: number): number { return crownSurface(d, turn)[3]; }

/** The same with the surface's normal: x, y, z, and the distance. The normal is right for `turn` 0 only (all the page needs). */
function crownSurface(d: V, turn: number): [number, number, number, number] {
  const c = Math.cos(turn), s = Math.sin(turn), u: V = [d[0] * c + d[1] * s, -d[0] * s + d[1] * c, d[2]];
  let best = 0, at: V = [0, 0, 0];
  for (let i = 0; i < CROWN_LOBES.length; i++) {
    const [x, y, z, r] = CROWN_LOBES[i], q = i < CROWN_LOW ? d : u, b = q[0] * x + q[1] * y + q[2] * z;
    const t = b + Math.sqrt(Math.max(r * r - (x * x + y * y + z * z) + b * b, 0));
    if (t > best) { best = t; at = [q[0] * t - x, q[1] * t - y, q[2] * t - z]; }
  }
  return [...unit(at), best];
}

const g = (x: number) => x.toFixed(4);
/** GLSL. `crown_at(d, turn)`: xyz the surface's normal and w its distance from the middle, along the unit direction d;
 *  `turn` is the cosine and sine of the upper balls' turn. */
export const CROWN_GLSL = /* glsl */ `
const vec4 CROWN_LOBES[${CROWN_LOBES.length}] = vec4[${CROWN_LOBES.length}](${CROWN_LOBES.map(l => `vec4(${l.map(g).join(', ')})`).join(', ')});
vec4 crown_at(vec3 d, vec2 turn) {
  vec3 u = vec3(d.x * turn.x + d.y * turn.y, d.y * turn.x - d.x * turn.y, d.z);
  float best = 0.0; vec3 n = d;
  for (int i = 0; i < ${CROWN_LOBES.length}; i++) {
    vec4 l = CROWN_LOBES[i];
    vec3 q = i < ${CROWN_LOW} ? d : u;
    float b = dot(q, l.xyz), t = b + sqrt(max(l.w * l.w - dot(l.xyz, l.xyz) + b * b, 0.0));
    if (t > best) { best = t; n = q * t - l.xyz; if (i >= ${CROWN_LOW}) n = vec3(n.x * turn.x - n.y * turn.y, n.x * turn.y + n.y * turn.x, n.z); }
  }
  return vec4(normalize(n), best);
}
`;

/** Clumps of leaves on the lobes: balls at jittered points of a grid, in two sizes (cells to a crown's
 *  half-width, and how far each stands out). # heuristic */
export const CLUMPS: [number, number][] = [[3.4, 0.13], [8.5, 0.05]];
/** By clump size: how far the leaves turn toward the way their clump faces; how near its edge (1 its middle, 0 its edge)
 *  the shade between clumps begins and ends; and how deep that shade is. # heuristic */
export const CLUMP_SHADE = [{ turn: 0.8, from: 0.10, to: 0.55, deep: 0.5 }, { turn: 0.55, from: 0.05, to: 0.50, deep: 0.4 }];
/** A film's third size, in the light only: sprays of leaves on the clumps, seen from a few tens of metres. # heuristic */
export const FILM_SPRAY = { k: 21, turn: 0.55, from: 0.05, to: 0.45, deep: 0.35 };
/** Where a crease between lobes begins and ends, as the surface's distance from the crown's middle. # heuristic */
export const CREASE: [number, number] = [0.74, 0.92];

/** The crown's picture: PICTURE_N texels square over the directions, folded flat as an octahedron (the crown's top at the
 *  middle, its underside at the corners); rgb the leaves' normal (0 to 255 for -1 to 1), a how open they are. */
export const PICTURE_N = 128;
export function crownPicture(n = PICTURE_N): Uint8Array {
  const out = new Uint8Array(n * n * 4), step = (a: number, b: number, x: number) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
  // each clump size's grid of jittered points, over the cube the crown stands in
  const grids = CLUMPS.map(([k], g) => {
    const half = Math.ceil(k) + 2, m = 2 * half, pts = new Float32Array(m * m * m * 3);
    for (let i = 0; i < pts.length; i++) { const s = Math.sin(i * 12.9898 + g * 78.233 + 4.1) * 43758.5453; pts[i] = 0.15 + 0.7 * (s - Math.floor(s)); }
    return { k, half, m, pts };
  });
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let x = (i + 0.5) / n * 2 - 1, y = (j + 0.5) / n * 2 - 1;
    const z = 1 - Math.abs(x) - Math.abs(y);
    if (z < 0) [x, y] = [(1 - Math.abs(y)) * (x < 0 ? -1 : 1), (1 - Math.abs(x)) * (y < 0 ? -1 : 1)];
    const d = unit([x, y, z]), s = crownSurface(d, 0);
    let nx = s[0], ny = s[1], nz = s[2], open = step(CREASE[0], CREASE[1], s[3]);
    grids.forEach(({ k, half, m, pts }, g) => {
      const px = d[0] * s[3] * k + half, py = d[1] * s[3] * k + half, pz = d[2] * s[3] * k + half;
      const cx = Math.floor(px), cy = Math.floor(py), cz = Math.floor(pz);
      let best = 9, ox = 0, oy = 0, oz = 0;
      for (let c = cz - 1; c <= cz + 1; c++) for (let b = cy - 1; b <= cy + 1; b++) for (let a = cx - 1; a <= cx + 1; a++) {
        const o = ((c * m + b) * m + a) * 3, ex = px - a - pts[o], ey = py - b - pts[o + 1], ez = pz - c - pts[o + 2], e = ex * ex + ey * ey + ez * ez;
        if (e < best) { best = e; ox = ex; oy = ey; oz = ez; }
      }
      const far = Math.sqrt(best), { turn, from, to, deep } = CLUMP_SHADE[g], w = turn / Math.max(far, 0.2);
      [nx, ny, nz] = unit([nx + ox * w, ny + oy * w, nz + oz * w]);
      open *= 1 - deep * (1 - step(from, to, 1 - Math.min(far, 1)));
    });
    out.set([nx * 127.5 + 127.5, ny * 127.5 + 127.5, nz * 127.5 + 127.5, open * 255], (j * n + i) * 4);
  }
  return out;
}

/** GLSL. `crown_leaves(d, px)`: the crown's picture (`crown_picture`) along the unit direction d, xyz the leaves' normal and w
 *  how open they are; px is how much of the unit sphere a pixel spans, which picks the picture's smaller copies. */
export const CROWN_PAGE_GLSL = /* glsl */ `
uniform sampler2D crown_picture;
vec4 crown_leaves(vec3 d, float px) {
  vec3 o = d / (abs(d.x) + abs(d.y) + abs(d.z));
  vec2 uv = o.z >= 0.0 ? o.xy : (1.0 - abs(o.yx)) * vec2(o.x < 0.0 ? -1.0 : 1.0, o.y < 0.0 ? -1.0 : 1.0);
  vec4 t = textureLod(crown_picture, uv * 0.5 + 0.5, clamp(log2(px * ${(PICTURE_N * 0.35).toFixed(1)}), 0.0, 4.0));
  return vec4(normalize(t.xyz * 2.0 - 1.0), t.w);
}
`;
/** GLSL. `crown_clump(p, seed)`: near a point of the crown, xyz from the nearest clump's middle to the point (in cells) and
 *  w how near that is, 1 at its middle to 0 at the edge. */
export const CROWN_FILM_GLSL = /* glsl */ `
vec3 crown_h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
vec4 crown_clump(vec3 p, float seed) {
  p += seed * 19.0 + 50.0;
  vec3 i = floor(p), f = p - i, to = vec3(0.0); float best = 9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = vec3(float(x), float(y), float(z)), o = f - c - 0.15 - 0.7 * crown_h3(i + c);
    float d = dot(o, o);
    if (d < best) { best = d; to = o; }
  }
  return vec4(to, 1.0 - min(sqrt(best), 1.0));
}
`;

// --- the meshes: a trunk, and the crown (colour alpha 0), whose normals are its unit directions ---

export interface TreeMesh { positions: Float32Array; normals: Float32Array; colors: Float32Array }
const TRUNK: V = [96 / 255, 84 / 255, 72 / 255];
const unit = (a: V): V => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** A sphere of directions: an icosahedron cut `cuts` times, its faces counter-clockwise from outside. */
function sphere(cuts: number): V[][] {
  const t = (1 + Math.sqrt(5)) / 2;
  const v = ([[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]] as V[]).map(unit);
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]].map(q => q.map(i => v[i]));
  const mid = (a: V, b: V) => unit([a[0] + b[0], a[1] + b[1], a[2] + b[2]]);
  for (let k = 0; k < cuts; k++) f = f.flatMap(([a, b, c]) => { const x = mid(a, b), y = mid(b, c), z = mid(c, a); return [[a, x, z], [x, b, y], [z, y, c], [x, y, z]]; });
  return f;
}

/** Half the width of points seen from the side, the mean over the headings. */
export function meanHalfWidth(points: V[]): number {
  let sum = 0;
  for (let k = 0; k < 24; k++) {
    const a = k / 24 * Math.PI, s = points.map(q => q[0] * Math.cos(a) + q[1] * Math.sin(a));
    sum += (Math.max(...s) - Math.min(...s)) / 2;
  }
  return sum / 24;
}

/** What fits the lobes to a crown's measured size in a film, whose meshes are fine enough to follow them: the scale across, and
 *  the scale and shift up. */
export function crownFit(): { across: number; up: number; lift: number } {
  const q: V[] = [];
  for (let i = 0; i < 2000; i++) {
    const z = 1 - (2 * i + 1) / 2000, a = i * Math.PI * (3 - Math.sqrt(5)), s = Math.sqrt(1 - z * z), d: V = [s * Math.cos(a), s * Math.sin(a), z], r = crownAt(d, 0);
    q.push([d[0] * r, d[1] * r, d[2] * r]);
  }
  const z = q.map(p => p[2]), low = Math.min(...z), up = 2 / (Math.max(...z) - low);
  return { across: 1 / meanHalfWidth(q), up, lift: -1 - low * up };
}

/** A tree of unit width and height: the page's near (80 crown triangles, 92 in all), its far (20 and 8), and a film's. The crown's
 *  positions are in units of half its width and half its height: on the lobes, or with `round` on the sphere. */
export function crownTree(cuts: number, sides: number, round = false): TreeMesh {
  const p: number[] = [], n: number[] = [], c: number[] = [];
  for (let i = 0; i < sides; i++) {
    const ring = (k: number, r: number, z: number): V => { const a = k / sides * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r, z]; };
    const a = ring(i, 0.035, 0), b = ring(i + 1, 0.035, 0), d = ring(i + 1, 0.02, 0.5), e = ring(i, 0.02, 0.5), m = unit([a[0] + b[0], a[1] + b[1], 0]);
    for (const q of [a, b, d, a, d, e]) { p.push(...q); n.push(...m); c.push(...TRUNK, 1); }
  }
  const at = sphere(cuts).flat(), on = at.map((q): V => { const r = round ? 1 : crownAt(q, 0); return [q[0] * r, q[1] * r, q[2] * r]; });
  // the few corners miss the lobes' tops, so the crown is fitted to its measured size: as wide, over all headings, and as tall
  const w = round ? 1 : 1 / meanHalfWidth(on), z = on.map(q => q[2]), low = Math.min(...z), high = Math.max(...z);
  on.forEach((q, i) => { p.push(q[0] * w, q[1] * w, round ? q[2] : (q[2] - low) / (high - low) * 2 - 1); n.push(...at[i]); c.push(0, 0, 0, 0); });
  return { positions: new Float32Array(p), normals: new Float32Array(n), colors: new Float32Array(c) };
}

/** A mesh with each corner kept once and an index to them, so the corners faces share are worked out once a tree. */
export function indexed(m: TreeMesh): TreeMesh & { indices: Uint16Array } {
  const at = new Map<string, number>(), keep: number[] = [], indices = new Uint16Array(m.positions.length / 3);
  for (let i = 0; i < indices.length; i++) {
    const v = [...m.positions.slice(3 * i, 3 * i + 3), ...m.normals.slice(3 * i, 3 * i + 3), ...m.colors.slice(4 * i, 4 * i + 4)];
    const key = v.map(q => Math.round(q * 1e5)).join();
    let k = at.get(key);
    if (k === undefined) { k = keep.length; at.set(key, k); keep.push(i); }
    indices[i] = k;
  }
  const take = (a: Float32Array, n: number) => new Float32Array(keep.flatMap(i => [...a.slice(n * i, n * i + n)]));
  return { positions: take(m.positions, 3), normals: take(m.normals, 3), colors: take(m.colors, 4), indices };
}

/** The crown's middle and half its height, as shares of the tree's. */
export const CROWN_HALF_H = (1 - TREE_CROWN_BASE) / 2, CROWN_MID = 1 - CROWN_HALF_H;
