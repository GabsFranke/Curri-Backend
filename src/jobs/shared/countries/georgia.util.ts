import { countryCodeFromName, normalizeCountryName } from './countries.util';
import { regionCountryCodes } from './regions';

/**
 * Cities of Georgia (the country) that come before its name in a location
 * ("Tbilisi, Georgia"), by normalized name.
 */
const GEORGIAN_CITIES: ReadonlySet<string> = new Set([
  'tbilisi',
  'batumi',
  'kutaisi',
  'rustavi',
  'zugdidi',
  'gori',
  'poti',
  'telavi',
]);

/** "United States" or "USA", any case. */
const UNITED_STATES_NAME = /\b(?:united states|usa)\b/i;

/** "US", "U.S." or "U.S.A." in capitals (not the word "us"). */
const UNITED_STATES_CODE = /(?:^|[^\p{L}])U\.?S\.?(?:A\.?)?(?=$|[^\p{L}])/u;

/** Whether a place of a location reads "Georgia" (in any case). */
export function namesGeorgia(place: string): boolean {
  return normalizeCountryName(place) === 'georgia';
}

/**
 * Whether "Georgia" in a location text names the country (GE) rather than
 * the US state, for the location readers of the job feeds:
 * - not when the same text also names the United States ("Atlanta,
 *   Georgia, USA", "Georgia, US"): it is the state, and adds no country;
 * - not when it follows a city and no other country is named before it
 *   ("Atlanta, Georgia"): it is ambiguous, and adds nothing;
 * - yes alone ("Georgia", "Remote - Georgia"), after a Georgian city
 *   ("Tbilisi, Georgia"), or after a country or region ("Armenia,
 *   Georgia").
 *
 * @param text - The location text that names "Georgia": the whole text,
 *   or, for a text read in `;` parts, the part that names it when a place
 *   comes before it there
 * @param previousPlace - The place right before "Georgia" in it, if any
 */
export function georgiaIsCountry(
  text: string,
  previousPlace?: string,
): boolean {
  if (UNITED_STATES_NAME.test(text) || UNITED_STATES_CODE.test(text)) {
    return false;
  }
  const previous = previousPlace?.trim() ?? '';
  return (
    previous === '' ||
    GEORGIAN_CITIES.has(normalizeCountryName(previous)) ||
    // A two-letter place before it is a state code, not a country.
    (previous.length > 2 && countryCodeFromName(previous) !== null) ||
    regionCountryCodes(previous) !== null
  );
}
