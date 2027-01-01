/**
 * Raised lines drawn as structures (DESIGN.md 7, "Rail" and "Roads"; docs/terrain.md 5; reports/grade_audit.md steps
 * 3 and 4). A profiled line (pipeline/terrain.py profiles: `tgz` per vertex) that stands off the ground gets a deck box
 * under it at the height its profile gives, and supports from the deck down to the ground.
 *
 * Which lines:
 * - The recorded elevated railways: a rail piece the rail layer marks as on a structure (`elev` 1) or a ramp (`elev` 2),
 *   whole. Their deck is drawn always: the record shows the line on a structure, and the deck is how the scene draws
 *   one. Their supports are illustrative.
 * - Every other profiled run more than RAISED_M over the ground for RAISED_MIN_RUN_M or more: rail, expressways
 *   (road `cls` 1), ramps (`cls` 6), and the Delaware bridge decks (the `bridges` layer). The run reaches out along
 *   the line for as long as the girder clears the ground. Deck and supports are both illustrative detail (DESIGN.md 2
 *   rule 8): off with the toggle, and nothing here changes a date, a position, or a height.
 *
 * What is drawn, by class (STRUCTURE, mirrored from pipeline/config.py STRUCTURE; tests/test_structure_mirror.py):
 * - The deck: a box `girder` deep and `deck_w` wide under the line, its top at the line.
 * - The supports: a bent of two columns at the deck's edges every `bent` along the line; where the clearance under the
 *   girder is under SOLID_BELOW_M (a ramp's low end) the side is solid instead, as an incline's retaining walls are.
 *   The Delaware bridges get piers on land only: their river spans hang from towers that are not drawn yet.
 * - No column or solid side stands on a drawn road or track, or through a lower deck (clashTest; config
 *   STRUCTURE_CLASH_*): a solid side is cut back to what stands clear of it, or left out; a bent
 *   with a clashing column moves along its line, by up to STRUCTURE_SHIFT_FRAC of its spacing, to the nearest station
 *   where none clashes, else its clashing columns are left out and the span is drawn unsupported there. The El over
 *   Market Street stands on its own street, as it does.
 * - A road or rail line on a Delaware bridge's deck gets none of its own (the bridge's deck carries it).
 * - A city street (road `cls` 2 to 5) on its profile more than STREET_RAISED_M over today's ground for RAISED_MIN_RUN_M
 *   or more (a street over a highway's or a railway's cut, over a valley) gets a deck slab `street.girder` deep at its
 *   drawn width with sidewalks, drawn always: the profile records the street there, the slab is how the scene draws a
 *   raised street, and it writes depth, so the line in the cut under it and the cars on that line do not show through
 *   the street. Its parapets (PARAPET_H_M high, PARAPET_W_M thick, at the slab's edges) and its bents are illustrative.
 *   Over a dated cut (an expressway's trench) the boxes are drawn from the cut's year and the bents stand on its floor.
 *   A street on a landmark bridge (scene/landmarkBridges.ts, which draws its own deck) or a Delaware deck gets none.
 * - The footbridges, stairs, and boardwalks (pipeline/footbridges.py), whole: a slab whose top is the walk, drawn
 *   always; railings (RAILING_H_M) and bents, illustrative.
 * - A rail run that crosses water (RAIL_RIVER.min_wet_m of today's water or more) is a river bridge (DESIGN.md 7, "Rail
 *   bridges over water"): over the water it stands on piers at span spacing, not bents; where its entry in
 *   data/manual/rail_river_bridges.yaml names a through truss, the truss is drawn over the water spans; and the whole
 *   run takes its own dates, so a bridge its entry shows standing after the line closed (the Manayunk Bridge, a trail
 *   today) stays drawn. All of it is illustrative detail.
 * No source gives a bent's spacing or a column's size for these lines, so every size is a heuristic.
 *
 * Heights: each vertex is drawn at H = (tgz - tgo) * exag + tgo, the formula the path layers use, where `tgo` is the
 * height the structure adds over its carrier (true at any exaggeration). Until the profiles carry `tgo` (the array
 * named TGO_ARRAY) it is taken as 0, which is H = tgz * exag. H is resolved here, so the boxes hand the shader a base
 * of H / exag with no `tgo` of their own (scene/terrain.ts `pathSolid` multiplies it back).
 *
 * Built only on the terrain, once its profiles are applied (the flat scene draws every line with no height). Each box
 * vertex carries `tgZ`, an absolute base for the terrain's path mode, or
 * ON_GROUND_OF_YEAR to stand on the ground of the year (a cut's floor included), one value for all of a box's corners;
 * `elevation` is the box's height from that base (scene/terrain.ts withTerrain, `pathSolid`).
 */
import type { LayerData } from '../load';
import { meshPolygons } from './parking_mesh';
import { cutYearAt, groundAt, terrainState, TUNNEL_CODE_OFFSET, type TerrainData } from './terrain';

export const RAISED_M = 3.0;              // # heuristic: a profiled vertex this far over the ground (true metres) is raised
export const RAISED_MIN_RUN_M = 15.0;     // # heuristic: a raised stretch this long gets a structure
export const BANK_REACH_M = 15.0;         // # heuristic: a deck runs on to the next vertex, in the bank it meets, where that is this near
export const STREET_RAISED_M = 2.0;       // # heuristic: a city street's profiled vertex this far over the ground is on a deck
export const PARAPET_H_M = 1.0, PARAPET_W_M = 0.3;   // # heuristic: a street bridge's parapet over the deck, and its thickness
export const RAILING_H_M = 1.1, RAILING_W_M = 0.1;   // # heuristic: a footbridge's railing over its walk, and its thickness
export const SOLID_BELOW_M = 3.0;         // # heuristic: clearance under the girder below which the side is solid
export const SOLID_BURY_M = 1.0;          // # heuristic: a solid side's foot reaches this far under the lowest ground beside it
/** # heuristic: a support standing on the ground whose corners' heights (its top less the ground there) differ by more
 *  than this stands on one level foot under its lowest corner instead (BoxBuilder.stand says why) */
export const STAND_LEVEL_M = 0.3;
/** # heuristic: where a road or a track is in a solid side's way, the side is tested and cut in pieces this long, at
 *  points this far apart across it, and a strip narrower than the last is left out */
export const SOLID_PIECE_M = 3.0, SOLID_ACROSS_M = 0.75, SOLID_MIN_W_M = 1.5;
export const SUPPORT_ZOOM = 14.0;         // supports are left out below this zoom (a column is under a pixel); decks stay
export const BRIDGE_MARGIN_M = 4.0;       // # heuristic: a road or rail vertex this near a Delaware deck's edge is on it
/** # heuristic: a bent that would stand on a drawn road or track moves along its line by up to this share of its
 *  spacing, in steps of STRUCTURE_SHIFT_STEP_M, to clear it (config.STRUCTURE_SHIFT_FRAC, _STEP_M) */
export const STRUCTURE_SHIFT_FRAC = 0.5, STRUCTURE_SHIFT_STEP_M = 1.0;
/** The per-vertex array of the height over the carrier in a profiled layer (session A's `tgO`). # hook */
export const TGO_ARRAY = 'tgo';

export type StructureName = 'viaduct' | 'yard' | 'steel' | 'el' | 'expressway' | 'ramp' | 'bridge' | 'street' | 'footbridge';
export interface StructureClass { deck_w?: number; bent_w?: number; girder: number; bent: number; column: number }
/** # heuristic, by class (pipeline/config.py STRUCTURE, which says why). */
export const STRUCTURE: Record<StructureName, StructureClass> = {
  viaduct: { deck_w: 10.0, girder: 1.5, bent: 15.0, column: 2.0 },
  steel: { deck_w: 10.0, girder: 1.5, bent: 15.0, column: 0.8 },   // a viaduct a source says is of steel: the El's columns
  yard: { deck_w: 4.5, girder: 1.0, bent: 15.0, column: 1.0 },    // one yard track's own bridge
  el: { deck_w: 8.0, girder: 1.5, bent: 15.0, column: 0.8 },
  expressway: { bent_w: 14.1, girder: 2.0, bent: 30.0, column: 1.5 },
  ramp: { bent_w: 6.7, girder: 2.0, bent: 30.0, column: 1.2 },
  bridge: { girder: 2.5, bent: 60.0, column: 3.0 },
  street: { girder: 1.0, bent: 25.0, column: 1.0 },
  footbridge: { girder: 0.8, bent: 15.0, column: 0.5 },
};
/** # heuristic: rail runs over water (pipeline/config.py RAIL_RIVER, which says why). */
export const RAIL_RIVER = { min_wet_m: 25.0, gap_m: 20.0, span_m: 50.0, pier_along_m: 3.0, pier_overhang_m: 1.0, truss_depth_m: 9.0, truss_panel_m: 8.0, chord_m: 0.9, web_m: 0.45, arch_rise_frac: 0.35, arch_ring_m: 1.5, spandrel_panel_m: 5.0, spandrel_post_m: 0.8, petit_end_frac: 0.65, lift_depth_frac: 0.11, warren_panel_m: 15.0, tower_leg_m: 1.2, tower_bay_m: 9.0, tower_house_m: 5.0 };
/** A rail bridge over water with an entry (data/manual/rail_river_bridges.yaml, as pipeline/network.py writes it to
 *  rail_river_bridges.json): a crossing whose longest stretch over water has its middle in `ring` (scene metres,
 *  x, y, ...) takes its span, its truss, and how long it stands. */
export interface RiverBridge { id: string; ring: number[]; span_m?: number | null; truss?: 'through' | 'deck' | 'none' | null; truss_depth_m?: number | null; truss_m?: number | null; approach_span_m?: number | null; arch?: 'open_spandrel' | 'filled_spandrel' | 'spandrel_unknown' | null; stands_to?: number | null; layout?: LayoutItem[] | null; towers?: LiftTowers | null }
/** One item of a bridge's sourced layout, west (Pennsylvania) to east: a span with its truss, or a pier. */
export type LayoutItem = { span_m: number; truss: 'petit' | 'pratt' | 'warren'; depth_m: number | null; panel_m: number | null; lift: boolean } | { pier_m: number; tower: boolean };
/** A lift bridge's towers: the measured one's outline (scene metres, x, y, ...), its height over its base, and the year
 *  the towers stand from. */
export interface LiftTowers { ring: number[]; height_m: number; start: number }
/** The tone of a lift bridge's steel (palette STRUCTURE_COLORS 8); not a StructureName, as it has no deck class of its own. */
export const RUST_CODE = 8;
/** The rail river bridges' boxes: deck and piers, the trusses, and per run (each box's `src`) its start and end. */
export interface RiverStructure { deck: Boxes; supports: Boxes; truss: Boxes; filter: Float32Array }

/** The class of each box, as `Boxes.kind` stores it (the palette's STRUCTURE_COLORS index). */
export const STRUCTURE_CODE: Record<StructureName, number> = { viaduct: 1, yard: 1, steel: 2, el: 2, expressway: 3, ramp: 4, bridge: 5, street: 6, footbridge: 7 };

/** A class's deck width: its own, else the line's drawn width (an expressway's or a ramp's: its OSM lanes plus
 *  shoulders, network.highway_lanes). */
export function deckWidth(c: StructureClass, own = 10): number {
  return c.deck_w ?? own;
}

/** One set of boxes in the binary form SolidPolygonLayer takes (closed rings, wound clockwise), per vertex: `tgZ`
 *  (an absolute base, or ON_GROUND_OF_YEAR for the ground), `elevation` (m above the base), `src` (the line's ring in its layer),
 *  `kind` (STRUCTURE_CODE), and, where a box stands over a dated cut (a street's bridge over an expressway's trench),
 *  `from`: the year the cut was made, before which the box is not drawn (0: the line's own years only). */
export interface Boxes { count: number; startIndices: Uint32Array; positions: Float32Array; tgZ: Float32Array; elevation: Float32Array; src: Uint32Array; kind: Uint8Array; from?: Float32Array }
export interface ElevatedStructure { deck: Boxes; supports: Boxes }

