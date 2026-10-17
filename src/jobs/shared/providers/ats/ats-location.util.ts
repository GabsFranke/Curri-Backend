import { RemoteScope } from '../../../types/job.types';
import {
  countryCodeFromName,
  countryName,
  isCountryCode,
  normalizeCountryName,
} from '../../countries/countries.util';
import { georgiaIsCountry, namesGeorgia } from '../../countries/georgia.util';
import {
  M49_SUBREGIONS,
  REGION_COUNTRY_CODES,
  regionCountryCodes,
} from '../../countries/regions';
import { remoteLocationText } from '../../postings/listing-normalizers';

/** What the location texts of a company-feed job say. */
export interface AtsLocation {
  /**
   * A remote word appears: remote, home based, anywhere, worldwide, global
   * or distributed (any case).
   */
  remote: boolean;
  /**
   * One text (or one `;` part of it) names the whole world (anywhere,
   * worldwide, global) and no country or region.
   */
  worldwide: boolean;
  /** ISO codes of the countries and regions named, sorted, no repeats. */
  codes: string[];
  /**
   * The words that named a country or region, as written, in order; a word
   * whose places were all named before is left out ("US | EU; USA" names
   * "US" and "EU").
   */
  named: string[];
  /** Whether one of them was a region (a name of several countries). */
  regionNamed: boolean;
}

/** Who may apply to a remote job, and its location line. */
export interface AtsRemoteReach {
  remoteScope: RemoteScope;
  /** ISO codes, sorted; empty unless restricted. */
  locationRestrictions: string[];
  location: string;
}

/** A remote word (see {@link AtsLocation.remote}). */
const REMOTE_WORD =
  /\b(?:remote|home[\s-]*based|anywhere|worldwide|global|distributed)\b/i;

/** Every remote word, to drop them. */
const REMOTE_WORDS = new RegExp(REMOTE_WORD.source, 'gi');

/** The remote words that name the whole world. */
const WORLDWIDE_WORDS = /\b(?:anywhere|worldwide|global)\b/i;

/** Words dropped from a location part before it is looked up. */
const FILLER_WORDS = /\b(?:office|based|hybrid|in|only)\b/gi;

/** Characters that split a `;` part into places. */
const PLACE_SEPARATORS = /[,/|()]/;

/** Anything but letters and digits at either end of a place. */
const OUTER_PUNCTUATION = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/**
 * The only two-letter places read as countries. Other two-letter parts are
 * mostly US state and Canadian province abbreviations ("San Francisco,
 * CA", "Arlington, VA", "Boston, MA"), which are also ISO codes of other
 * countries (Canada, the Vatican, Morocco).
 */
const TWO_LETTER_COUNTRIES = new Set(['US', 'UK']);

/** The 27 member states of the European Union. */
const EU_MEMBER_CODES: readonly string[] = (
  'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT ' +
  'RO SE SI SK'
).split(' ');

/**
 * Place names seen in company feeds that `countryCodeFromName` and
 * `regionCountryCodes` do not know, by normalized name
 * (`normalizeCountryName`). North America is the M49 sub-region (Bermuda,
 * Canada, Greenland, Saint Pierre and Miquelon, the US); the Americas add
 * Latin America and the Caribbean.
 */
const LOCAL_PLACES: Readonly<Record<string, readonly string[]>> = {
  'north america': M49_SUBREGIONS.northernAmerica,
  namer: M49_SUBREGIONS.northernAmerica,
  americas: [...REGION_COUNTRY_CODES.latam, ...M49_SUBREGIONS.northernAmerica],
  'south america': M49_SUBREGIONS.southAmerica,
  'asia pacific': REGION_COUNTRY_CODES.apac,
  'european union': EU_MEMBER_CODES,
  eu: EU_MEMBER_CODES,
  ksa: ['SA'],
};

/**
 * Reads the location texts of a company-feed job ("Remote, Canada; Remote,
 * United States", "Home based - EMEA", "Office Based - London, UK", "US |
 * EU") and the ISO codes its feed gives as such (`codes`, any case).
 *
 * Each text is read in `;` parts. A part is remote when it has a remote
 * word, and names the whole world when it has a worldwide word but no
 * country or region. Its places are split on `,` `/` `|` `(` `)`, with
 * remote and filler words (office, based, hybrid, in, only) dropped, and
 * looked up as a region ("EMEA", "LATAM", "Europe"), a country ("United
 * States", "USA", "UK") or one of the {@link LOCAL_PLACES}; a place that
 * names none is split on `-` and each piece looked up. A two-letter place
 * only counts as "US" or "UK" (see {@link TWO_LETTER_COUNTRIES}).
 * "Georgia" is the country only as {@link georgiaIsCountry} reads it
 * ("Tbilisi, Georgia"), not the US state ("Atlanta, Georgia, USA") nor
 * after a city ("Atlanta, Georgia").
 */
