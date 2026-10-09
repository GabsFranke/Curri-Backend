import {
  ISO_COUNTRY_CODES,
  countryCodeFromName,
  normalizeCountryName,
} from './countries.util';
import { REGION_COUNTRY_CODES, RegionId } from './regions';

/** The countries and regions a job title names ({@link titlePlaces}). */
export interface TitlePlaces {
  /** ISO codes, sorted; regions expanded to their countries. */
  codes: string[];
  /** The names as written in the title, in order. */
  words: string[];
  /** Whether one of the names is a region. */
  regionListed: boolean;
}

/** Most words of a country or region name. */
const MAX_PLACE_WORDS = 4;

/** Region names (normalized) in English, Spanish and Portuguese. */
const REGION_NAMES: ReadonlyMap<string, RegionId> = new Map<string, RegionId>([
  ['latam', 'latam'],
  ['latin america', 'latam'],
  ['latinoamerica', 'latam'],
  ['america latina', 'latam'],
  ['europe', 'europe'],
  ['europa', 'europe'],
  ['emea', 'emea'],
  ['apac', 'apac'],
]);

/** Country names (normalized) beyond the CLDR English, Spanish and Portuguese ones. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  eeuu: 'US',
  'ee uu': 'US',
  eua: 'US',
  'reino unido': 'GB',
};

/**
 * Country names (normalized) that also name something else in titles: a
 * US state (Georgia), a first name (Chad, Jordan), a city (Jersey City),
 * or a shorter country inside a longer one (Guinea, Niger, Dominica).
 * They count only right after a remote marker ("Remote - Georgia"), not
 * before one ("Atlanta, Georgia - Remote").
 */
const AMBIGUOUS_NAMES = new Set([
  'chad',
  'chade',
  'dominica',
  'georgia',
  'guinea',
  'jersey',
  'jordan',
  'niger',
]);

/**
 * Spanish and Portuguese country names (normalized) that are also places
 * in Argentina or Spain, or words ("Remoto Santa Elena" is a town, "San
 * Martín" a district, "reunión" a meeting): never read as countries.
 */
const NEVER_COUNTRIES = new Set([
  'antartida',
  'granada',
  'reuniao',
  'reunion',
  'san martin',
  'santa elena',
  'santa helena',
  'santa lucia',
  'sao martinho',
]);

/** Words that mark remote work before a place. */
const REMOTE_MARKERS = new Set([
  'remote',
  'remotely',
  'remoto',
  'remota',
  'remotamente',
]);

/** Words that negate the place within the two words after them ("not US"). */
const NEGATIONS = new Set([
  'no',
  'not',
  'non',
  'sin',
  'except',
  'excepto',
  'excluding',
]);

/** Words before a name that make it another place ("New Mexico"). */
const PLACE_PREFIXES = new Set(['new', 'nuevo', 'nueva', 'novo', 'nova']);

/** Words after a name that make it a city ("Panama City"). */
const CITY_WORDS = new Set(['city']);

/** Two-letter words read as countries, in capitals only. */
const TWO_LETTER_CODES = new Set(['US', 'UK']);

let localizedNames: Map<string, string> | undefined;

/** Normalized Spanish and Portuguese CLDR names, plus the aliases (built once). */
function localizedCountryNames(): Map<string, string> {
  if (localizedNames) {
    return localizedNames;
  }
  const index = new Map<string, string>(Object.entries(COUNTRY_ALIASES));
  for (const locale of ['es', 'pt']) {
    const names = new Intl.DisplayNames([locale], { type: 'region' });
    for (const code of ISO_COUNTRY_CODES) {
      const name = names.of(code);
      const key = name && name !== code ? normalizeCountryName(name) : '';
      if (key && !index.has(key)) {
        index.set(key, code);
      }
    }
  }
  localizedNames = index;
  return index;
}

/**
 * The country a title word or phrase names: an English, Spanish or
 * Portuguese name or alias (accents and case ignored); an acronym of up to
 * three letters only in capitals ("USA", "EUA"), and of two letters only
 * US or UK, so "usa React" or "IT" is no country.
 */
function countryOf(name: string): string | null {
  if (name.length <= 3 && name !== name.toUpperCase()) {
    return null;
  }
  if (name.length === 2) {
    return TWO_LETTER_CODES.has(name) ? countryCodeFromName(name) : null;
  }
  return (
    countryCodeFromName(name) ??
    localizedCountryNames().get(normalizeCountryName(name)) ??
    null
  );
}

/**
 * Whether the name at `[start, end)` of the title's words stands for its
 * place: not after "New" or before "City", not within two words after a
 * negation, not one of {@link NEVER_COUNTRIES}, and, for an ambiguous
 * name, right after a remote marker.
 */
function standsAlone(
  words: readonly string[],
  start: number,
  end: number,
): boolean {
  const before = words[start - 1];
  const after = words[end];
  if (PLACE_PREFIXES.has(before) || CITY_WORDS.has(after)) {
    return false;
  }
  if (
    words.slice(Math.max(0, start - 2), start).some((w) => NEGATIONS.has(w))
  ) {
    return false;
  }
  const name = words.slice(start, end).join(' ');
  if (NEVER_COUNTRIES.has(name)) {
    return false;
  }
  return !AMBIGUOUS_NAMES.has(name) || REMOTE_MARKERS.has(before);
}

/**
 * The countries and regions a job title names, longest names first
 * ("United States" before "States", "Papua New Guinea" before "Guinea"):
 * region words (LATAM, EMEA, APAC, Europe, Latin America, Latinoamérica,
 * América Latina, Europa) and country names in English, Spanish or
 * Portuguese ("España", "Brasil", "Reino Unido", "EEUU"), see
 * {@link countryOf}. A name right after "New"/"Nuevo" or before "City", or
 * within two words after a negation ("not US", "excepto Chile"), does not
 * count; nor does an ambiguous name (Georgia, Jersey, Chad, ...) unless a
 * remote marker is right before it, nor a name that is also a local place
 * ("Santa Elena", "San Martín").
 */
export function titlePlaces(title: string): TitlePlaces {
  const tokens = title.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const words = tokens.map((token) => normalizeCountryName(token));
  const codes = new Set<string>();
  const named: string[] = [];
  let regionListed = false;

  let start = 0;
  while (start < tokens.length) {
    let size = Math.min(MAX_PLACE_WORDS, tokens.length - start);
    for (; size >= 1; size--) {
      const name = tokens.slice(start, start + size).join(' ');
      const region = REGION_NAMES.get(normalizeCountryName(name));
      const code = region ? null : countryOf(name);
      if (!region && !code) {
        continue;
      }
      if (standsAlone(words, start, start + size)) {
        if (region) {
          regionListed = true;
          REGION_COUNTRY_CODES[region].forEach((each) => codes.add(each));
        } else if (code) {
          codes.add(code);
        }
        if (!named.includes(name)) {
          named.push(name);
        }
      }
      break;
    }
    start += Math.max(size, 1);
  }
  return { codes: [...codes].sort(), words: named, regionListed };
}
