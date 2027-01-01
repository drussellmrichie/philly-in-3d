/**
 * What has been done to a row house's street front since it was built (docs/design/look_buildings.md, "Fronts"): painted,
 * stuccoed, re-pointed, its ground floor faced with stone, or its upper storey a pale bay. Only the street front takes
 * it; the sides, the back, the cornice, and the roof stay the row's. Illustrative (DESIGN.md 2, rule 8): by rule, by a
 * hash of the house's place, and gone with illustrative detail off. No record of painted fronts was found.
 *
 * Every number and tone here is # heuristic, by eye against street photographs of 9th and Wolf, Point Breeze, Fishtown,
 * Port Richmond, 52nd Street, Haddington, Germantown, Mayfair, and Tacony (Mapillary, looked at in December 2026).
 */
export type RGB = [number, number, number];

/** The kinds of finish, as the codes the shader reads in the spare byte of `surfRoofB` (look/buildings.ts): above
 *  BASE_CODE_MAX, which are surveyed bases, and below MODEL_FLAG. `front` the whole front, `ground` its ground floor up to
 *  GROUND_FACING_M, `upper` its upper storey as a pale bay from BAY.from to BAY.under below the top, BAY.side in from each party wall. */
export const FINISH = { front: 201, ground: 202, upper: 203 } as const;
export const GROUND_FACING_M = 3.05, BAY = { from: 3.05, under: 0.5, side: 0.28, lip: 0.22 };

/** The dark line a bay throws on the wall under it: how much of the light it takes. */
export const BAY_SHADE = 0.35;
/** Where a finish lies on a front `len` m long and `top` m tall (m): from and to a height, and in from each side. The walls' shader draws it
 *  so (look/buildings.ts), and the far walls take its share of the wall (`finishShare`), so near and far cannot differ in it. */
export function finishSpan(code: number, top: number): { from: number; to: number; side: number } | null {
  return code === FINISH.front ? { from: 0, to: top, side: 0 } : code === FINISH.ground ? { from: 0, to: Math.min(top, GROUND_FACING_M), side: 0 }
    : code === FINISH.upper ? { from: BAY.from, to: Math.max(BAY.from, top - BAY.under), side: BAY.side } : null;
}
/** A pale finish out of the sun (its tone's luminance, 0 to 1, from `from`, in full at `full`): lit more than brick there, by the light the
 *  sunlit side of the street throws back, or white paint reads as grey stucco. The low buildings' own share of palette.ts SHADE.pale. */
export const PALE_FRONT = { from: 0.42, full: 0.54, chroma: 1.15, bounce: [1.36, 1.31, 1.23] };
/** The share of a front's wall from height `from` up that a finish covers, and the share its shadow does. */
export function finishShare(code: number, top: number, len: number, from: number): { paint: number; shade: number } {
  const s = finishSpan(code, top), span = Math.max(top - from, 0.01);
  if (!s) return { paint: 0, shade: 0 };
  const across = Math.max(0, len - 2 * s.side) / Math.max(len, 0.01), up = (a: number, b: number): number => Math.max(0, Math.min(b, top) - Math.max(a, from)) / span;
  return { paint: across * up(s.from, s.to), shade: code === FINISH.upper ? across * up(BAY.from - BAY.lip, BAY.from) : 0 };
}

/** Paints and stuccoes, with the share of refaced fronts that takes each. White is drawn a pale grey-cream: every wall tone stays
 *  darker than every land tone (DESIGN.md 10.1). `old`: a colour seen on the older rows and hardly at all on the rows after OLD_UNTIL. */
export const PAINTS: { tone: RGB; share: number; old?: boolean }[] = [
  { tone: [154, 149, 137], share: 0.17 },               // white, weathered
  { tone: [152, 150, 146], share: 0.10 },               // white
  { tone: [157, 147, 122], share: 0.12 },               // cream
  { tone: [154, 137, 110], share: 0.12 },               // tan stucco
  { tone: [134, 131, 124], share: 0.10 },               // grey stucco
  { tone: [112, 114, 115], share: 0.05 },               // darker grey
  { tone: [138, 58, 46], share: 0.12 },                 // brick-red paint
  { tone: [104, 62, 52], share: 0.05 },                 // brown paint
  { tone: [172, 122, 102], share: 0.05, old: true },    // salmon
  { tone: [122, 142, 122], share: 0.04, old: true },    // pale green
  { tone: [108, 128, 144], share: 0.04, old: true },    // blue
  { tone: [164, 145, 98], share: 0.02, old: true },     // yellow
  { tone: [76, 76, 78], share: 0.02, old: true },       // charcoal
];
export const OLD_UNTIL = 1915;
/** The upper storeys of a row with bays: sheet metal and siding, painted. */
export const BAY_TONES: RGB[] = [[154, 149, 137], [152, 150, 146], [157, 147, 122], [146, 136, 116], [130, 134, 134]];
/** Stone and cast-stone facing of a ground floor. */
export const FACING_TONES: RGB[] = [[138, 131, 116], [128, 126, 120], [148, 138, 118]];

