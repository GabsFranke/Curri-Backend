import type { PrismaService } from '../../../database/prisma.service';
import type { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import {
  SALARY_SUGGESTIONS_USD,
  SalaryOptionsService,
  roundToSignificant,
} from './salary-options.service';

/** USD per unit of the currencies with a rate here. */
const RATES: Record<string, number> = {
  USD: 1,
  ARS: 1 / 1518.44,
  PLN: 1 / 3.9117,
  EUR: 1 / 0.8923,
};

describe('SalaryOptionsService', () => {
  let locations: unknown;
  let service: SalaryOptionsService;

  beforeEach(() => {
    locations = ['AR'];
    const prisma = {
      jobsUserSettings: {
        findUnique: jest.fn(() =>
          Promise.resolve(
            locations === undefined ? null : { draft_locations: locations },
          ),
        ),
      },
      currencyRate: {
        findMany: jest.fn(() =>
          Promise.resolve(
            Object.keys(RATES)
              .reverse()
              .map((code) => ({ code })),
          ),
        ),
      },
    };
    const rates = {
      usdPerUnitOf: (currency: string) => RATES[currency] ?? null,
    };
    service = new SalaryOptionsService(
      prisma as unknown as PrismaService,
      rates as unknown as ExchangeRatesService,
    );
  });

  it('suggests ARS per month for an Argentina Location, 2 significant figures', async () => {
    const options = await service.getOptions('auth0|u', { period: 'month' });

    expect(options).toEqual({
      defaultCurrency: 'ARS',
      currencies: ['USD', 'ARS', 'EUR', 'PLN'],
      // USD 20,000 a year at 1,518.44 per USD is ARS 2,530,733 a month.
      suggestions: [2_500_000, 4_400_000, 6_300_000, 10_000_000, 15_000_000],
    });
  });

  it('suggests in another currency per year', async () => {
    const options = await service.getOptions('auth0|u', { currency: 'PLN' });

    expect(options.suggestions).toEqual([
      78_000, 140_000, 200_000, 310_000, 470_000,
    ]);
  });

  it.each([
    ['no settings', undefined],
    ['no Location', []],
    ['a Location whose currency has no rate', ['JP']],
  ])('defaults to USD with %s', async (_label, value) => {
    locations = value;

    const options = await service.getOptions('auth0|u', {});

    expect(options.defaultCurrency).toBe('USD');
    expect(options.suggestions).toEqual([...SALARY_SUGGESTIONS_USD]);
  });

  it('reads the first draft Location only', async () => {
    locations = ['PL', 'AR'];

    await expect(service.getOptions('auth0|u', {})).resolves.toMatchObject({
      defaultCurrency: 'PLN',
    });
  });

  it('answers 400 UNKNOWN_CURRENCY for a currency with no rate', async () => {
    await expect(
      service.getOptions('auth0|u', { currency: 'JPY' }),
    ).rejects.toMatchObject({
      response: { code: 'UNKNOWN_CURRENCY', details: { currency: 'JPY' } },
    });
  });
});

describe('roundToSignificant', () => {
  it.each([
    [2_530_733.3, 2_500_000],
    [4_428_783, 4_400_000],
    [6_250_000, 6_300_000],
    [1_666.7, 1_700],
    [78_234, 78_000],
    [0.456, 0.46],
    [0, 0],
    [-5, 0],
    [Number.NaN, 0],
  ])('rounds %p to %p', (value, expected) => {
    expect(roundToSignificant(value)).toBe(expected);
  });
});
