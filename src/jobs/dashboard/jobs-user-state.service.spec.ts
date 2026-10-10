import { HttpException } from '@nestjs/common';
import { Prisma, ProfileItemStatus, SectionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import {
  INITIAL_QUERIES_PREFERENCE,
  JobsUserStateService,
  pendingPostingIds,
  pendingPostings,
  reservedCents,
  skippedPostingIds,
} from './jobs-user-state.service';

const USER = 'auth0|user-1';

describe('JobsUserStateService', () => {
  let prisma: {
    appUser: { findUnique: jest.Mock };
    profileItemVersion: { findMany: jest.Mock };
    jobsFreeMatchClaim: {
      findUnique: jest.Mock;
      create: jest.Mock;
      deleteMany: jest.Mock;
    };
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
      jobsFreeMatchClaim: {
        findUnique: jest.fn(),
        create: jest.fn(),
        deleteMany: jest.fn(),
      },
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

  describe('free match claim', () => {
    it('reports the free match as used when a claim row exists', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValueOnce({
        auth0_user_id: USER,
      });
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValueOnce(null);

      await expect(service.isFreeMatchUsed(USER)).resolves.toBe(true);
      await expect(service.isFreeMatchUsed(USER)).resolves.toBe(false);
    });

    it('claims by inserting the row', async () => {
      prisma.jobsFreeMatchClaim.create.mockResolvedValue({});

      await expect(service.claimFreeMatch(USER)).resolves.toBe(true);
      expect(prisma.jobsFreeMatchClaim.create).toHaveBeenCalledWith({
        data: { auth0_user_id: USER },
      });
    });

    it('reports an existing claim (P2002) as already used', async () => {
      prisma.jobsFreeMatchClaim.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );

      await expect(service.claimFreeMatch(USER)).resolves.toBe(false);
    });

    it('propagates other database errors', async () => {
      prisma.jobsFreeMatchClaim.create.mockRejectedValue(new Error('down'));

      await expect(service.claimFreeMatch(USER)).rejects.toThrow('down');
    });

    it('releases by deleting the row, idempotently', async () => {
      prisma.jobsFreeMatchClaim.deleteMany.mockResolvedValue({ count: 0 });

      await service.releaseFreeMatch(USER);

      expect(prisma.jobsFreeMatchClaim.deleteMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
      });
    });
  });

  describe('setPreference', () => {
    it('merges one key atomically with parameterized jsonb', async () => {
      const value = { profileQueries: ['react'], aiQueries: [] };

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

  describe('claimPendingPreference', () => {
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('sets a pending marker with one conditional update and reports the claim', async () => {
      jest.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 9, 7, 12, 0, 0));

      const claimed = await service.claimPendingPreference(
        USER,
        INITIAL_QUERIES_PREFERENCE,
        120_000,
      );

      expect(claimed).toBe(true);
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
      const [strings, ...params] = prisma.$executeRaw.mock.calls[0];
      const sql = (strings as string[]).join('?');
      expect(sql).toContain('|| jsonb_build_object(?::text, ?::jsonb)');
      // Only when the key is absent, or holds a stale pending marker.
      expect(sql).toContain('preferences -> ?::text IS NULL');
      expect(sql).toContain("->> 'pending' = 'true'");
      expect(sql).toContain("->> 'pendingSince', '') < ?");
      expect(params).toContain(USER);
      expect(params).toContain(INITIAL_QUERIES_PREFERENCE);
      expect(params).toContain('2026-10-07T11:58:00.000Z');
      expect(params).toContain(
        JSON.stringify({
          pending: true,
          pendingSince: '2026-10-07T12:00:00.000Z',
        }),
      );
    });

    it('reports a lost claim when no row was updated', async () => {
      prisma.$executeRaw.mockResolvedValue(0);

      await expect(
        service.claimPendingPreference(USER, INITIAL_QUERIES_PREFERENCE, 1000),
      ).resolves.toBe(false);
    });
  });

  describe('releasePendingPreference', () => {
    it('removes the key only while it holds a pending marker', async () => {
      await service.releasePendingPreference(USER, INITIAL_QUERIES_PREFERENCE);

      const [strings, ...params] = prisma.$executeRaw.mock.calls[0];
      const sql = (strings as string[]).join('?');
      expect(sql).toContain('SET preferences = preferences - ?::text');
      expect(sql).toContain("->> 'pending' = 'true'");
      expect(params).toEqual(
        expect.arrayContaining([USER, INITIAL_QUERIES_PREFERENCE]),
      );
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
          meta: { code: '23503', message: 'violates foreign key constraint' },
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
        { code: 'P2010', clientVersion: 'test', meta: { code: '40001' } },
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

  describe('claimFreeMatchTx', () => {
    it('claims with one conditional insert in the transaction', async () => {
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([{ auth0_user_id: USER }]),
      };

      await expect(
        service.claimFreeMatchTx(
          tx as unknown as Prisma.TransactionClient,
          USER,
        ),
      ).resolves.toBe(true);
      const [sql, ...params] = tx.$queryRaw.mock.calls[0] as [
        TemplateStringsArray,
        ...unknown[],
      ];
      expect(sql.join('?')).toContain('ON CONFLICT (auth0_user_id) DO NOTHING');
      expect(params).toEqual([USER]);
      expect(prisma.jobsFreeMatchClaim.create).not.toHaveBeenCalled();
    });

    it('reports a claim already taken without raising', async () => {
      const tx = { $queryRaw: jest.fn().mockResolvedValue([]) };

      await expect(
        service.claimFreeMatchTx(
          tx as unknown as Prisma.TransactionClient,
          USER,
        ),
      ).resolves.toBe(false);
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
