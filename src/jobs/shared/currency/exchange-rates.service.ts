import {
  Injectable,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import axios, { AxiosInstance } from 'axios';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  SALARY_MAX_PLAUSIBLE_USD,
  SALARY_MIN_PLAUSIBLE_USD,
} from '../postings/posting.constants';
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

/** What one recompute did ({@link ExchangeRatesService.recomputeUsdSalaries}). */
export interface UsdRecompute {
  /** Postings whose USD values changed. */
  changed: number;
  /** Postings left without USD values because a bound is implausible. */
  implausible: number;
}

/**
 * Largest move of a rate between two fetches (50%): a currency whose new
 * rate differs more keeps its stored rate until a later fetch confirms the
 * new one ({@link reconcileRates}), so one bad daily value does not reprice
 * every salary in it.
 */
export const MAX_RATE_MOVE = 0.5;

/** Largest gap between a pending rate and the fetched rate that confirms it (5%). */
export const PENDING_RATE_TOLERANCE = 0.05;

/** Least time from the first fetch of a pending rate to the one that confirms it (12 hours). */
export const PENDING_RATE_CONFIRM_MS = 12 * 60 * 60 * 1000;

/** Least time between two reloads made for a currency with no rate. */
const MISS_RELOAD_GAP_MS = 60_000;

/** A row of `currency_rates` as {@link reconcileRates} reads it. */
export interface StoredRate {
  code: string;
  usd_per_unit: number;
  pending_usd_per_unit: number | null;
  pending_since: Date | null;
}

/** A fetched rate kept aside, and when it was first fetched. */
export interface PendingRate {
  rate: number;
  since: Date;
}

/** What {@link reconcileRates} decided; codes sorted. */
export interface RateMoves {
  /** Moved more than {@link MAX_RATE_MOVE}: stored rate kept, new one pending. */
  held: string[];
  /** Pending rate confirmed: the fetched rate taken. */
  accepted: string[];
  /** Pending rate dropped: the fetched rate is back near the stored one. */
  dropped: string[];
  /** The pending rates to store, by code. */
  pending: Map<string, PendingRate>;
}

function relativeMove(from: number, to: number): number {
  return Math.abs(to - from) / from;
}

function pendingOf(row: StoredRate): PendingRate | null {
  const rate = row.pending_usd_per_unit;
  return rate !== null && Number.isFinite(rate) && rate > 0 && row.pending_since
    ? { rate, since: row.pending_since }
    : null;
}

/**
 * Checks the fetched rates of `parsed` against the stored ones, in place.
 * A rate that moved more than {@link MAX_RATE_MOVE} from the stored one
 * keeps the stored rate and becomes pending. A later fetch at least
 * {@link PENDING_RATE_CONFIRM_MS} after the pending rate was first fetched,
 * within {@link PENDING_RATE_TOLERANCE} of it, takes the fetched rate (a
 * real devaluation); one that differs more replaces the pending rate; one
 * back within {@link MAX_RATE_MOVE} of the stored rate drops it. Currencies
 * new to the table are taken as fetched.
 */
export function reconcileRates(
  parsed: { usdPerUnit: Map<string, number> },
  stored: ReadonlyArray<StoredRate>,
  now: Date,
): RateMoves {
  const moves: RateMoves = {
    held: [],
    accepted: [],
    dropped: [],
    pending: new Map(),
  };
  for (const row of stored) {
    const fresh = parsed.usdPerUnit.get(row.code);
    const old = row.usd_per_unit;
    if (fresh === undefined || !Number.isFinite(old) || old <= 0) {
      continue;
    }
    const pending = pendingOf(row);
    if (relativeMove(old, fresh) <= MAX_RATE_MOVE) {
      if (pending) {
        moves.dropped.push(row.code);
      }
      continue;
    }
    if (
      pending &&
      relativeMove(pending.rate, fresh) <= PENDING_RATE_TOLERANCE
    ) {
      if (now.getTime() - pending.since.getTime() >= PENDING_RATE_CONFIRM_MS) {
        moves.accepted.push(row.code);
        continue;
      }
      moves.pending.set(row.code, pending);
    } else {
      moves.pending.set(row.code, { rate: fresh, since: now });
    }
    parsed.usdPerUnit.set(row.code, old);
    moves.held.push(row.code);
  }
  moves.held.sort();
  moves.accepted.sort();
  moves.dropped.sort();
  return moves;
}

