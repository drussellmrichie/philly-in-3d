/**
 * Street names on the interactive page (DESIGN.md 11.3): today's centerline names (pipeline/wayfinding.py,
 * street_labels.json), only in close views, in small pale type laid flat along the street and turned with it. Each
 * label stands in the years its street does (its `start`). The page thins them: arterials first, then nearer the
 * view's centre; one name a stretch of screen; none over another label, the HUD, or the frame's edge; none behind
 * a building; none seen so end-on that it would be squeezed. Never in a render (main.ts does not load them in render mode).
 *
 * Speed (DESIGN.md 14): the labels are worked out again only when the view, the quarter year, or what they keep out of
 * changes, and the text layer's data is the same object while the labels kept are the same (data identity, 14.1).
 */
import { TextLayer } from '@deck.gl/layers';
import { COORDINATE_SYSTEM, type Layer } from '@deck.gl/core';

/** Street names show from this zoom in. # heuristic: at 16 a CSS pixel is about 0.9 m, so a 13 px name of ten
 *  letters is about 70 m, a little over half of a Center City block. */
export const STREET_LABEL_ZOOM = 16;
/** At most this many names in a frame. # heuristic */
export const STREET_LABEL_MAX = 90;
/** Type size in CSS pixels at the view's centre, and the width of a letter as a share of it (system sans, semibold). */
export const STREET_LABEL_SIZE = 13;
const CHAR_W = 0.58;
/** A name is drawn only if its length on screen is at least this share of its length seen square on: a street that
 *  runs away from the camera would squeeze it. # heuristic */
const MIN_FORESHORTEN = 0.7;
/** The same name is not drawn twice within this many CSS pixels. # heuristic */
const SAME_NAME_PX = 360;
/** Space kept between a name and anything else on screen, in CSS pixels. */
const GAP_PX = 6;
/** Height above the ground under it, in metres: on the road's surface (drawn over everything, so it cannot sink into
 *  it). */
const LIFT_M = 0.2;
const M_PER_DEG_LAT = 111_320;
/** Printable ASCII: the centerline's names are all in it, and a fixed set keeps the font atlas from being rebuilt. */
const CHARSET = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));

/** street_labels.json (pipeline/wayfinding.py): columns, one row a label; x and y in metres from `origin`. */
export interface StreetLabelsFile {
  origin: [number, number]; m_per_deg: [number, number]; names: string[];
  name: number[]; x: number[]; y: number[]; angle: number[]; start: number[]; cls: number[];
}

export interface StreetLabels {
  n: number; names: string[]; origin: [number, number]; mPerDeg: [number, number];
  name: Uint16Array; x: Float32Array; y: Float32Array; ang: Float32Array; start: Float32Array; cls: Uint8Array;
}

export function prepareStreetLabels(f: StreetLabelsFile): StreetLabels {
  const n = f.x.length;
  return {
    n, names: f.names, origin: f.origin, mPerDeg: f.m_per_deg,
    name: Uint16Array.from(f.name), x: Float32Array.from(f.x), y: Float32Array.from(f.y),
    ang: Float32Array.from(f.angle, a => a * Math.PI / 180), start: Float32Array.from(f.start), cls: Uint8Array.from(f.cls),
  };
}

/** A name as drawn: its row, text, anchor (metres east and north of the file's origin, and above the ground), and
 *  angle (degrees anticlockwise from east, turned half round where the street's own direction would read right to left
 *  on screen). */
export interface DrawnName { i: number; text: string; position: [number, number, number]; angle: number }

export interface StreetLabelFrame {
  year: number; zoom: number; centre: [number, number];
  /** Metres a CSS pixel covers at the view's centre. */
  metresPerPixel: number;
  frame: [number, number];
  /** Screen position in CSS pixels of a lon/lat/z point (on the ground, with the terrain). */
  project: (p: [number, number, number]) => [number, number];
  /** Boxes already taken on screen: the HUD's cards and bar, and the map labels drawn. */
  avoid: [number, number, number, number][];
  /** Whether something stands between the eye and a point on the street (metres from the file's origin): label_sight.ts. */
  hidden?: (x: number, y: number) => boolean;
  /** Whether `hidden` could not tell for some point yet: the names drawn last then stay, and are placed again soon. */
  waiting?: () => boolean;
  /** A key for `avoid` and the view, from the caller: the work is done again only when it changes. */
  key: string;
}