class BoxBuilder {
  si: number[] = [0]; pos: number[] = []; z: number[] = []; el: number[] = []; src: number[] = []; kind: number[] = []; fr: number[] = [];
  /** The year the next boxes are drawn from (Boxes.from; 0 for none). */
  from = 0;
  /** A box over the ring `pts` (counter-clockwise or clockwise; closed here), with a base and height per corner. */
  add(pts: [number, number][], base: number[], height: number[], src: number, kind: number): void {
    let a = 0;
    for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p[0] * q[1] - q[0] * p[1]; }
    const order = a > 0 ? pts.map((_, i) => pts.length - 1 - i) : pts.map((_, i) => i);   // clockwise
    for (const i of [...order, order[0]]) {
      this.pos.push(pts[i][0], pts[i][1]); this.z.push(base[i]); this.el.push(Math.max(0, height[i])); this.src.push(src); this.kind.push(kind); this.fr.push(this.from);
    }
    this.si.push(this.pos.length / 2);
  }
  /** A support standing on the ground, up to `top` (drawn metres, per corner) from `foot` (the drawn ground at each
   *  corner). On ground level within STAND_LEVEL_M it stands on the ground (ON_GROUND_OF_YEAR: the terrain shader puts each
   *  corner on its ground). deck.gl draws each side wall with its start corner's height at both ends, while the shader
   *  puts each end on its own ground, so on sloping ground a wall would rise over the box's top by the ground's fall
   *  across it (a river pier 12 m across on a bank: the triangles over the Manayunk Bridge's deck). There the box stands
   *  on one level foot at its lowest corner's ground (the rest of its foot is under the ground), in the tunnel code so
   *  the shader keeps it where it is, and reaches its highest top with one height. The foot is not buried deeper: its
   *  lowest point stays where a box on the ground has it, so the road checks see the same column. */
  stand(pts: [number, number][], top: number[], foot: number[], src: number, kind: number): void {
    const h = top.map((t, i) => t - foot[i]);
    if (Math.max(...h) - Math.min(...h) <= STAND_LEVEL_M) { this.add(pts, pts.map(() => ON_GROUND_OF_YEAR), h, src, kind); return; }
    const base = Math.min(...foot), height = Math.max(...top) - base;
    this.add(pts, pts.map(() => base / terrainState.exag - TUNNEL_CODE_OFFSET), pts.map(() => height), src, kind);
  }
  done(): Boxes {
    return { count: this.si.length - 1, startIndices: Uint32Array.from(this.si), positions: Float32Array.from(this.pos),
      tgZ: Float32Array.from(this.z), elevation: Float32Array.from(this.el), src: Uint32Array.from(this.src), kind: Uint8Array.from(this.kind),
      ...(this.fr.some(y => y > 0) ? { from: Float32Array.from(this.fr) } : {}) };
  }
}

/** The boxes' corners with a height of their own (x, y, z) and the `tgZ` to draw them with. deck.gl draws each side wall
 *  of a box as one instance that carries its start vertex's `tgZ` to both ends, so a sloped deck's edge drawn by `tgZ`
 *  is a row of level steps; a corner's own z is carried smoothly from one end to the other. A box whose absolute base
 *  differs between its corners therefore has the base in z (drawn metres), over the terrain's code for a height of 0
 *  (the tunnel code, which takes no ground into account: the box stands where its line's profile puts it). */
export function slopedCorners(b: Pick<Boxes, 'count' | 'startIndices' | 'positions' | 'tgZ'>): { positions: Float32Array; tgZ: Float32Array } {
  const nv = b.startIndices[b.count], ex = terrainState.exag, positions = new Float32Array(nv * 3), tgZ = b.tgZ.slice(0, nv);
  for (let v = 0; v < nv; v++) { positions[v * 3] = b.positions[v * 2]; positions[v * 3 + 1] = b.positions[v * 2 + 1]; }
  for (let i = 0; i < b.count; i++) {
    const a = b.startIndices[i], e = b.startIndices[i + 1];
    let lo = Infinity, hi = -Infinity;
    for (let v = a; v < e; v++) { lo = Math.min(lo, b.tgZ[v]); hi = Math.max(hi, b.tgZ[v]); }
    // a landmark bridge's box carries its base over the same code already (landmarkBridges.ts)
    const coded = hi < -TUNNEL_CODE_OFFSET / 2, code = coded ? TUNNEL_CODE_OFFSET : 0;
    if ((lo <= ON_GROUND_OF_YEAR && !coded) || hi - lo < 1e-3) continue;   // on the ground, or level
    for (let v = a; v < e; v++) { positions[v * 3 + 2] = (b.tgZ[v] + code) * ex; tgZ[v] = -TUNNEL_CODE_OFFSET; }
  }
  return { positions, tgZ };
}

type XY = (x: number, y: number) => boolean;

/** One profiled ring, ready to build on: per vertex its place, its drawn height H, its true height (`tgz`), the unit
 *  normal (mitred at bends), and the distance along. */
interface Line { n: number; X: Float64Array; Y: Float64Array; H: Float64Array; Z: Float64Array; NX: Float64Array; NY: Float64Array; S: Float64Array }

function lineOf(d: LayerData, i: number): Line | null {
  const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
  const tgz = d.arrays.tgz as Float32Array, tgo = d.arrays[TGO_ARRAY] as Float32Array | undefined;
  const a = si[i], b = si[i + 1], n = b - a;
  if (n < 2 || tgz[a] === -9999) return null;
  const ex = terrainState.exag;
  const X = new Float64Array(n), Y = new Float64Array(n), H = new Float64Array(n), Z = new Float64Array(n), NX = new Float64Array(n), NY = new Float64Array(n), S = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    X[v] = pos[(a + v) * 2]; Y[v] = pos[(a + v) * 2 + 1]; Z[v] = tgz[a + v];
    const o = tgo ? tgo[a + v] : 0;
    H[v] = Z[v] < -9000 ? NaN : (Z[v] - o) * ex + o;   // a tunnel vertex (or one that drapes) is never on a structure
  }
  for (let v = 0; v < n; v++) {
    if (v > 0) S[v] = S[v - 1] + Math.hypot(X[v] - X[v - 1], Y[v] - Y[v - 1]);
    let nx = 0, ny = 0;
    for (const [p, q] of [[v - 1, v], [v, v + 1]]) {
      if (p < 0 || q >= n) continue;
      const dx = X[q] - X[p], dy = Y[q] - Y[p], l = Math.hypot(dx, dy) || 1;
      nx += -dy / l; ny += dx / l;
    }
    const l = Math.hypot(nx, ny) || 1;
    NX[v] = nx / l; NY[v] = ny / l;
  }
  return { n, X, Y, H, Z, NX, NY, S };
}

/** The ground a raised line is measured over and its supports stand on, at the drawn scale: the higher of the scene's
 *  present (CLASH_YEAR) and what comes after. Not the ground before a past cut, which the scene never draws: over that,
 *  a ramp above an expressway's trench would lie at grade and be drawn as a ribbon in the air, with no deck. */
const upperOf = (t: TerrainData) => (x: number, y: number) => Math.max(groundAt(t, x, y, 9999), groundAt(t, x, y, CLASH_YEAR));
/** Today's ground, at the drawn scale: what a street's bridge over a dated cut (an expressway's trench) spans. */
const nowOf = (t: TerrainData) => (x: number, y: number) => groundAt(t, x, y, 9999);

/** The vertex ranges [a, b] of a line that get a structure: each stretch more than RAISED_M over the ground (true
 *  metres), reaching out on both sides while the girder clears the drawn ground, that is RAISED_MIN_RUN_M long or more
 *  so (a bridge over a narrow street may have one vertex of the profile, 10 m from the next, over that height). A stretch
 *  that reaches the line's end raised counts whatever its length: the bridge goes on in the line that starts there, and
 *  the source cuts lines anywhere, in mid-span too. A railroad's and a highway's runs go on into the bank at each end by up to `reach`. A vertex where `skip` holds (on a Delaware deck) is never in one. */
export function raisedRuns(L: Line, upper: (x: number, y: number) => number, girder: number, skip?: XY, raised = RAISED_M, reach = 0): [number, number][] {
  const ex = terrainState.exag, { n, X, Y, H, Z, S } = L;
  const ok = (v: number) => !Number.isNaN(H[v]) && !(skip && skip(X[v], Y[v]));
  const clear = (v: number) => H[v] - girder - upper(X[v], Y[v]);
  const runs: [number, number][] = [];
  for (let v = 0; v < n;) {
    if (!(ok(v) && Z[v] - upper(X[v], Y[v]) / ex > raised)) { v++; continue; }
    let b = v;
    while (b + 1 < n && ok(b + 1) && Z[b + 1] - upper(X[b + 1], Y[b + 1]) / ex > raised) b++;
    let a = v, e = b;
    while (a > 0 && ok(a - 1) && clear(a - 1) > 0) a--;
    while (e + 1 < n && ok(e + 1) && clear(e + 1) > 0) e++;
    if (S[e] - S[a] >= RAISED_MIN_RUN_M || v === 0 || b === n - 1) {
      const last = runs[runs.length - 1];
      if (last && a <= last[1]) last[1] = Math.max(last[1], e); else runs.push([a, e]);
    }
    v = b + 1;
  }
  // and on into the bank each end meets: vertices are 10 m apart, and a deck that stopped at the last clear one would
  // leave open track before the bank, with the street under it showing through
  return runs.map(([a, b]): [number, number] => [
    a > 0 && ok(a - 1) && S[a] - S[a - 1] <= reach ? a - 1 : a,
    b + 1 < n && ok(b + 1) && S[b + 1] - S[b] <= reach ? b + 1 : b]).filter(([a, b]) => b > a);
}

/** A box base under every absolute height (true metres) that the terrain's path mode lifts to the ground of the year
 *  at each vertex (its z is max(base x exaggeration, that ground)): a support over a dated cut stands on the cut's
 *  floor with it. One value for all of a box's corners (`slopedCorners` says why). */
export const ON_GROUND_OF_YEAR = -1000;