export function readAtsLocation(
  texts: readonly unknown[],
  codes: readonly unknown[] = [],
): AtsLocation {
  const found = new Set<string>();
  const named = new Map<string, string>();
  let remote = false;
  let worldwide = false;
  let regionNamed = false;

  const addPlace = (word: string, placeCodes: readonly string[]): void => {
    if (placeCodes.every((code) => found.has(code))) {
      return;
    }
    placeCodes.forEach((code) => found.add(code));
    regionNamed ||= placeCodes.length > 1;
    named.set(word.toLowerCase(), word);
  };

  for (const text of texts) {
    if (typeof text !== 'string') {
      continue;
    }
    for (const part of text.split(';')) {
      remote ||= REMOTE_WORD.test(part);
      const places = placesOf(part, text);
      worldwide ||= places.length === 0 && WORLDWIDE_WORDS.test(part);
      places.forEach(([word, placeCodes]) => addPlace(word, placeCodes));
    }
  }
  for (const code of codes) {
    const upper = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (isCountryCode(upper)) {
      addPlace(countryName(upper), [upper]);
    }
  }

  return {
    remote,
    worldwide,
    codes: [...found].sort(),
    named: [...named.values()],
    regionNamed,
  };
}

/**
 * Who may apply to a remote job, from its location: worldwide when a text
 * names the whole world; restricted to the codes when there are any (the
 * location line names the regions as written when one was named, else the
 * countries); unknown otherwise.
 */
export function atsRemoteReach(location: AtsLocation): AtsRemoteReach {
  if (location.worldwide) {
    return {
      remoteScope: 'worldwide',
      locationRestrictions: [],
      location: remoteLocationText('worldwide', []),
    };
  }
  if (location.codes.length === 0) {
    return {
      remoteScope: 'unknown',
      locationRestrictions: [],
      location: remoteLocationText('unknown', []),
    };
  }
  return {
    remoteScope: 'restricted',
    locationRestrictions: location.codes,
    location: remoteLocationText(
      'restricted',
      location.codes,
      location.regionNamed ? location.named : [],
    ),
  };
}

/**
 * The country of an on-site or hybrid job: the one code its location
 * names; undefined for none or several.
 */
export function atsSingleCountry(location: AtsLocation): string | undefined {
  return location.codes.length === 1 ? location.codes[0] : undefined;
}

/**
 * The places one `;` part of `text` names: each as written, with its
 * codes. "Georgia" counts as the country only as {@link georgiaIsCountry}
 * reads it: after a place, in its own part, so another part naming the
 * United States does not make it the state ("Tbilisi, Georgia; Austin,
 * TX, USA" names GE and US); alone in its part, in the whole text, as one
 * of a list of US places ("Remote, US; Georgia" names US only).
 */
function placesOf(part: string, text: string): [string, readonly string[]][] {
  const places: [string, readonly string[]][] = [];
  let previous: string | undefined;
  const keep = (place: string, codes: readonly string[] | null): void => {
    if (
      codes &&
      (!namesGeorgia(place) ||
        georgiaIsCountry(previous === undefined ? text : part, previous))
    ) {
      places.push([place, codes]);
    }
    if (place !== '') {
      previous = place;
    }
  };
  for (const piece of part.split(PLACE_SEPARATORS)) {
    const place = cleanPlace(piece);
    const codes = placeCodes(place);
    if (codes || !place.includes('-')) {
      keep(place, codes);
      continue;
    }
    for (const subpiece of place.split('-')) {
      const subplace = cleanPlace(subpiece);
      keep(subplace, placeCodes(subplace));
    }
  }
  return places;
}

/** `piece` without remote and filler words, outer punctuation and extra spaces. */
function cleanPlace(piece: string): string {
  return piece
    .replace(REMOTE_WORDS, ' ')
    .replace(FILLER_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .replace(OUTER_PUNCTUATION, '');
}

/** The codes of one place name; null when it names no known place. */
function placeCodes(place: string): readonly string[] | null {
  if (place === '') {
    return null;
  }
  const local = LOCAL_PLACES[normalizeCountryName(place)];
  if (local) {
    return local;
  }
  const region = regionCountryCodes(place);
  if (region) {
    return region;
  }
  if (
    /^[a-z]{2}$/i.test(place) &&
    !TWO_LETTER_COUNTRIES.has(place.toUpperCase())
  ) {
    return null;
  }
  const code = countryCodeFromName(place);
  return code ? [code] : null;
}
