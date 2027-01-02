/**
 * Address search on the interactive page (DESIGN.md 11.3). The index is the City's street centerline with its
 * address ranges, and the City's parcel address points (OPA) thinned to anchors (pipeline/wayfinding.py
 * `addresses.json`), loaded the first time the box is used; nothing typed leaves the page. An address is put at its
 * parcel's point where the parcels have it (exactly, or between two anchors of its parity on its street, which by
 * their making puts every known parcel within a few metres); otherwise along its block on the side whose numbers share
 * its parity. Then it is moved onto the building there and looked at from over the street it faces, turned or tilted
 * down until no building stands between the camera and it.
 *
 * The centerline's ranges alone are nominal (a side numbered 400 to 498 whose houses stop at 425; a block split at an
 * alley whose first piece gets numbers whose parcels stand past the alley), so a number found only by them can be
 * tens of metres off.
 *
 * The box also finds named places (the index's `places`: neighborhoods, stations, parks, landmarks) and cross streets
 * ("broad and girard", where two streets' lines meet).
 */
import type { LayerData } from '../load';
import { nicknameFor } from './nicknames';

export interface AddressIndexFile {
  origin: [number, number]; m_per_deg: [number, number];
  /** Centerline names as the City writes them (matched against), and as shown. */
  keys: string[]; names: string[];
  /** Per segment: index into keys, the numbers on its left and right sides from its first point to its last (0: none),
   *  its point count, and its line in whole metres from `origin` (first point, then steps). */
  name: number[]; lf: number[]; lt: number[]; rf: number[]; rt: number[]; n: number[]; xy: number[];
  /** The parcels' anchors (absent in an older bundle): per key, the even ones then the odd ones (`pc`); their house
   *  numbers (`pn`) and points (`pxy`, whole metres from `origin`), each group's first value whole, then steps. */
  pc?: number[]; pn?: number[]; pxy?: number[];
  /** Named places (absent in an older bundle): `alias` holds other names joined by `|`; `kind` indexes `kinds`; `x`,
   *  `y` in whole metres from `origin`. */
  places?: { kinds: string[]; name: string[]; alias: string[]; kind: number[]; x: number[]; y: number[];
    /** Half the longer side of an area's box, in metres; 0 for a point. Absent in an older bundle. */
    r?: number[] };
}

export interface Place {
  name: string; kind: string; x: number; y: number;
  /** Half the longer side of its box, in metres; 0 where only a point is known. */
  r: number;
  /** The words of each of its names. */
  words: string[][];
}

/** One street's anchors of one parity, by number. */
export interface ParcelAnchors { num: Int32Array; x: Float64Array; y: Float64Array }

export interface AddressIndex {
  file: AddressIndexFile;
  /** Each segment's points in metres from the scene origin (x east, y north), and where each starts in it. */
  pts: Float64Array; first: Uint32Array;
  /** The segments of each street, and each street's words (normalised). */
  segsOf: number[][]; words: string[][];
  /** Per key, its even and its odd anchors (empty without parcels). */
  parcels: [ParcelAnchors, ParcelAnchors][];
  /** Each street's length in metres, and the named places. */
  length: Float64Array; places: Place[];
}

/** Where an address is: a point in metres from the scene origin, the unit vector from the street to it, and how it
 *  was found. */
export interface AddressHit {
  label: string; x: number; y: number; nx: number; ny: number;
  /** The street's own point the address faces. */
  sx: number; sy: number;
  /** `exact`: inside a block's range; `nearest`: the number is past every range of the street, so its nearest block;
   *  `street`: no number, the street's middle; `crossing`: where two streets meet; `place`: a named place. */
  how: 'exact' | 'nearest' | 'street' | 'crossing' | 'place';
  /** What the list says after the label, and, for a place, the zoom it is looked at from. */
  note?: string; zoom?: number;
  /** Placed by the City's parcel points, not by the centerline's ranges: the point is on the lot itself. */
  parcel?: boolean;
}

