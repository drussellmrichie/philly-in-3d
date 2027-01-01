/**
 * Gable roofs (DESIGN.md 10.3). For a building whose roof class is pitched and
 * whose footprint is close to a rectangle, the walls stop at an eave below the building's height and a gable roof
 * stands on them: two slopes meeting at a ridge, and a gable at each end. The ridge is at the building's own height, so
 * nothing stands higher than the data says (the city's LiDAR `approx_hgt` lies within a metre of `max_hgt`, the
 * highest point, for most pre-1850 rows: it measures near the top of a roof, not its mean). The eave height and the
 * pitch are # heuristic. Illustrative detail (DESIGN.md 2, rule 8): with the switch off, no roof is drawn and every
 * building is its plain extrusion. The ridge runs as materials.ts already has it:
 * parallel to the street front for rows (the footprint's short axis), along the long axis for detached houses.
 * Footprints that are not close to a rectangle keep the flat top with its two tones.
 *
 * A building in measured pieces (scene/measured.ts) takes no roof by rule: over each piece's walls stand its measured slope and
 * the wall under it. Those are not illustrative, and are drawn with the switch off too (`byRule` false: they alone).
 *
 * The roof is built at load as a small layer of flat polygons in three dimensions, with their sunlit and shaded
 * tones worked out here from the scene's sun (the layer itself is not lit).
 */
import type { Layer } from '@deck.gl/core';
import type { LayerData } from '../../load';
import { cutRing, FORM, isMeasured, ROOF_N, roofOf, roofZ, type Ring } from '../measured';
import { NEAR_GRADE, SHADE, SKY_LIGHT, SUN_DIRECTION, SUN_LIGHT } from '../palette';
import { roofLit } from './roof_light';
import { Grow } from '../../let_go';
import { groupsOf, MATERIAL, materialOf, ROOF, roofClassOf, surfaceArrays } from './materials';
import { LookExtension, lookModule } from './uniforms';

/** Pitch of the slopes where the footprint allows it (degrees). # heuristic */
export const GABLE_PITCH_DEG = 35;
/** The roof takes at most this share of the building's height, and at most this many metres. # heuristic */
export const GABLE_RISE_MAX_SHARE = 0.3;
export const GABLE_RISE_MAX_M = 3.5;
/** A footprint gets a gable roof if it fills at least this share of its bounding rectangle. # heuristic */
export const GABLE_MIN_FILL = 0.82;
/** ... and if the rectangle's short side is within these limits (m). */
export const GABLE_MIN_SIDE_M = 3;
export const GABLE_MAX_SIDE_M = 18;

/** The lowest a measured slope's walls stop (m). */
export const MEASURED_EAVE_MIN_M = 1;
/** Under a measured slope, wall lower than this (m) is not drawn. */
const MEASURED_WALL_MIN_M = 0.05;

const K_DETACHED = 2;   // pipeline/kinds.py

export interface GableRoofs {
  /** Polygons (slopes and gables). */
  count: number;
  positions: Float32Array;       // xyz per vertex
  startIndices: Uint32Array;
  colors: Uint8Array;            // rgba per polygon
  /** The building each polygon belongs to, for the time filter. */
  owner: Uint32Array;
  /** Wall height per building: the eave for a building with a gable roof, its own height otherwise. */
  eave: Float32Array;
  roofed: number;
}

/** deck.gl's lighting for a surface colour and a unit normal: ambient 0.45, diffuse 0.6 (layers.ts `material`). */
function lit(rgb: readonly number[], n: [number, number, number]): [number, number, number] {
  const ndl = Math.max(0, -(n[0] * SUN_DIRECTION[0] + n[1] * SUN_DIRECTION[1] + n[2] * SUN_DIRECTION[2]));
  return [0, 1, 2].map(k => Math.min(255, rgb[k] * (0.45 * SKY_LIGHT.intensity * SKY_LIGHT.color[k] / 255
    + 0.6 * SUN_LIGHT.intensity * SUN_LIGHT.color[k] / 255 * ndl))) as [number, number, number];
}

/** A measured slope's tone: a flat roof's (roof_light.ts), brighter or darker as a painted slope is (buildings.ts bl_slopes). */
function slopeTone(roof: readonly number[], n: [number, number, number]): number[] {
  const at = (d: number) => 0.55 + 0.65 * Math.max(d, 0), [x, y, z] = SUN_DIRECTION;
  const k = at(-(n[0] * x + n[1] * y + n[2] * z)) / at(-z);
  return roofLit(roof.map(c => c * k));   // the slope's light first, so a pale roof turned to the sun is held as a flat one is
}
/** The wall under a measured slope, as buildings.ts shades and grades the walls it stands on at block scale: `wall` seen from (nx, ny), into
 *  `out`. It runs a million times a load, so in plain numbers. */