/** The deck and supports of one run [a, b] of a line. `pier` says where a bent may stand (default: anywhere). */
function addRun(deck: BoxBuilder, sup: BoxBuilder, L: Line, a: number, b: number, c: StructureClass, half: number,
  upper: (x: number, y: number) => number, src: number, code: number, pier?: XY, bentOK?: (s: number) => boolean, onUpper = false, avoid?: Clash): void {
  const ex = terrainState.exag, { X, Y, H, NX, NY, S } = L, g = c.girder, col = c.column;
  const clear = (v: number) => H[v] - g - upper(X[v], Y[v]);   // under the girder, drawn ground
  /** The parts of segment v's solid side that stand on no drawn road or track (the columns' test, clashTest), each
   *  [from, to (shares of the segment), low, high (offsets from the line)]: the whole side where nothing is in its way;
   *  else pieces SOLID_PIECE_M long, each cut back to its widest clear strip, and none where that is under
   *  SOLID_MIN_W_M wide (a road passing under a low deck). */
  const clearStrips = (v: number): [number, number, number, number][] => {
    const whole: [number, number, number, number][] = [[0, 1, -half, half]];
    if (!avoid) return whole;
    const len = S[v + 1] - S[v], l = Math.hypot(X[v + 1] - X[v], Y[v + 1] - Y[v]) || 1;
    const tx = (X[v + 1] - X[v]) / l, ty = (Y[v + 1] - Y[v]) / l;
    const nj = Math.max(2, Math.ceil(2 * half / SOLID_ACROSS_M)), n = Math.max(1, Math.ceil(len / SOLID_PIECE_M));
    const hit = (f: number, j: number) => {
      const off = -half + 2 * half * j / nj, x = X[v] + (X[v + 1] - X[v]) * f, y = Y[v] + (Y[v + 1] - Y[v]) * f;
      const cx = x + (NX[v] + (NX[v + 1] - NX[v]) * f) * off, cy = y + (NY[v] + (NY[v + 1] - NY[v]) * f) * off;
      return !!avoid.line(cx, cy, 0, upper(cx, cy), H[v] + (H[v + 1] - H[v]) * f - g, { x, y, tx, ty });
    };
    // the test points: every half piece along (ends included) and every SOLID_ACROSS_M across
    const grid = Array.from({ length: 2 * n + 1 }, (_, k) => Array.from({ length: nj + 1 }, (_2, j) => hit(k / (2 * n), j)));
    if (!grid.some(r => r.some(Boolean))) return whole;
    const out: [number, number, number, number][] = [];
    for (let k = 0; k < n; k++) {
      let best: [number, number] = [0, -1];
      for (let j = 0, from = 0; j <= nj + 1; j++) {
        if (j <= nj && !grid[2 * k][j] && !grid[2 * k + 1][j] && !grid[2 * k + 2][j]) continue;
        if (j - 1 - from > best[1] - best[0]) best = [from, j - 1];
        from = j + 1;
      }
      const lo = -half + 2 * half * best[0] / nj, hi = -half + 2 * half * best[1] / nj;
      if (best[1] > best[0] && hi - lo >= SOLID_MIN_W_M) out.push([k / n, (k + 1) / n, lo, hi]);
    }
    return out;
  };
  // the deck runs on into the bank at each end (raisedRuns); what holds it up keeps to the stretch over open ground
  const a0 = clear(a) <= 0 ? a + 1 : a, b0 = clear(b) <= 0 ? b - 1 : b;
  for (let v = a; v < b; v++) {
    if (S[v + 1] - S[v] < 1e-3) continue;
    const w = v + 1;
    const quad: [number, number][] = [
      [X[v] + NX[v] * half, Y[v] + NY[v] * half], [X[w] + NX[w] * half, Y[w] + NY[w] * half],
      [X[w] - NX[w] * half, Y[w] - NY[w] * half], [X[v] - NX[v] * half, Y[v] - NY[v] * half]];
    const zb = [H[v], H[w], H[w], H[v]].map(h => (h - g) / ex);
    deck.add(quad, zb, [g, g, g, g], src, code);
    // a ramp's low end: a solid side from the ground to the deck
    if (v >= a0 && w <= b0 && Math.min(clear(v), clear(w)) < SOLID_BELOW_M) {
      const h = quad.map(([qx, qy], k) => (k === 0 || k === 3 ? H[v] : H[w]) - g - upper(qx, qy));
      // over a dated cut, none across the cut's edge (the cut's own wall stands there). One height for all corners, the
      // foot under the ground (SOLID_BURY_M), so the top follows the deck's slope (slopedCorners)
      if (Math.max(...h) > 0.05 && !(onUpper && Math.max(...h) - Math.min(...h) > SOLID_BELOW_M)) {
        for (const [f0, f1, lo, hi] of clearStrips(v)) {
          const at = (f: number, off: number): [number, number] => {
            const nx = NX[v] + (NX[w] - NX[v]) * f, ny = NY[v] + (NY[w] - NY[v]) * f;
            return [X[v] + (X[w] - X[v]) * f + nx * off, Y[v] + (Y[w] - Y[v]) * f + ny * off];
          };
          const under = (f: number) => H[v] + (H[w] - H[v]) * f - g;
          const q = [at(f0, hi), at(f1, hi), at(f1, lo), at(f0, lo)], z = [under(f0), under(f1), under(f1), under(f0)];
          const rise = Math.max(...q.map(([qx, qy], k) => z[k] - upper(qx, qy)));
          if (rise <= 0.05) continue;
          const top = rise + SOLID_BURY_M;
          sup.add(q, z.map(zk => (zk - top) / ex), [top, top, top, top], src, code);
        }
      }
    }
  }
  // bents every `bent`, the first half a spacing in; none where the side is solid. With `avoid`, a bent whose column
  // would stand on a drawn road or track (a cross street's bent in the expressway's lanes under it) or pass through a
  // lower deck moves along the line, by up to STRUCTURE_SHIFT_FRAC of a spacing, to the nearest station where it
  // clears (the median, the trench's edge); where none does, that column is left out and the deck spans past it.
  const colAt = (s: number, v: number) => {
    const f = Math.min(1, Math.max(0, (s - S[v]) / Math.max(S[v + 1] - S[v], 1e-9)));
    const x = X[v] + (X[v + 1] - X[v]) * f, y = Y[v] + (Y[v + 1] - Y[v]) * f, z = H[v] + (H[v + 1] - H[v]) * f;
    const nx = NX[v] + (NX[v + 1] - NX[v]) * f, ny = NY[v] + (NY[v + 1] - NY[v]) * f, nl = Math.hypot(nx, ny) || 1;
    const ux = nx / nl, uy = ny / nl;
    return [-1, 1].map(side => {
      const off = Math.min(half, (c.bent_w ?? 2 * half) / 2) - col / 2;   // under a wider deck, a bent keeps to its width
      const cx = x + ux * side * off, cy = y + uy * side * off, foot = upper(cx, cy);
      const stands = !(z - g - foot < SOLID_BELOW_M || (pier && !pier(cx, cy)));
      return { cx, cy, z, ux, uy, stands, clash: stands && !!avoid?.line(cx, cy, col, foot, z - g, { x, y, tx: uy, ty: -ux }) };
    });
  };
  const stationV = (s: number) => { let v = a0; while (v + 1 < b0 && S[v + 1] < s) v++; return v; };
  const shiftMax = c.bent * STRUCTURE_SHIFT_FRAC;
  for (let s0 = S[a0] + c.bent / 2; s0 < S[b0]; s0 += c.bent) {
    let cols = colAt(s0, stationV(s0)), sOK = s0;
    if (avoid && cols.some(q => q.clash)) {
      cols = cols.filter(q => !q.clash);   // no clear station: the clashing columns are left out
      for (let k = 1; k * STRUCTURE_SHIFT_STEP_M <= shiftMax; k++) {
        const hit = [s0 + k * STRUCTURE_SHIFT_STEP_M, s0 - k * STRUCTURE_SHIFT_STEP_M].find(sv => {
          if (sv <= S[a0] || sv >= S[b0] || (bentOK && !bentOK(sv))) return false;
          const q = colAt(sv, stationV(sv));
          return q.some(p => p.stands) && !q.some(p => p.clash);
        });
        if (hit !== undefined) { cols = colAt(hit, stationV(hit)); sOK = hit; break; }
      }
    }
    if (bentOK && !bentOK(sOK)) continue;
    for (const { cx, cy, z, ux, uy, stands, clash } of cols) {
      if (!stands || clash) continue;
      const r = col / 2, tx = uy, ty = -ux;   // across and along the line
      const sq: [number, number][] = [[cx + (ux + tx) * r, cy + (uy + ty) * r], [cx + (-ux + tx) * r, cy + (-uy + ty) * r],
        [cx + (-ux - tx) * r, cy + (-uy - ty) * r], [cx + (ux - tx) * r, cy + (uy - ty) * r]];
      // over a dated cut on the ground of the year, else on one level foot where the ground slopes (BoxBuilder.stand)
      if (onUpper) sup.add(sq, sq.map(() => ON_GROUND_OF_YEAR), sq.map(([qx, qy]) => z - g - upper(qx, qy)), src, code);
      else sup.stand(sq, sq.map(() => z - g), sq.map(([qx, qy]) => upper(qx, qy)), src, code);
    }
  }
}

const finish = (deck: BoxBuilder, sup: BoxBuilder): ElevatedStructure | null => {
  const d = deck.done();
  return d.count ? { deck: d, supports: sup.done() } : null;
};

/** The profiles that traffic runs on: all but the yard tracks' bridges (`which` 3), which pipeline/terrain.py writes last. */
export function trafficProfiles(prof: LayerData): LayerData {
  const n = (prof.arrays.which as Uint8Array).indexOf(3);
  return n < 0 ? prof : { ...prof, count: n };
}

/** The structures of a profiled rail layer (applyProfiles): `recorded`, the elevated pieces (`elev` 1 and 2) whole,
 *  whose deck is drawn always; `runs`, every other raised run, all illustrative, with bents only where `pier` holds
 *  (not where a landmark bridge draws its own); `river`, the runs that cross the water layer's water (RAIL_RIVER), with
 *  their own dates. `steel`: the places (x0, y0, x1, y1) where a source says a line's viaduct is of steel
 *  (terrain_profiles.json steel_viaducts), which stands on the El's columns. Null where there is none. */
