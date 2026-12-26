// Addresses as customers, Thumbtack and Jobber cards write them. Shared by the booking form and the booking itself.

const PLACE = ['street', 'apt', 'city', 'state', 'zip'] as const;
export type Place = Record<(typeof PLACE)[number], string>;

/** Text to compare. */
export const sameText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

const STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT', delaware: 'DE',
  'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA', kansas: 'KS',
  kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD', massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS',
  missouri: 'MO', montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT', vermont: 'VT', virginia: 'VA', washington: 'WA',
  'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
};
function plainState(state: string): string {
  const plain = sameText(state.replace(/\./g, ''));
  return STATES[plain] ?? (/^[a-z]{2}$/.test(plain) ? plain.toUpperCase() : state.trim());
}

/** Jobber cards may have these in the second line of the address, next to a city that says "New York". */
const BOROUGHS = ['brooklyn', 'queens', 'bronx', 'the bronx', 'manhattan', 'staten island', 'new york'];

const SHORT: Record<string, string> = {
  street: 'st', avenue: 'ave', av: 'ave', road: 'rd', boulevard: 'blvd', drive: 'dr', place: 'pl', court: 'ct', lane: 'ln', parkway: 'pkwy',
  terrace: 'ter', highway: 'hwy', square: 'sq', north: 'n', south: 's', east: 'e', west: 'w',
};
/** "5 East Example Street" and "5 E. Example St" are the same. */
const plainStreet = (street: string) =>
  street.toLowerCase().replace(/[.,#]/g, ' ').trim().split(/\s+/).map((word) => SHORT[word] ?? word).join(' ');
const FLOOR = /^(?:(?:floor|fl)(?![a-z])\.?\s*(\d+)|(\d+)(?:st|nd|rd|th)?\s*(?:floor|fl)\.?)$/;
/** "Apt. 2 B", "#2B" and "2b" are the same, and so are "Fl 2" and "2nd Floor". */
function plainUnit(unit: string): string {
  const plain = unit.trim().toLowerCase();
  const [, after, before = after] = FLOOR.exec(plain) ?? [];
  return before ? `floor ${before}` : plain.replace(/^(#|(apt|apartment|unit|suite|ste)(?![a-z])\.?)\s*#?/, '').replace(/\s+/g, '');
}

/** What may follow a street: "Apt 2", "#2 B", "Unit C", "2nd Floor". */
const UNIT = [
  /(?:(?:apt|apartment|unit|suite|ste)(?![a-z])\.?\s*#?|#)\s*[\w-]*\d[\w-]*(?:\s[a-z])?/, /(?:apt|apartment|unit|suite|ste)\.?\s+#?[a-z]/,
  /(?:floor|fl)\.?\s*\d+/, /\d+(?:st|nd|rd|th)\s+(?:floor|fl)\.?/,
].map((r) => r.source).join('|');
/** A house number and a name, then an apartment. After a comma it may be just "2B". */
const WITH_UNIT = new RegExp(`^(\\d\\S*\\s+\\S.*?)(?:[\\s,]+(${UNIT})|\\s*,\\s*(\\d+[a-z]?|[a-z]\\d*))$`, 'i');
/** The number after it is the road's: "Highway #9". */
const ROAD = /\b(highway|hwy|route|rte|rt)\.?$/i;

/** The state in two letters, and an apartment only where it belongs. */
export function tidyPlace(p: Place): Place {
  const [city, second] = [p.city.trim(), p.apt.trim()];
  const apt = sameText(second) === sameText(city) || BOROUGHS.includes(sameText(second)) ? '' : second;
  const [, street, unit = '', bare = unit] = WITH_UNIT.exec(p.street.trim()) ?? [];
  const isSplit = street !== undefined && !(bare.startsWith('#') && ROAD.test(street)) && (!apt || plainUnit(apt) === plainUnit(bare));
  return { street: isSplit ? street : p.street.trim(), apt: apt || (isSplit ? bare : ''), city, state: plainState(p.state), zip: p.zip.trim() };
}

export interface JobberAddress { street1: string | null; street2: string | null; city?: string | null; province?: string | null; postalCode: string | null }
export const placeFromJobber = (a: JobberAddress): Place =>
  tidyPlace({ street: a.street1 ?? '', apt: a.street2 ?? '', city: a.city ?? '', state: a.province ?? '', zip: a.postalCode ?? '' });

/** Whether these are one address. The ZIP code stands for the city and state, which are compared when one has none. */
export function samePlace(one: Place, other: Place): boolean {
  const [a, b] = [tidyPlace(one), tidyPlace(other)];
  return plainStreet(a.street) === plainStreet(b.street) && plainUnit(a.apt) === plainUnit(b.apt)
    && (a.zip && b.zip ? a.zip.slice(0, 5) === b.zip.slice(0, 5) : sameText(a.city) === sameText(b.city) && a.state === b.state);
}

/** Whether they can't be the same house. A missing part contradicts nothing. */
function contradicts(one: Place, other: Place): boolean {
  const [a, b] = [tidyPlace(one), tidyPlace(other)];
  const differ = (x: string, y: string) => x !== '' && y !== '' && sameText(x) !== sameText(y);
  const [zipA, zipB] = [a.zip.slice(0, 5), b.zip.slice(0, 5)];
  // Within one ZIP code "New York" and "Brooklyn" are the same city.
  return differ(plainStreet(a.street), plainStreet(b.street)) || differ(zipA, zipB) || differ(a.state, b.state)
    || (!(zipA && zipB) && differ(a.city, b.city));
}

/** An address completed from the ones that don't contradict it. Without a street only a single one will do. */
export function fillPlace(said: Place, known: Place[]): Place {
  const fits = known.filter((p) => !contradicts(said, p));
  if (!fits.length || (!said.street && known.length > 1)) return said;
  const common = (key: keyof Place) => (fits.every((p) => sameText(p[key]) === sameText(fits[0][key])) ? fits[0][key] : '');
  return Object.fromEntries(PLACE.map((key) => [key, said[key] || common(key)])) as Place;
}

export const placeLine = (p: Place) => [p.street, p.apt, p.city, p.state, p.zip].filter(Boolean).join(', ');
