import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import axios, { AxiosInstance } from 'axios';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { PROVIDER_USER_AGENT } from '../providers/http/provider-http-client';

/**
 * Exchange Rate API (open access, no key): units of each currency per 1 USD,
 * updated once a day. Its terms require crediting it ("Rates By Exchange
 * Rate API", linking to https://www.exchangerate-api.com) wherever the
 * rates are used, allow caching, and forbid passing the data on.
 *
 * @see https://www.exchangerate-api.com/docs/free
 */
export const EXCHANGE_RATES_DEFAULT_URL =
  'https://open.er-api.com/v6/latest/USD';

/** How often the stored rates are checked for a newer day. */
export const EXCHANGE_RATES_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** Stored rates older than this are refreshed at startup. */
export const EXCHANGE_RATES_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** Least time between two fetches (the API asks for at most one an hour). */
export const EXCHANGE_RATES_MIN_FETCH_GAP_MS = 60 * 60 * 1000;

/** Wait after a 429 (the API blocks for 20 minutes). */
export const EXCHANGE_RATES_RATE_LIMIT_WAIT_MS = 25 * 60 * 1000;

/** Request timeout of a fetch. */
const FETCH_TIMEOUT_MS = 15_000;

/** Largest value a Postgres `INTEGER` holds. */
const MAX_INT = 2_147_483_647;

/** A response of the API, read defensively. */
interface ExchangeRatesResponse {
  result?: unknown;
  time_last_update_utc?: unknown;
  time_next_update_utc?: unknown;
  time_eol_unix?: unknown;
  rates?: unknown;
}

/** The parts of a response this service keeps. */
interface ParsedRates {
  usdPerUnit: Map<string, number>;
  sourceUpdatedAt: Date | null;
  nextUpdateAt: Date | null;
  endOfLife: Date | null;
}

/**
 * Daily exchange rates, to compare salaries in one currency (annual USD).
 *
 * Keeps what one unit of each currency is worth in USD, in memory and in
 * `currency_rates`. On application bootstrap (in the background) it loads
 * the table and fetches when the stored rates are missing or older than
 * {@link EXCHANGE_RATES_MAX_AGE_MS}; then it checks every
 * {@link EXCHANGE_RATES_CHECK_INTERVAL_MS} and fetches only once the API's
 * `time_next_update_utc` has passed, never twice within
 * {@link EXCHANGE_RATES_MIN_FETCH_GAP_MS}, and not for
 * {@link EXCHANGE_RATES_RATE_LIMIT_WAIT_MS} after a 429. A failed fetch
 * keeps the old rates and logs a warning; an announced end of life
 * (`time_eol_unix`) is logged as a warning. After every successful fetch
 * one UPDATE recomputes `salary_min_usd` and `salary_max_usd` of every
 * posting with a salary ({@link recomputeUsdSalaries}).
 *
 * @remarks
 * Environment variables:
 * - `EXCHANGE_RATES_URL`: the endpoint (default
 *   {@link EXCHANGE_RATES_DEFAULT_URL})
 * - `EXCHANGE_RATES_DISABLED`: `true` turns fetching off (as does
 *   `NODE_ENV=test`); conversions then use whatever the table holds once
 *   loaded, or USD only
 */