export function railStructures(rail: LayerData, t: TerrainData, onDeck?: XY, pier?: XY,
  river?: { water: LayerData; bridges?: RiverBridge[] | null; yards?: LayerData | null }, avoid?: Clash, steel?: number[][]): { recorded: ElevatedStructure | null; runs: ElevatedStructure | null; river: RiverStructure | null } {
  const elev = rail.arrays.elev as Uint8Array | undefined, kindOf = rail.arrays.kind as Uint8Array | undefined;
  if (!rail.arrays.tgz) return { recorded: null, runs: null, river: null };
  const upper = upperOf(t);
  const rd = new BoxBuilder(), rs = new BoxBuilder(), od = new BoxBuilder(), os = new BoxBuilder();
  const runs: { L: Line; a: number; b: number; i: number; name: StructureName }[] = [];
  for (let i = 0; i < rail.count; i++) {
    const L = lineOf(rail, i);
    if (!L) continue;
    const name: StructureName = kindOf?.[i] === 1 ? 'viaduct' : 'el', c = STRUCTURE[name], half = deckWidth(c) / 2;
    if (elev && (elev[i] === 1 || elev[i] === 2)) {
      if (!Number.isNaN(L.H[0])) addRun(rd, rs, L, 0, L.n - 1, c, half, upper, i, STRUCTURE_CODE[name], undefined, undefined, false, avoid);
      continue;
    }
    for (const [a, b] of raisedRuns(L, upper, c.girder, onDeck, RAISED_M, BANK_REACH_M)) {
      const mid = at(L, (L.S[a] + L.S[b]) / 2);
      const own = name === 'viaduct' && steel?.some(([x0, y0, x1, y1]) => mid.x > x0 && mid.x < x1 && mid.y > y0 && mid.y < y1);
      runs.push({ L, a, b, i, name: own ? 'steel' : name });
    }
  }
  // the water near the runs (today's: the scene draws one bridge over each river at every date)
  const wet = river ? waterTest(river.water, cellsOf(runs.map(r => r.L))) : null;
  const fd = new BoxBuilder(), fs = new BoxBuilder(), ft = new BoxBuilder(), filt: number[] = [];
  const start = rail.arrays.start as Float32Array | undefined, end = rail.arrays.end as Float32Array | undefined;
  const crossings = runs.map(r => ({ ...r, wet: wet ? wetStretches(r.L, r.a, r.b, wet) : [] }));
  // the crossings, each a run with the tracks beside it: a run within a deck's width of an earlier one at its two ends
  // and its middle, over the same entry, is that bridge's other track, and widens it (lo, hi: their sideways offsets)
  type Crossing = (typeof crossings)[number];
  const bridged: { r: Crossing; rec?: RiverBridge; c: StructureClass; half: number; code: number; lo: number; hi: number; s0: number; e0: number }[] = [];
  for (const r of crossings) {
    const c = STRUCTURE[r.name], half = deckWidth(c) / 2, code = STRUCTURE_CODE[r.name];
    const [w0, w1] = r.wet.length ? r.wet.reduce((m, w) => (w[1] - w[0] > m[1] - m[0] ? w : m)) : [0, 0];
    const mid = at(r.L, (w0 + w1) / 2);
    // dry, or on a landmark bridge (which draws its own piers, members, and dates): an ordinary run. Its deck stays
    // in the same layer as on land, so it meets the landmark's deck top as every other run does
    if (!r.wet.length || (pier && !pier(mid.x, mid.y))) { addRun(od, os, r.L, r.a, r.b, c, half, upper, r.i, code, pier, undefined, false, avoid); continue; }
    const rec = river?.bridges?.find(q => inRing(q.ring, mid.x, mid.y));
    const s0 = start ? start[r.i] : -1e4, e0 = end ? end[r.i] : 1e4;
    const twin = bridged.find(g => g.rec?.id === rec?.id && [r.L.S[r.a], (w0 + w1) / 2, r.L.S[r.b]].every(sv => {
      const p = at(r.L, sv), n = nearestOn(g.r.L, p.x, p.y);
      return Math.hypot(n.x - p.x, n.y - p.y) < 2 * g.half && n.s > g.r.L.S[g.r.a] - 2 * g.half && n.s < g.r.L.S[g.r.b] + 2 * g.half;
    }));
    if (!twin) { bridged.push({ r, rec, c, half, code, lo: 0, hi: 0, s0, e0 }); continue; }
    const n = nearestOn(twin.r.L, mid.x, mid.y), d = (mid.x - n.x) * n.nx + (mid.y - n.y) * n.ny;
    twin.lo = Math.min(twin.lo, d); twin.hi = Math.max(twin.hi, d);
    twin.s0 = Math.min(twin.s0, s0); twin.e0 = Math.max(twin.e0, e0);
  }
  const piers: number[] = [];   // x, y of each river pier placed, so two crossings that meet share one
  // a bridge with a sourced layout is drawn once, along its longest run over water, wide enough for every track on it
  // (its tracks can come in several pieces, which the twin test above does not join)
  const layoutOf = new Map<string, { g: (typeof bridged)[number]; lo: number; hi: number }>();
  for (const g of bridged) {
    if (!g.rec?.layout?.length) continue;
    const wetLen = (x: (typeof bridged)[number]) => x.r.wet.reduce((t, [p, q]) => t + q - p, 0);
    const cur = layoutOf.get(g.rec.id);
    if (!cur || wetLen(g) > wetLen(cur.g)) layoutOf.set(g.rec.id, { g, lo: 0, hi: 0 });
  }
  for (const g of bridged) {
    const e = g.rec?.layout?.length ? layoutOf.get(g.rec.id) : undefined;
    if (!e) continue;
    for (const sv of [g.r.L.S[g.r.a], g.r.L.S[g.r.b], (g.r.L.S[g.r.a] + g.r.L.S[g.r.b]) / 2]) {
      const p = at(g.r.L, sv), n = nearestOn(e.g.r.L, p.x, p.y);
      if (n.s <= e.g.r.L.S[0] + 1 || n.s >= e.g.r.L.S[e.g.r.L.n - 1] - 1) continue;   // beyond the line's ends
      const d = (p.x - n.x) * n.nx + (p.y - n.y) * n.ny;
      for (const off of [d + g.lo, d + g.hi]) { e.lo = Math.min(e.lo, off); e.hi = Math.max(e.hi, off); }
    }
  }
  for (const { r, rec, c, half: h0, code, lo, hi, s0, e0 } of bridged) {
    const k = filt.length / 2;
    filt.push(s0, rec?.stands_to != null ? Math.max(e0, rec.stands_to) : e0);
    // one deck between the tracks, wide enough for both
    const L = lo || hi ? shifted(r.L, (lo + hi) / 2) : r.L, half = h0 + (hi - lo) / 2;
    const inWet = (s: number) => r.wet.some(([p, q]) => s > p - RAIL_RIVER.pier_along_m && s < q + RAIL_RIVER.pier_along_m);
    // an entry with spans on land too (an arch bridge's approaches) stands on piers there, not bents
    const approach = rec?.approach_span_m ?? null;
    addRun(fd, fs, L, r.a, r.b, c, half, upper, k, code, pier, s => !approach && !inWet(s), false, avoid);
    if (rec?.layout?.length) {
      // a sourced layout: its own piers, trusses, and lift towers (which take their own start), drawn once
      const e = layoutOf.get(rec.id);
      if (!e || e.g.r !== r) continue;
      let kt = k;
      if (rec.towers) { kt = filt.length / 2; filt.push(Math.max(s0, rec.towers.start), rec?.stands_to != null ? Math.max(e0, rec.stands_to) : e0); }
      const LL = e.lo || e.hi ? shifted(r.L, (e.lo + e.hi) / 2) : r.L;
      addLayout(fs, ft, LL, rec, r.wet, h0 + (e.hi - e.lo) / 2, c.girder, upper, code, k, kt);
      continue;
    }
    const span = rec?.span_m ?? RAIL_RIVER.span_m;
    const stretches: [number, number, number][] = r.wet.map(([p, q]) => [p, q, span]);
    if (approach) {
      let from = L.S[r.a];
      for (const [p, q] of r.wet) { if (p - from > approach / 2) stretches.push([from, p, approach]); from = q; }
      if (L.S[r.b] - from > approach / 2) stretches.push([from, L.S[r.b], approach]);
    }
    for (const [p, q, sp] of stretches) {
      const n = Math.max(1, Math.round((q - p) / sp));
      for (let j = 0; j <= n; j++) {
        const f = at(L, p + (q - p) * j / n);
        // an arch from each pier to the next, where the entry's source names arches
        if (rec?.arch && j < n) addArch(ft, L, p + (q - p) * j / n + RAIL_RIVER.pier_along_m / 2, p + (q - p) * (j + 1) / n - RAIL_RIVER.pier_along_m / 2,
          half, c.girder, upper, rec.arch, k);
        if (pier && !pier(f.x, f.y)) continue;
        let dup = false;
        for (let m = 0; m < piers.length && !dup; m += 2) dup = Math.hypot(piers[m] - f.x, piers[m + 1] - f.y) < 2 * half;
        if (dup) continue;
        piers.push(f.x, f.y);
        const ring = rect(f.x, f.y, f.tx, f.ty, RAIL_RIVER.pier_along_m, 2 * (half + RAIL_RIVER.pier_overhang_m));
        const g = ring.map(([qx, qy]) => upper(qx, qy));
        if (f.h - c.girder - Math.max(...g) > 0.5) fs.stand(ring, ring.map(() => f.h - c.girder), g, k, code);
      }
    }
    if (rec?.truss !== 'through') continue;
    // a through truss, wide enough for every track: one of its own length (a swing span) centred on the widest water,
    // or one over each span of each stretch of water
    const depth = rec.truss_depth_m ?? RAIL_RIVER.truss_depth_m;
    if (rec.truss_m) {
      const [p, q] = r.wet.reduce((m, w) => (w[1] - w[0] > m[1] - m[0] ? w : m)), mid = (p + q) / 2, l = Math.min(rec.truss_m, q - p) / 2;
      addTruss(ft, L, mid - l, mid + l, 0, half, depth, k);
      continue;
    }
    for (const [p, q] of r.wet) {
      const n = Math.max(1, Math.round((q - p) / span));
      for (let j = 0; j < n; j++) addTruss(ft, L, p + (q - p) * j / n, p + (q - p) * (j + 1) / n, 0, half, depth, k);
    }
  }
  // a yard track's own bridges (rail_yards; pipeline/yard_bridges.py), each a narrow deck with its track's dates, in the
  // river bridges' boxes, whose entries carry dates of their own
  const ry = river?.yards;
  if (ry?.arrays.tgz) {
    const c = STRUCTURE.yard, on = ry.arrays.bridge as Uint8Array | undefined;
    const ys = ry.arrays.start as Float32Array | undefined, ye = ry.arrays.end as Float32Array | undefined;
    for (let i = 0; i < ry.count; i++) {
      const L = on?.[i] === 1 ? lineOf(ry, i) : null;
      if (!L || Number.isNaN(L.H[0])) continue;
      for (const [a, b] of raisedRuns(L, upper, c.girder, onDeck, RAISED_M, BANK_REACH_M)) {
        addRun(fd, fs, L, a, b, c, deckWidth(c) / 2, upper, filt.length / 2, STRUCTURE_CODE.viaduct, pier, undefined, false, avoid);
        filt.push(ys ? ys[i] : -1e4, ye ? ye[i] : 1e4);
      }
    }
  }
  const dk = fd.done();
  return { recorded: finish(rd, rs), runs: finish(od, os),
    river: dk.count ? { deck: dk, supports: fs.done(), truss: ft.done(), filter: Float32Array.from(filt) } : null };
}

/** Boxes laid end to end, with each part's `src` moved on by its `offset`. */
function concatBoxes(parts: { b: Boxes; offset: number }[]): Boxes {
  const nb = parts.reduce((n, p) => n + p.b.count, 0), nv = parts.reduce((n, p) => n + p.b.startIndices[p.b.count], 0);
  const out: Boxes = { count: nb, startIndices: new Uint32Array(nb + 1), positions: new Float32Array(nv * 2), tgZ: new Float32Array(nv),
    elevation: new Float32Array(nv), src: new Uint32Array(nv), kind: new Uint8Array(nv) };
  let k = 0, v0 = 0;
  for (const { b, offset } of parts) {
    const n = b.startIndices[b.count];
    for (let i = 1; i <= b.count; i++) out.startIndices[k + i] = v0 + b.startIndices[i];
    out.positions.set(b.positions.subarray(0, n * 2), v0 * 2); out.tgZ.set(b.tgZ.subarray(0, n), v0);
    out.elevation.set(b.elevation.subarray(0, n), v0); out.kind.set(b.kind.subarray(0, n), v0);
    for (let v = 0; v < n; v++) out.src[v0 + v] = b.src[v] + offset;
    k += b.count; v0 += n;
  }
  return out;
}

const withRiverCache = new WeakMap<RiverStructure, ElevatedStructure>();
/** The ordinary raised runs with the river bridges' boxes after them, the trusses with the decks, in the same two
 *  boxes (no layer of their own: deck.gl offsets each layer's depth by its place in the list, so a layer more before
 *  the track would move the track's and the landmark bridges' offsets and change how they meet). A river box's `src`
 *  is `nLines` plus its index in `river.filter`. */
export function withRiver(runs: ElevatedStructure | null, river: RiverStructure, nLines: number): ElevatedStructure {
  let es = withRiverCache.get(river);
  if (!es) {
    const d = (b: Boxes | undefined) => (b ? [{ b, offset: 0 }] : []);
    es = { deck: concatBoxes([...d(runs?.deck), { b: river.deck, offset: nLines }, { b: river.truss, offset: nLines }]),
      supports: concatBoxes([...d(runs?.supports), { b: river.supports, offset: nLines }]) };
    withRiverCache.set(river, es);
  }
  return es;
}

/** A line moved `off` to the side along its (mitred) normals; distances along it are kept. */
function shifted(L: Line, off: number): Line {
  return { ...L, X: L.X.map((x, v) => x + L.NX[v] * off), Y: L.Y.map((y, v) => y + L.NY[v] * off) };
}

/** The most an arch's ring falls in one level step (drawn metres). # heuristic: under a pixel or two from the usual views */
const ARCH_STEP_M = 0.6;

/** An arch from station s0 to s1 of a line, as wide as the deck (2 `half`): a ring whose top meets the deck's underside
 *  at the crown and whose rise is RAIL_RIVER.arch_rise_frac of the span (drawn at the scene's height scale), less where
 *  the ground is nearer; over it, posts every spandrel_panel_m (`open_spandrel`, or a spandrel no source describes) or
 *  a solid wall (`filled_spandrel`) up to the deck. Drawn in the viaducts' masonry tone. # heuristic */
