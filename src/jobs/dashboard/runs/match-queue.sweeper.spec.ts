import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { MatchQueueService } from './match-queue.service';
import {
  MATCH_QUEUE_SWEEP_MAX_USERS,
  MatchQueueSweeper,
} from './match-queue.sweeper';

describe('MatchQueueSweeper', () => {
  const now = new Date('2026-10-10T12:00:00.000Z');
  let prisma: { jobMatchRun: { findMany: jest.Mock } };
  let queue: { recover: jest.Mock };
  let logger: Record<'log' | 'error', jest.Mock>;
  let sweeper: MatchQueueSweeper;

  beforeEach(() => {
    prisma = {
      jobMatchRun: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { auth0_user_id: 'user-a' },
            { auth0_user_id: 'user-b' },
          ]),
      },
    };
    queue = { recover: jest.fn().mockResolvedValue(undefined) };
    logger = { log: jest.fn(), error: jest.fn() };
    sweeper = new MatchQueueSweeper(
      prisma as unknown as PrismaService,
      queue as unknown as MatchQueueService,
      logger as unknown as LoggerService,
    );
  });

  it('finds users with a lapsed running run or a run queued over 30 s, and recovers each', async () => {
    expect(await sweeper.sweep(now)).toBe(2);

    expect(prisma.jobMatchRun.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            status: 'running',
            OR: [{ lease_expires_at: null }, { lease_expires_at: { lt: now } }],
          },
          {
            status: 'queued',
            created_at: { lt: new Date('2026-10-10T11:59:30.000Z') },
          },
        ],
      },
      distinct: ['auth0_user_id'],
      select: { auth0_user_id: true },
      take: MATCH_QUEUE_SWEEP_MAX_USERS,
    });
    expect(queue.recover.mock.calls).toEqual([['user-a'], ['user-b']]);
  });

  it('logs a failed user and goes on, and never throws', async () => {
    queue.recover.mockRejectedValueOnce(new Error('deadlock'));

    expect(await sweeper.sweep(now)).toBe(2);
    expect(queue.recover).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('user-a failed: deadlock'),
      expect.any(String),
    );

    prisma.jobMatchRun.findMany.mockRejectedValue(new Error('down'));
    expect(await sweeper.sweep(now)).toBe(0);
  });

  it('is not scheduled under NODE_ENV=test', () => {
    sweeper.onModuleInit();

    expect(logger.log).not.toHaveBeenCalled();
  });
});
