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
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new JobsMaintenanceService(
    jobCache as never,
    logger as never,
  );
  return { service, jobCache, logger };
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

  it('schedules a daily cleanup at 03:15 that calls cleanExpired', async () => {
    process.env.NODE_ENV = 'production';
    schedule.mockReturnValue({ stop: jest.fn() });
    const { service, jobCache } = build();

    service.onModuleInit();

    expect(JOBS_MAINTENANCE_CRON).toBe('15 3 * * *');
    expect(schedule).toHaveBeenCalledWith('15 3 * * *', expect.any(Function));

    const run = schedule.mock.calls[0][1] as () => Promise<number | null>;
    await expect(run()).resolves.toBe(3);
    expect(jobCache.cleanExpired).toHaveBeenCalledTimes(1);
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
});