/** The share of a year's row fronts painted or stuccoed: [until, share]. */
const PAINTED: [number, number][] = [[1900, 0.27], [1930, 0.20], [1946, 0.09], [Infinity, 0.04]];
/** How much of the recorded share of siding and stucco round a house (within LOCAL_M) is added to it, and the most. */
export const LOCAL_M = 400;
const LOCAL_SHARE = 1.0, MOST = 0.42;
/** A row's own share runs from ROW_KEEP[0] to ROW_KEEP[1] times it, since some rows have been kept as built and others not. */
const ROW_KEEP = [0.35, 1.65];
/** The share of fronts re-pointed or cleaned, a shade off their neighbours, and how far off. */
const CLEANED = 0.16, SHADE_OFF: [number, number] = [0.86, 1.09];
/** Rows with bays: two storeys (BAY_TOP), of BAY_YEARS, BAY_ROWS of them; BAY_KEPT of their houses keep the row's tone. */
const BAY_YEARS = [1902, 1931], BAY_TOP = [6, 9.2], BAY_ROWS = 0.30, BAY_KEPT = 0.86;
/** Rows with a stone ground floor, of FACED_YEARS, FACED_ROWS of them; and the share of older houses faced one by one. */
const FACED_YEARS = [1925, 1958], FACED_ROWS = 0.38, FACED_KEPT = 0.93, FACED_ONE = 0.035;
/** No front over this (m) is refaced: over it stand flats and lofts more than houses. */
export const FRONT_MAX_M = 13.5;

/** The share of a row's fronts painted or stuccoed, by the year it was built and the recorded share of siding and stucco round it. */
export function paintedShare(year: number, local: number): number {
  return Math.min(MOST, PAINTED.find(([until]) => year < until)![1] + LOCAL_SHARE * local);
}
/** The paints with the share of them up to each: of the older rows, and of the later. */
const upTo = (list: typeof PAINTS): { tone: RGB; to: number }[] => {
  const all = list.reduce((s, p) => s + p.share, 0); let at = 0;
  return list.map(p => ({ tone: p.tone, to: (at += p.share / all) }));
};
const OLD_PAINTS = upTo(PAINTS), LATE_PAINTS = upTo(PAINTS.filter(p => !p.old));
function paintOf(u: number, year: number): RGB {
  const list = year < OLD_UNTIL ? OLD_PAINTS : LATE_PAINTS;
  for (const p of list) if (u < p.to) return p.tone;
  return list[0].tone;
}
const oneOf = (list: RGB[], u: number): RGB => list[Math.min(list.length - 1, Math.floor(u * list.length))];

/** What the houses of a row have in common, worked out once a row (`rowOf`): its year, its brick, how many of its fronts are painted
 *  (a factor), its bays' tone, and the stone of its ground floors (null where it has none). */
export interface RowFronts { year: number; brick: RGB; keep: number; bay: RGB | null; stone: RGB | null }
export function rowOf(year: number, brick: RGB, hash: (salt: number) => number): RowFronts {
  return { year, brick, keep: ROW_KEEP[0] + (ROW_KEEP[1] - ROW_KEEP[0]) * hash(21),
    bay: year >= BAY_YEARS[0] && year < BAY_YEARS[1] && hash(23) < BAY_ROWS ? oneOf(BAY_TONES, hash(25)) : null,
    stone: year >= FACED_YEARS[0] && year < FACED_YEARS[1] && hash(27) < FACED_ROWS ? oneOf(FACING_TONES, hash(29)) : null };
}

/** The finish of a house's front, or null where it stands as its row was built. `own` gives a hash (0 to 1) of the house's place by a
 *  salt; `top` is its height (m), and `local` the recorded share of siding and stucco round it. */
export function frontOf(row: RowFronts, top: number, local: number, own: (salt: number) => number): { tone: RGB; code: number } | null {
  if (top > FRONT_MAX_M) return null;
  const share = paintedShare(row.year, local) * row.keep, u = own(22);
  // a row with bays: most are the row's tone, and the houses painted since took their own over the bay alone
  if (row.bay && top > BAY_TOP[0] && top < BAY_TOP[1])
    return { tone: own(24) < BAY_KEPT ? row.bay : paintOf(own(26), row.year), code: u < 0.3 * share ? FINISH.front : FINISH.upper };
  if (u < share) return { tone: paintOf(own(26), row.year), code: FINISH.front };
  if (row.stone ? own(28) < FACED_KEPT : row.year < FACED_YEARS[0] && own(28) < FACED_ONE)
    return { tone: row.stone ?? oneOf(FACING_TONES, own(29)), code: FINISH.ground };
  if (u < share + CLEANED) {
    const k = SHADE_OFF[0] + (SHADE_OFF[1] - SHADE_OFF[0]) * own(30), b = row.brick;
    return { tone: [Math.round(b[0] * k), Math.round(b[1] * k), Math.round(b[2] * k)], code: FINISH.front };
  }
  return null;
}
