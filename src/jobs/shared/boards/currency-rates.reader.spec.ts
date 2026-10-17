import type { PrismaService } from '../../../database/prisma.service';
import { CurrencyRatesReader } from './currency-rates.reader';

function build(rows: Array<{ code: string; usd_per_unit: number }>) {
  const findMany = jest.fn().mockResolvedValue(rows);
  const prisma = { currencyRate: { findMany } } as unknown as PrismaService;
  return { findMany, reader: new CurrencyRatesReader(prisma) };
}

describe('CurrencyRatesReader', () => {
  it('converts with the stored rates, read once per load', async () => {
    const { findMany, reader } = build([
      { code: 'EUR', usd_per_unit: 1.17 },
      { code: 'ARS', usd_per_unit: 0.000_658_6 },
    ]);

    const toUsd = await reader.load();

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      select: { code: true, usd_per_unit: true },
    });
    expect(toUsd(90_000, 'EUR')).toBe(105_300);
    expect(toUsd(24_000_000, ' ars ')).toBe(15_806);
    expect(toUsd(99_999.6, 'USD')).toBe(100_000);
    expect(toUsd(1000, 'ZZZ')).toBeNull();
    expect(toUsd(null, 'EUR')).toBeNull();
  });

  it('skips a rate that is not a positive number and keeps USD at 1', async () => {
    const { reader } = build([
      { code: 'USD', usd_per_unit: 0.5 },
      { code: 'XAF', usd_per_unit: 0 },
      { code: 'XOF', usd_per_unit: Number.NaN },
    ]);

    const toUsd = await reader.load();

    expect(toUsd(1000, 'USD')).toBe(1000);
    expect(toUsd(1000, 'XAF')).toBeNull();
    expect(toUsd(1000, 'XOF')).toBeNull();
  });

  it('converts only USD before any rate is stored', async () => {
    const { reader } = build([]);

    const toUsd = await reader.load();

    expect(toUsd(1000, 'USD')).toBe(1000);
    expect(toUsd(1000, 'EUR')).toBeNull();
  });
});
