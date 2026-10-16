import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service';
import { toCountryList } from '../../dto/job.mappers';
import { unknownCurrencyError } from '../../dto/jobs-http-errors';
import { currencyOfCountry } from '../../shared/countries/country-currency.util';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { MAX_SEARCH_LOCATIONS } from '../draft/dto/draft.dto';
import {
  SalaryOptionsQueryDto,
  SalaryOptionsResponseDto,
} from './dto/salary-options.dto';

/** Annual USD amounts the salary suggestions are equivalent to. */
export const SALARY_SUGGESTIONS_USD = [
  20_000, 35_000, 50_000, 80_000, 120_000,
] as const;

/**
 * `value` rounded to `digits` significant figures (2,530,733 to 2,500,000;
 * 1,666.7 to 1,700); 0 for a value that is not a positive number.
 */
export function roundToSignificant(value: number, digits = 2): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Number(value.toPrecision(digits));
}

/**
 * The options of the salary filter: the user's default currency, the
 * currencies with an exchange rate (codes only, never the rates), and
 * suggested minimums in a currency and period.
 */
@Injectable()
export class SalaryOptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rates: ExchangeRatesService,
  ) {}

  /**
   * `GET salary-options` of a user: {@link optionsFor} the first draft
   * Location.
   *
   * @throws 400 `UNKNOWN_CURRENCY` for a currency with no exchange rate
   */
  async getOptions(
    userId: string,
    query: SalaryOptionsQueryDto,
  ): Promise<SalaryOptionsResponseDto> {
    const [settings] = await Promise.all([
      this.prisma.jobsUserSettings.findUnique({
        where: { auth0_user_id: userId },
        select: { draft_locations: true },
      }),
      this.rates.ready(),
    ]);
    const [firstLocation] = toCountryList(
      settings?.draft_locations,
      MAX_SEARCH_LOCATIONS,
    );
    return this.optionsFor(firstLocation, query);
  }

  /**
   * The salary filter options for a Location. The default currency is the
   * one of `firstLocation` ({@link currencyOfCountry}), else USD (also when
   * that currency has no rate). Suggestions are
   * {@link SALARY_SUGGESTIONS_USD} in `query.currency` (default: the
   * default currency) per `query.period` (default year), each to 2
   * significant figures. The currencies, the default and the suggestions
   * all come from the rates in memory, once loaded
   * ({@link ExchangeRatesService.rateFor}).
   *
   * @throws 400 `UNKNOWN_CURRENCY` for a currency with no exchange rate
   */
  async optionsFor(
    firstLocation: string | undefined,
    query: SalaryOptionsQueryDto,
  ): Promise<SalaryOptionsResponseDto> {
    await this.rates.ready();
    const local = firstLocation ? currencyOfCountry(firstLocation) : null;
    const defaultCurrency =
      local && (await this.rates.rateFor(local)) !== null ? local : 'USD';

    const currency = query.currency ?? defaultCurrency;
    const usdPerUnit = await this.rates.rateFor(currency);
    if (usdPerUnit === null) {
      throw unknownCurrencyError(currency);
    }
    const perYear = query.period === 'month' ? 12 : 1;

    return {
      defaultCurrency,
      currencies: this.rates.currencyCodes(),
      suggestions: SALARY_SUGGESTIONS_USD.map((usd) =>
        roundToSignificant(usd / usdPerUnit / perYear),
      ),
    };
  }
}
