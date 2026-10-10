import {
  MARKET_LANGUAGE_OVERRIDES,
  languageName,
  locationLanguages,
  marketLanguages,
} from './market-languages.util';

describe('marketLanguages', () => {
  it.each([
    ['AR', ['es']],
    ['DE', ['de']],
    ['FR', ['fr']],
    ['JP', ['ja']],
    ['BR', ['pt']],
    ['PL', ['pl']],
    ['ar', ['es']],
  ])('reads the main language of %s from CLDR', (country, languages) => {
    expect(marketLanguages(country)).toEqual(languages);
  });

  it.each([
    ['IN', ['en']],
    ['PK', ['en']],
    ['PH', ['en']],
    ['SG', ['en']],
    ['NG', ['en']],
    ['ZA', ['en']],
    ['AE', ['en']],
    ['HK', ['en']],
    ['US', ['en']],
    ['GB', ['en']],
    ['BE', ['nl', 'fr']],
    ['CH', ['de', 'fr']],
    ['CA', ['en', 'fr']],
    ['LU', ['fr', 'de']],
    ['GH', ['en']],
    ['UG', ['en']],
    ['TZ', ['en']],
    ['ZW', ['en']],
    ['MT', ['en']],
    ['NA', ['en']],
    ['LK', ['en']],
    ['RW', ['en']],
    ['BH', ['en']],
    ['PG', ['en']],
  ])('uses the job-market override of %s', (country, languages) => {
    expect(marketLanguages(country)).toEqual(languages);
  });

  it('overrides only where CLDR gives another language than the market', () => {
    expect(new Intl.Locale('und', { region: 'IN' }).maximize().language).toBe(
      'hi',
    );
    expect(Object.keys(MARKET_LANGUAGE_OVERRIDES)).toHaveLength(36);
  });

  it.each(['JM', 'TT', 'BW', 'ZM', 'MW', 'FJ', 'KE', 'SL', 'GM'])(
    'reads English for the English market %s',
    (country) => {
      expect(marketLanguages(country)).toEqual(['en']);
    },
  );

  it.each(['', 'ZZ', 'Argentina', '42'])(
    'falls back to English for %p',
    (country) => {
      expect(marketLanguages(country)).toEqual(['en']);
    },
  );
});

describe('locationLanguages and languageName', () => {
  it('lists the languages of several Locations once, in order', () => {
    expect(locationLanguages(['AR', 'ES', 'CH', 'US', 'FR'])).toEqual([
      'es',
      'de',
      'fr',
      'en',
    ]);
    expect(locationLanguages([])).toEqual([]);
  });

  it('names a language in English', () => {
    expect(languageName('de')).toBe('German');
    expect(languageName('nb')).toBe('Norwegian Bokmål');
  });
});
