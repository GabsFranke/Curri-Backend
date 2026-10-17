import axios from 'axios';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import {
  EXCHANGE_RATES_CHECK_INTERVAL_MS,
  EXCHANGE_RATES_DEFAULT_URL,
  EXCHANGE_RATES_MIN_FETCH_GAP_MS,
  EXCHANGE_RATES_LOCK_KEY,
  EXCHANGE_RATES_RATE_LIMIT_WAIT_MS,
  ExchangeRatesService,
  USD_RECOMPUTE_BATCH_SIZE,
  parseRates,
  reconcileRates,
} from './exchange-rates.service';

// Mock axios: the real API is never called.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const HOUR = 60 * 60 * 1000;
const NOW = Date.parse('2026-10-10T12:00:00Z');

/** A response shaped like the real one (2026-10-09), a few currencies. */
function response(overrides: Record<string, unknown> = {}) {
  return {
    data: {
      result: 'success',
      time_last_update_utc: 'Fri, 10 Oct 2026 00:02:31 +0000',
      time_next_update_utc: 'Sat, 11 Oct 2026 00:12:51 +0000',
      base_code: 'USD',
      rates: { USD: 1, ARS: 1518.44, EUR: 0.8547, BRL: 5.32, xx: 3 },
      ...overrides,
    },
  };
}

function axiosError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), {
    isAxiosError: true,
    response: { status },
  });
}

