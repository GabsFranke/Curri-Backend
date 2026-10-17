import type { LoggerService } from '../../../logger/logger.service';
import { JobRunScheduler } from './job-run.scheduler';

describe('JobRunScheduler', () => {
  const logger = { error: jest.fn(), warn: jest.fn() };
  const scheduler = new JobRunScheduler(logger as unknown as LoggerService);
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

  beforeEach(() => {
    logger.error.mockClear();
    logger.warn.mockClear();
  });

  it('runs the work after the current call returns', async () => {
    const work = jest.fn().mockResolvedValue(undefined);

    scheduler.schedule('Search run 1', work);

    expect(work).not.toHaveBeenCalled();
    await nextTurn();
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('logs a rejecting or throwing worker instead of crashing', async () => {
    scheduler.schedule('Match run 2', () =>
      Promise.reject(new Error('db down')),
    );
    scheduler.schedule('Match run 3', () => {
      throw new Error('sync failure');
    });

    await nextTurn();
    await nextTurn();

    expect(logger.error).toHaveBeenCalledWith(
      'Match run 2 failed: db down',
      expect.any(String),
    );
    expect(logger.error).toHaveBeenCalledWith(
      'Match run 3 failed: sync failure',
      expect.any(String),
    );
  });

  describe('on shutdown', () => {
    let stopping: JobRunScheduler;

    beforeEach(() => {
      stopping = new JobRunScheduler(logger as unknown as LoggerService);
    });

    it('says it is stopping from then on', () => {
      expect(stopping.isStopping).toBe(false);
      stopping.onModuleDestroy();
      expect(stopping.isStopping).toBe(true);
    });

    it('starts no work scheduled after it, with one warn each', async () => {
      const work = jest.fn().mockResolvedValue(undefined);
      stopping.onModuleDestroy();

      stopping.schedule('Search run 4', work);
      stopping.schedule('Match queue (paid lane of user-a)', work);
      await nextTurn();

      expect(work).not.toHaveBeenCalled();
      expect(logger.warn.mock.calls).toEqual([
        ['Search run 4 not started: the app is shutting down'],
        [
          'Match queue (paid lane of user-a) not started: the app is shutting down',
        ],
      ]);
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('starts no work scheduled before it that had not started yet', async () => {
      const work = jest.fn().mockResolvedValue(undefined);

      stopping.schedule('Search run 5', work);
      stopping.onModuleDestroy();
      await nextTurn();

      expect(work).not.toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalledWith(
        'Search run 5 not started: the app is shutting down',
      );
    });

    it('leaves work already running alone', async () => {
      let finish!: () => void;
      let finished = false;
      const work = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = () => {
              finished = true;
              resolve();
            };
          }),
      );

      stopping.schedule('Match run 6', work);
      await nextTurn();
      expect(work).toHaveBeenCalledTimes(1);

      stopping.onModuleDestroy();
      finish();
      await nextTurn();

      expect(finished).toBe(true);
      expect(logger.warn).not.toHaveBeenCalled();
      expect(logger.error).not.toHaveBeenCalled();
    });
  });
});
