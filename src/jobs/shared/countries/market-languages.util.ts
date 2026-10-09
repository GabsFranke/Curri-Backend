import { isCountryCode } from './countries.util';

/**
 * Job-market languages of the countries whose market language differs from
 * the main language CLDR gives (`Intl.Locale('und', { region })`, which
 * says hi for India, de for Switzerland, nl for Belgium): English markets
 * search in English only, multilingual ones in each of their languages.
 */
export const MARKET_LANGUAGE_OVERRIDES: Readonly<
  Record<string, readonly string[]>
> = {
  AE: ['en'],
  AU: ['en'],
  BE: ['nl', 'fr'],
  CA: ['en', 'fr'],
  CH: ['de', 'fr'],
  GB: ['en'],
  HK: ['en'],
  IE: ['en'],
  IN: ['en'],
  KE: ['en'],
  KW: ['en'],
  LU: ['fr', 'de'],
  MY: ['en'],
  NG: ['en'],
  NZ: ['en'],
  OM: ['en'],
  PH: ['en'],
  PK: ['en'],
  QA: ['en'],
  SA: ['en'],
  SG: ['en'],
  US: ['en'],
  ZA: ['en'],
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
