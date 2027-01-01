/**
 * The major bridges as landmark structures (DESIGN.md 6.5, "Bridges"; pipeline/bridges.py): towers, anchorages, piers,
 * arches, and stone arcades from sourced dimensions, and the members drawn by rule over them (cables, hangers, truss
 * chords and webs), as boxes in `landmark_bridges.json`.
 *
 * Each box is a ring of corners in scene metres with, per corner, a bottom and a top given as a carrier height `c`
 * (relief: it scales with the ground's exaggeration) and an offset `o` over it (built: it stays true), as the profiles
 * of the raised lines are (scene/terrain.ts, `tgZ` and `tgO`). A bottom with no carrier (BOX_ON_GROUND) stands on the
 * drawn ground there. The drawn height is c * exag + o, so a tower over the Delaware keeps its true height over the
 * water and a member hung from a deck stays on the deck as drawn, at any exaggeration. The boxes are resolved here
 * into the form elevated.ts gives its decks (a base of H / exag and a height), so they draw through the same layer
 * types (`rail-deck`, `rail-supports`) and one shader program.
 *
 * Levels (`lvl`):
 * - 0, measured: placed from sourced dimensions (towers, anchorages, piers, arches, arcades, a street bridge's deck);
 *   drawn always, as a landmark's parts are.
 * - 1, drawn by rule and seen from afar (main cables, truss chords, arch ribs' bracing): illustrative detail.
 * - 2, drawn by rule and fine (suspenders, truss webs, spandrel columns): illustrative detail, only from NEAR_ZOOM on.
 * Nothing here moves a date, a deck, or a height of anything else (DESIGN.md 2 rule 8). `suppress` are the stretches
 * of each bridge whose supports the landmark draws: the generic bents (elevated.ts) stand nowhere in them.
 */
import { groundAt, terrainState, TUNNEL_CODE_OFFSET, type TerrainData } from './terrain';
import { CLASH_YEAR, type Boxes } from './elevated';

export const NEAR_ZOOM = 14.5;   // fine members (level 2) are left out below this zoom: a 1 m member is under a pixel
export const BOX_ON_GROUND = -9999;
/** Box colours by `mat` (pipeline/bridges.py MATERIALS, same order): the landmark tint where no source states one. */
export const BRIDGE_MATERIALS = ['landmark', 'steel', 'stone', 'concrete', 'steel_light', 'bronze', 'paint_blue', 'paint_green'] as const;

export interface LandmarkBridgeData {
  count: number;
  si: number[];          // per box, its first corner; count + 1 entries
  xy: number[];          // per corner, x and y in scene metres
  bot: number[];         // per corner, c and o of the bottom (c = BOX_ON_GROUND: on the drawn ground)
  top: number[];         // per corner, c and o of the top
  start: number[]; end: number[]; mat: number[]; lvl: number[];   // per box
  suppress?: number[][];  // rings (x, y, x, y, ...) where no generic support stands
  own_piers?: number[][]; // rings along the street bridges, whose raised street keeps its slab and parapets but takes no generic posts
  bridges?: { id: string; name: string }[];
}

export interface LandmarkBridgeBoxes { levels: [Boxes, Boxes, Boxes]; filter: [Float32Array, Float32Array, Float32Array] }