function addArch(B: BoxBuilder, L: Line, s0: number, s1: number, half: number, girder: number, upper: (x: number, y: number) => number,
  form: string, src: number): void {
  const { arch_rise_frac, arch_ring_m: d, spandrel_panel_m: panel, spandrel_post_m: post } = RAIL_RIVER;
  const ex = terrainState.exag, code = STRUCTURE_CODE.viaduct, len = s1 - s0, N = 16;
  if (len < 4 * d) return;
  const pts = Array.from({ length: N + 1 }, (_, j) => at(L, s0 + len * j / N));
  const under = pts.map(p => p.h - girder);   // the deck's underside
  const clear = Math.min(...pts.map((p, j) => under[j] - Math.max(upper(p.x + p.nx * half, p.y + p.ny * half), upper(p.x - p.nx * half, p.y - p.ny * half))));
  const rise = Math.min(arch_rise_frac * len * ex, clear - 2.5 * d);   // a steep piece reaches 2 d below its centre
  if (rise < 2 * d) return;
  const ringH = pts.map((_, j) => under[j] - d / 2 - rise * (2 * j / N - 1) ** 2);   // the ring's centre line
  const side = (j: number, sd: number): [number, number] => [pts[j].x + pts[j].nx * half * sd, pts[j].y + pts[j].ny * half * sd];
  const mix = (a: number, b: number, f: number) => a + (b - a) * f;
  for (let j = 0; j < N; j++) {
    const slope = (ringH[j + 1] - ringH[j]) / (len / N), dv = d * Math.min(4, Math.hypot(1, slope));
    const cut = (f: number, sd: number): [number, number] => {
      const p = side(j, sd), q = side(j + 1, sd);
      return [mix(p[0], q[0], f), mix(p[1], q[1], f)];
    };
    // in level steps: a box has no underside, and with the hills' exaggeration a ring is steep enough near its foot that
    // a sloped piece shows its inside from above. A step shows its closed end instead. A solid wall over the ring is one
    // box with it, up to the deck's underside
    const n = Math.max(1, Math.ceil(Math.abs(ringH[j + 1] - ringH[j]) / ARCH_STEP_M));
    for (let k = 0; k < n; k++) {
      const f0 = k / n, f1 = (k + 1) / n, r = mix(ringH[j], ringH[j + 1], (f0 + f1) / 2);
      const quad = [cut(f0, 1), cut(f1, 1), cut(f1, -1), cut(f0, -1)], base = r - dv / 2;
      const h = form === 'filled_spandrel' ? Math.max(dv, mix(under[j], under[j + 1], (f0 + f1) / 2) - base) : dv;
      B.add(quad, quad.map(() => base / ex), quad.map(() => h), src, code);
    }
  }
  if (form === 'filled_spandrel') return;
  for (let s = s0 + panel / 2; s < s1 - panel / 4; s += panel) {
    const t = (s - s0) / len, j = Math.min(N - 1, Math.floor(t * N)), f = t * N - j;
    const p = at(L, s), base = ringH[j] + (ringH[j + 1] - ringH[j]) * f + d / 2, h = p.h - girder - base;
    if (h < 0.5) continue;
    const ring = rect(p.x, p.y, p.tx, p.ty, post, 2 * half);
    B.add(ring, ring.map(() => base / ex), ring.map(() => h), src, code);
  }
}

/** A point `s` along a line: place, drawn height, unit normal, and unit tangent. */
function at(L: Line, s: number): { x: number; y: number; h: number; nx: number; ny: number; tx: number; ty: number } {
  const { n, X, Y, H, NX, NY, S } = L;
  let v = 0, w = n - 2;
  while (v < w) { const m = (v + w + 1) >> 1; if (S[m] <= s) v = m; else w = m - 1; }
  const f = Math.min(1, Math.max(0, (s - S[v]) / Math.max(S[v + 1] - S[v], 1e-9)));
  const nx = NX[v] + (NX[v + 1] - NX[v]) * f, ny = NY[v] + (NY[v + 1] - NY[v]) * f, nl = Math.hypot(nx, ny) || 1;
  const dx = X[v + 1] - X[v], dy = Y[v + 1] - Y[v], dl = Math.hypot(dx, dy) || 1;
  return { x: X[v] + dx * f, y: Y[v] + dy * f, h: H[v] + (H[v + 1] - H[v]) * f, nx: nx / nl, ny: ny / nl, tx: dx / dl, ty: dy / dl };
}

/** The point of a line nearest (x, y), with the normal there. */
function nearestOn(L: Line, x: number, y: number): { x: number; y: number; nx: number; ny: number; s: number } {
  let best = Infinity, bs = 0;
  for (let v = 0; v + 1 < L.n; v++) {
    const dx = L.X[v + 1] - L.X[v], dy = L.Y[v + 1] - L.Y[v], l2 = dx * dx + dy * dy || 1;
    const f = Math.max(0, Math.min(1, ((x - L.X[v]) * dx + (y - L.Y[v]) * dy) / l2));
    const d = Math.hypot(x - L.X[v] - dx * f, y - L.Y[v] - dy * f);
    if (d < best) { best = d; bs = L.S[v] + (L.S[v + 1] - L.S[v]) * f; }
  }
  return { ...at(L, bs), s: bs };
}

/** A rectangle centred at (x, y), `along` long in the unit direction (tx, ty) and `across` wide. */
function rect(x: number, y: number, tx: number, ty: number, along: number, across: number): [number, number][] {
  const ax = tx * along / 2, ay = ty * along / 2, bx = -ty * across / 2, by = tx * across / 2;
  return [[x - ax - bx, y - ay - by], [x + ax - bx, y + ay - by], [x + ax + bx, y + ay + by], [x - ax + bx, y - ay + by]];
}

/** A member from p0 to p1 whose centre line stands at drawn heights h0 and h1, `w` wide and `d` deep (as
 *  pipeline/bridges.py `_beam`): a square post where it is steeper than its width, else a box along the plan segment. */