describe('ExchangeRatesService', () => {
  let mockGet: jest.Mock;
  /** The transaction a refresh runs in: the lock, the re-read, the store. */
  let tx: { $queryRaw: jest.Mock; $executeRaw: jest.Mock };
  let prisma: {
    $transaction: jest.Mock;
    $queryRaw: jest.Mock;
    currencyRate: { findMany: jest.Mock };
  };
  /** Whether the advisory lock is free. */
  let lockFree: boolean;
  /** `max(fetched_at)` of the table when a refresh re-reads it. */
  let storedFetchedAt: Date | null;
  /** The rates of the table when a refresh compares the fetched ones. */
  let storedRates: Array<{
    code: string;
    usd_per_unit: number;
    pending_usd_per_unit: number | null;
    pending_since: Date | null;
  }>;
  let logger: { log: jest.Mock; warn: jest.Mock };
  const env = { ...process.env };

  function build(): ExchangeRatesService {
    return new ExchangeRatesService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
    );
  }

  beforeEach(() => {
    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
      (error: { isAxiosError?: boolean } | undefined) =>
        error?.isAxiosError === true,
    );
    lockFree = true;
    storedFetchedAt = null;
    storedRates = [];
    tx = {
      $queryRaw: jest.fn((sql: TemplateStringsArray) => {
        const text = sql.join('?');
        if (text.includes('pg_try_advisory_xact_lock')) {
          return Promise.resolve([{ locked: lockFree }]);
        }
        return Promise.resolve(
          text.includes('SELECT code, usd_per_unit')
            ? storedRates
            : [{ fetched_at: storedFetchedAt }],
        );
      }),
      $executeRaw: jest.fn().mockResolvedValue(4),
    };
    prisma = {
      $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
      // One recompute batch, the last: 7 changed, 2 implausible.
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ last: null, changed: 7, implausible: 2 }]),
      currencyRate: { findMany: jest.fn().mockResolvedValue([]) },
    };
    logger = { log: jest.fn(), warn: jest.fn() };
  });

  afterEach(() => {
    process.env = { ...env };
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  describe('converting', () => {
    it('knows only USD before any rates are loaded', () => {
      const rates = build();

      expect(rates.toUsd(120_000, 'USD')).toBe(120_000);
      expect(rates.toUsd(120_000, 'EUR')).toBeNull();
      expect(rates.currencyCount).toBe(1);
    });

    it('converts with the fetched rates, rounding to whole dollars', async () => {
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(true);

      expect(rates.toUsd(24_000_000, 'ARS')).toBe(15_806);
      expect(rates.toUsd(90_000, ' eur ')).toBe(105_300);
      expect(rates.toUsd(99_999.6, 'USD')).toBe(100_000);
      expect(rates.toUsd(1000, 'ZZZ')).toBeNull();
      expect(rates.toUsd(1000, null)).toBeNull();
      expect(rates.toUsd(null, 'EUR')).toBeNull();
      expect(rates.toUsd(Number.NaN, 'EUR')).toBeNull();
      expect(rates.currencyCount).toBe(4);
    });

    it('converts without a cap: an implausible result is for the caller to drop', async () => {
      mockGet.mockResolvedValueOnce(response({ rates: { USD: 1, KWD: 0.3 } }));
      const rates = build();
      await rates.refresh(NOW);

      expect(rates.toUsd(1_000_000_000, 'KWD')).toBe(3_333_333_333);
    });

    it('tells the server what one unit is worth in USD', async () => {
      mockGet.mockResolvedValueOnce(response());
      const rates = build();
      await rates.refresh(NOW);

      expect(rates.usdPerUnitOf('ars')).toBeCloseTo(1 / 1518.44, 12);
      expect(rates.usdPerUnitOf('USD')).toBe(1);
      expect(rates.usdPerUnitOf('ZZZ')).toBeNull();
      expect(rates.usdPerUnitOf(undefined)).toBeNull();
    });
  });

  describe('refresh', () => {
    it('fetches the configured URL, stores the rates and recomputes the USD salaries', async () => {
      process.env.EXCHANGE_RATES_URL = 'http://localhost:5999/rates';
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await rates.refresh(NOW);

      expect(mockGet).toHaveBeenCalledWith('http://localhost:5999/rates');
      // Under the advisory lock: the upsert of every rate, then the delete
      // of the codes the API no longer lists.
      const [lock, key] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        number,
      ];
      expect(lock.join('?')).toContain('pg_try_advisory_xact_lock');
      expect(key).toBe(EXCHANGE_RATES_LOCK_KEY);
      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
      const [insert, ...values] = tx.$executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(insert.join('?')).toContain('ON CONFLICT (code) DO UPDATE');
      expect(values).toEqual([
        new Date('2026-10-10T00:02:31Z'),
        new Date(NOW),
        ['USD', 'ARS', 'EUR', 'BRL'],
        [1, 1 / 1518.44, 1 / 0.8547, 1 / 5.32],
      ]);
      const [remove, codes] = tx.$executeRaw.mock.calls[1] as [
        TemplateStringsArray,
        string[],
      ];
      expect(remove.join('?')).toContain(
        'DELETE FROM "user_content"."currency_rates"',
      );
      expect(codes).toEqual(['USD', 'ARS', 'EUR', 'BRL']);
      // Then the recompute, outside the transaction, in batches, with the
      // sanity rule on the rounded values: only the USD columns are set.
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      const [update, after, size, ...bounds] = prisma.$queryRaw.mock
        .calls[0] as [TemplateStringsArray, string, number, ...number[]];
      const sql = update.join('?');
      expect(sql).toContain('UPDATE "user_content"."job_postings"');
      expect(sql).toContain('IS DISTINCT FROM');
      expect(sql).toContain('round((q.salary_min * r.usd_per_unit)::numeric)');
      expect(sql).toContain('min_raw BETWEEN ? AND ?');
      expect(sql).not.toMatch(/SET[^;]*salary_(min|max|currency|period) =/);
      expect([after, size]).toEqual(['', USD_RECOMPUTE_BATCH_SIZE]);
      expect(bounds).toEqual([1_000, 2_000_000, 1_000, 2_000_000]);
      expect(logger.log).toHaveBeenCalledWith(
        'Exchange rates refreshed: 4 currencies (updated 2026-10-10T00:02:31.000Z), 7 postings recomputed, 2 implausible salaries left without USD values',
      );
    });

    it('keeps the new rates when the recompute fails', async () => {
      mockGet.mockResolvedValueOnce(response());
      prisma.$queryRaw.mockRejectedValueOnce(new Error('deadlock'));
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(true);

      expect(rates.toUsd(24_000_000, 'ARS')).toBe(15_806);
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not recompute the USD salaries: deadlock',
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Exchange rates refreshed: 4 currencies (updated 2026-10-10T00:02:31.000Z)',
      );
    });

    it('keeps the stored rate of a currency that moved more than 50%, pending the new one', async () => {
      const stored = (code: string, usdPerUnit: number) => ({
        code,
        usd_per_unit: usdPerUnit,
        pending_usd_per_unit: null,
        pending_since: null,
      });
      storedRates = [
        // ARS 500 per USD stored, 1,518.44 fetched: down 67%.
        stored('ARS', 1 / 500),
        // EUR barely moved.
        stored('EUR', 1 / 0.85),
        // BRL 2 per USD stored, 5.32 fetched: down 62%.
        stored('BRL', 1 / 2),
      ];
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(true);

      // The upsert keeps the stored ARS and BRL rates and clears every
      // pending rate; the pending ones are then set apart.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(3);
      const [upsert, ...values] = tx.$executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(upsert.join('?')).toContain('pending_usd_per_unit = NULL');
      expect(values[3]).toEqual([1, 1 / 500, 1 / 0.8547, 1 / 2]);
      const [pending, ...pendingValues] = tx.$executeRaw.mock.calls[2] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(pending.join('?')).toContain('SET pending_usd_per_unit = p.rate');
      expect(pendingValues).toEqual([
        ['ARS', 'BRL'],
        [1 / 1518.44, 1 / 5.32],
        [new Date(NOW).toISOString(), new Date(NOW).toISOString()],
      ]);
      expect(rates.toUsd(1_000, 'ARS')).toBe(2);
      expect(rates.toUsd(1_000, 'BRL')).toBe(500);
      expect(rates.toUsd(1_000, 'EUR')).toBe(1_170);
      expect(logger.warn).toHaveBeenCalledWith(
        'Exchange rates moved more than 50% since the last fetch, old rates kept until a fetch 12 hours later confirms the new ones: ARS, BRL',
      );
    });

    it('takes a pending rate a fetch confirms 12 hours later, and drops one back near the stored rate', async () => {
      storedRates = [
        // Pending since 13 hours ago at 1,500 per USD; 1,518.44 is 1.2% off.
        {
          code: 'ARS',
          usd_per_unit: 1 / 500,
          pending_usd_per_unit: 1 / 1500,
          pending_since: new Date(NOW - 13 * HOUR),
        },
        // Pending at 10 per USD; 5.32 is within 50% of the stored 4.
        {
          code: 'BRL',
          usd_per_unit: 1 / 4,
          pending_usd_per_unit: 1 / 10,
          pending_since: new Date(NOW - 13 * HOUR),
        },
      ];
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(true);

      // No pending rate left to store.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
      const values = tx.$executeRaw.mock.calls[0] as unknown[];
      expect(values[4]).toEqual([1, 1 / 1518.44, 1 / 0.8547, 1 / 5.32]);
      expect(rates.toUsd(24_000_000, 'ARS')).toBe(15_806);
      expect(logger.warn).toHaveBeenCalledWith(
        'Exchange rate moves of more than 50% confirmed 12 hours later, new rates taken: ARS',
      );
      expect(logger.log).toHaveBeenCalledWith(
        'Pending exchange rate moves dropped, back within 50% of the stored rates: BRL',
      );
    });

    it('uses the default endpoint', async () => {
      delete process.env.EXCHANGE_RATES_URL;
      mockGet.mockResolvedValueOnce(response());

      await build().refresh(NOW);

      expect(mockGet).toHaveBeenCalledWith(EXCHANGE_RATES_DEFAULT_URL);
    });

    it('keeps the old rates when a fetch fails or answers something else', async () => {
      mockGet
        .mockResolvedValueOnce(response())
        .mockRejectedValueOnce(axiosError(503))
        .mockResolvedValueOnce(response({ result: 'error' }));
      const rates = build();
      await rates.refresh(NOW);

      await expect(
        rates.refresh(NOW + EXCHANGE_RATES_MIN_FETCH_GAP_MS),
      ).resolves.toBe(false);
      await expect(
        rates.refresh(NOW + 2 * EXCHANGE_RATES_MIN_FETCH_GAP_MS),
      ).resolves.toBe(false);

      expect(rates.toUsd(24_000_000, 'ARS')).toBe(15_806);
      expect(logger.warn).toHaveBeenCalledWith(
        'Exchange rate fetch failed (HTTP 503); keeping the old rates',
      );
      expect(logger.warn).toHaveBeenCalledWith(
        'Exchange rate API returned an unexpected response; keeping the old rates',
      );
      // Only the first refresh stored anything.
      expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
    });

    it('keeps the old rates when they cannot be stored', async () => {
      mockGet.mockResolvedValueOnce(response());
      tx.$executeRaw.mockRejectedValueOnce(new Error('db down'));
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(false);

      expect(rates.toUsd(100, 'EUR')).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not store the exchange rates (db down); keeping the old rates',
      );
    });

    it('reloads the table instead of fetching while another instance holds the lock', async () => {
      lockFree = false;
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(false);

      expect(mockGet).not.toHaveBeenCalled();
      expect(tx.$executeRaw).not.toHaveBeenCalled();
      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(1);
    });

    it('reloads the table instead of fetching when another instance fetched within the hour', async () => {
      storedFetchedAt = new Date(NOW - 10 * 60 * 1000);
      prisma.currencyRate.findMany.mockResolvedValueOnce([
        {
          code: 'EUR',
          usd_per_unit: 1.1,
          source_updated_at: new Date(NOW - HOUR),
          fetched_at: storedFetchedAt,
        },
      ]);
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(false);

      expect(mockGet).not.toHaveBeenCalled();
      expect(rates.toUsd(100, 'EUR')).toBe(110);
    });

    it('recomputes batch after batch until the last', async () => {
      prisma.$queryRaw
        .mockResolvedValueOnce([{ last: 'id-2', changed: 2, implausible: 1 }])
        .mockResolvedValueOnce([{ last: 'id-3', changed: 1, implausible: 0 }])
        .mockResolvedValueOnce([{ last: null, changed: 0, implausible: 0 }]);

      await expect(build().recomputeUsdSalaries(2)).resolves.toEqual({
        changed: 3,
        implausible: 1,
      });

      const afters = prisma.$queryRaw.mock.calls.map(
        (call: unknown[]) => call[1],
      );
      expect(afters).toEqual(['', 'id-2', 'id-3']);
    });

    it('never fetches twice within an hour', async () => {
      mockGet.mockResolvedValue(response());
      const rates = build();

      await rates.refresh(NOW);
      await expect(
        rates.refresh(NOW + EXCHANGE_RATES_MIN_FETCH_GAP_MS - 1),
      ).resolves.toBe(false);
      await expect(
        rates.refresh(NOW + EXCHANGE_RATES_MIN_FETCH_GAP_MS),
      ).resolves.toBe(true);

      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('waits 25 minutes after a 429, keeping the old rates', async () => {
      mockGet
        .mockRejectedValueOnce(axiosError(429))
        .mockResolvedValue(response());
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(false);
      // An hour later the hour gap allows a fetch, but the block is shorter.
      expect(EXCHANGE_RATES_RATE_LIMIT_WAIT_MS).toBe(25 * 60 * 1000);
      await expect(rates.refresh(NOW + HOUR)).resolves.toBe(true);
      expect(logger.warn).toHaveBeenCalledWith(
        'Exchange rate API rate limit (HTTP 429): no fetch for 25 minutes; keeping the old rates',
      );
    });

    it('logs an announced end of life as a warning and still uses the rates', async () => {
      mockGet.mockResolvedValueOnce(
        response({ time_eol_unix: Date.parse('2027-01-01T00:00:00Z') / 1000 }),
      );
      const rates = build();

      await expect(rates.refresh(NOW)).resolves.toBe(true);

      expect(logger.warn).toHaveBeenCalledWith(
        `The exchange rate endpoint ${EXCHANGE_RATES_DEFAULT_URL} reaches its end of life on 2027-01-01T00:00:00.000Z; move to its successor`,
      );
      expect(rates.toUsd(100, 'EUR')).toBe(117);
    });
  });

  describe('ready and rateFor', () => {
    const EUR_ROW = {
      code: 'EUR',
      usd_per_unit: 1.1,
      source_updated_at: new Date(NOW - HOUR),
      fetched_at: new Date(NOW - HOUR),
    };

    it('waits for the first load of the stored rates, loading them once', async () => {
      let loaded: (rows: unknown[]) => void = () => undefined;
      prisma.currencyRate.findMany.mockReturnValueOnce(
        new Promise((resolve) => {
          loaded = resolve;
        }),
      );
      const rates = build();

      const first = rates.rateFor('EUR');
      const second = rates.rateFor('eur');
      expect(rates.usdPerUnitOf('EUR')).toBeNull();
      loaded([EUR_ROW]);

      await expect(first).resolves.toBe(1.1);
      await expect(second).resolves.toBe(1.1);
      await rates.ready();
      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(1);
      expect(rates.currencyCodes()).toEqual(['USD', 'EUR']);
    });

    it('resolves even when the first load fails', async () => {
      prisma.currencyRate.findMany.mockRejectedValueOnce(new Error('db down'));
      const rates = build();

      await expect(rates.rateFor('USD')).resolves.toBe(1);
      expect(logger.warn).toHaveBeenCalledWith(
        'Could not load the stored exchange rates: db down',
      );
    });

    it('reloads the table once on a miss, at most once a minute', async () => {
      const now = jest.spyOn(Date, 'now').mockReturnValue(NOW);
      prisma.currencyRate.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([EUR_ROW]);
      const rates = build();

      // Stored after the first load (by another instance): found on a reload.
      await expect(rates.rateFor('EUR')).resolves.toBe(1.1);
      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(2);

      await expect(rates.rateFor('ZZZ')).resolves.toBeNull();
      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(2);

      now.mockReturnValue(NOW + 60_000);
      await expect(rates.rateFor('ZZZ')).resolves.toBeNull();
      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(3);
      now.mockRestore();
    });

    it('lists the codes with USD first, then alphabetically', async () => {
      mockGet.mockResolvedValueOnce(response());
      const rates = build();
      expect(rates.currencyCodes()).toEqual(['USD']);

      await rates.refresh(NOW);

      expect(rates.currencyCodes()).toEqual(['USD', 'ARS', 'BRL', 'EUR']);
    });
  });

  describe('schedule', () => {
    it('fetches at startup when nothing is stored', async () => {
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await rates.start(NOW);

      expect(mockGet).toHaveBeenCalledTimes(1);
    });

    it('uses stored rates fetched within 24 hours without fetching', async () => {
      prisma.currencyRate.findMany.mockResolvedValueOnce([
        {
          code: 'ARS',
          usd_per_unit: 1 / 1500,
          source_updated_at: new Date(NOW - 12 * HOUR),
          fetched_at: new Date(NOW - 11 * HOUR),
        },
        {
          code: 'USD',
          usd_per_unit: 1,
          source_updated_at: new Date(NOW - 12 * HOUR),
          fetched_at: new Date(NOW - 11 * HOUR),
        },
      ]);
      const rates = build();

      await rates.start(NOW);

      expect(mockGet).not.toHaveBeenCalled();
      expect(rates.toUsd(30_000_000, 'ARS')).toBe(20_000);
    });

    it('fetches at startup when the stored rates are older than 24 hours', async () => {
      prisma.currencyRate.findMany.mockResolvedValueOnce([
        {
          code: 'ARS',
          usd_per_unit: 1 / 1500,
          source_updated_at: new Date(NOW - 30 * HOUR),
          fetched_at: new Date(NOW - 25 * HOUR),
        },
      ]);
      mockGet.mockResolvedValueOnce(response());
      const rates = build();

      await rates.start(NOW);

      expect(mockGet).toHaveBeenCalledTimes(1);
      expect(rates.toUsd(24_000_000, 'ARS')).toBe(15_806);
    });

    it('a check fetches only after the announced next update', async () => {
      mockGet.mockResolvedValue(response());
      const rates = build();
      await rates.refresh(NOW);
      const nextUpdate = Date.parse('2026-10-11T00:12:51Z');

      await expect(rates.checkForUpdate(nextUpdate - 1)).resolves.toBe(false);
      await expect(rates.checkForUpdate(nextUpdate)).resolves.toBe(true);
      expect(mockGet).toHaveBeenCalledTimes(2);
    });

    it('checks every 6 hours once bootstrapped', () => {
      jest.useFakeTimers();
      process.env.NODE_ENV = 'production';
      process.env.EXCHANGE_RATES_DISABLED = 'false';
      const running = build();
      const start = jest.spyOn(running, 'start').mockResolvedValue();
      const check = jest
        .spyOn(running, 'checkForUpdate')
        .mockResolvedValue(false);

      running.onApplicationBootstrap();
      jest.advanceTimersByTime(EXCHANGE_RATES_CHECK_INTERVAL_MS);

      expect(start).toHaveBeenCalledTimes(1);
      expect(check).toHaveBeenCalledTimes(1);
      running.onModuleDestroy();
    });

    it('still loads and reloads the stored rates when fetching is disabled', () => {
      jest.useFakeTimers();
      process.env.NODE_ENV = 'production';
      process.env.EXCHANGE_RATES_DISABLED = 'true';
      const disabled = build();
      const start = jest.spyOn(disabled, 'start');
      const reload = jest.spyOn(disabled, 'reload').mockResolvedValue();

      disabled.onApplicationBootstrap();
      jest.advanceTimersByTime(EXCHANGE_RATES_CHECK_INTERVAL_MS);

      expect(start).not.toHaveBeenCalled();
      expect(reload).toHaveBeenCalledTimes(2);
      expect(mockGet).not.toHaveBeenCalled();
      disabled.onModuleDestroy();
    });

    it('does nothing on its own in tests', () => {
      process.env.NODE_ENV = 'test';
      const idle = build();
      const start = jest.spyOn(idle, 'start');
      const reload = jest.spyOn(idle, 'reload');

      idle.onApplicationBootstrap();

      expect(start).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    });

    it('a check reloads the table first', async () => {
      const rates = build();
      jest.spyOn(rates, 'refresh').mockResolvedValue(false);

      await rates.checkForUpdate(NOW);

      expect(prisma.currencyRate.findMany).toHaveBeenCalledTimes(1);
    });
  });

  describe('reconcileRates', () => {
    const AT = new Date(NOW);
    const row = (
      code: string,
      usdPerUnit: number,
      pending: [number, number] | null = null,
    ) => ({
      code,
      usd_per_unit: usdPerUnit,
      pending_usd_per_unit: pending ? pending[0] : null,
      // pending[1]: hours before AT the pending rate was first fetched.
      pending_since: pending ? new Date(NOW - pending[1] * HOUR) : null,
    });

    it('holds a move of more than 50% either way, pending the new rate', () => {
      const parsed = {
        usdPerUnit: new Map([
          ['USD', 1],
          ['UP', 3.1],
          ['DOWN', 0.49],
          ['EDGE', 1.5],
          ['NEW', 7],
          ['ZERO', 2],
        ]),
      };

      const moves = reconcileRates(
        parsed,
        [
          row('USD', 1),
          row('UP', 2),
          row('DOWN', 1),
          row('EDGE', 1),
          row('GONE', 1),
          row('ZERO', 0),
        ],
        AT,
      );

      expect(moves).toEqual({
        held: ['DOWN', 'UP'],
        accepted: [],
        dropped: [],
        pending: new Map([
          ['UP', { rate: 3.1, since: AT }],
          ['DOWN', { rate: 0.49, since: AT }],
        ]),
      });
      expect(Object.fromEntries(parsed.usdPerUnit)).toEqual({
        USD: 1,
        UP: 2,
        DOWN: 1,
        EDGE: 1.5,
        NEW: 7,
        ZERO: 2,
      });
    });

    it('takes a pending rate confirmed within 5% at least 12 hours later', () => {
      const parsed = {
        usdPerUnit: new Map([
          // 4.8% from the pending 0.4, first fetched 12 hours ago.
          ['ARS', 0.4 * 0.952],
          // 4.8% the other way, 24 hours ago.
          ['BRL', 0.4 * 1.048],
        ]),
      };

      const moves = reconcileRates(
        parsed,
        [row('ARS', 1, [0.4, 12]), row('BRL', 1, [0.4, 24])],
        AT,
      );

      expect(moves).toEqual({
        held: [],
        accepted: ['ARS', 'BRL'],
        dropped: [],
        pending: new Map(),
      });
      expect(parsed.usdPerUnit.get('ARS')).toBeCloseTo(0.3808, 12);
      expect(parsed.usdPerUnit.get('BRL')).toBeCloseTo(0.4192, 12);
    });

    it('keeps waiting before 12 hours, and restarts on a rate more than 5% off', () => {
      const parsed = {
        usdPerUnit: new Map([
          // Within 5% of the pending rate, but first fetched 11 hours ago.
          ['ARS', 0.39],
          // 10% off the pending rate: a new pending rate, from now.
          ['BRL', 0.36],
        ]),
      };

      const moves = reconcileRates(
        parsed,
        [row('ARS', 1, [0.4, 11]), row('BRL', 1, [0.4, 30])],
        AT,
      );

      expect(moves).toEqual({
        held: ['ARS', 'BRL'],
        accepted: [],
        dropped: [],
        pending: new Map([
          ['ARS', { rate: 0.4, since: new Date(NOW - 11 * HOUR) }],
          ['BRL', { rate: 0.36, since: AT }],
        ]),
      });
      expect(parsed.usdPerUnit.get('ARS')).toBe(1);
      expect(parsed.usdPerUnit.get('BRL')).toBe(1);
    });

    it('drops a pending rate when a fetch is back within 50% of the stored one', () => {
      const parsed = { usdPerUnit: new Map([['ARS', 0.6]]) };

      const moves = reconcileRates(parsed, [row('ARS', 1, [0.4, 30])], AT);

      expect(moves).toEqual({
        held: [],
        accepted: [],
        dropped: ['ARS'],
        pending: new Map(),
      });
      expect(parsed.usdPerUnit.get('ARS')).toBe(0.6);
    });
  });

  describe('parseRates', () => {
    it('turns units per USD into USD per unit, keeping valid codes only', () => {
      const parsed = parseRates(response().data);

      expect([...(parsed?.usdPerUnit.keys() ?? [])]).toEqual([
        'USD',
        'ARS',
        'EUR',
        'BRL',
      ]);
      expect(parsed?.usdPerUnit.get('ARS')).toBeCloseTo(1 / 1518.44, 12);
      expect(parsed?.nextUpdateAt).toEqual(new Date('2026-10-11T00:12:51Z'));
      expect(parsed?.endOfLife).toBeNull();
    });

    it.each([
      null,
      'nope',
      { result: 'error', 'error-type': 'unsupported-code' },
      { result: 'success' },
      { result: 'success', rates: { ARS: -1, EUR: 'x' } },
    ])('reads %p as no rates', (body) => {
      expect(parseRates(body)).toBeNull();
    });
  });
});