function wallTone(wall: readonly number[], nx: number, ny: number, out: number[]): void {
  const ndl = Math.max(0, -(nx * SUN_DIRECTION[0] + ny * SUN_DIRECTION[1] + 0 * SUN_DIRECTION[2])), up = 0.45 * SKY_LIGHT.intensity, sun = 0.6 * SUN_LIGHT.intensity;
  const sky = SKY_LIGHT.color, day = SUN_LIGHT.color, bounce = SHADE.bounce;
  const c0 = Math.min(255, wall[0] * (up * sky[0] / 255 + sun * day[0] / 255 * ndl)), c1 = Math.min(255, wall[1] * (up * sky[1] / 255 + sun * day[1] / 255 * ndl));
  const c2 = Math.min(255, wall[2] * (up * sky[2] / 255 + sun * day[2] / 255 * ndl)), l = c0 * 0.2126 + c1 * 0.7152 + c2 * 0.0722;
  const t = Math.max(0, Math.min(1, -(nx * SUN_DIRECTION[0] + ny * SUN_DIRECTION[1]) / SHADE.sunFull)), sh = 1 - t * t * (3 - 2 * t);
  const s0 = c0 + (Math.max(0, l + (c0 - l) * SHADE.chroma) * bounce[0] - c0) * sh, s1 = c1 + (Math.max(0, l + (c1 - l) * SHADE.chroma) * bounce[1] - c1) * sh;
  const s2 = c2 + (Math.max(0, l + (c2 - l) * SHADE.chroma) * bounce[2] - c2) * sh, m = s0 * 0.2126 + s1 * 0.7152 + s2 * 0.0722;
  out[0] = Math.min(255, (s0 + (m - s0) * NEAR_GRADE.desat) * NEAR_GRADE.dark);
  out[1] = Math.min(255, (s1 + (m - s1) * NEAR_GRADE.desat) * NEAR_GRADE.dark);
  out[2] = Math.min(255, (s2 + (m - s2) * NEAR_GRADE.desat) * NEAR_GRADE.dark);
}

