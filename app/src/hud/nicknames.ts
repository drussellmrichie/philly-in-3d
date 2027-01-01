/**
 * What people call places in Philadelphia that the search's index (address.ts) holds under another name: each everyday
 * name, as typed, and the search it stands for. The box then lists the place under its own name, first. Names only: no
 * place is added and none is moved, so a nickname whose place is not in the index finds nothing by it.
 */
const NAMES: Record<string, string> = {
  'linc': 'lincoln financial field', 'eagles stadium': 'lincoln financial field', 'eagles': 'lincoln financial field',
  'phillies stadium': 'citizens bank park', 'phillies': 'citizens bank park', 'ballpark': 'citizens bank park',
  'wells fargo center': 'xfinity mobile arena', 'sixers': 'xfinity mobile arena', 'flyers': 'xfinity mobile arena',
  'barnes': 'barnes foundation', 'pma': 'philadelphia museum of art', 'rocky statue': 'rocky steps',
  '9th street market': 'italian market', '9th st market': 'italian market', 'terminal market': 'reading terminal market',
  'penns landing': 'independence seaport museum', 'navy yard': 'philadelphia naval shipyard historic district',
  'penn': 'university of pennsylvania', 'u penn': 'university of pennsylvania', 'upenn': 'university of pennsylvania',
  'temple': 'temple university', 'drexel': 'drexel university',
  'hup': 'hospital of the university of pennsylvania', 'ucity': 'university city', 'phl': 'philadelphia international airport', 'airport': 'philadelphia international airport',
  'philly airport': 'philadelphia international airport', 'pne': 'northeast philadelphia airport', 'northeast airport': 'northeast philadelphia airport',
  'mount airy': 'west mount airy', 'pennypack': 'pennypack park', 'fdr': 'fdr park',
  'west center city': 'graduate hospital', 'g ho': 'graduate hospital', 'gho': 'graduate hospital',
  'nolibs': 'northern liberties', 'no libs': 'northern liberties', 'the northeast': 'northeast philadelphia', 'the great northeast': 'northeast philadelphia',
  'free library': 'parkway central library', 'central library': 'parkway central library', 'main library': 'parkway central library',
  'eastern state': 'eastern state penitentiary', 'william penn statue': 'city hall', 'uc': 'university city',
  'north philly': 'north philadelphia station', 'north philadelphia': 'north philadelphia station', 'market east': 'jefferson station', 'market east station': 'jefferson station',
};

const said = (s: string) => s.toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().replace(/^mt /, 'mount ');
const plain = (s: string) => said(s).replace(/ (?:philadelphia|philly)(?: pa)?$/, '');

/** The search an everyday name stands for, or null. A leading "the" does not matter. */
export function nicknameFor(typed: string): string | null {
  const p = plain(typed);
  return NAMES[said(typed)] ?? NAMES[p] ?? NAMES[p.replace(/^the /, '')] ?? null;
}
/** Every pair, for the test against a scene's index. */
export const NICKNAMES = Object.entries(NAMES);
