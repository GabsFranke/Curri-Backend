import { HttpException } from '@nestjs/common';
import { Prisma, ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import {
  BILLED_OPERATION_TX_TIMEOUT_MS,
  INITIAL_QUERIES_PREFERENCE,
  JobsUserStateService,
  pendingPostingIds,
  pendingPostings,
  reservedCents,
  skippedPostingIds,
} from './jobs-user-state.service';
import { RUN_WRITE_TX_TIMEOUT_MS } from './runs/run-lease';

const USER = 'auth0|user-1';

describe('JobsUserStateService', () => {
  let prisma: {
    appUser: { findUnique: jest.Mock };
    profileItemVersion: { findMany: jest.Mock };
    jobsFreeMatchClaim: { findUnique: jest.Mock };
    $executeRaw: jest.Mock;
    $transaction: jest.Mock;
  };
  let service: JobsUserStateService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    prisma = {
      appUser: { findUnique: jest.fn() },
      profileItemVersion: { findMany: jest.fn() },
      jobsFreeMatchClaim: { findUnique: jest.fn() },
      $executeRaw: jest.fn().mockResolvedValue(1),
      $transaction: jest.fn(),
    };
    service = new JobsUserStateService(
      prisma as unknown as PrismaService,
      logger,
    );
  });

  describe('getPreferences', () => {
    it('returns the preferences object', async () => {
      prisma.appUser.findUnique.mockResolvedValue({
        preferences: { tutorial: { done: true } },
      });

      await expect(service.getPreferences(USER)).resolves.toEqual({
        tutorial: { done: true },
      });
    });

    it.each([[null], [[1, 2]], ['text']])(
      'returns {} for a %p preferences value',
      async (preferences) => {
        prisma.appUser.findUnique.mockResolvedValue({ preferences });

        await expect(service.getPreferences(USER)).resolves.toEqual({});
      },
    );

    it('returns {} for an unknown user', async () => {
      prisma.appUser.findUnique.mockResolvedValue(null);

      await expect(service.getPreferences(USER)).resolves.toEqual({});
    });
  });

  describe('countFilledSections', () => {
    it('counts distinct ACTIVE sections, ignoring empty ABOUT_ME and SKILLS_SUMMARY', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([
        { section_type: SectionType.EXPERIENCE, data: {} },
        { section_type: SectionType.SKILLS, data: { skill_name: 'Go' } },
        {
          section_type: SectionType.ABOUT_ME,
          data: { full_name: '  ', email: '' },
        },
        { section_type: SectionType.SKILLS_SUMMARY, data: { summary: 'Go' } },
      ]);

      await expect(service.countFilledSections(USER)).resolves.toBe(3);
      expect(prisma.profileItemVersion.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: ProfileItemStatus.ACTIVE },
        distinct: ['section_type'],
        select: { section_type: true, data: true },
      });
    });

    it('counts a filled ABOUT_ME', async () => {
      prisma.profileItemVersion.findMany.mockResolvedValue([
        { section_type: SectionType.ABOUT_ME, data: { full_name: 'Ada' } },
      ]);

      await expect(service.countFilledSections(USER)).resolves.toBe(1);
    });
  });

  describe('freeScoresLeft', () => {
    it('counts what is left of the 25 (none used without a row)', async () => {
      prisma.jobsFreeMatchClaim.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ jobs_used: 7 })
        .mockResolvedValueOnce({ jobs_used: 25 })
        .mockResolvedValueOnce({ jobs_used: 30 });

      await expect(service.freeScoresLeft(USER)).resolves.toBe(25);
      await expect(service.freeScoresLeft(USER)).resolves.toBe(18);
      await expect(service.freeScoresLeft(USER)).resolves.toBe(0);
      await expect(service.freeScoresLeft(USER)).resolves.toBe(0);
      expect(prisma.jobsFreeMatchClaim.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { jobs_used: true },
      });
    });

    it('reads through the transaction client when given one', async () => {
      const tx = {
        jobsFreeMatchClaim: {
          findUnique: jest.fn().mockResolvedValue({ jobs_used: 20 }),
        },
      };

      await expect(
        service.freeScoresLeft(USER, tx as unknown as Prisma.TransactionClient),
      ).resolves.toBe(5);
      expect(prisma.jobsFreeMatchClaim.findUnique).not.toHaveBeenCalled();
    });
  });

  describe('setPreference', () => {
    it('merges one key atomically with parameterized jsonb', async () => {
      const value = { queries: ['react'], reasons: {}, fingerprint: 'fp' };

      await service.setPreference(USER, INITIAL_QUERIES_PREFERENCE, value);

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, key, json, user] = prisma.$executeRaw.mock.calls[0];
      const sql = (strings as string[]).join('?');
      expect(sql).toContain('"identity_billing"."app_users"');
      expect(sql).toContain('|| jsonb_build_object(?::text, ?::jsonb)');
      expect(sql).toContain("jsonb_typeof(preferences) = 'object'");
      expect(key).toBe(INITIAL_QUERIES_PREFERENCE);
      expect(JSON.parse(json as string)).toEqual(value);
      expect(user).toBe(USER);
    });

    it('logs when no user row was updated', async () => {
      prisma.$executeRaw.mockResolvedValue(0);

      await service.setPreference(USER, INITIAL_QUERIES_PREFERENCE, {});

      expect(logger.warn).toHaveBeenCalled();
    });
  });

  describe('withBilledOperationLock', () => {
    function lockTx(order: string[]) {
      return {
        $executeRaw: jest.fn().mockImplementation(() => {
          order.push('insert');
          return Promise.resolve(1);
        }),
        $queryRaw: jest.fn().mockImplementation(() => {
          order.push('lock');
          return Promise.resolve([{ '?column?': 1 }]);
        }),
      };
    }

    it('creates the settings row if missing, locks it FOR UPDATE, then runs fn with the transaction', async () => {
      const order: string[] = [];
      const tx = lockTx(order);
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => Promise<unknown>) => callback(tx),
      );
      const fn = jest.fn().mockImplementation(() => {
        order.push('fn');
        return Promise.resolve('result');
      });

      await expect(service.withBilledOperationLock(USER, fn)).resolves.toBe(
        'result',
      );

      expect(order).toEqual(['insert', 'lock', 'fn']);
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // Explicit limits, not Prisma's 5 s timeout and 2 s wait.
      expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
        timeout: 30_000,
        maxWait: 10_000,
      });
      expect(BILLED_OPERATION_TX_TIMEOUT_MS).toBe(RUN_WRITE_TX_TIMEOUT_MS);
      // A race-free create: concurrent first-time callers must not hit P2002.
      const [insertStrings, ...insertParams] = tx.$executeRaw.mock.calls[0];
      const insertSql = (insertStrings as string[]).join('?');
      expect(insertSql).toContain(
        'INSERT INTO "user_content"."jobs_user_settings"',
      );
      expect(insertSql).toContain('ON CONFLICT (auth0_user_id) DO NOTHING');
      expect(insertParams).toEqual([USER]);
      const [strings, ...params] = tx.$queryRaw.mock.calls[0];
      const sql = (strings as string[]).join('?');
      expect(sql).toContain('FROM "user_content"."jobs_user_settings"');
      expect(sql).toContain('WHERE auth0_user_id = ?');
      expect(sql).toContain('FOR UPDATE');
      expect(params).toEqual([USER]);
      expect(fn).toHaveBeenCalledWith(tx);
    });

    it('rethrows an error from fn without catching it inside the transaction', async () => {
      const tx = lockTx([]);
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => Promise<unknown>) => callback(tx),
      );
      const conflict = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        { code: 'P2002', clientVersion: 'test' },
      );

      await expect(
        service.withBilledOperationLock(USER, () => Promise.reject(conflict)),
      ).rejects.toBe(conflict);
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('answers a missing app user (foreign key violation) with 404 ACCOUNT_NOT_FOUND, without running fn', async () => {
      const tx = lockTx([]);
      tx.$executeRaw.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Raw query failed', {
          code: 'P2010',
          clientVersion: 'test',
          meta: {
            driverAdapterError: {
              name: 'DriverAdapterError',
              cause: {
                originalCode: '23503',
                originalMessage: 'violates foreign key constraint',
              },
            },
          },
        }),
      );
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => Promise<unknown>) => callback(tx),
      );
      const fn = jest.fn();

      const error: unknown = await service
        .withBilledOperationLock(USER, fn)
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
      expect((error as HttpException).getResponse()).toEqual({
        statusCode: 404,
        error: 'Not Found',
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Your account could not be found. Sign in again.',
      });
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain(USER);
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(fn).not.toHaveBeenCalled();
    });

    it('rethrows any other error of the settings insert', async () => {
      const tx = lockTx([]);
      const failure = new Prisma.PrismaClientKnownRequestError(
        'Raw query failed',
        {
          code: 'P2010',
          clientVersion: 'test',
          meta: {
            driverAdapterError: {
              name: 'DriverAdapterError',
              cause: { originalCode: '40001' },
            },
          },
        },
      );
      tx.$executeRaw.mockRejectedValue(failure);
      prisma.$transaction.mockImplementation(
        (callback: (client: unknown) => Promise<unknown>) => callback(tx),
      );

      await expect(
        service.withBilledOperationLock(USER, jest.fn()),
      ).rejects.toBe(failure);
    });
  });

  describe('takeFreeScoresTx', () => {
    it('takes them with one bounded upsert in the transaction', async () => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ jobs_used: 12 }]),
      };

      await expect(
        service.takeFreeScoresTx(
          tx as unknown as Prisma.TransactionClient,
          USER,
          5,
        ),
      ).resolves.toBe(true);
      const [sql, ...params] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      const text = sql.join('?');
      expect(text).toContain('ON CONFLICT (auth0_user_id) DO UPDATE');
      expect(text).toContain('jobs_used + EXCLUDED.jobs_used <= ?');
      expect(params).toEqual([USER, 5, 25]);
    });

    it('reports a take over what is left without raising', async () => {
      const tx = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await expect(
        service.takeFreeScoresTx(
          tx as unknown as Prisma.TransactionClient,
          USER,
          3,
        ),
      ).resolves.toBe(false);
    });

    it.each([0, -1, 26, 1.5])(
      'takes nothing for %s scores, with no query',
      async (count) => {
        const tx = { $queryRaw: jest.fn() };

        await expect(
          service.takeFreeScoresTx(
            tx as unknown as Prisma.TransactionClient,
            USER,
            count,
          ),
        ).resolves.toBe(false);
        expect(tx.$queryRaw).not.toHaveBeenCalled();
      },
    );
  });

  describe('giveBackFreeScores', () => {
    it('gives them back, never below none used', async () => {
      const tx = { $executeRaw: jest.fn().mockResolvedValue(1) };

      await service.giveBackFreeScores(
        tx as unknown as Prisma.TransactionClient,
        USER,
        4,
      );

      const [sql, ...params] = tx.$executeRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('?')).toContain('GREATEST(0, jobs_used - ?)');
      expect(params).toEqual([4, USER]);
    });

    it('makes no query for nothing to give back', async () => {
      const tx = { $executeRaw: jest.fn() };

      await service.giveBackFreeScores(
        tx as unknown as Prisma.TransactionClient,
        USER,
        0,
      );

      expect(tx.$executeRaw).not.toHaveBeenCalled();
    });
  });

  describe('activeRuns', () => {
    it('reads every queued or running run, by lane then queue order, with no lease filter', async () => {
      const runs = [{ id: 'mrun-1' }];
      const tx = { jobMatchRun: { findMany: jest.fn() } };
      tx.jobMatchRun.findMany.mockResolvedValue(runs);

      await expect(
        service.activeRuns(tx as unknown as Prisma.TransactionClient, USER),
      ).resolves.toBe(runs);
      const [args] = tx.jobMatchRun.findMany.mock.calls[0] as [
        Prisma.JobMatchRunFindManyArgs,
      ];
      expect(args.where).toEqual({
        auth0_user_id: USER,
        status: { in: ['queued', 'running'] },
      });
      expect(args.orderBy).toEqual([{ lane: 'asc' }, { queue_seq: 'asc' }]);
      expect(args.select).toMatchObject({
        posting_ids: true,
        skipped: true,
        estimated_cost_cents: true,
        lane: true,
      });
    });
  });

  describe('pending postings and reservations', () => {
    const run = (overrides: Record<string, unknown>) => ({
      status: 'queued',
      free: false,
      estimated_cost_cents: null,
      posting_ids: ['a', 'b', 'c'],
      skipped: [] as Prisma.JsonValue,
      ...overrides,
    });

    it('a queued run holds all its postings, a running one those it did not skip', () => {
      const skipped = [
        { postingId: 'b', reason: 'EXTRACTION_FAILED' },
        { postingId: 'z', reason: 'NOT_FOUND' },
        { reason: 'NOT_FOUND' },
        'junk',
      ];

      expect(pendingPostingIds(run({ skipped }))).toEqual(['a', 'b', 'c']);
      expect(pendingPostingIds(run({ status: 'running', skipped }))).toEqual([
        'a',
        'c',
      ]);
      expect([...skippedPostingIds(skipped)]).toEqual(['b', 'z']);
      expect(skippedPostingIds({ not: 'a list' }).size).toBe(0);
    });

    it('maps each pending posting to its run', () => {
      const first = run({ posting_ids: ['a'] });
      const second = run({ status: 'running', posting_ids: ['b', 'c'] });

      const pending = pendingPostings([first, second]);

      expect([...pending.keys()]).toEqual(['a', 'b', 'c']);
      expect(pending.get('a')).toBe(first);
      expect(pending.get('c')).toBe(second);
    });

    it('holds the counted runs and every paid run that ended uncharged', async () => {
      const tx = {
        jobMatchRun: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { free: false, estimated_cost_cents: new Prisma.Decimal(3) },
            ]),
        },
      };

      expect(
        await service.heldCents(
          tx as unknown as Prisma.TransactionClient,
          USER,
          [run({ estimated_cost_cents: new Prisma.Decimal('1.5') })],
        ),
      ).toBe(4.5);
      expect(tx.jobMatchRun.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          free: false,
          charged_at: null,
          status: { in: ['completed', 'failed', 'cancelled'] },
        },
        select: { free: true, estimated_cost_cents: true },
      });
    });

    it('reserves the estimates of paid runs only', () => {
      expect(
        reservedCents([
          run({ estimated_cost_cents: new Prisma.Decimal('1.25') }),
          run({ estimated_cost_cents: new Prisma.Decimal('0.0001') }),
          run({ free: true, estimated_cost_cents: new Prisma.Decimal(9) }),
          run({ estimated_cost_cents: null }),
        ]),
      ).toBe(1.2501);
      expect(reservedCents([])).toBe(0);
    });
  });

  describe('suggestionInFlight', () => {
    const now = new Date('2026-10-08T12:00:00.000Z');

    it.each([
      ['no settings row', null, false],
      ['no suggestion started', { suggest_started_at: null }, false],
      [
        'a suggestion started 30 s ago',
        { suggest_started_at: new Date('2026-10-08T11:59:30.000Z') },
        true,
      ],
      [
        'a suggestion started exactly 2 min ago',
        { suggest_started_at: new Date('2026-10-08T11:58:00.000Z') },
        false,
      ],
      [
        'a suggestion started 5 min ago',
        { suggest_started_at: new Date('2026-10-08T11:55:00.000Z') },
        false,
      ],
    ])('with %s returns %p', (_label, row, expected) => {
      expect(service.suggestionInFlight(row, now)).toBe(expected);
    });
  });
});
