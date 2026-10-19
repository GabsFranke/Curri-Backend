import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { MATCH_CHARGE_DESCRIPTION } from '../core/jobs-dashboard.constants';
import type { JobsBillingService } from '../jobs-billing.service';
import type { JobsUserStateService } from '../jobs-user-state.service';
import {
  MatchRunSettlementService,
  matchRunChargeKey,
} from './match-run-settlement.service';

const USER = 'auth0|settle';
const USAGE = [
  { model: 'quality-model', promptTokens: 1000, completionTokens: 100 },
  { model: 'fast-model', promptTokens: 400, completionTokens: 60 },
];

const runRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'run-1',
  auth0_user_id: USER,
  origin: 'auto',
  search_run_id: 'search-1',
  free: false,
  charged_at: null,
  scored: 2,
  cached_jobs: 1,
  usage: USAGE,
  // The cost the user agreed to.
  estimated_cost_cents: new Decimal(2.5),
  ...overrides,
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
    meta: { target: ['idempotency_key'] },
  });

describe('MatchRunSettlementService', () => {
  let prisma: {
    jobMatchRun: Record<'findUnique' | 'findMany' | 'updateMany', jest.Mock>;
    transaction: { findUnique: jest.Mock };
    $transaction: jest.Mock;
  };
  /** The free settle's transaction client. */
  let tx: {
    jobMatchRun: Record<'updateMany' | 'findUniqueOrThrow', jest.Mock>;
  };
  let billing: { chargeUsage: jest.Mock };
  let userState: { giveBackFreeScores: jest.Mock };
  let logger: Record<'log' | 'warn' | 'error', jest.Mock>;
  let service: MatchRunSettlementService;

  beforeEach(() => {
    prisma = {
      jobMatchRun: {
        findUnique: jest.fn().mockResolvedValue(runRow()),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      transaction: { findUnique: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(),
    };
    tx = {
      jobMatchRun: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest
          .fn()
          .mockResolvedValue({ auth0_user_id: USER, total: 10, scored: 4 }),
      },
    };
    prisma.$transaction.mockImplementation(
      (callback: (client: unknown) => Promise<unknown>) => callback(tx),
    );
    billing = {
      chargeUsage: jest.fn().mockResolvedValue({
        free: false,
        costCents: 1.25,
        promptTokens: 1400,
        completionTokens: 160,
      }),
    };
    userState = {
      giveBackFreeScores: jest.fn().mockResolvedValue(undefined),
    };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    service = new MatchRunSettlementService(
      prisma as unknown as PrismaService,
      billing as unknown as JobsBillingService,
      userState as unknown as JobsUserStateService,
      logger as unknown as LoggerService,
    );
  });

  describe('chargeOnce', () => {
    it('deducts the stored usage under the run key, then records the charge where charged_at IS NULL', async () => {
      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        USAGE,
        MATCH_CHARGE_DESCRIPTION,
        expect.objectContaining({
          matchRunId: 'run-1',
          origin: 'auto',
          searchRunId: 'search-1',
          jobsMatched: 2,
        }),
        { idempotencyKey: 'jobs-match-run:run-1', maxCostCents: 2.5 },
      );
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({
          charged_at: expect.any(Date),
          cost_cents: 1.25,
          prompt_tokens: 1400,
          completion_tokens: 160,
          charge_error: null,
        }),
      });
      expect(billing.chargeUsage.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.jobMatchRun.updateMany.mock.invocationCallOrder[0],
      );
    });

    it('caps the deduction at the estimate the user agreed to, recording the amount deducted and the actual tokens', async () => {
      // The billing deducted the cap: the usage cost more than agreed.
      billing.chargeUsage.mockResolvedValue({
        free: false,
        costCents: 2.5,
        promptTokens: 1400,
        completionTokens: 160,
      });

      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        USAGE,
        MATCH_CHARGE_DESCRIPTION,
        expect.anything(),
        { idempotencyKey: 'jobs-match-run:run-1', maxCostCents: 2.5 },
      );
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({
          cost_cents: 2.5,
          prompt_tokens: 1400,
          completion_tokens: 160,
        }),
      });
    });

    it('charges a paid run with no estimate uncapped, with a warning', async () => {
      prisma.jobMatchRun.findUnique.mockResolvedValue(
        runRow({ estimated_cost_cents: null }),
      );

      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        USAGE,
        MATCH_CHARGE_DESCRIPTION,
        expect.anything(),
        { idempotencyKey: 'jobs-match-run:run-1' },
      );
      expect(logger.warn).toHaveBeenCalledWith(
        'Paid match run run-1 has no estimate; charging its usage uncapped',
      );
    });

    it('records a charge already made under the run key without deducting again', async () => {
      prisma.transaction.findUnique.mockResolvedValue({
        amount_cents: new Decimal(-1.25),
      });

      await service.chargeOnce('run-1');

      expect(prisma.transaction.findUnique).toHaveBeenCalledWith({
        where: { idempotency_key: matchRunChargeKey('run-1') },
        select: { amount_cents: true },
      });
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({
          charged_at: expect.any(Date),
          cost_cents: 1.25,
          charge_error: null,
        }),
      });
    });

    it('reads the amount back when a concurrent charge emptied the balance and nothing was deducted', async () => {
      prisma.transaction.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ amount_cents: new Decimal(-1.25) });
      billing.chargeUsage.mockResolvedValue({
        free: false,
        costCents: 0,
        promptTokens: 1400,
        completionTokens: 160,
      });

      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
      expect(prisma.transaction.findUnique).toHaveBeenCalledTimes(2);
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({ cost_cents: 1.25 }),
      });
    });

    it('records 0 when nothing could be deducted and no charge exists under the key', async () => {
      billing.chargeUsage.mockResolvedValue({
        free: false,
        costCents: 0,
        promptTokens: 1400,
        completionTokens: 160,
      });

      await service.chargeOnce('run-1');

      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({
          charged_at: expect.any(Date),
          cost_cents: 0,
        }),
      });
    });

    it('treats a duplicate key as already charged and records that amount', async () => {
      billing.chargeUsage.mockRejectedValue(uniqueViolation());
      prisma.transaction.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ amount_cents: new Decimal(-1.25) });

      await service.chargeOnce('run-1');

      expect(prisma.transaction.findUnique).toHaveBeenCalledWith({
        where: { idempotency_key: matchRunChargeKey('run-1') },
        select: { amount_cents: true },
      });
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({
          cost_cents: 1.25,
          prompt_tokens: 1400,
          completion_tokens: 160,
        }),
      });
    });

    it('keeps charged_at NULL and stores charge_error when billing fails', async () => {
      billing.chargeUsage.mockRejectedValue(new Error('billing down'));

      await service.chargeOnce('run-1');

      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledTimes(1);
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: { charge_error: 'billing down' },
      });
      expect(logger.error).toHaveBeenCalled();
    });

    it.each([
      ['free', { free: true }],
      ['already charged', { charged_at: new Date() }],
    ])('leaves a %s run alone', async (_label, overrides) => {
      prisma.jobMatchRun.findUnique.mockResolvedValue(runRow(overrides));

      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(prisma.jobMatchRun.updateMany).not.toHaveBeenCalled();
    });

    it('records a run without usage as charged at 0 without a deduction', async () => {
      prisma.jobMatchRun.findUnique.mockResolvedValue(runRow({ usage: [] }));

      await service.chargeOnce('run-1');

      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({ cost_cents: 0, prompt_tokens: 0 }),
      });
    });

    it('never throws', async () => {
      prisma.jobMatchRun.findUnique.mockRejectedValue(new Error('db down'));

      await expect(service.chargeOnce('run-1')).resolves.toBeUndefined();
      expect(logger.error).toHaveBeenCalled();
    });
  });

  describe('settleFree', () => {
    it('records the run as settled once and gives back the free scores of the jobs it did not score', async () => {
      await expect(service.settleFree('run-1')).resolves.toBe(6);

      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'run-1',
          free: true,
          charged_at: null,
          status: { in: ['completed', 'failed', 'cancelled'] },
        },
        data: { charged_at: expect.any(Date), cost_cents: 0 },
      });
      expect(userState.giveBackFreeScores).toHaveBeenCalledWith(tx, USER, 6);
      expect(logger.log).toHaveBeenCalledTimes(1);
    });

    it('keeps a free score for every job scored, cached or not', async () => {
      tx.jobMatchRun.findUniqueOrThrow.mockResolvedValue({
        auth0_user_id: USER,
        total: 3,
        scored: 3,
      });

      await expect(service.settleFree('run-1')).resolves.toBe(0);
      expect(userState.giveBackFreeScores).toHaveBeenCalledWith(tx, USER, 0);
      expect(logger.log).not.toHaveBeenCalled();
    });

    it('gives nothing back for a run settled already (a second settle)', async () => {
      tx.jobMatchRun.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.settleFree('run-1')).resolves.toBe(0);
      expect(tx.jobMatchRun.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(userState.giveBackFreeScores).not.toHaveBeenCalled();
    });

    it('never throws: a failed settle is logged', async () => {
      prisma.$transaction.mockRejectedValue(new Error('down'));

      await expect(service.settleFree('run-1')).resolves.toBe(0);
      expect(logger.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('settleEnded', () => {
    it('settles a free run on its free scores, and charges a paid run', async () => {
      await service.settleEnded({ id: 'run-1', free: true });
      await service.settleEnded({ id: 'run-1', free: false });

      expect(userState.giveBackFreeScores).toHaveBeenCalledWith(tx, USER, 6);
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
    });

    it('records a paid run that never ran as charged 0, with no deduction', async () => {
      prisma.jobMatchRun.findUnique.mockResolvedValue(
        runRow({ scored: 0, usage: [] }),
      );

      await service.settleEnded({ id: 'run-1', free: false });

      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: { id: 'run-1', charged_at: null },
        data: expect.objectContaining({ cost_cents: 0 }),
      });
    });
  });

  describe('recoverExpired', () => {
    const now = new Date('2026-10-08T10:00:00Z');

    it('fails each lapsed running run by compare-and-set and settles only the runs it won (queued runs wait)', async () => {
      prisma.jobMatchRun.findMany
        .mockResolvedValueOnce([
          { id: 'won', free: true },
          { id: 'lost', free: true },
        ])
        .mockResolvedValueOnce([]);
      prisma.jobMatchRun.updateMany.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve({ count: where.id === 'won' ? 1 : 0 }),
      );

      await service.recoverExpired(USER, now);

      expect(prisma.jobMatchRun.findMany).toHaveBeenNthCalledWith(1, {
        where: {
          auth0_user_id: USER,
          status: 'running',
          OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
        },
        select: { id: true, free: true },
      });
      expect(prisma.jobMatchRun.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'won',
          status: 'running',
          OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
        },
        data: {
          status: 'failed',
          error: 'INTERRUPTED',
          finished_at: now,
          lease_expires_at: null,
        },
      });
      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'won' }),
        }),
      );
      expect(userState.giveBackFreeScores).toHaveBeenCalledTimes(1);
    });

    it('settles every terminal run not settled yet: charges a paid one, gives a free one its unused free scores back', async () => {
      prisma.jobMatchRun.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([
          { id: 'unpaid-1', free: false },
          { id: 'free-1', free: true },
          { id: 'unpaid-2', free: false },
        ]);
      prisma.jobMatchRun.findUnique.mockImplementation(
        ({ where }: { where: { id: string } }) =>
          Promise.resolve(runRow({ id: where.id })),
      );

      await service.recoverExpired(USER, now);

      expect(prisma.jobMatchRun.findMany).toHaveBeenNthCalledWith(2, {
        where: {
          auth0_user_id: USER,
          charged_at: null,
          status: { in: ['completed', 'failed', 'cancelled'] },
        },
        select: { id: true, free: true },
      });
      expect(
        billing.chargeUsage.mock.calls.map(([, , , , options]) => options),
      ).toEqual([
        { idempotencyKey: 'jobs-match-run:unpaid-1', maxCostCents: 2.5 },
        { idempotencyKey: 'jobs-match-run:unpaid-2', maxCostCents: 2.5 },
      ]);
      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledTimes(1);
      expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'free-1',
            free: true,
            charged_at: null,
          }),
        }),
      );
      expect(userState.giveBackFreeScores).toHaveBeenCalledTimes(1);
    });
  });
});