/**
 * Key of the Postgres advisory lock that lets one app instance at a time
 * fetch and store the rates.
 */
export const EXCHANGE_RATES_LOCK_KEY = 7_310_520_811;

/** Postings converted per UPDATE of {@link ExchangeRatesService.recomputeUsdSalaries}. */
export const USD_RECOMPUTE_BATCH_SIZE = 1000;

/** Longest a fetch and store may hold its transaction (and the lock). */
const STORE_TRANSACTION_TIMEOUT_MS = 30_000;

/**
 * Daily exchange rates, to compare salaries in one currency (annual USD).
 *
 * Keeps what one unit of each currency is worth in USD, in memory and in
 * `currency_rates`. On application bootstrap (in the background) it loads
 * the table and fetches when the stored rates are missing or older than
 * {@link EXCHANGE_RATES_MAX_AGE_MS}; then every
 * {@link EXCHANGE_RATES_CHECK_INTERVAL_MS} it reloads the table (another
 * instance may have fetched) and fetches only once the API's
 * `time_next_update_utc` has passed, never twice within
 * {@link EXCHANGE_RATES_MIN_FETCH_GAP_MS}, and not for
 * {@link EXCHANGE_RATES_RATE_LIMIT_WAIT_MS} after a 429. A failed fetch
 * keeps the old rates and logs a warning; an announced end of life
 * (`time_eol_unix`) is logged as a warning.
 *
 * Across app instances: a fetch runs under a Postgres advisory lock
 * ({@link EXCHANGE_RATES_LOCK_KEY}) and re-reads the table first, so an
 * instance that finds the rates fresh (or the lock taken) only reloads
 * them. A successful fetch replaces the table (codes the API no longer
 * lists are deleted), then recomputes `salary_min_usd` and
 * `salary_max_usd` of every posting with a salary in batches
 * ({@link recomputeUsdSalaries}).
 *
 * @remarks
 * Environment variables:
 * - `EXCHANGE_RATES_URL`: the endpoint (default
 *   {@link EXCHANGE_RATES_DEFAULT_URL})
 * - `EXCHANGE_RATES_DISABLED`: `true` turns fetching off; the stored rates
 *   are still loaded and reloaded, so conversions keep working. Under
 *   `NODE_ENV=test` nothing runs on its own.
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
  /** The first load of the stored rates ({@link ready}). */
  private firstLoad?: Promise<void>;
  /** Epoch ms of the last reload made for a currency with no rate. */
  private lastMissReloadAt = Number.NEGATIVE_INFINITY;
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
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    const fetching = process.env.EXCHANGE_RATES_DISABLED !== 'true';
    void (fetching ? this.start() : this.ready());
    this.timer = setInterval(
      () => void (fetching ? this.checkForUpdate() : this.reload()),
      EXCHANGE_RATES_CHECK_INTERVAL_MS,
    );
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /**
   * Annual `amount` in `currency` as rounded annual USD; null when either
   * is missing or the currency has no rate (none loaded yet, or unknown).
   * USD amounts are returned as they are. Not capped: an implausible
   * result is for the caller to drop (see `isPlausibleUsd`).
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
    return code === 'USD' ? Math.round(amount) : Math.round(amount * rate);
  }

  /**
   * What one unit of `currency` is worth in USD (1 for USD), or null when
   * it has no rate. For conversions on the server only: rates are never
   * sent to clients (the terms forbid passing the data on).
   */
  usdPerUnitOf(currency: string | null | undefined): number | null {
    const code = currency?.trim().toUpperCase();
    return code ? (this.usdPerUnit.get(code) ?? null) : null;
  }

  /** Number of currencies with a rate (USD included). */
  get currencyCount(): number {
    return this.usdPerUnit.size;
  }

  /**
   * The codes with a rate in memory: USD first, then alphabetical. Codes
   * only: the rates themselves are never sent to clients.
   */
  currencyCodes(): string[] {
    return [
      'USD',
      ...[...this.usdPerUnit.keys()].filter((code) => code !== 'USD').sort(),
    ];
  }

  /**
   * Resolves once the stored rates were loaded a first time (at most one
   * load runs; a failed load is logged and resolves too).
   */
  ready(): Promise<void> {
    this.firstLoad ??= this.reload();
    return this.firstLoad;
  }

  /**
   * {@link usdPerUnitOf} once the stored rates are loaded ({@link ready}).
   * A currency with no rate reloads the table once (at most once every
   * {@link MISS_RELOAD_GAP_MS}) before it counts as unknown, so a request
   * right after startup, or after another instance fetched, still finds it.
   */
  async rateFor(currency: string | null | undefined): Promise<number | null> {
    await this.ready();
    const rate = this.usdPerUnitOf(currency);
    if (rate !== null) {
      return rate;
    }
    const now = Date.now();
    if (now - this.lastMissReloadAt >= MISS_RELOAD_GAP_MS) {
      this.lastMissReloadAt = now;
      await this.reload();
    }
    return this.usdPerUnitOf(currency);
  }

  /**
   * Loads the stored rates, then fetches when they are missing or older
   * than {@link EXCHANGE_RATES_MAX_AGE_MS}. Never throws.
   */
  async start(now: number = Date.now()): Promise<void> {
    await this.ready();
    if (
      !this.fetchedAt ||
      now - this.fetchedAt.getTime() >= EXCHANGE_RATES_MAX_AGE_MS
    ) {
      await this.refresh(now);
    }
  }

  /** Loads the stored rates into memory; a failure is logged. */
  async reload(): Promise<void> {
    try {
      await this.loadStored();
    } catch (error) {
      this.logger.warn(
        `Could not load the stored exchange rates: ${describe(error)}`,
      );
    }
  }

  /**
   * The periodic check: reloads the table, then fetches once the API's
   * announced next update has passed (or when it is unknown), within the
   * limits of {@link refresh}.
   *
   * @returns whether new rates were stored
   */
  async checkForUpdate(now: number = Date.now()): Promise<boolean> {
    await this.reload();
    if (this.nextUpdateAt && now < this.nextUpdateAt.getTime()) {
      return false;
    }
    return this.refresh(now);
  }

  /**
   * Fetches the rates, stores them and recomputes the USD salaries, unless
   * a fetch was attempted within {@link EXCHANGE_RATES_MIN_FETCH_GAP_MS} or
   * a 429 asked to wait. Under the advisory lock it re-reads the table
   * first: when another instance holds the lock or fetched within the gap,
   * it reloads the table instead. A failure keeps the old rates and logs a
   * warning. Never throws.
   *
   * @returns whether new rates were stored by this call
   */
  async refresh(now: number = Date.now()): Promise<boolean> {
    if (
      now < this.blockedUntil ||
      now - this.lastAttemptAt < EXCHANGE_RATES_MIN_FETCH_GAP_MS
    ) {
      return false;
    }
    this.lastAttemptAt = now;

    let outcome:
      | { parsed: ParsedRates; moves: RateMoves }
      | 'busy'
      | 'current'
      | null;
    try {
      outcome = await this.prisma.$transaction(
        async (tx) => {
          const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`
            SELECT pg_try_advisory_xact_lock(${EXCHANGE_RATES_LOCK_KEY}::bigint) AS locked
          `;
          if (!locked) {
            return 'busy';
          }
          const [{ fetched_at }] = await tx.$queryRaw<
            Array<{ fetched_at: Date | null }>
          >`SELECT max(fetched_at) AS fetched_at FROM "user_content"."currency_rates"`;
          if (
            fetched_at &&
            now - fetched_at.getTime() < EXCHANGE_RATES_MIN_FETCH_GAP_MS
          ) {
            return 'current';
          }
          const parsed = await this.fetchRates(now);
          if (!parsed) {
            return null;
          }
          const stored = await tx.$queryRaw<StoredRate[]>`
            SELECT code, usd_per_unit, pending_usd_per_unit, pending_since
            FROM "user_content"."currency_rates"
          `;
          const moves = reconcileRates(parsed, stored, new Date(now));
          await this.store(tx, parsed, new Date(now), moves.pending);
          return { parsed, moves };
        },
        { timeout: STORE_TRANSACTION_TIMEOUT_MS },
      );
    } catch (error) {
      this.logger.warn(
        `Could not store the exchange rates (${describe(error)}); keeping the old rates`,
      );
      return false;
    }
    if (outcome === 'busy' || outcome === 'current') {
      await this.reload();
      return false;
    }
    if (!outcome) {
      return false;
    }
    const { parsed, moves } = outcome;
    this.usdPerUnit = parsed.usdPerUnit;
    this.fetchedAt = new Date(now);
    this.nextUpdateAt = parsed.nextUpdateAt;
    this.logMoves(moves);

    let recomputed: UsdRecompute | null = null;
    try {
      recomputed = await this.recomputeUsdSalaries();
    } catch (error) {
      this.logger.warn(
        `Could not recompute the USD salaries: ${describe(error)}`,
      );
    }
    this.logger.log(
      `Exchange rates refreshed: ${parsed.usdPerUnit.size} currencies (updated ${parsed.sourceUpdatedAt?.toISOString() ?? 'at an unknown time'})${recomputed === null ? '' : `, ${recomputed.changed} postings recomputed`}${recomputed?.implausible ? `, ${recomputed.implausible} implausible salaries left without USD values` : ''}`,
    );
    return true;
  }

  /** Logs what a refresh did with the rates that moved ({@link reconcileRates}). */
  private logMoves(moves: RateMoves): void {
    const percent = MAX_RATE_MOVE * 100;
    const hours = PENDING_RATE_CONFIRM_MS / (60 * 60 * 1000);
    if (moves.held.length > 0) {
      this.logger.warn(
        `Exchange rates moved more than ${percent}% since the last fetch, old rates kept until a fetch ${hours} hours later confirms the new ones: ${moves.held.join(', ')}`,
      );
    }
    if (moves.accepted.length > 0) {
      this.logger.warn(
        `Exchange rate moves of more than ${percent}% confirmed ${hours} hours later, new rates taken: ${moves.accepted.join(', ')}`,
      );
    }
    if (moves.dropped.length > 0) {
      this.logger.log(
        `Pending exchange rate moves dropped, back within ${percent}% of the stored rates: ${moves.dropped.join(', ')}`,
      );
    }
  }

  /**
   * Sets `salary_min_usd` and `salary_max_usd` of every posting with a
   * salary in a currency of `currency_rates`, from the stored rates
   * (rounded), in batches of {@link USD_RECOMPUTE_BATCH_SIZE} postings by
   * id, so no UPDATE holds many row locks against upserts. Rows whose
   * values do not change are not written. Postings in an unknown currency
   * or without one are left as they are.
   *
   * The sanity rule of upserts, on the same rounded values: a posting with
   * a bound below {@link SALARY_MIN_PLAUSIBLE_USD} or above
   * {@link SALARY_MAX_PLAUSIBLE_USD} gets no USD values (so the salary
   * filter treats it as not convertible), but keeps its salary as posted:
   * a bad daily rate or a falling currency must not erase it.
   *
   * @returns how many postings changed, and how many are implausible
   */
  async recomputeUsdSalaries(
    batchSize: number = USD_RECOMPUTE_BATCH_SIZE,
  ): Promise<UsdRecompute> {
    let after = '';
    const total: UsdRecompute = { changed: 0, implausible: 0 };
    for (;;) {
      const [batch] = await this.prisma.$queryRaw<
        Array<{ last: string | null; changed: number; implausible: number }>
      >`
        WITH batch AS (
          SELECT id FROM "user_content"."job_postings"
          WHERE id > ${after}
            AND (salary_min IS NOT NULL OR salary_max IS NOT NULL)
          ORDER BY id
          LIMIT ${batchSize}
        ), converted AS (
          SELECT q.id,
            CASE WHEN q.salary_min IS NOT NULL
              THEN round((q.salary_min * r.usd_per_unit)::numeric)
            END AS min_raw,
            CASE WHEN q.salary_max IS NOT NULL
              THEN round((q.salary_max * r.usd_per_unit)::numeric)
            END AS max_raw
          FROM batch b
          JOIN "user_content"."job_postings" q ON q.id = b.id
          JOIN "user_content"."currency_rates" r
            ON r.code = upper(btrim(q.salary_currency))
        ), checked AS (
          SELECT id, min_raw, max_raw,
            coalesce(min_raw BETWEEN ${SALARY_MIN_PLAUSIBLE_USD} AND ${SALARY_MAX_PLAUSIBLE_USD}, true)
              AND coalesce(max_raw BETWEEN ${SALARY_MIN_PLAUSIBLE_USD} AND ${SALARY_MAX_PLAUSIBLE_USD}, true)
              AS plausible
          FROM converted
        ), target AS (
          SELECT id, plausible,
            CASE WHEN plausible THEN min_raw::int END AS min_usd,
            CASE WHEN plausible THEN max_raw::int END AS max_usd
          FROM checked
        ), updated AS (
          UPDATE "user_content"."job_postings" AS p
          SET salary_min_usd = t.min_usd,
              salary_max_usd = t.max_usd
          FROM target t
          WHERE p.id = t.id
            AND (p.salary_min_usd IS DISTINCT FROM t.min_usd
              OR p.salary_max_usd IS DISTINCT FROM t.max_usd)
          RETURNING p.id
        )
        SELECT (SELECT max(id) FROM batch) AS last,
               (SELECT count(*) FROM updated)::int AS changed,
               (SELECT count(*) FROM target WHERE NOT plausible)::int AS implausible
      `;
      total.changed += batch?.changed ?? 0;
      total.implausible += batch?.implausible ?? 0;
      if (!batch?.last) {
        return total;
      }
      after = batch.last;
    }
  }

  /**
   * One request to the API; the parsed rates, or null (logged) when it
   * fails, answers 429 (then no fetch for a while) or something else.
   */
  private async fetchRates(now: number): Promise<ParsedRates | null> {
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
      return null;
    }

    const parsed = parseRates(body);
    if (!parsed) {
      this.logger.warn(
        'Exchange rate API returned an unexpected response; keeping the old rates',
      );
      return null;
    }
    if (parsed.endOfLife) {
      this.logger.warn(
        `The exchange rate endpoint ${this.url} reaches its end of life on ${parsed.endOfLife.toISOString()}; move to its successor`,
      );
    }
    return parsed;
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
    // The API updates once a day; the announced time is not stored, so a
    // reload keeps the later of the two.
    const expected = sourceUpdatedAt
      ? new Date(sourceUpdatedAt.getTime() + EXCHANGE_RATES_MAX_AGE_MS)
      : null;
    this.nextUpdateAt =
      expected && this.nextUpdateAt && this.nextUpdateAt > expected
        ? this.nextUpdateAt
        : expected;
  }

  /**
   * Replaces `currency_rates` with `parsed`: every rate upserted in one
   * statement (clearing the pending rates), the codes the API no longer
   * lists deleted, then the `pending` rates set ({@link reconcileRates}).
   */
  private async store(
    tx: Prisma.TransactionClient,
    parsed: ParsedRates,
    fetchedAt: Date,
    pending: ReadonlyMap<string, PendingRate>,
  ): Promise<void> {
    const codes = [...parsed.usdPerUnit.keys()];
    const values = codes.map((code) => parsed.usdPerUnit.get(code) as number);
    await tx.$executeRaw`
      INSERT INTO "user_content"."currency_rates"
        (code, usd_per_unit, source_updated_at, fetched_at)
      SELECT rate.code, rate.usd_per_unit, ${parsed.sourceUpdatedAt}::timestamptz, ${fetchedAt}::timestamptz
      FROM unnest(${codes}::text[], ${values}::float8[]) AS rate(code, usd_per_unit)
      ON CONFLICT (code) DO UPDATE
      SET usd_per_unit = EXCLUDED.usd_per_unit,
          source_updated_at = EXCLUDED.source_updated_at,
          fetched_at = EXCLUDED.fetched_at,
          pending_usd_per_unit = NULL,
          pending_since = NULL
    `;
    await tx.$executeRaw`
      DELETE FROM "user_content"."currency_rates"
      WHERE NOT (code = ANY(${codes}::text[]))
    `;
    if (pending.size > 0) {
      const entries = [...pending];
      const pendingCodes = entries.map(([code]) => code);
      const rates = entries.map(([, each]) => each.rate);
      const since = entries.map(([, each]) => each.since.toISOString());
      await tx.$executeRaw`
        UPDATE "user_content"."currency_rates" AS r
        SET pending_usd_per_unit = p.rate,
            pending_since = p.since::timestamptz
        FROM unnest(${pendingCodes}::text[], ${rates}::float8[], ${since}::text[])
          AS p(code, rate, since)
        WHERE r.code = p.code
      `;
    }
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
