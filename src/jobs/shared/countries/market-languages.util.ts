import { isCountryCode } from './countries.util';

/**
 * Job-market languages of the countries whose market language differs from
 * the main language CLDR gives (`Intl.Locale('und', { region })`, which
 * says hi for India, de for Switzerland, nl for Belgium, ak for Ghana):
 * English markets search in English only, multilingual ones in each of
 * their languages. Countries CLDR already gives English (JM, TT, BW, ZM,
 * MW, FJ, ...) need no entry.
 */
export const MARKET_LANGUAGE_OVERRIDES: Readonly<
  Record<string, readonly string[]>
> = {
  AE: ['en'],
  AU: ['en'],
  BE: ['nl', 'fr'],
  BH: ['en'],
  CA: ['en', 'fr'],
  CH: ['de', 'fr'],
  GB: ['en'],
  GH: ['en'],
  HK: ['en'],
  IE: ['en'],
  IN: ['en'],
  KE: ['en'],
  KW: ['en'],
  LK: ['en'],
  LS: ['en'],
  LU: ['fr', 'de'],
  MT: ['en'],
  MU: ['en'],
  MY: ['en'],
  NA: ['en'],
  NG: ['en'],
  NZ: ['en'],
  OM: ['en'],
  PG: ['en'],
  PH: ['en'],
  PK: ['en'],
  QA: ['en'],
  RW: ['en'],
  SA: ['en'],
  SG: ['en'],
  SS: ['en'],
  TZ: ['en'],
  UG: ['en'],
  US: ['en'],
  ZA: ['en'],
  ZW: ['en'],
};

/**
 * The languages jobs are searched in for a Location country: the override
 * ({@link MARKET_LANGUAGE_OVERRIDES}), else the country's main language
 * from CLDR (AR es, DE de, JP ja, BR pt); English for an invalid code or
 * an unknown country.
 */
export function marketLanguages(country: string): string[] {
  const code = typeof country === 'string' ? country.trim().toUpperCase() : '';
  if (!isCountryCode(code)) {
    return ['en'];
  }
  const override = MARKET_LANGUAGE_OVERRIDES[code];
  if (override) {
    return [...override];
  }
  try {
    const language = new Intl.Locale('und', { region: code }).maximize()
      .language;
    return language && language !== 'und' ? [language] : ['en'];
  } catch {
    return ['en'];
  }
}

/** The market languages of several Locations, each once, in order. */
export function locationLanguages(countries: readonly string[]): string[] {
  return [...new Set(countries.flatMap((country) => marketLanguages(country)))];
}

/** The English name of a language code ("de" German), else the code. */
export function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code;
  } catch {
    return code;
  }
}