const WORDS: Record<string, string> = {
  STREET: 'ST', AVENUE: 'AVE', AV: 'AVE', ROAD: 'RD', BOULEVARD: 'BLVD', DRIVE: 'DR', PLACE: 'PL', LANE: 'LN',
  TERRACE: 'TER', PARKWAY: 'PKWY', COURT: 'CT', SQUARE: 'SQ', HIGHWAY: 'HWY', PIKE: 'PIKE', CIRCLE: 'CIR',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', SAINT: 'ST', MT: 'MOUNT', PHILLY: 'PHILADELPHIA',
  FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH', EIGHTH: '8TH',
  NINTH: '9TH', TENTH: '10TH', FRONT: 'FRONT', BEN: 'BENJAMIN',
};
/** Words a visitor may add after what they are looking for. */
const DROP = new Set(['PHILADELPHIA', 'PHILA', 'PA', 'USA', 'PENNSYLVANIA', 'UNITED', 'STATES']);
/** An apartment, a unit, or a floor after the street of an address ("Apt 2", "#3B", "Unit 4"): the map has none. */
const UNIT = /(\S\s*)[\s,](?:#\s*|(?:apt|apartment|unit|suite|ste|floor|fl|rm|room)\b\.?\s*#?\s*)[A-Za-z]?\d*[A-Za-z]?(?=\s*(?:,|$|\s))/i;

function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}TH`;
  return `${n}${['TH', 'ST', 'ND', 'RD', 'TH', 'TH', 'TH', 'TH', 'TH', 'TH'][n % 10]}`;
}

/** Short forms of a name the City writes out. */
const LONG: Record<string, string[]> = { JFK: ['JOHN', 'F', 'KENNEDY'], MLK: ['MARTIN', 'LUTHER', 'KING'] };

/** A street name's words, upper case, abbreviated as the centerline writes them; a bare number becomes an ordinal. */
export function streetWords(s: string): string[] {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/['’]/g, '').replace(/([A-Z])[-–](?=[A-Z])/g, '$1 ').replace(/[.,#()]/g, ' ').split(/\s+/).filter(Boolean)
    .filter(w => !/^\d{5}(-\d{4})?$/.test(w))   // a ZIP code
    .flatMap(w => LONG[w] ?? [WORDS[w] ?? (/^\d+$/.test(w) ? ordinal(Number(w)) : w)]);
}

/** The words with the city and state a visitor put after them taken off ("Pennsylvania Ave" keeps its own). */
function withoutCity(words: string[]): string[] {
  let n = words.length;
  while (n > 1 && DROP.has(words[n - 1])) n--;
  return words.slice(0, n);
}

/** The house number and the street's words of a typed query: "1500 Market St", "1500-02 N. Broad", "Market". */
export function parseQuery(q: string): { num: number | null; words: string[] } {
  const m = /^\s*(\d+)[A-Za-z]?(?:\s*[-–]\s*\d+)?\s+(.*)$/.exec(q);
  // a ZIP code at the end is dropped by streetWords
  const words = withoutCity(streetWords(m ? m[2].replace(UNIT, '$1 ') : q));
  return { num: m ? Number(m[1]) : null, words };
}

export function prepareAddresses(f: AddressIndexFile, sceneOrigin: [number, number]): AddressIndex {
  const ns = f.n.length;
  const first = new Uint32Array(ns + 1);
  for (let s = 0; s < ns; s++) first[s + 1] = first[s] + f.n[s];
  // the file's metres are from its own origin; the scene's may differ, so shift by the difference
  const dx = (f.origin[0] - sceneOrigin[0]) * f.m_per_deg[0], dy = (f.origin[1] - sceneOrigin[1]) * f.m_per_deg[1];
  const pts = new Float64Array(first[ns] * 2);
  for (let s = 0, k = 0, p = 0; s < ns; s++) {
    let x = f.xy[k++], y = f.xy[k++];
    pts[p++] = x + dx; pts[p++] = y + dy;
    for (let j = 1; j < f.n[s]; j++) { x += f.xy[k++]; y += f.xy[k++]; pts[p++] = x + dx; pts[p++] = y + dy; }
  }
  const segsOf: number[][] = f.keys.map(() => []);
  for (let s = 0; s < ns; s++) segsOf[f.name[s]].push(s);
  const none = (): ParcelAnchors => ({ num: new Int32Array(0), x: new Float64Array(0), y: new Float64Array(0) });
  const parcels: [ParcelAnchors, ParcelAnchors][] = f.keys.map(() => [none(), none()]);
  if (f.pc && f.pn && f.pxy && f.pc.length === 2 * f.keys.length) {
    for (let g = 0, i = 0; g < f.pc.length; g++) {
      const c = f.pc[g];
      if (!c) continue;
      const a: ParcelAnchors = { num: new Int32Array(c), x: new Float64Array(c), y: new Float64Array(c) };
      for (let j = 0; j < c; j++, i++) {
        a.num[j] = (j ? a.num[j - 1] : 0) + f.pn[i];
        a.x[j] = (j ? a.x[j - 1] - dx : 0) + f.pxy[2 * i] + dx;
        a.y[j] = (j ? a.y[j - 1] - dy : 0) + f.pxy[2 * i + 1] + dy;
      }
      parcels[g >> 1][g & 1] = a;
    }
  }
  const length = Float64Array.from(segsOf, segs => segs.reduce((t, s) => {
    for (let j = first[s]; j < first[s + 1] - 1; j++) t += Math.hypot(pts[2 * j + 2] - pts[2 * j], pts[2 * j + 3] - pts[2 * j + 1]);
    return t;
  }, 0));
  const p = f.places;
  const places: Place[] = p ? p.name.map((name, i) => {
    const kind = p.kinds[p.kind[i]];
    const words = [name, ...(p.alias[i] ? p.alias[i].split('|') : [])].map(streetWords);
    // a station's name alone is often a street's ("Girard"), so it is the whole name only when "station" is typed
    return { name, kind, x: p.x[i] + dx, y: p.y[i] + dy, r: p.r?.[i] ?? 0,
      words: kind === 'station' ? words.map(w => (w.includes('STATION') ? w : [...w, 'STATION'])) : words };
  }) : [];
  return { file: f, pts, first, segsOf, words: f.keys.map(streetWords), parcels, length, places };
}

/** Two anchors further apart than this are not interpolated between (a street in two pieces across the city).
 *  # heuristic: past a long block's length */
export const PARCEL_SPAN_M = 300;

/** Where the parcels put `num` on street `k`: an anchor's point, or the straight line between the two anchors of its
 *  parity either side of it; null when none bracket it. */
export function parcelPoint(ix: AddressIndex, k: number, num: number): [number, number] | null {
  const a = ix.parcels[k]?.[num & 1];
  if (!a || !a.num.length) return null;
  let lo = 0, hi = a.num.length - 1;
  if (num < a.num[lo] || num > a.num[hi]) return null;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (a.num[m] <= num) lo = m; else hi = m; }
  if (a.num[lo] === num) return [a.x[lo], a.y[lo]];
  if (a.num[hi] === num) return [a.x[hi], a.y[hi]];
  if (Math.hypot(a.x[hi] - a.x[lo], a.y[hi] - a.y[lo]) > PARCEL_SPAN_M) return null;
  const f = (num - a.num[lo]) / (a.num[hi] - a.num[lo]);
  return [a.x[lo] + f * (a.x[hi] - a.x[lo]), a.y[lo] + f * (a.y[hi] - a.y[lo])];
}

/** The nearest point of street `k`'s line to (x, y), and that segment's unit tangent there. */
function nearestOnStreet(ix: AddressIndex, k: number, x: number, y: number): [number, number, number, number] | null {
  const P = ix.pts;
  let bd = Infinity, out: [number, number, number, number] | null = null;
  for (const s of ix.segsOf[k]) {
    for (let j = ix.first[s]; j < ix.first[s + 1] - 1; j++) {
      const ax = P[2 * j], ay = P[2 * j + 1], ex = P[2 * j + 2] - ax, ey = P[2 * j + 3] - ay, l2 = ex * ex + ey * ey;
      if (!(l2 > 0)) continue;
      const u = Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
      const qx = ax + ex * u, qy = ay + ey * u, d = Math.hypot(x - qx, y - qy);
      if (d < bd) { const l = Math.sqrt(l2); bd = d; out = [qx, qy, ex / l, ey / l]; }
    }
  }
  return out;
}

/** Words that tell little about which street is meant: its type and its end of the city. */
const PLAIN = new Set(['ST', 'AVE', 'RD', 'BLVD', 'DR', 'PL', 'LN', 'TER', 'PKWY', 'CT', 'PIKE', 'CIR', 'SQ', 'HWY', 'WAY', 'N', 'S',
  'E', 'W']);

/** Streets whose words take in every typed word, the last one as a prefix (it may still be being typed): fewest
 *  other words first (a type or a direction not counted), the longer street first among equals. */
export function matchStreets(ix: AddressIndex, words: string[], limit = 8): number[] {
  if (!words.length) return [];
  const last = words[words.length - 1], whole = words.slice(0, -1);
  const out: [number, number][] = [];
  ix.words.forEach((w, i) => {
    if (!whole.every(q => w.includes(q))) return;
    if (!w.some(x => x === last || x.startsWith(last))) return;
    // an exact last word beats a prefix; then the fewest words the visitor left out
    const exact = w.includes(last) ? 0 : 0.5;
    const left = w.filter(x => !PLAIN.has(x) && !words.includes(x) && !x.startsWith(last)).length;
    out.push([i, left + exact]);
  });
  out.sort((a, b) => a[1] - b[1] || ix.length[b[0]] - ix.length[a[0]] || ix.file.names[a[0]].localeCompare(ix.file.names[b[0]]));
  return out.slice(0, limit).map(o => o[0]);
}

/** How many streets of the typed words are tried for a house number. */
const TRIED = 60;

/** Where `num` is on the streets of the typed words: the streets whose numbers take it in first, each in
 *  matchStreets' order, before any "nearest block". */
function addressHits(ix: AddressIndex, words: string[], num: number): AddressHit[] {
  const hits = matchStreets(ix, words, TRIED).map(k => locate(ix, k, num)).filter((h): h is AddressHit => h !== null);
  return [...hits.filter(h => h.how === 'exact'), ...hits.filter(h => h.how !== 'exact')];
}

/** Words a place's name may have that a visitor leaves out without meaning another place. */
const FILLER = new Set(['PHILADELPHIA', 'THE', 'OF', 'AT', 'AND']);
/** The order among places that match equally well. */
const KIND_ORDER = ['neighborhood', 'landmark', 'park', 'station', 'school'];
/** The zoom each kind of place is looked at from. # heuristic */
export const PLACE_ZOOM: Record<string, number> = { neighborhood: 14.5, landmark: 16.5, park: 15.5, station: 16.5, school: 16.5, 'ZIP code': 14 };

/** The places whose names take in every typed word (each as a prefix from three letters, the last one always), with how
 *  many words of the name were left out (0: the whole name was typed); best first. */
export function matchPlaces(ix: AddressIndex, words: string[]): { place: Place; left: number }[] {
  if (!words.length || words.join('').length < 3) return [];
  const last = words.length - 1;
  const takes = (q: string, i: number, w: string) => w === q || ((q.length >= 3 || i === last) && w.startsWith(q));
  const out: { place: Place; left: number }[] = [];
  for (const place of ix.places) {
    let left = Infinity;
    for (const name of place.words) {
      if (!words.every((q, i) => name.some(w => takes(q, i, w)))) continue;
      const unsaid = name.filter(w => !FILLER.has(w) && !words.some((q, i) => takes(q, i, w))).length;
      // a whole word beats the start of a longer one
      left = Math.min(left, unsaid + (words.every(q => name.includes(q)) ? 0 : 0.5));
    }
    if (left < Infinity) out.push({ place, left });
  }
  const rank = (p: Place) => KIND_ORDER.indexOf(p.kind);
  return out.sort((a, b) => a.left - b.left || rank(a.place) - rank(b.place) || a.place.name.localeCompare(b.place.name));
}

/** A landmark reaching further than this from its middle (m) is framed by its size, as a park is: the airports, the Navy
 *  Yard, a university. # heuristic: about what a landmark's own zoom shows of the ground */
const WIDE_LANDMARK_M = 500;

/** The zoom that frames a place: its kind's, or, for an area of a known size, one at which it takes up nearly half of a
 *  laptop's window, no nearer than a building fills the frame and no further than a neighborhood does. # heuristic */
export function placeZoom(kind: string, r: number): number {
  if (!(r > 0) || (kind === 'landmark' && r < WIDE_LANDMARK_M) || kind === 'station' || kind === 'school') return PLACE_ZOOM[kind];
  const mppAt0 = (40075016.686 * Math.cos((40 * Math.PI) / 180)) / 512;   // metres a pixel at zoom 0, at the city's latitude
  return Math.min(17, Math.max(13.5, Math.log2((mppAt0 * 380) / (2 * r))));
}

function placeHit(p: Place): AddressHit {
  return { label: p.name, x: p.x, y: p.y, sx: p.x, sy: p.y, nx: 0, ny: 1, how: 'place',
    note: p.kind === 'landmark' ? undefined : p.kind, zoom: placeZoom(p.kind, p.r) };
}

/** Two streets meet where their lines share a point, to this many metres (the file's points are whole metres). */
const MEET_M = 3;
/** Meetings nearer each other than this are one (a divided road's two sides). # heuristic */
const SAME_CROSSING_M = 80;
/** The furthest apart two streets' ends may be and still be taken to cross. # heuristic: City Hall's square */
export const CROSSING_GAP_M = 200;

/** Where streets `a` and `b` meet, each with the unit vector along `a` there. */
function meetings(ix: AddressIndex, a: number, b: number): [number, number, number, number][] {
  const P = ix.pts, out: [number, number, number, number][] = [];
  const at = new Map<string, number>();
  for (const s of ix.segsOf[b]) for (const j of [ix.first[s], ix.first[s + 1] - 1]) at.set(`${Math.round(P[2 * j])},${Math.round(P[2 * j + 1])}`, j);
  const ends = [...at.values()];
  for (const s of ix.segsOf[a]) {
    for (const [j, next] of [[ix.first[s], ix.first[s] + 1], [ix.first[s + 1] - 1, ix.first[s + 1] - 2]]) {
      const x = P[2 * j], y = P[2 * j + 1];
      if (!ends.some(k => Math.abs(P[2 * k] - x) <= MEET_M && Math.abs(P[2 * k + 1] - y) <= MEET_M)) continue;
      const ex = P[2 * next] - x, ey = P[2 * next + 1] - y, l = Math.hypot(ex, ey) || 1;
      out.push([x, y, ex / l, ey / l]);
    }
  }
  return out;
}

/** Where `a` and `b` come nearest, end to end, when that is within CROSSING_GAP_M: for streets broken where they would
 *  meet (Broad and Market at City Hall). */
function nearEnds(ix: AddressIndex, a: number, b: number): [number, number, number, number][] {
  const P = ix.pts, ends = (k: number) => ix.segsOf[k].flatMap(s => [ix.first[s], ix.first[s + 1] - 1]);
  let bd = CROSSING_GAP_M, out: [number, number, number, number][] = [];
  for (const j of ends(a)) {
    for (const k of ends(b)) {
      const d = Math.hypot(P[2 * j] - P[2 * k], P[2 * j + 1] - P[2 * k + 1]);
      if (d < bd) { bd = d; out = [[(P[2 * j] + P[2 * k]) / 2, (P[2 * j + 1] + P[2 * k + 1]) / 2, 0, 1]]; }
    }
  }
  return out;
}

/** The two numbered streets that go by another name for a few blocks, as the centerline writes it (Independence Mall).
 */
const ALSO_KNOWN: Record<string, string> = { '5TH': 'INDEPENDENCE MALL E', '6TH': 'INDEPENDENCE MALL W' };

/** The streets one side of a cross-street query may be. */
function sideStreets(ix: AddressIndex, side: string): number[] {
  const words = withoutCity(streetWords(side)), also = words.map(w => ALSO_KNOWN[w]).find(Boolean);
  return [...matchStreets(ix, words, 12), ...(also ? matchStreets(ix, streetWords(also)) : [])];
}

/** The cross streets a query names ("broad and girard", "5th & market"), or none. */
export function crossingHits(ix: AddressIndex, q: string, limit = 4): AddressHit[] {
  const sides = q.split(/\s+(?:and|at)\s+|\s*[&@/]\s*/i);
  if (sides.length !== 2) return [];
  const [as, bs] = sides.map(side => sideStreets(ix, side));
  const out: AddressHit[] = [];
  // where they share a point; only if no pair does, where they all but meet
  for (const find of [meetings, nearEnds]) {
    for (const a of as) {
      for (const b of bs) {
        if (a === b) continue;
        for (const [x, y, tx, ty] of find(ix, a, b)) {
          if (out.length >= limit || out.some(h => Math.hypot(h.x - x, h.y - y) < SAME_CROSSING_M)) continue;
          out.push({ label: `${ix.file.names[a]} & ${ix.file.names[b]}`, x, y, sx: x, sy: y, nx: tx, ny: ty, how: 'crossing' });
        }
      }
    }
    if (out.length) break;
  }
  return out;
}

/** An address typed with its neighborhood after it ("4000 Main St, Manayunk"), without the neighborhood; null for any other query. */
function withoutNeighborhood(ix: AddressIndex, query: string): string | null {
  const w = query.trim().split(/[\s,]+/);
  if (!/^\d/.test(w[0])) return null;
  for (let n = Math.min(4, w.length - 2); n > 0; n--) {
    const hood = matchPlaces(ix, streetWords(w.slice(-n).join(' '))).some(m => m.left === 0 && m.place.kind === 'neighborhood');
    if (hood) return w.slice(0, -n).join(' ');
  }
  return null;
}

/** What the box lists for a typed query. With a house number: addresses only. Without: cross streets, then places
 *  whose whole name was typed, then streets, then places it is part of. An everyday name of a place (nicknames.ts) lists
 *  that place first; a leading "the" that finds nothing is left out, and so are "corner of" and a neighborhood after an address. */
export function search(ix: AddressIndex, typed: string, limit = 7): AddressHit[] {
  const query = typed.replace(/^\s*(?:the\s+)?(?:corner|intersection)\s+of\s+/i, '');
  const formal = nicknameFor(query), own = listed(ix, query, limit);
  if (formal) {
    const meant = listed(ix, formal, limit).filter(h => h.how === 'place').slice(0, 1);
    return [...meant, ...own.filter(h => !meant.some(m => m.label === h.label && m.x === h.x && m.y === h.y))].slice(0, limit);
  }
  if (own.length) return own;
  const the = /^\s*the\s+\S/i.test(query) ? listed(ix, query.replace(/^\s*the\s+/i, ''), limit) : [];
  if (the.length) return the;
  const bare = withoutNeighborhood(ix, query);
  if (bare) return listed(ix, bare, limit);
  const meant = respelled(ix, query);
  return meant ? listed(ix, meant, limit) : [];
}

/** Whether `a` becomes `b` by at most `most` slips: a letter left out, added, changed, or swapped with its neighbor. */
export function within(a: string, b: string, most: number): boolean {
  if (Math.abs(a.length - b.length) > most) return false;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(one[j] + 1, row[j - 1] + 1, one[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], two[j - 2] + 1);
    }
    two = one; one = row;
  }
  return one[b.length] <= most;
}

/** Shorter words are left as typed, and longer ones than this may have two slips. # heuristic */
const RESPELL_FROM = 5, RESPELL_TWO_FROM = 9;

/** A query that found nothing with its unknown words put right ("1500 chesnut st"), or null when every word is known or one
 *  is like no word of the index. The list shows the real name, so the visitor sees what was taken. */
function respelled(ix: AddressIndex, query: string): string | null {
  const q = parseQuery(query), count = new Map<string, number>();
  for (const w of [...ix.words, ...ix.places.flatMap(p => p.words)].flat()) count.set(w, (count.get(w) ?? 0) + 1);
  let changed = false;
  const words = q.words.map(w => {
    if (count.has(w) || w.length < RESPELL_FROM || /\d/.test(w)) return w;
    const near = (most: number) => [...count].filter(([k]) => k.length >= RESPELL_FROM && within(w, k, most)).sort((a, b) => b[1] - a[1])[0]?.[0];
    const to = near(1) ?? (w.length >= RESPELL_TWO_FROM ? near(2) : undefined);
    if (to) changed = true;
    return to ?? w;
  });
  return changed ? `${q.num ?? ''} ${words.join(' ')}`.trim() : null;
}

function listed(ix: AddressIndex, query: string, limit: number): AddressHit[] {
  const q = parseQuery(query);
  // a ZIP code alone, or after the city and state; after a street it is only the end of an address
  const zip = q.num === null && q.words.every(w => DROP.has(w)) ? /(?:^|\s)(\d{5})(?:-\d{4})?\s*$/.exec(query)?.[1] : undefined;
  if (zip) return ix.places.filter(p => p.kind === 'ZIP code' && p.name === zip).map(placeHit);
  if (!q.words.length) return [];
  if (q.num !== null) return addressHits(ix, q.words, q.num).slice(0, limit);
  // with the city and state as typed first ("University of Pennsylvania"), then without them
  const typed = streetWords(query);
  let places = matchPlaces(ix, typed);
  if (!places.length) places = matchPlaces(ix, q.words);
  const streets = matchStreets(ix, q.words, limit).map(k => locate(ix, k, null)).filter((h): h is AddressHit => h !== null);
  const whole = places.filter(p => p.left === 0).map(p => placeHit(p.place));
  const part = places.filter(p => p.left > 0).map(p => placeHit(p.place));
  const first = [...crossingHits(ix, query), ...whole.slice(0, 3)];
  // a few lines are kept for the places a name is only part of
  const room = Math.max(0, limit - first.length - Math.min(3, part.length));
  return [...first, ...streets.slice(0, room), ...part].slice(0, limit);
}

/** A point `f` of the way along segment s's line, and the unit tangent there. */
function along(ix: AddressIndex, s: number, f: number): [number, number, number, number] {
  const P = ix.pts, a = ix.first[s], b = ix.first[s + 1];
  let total = 0;
  for (let j = a; j < b - 1; j++) total += Math.hypot(P[2 * j + 2] - P[2 * j], P[2 * j + 3] - P[2 * j + 1]);
  let left = f * total;
  for (let j = a; j < b - 1; j++) {
    const ex = P[2 * j + 2] - P[2 * j], ey = P[2 * j + 3] - P[2 * j + 1], l = Math.hypot(ex, ey);
    if (left <= l || j === b - 2) {
      const u = l > 0 ? Math.min(1, left / l) : 0;
      return [P[2 * j] + ex * u, P[2 * j + 1] + ey * u, l > 0 ? ex / l : 1, l > 0 ? ey / l : 0];
    }
    left -= l;
  }
  return [P[2 * a], P[2 * a + 1], 1, 0];
}

/** How far a number is from a range (0 inside it). */
const outside = (n: number, a: number, b: number) => (n < Math.min(a, b) ? Math.min(a, b) - n : n > Math.max(a, b) ? n - Math.max(a, b) : 0);

/** Metres from the street's centre line to the point an address is put at before it is moved onto a building:
 *  about half a street and a pavement. # heuristic */
export const ADDRESS_SETBACK_M = 12;

/** How far in from a block's ends its first and last numbers are put: past the cross street's width.
 *  # heuristic */
export const ADDRESS_END_M = 15;

function segLength(ix: AddressIndex, s: number): number {
  const P = ix.pts; let total = 0;
  for (let j = ix.first[s]; j < ix.first[s + 1] - 1; j++) total += Math.hypot(P[2 * j + 2] - P[2 * j], P[2 * j + 3] - P[2 * j + 1]);
  return total;
}

/** Where `num` on street `k` is (null: the street has no numbers). Without a number, the middle of the street. */
export function locate(ix: AddressIndex, k: number, num: number | null): AddressHit | null {
  const f = ix.file, segs = ix.segsOf[k];
  if (!segs.length) return null;
  const name = f.names[k];
  if (num === null) {
    // the street's middle by its numbers: the segment whose lowest number is the median
    const lo = segs.map(s => Math.min(...[f.lf[s], f.rf[s]].filter(v => v > 0))).filter(Number.isFinite);
    const sorted = segs.map((s, i) => [s, lo[i] ?? 0] as const).sort((a, b) => a[1] - b[1]);
    const s = sorted[Math.floor(sorted.length / 2)][0];
    const [x, y, tx, ty] = along(ix, s, 0.5);
    return { label: name, x, y, nx: -ty, ny: tx, sx: x, sy: y, how: 'street' };
  }
  const pp = parcelPoint(ix, k, num), on = pp && nearestOnStreet(ix, k, pp[0], pp[1]);
  // the street's point the lot faces, and the way from it to the lot; a point on the centerline itself says no side,
  // so the ranges place that one
  const d = pp && on ? Math.hypot(pp[0] - on[0], pp[1] - on[1]) : 0;
  if (pp && on && d > 1) {
    return { label: `${num} ${name}`, x: pp[0], y: pp[1], nx: (pp[0] - on[0]) / d, ny: (pp[1] - on[1]) / d, sx: on[0], sy: on[1],
      how: 'exact', parcel: true };
  }
  const odd = num % 2;
  let best = -1, bestSide = 0, bestOff = Infinity;
  for (const s of segs) {
    for (const [side, a, b] of [[1, f.lf[s], f.lt[s]], [-1, f.rf[s], f.rt[s]]] as const) {
      if (a <= 0 && b <= 0) continue;
      // the side whose numbers share the address's parity; the other side only as a last resort
      const off = outside(num, a, b) + ((a % 2) === odd ? 0 : 1e6);
      if (off < bestOff) { bestOff = off; best = s; bestSide = side; }
    }
  }
  if (best < 0) return null;
  const a = bestSide > 0 ? f.lf[best] : f.rf[best], b = bestSide > 0 ? f.lt[best] : f.rt[best];
  const u = b === a ? 0.5 : Math.min(1, Math.max(0, (num - a) / (b - a)));
  // a block's first and last buildings stand back from the cross streets, so the ends of its range are kept off them
  const len = segLength(ix, best), m = len > 0 ? Math.min(0.25, ADDRESS_END_M / len) : 0;
  const [sx, sy, tx, ty] = along(ix, best, m + u * (1 - 2 * m));
  // left of the line's direction is a quarter turn anticlockwise (x east, y north)
  const nx = bestSide > 0 ? -ty : ty, ny = bestSide > 0 ? tx : -tx;
  return { label: `${num} ${name}`, x: sx + nx * ADDRESS_SETBACK_M, y: sy + ny * ADDRESS_SETBACK_M, nx, ny, sx, sy,
    how: bestOff === 0 ? 'exact' : 'nearest' };
}

/** How far from the street-side point a building may be to take the address: a deep lot's building, not the next
 *  block's; far enough to cross a plaza in front of a tower. # heuristic */
export const ADDRESS_SNAP_M = 45;

/** An address put at its parcel's point takes a building only if the point is in it or this near one of its walls:
 *  the point is on the lot, so a building further off is a neighbour's (a playground keeps its own point). Wide enough
 *  for a big lot's point in the court between its towers (1500 Market St, 10 m). # heuristic */
export const ADDRESS_PARCEL_SNAP_M = 12;
/** How far into a building the view aims from a parcel's point that is just outside it. # heuristic */
export const ADDRESS_PARCEL_INSET_M = 2;

/** How far into a building, from its nearest wall, the view aims: its front, not the middle of a deep block.
 *  # heuristic */
export const ADDRESS_INSET_M = 10;

/** The building standing at `year` whose walls come nearest the address on its side of the street (within
 *  ADDRESS_SNAP_M; for a parcel's point, one it is in, or within ADDRESS_PARCEL_SNAP_M), or null; and the point the
 *  view aims at: ADDRESS_INSET_M in from its nearest wall, towards its centre, or the parcel's own point where that is
 *  inside the building. */
export function snapToBuilding(b: LayerData, hit: AddressHit, year: number): { ring: number; x: number; y: number; h: number } | null {
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array;
  const st = b.arrays.start as Float32Array, en = b.arrays.end as Float32Array, H = b.arrays.height as Float32Array;
  // a place or a crossing is looked at as it is, not moved onto a building
  if (!si || !P || hit.how === 'place' || hit.how === 'crossing') return null;
  let best = -1, bd = hit.parcel ? ADDRESS_PARCEL_SNAP_M : ADDRESS_SNAP_M, bx = 0, by = 0, bcx = 0, bcy = 0, bin = false;
  // a ring is looked at if its first point is within this of the address (a big building's walls run far)
  const reach = ADDRESS_SNAP_M + 150;
  for (let i = 0; i < b.count; i++) {
    const v0 = si[i], v1 = si[i + 1];
    if (v1 - v0 < 3) continue;
    if (Math.abs(P[2 * v0] - hit.x) > reach || Math.abs(P[2 * v0 + 1] - hit.y) > reach) continue;
    if (st && (st[i] > year || (en && en[i] <= year))) continue;
    let cx = 0, cy = 0, inside = false, d = Infinity, px = 0, py = 0;
    for (let v = v0, w = v1 - 1; v < v1; w = v++) {
      const ax = P[2 * w], ay = P[2 * w + 1], qx = P[2 * v], qy = P[2 * v + 1];
      cx += qx; cy += qy;
      if ((qy > hit.y) !== (ay > hit.y) && hit.x < ((ax - qx) * (hit.y - qy)) / (ay - qy) + qx) inside = !inside;
      // the nearest point of this wall
      const ex = qx - ax, ey = qy - ay, l2 = ex * ex + ey * ey;
      const u = l2 > 0 ? Math.max(0, Math.min(1, ((hit.x - ax) * ex + (hit.y - ay) * ey) / l2)) : 0;
      const nx = ax + ex * u, ny = ay + ey * u, dd = Math.hypot(hit.x - nx, hit.y - ny);
      if (dd < d) { d = dd; px = nx; py = ny; }
    }
    cx /= v1 - v0; cy /= v1 - v0;
    // on the address's side of the street only (a building the parcel's point is in is the lot's own)
    if (!(inside && hit.parcel) && (px - hit.sx) * hit.nx + (py - hit.sy) * hit.ny < 2) continue;
    if (inside) { d = 0; px = hit.x; py = hit.y; }
    if (d < bd) { bd = d; best = i; bx = px; by = py; bcx = cx; bcy = cy; bin = inside; }
  }
  if (best < 0) return null;
  // a parcel's own point inside the building is already on the lot: aimed at as it is
  const dx = bcx - bx, dy = bcy - by, l = Math.hypot(dx, dy), inset = hit.parcel ? (bin ? 0 : ADDRESS_PARCEL_INSET_M) : ADDRESS_INSET_M,
    k = l > 0 ? Math.min(1, inset / l) : 0;
  return { ring: best, x: bx + dx * k, y: by + dy * k, h: H ? H[best] : 0 };
}

/** A view of the address: deck.gl view parameters, and how much the best one is still blocked (metres; 0: clear). */
export interface AddressView { bearing: number; pitch: number; zoom: number; blocked: number }

/** The zoom the search goes to, where nothing tall stands near. # heuristic */
export const ADDRESS_ZOOM = 17.5;
/** The furthest out the search's view backs off for a tall building. # heuristic */
export const ADDRESS_MIN_ZOOM = 15.75;
/** The camera stands at least this many times as high as the tallest building within ADDRESS_TALL_M of the address,
 *  so towers are looked down on rather than crowding the view. # heuristic */
export const ADDRESS_ABOVE = 1.8;
export const ADDRESS_TALL_M = 200;
/** The pitches tried, steepest look last: a view along the street first, straight down only if nothing else clears.
 *  # heuristic */
export const ADDRESS_PITCHES = [50, 35, 15];
/** Turns tried from facing the address straight on, in degrees. # heuristic */
export const ADDRESS_TURNS = [0, 25, -25, 50, -50, 80, -80];
/** The lines of sight tested: to the address, and this far either side of it across the view. # heuristic */
export const ADDRESS_SIGHT_SIDE_M = 12;
/** Walls this near a line's start are the address's own row (a side line starts in the house next door), not in
 *  the way. # heuristic */
export const ADDRESS_SIGHT_FROM_M = 15;

/** deck.gl's camera distance from its target, in metres: 1.5 viewport heights at the view's metres per pixel. */
export function cameraDistance(zoom: number, latitude: number, viewportHeight: number): number {
  const mpp = (40075016.686 * Math.cos((latitude * Math.PI) / 180)) / (512 * 2 ** zoom);
  return 1.5 * viewportHeight * mpp;
}

/**
 * The first view, over the street the address faces and looking at its front, from which no building's top stands
 * above the lines from the camera to a point `aimZ` metres up the address's building (and to either side of it);
 * turned, then tilted down, until one is clear. Backed out from ADDRESS_ZOOM where a tall building stands near.
 * Heights are above the ground and the ground is taken as level over the few hundred metres of the lines.
 * `distanceAt(zoom)`: the camera's distance from its target at a zoom (cameraDistance).
 */
export function chooseView(b: LayerData, year: number, target: { x: number; y: number; ring: number },
  facing: { nx: number; ny: number; zoom?: number }, aimZ: number, distanceAt: (zoom: number) => number): AddressView {
  // a named place is looked over from its own distance, north up
  if (facing.zoom !== undefined) return { bearing: 0, pitch: ADDRESS_PITCHES[1], zoom: facing.zoom, blocked: 0 };
  const si = b.arrays.startIndices as Uint32Array, P = b.arrays.positions as Float32Array;
  const st = b.arrays.start as Float32Array, en = b.arrays.end as Float32Array, H = b.arrays.height as Float32Array;
  const face = (Math.atan2(facing.nx, facing.ny) * 180) / Math.PI;   // the bearing that looks from the street at it
  const reach = distanceAt(ADDRESS_MIN_ZOOM);
  // the buildings that could stand in the way: standing at `year`, within the furthest camera's ground distance
  const near: number[] = [];
  let tallest = 0;
  if (si && P && H) {
    for (let i = 0; i < b.count; i++) {
      const v0 = si[i];
      if (si[i + 1] <= v0) continue;
      const dx = P[2 * v0] - target.x, dy = P[2 * v0 + 1] - target.y;
      if (Math.abs(dx) > reach || Math.abs(dy) > reach) continue;
      if (st && (st[i] > year || (en && en[i] <= year))) continue;
      if (Math.hypot(dx, dy) < ADDRESS_TALL_M && H[i] > tallest) tallest = H[i];
      if (i !== target.ring && H[i] > aimZ) near.push(i);
    }
  }
  const d0 = distanceAt(ADDRESS_ZOOM);
  let best: AddressView = { bearing: face, pitch: ADDRESS_PITCHES[0], zoom: ADDRESS_ZOOM, blocked: Infinity };
  for (const pitch of ADDRESS_PITCHES) {
    const cos = Math.cos((pitch * Math.PI) / 180), sin = Math.sin((pitch * Math.PI) / 180);
    // back out until the camera is well above the tallest building near
    const need = ADDRESS_ABOVE * tallest, cz0 = d0 * cos;
    const zoom = Math.max(ADDRESS_MIN_ZOOM, cz0 >= need ? ADDRESS_ZOOM : ADDRESS_ZOOM - Math.log2(need / cz0));
    const dist = distanceAt(zoom), hd = dist * sin, cz = dist * cos;
    for (const turn of ADDRESS_TURNS) {
      const bearing = face + turn, r = (bearing * Math.PI) / 180;
      // the camera stands behind the target, against the direction it looks; `sx, sy` across the view
      const ux = -Math.sin(r), uy = -Math.cos(r), sx = uy, sy = -ux;
      let blocked = 0;
      for (const side of [0, ADDRESS_SIGHT_SIDE_M, -ADDRESS_SIGHT_SIDE_M]) {
        const ox = target.x + sx * side, oy = target.y + sy * side;
        for (const i of near) {
          // where the building's walls cross the line's ground track, the line's height there against the building's
          for (let v = si[i], w = si[i + 1] - 1; v < si[i + 1]; w = v++) {
            const d = crossAt(ox, oy, ux, uy, hd, P[2 * w], P[2 * w + 1], P[2 * v], P[2 * v + 1]);
            if (d < ADDRESS_SIGHT_FROM_M) continue;
            const over = H[i] - (aimZ + (d / hd) * (cz - aimZ));
            if (over > blocked) blocked = over;
          }
        }
      }
      if (blocked < best.blocked) best = { bearing: ((bearing % 360) + 540) % 360 - 180, pitch, zoom, blocked };
      if (blocked <= 0) return best;
    }
  }
  return best;
}

/** The distance along the ray (x, y) + d (ux, uy), 0 <= d <= len, at which it crosses segment a-b; -1 if it does not. */
export function crossAt(x: number, y: number, ux: number, uy: number, len: number, ax: number, ay: number, bx: number, by: number): number {
  const ex = bx - ax, ey = by - ay, den = ux * ey - uy * ex;
  if (Math.abs(den) < 1e-9) return -1;
  const wx = ax - x, wy = ay - y;
  const d = (wx * ey - wy * ex) / den, s = (wx * uy - wy * ux) / den;
  return d >= 0 && d <= len && s >= 0 && s <= 1 ? d : -1;
}

const CSS = `
.as-box { position: relative; width: 240px; margin: 0 0 10px auto; text-align: left; text-shadow: none; pointer-events: auto; }
.as-box input { width: 100%; box-sizing: border-box; font: 13px system-ui, sans-serif; color: #f4f1e6;
  background: rgba(10, 14, 18, .72); border: 1px solid rgba(244, 241, 230, .25); border-radius: 6px; padding: 7px 10px; outline: none; }
