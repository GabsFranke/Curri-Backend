import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import {
  SALARY_SUGGESTIONS_USD,
  SalaryOptionsService,
  roundToSignificant,
} from './salary-options.service';

/** USD per unit of the currencies with a stored rate here. */
const RATES: Record<string, number> = {
  USD: 1,
  ARS: 1 / 1518.44,
  PLN: 1 / 3.9117,
  EUR: 1 / 0.8923,
  JPY: 1 / 147.62,
  KRW: 1 / 1389.5,
  VND: 1 / 26_310,
  IRR: 1 / 42_105,
  KWD: 1 / 0.3057,
};

describe('SalaryOptionsService', () => {
  let locations: unknown;
  let rates: ExchangeRatesService;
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
      // The stored rates, read by the real service on its first load.
      currencyRate: {
        findMany: jest.fn(() =>
          Promise.resolve(
            Object.entries(RATES)
              .reverse()
              .map(([code, usdPerUnit]) => ({
                code,
                usd_per_unit: usdPerUnit,
                source_updated_at: null,
                fetched_at: new Date('2026-10-09T00:05:00Z'),
              })),
          ),
        ),
      },
    };
    rates = new ExchangeRatesService(
      prisma as unknown as PrismaService,
      { log: jest.fn(), warn: jest.fn() } as unknown as LoggerService,
    );
    service = new SalaryOptionsService(
      prisma as unknown as PrismaService,
      rates,
    );
  });

  it('suggests ARS per month for an Argentina Location, 2 significant figures', async () => {
    // Right after startup: the stored rates are not loaded yet.
    expect(rates.currencyCount).toBe(1);

    const options = await service.getOptions('auth0|u', { period: 'month' });

    // The default, the codes and the suggestions all come from the loaded
    // rates, not USD alone.
    expect(options).toEqual({
      defaultCurrency: 'ARS',
      currencies: [
        'USD',
        'ARS',
        'EUR',
        'IRR',
        'JPY',
        'KRW',
        'KWD',
        'PLN',
        'VND',
      ],
      // USD 20,000 a year at 1,518.44 per USD is ARS 2,530,733 a month.
      suggestions: [2_500_000, 4_400_000, 6_300_000, 10_000_000, 15_000_000],
    });
  });

  it.each([
    // 147.62 per USD: USD 20,000 a year is JPY 246,033 a month.
    ['JPY', [250_000, 430_000, 620_000, 980_000, 1_500_000]],
    ['KRW', [2_300_000, 4_100_000, 5_800_000, 9_300_000, 14_000_000]],
    ['VND', [44_000_000, 77_000_000, 110_000_000, 180_000_000, 260_000_000]],
    ['IRR', [70_000_000, 120_000_000, 180_000_000, 280_000_000, 420_000_000]],
    // 0.3057 per USD: USD 20,000 a year is KWD 509.5 a month.
    ['KWD', [510, 890, 1_300, 2_000, 3_100]],
  ])('suggests %s per month', async (currency, suggestions) => {
    const options = await service.getOptions('auth0|u', {
      currency,
      period: 'month',
    });

    expect(options.suggestions).toEqual(suggestions);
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
    ['a Location whose currency has no rate', ['CH']],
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

  describe('optionsFor (a Location given by the caller, no settings read)', () => {
    it('defaults to the currency of the Location given', async () => {
      await expect(
        service.optionsFor('PL', { period: 'month' }),
      ).resolves.toMatchObject({
        defaultCurrency: 'PLN',
        // 3.9117 per USD: USD 20,000 a year is PLN 6,519.5 a month.
        suggestions: [6_500, 11_000, 16_000, 26_000, 39_000],
      });
    });

    it('defaults to USD without a Location, and reads no settings', async () => {
      locations = ['AR'];

      await expect(service.optionsFor(undefined, {})).resolves.toMatchObject({
        defaultCurrency: 'USD',
        suggestions: [...SALARY_SUGGESTIONS_USD],
      });
    });
  });

  it('answers 400 UNKNOWN_CURRENCY for a currency with no rate', async () => {
    await expect(
      service.getOptions('auth0|u', { currency: 'CHF' }),
    ).rejects.toMatchObject({
      response: { code: 'UNKNOWN_CURRENCY', details: { currency: 'CHF' } },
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
