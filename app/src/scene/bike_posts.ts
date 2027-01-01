/**
 * Flexible posts in the buffers of separated bike lanes (docs/road_markings.md section 3). Which lanes have a buffer is
 * the City's record (pipeline/markings.py, styles 4 and 23); the posts are by rule along its middle, at the Complete
 * Streets Handbook's spacing (4.5.6: "32' when adjacent to on-street parking, and 16' for non-parking"), so they go with
 * the illustrative switch (DESIGN.md 2 rule 8). Some real buffers have concrete, planters, or nothing where these stand.
 *
 * The places are worked out here from the markings already loaded, so the posts add nothing to the download. They are
 * drawn as the park furniture is (park_furniture.ts), within POSTS_M of the eye.
 */
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';
import { HazeExtension } from './look/uniforms';
import { near, type Arrays } from './park_furniture';
import { StreetEntourageLayer } from './streetsLayer';
import { KINDS, type Mesh, type RGB } from './streetsMeshes';

/** How far from the eye the posts are drawn (m): one is about a pixel wide at 1080p there. # heuristic */
export const POSTS_M = 220;
const STEP_M = 40;
const FT = 0.3048;
/** Post spacing by the buffer's style: 4 beside traffic, 23 beside parked cars (Handbook 4.5.6). */
export const SPACING_M: Record<number, number> = { 4: 16 * FT, 23: 32 * FT };
/** A marking vertex under the ground is stored this far down (pipeline/terrain.py TUNNEL_CODE_OFFSET; terrain.ts). */
const HIDDEN = -10000;
const WHITE: [RGB, RGB] = [[232, 232, 226], [232, 232, 226]];

export interface MarkingArrays { count: number; arrays: Record<string, ArrayLike<number>> }
export type Post = [x: number, y: number, heading: number];

/** The posts of every buffer drawn in `year`, along its middle: the row centred on the buffer, so its ends match. Where
 *  the street runs in a tunnel its paint is hidden, and no post stands on the ground over it. */
export function postsOf(m: MarkingArrays, year: number): Post[] {
  const { style, start, end, startIndices: si, positions: p, tgz } = m.arrays, out: Post[] = [];
  for (let i = 0; i < m.count; i++) {
    const every = SPACING_M[style[i]];
    if (!every || start[i] >= year || end[i] <= year) continue;
    let length = 0;
    for (let v = si[i] + 1; v < si[i + 1]; v++) length += Math.hypot(p[2 * v] - p[2 * v - 2], p[2 * v + 1] - p[2 * v - 1]);
    const n = Math.floor(length / every);
    let next = (length - n * every) / 2, at = 0;
    for (let v = si[i] + 1; v < si[i + 1]; v++) {
      const x = p[2 * v - 2], y = p[2 * v - 1], dx = p[2 * v] - x, dy = p[2 * v + 1] - y, d = Math.hypot(dx, dy);
      const open = !tgz || (tgz[v - 1] > HIDDEN && tgz[v] > HIDDEN);
      for (; d > 0 && next <= at + d; next += every) if (open) out.push([x + dx * (next - at) / d, y + dy * (next - at) / d, Math.atan2(dy, dx)]);
      at += d;
    }
  }
  return out;
}

let all: { m: MarkingArrays; year: number; posts: Post[] } | undefined;
let kept: { posts: Post[]; key: string; data: Arrays } | undefined;
let mesh: Mesh | undefined;
const haze = new HazeExtension();

/** The layers with the posts near the eye, before the labels. */
export function withPosts(layers: Layer[], m: MarkingArrays | undefined, opt: { year: number; look: boolean; illustrative: boolean; origin: [number, number]; eye: [number, number, number] }): Layer[] {
  if (!m || !opt.look || !opt.illustrative || opt.eye[2] >= POSTS_M) return layers;
  const year = Math.floor(opt.year);
  if (!all || all.m !== m || all.year !== year) all = { m, year, posts: postsOf(m, year) };
  const [x, y] = [0, 1].map(i => Math.round(opt.eye[i] / STEP_M) * STEP_M), key = `${x},${y}`;
  if (!kept || kept.posts !== all.posts || kept.key !== key) kept = { posts: all.posts, key, data: near(all.posts, WHITE, x, y, POSTS_M) };
  if (!kept.data.length) return layers;
  // the id is in the terrain step's solid class (terrain.ts SOLID), so each stands on the drawn ground
  const layer = new StreetEntourageLayer({ id: 'street-bike-post-solid', data: kept.data, mode: 'solid', mesh: mesh ??= KINDS.post.mesh(), foot: KINDS.post.foot, blob: 0,
    pickable: false, coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: [opt.origin[0], opt.origin[1], 0],
    extensions: [haze], parameters: { cullMode: 'none' } } as never) as Layer;
  const at = layers.findIndex(l => /labels$/.test(l.id.split('#')[0]));
  return at < 0 ? [...layers, layer] : [...layers.slice(0, at), layer, ...layers.slice(at)];
}