/** The boxes of each level, resolved at the current exaggeration, with per-vertex start and end years. */
export function landmarkBridgeBoxes(d: LandmarkBridgeData, t: TerrainData | null): LandmarkBridgeBoxes {
  const ex = terrainState.exag;
  const out = [0, 1, 2].map(() => ({ si: [0] as number[], pos: [] as number[], z: [] as number[], el: [] as number[], f: [] as number[], kind: [] as number[] }));
  for (let b = 0; b < d.count; b++) {
    const o = out[Math.max(0, Math.min(2, d.lvl[b]))];
    const a = d.si[b], e = d.si[b + 1];
    // clockwise, as SolidPolygonLayer is told (_windingOrder CW)
    let area = 0;
    for (let k = a; k < e; k++) {
      const n = k + 1 < e ? k + 1 : a;
      area += d.xy[k * 2] * d.xy[n * 2 + 1] - d.xy[n * 2] * d.xy[k * 2 + 1];
    }
    const order: number[] = [];
    for (let k = 0; k < e - a; k++) order.push(area > 0 ? e - 1 - k : a + k);
    order.push(order[0]);
    // deck.gl draws the wall from vertex v to v + 1 with vertex v's elevation and z (instanced), and the top face with
    // each vertex's own: where the corners' heights differ, the walls stand above or below the top as wedges. So a box
    // on the ground (a pier on a valley's side) takes one base, the lowest corner's ground as drawn, and one height,
    // its uphill side buried in the slope; any base is given as is, not lifted onto the ground (the terrain's tunnel
    // path, TUNNEL_CODE_OFFSET), so a corner under a bank is buried rather than raised.
    const onGround = (k: number) => d.bot[k * 2] <= BOX_ON_GROUND && d.bot[k * 2 + 1] === 0;
    const flat = !!t && order.every(onGround);
    let base = Infinity, topSum = 0;
    if (flat) {
      for (let j = 0; j < order.length - 1; j++) {
        const k = order[j], x = d.xy[k * 2], y = d.xy[k * 2 + 1];
        // a base on the ground takes the higher of today's ground and the ground before any dated cut (elevated.ts)
        const g = Math.max(groundAt(t!, x, y, 9999), groundAt(t!, x, y, 0));
        base = Math.min(base, g);
        const ct = d.top[k * 2], ot = d.top[k * 2 + 1];
        topSum += ct <= BOX_ON_GROUND ? g + ot : ct * ex + ot;
      }
    }
    const flatEl = flat ? Math.max(0, topSum / (order.length - 1) - base) : 0;
    for (const k of order) {
      const x = d.xy[k * 2], y = d.xy[k * 2 + 1];
      const cb = d.bot[k * 2], ob = d.bot[k * 2 + 1], ct = d.top[k * 2], ot = d.top[k * 2 + 1];
      o.pos.push(x, y);
      if (flat) {
        o.z.push(base / ex - TUNNEL_CODE_OFFSET); o.el.push(flatEl);
      } else if (t) {
        const g = Math.max(groundAt(t, x, y, 9999), groundAt(t, x, y, 0));
        const zb = cb <= BOX_ON_GROUND ? g + ob : cb * ex + ob;
        const zt = ct <= BOX_ON_GROUND ? g + ot : ct * ex + ot;
        o.z.push(zb / ex - TUNNEL_CODE_OFFSET); o.el.push(Math.max(0, zt - zb));
      } else {
        const zb = cb <= BOX_ON_GROUND ? ob : cb * ex + ob;
        const zt = ct <= BOX_ON_GROUND ? ot : ct * ex + ot;
        o.z.push(cb <= BOX_ON_GROUND && ob === 0 ? BOX_ON_GROUND : zb / ex); o.el.push(Math.max(0, zt - Math.max(zb, 0)));
      }
      o.f.push(d.start[b], d.end[b]); o.kind.push(d.mat[b]);
    }
    o.si.push(o.pos.length / 2);
  }
  const boxes = out.map(o => ({
    count: o.si.length - 1, startIndices: Uint32Array.from(o.si), positions: Float32Array.from(o.pos),
    tgZ: Float32Array.from(o.z), elevation: Float32Array.from(o.el), src: new Uint32Array(o.pos.length / 2), kind: Uint8Array.from(o.kind),
  })) as [Boxes, Boxes, Boxes];
  return { levels: boxes, filter: out.map(o => Float32Array.from(o.f)) as [Float32Array, Float32Array, Float32Array] };
}

/** The measured boxes (level 0: a street bridge's deck, piers, and abutments; towers, anchorages, arches) standing in
 *  CLASH_YEAR, as solids for elevated.ts clashTest: no generic support passes through one. */
export function landmarkSolids(b: LandmarkBridgeBoxes | null | undefined): { boxes: Boxes; keep: (i: number) => boolean; name: string }[] {
  if (!b) return [];
  const boxes = b.levels[0], f = b.filter[0];
  return [{ boxes, name: 'landmark bridge', keep: i => {
    const v = boxes.startIndices[i];
    return f[v * 2] <= CLASH_YEAR && f[v * 2 + 1] > CLASH_YEAR;
  } }];
}

/** Whether a point is in a stretch whose supports a landmark bridge draws (`suppress`). */
export function onLandmarkBridge(d: LandmarkBridgeData | null | undefined): (x: number, y: number) => boolean {
  return inRings(d?.suppress ?? []);
}

/** Whether a point is along a street bridge, which stands on its own piers (`own_piers`). */
export function onOwnPiers(d: LandmarkBridgeData | null | undefined): (x: number, y: number) => boolean {
  return inRings(d?.own_piers ?? []);
}

function inRings(rings: number[][]): (x: number, y: number) => boolean {
  if (!rings.length) return () => false;
  const boxes = rings.map(r => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < r.length; k += 2) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); y0 = Math.min(y0, r[k + 1]); y1 = Math.max(y1, r[k + 1]); }
    return [x0, y0, x1, y1];
  });
  return (x, y) => {
    for (let i = 0; i < rings.length; i++) {
      const [x0, y0, x1, y1] = boxes[i];
      if (x < x0 || x > x1 || y < y0 || y > y1) continue;
      const r = rings[i], n = r.length / 2;
      let inside = false;
      for (let v = 0, w = n - 1; v < n; w = v++) {
        const xv = r[v * 2], yv = r[v * 2 + 1], xw = r[w * 2], yw = r[w * 2 + 1];
        if ((yv > y) !== (yw > y) && x < (xw - xv) * (y - yv) / (yw - yv) + xv) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  };
}
