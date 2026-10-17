import { ISO_COUNTRY_CODES, countryCodeFromName } from './countries.util';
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

/**
 * Region names ({@link normalizePlaceName}) in English, Spanish,
 * Portuguese and the other languages of the Careerjet sites.
 */
const REGION_NAMES: ReadonlyMap<string, RegionId> = new Map<string, RegionId>([
  ['latam', 'latam'],
  ['latin america', 'latam'],
  ['latinoamerica', 'latam'],
  ['america latina', 'latam'],
  ['lateinamerika', 'latam'],
  ['amerique latine', 'latam'],
  ['latijns amerika', 'latam'],
  ['ameryka łacinska', 'latam'],
  ['латинская америка', 'latam'],
  ['europe', 'europe'],
  ['europa', 'europe'],
  ['европа', 'europe'],
  ['європа', 'europe'],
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
  'kein',
  'keine',
  'nicht',
  'ohne',
  'ausser',
  'sauf',
  'hors',
  'sans',
  'pas',
  'tranne',
  'behalve',
  'bez',
  'nie',
  'utom',
  'не',
  'без',
  'кроме',
]);

/** Words before a name that make it another place ("New Mexico"). */
const PLACE_PREFIXES = new Set([
  'new',
  'nuevo',
  'nueva',
  'novo',
  'nova',
  'neu',
  'nouveau',
  'nouvelle',
  'nuovo',
  'nuova',
  'nieuw',
  'nowy',
  'nowa',
]);

/** Words after a name that make it a city ("Panama City"). */
const CITY_WORDS = new Set(['city']);

/**
 * Words before a country name that make it a language or a nationality:
 * Vietnamese "tiếng Pháp" (French), "người Đức" (a German).
 */
const LANGUAGE_MARKERS = new Set(['tieng', 'nguoi']);

/** Two-letter words read as countries, in capitals only. */
const TWO_LETTER_CODES = new Set(['US', 'UK']);

/**
 * A place name as compared, in any script: accents removed, lowercase,
 * "&" read as "and", apostrophes dropped, every other run of
 * non-letters one space.
 */
export function normalizePlaceName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Country names by language set (see {@link localizedCountryNames}). */
const localizedNames = new Map<string, Map<string, string>>();

/**
 * Normalized CLDR country names in Spanish, Portuguese and `language`
 * (the Careerjet site's), plus the aliases; built once per language.
 */
function localizedCountryNames(language?: string): Map<string, string> {
  const locales = [
    ...new Set(['es', 'pt', ...(language ? [language.toLowerCase()] : [])]),
  ].filter((locale) => locale !== 'en');
  const key = locales.join('+');
  let index = localizedNames.get(key);
  if (!index) {
    index = new Map<string, string>(Object.entries(COUNTRY_ALIASES));
    for (const locale of locales) {
      let names: Intl.DisplayNames;
      try {
        names = new Intl.DisplayNames([locale], { type: 'region' });
      } catch {
        continue;
      }
      for (const code of ISO_COUNTRY_CODES) {
        const name = names.of(code);
        const normalized =
          name && name !== code ? normalizePlaceName(name) : '';
        if (normalized && !index.has(normalized)) {
          index.set(normalized, code);
        }
      }
    }
    localizedNames.set(key, index);
  }
  return index;
}

/**
 * The country a title word or phrase names: an English name or alias, or
 * a CLDR name in Spanish, Portuguese or the site's `language` (accents and
 * case ignored). A Latin word of up to three letters counts only in
 * capitals ("USA", "EUA"), and of two letters only as US or UK, so "usa
 * React" or "IT" is no country.
 */
function countryOf(name: string, language?: string): string | null {
  if (/^[a-z]{1,3}$/i.test(name)) {
    if (name !== name.toUpperCase()) {
      return null;
    }
    if (name.length === 2) {
      return TWO_LETTER_CODES.has(name) ? countryCodeFromName(name) : null;
    }
  }
  return (
    countryCodeFromName(name) ??
    localizedCountryNames(language).get(normalizePlaceName(name)) ??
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
  if (
    PLACE_PREFIXES.has(before) ||
    LANGUAGE_MARKERS.has(before) ||
    CITY_WORDS.has(after)
  ) {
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
 * América Latina, Europa, Lateinamerika, ...) and country names in
 * English, Spanish, Portuguese or the site's `language` ("España",
 * "Brasil", "Reino Unido", "EEUU", "Deutschland", "Allemagne"), see
 * {@link countryOf}. A name right after "New"/"Nuevo"/"Nouveau" or before
 * "City", or within two words after a negation ("not US", "excepto
 * Chile", "sauf France"), does not count; nor does an ambiguous name
 * (Georgia, Jersey, Chad, ...) unless a remote marker is right before it,
 * nor a name that is also a local place ("Santa Elena", "San Martín").
 */
export function titlePlaces(title: string, language?: string): TitlePlaces {
  const tokens = title.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const words = tokens.map((token) => normalizePlaceName(token));
  const codes = new Set<string>();
  const named: string[] = [];
  let regionListed = false;

  let start = 0;
  while (start < tokens.length) {
    let size = Math.min(MAX_PLACE_WORDS, tokens.length - start);
    for (; size >= 1; size--) {
      const name = tokens.slice(start, start + size).join(' ');
      const region = REGION_NAMES.get(normalizePlaceName(name));
      const code = region ? null : countryOf(name, language);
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