type Seg = { a: [number, number]; b: [number, number]; h: number };

/** Distance between segments pq and rs (2-D). */
export function segmentDistance(p: [number, number], q: [number, number], r: [number, number], s: [number, number]): number {
  const pt = (x: [number, number], a: [number, number], b: [number, number]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    const t = L > 0 ? Math.max(0, Math.min(1, ((x[0] - a[0]) * dx + (x[1] - a[1]) * dy) / L)) : 0;
    return Math.hypot(x[0] - a[0] - t * dx, x[1] - a[1] - t * dy);
  };
  const cross = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = cross(p, q, r), d2 = cross(p, q, s), d3 = cross(r, s, p), d4 = cross(r, s, q);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(pt(p, r, s), pt(q, r, s), pt(r, p, q), pt(s, p, q));
}

/** The names to draw in a frame, in the order they claim space. */
export function placeStreetNames(d: StreetLabels, f: StreetLabelFrame): DrawnName[] {
  if (f.zoom < STREET_LABEL_ZOOM) return [];
  const [o0, o1] = d.origin, [mx, my] = d.mPerDeg;
  const cx = (f.centre[0] - o0) * mx, cy = (f.centre[1] - o1) * my;
  // candidates within a square about the view's centre: past it a pitched view's names are too small to read
  const R = f.metresPerPixel * Math.hypot(f.frame[0], f.frame[1]) * 0.55;
  const cand: number[] = [];
  for (let i = 0; i < d.n; i++) {
    if (d.start[i] > f.year) continue;
    if (Math.abs(d.x[i] - cx) > R || Math.abs(d.y[i] - cy) > R) continue;
    cand.push(i);
  }
  const dist = (i: number) => (d.x[i] - cx) ** 2 + (d.y[i] - cy) ** 2;
  cand.sort((a, b) => d.cls[a] - d.cls[b] || dist(a) - dist(b));
  const kept: DrawnName[] = [], segs: Seg[] = [], byName = new Map<number, [number, number][]>();
  const h = (STREET_LABEL_SIZE + GAP_PX) / 2;
  const ll = (x: number, y: number): [number, number, number] => [o0 + x / mx, o1 + y / my, LIFT_M];
  for (const i of cand) {
    if (kept.length >= STREET_LABEL_MAX) break;
    const text = d.names[d.name[i]];
    const px = text.length * STREET_LABEL_SIZE * CHAR_W + 8;
    const half = px / 2 * f.metresPerPixel, ca = Math.cos(d.ang[i]), sa = Math.sin(d.ang[i]);
    let a = f.project(ll(d.x[i] - half * ca, d.y[i] - half * sa)), b = f.project(ll(d.x[i] + half * ca, d.y[i] + half * sa));
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!(len >= MIN_FORESHORTEN * px)) continue;    // also drops a point behind the camera (NaN)
    const m: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    // the whole name inside the frame
    if (Math.min(a[0], b[0]) < h || Math.max(a[0], b[0]) > f.frame[0] - h || Math.min(a[1], b[1]) < h || Math.max(a[1], b[1]) > f.frame[1] - h) continue;
    const near = byName.get(d.name[i]);
    if (near && near.some(c => Math.hypot(c[0] - m[0], c[1] - m[1]) < SAME_NAME_PX)) continue;
    if (segs.some(s => segmentDistance(a, b, s.a, s.b) < h + s.h)) continue;
    const x0 = Math.min(a[0], b[0]) - h, x1 = Math.max(a[0], b[0]) + h, y0 = Math.min(a[1], b[1]) - h, y1 = Math.max(a[1], b[1]) + h;
    if (f.avoid.some(o => x0 < o[2] + GAP_PX && o[0] - GAP_PX < x1 && y0 < o[3] + GAP_PX && o[1] - GAP_PX < y1)) continue;
    // a name partly behind a building would lie across its roof: its middle and near its ends must all be in sight
    if (f.hidden && [0, -0.85, 0.85].some(k => f.hidden!(d.x[i] + k * half * ca, d.y[i] + k * half * sa))) continue;
    // read left to right: turned half round where the street's direction points left on screen
    const flip = b[0] < a[0];
    if (flip) [a, b] = [b, a];
    segs.push({ a, b, h });
    if (near) near.push(m); else byName.set(d.name[i], [m]);
    // in metres, as the scene's own layers are: the terrain's drape reads a vertex's x and y as scene metres, so a
    // name given in lon/lat took the ground at the scene's origin and hung tens of metres over its street
    kept.push({ i, text, position: [d.x[i], d.y[i], LIFT_M], angle: d.ang[i] * 180 / Math.PI + (flip ? 180 : 0) });
  }
  return kept;
}