@Injectable()
export class ExchangeRatesService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  /** USD per unit, by ISO 4217 code; USD is always 1. */
  private usdPerUnit = new Map<string, number>([['USD', 1]]);
  /** When the rates in memory were fetched; null before any. */
  private fetchedAt: Date | null = null;
  /** The API's next update; no fetch before it. */
  private nextUpdateAt: Date | null = null;
  /** Epoch ms of the last fetch attempt. */
  private lastAttemptAt = Number.NEGATIVE_INFINITY;
  /** Epoch ms until which no fetch is made (after a 429). */
  private blockedUntil = 0;
  private timer?: NodeJS.Timeout;
  private readonly url: string;
  private readonly http: AxiosInstance;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {
    this.url =
      process.env.EXCHANGE_RATES_URL?.trim() || EXCHANGE_RATES_DEFAULT_URL;
    this.http = axios.create({
      timeout: FETCH_TIMEOUT_MS,
      headers: {
        'User-Agent': PROVIDER_USER_AGENT,
        Accept: 'application/json',
      },
    });
  }

  onApplicationBootstrap(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.EXCHANGE_RATES_DISABLED === 'true'
    ) {
      return;
    }
    void this.start();
    this.timer = setInterval(
      () => void this.checkForUpdate(),
      EXCHANGE_RATES_CHECK_INTERVAL_MS,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Annual `amount` in `currency` as rounded annual USD; null when either
   * is missing, the currency has no rate, or the result does not fit an
   * integer column. USD amounts are returned as they are.
   */
  toUsd(
    amount: number | null | undefined,
    currency: string | null | undefined,
  ): number | null {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) {
      return null;
    }
    const code = currency?.trim().toUpperCase();
    const rate = code ? this.usdPerUnit.get(code) : undefined;
    if (rate === undefined) {
      return null;
    }
    const usd = code === 'USD' ? Math.round(amount) : Math.round(amount * rate);
    return Math.abs(usd) <= MAX_INT ? usd : null;
  }

  /** Number of currencies with a rate (USD included). */
  get currencyCount(): number {
    return this.usdPerUnit.size;
  }

  /**
   * Loads the stored rates, then fetches when they are missing or older
   * than {@link EXCHANGE_RATES_MAX_AGE_MS}. Never throws.
   */
  async start(now: number = Date.now()): Promise<void> {
    try {
      await this.loadStored();
    } catch (error) {
      this.logger.warn(
        `Could not load the stored exchange rates: ${describe(error)}`,
      );
    }
    if (
      !this.fetchedAt ||
      now - this.fetchedAt.getTime() >= EXCHANGE_RATES_MAX_AGE_MS
    ) {
      await this.refresh(now);
    }
  }

  /**
   * The periodic check: fetches once the API's announced next update has
   * passed (or when it is unknown), within the limits of {@link refresh}.
   *
   * @returns whether new rates were stored
   */
  async checkForUpdate(now: number = Date.now()): Promise<boolean> {
    if (this.nextUpdateAt && now < this.nextUpdateAt.getTime()) {
      return false;
    }
    return this.refresh(now);
  }

  /**
   * Fetches the rates, stores them and recomputes the USD salaries, unless
   * a fetch was attempted within {@link EXCHANGE_RATES_MIN_FETCH_GAP_MS} or
   * a 429 asked to wait. A failure keeps the old rates and logs a warning.
   * Never throws.
   *
   * @returns whether new rates were stored
   */
  async refresh(now: number = Date.now()): Promise<boolean> {
    if (
      now < this.blockedUntil ||
      now - this.lastAttemptAt < EXCHANGE_RATES_MIN_FETCH_GAP_MS
    ) {
      return false;
    }
    this.lastAttemptAt = now;

    let body: unknown;
    try {
      body = (await this.http.get<unknown>(this.url)).data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 429) {
        this.blockedUntil = now + EXCHANGE_RATES_RATE_LIMIT_WAIT_MS;
        this.logger.warn(
          `Exchange rate API rate limit (HTTP 429): no fetch for ${EXCHANGE_RATES_RATE_LIMIT_WAIT_MS / 60_000} minutes; keeping the old rates`,
        );
      } else {
        this.logger.warn(
          `Exchange rate fetch failed (${describe(error)}); keeping the old rates`,
        );
      }
      return false;
    }

    const parsed = parseRates(body);
    if (!parsed) {
      this.logger.warn(
        'Exchange rate API returned an unexpected response; keeping the old rates',
      );
      return false;
    }
    if (parsed.endOfLife) {
      this.logger.warn(
        `The exchange rate endpoint ${this.url} reaches its end of life on ${parsed.endOfLife.toISOString()}; move to its successor`,
      );
    }

    const fetchedAt = new Date(now);
    try {
      await this.store(parsed, fetchedAt);
    } catch (error) {
      this.logger.warn(
        `Could not store the exchange rates (${describe(error)}); keeping the old rates`,
      );
      return false;
    }
    this.usdPerUnit = parsed.usdPerUnit;
    this.fetchedAt = fetchedAt;
    this.nextUpdateAt = parsed.nextUpdateAt;

    let recomputed: number | null = null;
    try {
      recomputed = await this.recomputeUsdSalaries();
    } catch (error) {
      this.logger.warn(
        `Could not recompute the USD salaries: ${describe(error)}`,
      );
    }
    this.logger.log(
      `Exchange rates refreshed: ${parsed.usdPerUnit.size} currencies (updated ${parsed.sourceUpdatedAt?.toISOString() ?? 'at an unknown time'})${recomputed === null ? '' : `, ${recomputed} postings recomputed`}`,
    );
    return true;
  }

  /**
   * Sets `salary_min_usd` and `salary_max_usd` of every posting with a
   * salary in a currency of `currency_rates`, from the stored rates, in one
   * UPDATE (rounded; a value that does not fit an integer becomes null).
   * Postings in an unknown currency or without one are left as they are
   * (null, as upserts store them).
   *
   * @returns how many postings were updated
   */
  async recomputeUsdSalaries(): Promise<number> {
    return this.prisma.$executeRaw`
      UPDATE "user_content"."job_postings" AS p
      SET salary_min_usd = CASE
            WHEN p.salary_min IS NULL THEN NULL
            WHEN abs(round((p.salary_min * r.usd_per_unit)::numeric)) <= 2147483647
              THEN round((p.salary_min * r.usd_per_unit)::numeric)::int
          END,
          salary_max_usd = CASE
            WHEN p.salary_max IS NULL THEN NULL
            WHEN abs(round((p.salary_max * r.usd_per_unit)::numeric)) <= 2147483647
              THEN round((p.salary_max * r.usd_per_unit)::numeric)::int
          END
      FROM "user_content"."currency_rates" AS r
      WHERE r.code = upper(btrim(p.salary_currency))
        AND (p.salary_min IS NOT NULL OR p.salary_max IS NOT NULL)
    `;
  }

  /** Loads `currency_rates` into memory (USD stays 1). */
  private async loadStored(): Promise<void> {
    const rows = await this.prisma.currencyRate.findMany();
    if (rows.length === 0) {
      return;
    }
    const rates = new Map<string, number>([['USD', 1]]);
    let fetchedAt: Date | null = null;
    let sourceUpdatedAt: Date | null = null;
    for (const row of rows) {
      if (Number.isFinite(row.usd_per_unit) && row.usd_per_unit > 0) {
        rates.set(row.code, row.code === 'USD' ? 1 : row.usd_per_unit);
      }
      if (!fetchedAt || row.fetched_at > fetchedAt) {
        fetchedAt = row.fetched_at;
      }
      if (
        row.source_updated_at &&
        (!sourceUpdatedAt || row.source_updated_at > sourceUpdatedAt)
      ) {
        sourceUpdatedAt = row.source_updated_at;
      }
    }
    this.usdPerUnit = rates;
    this.fetchedAt = fetchedAt;
    // The API updates once a day; the announced time is not stored.
    this.nextUpdateAt = sourceUpdatedAt
      ? new Date(sourceUpdatedAt.getTime() + EXCHANGE_RATES_MAX_AGE_MS)
      : null;
  }

  /** Upserts every rate of `parsed` into `currency_rates` in one statement. */
  private async store(parsed: ParsedRates, fetchedAt: Date): Promise<void> {
    const codes = [...parsed.usdPerUnit.keys()];
    const values = codes.map((code) => parsed.usdPerUnit.get(code) as number);
    await this.prisma.$executeRaw`
      INSERT INTO "user_content"."currency_rates"
        (code, usd_per_unit, source_updated_at, fetched_at)
      SELECT rate.code, rate.usd_per_unit, ${parsed.sourceUpdatedAt}::timestamptz, ${fetchedAt}::timestamptz
      FROM unnest(${codes}::text[], ${values}::float8[]) AS rate(code, usd_per_unit)
      ON CONFLICT (code) DO UPDATE
      SET usd_per_unit = EXCLUDED.usd_per_unit,
          source_updated_at = EXCLUDED.source_updated_at,
          fetched_at = EXCLUDED.fetched_at
    `;
  }
}

