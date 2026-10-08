import type { LoggerService } from '../../../logger/logger.service';
import { JobRunScheduler } from './job-run.scheduler';

describe('JobRunScheduler', () => {
  const logger = { error: jest.fn() };
  const scheduler = new JobRunScheduler(logger as unknown as LoggerService);
  const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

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
});