const ruleCache = new WeakMap<LayerData, GableRoofs>(), bareCache = new WeakMap<LayerData, GableRoofs>();
export function gableRoofs(d: LayerData, byRule = true): GableRoofs {
  const cache = byRule ? ruleCache : bareCache;
  const hit = cache.get(d);
  if (hit) return hit;
  const kind = d.arrays.kind as Uint8Array, tier = d.arrays.tier as Uint8Array;
  const start = d.arrays.start as Float32Array, height = d.arrays.height as Float32Array;
  const pos = d.arrays.positions as Float32Array, si = d.arrays.startIndices as Uint32Array;
  const tones = surfaceArrays(d, byRule);
  const eave = new Float32Array(height);
  const P = new Grow(Float32Array), C = new Grow(Uint8Array), O = new Grow(Uint32Array), S = new Grow(Uint32Array);
  S.push(0);
  const tanP = Math.tan(GABLE_PITCH_DEG * Math.PI / 180);
  let roofed = 0;
  const corner = (x: number, y: number, z: number): void => { P.push(x); P.push(y); P.push(z); };
  /** Ring i's polygon through the corners just put. */
  const end = (i: number, rgb: readonly number[]): void => {
    C.push(rgb[0]); C.push(rgb[1]); C.push(rgb[2]); C.push(255); O.push(i); S.push(P.length / 3);
  };
  const poly = (i: number, pts: number[][], rgb: number[]) => {
    for (const p of pts) corner(p[0], p[1], p[2]);   // left open: a polygon without walls needs no closing vertex
    end(i, rgb);
  };
  const cornerZ: number[] = [], tone = [0, 0, 0];
  const { top } = groupsOf(d), measured = roofOf(d);
  for (let i = 0; i < d.count; i++) {
    if (isMeasured(measured, i)) {
      const m = measured!, form = m[i * ROOF_N + 1];
      if (form === FORM.flat) continue;
      const x0 = pos[si[i] * 2], y0 = pos[si[i] * 2 + 1];
      const later = tones.wall[i * 4 + 3] > 0;                     // the survey is of today: today's surfaces
      const w4 = later ? tones.wall : tones.color, r4 = later ? tones.roofB : tones.roofA, c = i * 4;
      const wall = [w4[c], w4[c + 1], w4[c + 2]], roof = [r4[c], r4[c + 1], r4[c + 2]];
      if (materialOf(kind[i], start[i], top[i]) === MATERIAL.brick) for (let k = 0; k < 3; k++) roof[k] = roof[k] * 0.88 + wall[k] * 0.12;
      const a0 = si[i], n = si[i + 1] - 1 - a0, z = (x: number, y: number) => Math.max(MEASURED_EAVE_MIN_M, roofZ(m, i, x - x0, y - y0));
      let low = Infinity;
      for (let v = 0; v < n; v++) low = Math.min(low, cornerZ[v] = z(pos[(a0 + v) * 2], pos[(a0 + v) * 2 + 1]));
      const e = eave[i] = low;         // the walls stop at the lowest corner
      const flat = (h: number) => (h - e > MEASURED_WALL_MIN_M ? h : e);
      const gx = m[i * ROOF_N + 2] / 1000, gy = m[i * ROOF_N + 3] / 1000, l = Math.hypot(gx, gy, 1), d = m[i * ROOF_N + 5] / 100, w = (x: number, y: number) => gx * (x - x0) + gy * (y - y0) - d;
      // the slope, or a gable's two: the outline cut along the ridge, so both stop on one line
      if (form === FORM.gable) {
        const one: Ring = { xy: [], w: [] };
        for (let v = 0; v < n; v++) { one.xy.push(pos[(a0 + v) * 2], pos[(a0 + v) * 2 + 1]); one.w.push(0); }
        const cut = cutRing(one, w, 1);
        for (let side = 0; side < 2; side++) for (const r of cut[side]) {
          for (let v = 0; v < r.w.length; v++) { const x = r.xy[v * 2], y = r.xy[v * 2 + 1]; corner(x, y, flat(z(x, y))); }
          const k = side ? -1 : 1;
          end(i, slopeTone(roof, [-k * gx / l, -k * gy / l, 1 / l]));
        }
      } else {
        for (let v = 0; v < n; v++) corner(pos[(a0 + v) * 2], pos[(a0 + v) * 2 + 1], flat(cornerZ[v]));
        end(i, slopeTone(roof, [-gx / l, -gy / l, 1 / l]));
      }
      for (let v = 0; v < n; v++) {   // the wall between the drawn walls' top and the slope, to the ridge where it crosses one (rings run clockwise)
        const q = v + 1 < n ? v + 1 : 0, px = pos[(a0 + v) * 2], py = pos[(a0 + v) * 2 + 1], qx = pos[(a0 + q) * 2], qy = pos[(a0 + q) * 2 + 1];
        const dx = qx - px, dy = qy - py, len = Math.hypot(dx, dy), a = w(px, py), b = w(qx, qy);
        const pz = flat(cornerZ[v]), qz = flat(cornerZ[q]), t = form === FORM.gable && a * b < 0 ? a / (a - b) : 0, rz = t ? flat(z(px + dx * t, py + dy * t)) : e;
        if (len < 0.05 || (pz === e && qz === e && rz === e)) continue;
        corner(px, py, e); corner(qx, qy, e);
        if (qz > e) corner(qx, qy, qz);
        if (rz > e) corner(px + dx * t, py + dy * t, rz);
        if (pz > e) corner(px, py, pz);
        wallTone(wall, -dy / len, dx / len, tone);
        end(i, tone);
      }
      roofed++;
      continue;
    }
    if (!byRule) continue;
    if (tier[i] === 1 || roofClassOf(kind[i], start[i], top[i]) !== ROOF.pitched) continue;
    let a = si[i], b = si[i + 1];
    if (b - a > 3 && pos[a * 2] === pos[(b - 1) * 2] && pos[a * 2 + 1] === pos[(b - 1) * 2 + 1]) b--;   // closed ring
    const n = b - a;
    if (n < 4 || n > 8) continue;
    let cx = 0, cy = 0;
    for (let v = a; v < b; v++) { cx += pos[v * 2]; cy += pos[v * 2 + 1]; }
    cx /= n; cy /= n;
    let sxx = 0, syy = 0, sxy = 0, area2 = 0;
    for (let v = a; v < b; v++) {
      const dx = pos[v * 2] - cx, dy = pos[v * 2 + 1] - cy;
      sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
      const w = v + 1 < b ? v + 1 : a;
      area2 += pos[v * 2] * pos[w * 2 + 1] - pos[w * 2] * pos[v * 2 + 1];
    }
    const major = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(major), uy = Math.sin(major);            // the long axis; (-uy, ux) is the short axis
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (let v = a; v < b; v++) {
      const dx = pos[v * 2] - cx, dy = pos[v * 2 + 1] - cy;
      const pu = dx * ux + dy * uy, pv = -dx * uy + dy * ux;
      u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); v0 = Math.min(v0, pv); v1 = Math.max(v1, pv);
    }
    const lu = u1 - u0, lv = v1 - v0;
    if (Math.abs(area2) / 2 < GABLE_MIN_FILL * lu * lv) continue;
    if (Math.min(lu, lv) < GABLE_MIN_SIDE_M || Math.min(lu, lv) > GABLE_MAX_SIDE_M) continue;
    // centre of the rectangle, and the ridge (R) and slope (S) axes with their half-lengths
    const ox = cx + ux * (u0 + u1) / 2 - uy * (v0 + v1) / 2, oy = cy + uy * (u0 + u1) / 2 + ux * (v0 + v1) / 2;
    const longIsU = lu >= lv;
    const ridgeAlongLong = kind[i] === K_DETACHED;             // rows: along the short axis (materials.ts ridgeOf)
    const ridgeIsU = ridgeAlongLong === longIsU;
    const rx = ridgeIsU ? ux : -uy, ry = ridgeIsU ? uy : ux, sx = ridgeIsU ? -uy : ux, sy = ridgeIsU ? ux : uy;
    const ha = (ridgeIsU ? lu : lv) / 2, hs = (ridgeIsU ? lv : lu) / 2;
    const h = height[i];
    const rise = Math.min(hs * tanP, GABLE_RISE_MAX_SHARE * h, GABLE_RISE_MAX_M);
    if (rise < 0.6) continue;
    const e = h - rise;
    eave[i] = e;
    roofed++;
    // tones as look/buildings.ts gives them: the roof class when built (a later covering is not drawn on gable roofs,
    // which are fixed geometry), a little warmer on brick
    const m = materialOf(kind[i], start[i], h);
    const wall: number[] = [...tones.color.subarray(i * 4, i * 4 + 3)];
    let roof: number[] = [...tones.roofA.subarray(i * 4, i * 4 + 3)];
    if (m === MATERIAL.brick) roof = roof.map((c, k) => c * 0.88 + wall[k] * 0.12);
    const at = (ka: number, ks: number, z: number) => [ox + rx * ha * ka + sx * hs * ks, oy + ry * ha * ka + sy * hs * ks, z];
    const nl = Math.hypot(rise, hs);
    poly(i, [at(-1, 1, e), at(1, 1, e), at(1, 0, h), at(-1, 0, h)], lit(roof, [sx * rise / nl, sy * rise / nl, hs / nl]));
    poly(i, [at(1, -1, e), at(-1, -1, e), at(-1, 0, h), at(1, 0, h)], lit(roof, [-sx * rise / nl, -sy * rise / nl, hs / nl]));
    poly(i, [at(-1, -1, e), at(-1, 1, e), at(-1, 0, h)], lit(wall, [-rx, -ry, 0]));
    poly(i, [at(1, 1, e), at(1, -1, e), at(1, 0, h)], lit(wall, [rx, ry, 0]));
  }
  const out: GableRoofs = { count: S.length - 1, positions: P.done(), startIndices: S.done(),
    colors: C.done(), owner: O.done(), eave, roofed };
  cache.set(d, out);
  return out;
}

