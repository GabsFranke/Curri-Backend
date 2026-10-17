/**
 * Every officially assigned ISO 3166-1 alpha-2 code, plus `XK` (Kosovo):
 * user-assigned in ISO 3166, but the code CLDR and job boards (Himalayas
 * among them) use for it.
 */
export const ISO_COUNTRY_CODES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH ' +
  'BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL ' +
  'CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET ' +
  'FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU ' +
  'GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE ' +
  'KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC ' +
  'MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC ' +
  'NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT ' +
  'PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR ' +
  'SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA ' +
  'UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW'
).split(' ');

const COUNTRY_CODES = new Set(ISO_COUNTRY_CODES);

/**
 * Country names that differ from the English CLDR name of their code even
 * after normalization: ISO 3166 short names ("Korea, Republic of"), former
 * names and common variants.
 */
const NAME_ALIASES: ReadonlyArray<[name: string, code: string]> = [
  ['Bolivia, Plurinational State of', 'BO'],
  ['Bonaire, Sint Eustatius and Saba', 'BQ'],
  ['Brunei Darussalam', 'BN'],
  ['Burma', 'MM'],
  ['Cabo Verde', 'CV'],
  ['Congo', 'CG'],
  ['Congo, Republic of the', 'CG'],
  ['Congo, The Democratic Republic of the', 'CD'],
  ['Democratic Republic of the Congo', 'CD'],
  ['Czech Republic', 'CZ'],
  ['Falkland Islands (Malvinas)', 'FK'],
  ['Great Britain', 'GB'],
  ['Heard Island and McDonald Islands', 'HM'],
  ['Holy See', 'VA'],
  ['Holy See (Vatican City State)', 'VA'],
  ['Hong Kong', 'HK'],
  ['Iran, Islamic Republic of', 'IR'],
  ['Ivory Coast', 'CI'],
  ["Korea, Democratic People's Republic of", 'KP'],
  ['Korea, Republic of', 'KR'],
  ["Lao People's Democratic Republic", 'LA'],
  ['Macao', 'MO'],
  ['Macau', 'MO'],
  ['Macedonia', 'MK'],
  ['Macedonia, the Former Yugoslav Republic of', 'MK'],
  ['Micronesia, Federated States of', 'FM'],
  ['Moldova, Republic of', 'MD'],
  ['Myanmar', 'MM'],
  ['Palestine', 'PS'],
  ['Palestine, State of', 'PS'],
  ['Pitcairn', 'PN'],
  ['Russian Federation', 'RU'],
  ['Saint Helena, Ascension and Tristan da Cunha', 'SH'],
  ['Saint Martin (French part)', 'MF'],
  ['Sint Maarten (Dutch part)', 'SX'],
  ['Swaziland', 'SZ'],
  ['Syrian Arab Republic', 'SY'],
  ['Taiwan, Province of China', 'TW'],
  ['Tanzania, United Republic of', 'TZ'],
  ['Turkey', 'TR'],
  ['Türkiye', 'TR'],
  ['UAE', 'AE'],
  ['UK', 'GB'],
  ['United States Minor Outlying Islands', 'UM'],
  ['United States of America', 'US'],
  ['USA', 'US'],
  ['Venezuela, Bolivarian Republic of', 'VE'],
  ['Viet Nam', 'VN'],
  ['Virgin Islands, British', 'VG'],
  ['Virgin Islands, U.S.', 'VI'],
];

let englishNames: Intl.DisplayNames | undefined;

/** English CLDR region names (built once). */
function displayNames(): Intl.DisplayNames {
  englishNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
  return englishNames;
}

let codesByName: Map<string, string> | undefined;

/**
 * Normalized name to code: the English CLDR name of every code, then the
 * aliases (built once). The first code to claim a name keeps it.
 */
function nameIndex(): Map<string, string> {
  if (codesByName) {
    return codesByName;
  }
  const index = new Map<string, string>();
  const add = (name: string | undefined, code: string): void => {
    const key = name ? normalizeCountryName(name) : '';
    if (key && !index.has(key)) {
      index.set(key, code);
    }
  };
  for (const code of ISO_COUNTRY_CODES) {
    add(displayNames().of(code), code);
  }
  for (const [name, code] of NAME_ALIASES) {
    add(name, code);
  }
  codesByName = index;
  return index;
}

/**
 * A country name as compared: diacritics removed, lowercased, `&` read as
 * "and", apostrophes dropped, every other run of punctuation or spaces one
 * space, the word "the" dropped and "st" read as "saint". So "Côte d'Ivoire"
 * equals "Côte d’Ivoire" and "Saint Kitts and Nevis" equals
 * "St. Kitts & Nevis".
 */
export function normalizeCountryName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\bthe\b/g, ' ')
    .replace(/\bst\b/g, 'saint')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Whether `code` is one of {@link ISO_COUNTRY_CODES} (uppercase only). */
export function isCountryCode(code: unknown): code is string {
  return typeof code === 'string' && COUNTRY_CODES.has(code);
}

/**
 * The ISO code of an English country name ("Argentina", "Korea, Republic
 * of", "Côte d'Ivoire"), or of a code given as is ("AR", any case); null
 * when it names no known country.
 */
export function countryCodeFromName(name: string): string | null {
  if (typeof name !== 'string') {
    return null;
  }
  const trimmed = name.trim();
  if (isCountryCode(trimmed.toUpperCase()) && trimmed.length === 2) {
    return trimmed.toUpperCase();
  }
  return nameIndex().get(normalizeCountryName(trimmed)) ?? null;
}

/** The English name of a country code; the code itself when unknown. */
export function countryName(code: string): string {
  try {
    return displayNames().of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * Plain names for the codes whose English CLDR name is unusual in a search
 * box ("St. Kitts & Nevis", "Congo - Kinshasa", "Hong Kong SAR China",
 * "Côte d’Ivoire"): words instead of "&" and dashes, no diacritics.
 */
const SEARCH_COUNTRY_NAMES: Readonly<Record<string, string>> = {
  AG: 'Antigua and Barbuda',
  AX: 'Aland Islands',
  BA: 'Bosnia and Herzegovina',
  BL: 'Saint Barthelemy',
  CD: 'Democratic Republic of the Congo',
  CG: 'Republic of the Congo',
  CI: "Cote d'Ivoire",
  CW: 'Curacao',
  HK: 'Hong Kong',
  KN: 'Saint Kitts and Nevis',
  MM: 'Myanmar',
  MO: 'Macau',
  PM: 'Saint Pierre and Miquelon',
  PS: 'Palestine',
  RE: 'Reunion',
  ST: 'Sao Tome and Principe',
  TC: 'Turks and Caicos Islands',
  TL: 'Timor-Leste',
  TR: 'Turkey',
  TT: 'Trinidad and Tobago',
  VC: 'Saint Vincent and the Grenadines',
  WF: 'Wallis and Futuna',
};

/**
 * The name of a country code as sent to a search API's location (SerpApi,
 * Workable): its English name ({@link countryName}), or a plainer one
 * where that name is unusual ("Saint Kitts and Nevis", not "St. Kitts &
 * Nevis").
 */
export function searchCountryName(code: string): string {
  return SEARCH_COUNTRY_NAMES[code] ?? countryName(code);
}