function beam(B: BoxBuilder, p0: [number, number], p1: [number, number], h0: number, h1: number, w: number, d: number, src: number, code: number): void {
  const ex = terrainState.exag, L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (L < w) {
    const lo = Math.min(h0, h1) - d / 2, hi = Math.max(h0, h1) + d / 2;
    const ring = rect((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, 1, 0, w, w);
    B.add(ring, ring.map(() => lo / ex), ring.map(() => hi - lo), src, code);
    return;
  }
  const tx = (p1[0] - p0[0]) / L, ty = (p1[1] - p0[1]) / L, nx = -ty * w / 2, ny = tx * w / 2;
  const ring: [number, number][] = [[p0[0] - nx, p0[1] - ny], [p1[0] - nx, p1[1] - ny], [p1[0] + nx, p1[1] + ny], [p0[0] + nx, p0[1] + ny]];
  B.add(ring, [h0, h1, h1, h0].map(h => (h - d / 2) / ex), [d, d, d, d], src, code);
}

/** One span of a through truss from station s0 to s1 of a line: a truss each side, `half` from a centre line `off` to
 *  the side of the line, its bottom chord at the track and its top chord `depth` (true metres) over it; inclined end
 *  posts, verticals, Pratt diagonals sloping down toward mid-span, and struts across the top. Drawn in the El's steel. */
function addTruss(B: BoxBuilder, L: Line, s0: number, s1: number, off: number, half: number, depth: number, src: number): void {
  const { chord_m: cm, web_m: wm, truss_panel_m } = RAIL_RIVER, code = STRUCTURE_CODE.el;
  const np = Math.max(2, 2 * Math.round((s1 - s0) / truss_panel_m / 2));
  const nodes = Array.from({ length: np + 1 }, (_, j) => at(L, s0 + (s1 - s0) * j / np));
  const P = (j: number, side: number): [number, number] => {
    const q = nodes[j], d = off + side * (half - cm / 2);
    return [q.x + q.nx * d, q.y + q.ny * d];
  };
  const lo = (j: number) => nodes[j].h - cm / 2, hi = (j: number) => nodes[j].h + depth - cm / 2;
  for (const side of [-1, 1]) {
    for (let j = 0; j < np; j++) beam(B, P(j, side), P(j + 1, side), lo(j), lo(j + 1), cm, cm, src, code);   // bottom chord
    for (let j = 1; j < np - 1; j++) beam(B, P(j, side), P(j + 1, side), hi(j), hi(j + 1), cm, cm, src, code);   // top chord
    beam(B, P(0, side), P(1, side), lo(0), hi(1), cm, cm, src, code);   // inclined end posts
    beam(B, P(np - 1, side), P(np, side), hi(np - 1), lo(np), cm, cm, src, code);
    for (let j = 1; j < np; j++) beam(B, P(j, side), P(j, side), lo(j), hi(j), wm, wm, src, code);   // verticals
    for (let j = 1; j < np - 1; j++) {   // Pratt diagonals, down toward mid-span
      if (j < np / 2) beam(B, P(j, side), P(j + 1, side), hi(j), lo(j + 1), wm, wm, src, code);
      else beam(B, P(j, side), P(j + 1, side), lo(j), hi(j + 1), wm, wm, src, code);
    }
  }
  for (let j = 1; j < np; j++) beam(B, P(j, -1), P(j, 1), hi(j), hi(j), wm, wm, src, code);   // top struts
}

/** A bridge's sourced layout (RiverBridge `layout`) along a line: placed so its first tower pier's centre is at the
 *  measured tower (`towers`), else centred on the water; spans and piers in order from west to east. A pier is drawn
 *  at its sourced length; a tower pier carries a lift tower of the measured one's plan and height. */
function addLayout(sup: BoxBuilder, tr: BoxBuilder, L: Line, rec: RiverBridge, wet: [number, number][], half: number, girder: number,
  upper: (x: number, y: number) => number, code: number, k: number, kt: number): void {
  const items = rec.layout!, tw = rec.towers;
  const len = (i: LayoutItem) => ('span_m' in i ? i.span_m : i.pier_m), total = items.reduce((t, i) => t + len(i), 0);
  const ti = items.findIndex(i => 'pier_m' in i && i.tower);
  let west: number, dir: number, along = 0, across = 0;
  if (tw && ti >= 0) {
    const n = tw.ring.length / 2;
    let cx = 0, cy = 0;
    for (let v = 0; v < n; v++) { cx += tw.ring[2 * v] / n; cy += tw.ring[2 * v + 1] / n; }
    const p = nearestOn(L, cx, cy), f = at(L, p.s);
    dir = f.tx >= 0 ? 1 : -1;   // scene x runs east: the layout runs west to east
    for (let v = 0; v < n; v++) {   // the measured tower's plan, along the track and across it
      const dx = tw.ring[2 * v] - cx, dy = tw.ring[2 * v + 1] - cy;
      along = Math.max(along, 2 * Math.abs(dx * f.tx + dy * f.ty)); across = Math.max(across, 2 * Math.abs(dx * f.nx + dy * f.ny));
    }
    const off = items.slice(0, ti).reduce((t, i) => t + len(i), 0) + len(items[ti]) / 2;
    west = p.s - dir * off;
  } else {
    const mid = wet.length ? (wet[0][0] + wet[wet.length - 1][1]) / 2 : (L.S[0] + L.S[L.n - 1]) / 2;
    dir = at(L, mid).tx >= 0 ? 1 : -1;
    west = mid - dir * total / 2;
  }
  let s = west;
  for (const it of items) {
    const l = len(it), sa = Math.min(s, s + dir * l), sb = Math.max(s, s + dir * l);
    s += dir * l;
    if ('pier_m' in it) {
      const f = at(L, (sa + sb) / 2);
      const ring = rect(f.x, f.y, f.tx, f.ty, Math.max(it.pier_m, RAIL_RIVER.pier_along_m), 2 * (half + RAIL_RIVER.pier_overhang_m));
      const g = ring.map(([qx, qy]) => upper(qx, qy));
      if (f.h - girder - Math.max(...g) > 0.5) sup.stand(ring, ring.map(() => f.h - girder), g, k, code);
      if (it.tower && tw) addLiftTower(tr, f, along || it.pier_m, Math.max(across, 2 * half), tw.height_m, upper(f.x, f.y), kt);
      continue;
    }
    if (it.truss === 'warren') {
      const depth = it.depth_m ?? (it.lift ? RAIL_RIVER.lift_depth_frac * it.span_m : RAIL_RIVER.truss_depth_m);
      addWarren(tr, L, sa, sb, half, depth, it.panel_m ?? RAIL_RIVER.warren_panel_m, k, RUST_CODE);
    } else {
      addPetit(tr, L, sa, sb, half, it.depth_m ?? RAIL_RIVER.truss_depth_m, it.truss === 'petit' ? RAIL_RIVER.petit_end_frac : 1,
        it.panel_m ?? 2 * RAIL_RIVER.truss_panel_m, it.truss === 'petit', k, RUST_CODE);
    }
  }
}

/** A Petit (or, with `sub` false and `endFrac` 1, a Pratt) through truss from station s0 to s1: main panels of about
 *  `panel` metres; the top chord polygonal, `depth` at mid-span and `endFrac` of it at the end posts' tops (a parabola
 *  through the panel points); inclined end posts, verticals, and diagonals down toward mid-span; a Petit truss's
 *  sub-verticals from the bottom chord at each half-panel point up to the main diagonal; struts across the top. */
function addPetit(B: BoxBuilder, L: Line, s0: number, s1: number, half: number, depth: number, endFrac: number, panel: number,
  sub: boolean, src: number, code: number): void {
  const { chord_m: cm, web_m: wm } = RAIL_RIVER;
  const np = Math.max(4, 2 * Math.round((s1 - s0) / panel / 2));
  const node = (j: number) => at(L, s0 + (s1 - s0) * j / np);
  const P = (j: number, side: number): [number, number] => {
    const q = node(j), d = side * (half - cm / 2);
    return [q.x + q.nx * d, q.y + q.ny * d];
  };
  const dAt = (j: number) => { const u = (j - np / 2) / (np / 2 - 1); return depth * (endFrac + (1 - endFrac) * (1 - u * u)); };
  const lo = (j: number) => node(j).h - cm / 2, hi = (j: number) => node(j).h + dAt(j) - cm / 2;
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  for (const side of [-1, 1]) {
    for (let j = 0; j < np; j++) beam(B, P(j, side), P(j + 1, side), lo(j), lo(j + 1), cm, cm, src, code);   // bottom chord
    for (let j = 1; j < np - 1; j++) beam(B, P(j, side), P(j + 1, side), hi(j), hi(j + 1), cm, cm, src, code);   // top chord
    beam(B, P(0, side), P(1, side), lo(0), hi(1), cm, cm, src, code);   // inclined end posts
    beam(B, P(np - 1, side), P(np, side), hi(np - 1), lo(np), cm, cm, src, code);
    for (let j = 1; j < np; j++) beam(B, P(j, side), P(j, side), lo(j), hi(j), wm, wm, src, code);   // verticals
    for (let j = 0; j < np; j++) {
      // the main diagonal (an end post in the end panels), down toward mid-span
      const down = j < np / 2;
      const [a, ha, b, hb] = j === 0 ? [P(0, side), lo(0), P(1, side), hi(1)] : j === np - 1 ? [P(j, side), hi(j), P(j + 1, side), lo(j + 1)]
        : down ? [P(j, side), hi(j), P(j + 1, side), lo(j + 1)] : [P(j, side), lo(j), P(j + 1, side), hi(j + 1)];
      if (j > 0 && j < np - 1) beam(B, a, b, ha, hb, wm, wm, src, code);
      if (!sub) continue;
      // a Petit truss's sub-vertical: from the bottom chord at the half-panel point up to the diagonal's middle
      const q = at(L, s0 + (s1 - s0) * (j + 0.5) / np), m = mid(a, b), d = side * (half - cm / 2);
      beam(B, [q.x + q.nx * d, q.y + q.ny * d], m, q.h - cm / 2, (ha + hb) / 2, wm, wm, src, code);
    }
  }
  for (let j = 1; j < np; j++) beam(B, P(j, -1), P(j, 1), hi(j), hi(j), wm, wm, src, code);   // top struts
}

/** A Warren through truss with parallel chords from station s0 to s1 (a lift span): vertical end posts, diagonals
 *  alternating up and down over panels of about `panel` metres, struts across the top. */
function addWarren(B: BoxBuilder, L: Line, s0: number, s1: number, half: number, depth: number, panel: number, src: number, code: number): void {
  const { chord_m: cm, web_m: wm } = RAIL_RIVER;
  const np = Math.max(2, Math.round((s1 - s0) / panel));
  const node = (j: number) => at(L, s0 + (s1 - s0) * j / np);
  const P = (j: number, side: number): [number, number] => {
    const q = node(j), d = side * (half - cm / 2);
    return [q.x + q.nx * d, q.y + q.ny * d];
  };
  const lo = (j: number) => node(j).h - cm / 2, hi = (j: number) => node(j).h + depth - cm / 2;
  for (const side of [-1, 1]) {
    for (let j = 0; j < np; j++) {
      beam(B, P(j, side), P(j + 1, side), lo(j), lo(j + 1), cm, cm, src, code);   // bottom chord
      beam(B, P(j, side), P(j + 1, side), hi(j), hi(j + 1), cm, cm, src, code);   // top chord
      if (j % 2 === 0) beam(B, P(j, side), P(j + 1, side), lo(j), hi(j + 1), wm, wm, src, code);
      else beam(B, P(j, side), P(j + 1, side), hi(j), lo(j + 1), wm, wm, src, code);
    }
    for (const j of [0, np]) beam(B, P(j, side), P(j, side), lo(j), hi(j), cm, cm, src, code);   // end posts
  }
  for (let j = 0; j <= np; j++) beam(B, P(j, -1), P(j, 1), hi(j), hi(j), wm, wm, src, code);   // top struts
}

/** An open steel lift tower on a pier: four corner legs from the drawn ground (`base`, at the pier's centre) to
 *  `height` (true metres) over it, a horizontal girt and crossed braces on each face in every bay of about
 *  RAIL_RIVER.tower_bay_m, and the machinery house on top. */
function addLiftTower(B: BoxBuilder, f: { x: number; y: number; tx: number; ty: number }, along: number, across: number, height: number,
  base: number, src: number): void {
  const { tower_leg_m: lm, web_m: wm, tower_bay_m, tower_house_m } = RAIL_RIVER, ex = terrainState.exag, code = RUST_CODE;
  const c = rect(f.x, f.y, f.tx, f.ty, along - lm, across - lm), top = base + height - tower_house_m;
  const nb = Math.max(1, Math.round((top - base) / tower_bay_m));
  for (const p of c) beam(B, p, p, base, top, lm, lm, src, code);   // legs
  for (let b = 0; b < nb; b++) {
    const h0 = base + (top - base) * b / nb, h1 = base + (top - base) * (b + 1) / nb;
    for (let e = 0; e < 4; e++) {
      const p = c[e], q = c[(e + 1) % 4];
      beam(B, p, q, h1, h1, wm, wm, src, code);   // girt
      beam(B, p, q, h0, h1, wm, wm, src, code);   // braces, crossed
      beam(B, q, p, h0, h1, wm, wm, src, code);
    }
  }
  const house = rect(f.x, f.y, f.tx, f.ty, along, across);
  B.add(house, house.map(() => top / ex), house.map(() => tower_house_m), src, code);
}

/** The stretches [s0, s1] of a run [a, b] over water: sampled every 4 m, dry gaps under RAIL_RIVER.gap_m spanned, and
 *  only stretches of RAIL_RIVER.min_wet_m or more kept. */
function wetStretches(L: Line, a: number, b: number, wet: XY): [number, number][] {
  const out: [number, number][] = [], STEP = 4;
  let open = -1;
  for (let s = L.S[a]; s <= L.S[b] + 1e-6; s += STEP) {
    const p = at(L, s), w = wet(p.x, p.y);
    if (w && open < 0) open = s;
    if (!w && open >= 0) { out.push([open, s - STEP]); open = -1; }
  }
  if (open >= 0) out.push([open, L.S[b]]);
  const merged: [number, number][] = [];
  for (const w of out) {
    const last = merged[merged.length - 1];
    if (last && w[0] - last[1] < RAIL_RIVER.gap_m) last[1] = w[1]; else merged.push([w[0], w[1]]);
  }
  return merged.filter(([p, q]) => q - p >= RAIL_RIVER.min_wet_m);
}

/** Whether (x, y) is inside a closed ring (x, y, x, y, ...), even-odd. */
function inRing(r: number[], x: number, y: number): boolean {
  let inside = false;
  for (let v = 0, n = r.length / 2, w = n - 1; v < n; w = v++) {
    const xv = r[v * 2], yv = r[v * 2 + 1], xw = r[w * 2], yw = r[w * 2 + 1];
    if ((yv > y) !== (yw > y) && x < (xw - xv) * (y - yv) / (yw - yv) + xv) inside = !inside;
  }
  return inside;
}

/** The recorded elevated railways' structure alone (railStructures().recorded). */
export function elevatedStructure(rail: LayerData, t: TerrainData): ElevatedStructure | null {
  return railStructures(rail, t).recorded;
}

/** The structures of a profiled road layer's raised expressways (`cls` 1) and ramps (`cls` 6). The streets on the
 *  Delaware bridges (the other profiled roads) are carried by the bridges' decks. No column stands where `pier` does not
 *  hold (a landmark bridge, which draws its own piers); the deck runs on. Over a river (`water`, a stretch of at least
 *  RAIL_RIVER.min_wet_m) it stands on solid piers at a rail bridge's span, not on bents: no bridge here stands on
 *  columns every 30 m in the Schuylkill (# heuristic). */
export function roadStructure(roads: LayerData, t: TerrainData, onDeck?: XY, avoid?: Clash, pier?: XY, water?: LayerData): ElevatedStructure | null {
  // an expressway's column clears every street, the one it runs along included (the El's columns stand in its street)
  const strict: Clash | undefined = avoid && { ...avoid, line: (x, y, r, zb, zt) => avoid.line(x, y, r, zb, zt) };
  const cls = roads.arrays.cls as Uint8Array | undefined, width = roads.arrays.width as Float32Array | undefined;
  if (!roads.arrays.tgz || !cls) return null;
  const upper = upperOf(t), deck = new BoxBuilder(), sup = new BoxBuilder();
  const runs: { L: Line; a: number; b: number; i: number }[] = [];
  for (let i = 0; i < roads.count; i++) {
    if (cls[i] !== 1 && cls[i] !== 6) continue;
    const L = lineOf(roads, i);
    if (!L) continue;
    for (const [a, b] of raisedRuns(L, upper, STRUCTURE[cls[i] === 1 ? 'expressway' : 'ramp'].girder, onDeck, RAISED_M, BANK_REACH_M)) runs.push({ L, a, b, i });
  }
  const wetAt = water ? waterTest(water, cellsOf(runs.map(r => r.L))) : null;
  for (const { L, a, b, i } of runs) {
    const name: StructureName = cls[i] === 1 ? 'expressway' : 'ramp', c = STRUCTURE[name], code = STRUCTURE_CODE[name];
    const half = deckWidth(c, width?.[i] ?? (cls[i] === 1 ? 12 : 8)) / 2;
    const wet = wetAt ? wetStretches(L, a, b, wetAt) : [];
    const inWet = (s: number) => wet.some(([p, q]) => s > p - RAIL_RIVER.pier_along_m && s < q + RAIL_RIVER.pier_along_m);
    addRun(deck, sup, L, a, b, c, half, upper, i, code, pier, wet.length ? s => !inWet(s) : undefined, false, strict);
    for (const [p, q] of wet) {
      const n = Math.max(1, Math.round((q - p) / RAIL_RIVER.span_m));
      for (let j = 0; j <= n; j++) {
        const f = at(L, p + (q - p) * j / n);
        if (pier && !pier(f.x, f.y)) continue;
        const ring = rect(f.x, f.y, f.tx, f.ty, RAIL_RIVER.pier_along_m, 2 * half), g = ring.map(([x, y]) => upper(x, y)), top = f.h - c.girder;
        // one on a bank that would stand in a riverside road is left out, and the span reaches past it
        if (strict && [[f.x, f.y], ...ring].some(([x, y]) => strict.line(x, y, 0, upper(x, y), top, { x: f.x, y: f.y, tx: f.tx, ty: f.ty }))) continue;
        if (top - Math.max(...g) > 0.5) sup.stand(ring, ring.map(() => top), g, i, code);
      }
    }
  }
  return finish(deck, sup);
}

/** The decks of a profiled road layer's raised city streets (`cls` 2 to 5; see the header): the slab in `deck`, drawn
 *  always; the parapets and bents in `supports`, illustrative. A vertex where `skip` holds (a Delaware deck, a
 *  landmark bridge's) is never on one. No bent stands where `pier` does not hold (a street bridge on its own piers). */
export function streetStructure(roads: LayerData, t: TerrainData, skip?: XY, avoid?: Clash, pier?: XY): ElevatedStructure | null {
  const cls = roads.arrays.cls as Uint8Array | undefined, width = roads.arrays.width as Float32Array | undefined;
  const walk = roads.arrays.walk as Float32Array | undefined;
  if (!roads.arrays.tgz || !cls) return null;
  // A street over a dated cut (a cross street over an expressway's trench) is measured over today's ground, which the
  // cut took down: over the ground before it (the overlays' upper surface) it would lie at grade and get no slab, and
  // the line in the trench would show through it. Its bents stand on the cut's floor, and its boxes are drawn from the
  // year the cut was made (cutYearAt), as the street before that ran on the ground.
  const now = nowOf(t), deck = new BoxBuilder(), sup = new BoxBuilder(), c = STRUCTURE.street, code = STRUCTURE_CODE.street;
  const runs: Run[] = [];
  for (let i = 0; i < roads.count; i++) {
    if (cls[i] < 2 || cls[i] > 5) continue;
    const L = lineOf(roads, i);
    if (!L) continue;
    const half = ((width?.[i] ?? 10) + 2 * (walk?.[i] ?? 0)) / 2;
    for (const [a, b] of raisedRuns(L, now, c.girder, skip, STREET_RAISED_M)) runs.push({ L, a, b, i, half });
  }
  const within = onOtherRun(runs);
  for (const { L, a, b, i, half } of runs) {
    let from = 0;
    for (let v = a; v <= b; v++) from = Math.max(from, cutYearAt(t, L.X[v], L.Y[v]));
    deck.from = sup.from = from;
    addRun(deck, sup, L, a, b, c, half, now, i, code, pier, undefined, true, avoid);
    // the parapets, on the slab's edges, but not across the slab of another street that joins or forks there
    edgeWalls(sup, L, a, b, half, PARAPET_H_M, PARAPET_W_M, i, code, (x, y, h) => within(x, y, h, i));
  }
  deck.from = sup.from = 0;
  return finish(deck, sup);
}

interface Run { L: Line; a: number; b: number; i: number; half: number }
const RUN_CELL_M = 40, PARAPET_LEVEL_M = 1.5, PARAPET_IN_M = 0.5, PARAPET_PIECE_M = 3.0;   // # heuristic: slabs within PARAPET_LEVEL_M (true metres) are one deck; a parapet this far inside another's edge is cut, in pieces this long

/** Whether (x, y) at the drawn height h lies on the slab of a run of a line other than `i`, at about its level. */
function onOtherRun(runs: Run[]): (x: number, y: number, h: number, i: number) => boolean {
  const cells = new Map<string, [Run, number][]>(), key = (x: number, y: number) => `${Math.floor(x / RUN_CELL_M)},${Math.floor(y / RUN_CELL_M)}`;
  for (const r of runs) for (let v = r.a; v < r.b; v++) {
    const { X, Y } = r.L, seen = new Set<string>(), m = r.half;
    for (let x = Math.min(X[v], X[v + 1]) - m; ; x += RUN_CELL_M) {
      const xx = Math.min(x, Math.max(X[v], X[v + 1]) + m);
      for (let y = Math.min(Y[v], Y[v + 1]) - m; ; y += RUN_CELL_M) {
        const yy = Math.min(y, Math.max(Y[v], Y[v + 1]) + m), k = key(xx, yy);
        if (!seen.has(k)) { seen.add(k); const c = cells.get(k); if (c) c.push([r, v]); else cells.set(k, [[r, v]]); }
        if (yy < y || yy >= Math.max(Y[v], Y[v + 1]) + m) break;
      }
      if (xx < x || xx >= Math.max(X[v], X[v + 1]) + m) break;
    }
  }
  return (x, y, h, i) => (cells.get(key(x, y)) ?? []).some(([r, v]) => {
    if (r.i === i) return false;
    const { X, Y, H } = r.L, dx = X[v + 1] - X[v], dy = Y[v + 1] - Y[v], l2 = dx * dx + dy * dy;
    if (l2 < 1e-6) return false;
    const f = ((x - X[v]) * dx + (y - Y[v]) * dy) / l2;
    if (f < 0 || f > 1) return false;
    return Math.hypot(x - X[v] - f * dx, y - Y[v] - f * dy) < r.half - PARAPET_IN_M
      && Math.abs(H[v] + (H[v + 1] - H[v]) * f - h) < PARAPET_LEVEL_M * terrainState.exag;
  });
}

/** Walls along both edges of each run [a, b] of a line: `h` high and `t` thick, on the deck's top (`half` from the
 *  line), into `bx`. Where `cut` holds at some of a segment's pieces, those pieces are left out. */
function edgeWalls(bx: BoxBuilder, L: Line, a: number, b: number, half: number, h: number, t: number, src: number, code: number,
  cut?: (x: number, y: number, h: number) => boolean): void {
  const ex = terrainState.exag, { X, Y, H, NX, NY, S } = L;
  for (let v = a; v < b; v++) {
    if (S[v + 1] - S[v] < 1e-3) continue;
    const w = v + 1;
    for (const side of [-1, 1]) {
      const o = half - t, e = half;
      const at = (f: number, d: number): [number, number] => [
        X[v] + (X[w] - X[v]) * f + (NX[v] + (NX[w] - NX[v]) * f) * side * d,
        Y[v] + (Y[w] - Y[v]) * f + (NY[v] + (NY[w] - NY[v]) * f) * side * d];
      const zAt = (f: number) => H[v] + (H[w] - H[v]) * f;
      const wall = (f0: number, f1: number) => bx.add([at(f0, o), at(f1, o), at(f1, e), at(f0, e)],
        [zAt(f0), zAt(f1), zAt(f1), zAt(f0)].map(z => z / ex), [h, h, h, h], src, code);
      const n = cut ? Math.max(1, Math.ceil((S[w] - S[v]) / PARAPET_PIECE_M)) : 1;
      const open = Array.from({ length: n }, (_, k) => { const f = (k + 0.5) / n; return !cut?.(...at(f, e), zAt(f)); });
      if (open.every(Boolean)) { wall(0, 1); continue; }
      for (let k = 0; k < n; k++) if (open[k]) wall(k / n, (k + 1) / n);
    }
  }
}

/** The footbridges, stairs, and boardwalks (pipeline/footbridges.py: lines with heights of their own): a slab
 *  `footbridge.girder` deep whose top is the walk, drawn always, as the walk is drawn only here; railings and bents,
 *  illustrative. The whole of each line, from abutment to abutment. A walk `hung` on a river bridge stands on no bents
 *  of its own. */
export function footbridgeStructure(fb: LayerData, t: TerrainData, avoid?: Clash): ElevatedStructure | null {
  const width = fb.arrays.width as Float32Array | undefined;
  const hung = fb.arrays.hung as Uint8Array | undefined, none = () => false;
  if (!fb.arrays.tgz) return null;
  const upper = upperOf(t), deck = new BoxBuilder(), sup = new BoxBuilder(), c = STRUCTURE.footbridge, code = STRUCTURE_CODE.footbridge;
  for (let i = 0; i < fb.count; i++) {
    const L = lineOf(fb, i);
    if (!L) continue;
    const half = (width?.[i] ?? 2.5) / 2;
    addRun(deck, sup, L, 0, L.n - 1, c, half, upper, i, code, undefined, hung?.[i] ? none : undefined, false, avoid);
    edgeWalls(sup, L, 0, L.n - 1, half, RAILING_H_M, RAILING_W_M, i, code);
  }
  return finish(deck, sup);
}

/** The Delaware bridges' decks (the `bridges` layer, profiled) at their own width, with piers where `land` holds. */
export function bridgeStructure(bridges: LayerData, t: TerrainData, land?: XY, avoid?: Clash): ElevatedStructure | null {
  if (!bridges.arrays.tgz) return null;
  const width = bridges.arrays.width as Float32Array | undefined, c = STRUCTURE.bridge;
  const upper = upperOf(t), deck = new BoxBuilder(), sup = new BoxBuilder();
  for (let i = 0; i < bridges.count; i++) {
    const L = lineOf(bridges, i);
    if (!L) continue;
    const half = deckWidth(c, width?.[i] ?? 10) / 2;
    for (const [a, b] of raisedRuns(L, upper, c.girder)) addRun(deck, sup, L, a, b, c, half, upper, i, STRUCTURE_CODE.bridge, land, undefined, false, avoid);
  }
  return finish(deck, sup);
}

/** What a support must not stand in (clashTest): `line` names the drawn road or rail line whose surface lies within
 *  `r` of (x, y) (plus the line's half-width) at a drawn height between `zb` - CLASH_BELOW_M and `zt` - CLASH_ABOVE_M,
 *  or null where there is none. */
export interface Clash { line: (x: number, y: number, r: number, zb: number, zt: number, along?: Along) => string | null }
/** The line a support holds up, at the support's station: its centre and unit direction. A city street the line runs
 *  along and over (the El over Market Street, whose columns stand at its curbs) is not a clash: its centre is on that
 *  street's surface and the two run within 25 degrees (CLASH_ALONG_COS). An expressway's, a ramp's, or a track's lanes
 *  under a parallel structure are. */
export interface Along { x: number; y: number; tx: number; ty: number }
const CLASH_ALONG_COS = Math.cos(25 * Math.PI / 180);   // # heuristic
export const RAIL_DRAWN_W_M = 5.0;   // as the rail layer draws a main line (pipeline/config.py YARD_TRACK_WIDTH_M's note)
/** The year whose lines and solids `clashTest` keeps (the scene's present, as pipeline/road_checks.py YEAR): a street
 *  bridge's earlier decks do not move today's columns, nor does the track a viaduct replaced on the street under it (a
 *  line raised in a dated work has a ring for each period: applyProfiles). */
export const CLASH_YEAR = 2026;
const SOLID_PAD_M = 3.0;   // a solid is indexed this far past its corners, more than any column's half-width
export const CLASH_BELOW_M = 2.5, CLASH_ABOVE_M = 0.5;   // # heuristic: a support's foot and top, give or take (config.STRUCTURE_CLASH_BELOW_M, _ABOVE_M)

/** The drawn surfaces of the roads and rail lines (profiled: each vertex at the height its path layer draws it; draped:
 *  on today's ground; tunnels: none), indexed for `Clash.line`. A city street (`cls` 2 to 5) is as wide as its slab
 *  where streetStructure puts it on one (more than STREET_RAISED_M over today's ground at either end of a segment):
 *  its carriageway and sidewalks (`walk`), so no column stands in a raised street's sidewalk. A raised track is as
 *  wide as a viaduct's deck, so no column goes through the deck beside the track. `solids` are boxes in
 *  the layers' form (a street bridge's deck and piers: landmarkBridgeBoxes, level 0) whose top is a surface too: a
 *  support may not pass through it. `keep` says which of a set's boxes count (today's, not an earlier bridge's). */
export function clashTest(roads: LayerData, rail: LayerData | null, t: TerrainData,
  solids?: { boxes: Boxes; keep?: (i: number) => boolean; name: string }[]): Clash {
  const ex = terrainState.exag, now = nowOf(t);
  // x0, y0, h0, x1, y1, h1, reach (the half-width a support may not stand in), line (index into names), and the
  // carriageway's half-width (for the street a line runs along, which stays its own width)
  const segs: number[] = [], SEG = 9;
  const names: string[] = [];
  const cells = new Map<number, number[]>(), key = (cx: number, cy: number) => cx * 100003 + cy;
  const add = (d: LayerData, what: (i: number) => string | null, halfOf: (i: number) => number, raisedHalfOf?: (i: number) => number) => {
    const si = d.arrays.startIndices as Uint32Array, pos = d.arrays.positions as Float32Array;
    const tgz = d.arrays.tgz as Float32Array | undefined, tgo = d.arrays[TGO_ARRAY] as Float32Array | undefined;
    const end = d.arrays.end as Float32Array | undefined;
    for (let i = 0; i < d.count; i++) {
      const name = what(i);
      if (name === null || (end && end[i] <= CLASH_YEAR)) continue;
      const li = names.push(name) - 1, half = halfOf(i), wide = raisedHalfOf ? raisedHalfOf(i) : half;
      const hOf = (v: number) => {
        const x = pos[v * 2], y = pos[v * 2 + 1], z = tgz ? tgz[v] : -9999;
        if (z === -9999) return groundAt(t, x, y, 9999);
        if (z < -9000) return NaN;   // a tunnel's vertex
        const o = tgo ? tgo[v] : 0;
        return (z - o) * ex + o;
      };
      for (let v = si[i]; v + 1 < si[i + 1]; v++) {
        const h0 = hOf(v), h1 = hOf(v + 1);
        if (Number.isNaN(h0) || Number.isNaN(h1)) continue;
        const x0 = pos[v * 2], y0 = pos[v * 2 + 1], x1 = pos[v * 2 + 2], y1 = pos[v * 2 + 3], k = segs.length / SEG;
        const raised = wide > half && Math.max(h0 - now(x0, y0), h1 - now(x1, y1)) > STREET_RAISED_M;
        const reach = raised ? wide : half;
        segs.push(x0, y0, h0, x1, y1, h1, reach, li, half);
        for (let cx = Math.floor((Math.min(x0, x1) - reach) / CELL_M); cx <= Math.floor((Math.max(x0, x1) + reach) / CELL_M); cx++) {
          for (let cy = Math.floor((Math.min(y0, y1) - reach) / CELL_M); cy <= Math.floor((Math.max(y0, y1) + reach) / CELL_M); cy++) {
            const l = cells.get(key(cx, cy)); if (l) l.push(k); else cells.set(key(cx, cy), [k]);
          }
        }
      }
    }
  };
  const cls = roads.arrays.cls as Uint8Array | undefined, width = roads.arrays.width as Float32Array | undefined;
  const walk = roads.arrays.walk as Float32Array | undefined;
  const KIND = ['road', 'expressway', 'street', 'street', 'street', 'street', 'ramp'];
  add(roads, i => `${KIND[cls?.[i] ?? 2] ?? 'road'} (road ${i})`, i => (width?.[i] ?? 10) / 2,
    i => ((cls?.[i] ?? 2) >= 2 && (cls?.[i] ?? 2) <= 5 ? ((width?.[i] ?? 10) + 2 * (walk?.[i] ?? 0)) / 2 : (width?.[i] ?? 10) / 2));
  if (rail) add(rail, i => `rail (rail ${i})`, () => RAIL_DRAWN_W_M / 2, () => STRUCTURE.viaduct.deck_w! / 2);
  // the solids: each box's ring and its top (drawn metres, the highest corner's), in their own cells
  const rings: { xy: Float32Array; top: number; name: string }[] = [];
  const boxCells = new Map<number, number[]>();
  for (const { boxes: b, keep, name } of solids ?? []) {
    for (let i = 0; i < b.count; i++) {
      if (keep && !keep(i)) continue;
      const a = b.startIndices[i], e = b.startIndices[i + 1];
      const n = e - a - (e - a > 1 && b.positions[a * 2] === b.positions[(e - 1) * 2] && b.positions[a * 2 + 1] === b.positions[(e - 1) * 2 + 1] ? 1 : 0);
      if (n < 3) continue;
      let top = -Infinity, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (let v = a; v < a + n; v++) {
        const x = b.positions[v * 2], y = b.positions[v * 2 + 1], z = b.tgZ[v];
        const base = z <= -9998 && z > -10000 ? now(x, y) : z < -TUNNEL_CODE_OFFSET / 2 ? (z + TUNNEL_CODE_OFFSET) * ex : z * ex;
        top = Math.max(top, base + b.elevation[v]);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      const k = rings.push({ xy: b.positions.slice(a * 2, (a + n) * 2), top, name }) - 1;
      for (let cx = Math.floor((x0 - SOLID_PAD_M) / CELL_M); cx <= Math.floor((x1 + SOLID_PAD_M) / CELL_M); cx++) {
        for (let cy = Math.floor((y0 - SOLID_PAD_M) / CELL_M); cy <= Math.floor((y1 + SOLID_PAD_M) / CELL_M); cy++) {
          const l = boxCells.get(key(cx, cy)); if (l) l.push(k); else boxCells.set(key(cx, cy), [k]);
        }
      }
    }
  }
  /** Whether a column of radius r at (x, y) stands in ring k: its centre inside, or the ring's edge within r. */
  const inRingR = (k: number, x: number, y: number, r: number) => {
    const q = rings[k].xy, n = q.length / 2;
    let inside = false, near = false;
    for (let v = 0, w = n - 1; v < n; w = v++) {
      const xv = q[v * 2], yv = q[v * 2 + 1], xw = q[w * 2], yw = q[w * 2 + 1];
      if ((yv > y) !== (yw > y) && x < (xw - xv) * (y - yv) / (yw - yv) + xv) inside = !inside;
      const dx = xw - xv, dy = yw - yv, f = Math.max(0, Math.min(1, ((x - xv) * dx + (y - yv) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - xv - dx * f, y - yv - dy * f) <= r) near = true;
    }
    return inside || near;
  };
  return {
    line: (x, y, r, zb, zt, along) => {
      for (const k of boxCells.get(key(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) ?? []) {
        const h = rings[k].top;
        if (h < zb - CLASH_BELOW_M || h > zt - CLASH_ABOVE_M) continue;
        if (inRingR(k, x, y, r)) return rings[k].name;
      }
      for (const k of cells.get(key(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) ?? []) {
        const o = k * SEG, x0 = segs[o], y0 = segs[o + 1], dx = segs[o + 3] - x0, dy = segs[o + 4] - y0;
        const f = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
        if (Math.hypot(x - x0 - dx * f, y - y0 - dy * f) > segs[o + 6] + r) continue;
        const h = segs[o + 2] + (segs[o + 5] - segs[o + 2]) * f;
        if (h < zb - CLASH_BELOW_M || h > zt - CLASH_ABOVE_M) continue;
        if (along && names[segs[o + 7]].startsWith('street')) {   // the city street the line runs along and over
          const l = Math.hypot(dx, dy) || 1;
          if (Math.abs((dx * along.tx + dy * along.ty) / l) > CLASH_ALONG_COS) {
            const g = Math.max(0, Math.min(1, ((along.x - x0) * dx + (along.y - y0) * dy) / (l * l)));
            if (Math.hypot(along.x - x0 - dx * g, along.y - y0 - dy * g) <= segs[o + 8]) continue;
          }
        }
        return names[segs[o + 7]];
      }
      return null;
    },
  };
}

/** Bounding box of a line layer, grown by `pad` metres: [x0, y0, x1, y1]. */
function bbox(d: LayerData, pad: number): [number, number, number, number] {
  const pos = d.arrays.positions as Float32Array;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let v = 0; v < pos.length; v += 2) { x0 = Math.min(x0, pos[v]); x1 = Math.max(x1, pos[v]); y0 = Math.min(y0, pos[v + 1]); y1 = Math.max(y1, pos[v + 1]); }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}

const CELL_M = 50;

/** Whether a point is on a Delaware bridge's deck: within its half-width plus `margin` of its centerline. */
export function onBridgeDeck(bridges: LayerData, margin = BRIDGE_MARGIN_M): XY {
  const si = bridges.arrays.startIndices as Uint32Array, pos = bridges.arrays.positions as Float32Array;
  const width = bridges.arrays.width as Float32Array | undefined;
  const cells = new Map<number, number[]>(), key = (cx: number, cy: number) => cx * 100003 + cy;
  const segs: number[] = [];   // x0, y0, x1, y1, reach
  for (let i = 0; i < bridges.count; i++) {
    const reach = (width?.[i] ?? 10) / 2 + margin;
    for (let v = si[i]; v + 1 < si[i + 1]; v++) {
      const k = segs.length / 5, x0 = pos[v * 2], y0 = pos[v * 2 + 1], x1 = pos[v * 2 + 2], y1 = pos[v * 2 + 3];
      segs.push(x0, y0, x1, y1, reach);
      for (let cx = Math.floor((Math.min(x0, x1) - reach) / CELL_M); cx <= Math.floor((Math.max(x0, x1) + reach) / CELL_M); cx++) {
        for (let cy = Math.floor((Math.min(y0, y1) - reach) / CELL_M); cy <= Math.floor((Math.max(y0, y1) + reach) / CELL_M); cy++) {
          const l = cells.get(key(cx, cy)); if (l) l.push(k); else cells.set(key(cx, cy), [k]);
        }
      }
    }
  }
  return (x, y) => {
    for (const k of cells.get(key(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) ?? []) {
      const x0 = segs[k * 5], y0 = segs[k * 5 + 1], dx = segs[k * 5 + 2] - x0, dy = segs[k * 5 + 3] - y0;
      const f = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - x0 - dx * f, y - y0 - dy * f) <= segs[k * 5 + 4]) return true;
    }
    return false;
  };
}

/** The 50 m cells (and their neighbours) that the lines pass through. */
function cellsOf(lines: Line[]): Set<number> {
  const out = new Set<number>();
  for (const L of lines) for (let v = 0; v < L.n; v++) {
    const cx = Math.floor(L.X[v] / CELL_M), cy = Math.floor(L.Y[v] / CELL_M);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.add((cx + i) * 100003 + cy + j);
  }
  return out;
}

/** Whether a point is in water: in one of the water layer's triangles (an indexed mesh, taken triangle by triangle:
 *  parking_mesh.ts meshPolygons) standing in `year`. Only triangles touching the cells `want` holds are kept. */
function waterTest(layer: LayerData, want: Set<number> | ((cx: number, cy: number) => boolean), year = 2026): XY {
  const water = meshPolygons(layer);
  const si = water.arrays.startIndices as Uint32Array, pos = water.arrays.positions as Float32Array;
  const s = water.arrays.start as Float32Array, e = water.arrays.end as Float32Array;
  const key = (cx: number, cy: number) => cx * 100003 + cy;
  const keep = typeof want === 'function' ? want : (cx: number, cy: number) => want.has(key(cx, cy));
  const cells = new Map<number, number[]>();
  for (let i = 0; i < water.count; i++) {
    if (s[i] > year || e[i] <= year) continue;
    const a = si[i], b = si[i + 1];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let v = a; v < b; v++) { x0 = Math.min(x0, pos[v * 2]); x1 = Math.max(x1, pos[v * 2]); y0 = Math.min(y0, pos[v * 2 + 1]); y1 = Math.max(y1, pos[v * 2 + 1]); }
    for (let cx = Math.floor(x0 / CELL_M); cx <= Math.floor(x1 / CELL_M); cx++) {
      for (let cy = Math.floor(y0 / CELL_M); cy <= Math.floor(y1 / CELL_M); cy++) {
        if (!keep(cx, cy)) continue;
        const l = cells.get(key(cx, cy)); if (l) l.push(i); else cells.set(key(cx, cy), [i]);
      }
    }
  }
  return (x, y) => {
    for (const i of cells.get(key(Math.floor(x / CELL_M), Math.floor(y / CELL_M))) ?? []) {
      let inside = false;   // even-odd over the ring
      for (let v = si[i], w = si[i + 1] - 1; v < si[i + 1]; w = v++) {
        const xv = pos[v * 2], yv = pos[v * 2 + 1], xw = pos[w * 2], yw = pos[w * 2 + 1];
        if ((yv > y) !== (yw > y) && x < (xw - xv) * (y - yv) / (yw - yv) + xv) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  };
}

/** Whether a point near the Delaware bridges is on land: in none of the water layer's triangles standing in `year`.
 *  Only triangles within `near`'s box are kept. */
export function onLand(water: LayerData, near: LayerData, year = 2026): XY {
  const [bx0, by0, bx1, by1] = bbox(near, 200);
  const wet = waterTest(water, (cx, cy) => (cx + 1) * CELL_M >= bx0 && cx * CELL_M <= bx1 && (cy + 1) * CELL_M >= by0 && cy * CELL_M <= by1, year);
  return (x, y) => !wet(x, y);
}