const filterCache = new WeakMap<GableRoofs, Map<string, Float32Array>>();
/** Per-vertex [start, end] for the roofs, from the per-building filter values `fv` (cached per `key`). */
export function roofFilterValues(r: GableRoofs, fv: Float32Array, key: string): Float32Array {
  let m = filterCache.get(r);
  if (!m) { m = new Map(); filterCache.set(r, m); }
  let f = m.get(key);
  if (!f) {
    const si = r.startIndices;
    f = new Float32Array(si[r.count] * 2);
    for (let p = 0; p < r.count; p++) for (let v = si[p]; v < si[p + 1]; v++) { f[v * 2] = fv[r.owner[p] * 2]; f[v * 2 + 1] = fv[r.owner[p] * 2 + 1]; }
    m.set(key, f);
  }
  return f;
}

/** The roof rises with its building (DESIGN.md 10.1): its heights are scaled by the data filter's soft edge. */
export class RoofRiseExtension extends LookExtension {
  static extensionName = 'RoofRiseExtension';
  getShaders(this: Layer): object {
    return {
      modules: [lookModule],
      inject: {
        'vs:#main-end': /* glsl */ `
  if (dataFilter_value == 0.0) {
    gl_Position = vec4(0.0);
  } else {
    vec3 rf_p = vertexPositions;
    rf_p.z *= dataFilter_value;
#ifdef TG_BASE
    rf_p.z += tgBase;   // the building's base on the terrain (scene/terrain.ts)
#endif
    gl_Position = project_position_to_clipspace(rf_p, vertexPositions64Low, vec3(0.0), geometry.position);
  }
`,
      },
    };
  }
}
