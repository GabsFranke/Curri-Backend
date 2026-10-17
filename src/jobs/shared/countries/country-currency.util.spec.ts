import { ISO_COUNTRY_CODES } from './countries.util';
import { COUNTRY_CURRENCIES, currencyOfCountry } from './country-currency.util';

describe('country currencies', () => {
  it('cover every ISO country code with an ISO 4217 code', () => {
    for (const code of ISO_COUNTRY_CODES) {
      expect(COUNTRY_CURRENCIES[code]).toMatch(/^[A-Z]{3}$/);
    }
    expect(Object.keys(COUNTRY_CURRENCIES).sort()).toEqual(
      [...ISO_COUNTRY_CODES].sort(),
    );
  });

  it.each([
    ['AR', 'ARS'],
    ['BR', 'BRL'],
    ['DE', 'EUR'],
    ['PL', 'PLN'],
    ['US', 'USD'],
    ['GB', 'GBP'],
    ['JP', 'JPY'],
    ['IN', 'INR'],
    ['EC', 'USD'],
    // Panama: the balboa is pegged 1:1 and job ads quote USD.
    ['PA', 'USD'],
    ['BG', 'EUR'],
    ['XK', 'EUR'],
    ['ar', 'ARS'],
  ])('%s pays in %s', (country, currency) => {
    expect(currencyOfCountry(country)).toBe(currency);
  });

  it.each(['', 'ZZ', 'Argentina'])('knows no currency for %p', (country) => {
    expect(currencyOfCountry(country)).toBeNull();
  });
});
