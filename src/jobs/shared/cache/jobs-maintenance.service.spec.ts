import cron from 'node-cron';
import {
  JOBS_MAINTENANCE_CRON,
  JobsMaintenanceService,
} from './jobs-maintenance.service';

jest.mock('node-cron', () => ({
  __esModule: true,
  default: { schedule: jest.fn() },
}));

function build() {
  const jobCache = { cleanExpired: jest.fn().mockResolvedValue(3) };
  const queryLog = { deleteOlderThan: jest.fn().mockResolvedValue(5) };
  const postings = { deleteUnusedSeenBefore: jest.fn().mockResolvedValue(2) };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new JobsMaintenanceService(
    jobCache as never,
    queryLog as never,
    postings as never,
    logger as never,
  );
  return { service, jobCache, queryLog, postings, logger };
}

describe('JobsMaintenanceService', () => {
  const schedule = cron.schedule as jest.Mock;
  let originalNodeEnv: string | undefined;

  beforeEach(() => {
    originalNodeEnv = process.env.NODE_ENV;
    schedule.mockReset();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  it('schedules nothing under NODE_ENV=test', () => {
    process.env.NODE_ENV = 'test';
    const { service } = build();

    service.onModuleInit();

    expect(schedule).not.toHaveBeenCalled();
  });

  it('schedules a daily cleanup at 03:15 of requirements, the query log and unused postings', async () => {
    process.env.NODE_ENV = 'production';
    schedule.mockReturnValue({ stop: jest.fn() });
    const { service, jobCache, queryLog, postings } = build();

    service.onModuleInit();

    expect(JOBS_MAINTENANCE_CRON).toBe('15 3 * * *');
    expect(schedule).toHaveBeenCalledWith('15 3 * * *', expect.any(Function));

    const run = schedule.mock.calls[0][1] as () => Promise<void>;
    await expect(run()).resolves.toBeUndefined();
    expect(jobCache.cleanExpired).toHaveBeenCalledTimes(1);
    expect(queryLog.deleteOlderThan).toHaveBeenCalledTimes(1);
    expect(postings.deleteUnusedSeenBefore).toHaveBeenCalledTimes(1);
  });

  it('stops the scheduled task on module destroy', async () => {
    process.env.NODE_ENV = 'production';
    const stop = jest.fn();
    schedule.mockReturnValue({ stop });
    const { service } = build();

    service.onModuleInit();
    await service.onModuleDestroy();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('does nothing on destroy when nothing was scheduled', async () => {
    process.env.NODE_ENV = 'test';
    const { service } = build();

    service.onModuleInit();

    await expect(service.onModuleDestroy()).resolves.toBeUndefined();
  });

  it('logs a failed cleanup instead of throwing', async () => {
    const { service, jobCache, logger } = build();
    jobCache.cleanExpired.mockRejectedValueOnce(new Error('db down'));

    await expect(service.cleanExpiredRequirements()).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('db down'),
      expect.anything(),
    );
  });

  it('deletes query-log entries older than 7 days', async () => {
    const { service, queryLog } = build();
    const now = new Date('2026-10-08T03:15:00.000Z');

    await expect(service.cleanOldQueryLog(now)).resolves.toBe(5);
    expect(queryLog.deleteOlderThan).toHaveBeenCalledWith(
      new Date('2026-10-01T03:15:00.000Z'),
    );
  });

  it('logs a failed query-log cleanup instead of throwing', async () => {
    const { service, queryLog, logger } = build();
    queryLog.deleteOlderThan.mockRejectedValueOnce(new Error('db down'));

    await expect(service.cleanOldQueryLog()).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Query log cleanup failed: db down'),
      expect.anything(),
    );
  });

  it('cleans the query log and postings even when the requirements cleanup failed', async () => {
    const { service, jobCache, queryLog, postings } = build();
    jobCache.cleanExpired.mockRejectedValueOnce(new Error('db down'));

    await service.runDailyCleanup();

    expect(queryLog.deleteOlderThan).toHaveBeenCalledTimes(1);
    expect(postings.deleteUnusedSeenBefore).toHaveBeenCalledTimes(1);
  });

  it('deletes postings unseen for 90 days that no feed holds', async () => {
    const { service, postings } = build();
    const now = new Date('2026-10-08T03:15:00.000Z');

    await expect(service.cleanUnusedPostings(now)).resolves.toBe(2);
    expect(postings.deleteUnusedSeenBefore).toHaveBeenCalledWith(
      new Date('2026-07-10T03:15:00.000Z'),
    );
  });

  it('logs how many postings the cleanup deleted, and what it deletes', async () => {
    const { service, logger } = build();

    await service.cleanUnusedPostings();

    expect(logger.log).toHaveBeenCalledWith(
      'Unused posting cleanup: 2 postings deleted (not seen for 90 days, listed by no board, held by no feed)',
    );
  });

  it('logs a failed posting cleanup instead of throwing', async () => {
    const { service, postings, logger } = build();
    postings.deleteUnusedSeenBefore.mockRejectedValueOnce(new Error('db down'));

    await expect(service.cleanUnusedPostings()).resolves.toBeNull();
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Unused posting cleanup failed: db down'),
      expect.anything(),
    );
  });
});
