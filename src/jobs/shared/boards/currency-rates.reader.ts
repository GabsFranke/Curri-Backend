import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { type UsdConversion, usdConverter } from '../currency/usd-converter';

/**
 * The exchange rates the board index job converts salaries with: the
 * stored `currency_rates`, read once per site pass. It reads only the
 * table, so the job module needs no `ExchangeRatesService` (whose
 * bootstrap starts timers and fetches the rates over HTTP).
 */
@Injectable()
export class CurrencyRatesReader {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The stored rates as a conversion ({@link usdConverter}), with the rule
   * `ExchangeRatesService` loads them by: a rate that is not a positive
   * number is skipped, and USD is always 1. With no rate stored, only USD
   * amounts convert.
   */
  async load(): Promise<UsdConversion> {
    const rows = await this.prisma.currencyRate.findMany({
      select: { code: true, usd_per_unit: true },
    });
    const usdPerUnit = new Map<string, number>([['USD', 1]]);
    for (const row of rows) {
      if (
        row.code !== 'USD' &&
        Number.isFinite(row.usd_per_unit) &&
        row.usd_per_unit > 0
      ) {
        usdPerUnit.set(row.code, row.usd_per_unit);
      }
    }
    return usdConverter(usdPerUnit);
  }
}
