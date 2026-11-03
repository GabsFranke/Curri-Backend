import { BadRequestException } from '@nestjs/common';
import type { PrismaService } from '../../../database/prisma.service';
import type { JobsUserStateService } from '../jobs-user-state.service';
import type { MatchRunSettlementService } from '../runs/match-run-settlement.service';
import type { PutScoreSettingsRequestDto } from './dto/score-settings.dto';
import { ScoreSettingsService } from './score-settings.service';
import { toScoreSettings } from './score-settings.util';

const USER = 'auth0|settings';
const CREATED = new Date('2026-10-01T10:00:00.000Z');
const SAVED = new Date('2026-10-05T10:00:00.000Z');

describe('toScoreSettings', () => {
  it('is on with a $1.00 limit and never saved without a row', () => {
    expect(toScoreSettings(null)).toEqual({
      autoScore: true,
      limitCents: 100,
      updatedAt: null,
    });
  });

  it('reads a row, clamping a stored limit to 10..500', () => {
    expect(
      toScoreSettings({
        auto_score: false,
        auto_score_limit_cents: 250,
        score_settings_updated_at: SAVED,
      }),
    ).toEqual({ autoScore: false, limitCents: 250, updatedAt: SAVED });
    for (const [stored, read] of [
      [1, 10],
      [9999, 500],
    ]) {
      expect(
        toScoreSettings({
          auto_score: true,
          auto_score_limit_cents: stored,
          score_settings_updated_at: null,
        }).limitCents,
      ).toBe(read);
    }
  });
});

describe('ScoreSettingsService', () => {
  let row: Record<string, unknown>;
  let queuedAuto: Array<{ id: string; free: boolean; selection: unknown }>;
  let tx: {
    jobsUserSettings: { findUniqueOrThrow: jest.Mock; update: jest.Mock };
    jobMatchRun: { findMany: jest.Mock; updateMany: jest.Mock };
  };
  let prisma: { jobsUserSettings: { findUnique: jest.Mock } };
  let userState: { withBilledOperationLock: jest.Mock };
  let settlement: { settleEnded: jest.Mock };
  let committed: boolean;
  let service: ScoreSettingsService;

  beforeEach(() => {
    committed = false;
    queuedAuto = [
      { id: 'auto-1', free: false, selection: { kind: 'auto' } },
      { id: 'auto-2', free: false, selection: { kind: 'auto' } },
      { id: 'auto-free', free: true, selection: { kind: 'auto' } },
      // The automatic free match an older search run queued: it stays.
      { id: 'old-free-match', free: true, selection: { kind: 'ids' } },
    ];
    row = {
      auth0_user_id: USER,
      auto_score: true,
      auto_score_limit_cents: 100,
      score_settings_updated_at: null,
      created_at: CREATED,
      updated_at: CREATED,
    };
    tx = {
      jobsUserSettings: {
        findUniqueOrThrow: jest.fn(() => Promise.resolve({ ...row })),
        update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          Object.assign(row, data);
          return Promise.resolve({ ...row });
        }),
      },
      jobMatchRun: {
        findMany: jest.fn(() => Promise.resolve(queuedAuto)),
        updateMany: jest.fn(({ where }: { where: { id: string } }) =>
          Promise.resolve({ count: where.id === 'auto-2' ? 0 : 1 }),
        ),
      },
    };
    prisma = {
      jobsUserSettings: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    userState = {
      withBilledOperationLock: jest.fn(
        async (_user: string, fn: (t: unknown) => Promise<unknown>) => {
          const result = await fn(tx);
          committed = true;
          return result;
        },
      ),
    };
    settlement = {
      settleEnded: jest.fn(() => {
        expect(committed).toBe(true);
        return Promise.resolve();
      }),
    };
    service = new ScoreSettingsService(
      prisma as unknown as PrismaService,
      userState as unknown as JobsUserStateService,
      settlement as unknown as MatchRunSettlementService,
    );
  });

  it('reports the defaults with the bounds when nothing was saved', async () => {
    expect(await service.get(USER)).toEqual({
      autoScore: true,
      limitCents: 100,
      minLimitCents: 10,
      maxLimitCents: 500,
      maxJobsPerSearch: 200,
      updatedAt: null,
    });
  });

  it('saves the fields sent under the lock, stamps the time and keeps the draft updated_at', async () => {
    const before = Date.now();

    const saved = await service.put(USER, { limitCents: 250 });

    expect(userState.withBilledOperationLock).toHaveBeenCalledWith(
      USER,
      expect.any(Function),
    );
    const [{ data }] = tx.jobsUserSettings.update.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(data).toEqual({
      auto_score: true,
      auto_score_limit_cents: 250,
      score_settings_updated_at: expect.any(Date),
      updated_at: CREATED,
    });
    expect(
      (data.score_settings_updated_at as Date).getTime(),
    ).toBeGreaterThanOrEqual(before);
    expect(saved).toMatchObject({
      autoScore: true,
      limitCents: 250,
      cancelledRunIds: [],
    });
    expect(saved.updatedAt).not.toBeNull();
    expect(tx.jobMatchRun.findMany).not.toHaveBeenCalled();
  });

  it('turning auto-score off cancels the queued auto-score runs it wins, free ones too, settling them after commit', async () => {
    const saved = await service.put(USER, { autoScore: false });

    expect(tx.jobMatchRun.findMany).toHaveBeenCalledWith({
      where: { auth0_user_id: USER, status: 'queued', origin: 'auto' },
      select: { id: true, free: true, selection: true },
    });
    expect(tx.jobMatchRun.updateMany).toHaveBeenCalledWith({
      where: { id: 'auto-1', status: 'queued' },
      data: {
        status: 'cancelled',
        error: 'AUTO_SCORE_OFF',
        finished_at: expect.any(Date),
      },
    });
    // auto-2 was claimed meanwhile: it runs, and its worker checks again.
    expect(saved.cancelledRunIds).toEqual(['auto-1', 'auto-free']);
    expect(tx.jobMatchRun.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'old-free-match' }),
      }),
    );
    expect(settlement.settleEnded).toHaveBeenCalledTimes(2);
    expect(settlement.settleEnded).toHaveBeenCalledWith({
      id: 'auto-1',
      free: false,
    });
    // A free auto-score run gives its free scores back.
    expect(settlement.settleEnded).toHaveBeenCalledWith({
      id: 'auto-free',
      free: true,
    });
    expect(saved.autoScore).toBe(false);
  });

  it.each([{}, { limitCents: null }, { autoScore: null, limitCents: null }])(
    'answers 400 when neither field is sent (null counting as not sent): %p',
    async (request) => {
      await expect(
        service.put(USER, request as unknown as PutScoreSettingsRequestDto),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(userState.withBilledOperationLock).not.toHaveBeenCalled();
    },
  );
});
