import { LoggerService } from '../../../logger/logger.service';
import { JobProviderError } from '../errors/job-errors';
import {
  DEFAULT_QUOTA_RECHECK_MS,
  MAX_ALLOWANCE_PAUSE_MS,
  ProviderAllowance,
} from './provider-allowance';

const T0 = new Date('2026-10-14T12:00:00.000Z').getTime();
const HOUR = 60 * 60 * 1000;

const logger = {
  warn: jest.fn(),
  log: jest.fn(),
  error: jest.fn(),
  debug: jest.fn(),
};

function allowance(recheckMs?: number): ProviderAllowance {
  return new ProviderAllowance(
    'board',
    'Board API',
    logger as unknown as LoggerService,
    recheckMs,
  );
}

describe('ProviderAllowance', () => {
  const env = { ...process.env };

  beforeEach(() => {
    jest.useFakeTimers({ now: T0 });
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
    process.env = { ...env };
  });

  it('is open until paused, closed while paused, and open again after', () => {
    const gate = allowance();
    expect(gate.isOpen()).toBe(true);

    gate.pauseUntil(T0 + HOUR, 'monthly searches used up');

    expect(gate.isOpen()).toBe(false);
    expect(gate.isOpen(T0 + HOUR - 1)).toBe(false);
    expect(gate.isOpen(T0 + HOUR)).toBe(true);
  });

  it('keeps the later of two pauses', () => {
    const gate = allowance();

    gate.pauseUntil(T0 + 2 * HOUR, 'first');
    gate.pauseUntil(T0 + HOUR, 'second');
    expect(gate.isOpen(T0 + HOUR)).toBe(false);

    gate.pauseUntil(T0 + 3 * HOUR, 'third');
    expect(gate.isOpen(T0 + 2 * HOUR)).toBe(false);
    expect(gate.isOpen(T0 + 3 * HOUR)).toBe(true);
  });

  it('logs one warning per pause and one line when searches resume', () => {
    const gate = allowance();

    gate.pauseUntil(T0 + HOUR, 'monthly searches used up');
    gate.pauseUntil(T0 + 2 * HOUR, 'monthly searches used up');
    gate.isOpen();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'Board API: monthly searches used up; searches paused until 2026-10-14T13:00:00.000Z',
    );
    expect(logger.log).not.toHaveBeenCalled();

    jest.setSystemTime(T0 + 2 * HOUR);
    expect(gate.isOpen()).toBe(true);
    expect(gate.isOpen()).toBe(true);
    expect(logger.log).toHaveBeenCalledTimes(1);
    expect(logger.log).toHaveBeenCalledWith('Board API: resuming searches');

    gate.pauseUntil(T0 + 3 * HOUR, 'hourly cap');
    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it('ignores a pause that has already ended', () => {
    const gate = allowance();

    gate.pauseUntil(T0 - 1, 'too late');

    expect(gate.isOpen()).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(logger.log).not.toHaveBeenCalled();
  });

  describe('exhausted', () => {
    it('pauses until the refill time and returns a quota_exhausted error', () => {
      const gate = allowance();
      const renewal = T0 + 30 * 24 * HOUR;

      const error = gate.exhausted('run out of searches', renewal);

      expect(error).toBeInstanceOf(JobProviderError);
      expect(error).toMatchObject({
        provider: 'board',
        kind: 'quota_exhausted',
        notSent: false,
        message: 'Board API allowance used up: run out of searches',
      });
      expect(gate.isOpen(renewal - 1)).toBe(false);
      expect(gate.isOpen(renewal)).toBe(true);
    });

    it.each([
      ['missing', undefined],
      ['past', T0 - HOUR],
      ['too far', T0 + MAX_ALLOWANCE_PAUSE_MS + 1],
      ['not a number', Number.NaN],
    ])('pauses for the recheck wait when the refill time is %s', (_, until) => {
      const gate = allowance(2 * HOUR);

      gate.exhausted('credits ran out', until);

      expect(gate.isOpen(T0 + 2 * HOUR - 1)).toBe(false);
      expect(gate.isOpen(T0 + 2 * HOUR)).toBe(true);
    });

    it('accepts a refill time exactly as far as the cap', () => {
      const gate = allowance(HOUR);

      gate.exhausted('monthly quota', T0 + MAX_ALLOWANCE_PAUSE_MS);

      expect(gate.isOpen(T0 + MAX_ALLOWANCE_PAUSE_MS - 1)).toBe(false);
    });
  });

  describe('recheck wait', () => {
    it(`is ${DEFAULT_QUOTA_RECHECK_MS / HOUR} hours by default`, () => {
      delete process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS;

      expect(allowance().recheckMs).toBe(6 * HOUR);
    });

    it('reads JOBS_PROVIDER_QUOTA_RECHECK_MS, falling back on 0 or garbage', () => {
      process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS = '900000';
      expect(allowance().recheckMs).toBe(900_000);

      for (const raw of ['0', '-5', 'soon', ' ']) {
        process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS = raw;
        expect(allowance().recheckMs).toBe(DEFAULT_QUOTA_RECHECK_MS);
      }
    });
  });
});
