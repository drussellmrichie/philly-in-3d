/**
 * Which landmark names win the space on the map of today's city, and the short form of a few (edition.ts). Labels claim
 * space in order (layers.ts `declutter`), so from far out, where a dozen names fit, the first of this list are the ones
 * seen. # heuristic: the order is ours, by how widely a place is known; those not listed follow, newest first.
 */
const ORDER = ['city-hall-tower', 'art-museum', 'ben-franklin-bridge', 'independence-hall', 'thirtieth-street-station', 'comcast-technology-center',
  'eastern-state', 'boathouse-row', 'walt-whitman-bridge', 'one-liberty-place', 'fairmount-water-works', 'girard-college', 'memorial-hall', 'reading-terminal',
  'betsy-ross-bridge', 'christ-church', 'liberty-bell-center', 'academy-of-music', 'psfs', 'convention-center', 'kimmel-center', 'parkway-central-library', 'comcast-center', 'gloria-dei', 'pafa', 'liacouras-center', 'merchants-exchange',
  'strawberry-mansion-bridge', 'tacony-palmyra-bridge', 'walnut-lane-bridge', 'manayunk-bridge'];
const RANK = new Map(ORDER.map((id, i) => [id, i]));

/** Names as the map shows them, where the record's holds a former name or a note. City Hall is two records, its base and
 *  its tower: one name, on the tower.
 *  Three Penn Center is one office tower among many, and Dilworth Park lies at City Hall's foot under its name: both
 *  are left unnamed, and so are the Church of the Advocate, St. Peter the Apostle, and the Ukrainian cathedral, for fewer names at launch. */
const SHORT: Record<string, string | null> = {
  'city-hall-tower': 'City Hall', 'city-hall-base': null, 'art-museum': 'Philadelphia Museum of Art', 'ben-franklin-bridge': 'Benjamin Franklin Bridge',
  'independence-hall': 'Independence Hall', 'market-street-el': 'Market Street Elevated', 'three-penn-center': null, 'dilworth-park': null, 'church-of-the-advocate': null, 'ukrainian-cathedral': null, 'st-peter-apostle': null,
};

/** The landmarks in the order they claim space, with their map names; one with no name on the map is left out. */
export function rankedLandmarks<T extends { id: string; name: string; start_year: number }>(landmarks: T[]): T[] {
  const at = (l: T) => RANK.get(l.id) ?? ORDER.length;
  return landmarks.filter(l => SHORT[l.id] !== null).map(l => (SHORT[l.id] ? { ...l, name: SHORT[l.id]! } : l))
    .sort((a, b) => at(a) - at(b) || b.start_year - a.start_year || a.id.localeCompare(b.id));
}
