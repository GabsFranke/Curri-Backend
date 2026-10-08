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
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new JobsMaintenanceService(
    jobCache as never,
    queryLog as never,
    logger as never,
  );
  return { service, jobCache, queryLog, logger };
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

  it('schedules a daily cleanup at 03:15 of requirements and the query log', async () => {
    process.env.NODE_ENV = 'production';
    schedule.mockReturnValue({ stop: jest.fn() });
    const { service, jobCache, queryLog } = build();

    service.onModuleInit();

    expect(JOBS_MAINTENANCE_CRON).toBe('15 3 * * *');
    expect(schedule).toHaveBeenCalledWith('15 3 * * *', expect.any(Function));

    const run = schedule.mock.calls[0][1] as () => Promise<void>;
    await expect(run()).resolves.toBeUndefined();
    expect(jobCache.cleanExpired).toHaveBeenCalledTimes(1);
    expect(queryLog.deleteOlderThan).toHaveBeenCalledTimes(1);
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

  it('cleans the query log even when the requirements cleanup failed', async () => {
    const { service, jobCache, queryLog } = build();
    jobCache.cleanExpired.mockRejectedValueOnce(new Error('db down'));

    await service.runDailyCleanup();

    expect(queryLog.deleteOlderThan).toHaveBeenCalledTimes(1);
  });
});