.as-box input:focus { border-color: rgba(244, 241, 230, .6); }
.as-box input::placeholder { color: rgba(244, 241, 230, .7); }
.as-list { position: absolute; left: 0; right: 0; top: 100%; margin: 4px 0 0; padding: 4px 0; list-style: none;
  background: rgba(10, 14, 18, .88); border-radius: 6px; font: 13px system-ui, sans-serif; color: #f4f1e6; z-index: 5; }
.as-list:empty { display: none; }
.as-list li { padding: 5px 10px; cursor: pointer; }
.as-list li.on, .as-list li:hover { background: rgba(244, 241, 230, .14); }
.as-list li.as-none { cursor: default; color: rgba(244, 241, 230, .7); }
.as-list li.as-none:hover { background: none; }
.as-list li .as-note { color: rgba(244, 241, 230, .55); font-size: 11px; margin-left: 6px; }
.as-mark { position: absolute; width: 30px; height: 30px; margin: -15px 0 0 -15px; border-radius: 50%;
  border: 0 solid #f6c453; pointer-events: none; display: none;
  }
.as-mark::before { content: ''; position: absolute; inset: -3px; border-radius: 50%; border: 3px solid #f6c453;
  box-shadow: 0 0 0 2px rgba(10, 14, 18, .55); animation: as-pulse 1.4s ease-out infinite; }
.as-mark.still { width: 12px; height: 12px; margin: -6px 0 0 -6px; border-width: 2px; background: rgba(10, 14, 18, .55); }
.as-mark.still::before { display: none; }
.as-name { position: absolute; top: calc(100% + 7px); left: 50%; transform: translateX(-50%); white-space: nowrap; max-width: 60vw;
  overflow: hidden; text-overflow: ellipsis; padding: 3px 9px; border-radius: 4px; background: rgba(10, 14, 18, .82); color: #f4f1e6;
  font: 600 13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
@media (prefers-reduced-motion: reduce) { .as-mark::before { animation: none; } }
@keyframes as-pulse { 0% { transform: scale(.7); opacity: 1; } 100% { transform: scale(1.5); opacity: .35; } }
`;

/** The search box: lists matches while the visitor types and hands the one picked to `onPick`. */
export class AddressBox {
  readonly el: HTMLDivElement;
  readonly mark: HTMLDivElement;
  private input: HTMLInputElement;
  private list: HTMLUListElement;
  private ix: AddressIndex | null = null;
  private hits: AddressHit[] = [];
  private on = 0;
  /** The text the matches in the list are for. */
  private asked = '';

  constructor(parent: HTMLElement, markParent: HTMLElement, private load: () => Promise<AddressIndex>,
    private onPick: (h: AddressHit, ix: AddressIndex) => void) {
    if (!document.getElementById('as-style')) {
      const s = document.createElement('style'); s.id = 'as-style'; s.textContent = CSS; document.head.appendChild(s);
    }
    this.el = document.createElement('div');
    this.el.className = 'as-box';
    this.el.innerHTML = '<input type="search" placeholder="Go to an address or place" aria-label="Go to an address or place" spellcheck="false" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="as-list" aria-expanded="false" /><ul class="as-list" id="as-list" role="listbox" aria-label="Matches"></ul>';
    parent.insertBefore(this.el, parent.firstChild);
    this.input = this.el.querySelector('input')!;
    this.list = this.el.querySelector('ul')!;
    this.mark = document.createElement('div');
    this.mark.className = 'as-mark';
    this.mark.innerHTML = '<span class="as-name"></span>';
    markParent.appendChild(this.mark);
    // the index is loaded the first time the box is used
    this.input.addEventListener('focus', () => { void this.ready(); });
    this.input.addEventListener('input', () => { void this.update(); });
    this.input.addEventListener('keydown', e => {
      // the page's own keys (if any) do not see what is typed here
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (this.hits.length) { this.on = (this.on + (e.key === 'ArrowDown' ? 1 : this.hits.length - 1)) % this.hits.length; this.draw(); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        // the row picked out with the arrow keys, unless the text has changed since (searching again goes back to the first)
        if (this.hits.length && this.asked === this.input.value) this.pick(this.on);
        else void this.update().then(() => this.pick(this.on));
      } else if (e.key === 'Escape') {
        this.clear(); this.input.blur();
      }
    });
    this.list.addEventListener('mousedown', e => {
      const li = (e.target as HTMLElement).closest('li[data-i]') as HTMLLIElement | null;
      if (li) { e.preventDefault(); this.pick(Number(li.dataset.i)); }
    });
    this.input.addEventListener('blur', () => setTimeout(() => this.show(''), 150));
  }

  private async ready(): Promise<AddressIndex | null> {
    if (this.ix) return this.ix;
    try { this.ix = await this.load(); } catch { this.input.value = ''; this.input.placeholder = 'address search unavailable'; this.input.disabled = true; }
    return this.ix;
  }

  private async update() {
    const ix = await this.ready();
    if (!ix) return;
    this.asked = this.input.value;
    this.hits = search(ix, this.asked);
    this.on = 0;
    this.draw();
  }

  /** The list's rows; the box says whether it is open and which row is picked out, for a screen reader. */
  private show(rows: string) {
    this.list.innerHTML = rows;
    this.input.setAttribute('aria-expanded', String(!!rows));
    if (rows && this.hits.length) this.input.setAttribute('aria-activedescendant', `as-${this.on}`);
    else this.input.removeAttribute('aria-activedescendant');
  }

  private draw() {
    if (!this.hits.length && this.input.value.trim()) {
      this.show(`<li class="as-none" role="option" aria-disabled="true">${/^\s*\d+[a-z]?\s*$/i.test(this.input.value) ? 'Now the street, as in 1234 Market St.'
        : 'No match in Philadelphia. Try an address, a street, or a place.'}</li>`);
      return;
    }
    this.show(this.hits.map((h, i) => {
      const note = h.how === 'nearest' ? 'nearest block' : h.note;
      return `<li data-i="${i}" id="as-${i}" role="option" aria-selected="${i === this.on}" class="${i === this.on ? 'on' : ''}">${esc(h.label)}${note ? `<span class="as-note">${esc(note)}</span>` : ''}</li>`;
    }).join(''));
  }

  private pick(i: number) {
    const h = this.hits[i];
    if (!h) return;
    this.input.value = h.label;
    this.mark.firstElementChild!.textContent = h.label;
    this.show('');
    this.input.blur();
    if (this.ix) this.onPick(h, this.ix);
  }

  private clear() { this.input.value = ''; this.hits = []; this.show(''); }
}

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