/**
 * The rates of a successful response as USD per unit (the API gives units
 * per USD), keeping only uppercase three-letter codes with a positive
 * finite rate; null when the response is not a success or has no rates.
 */
export function parseRates(body: unknown): ParsedRates | null {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const response = body as ExchangeRatesResponse;
  if (response.result !== 'success') {
    return null;
  }
  const rates = response.rates;
  if (!rates || typeof rates !== 'object') {
    return null;
  }
  const usdPerUnit = new Map<string, number>();
  for (const [code, perUsd] of Object.entries(
    rates as Record<string, unknown>,
  )) {
    if (
      /^[A-Z]{3}$/.test(code) &&
      typeof perUsd === 'number' &&
      Number.isFinite(perUsd) &&
      perUsd > 0
    ) {
      usdPerUnit.set(code, 1 / perUsd);
    }
  }
  if (usdPerUnit.size === 0) {
    return null;
  }
  usdPerUnit.set('USD', 1);
  const eol = response.time_eol_unix;
  return {
    usdPerUnit,
    sourceUpdatedAt: dateOf(response.time_last_update_utc),
    nextUpdateAt: dateOf(response.time_next_update_utc),
    endOfLife:
      typeof eol === 'number' && Number.isFinite(eol) && eol > 0
        ? new Date(eol * 1000)
        : null,
  };
}

/** A date from an HTTP-date string, or null. */
function dateOf(value: unknown): Date | null {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function describe(error: unknown): string {
  if (axios.isAxiosError(error)) {
    return error.response?.status !== undefined
      ? `HTTP ${error.response.status}`
      : (error.code ?? error.message);
  }
  return error instanceof Error ? error.message : String(error);
}
