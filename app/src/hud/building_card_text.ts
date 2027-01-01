/**
 * What the building card says (building_card.ts; DESIGN.md 11.3), from the records pipeline/building_cards.py writes.
 * An inferred year is always called one, and a line with no data is left out.
 */

/** `year`: when the scene first shows it, which may be its block's date. `built`: when it was built, in words, from its source
 *  (content/landmarks.csv; absent where no source gives it, and in an older bundle). */
export interface Landmark { id: string; name: string; year: number; built?: string; h: number; source: string; checked: boolean }
export interface CardIndex {
  bundle: { count: number; vertices: number }; year: number; opa_date: string; streets: string[]; labels: string[];
  /** The first ring of each piece, in order. */
  chunks: number[]; landmarks: Landmark[]; landmark_rings: [number, number][];
}
/** One piece: a column per field (pipeline/building_cards.py chunk_columns); `ring` as steps. */
export interface CardChunk {
  ring: number[]; st: number[]; no: string[]; more: number[]; aq: number[]; k: number[]; y: number[]; yq: number[]; ys: number[];
  s: number[]; h: number[]; a: number[]; b: number[]; names: [number, string, string][];
}
export interface BuildingRecord {
  /** `near`: the address is only the nearest one; `inside`: a property record lies in the outline. */
  address: string; near: boolean; inside: boolean; more: number; label: string; year: number; yq: number; drawn: number; storeys: number; height: number;
  area: number; block: number; name: string; url: string;
}

const sums = new WeakMap<number[], Int32Array>();
/** The running sum of a column kept as steps. */
export function running(steps: number[]): Int32Array {
  let out = sums.get(steps);
  if (!out) { out = new Int32Array(steps.length); for (let i = 0, t = 0; i < steps.length; i++) out[i] = t += steps[i]; sums.set(steps, out); }
  return out;
}
/** The last index whose value is at most `v` (-1: none); `a` rises. */
export function atMost(a: ArrayLike<number>, v: number): number {
  let lo = 0, hi = a.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] <= v) lo = m + 1; else hi = m; }
  return lo - 1;
}
/** The piece that holds ring `ring`'s building. */
export const chunkOf = (ix: CardIndex, ring: number): number => atMost(ix.chunks, ring);

/** The record of the building whose first ring is `ring`, or null. */
export function recordAt(ix: CardIndex, c: CardChunk, ring: number): BuildingRecord | null {
  const rings = running(c.ring), i = atMost(rings, ring);
  if (i < 0 || rings[i] !== ring) return null;
  const nm = c.names.find(n => n[0] === i);
  return { address: c.st[i] < 0 ? '' : `${c.no[i]} ${ix.streets[c.st[i]]}`, near: c.aq[i] === 1, inside: c.aq[i] === 0, more: c.more[i],
    label: c.k[i] < 0 ? '' : ix.labels[c.k[i]], year: c.y[i], yq: c.yq[i], drawn: c.ys[i], storeys: c.s[i], height: c.h[i], area: c.a[i],
    block: c.b[i], name: nm?.[1] ?? '', url: nm?.[2] ?? '' };
}

/** Does the record's address (of its own, not the nearest) hold house number `num` on `street`? A range's numbers count
 *  on its side of the street ("2121 to 2129", "412-26"). */
export function holdsAddress(r: Pick<BuildingRecord, 'near' | 'address'>, num: number, street: string): boolean {
  if (r.near || !r.address.endsWith(` ${street}`)) return false;
  const no = r.address.slice(0, -street.length - 1), ends: number[] = [];
  for (const part of no.split(' to ')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) return false;
    ends.push(Number(m[1]));
    if (m[2]) ends.push(Number(m[2].length < m[1].length ? m[1].slice(0, -m[2].length) + m[2] : m[2]));
  }
  const lo = Math.min(...ends), hi = Math.max(...ends);
  return num >= lo && num <= hi && ((num - lo) % 2 === 0 || num === hi);
}

export interface CardText {
  title: string; sub: string;
  rows: { label: string; text: string }[];
  source: string;
}

const FT = 3.28084, SQFT = 10.7639;
const n = (v: number) => Math.round(v).toLocaleString('en-US');
const count = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const round = (v: number, to: number) => Math.round(v / to) * to;

/** What the City's record, or another source, says of the year (pipeline/building_cards.py `yq`). */
export function yearText(r: Pick<BuildingRecord, 'year' | 'yq'> & { url?: string }): string {
  switch (r.yq) {
    case 1: return `${r.year}, the City's record`;
    case 2: return `Not certain. The City's record says ${r.year}, which this project doubts.`;
    case 3: return `About ${r.year}, the City's estimate`;
    // most tall buildings' years are read from one list, not looked up building by building (pipeline/tall.py)
    case 4: if (r.url?.includes('skyscrapercenter.com')) return `${r.year}, from the Skyscraper Center's list of tall buildings`;
    // falls through
    case 5: return `${r.year}, from a source checked for this building`;
    default: return 'Not recorded.';
  }
}

export function sizeText(storeys: number, height: number, area: number): string {
  const out: string[] = [];
  if (storeys > 0) out.push(count(storeys, 'story', 'stories'));
  if (height > 0) out.push(`about ${n(height * FT)} ft (${n(height)} m) tall`);
  const sq = area * SQFT;
  if (area > 0) out.push(`footprint about ${n(round(sq, sq < 1000 ? 10 : 100))} sq ft (${n(area)} sq m)`);
  const s = out.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function citySource(ix: CardIndex): string {
  const [y, m] = ix.opa_date.split('-').map(Number);
  return `City property records (${MONTHS[m - 1]} ${y}), City building outlines, and LiDAR heights`;
}

export function todayText(ix: CardIndex, r: BuildingRecord): CardText {
  const address = r.address ? `${r.near ? 'Near ' : ''}${r.address}${r.more ? ` and ${n(r.more)} more` : ''}` : '';
  const rows = [{ label: r.yq === 4 ? 'Completed' : 'Built', text: yearText(r) }];
  const size = sizeText(r.storeys, r.height, r.area);
  if (size) rows.push({ label: 'Size', text: size });
  // with no property record in the outline, the year and storeys come from the nearest (pipeline/buildings.py, within 5 m)
  if (!r.inside && !r.name) {
    const year = r.yq >= 1 && r.yq <= 3;
    if (r.near || year) {
      rows.push({ label: 'Note', text: 'No City property record lies inside this outline'
        + (r.near ? `. The address is the nearest one${year ? ", and the year comes from the nearest record, which may be a neighbor's" : ''}.`
          : ", so the year comes from the nearest record, which may be a neighbor's.") });
    }
  }
  return { title: r.name || address || 'A building with no address', sub: [r.name ? address : '', r.label].filter(Boolean).join(' · '), rows,
    source: `${citySource(ix)}${r.url ? `; ${r.url}` : ''}.` };
}

/** A landmark with two names is listed as "the first / today's" (content/landmarks.csv): today's leads. */
export function landmarkText(l: Landmark): CardText {
  const names = l.name.replace(/ \(building\)$/, '').split(' / '), today = names.pop()!, first = names.join(', ');
  const rows = l.built ? [{ label: 'Built', text: l.built }] : [];
  if (l.h > 0) rows.push({ label: 'Height', text: `About ${n(l.h * FT)} ft (${n(l.h)} m)` });
  return { title: today, sub: first ? `Landmark, built as the ${first}` : 'Landmark', rows, source: l.source };
}
