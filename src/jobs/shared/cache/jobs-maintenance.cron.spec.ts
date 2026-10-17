import cron from 'node-cron';
import {
  JOBS_MAINTENANCE_CRON,
  JobsMaintenanceCron,
} from './jobs-maintenance.cron';

jest.mock('node-cron', () => ({
  __esModule: true,
  default: { schedule: jest.fn() },
}));

function build() {
  const maintenance = {
    runDailyCleanup: jest.fn().mockResolvedValue(undefined),
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const maintenanceCron = new JobsMaintenanceCron(
    maintenance as never,
    logger as never,
  );
  return { maintenanceCron, maintenance, logger };
}

describe('JobsMaintenanceCron', () => {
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
    const { maintenanceCron } = build();

    maintenanceCron.onModuleInit();

    expect(schedule).not.toHaveBeenCalled();
  });

  it('schedules the daily cleanup at 03:15', async () => {
    process.env.NODE_ENV = 'production';
    schedule.mockReturnValue({ stop: jest.fn() });
    const { maintenanceCron, maintenance, logger } = build();

    maintenanceCron.onModuleInit();

    expect(JOBS_MAINTENANCE_CRON).toBe('15 3 * * *');
    expect(schedule).toHaveBeenCalledWith('15 3 * * *', expect.any(Function));
    expect(logger.log).toHaveBeenCalledWith(
      'Jobs cache cleanup scheduled (15 3 * * *, best effort)',
    );

    const run = schedule.mock.calls[0][1] as () => Promise<void>;
    await expect(run()).resolves.toBeUndefined();
    expect(maintenance.runDailyCleanup).toHaveBeenCalledTimes(1);
  });

  it('stops the scheduled task on module destroy', async () => {
    process.env.NODE_ENV = 'production';
    const stop = jest.fn();
    schedule.mockReturnValue({ stop });
    const { maintenanceCron } = build();

    maintenanceCron.onModuleInit();
    await maintenanceCron.onModuleDestroy();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('does nothing on destroy when nothing was scheduled', async () => {
    process.env.NODE_ENV = 'test';
    const { maintenanceCron } = build();

    maintenanceCron.onModuleInit();

    await expect(maintenanceCron.onModuleDestroy()).resolves.toBeUndefined();
  });
});
