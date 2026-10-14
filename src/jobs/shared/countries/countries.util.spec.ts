import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ISO_COUNTRY_CODES,
  countryCodeFromName,
  countryName,
  isCountryCode,
  normalizeCountryName,
  searchCountryName,
} from './countries.util';

/** Every distinct `locationRestrictions` name seen in real Himalayas responses. */
const HIMALAYAS_COUNTRY_NAMES = JSON.parse(
  readFileSync(
    join(__dirname, 'fixtures', 'himalayas-country-names.json'),
    'utf8',
  ),
) as string[];

describe('countries util', () => {
  it('lists 249 assigned codes plus XK, uppercase and unique', () => {
    expect(ISO_COUNTRY_CODES).toHaveLength(250);
    expect(new Set(ISO_COUNTRY_CODES).size).toBe(250);
    expect(ISO_COUNTRY_CODES.every((code) => /^[A-Z]{2}$/.test(code))).toBe(
      true,
    );
  });

  it('accepts uppercase assigned codes only', () => {
    expect(isCountryCode('AR')).toBe(true);
    expect(isCountryCode('XK')).toBe(true);
    expect(isCountryCode('ar')).toBe(false);
    expect(isCountryCode('ZZ')).toBe(false);
    expect(isCountryCode('UK')).toBe(false);
    expect(isCountryCode(undefined)).toBe(false);
  });

  it('maps every country name seen in Himalayas responses to a code', () => {
    expect(HIMALAYAS_COUNTRY_NAMES).toHaveLength(196);
    const unmapped = HIMALAYAS_COUNTRY_NAMES.filter(
      (name) => countryCodeFromName(name) === null,
    );
    expect(unmapped).toEqual([]);
    const codes = HIMALAYAS_COUNTRY_NAMES.map(countryCodeFromName);
    expect(codes.every(isCountryCode)).toBe(true);
    // Distinct names are distinct countries.
    expect(new Set(codes).size).toBe(HIMALAYAS_COUNTRY_NAMES.length);
  });

  it.each([
    ['Argentina', 'AR'],
    ['United States', 'US'],
    ['United Kingdom', 'GB'],
    ['Congo', 'CG'],
    ['Congo, The Democratic Republic of the', 'CD'],
    ['Korea, Republic of', 'KR'],
    ["Korea, Democratic People's Republic of", 'KP'],
    ['Iran, Islamic Republic of', 'IR'],
    ['Viet Nam', 'VN'],
    ['Russian Federation', 'RU'],
    ['Moldova, Republic of', 'MD'],
    ['Tanzania, United Republic of', 'TZ'],
    ['Venezuela, Bolivarian Republic of', 'VE'],
    ['Taiwan, Province of China', 'TW'],
    ["Lao People's Democratic Republic", 'LA'],
    ['Syrian Arab Republic', 'SY'],
    ['Micronesia, Federated States of', 'FM'],
    ['Palestine, State of', 'PS'],
    ['Holy See (Vatican City State)', 'VA'],
    ['Virgin Islands, British', 'VG'],
    ['Virgin Islands, U.S.', 'VI'],
    ['Saint Martin (French part)', 'MF'],
    ['Sint Maarten (Dutch part)', 'SX'],
    ['Falkland Islands (Malvinas)', 'FK'],
    ['Brunei Darussalam', 'BN'],
    ['Bonaire, Sint Eustatius and Saba', 'BQ'],
    ['Turkey', 'TR'],
    ['Türkiye', 'TR'],
    ['Czech Republic', 'CZ'],
    ['Czechia', 'CZ'],
    ['Macedonia', 'MK'],
    ['North Macedonia', 'MK'],
    ["Côte d'Ivoire", 'CI'],
    ['Côte d’Ivoire', 'CI'],
    ['Saint Kitts and Nevis', 'KN'],
    ['St. Kitts & Nevis', 'KN'],
    ['Saint Vincent and the Grenadines', 'VC'],
    ['Åland Islands', 'AX'],
    ['Curaçao', 'CW'],
    ['Kosovo', 'XK'],
    ['UAE', 'AE'],
    ['UK', 'GB'],
    ['USA', 'US'],
  ])('maps %s to %s', (name, code) => {
    expect(countryCodeFromName(name)).toBe(code);
  });

  it('ignores case, spacing and diacritics', () => {
    expect(countryCodeFromName('  united   STATES ')).toBe('US');
    expect(countryCodeFromName('cote divoire')).toBe('CI');
    expect(countryCodeFromName('REUNION')).toBe('RE');
  });

  it('reads a two-letter code given as is', () => {
    expect(countryCodeFromName('ar')).toBe('AR');
    expect(countryCodeFromName('BR')).toBe('BR');
    expect(countryCodeFromName('ZZ')).toBeNull();
  });

  it('returns null for unknown or blank names', () => {
    expect(countryCodeFromName('Atlantis')).toBeNull();
    expect(countryCodeFromName('Europe')).toBeNull();
    expect(countryCodeFromName('')).toBeNull();
    expect(countryCodeFromName('   ')).toBeNull();
  });

  it('normalizes names for comparison', () => {
    expect(normalizeCountryName('St. Kitts & Nevis')).toBe(
      'saint kitts and nevis',
    );
    expect(normalizeCountryName('The Bahamas')).toBe('bahamas');
    expect(normalizeCountryName('São Tomé & Príncipe')).toBe(
      'sao tome and principe',
    );
  });

  it('names a code in English, falling back to the code', () => {
    expect(countryName('AR')).toBe('Argentina');
    expect(countryName('BR')).toBe('Brazil');
    expect(countryName('not a code')).toBe('not a code');
  });

  describe('searchCountryName', () => {
    it.each([
      ['AG', 'Antigua and Barbuda'],
      ['BA', 'Bosnia and Herzegovina'],
      ['CG', 'Republic of the Congo'],
      ['CD', 'Democratic Republic of the Congo'],
      ['CI', "Cote d'Ivoire"],
      ['CW', 'Curacao'],
      ['HK', 'Hong Kong'],
      ['MO', 'Macau'],
      ['MM', 'Myanmar'],
      ['RE', 'Reunion'],
      ['KN', 'Saint Kitts and Nevis'],
      ['VC', 'Saint Vincent and the Grenadines'],
      ['ST', 'Sao Tome and Principe'],
      ['TT', 'Trinidad and Tobago'],
      ['TR', 'Turkey'],
      ['TC', 'Turks and Caicos Islands'],
      ['AX', 'Aland Islands'],
      ['BL', 'Saint Barthelemy'],
      ['PM', 'Saint Pierre and Miquelon'],
      ['WF', 'Wallis and Futuna'],
      ['PS', 'Palestine'],
      ['TL', 'Timor-Leste'],
      ['AR', 'Argentina'],
      ['US', 'United States'],
    ])('names %s "%s"', (code, name) => {
      expect(searchCountryName(code)).toBe(name);
    });
  });
});