// props that are the same object in every frame, so deck.gl finds nothing changed
const COLOR: [number, number, number, number] = [250, 248, 238, 235];
const OUTLINE: [number, number, number, number] = [38, 36, 32, 170];
const FONT = { sdf: true, fontSize: 64, buffer: 6, radius: 12 };
/** Drawn over buildings, as the other map labels are (layers.ts OVER_BUILDINGS): with the depth test a tower in front
 *  would cut names in half. A name behind a building is left out whole instead (StreetLabelFrame.hidden). */
const OVER_BUILDINGS = { depthCompare: 'always' as const, depthWriteEnabled: false };
const origins = new WeakMap<StreetLabels, [number, number, number]>();
/** The layer's origin, the same array from frame to frame. */
function coordinateOrigin(d: StreetLabels): [number, number, number] {
  let o = origins.get(d);
  if (!o) origins.set(d, o = [d.origin[0], d.origin[1], 0]);
  return o;
}
const position = (n: DrawnName) => n.position, text = (n: DrawnName) => n.text, angle = (n: DrawnName) => n.angle;

/** While the view keeps changing, the names are placed again at most this often, in ms: they lie on the ground, so the
 *  last placement stays in place between, and only its thinning is a moment late. Placing them in every frame of a
 *  drag cost about 1 to 3 ms a frame with the clock playing (jitter probe, run d from zoom 16.5). # heuristic */
export const STREET_LABEL_REFRESH_MS = 250;
let lastKey = '';
let lastAt = -Infinity;
let lastQuarter = NaN;
let pending = false;
/** Whether a placement was put off (STREET_LABEL_REFRESH_MS) and is now due: the page asks for one more frame then,
 *  so the names are placed for the view the camera stopped at. */
export function streetLabelsPending(): boolean { return pending && performance.now() - lastAt >= STREET_LABEL_REFRESH_MS; }
let lastData: DrawnName[] = [];
let dataKey = '';
let made = false;

/** The street names' text layer for a frame, or null before the first close view. Once made it stays in the list,
 *  hidden while the view is too far out, so it is not made again at every zoom in (as layers.ts keepAlive). */
export function streetLabelLayer(d: StreetLabels | null, f: StreetLabelFrame): Layer | null {
  if (!d) return null;
  const shown = f.zoom >= STREET_LABEL_ZOOM;
  if (!shown) pending = false;
  if (!shown && !made) return null;
  if (shown) {
    // a quarter year: a name comes up within a season of its street, never before it
    const quarter = Math.floor(f.year * 4), key = `${f.key}|${quarter}`;
    const now = performance.now();
    // a new year is never put off, so a scrub back never leaves a name up before its street's year
    const wait = key !== lastKey && quarter === lastQuarter && now - lastAt < STREET_LABEL_REFRESH_MS;
    pending = wait;
    if (key !== lastKey && !wait) {
      const sameYear = quarter === lastQuarter;
      lastKey = key; lastAt = now; lastQuarter = quarter;
      const names = placeStreetNames(d, { ...f, year: Math.floor(f.year * 4) / 4 });
      const k = names.map(n => `${n.i}:${Math.round(n.angle)}`).join(',');
      if (f.waiting?.() && sameYear) { lastKey = ''; pending = true; } else if (k !== dataKey) { dataKey = k; lastData = names; }
    }
  }
  made = true;
  return new TextLayer<DrawnName>({
    id: 'street-name-labels', data: lastData,
    coordinateSystem: COORDINATE_SYSTEM.METER_OFFSETS, coordinateOrigin: coordinateOrigin(d), visible: shown && lastData.length > 0,
    getPosition: position, getText: text, getAngle: angle,
    getSize: STREET_LABEL_SIZE, sizeUnits: 'pixels', billboard: false,
    getTextAnchor: 'middle', getAlignmentBaseline: 'center', characterSet: CHARSET,
    getColor: COLOR, fontFamily: 'system-ui, "Segoe UI", sans-serif', fontWeight: '600',
    fontSettings: FONT, outlineWidth: 2.5, outlineColor: OUTLINE,
    parameters: OVER_BUILDINGS,
  });
}
