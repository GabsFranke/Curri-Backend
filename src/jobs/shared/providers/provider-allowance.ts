import { LoggerService } from '../../../logger/logger.service';
import { JobProviderError } from '../errors/job-errors';
import { readNonNegativeInt } from './http/provider-http-client';

/**
 * How long a provider sits out when its allowance ran out and no refill
 * time is known, when `JOBS_PROVIDER_QUOTA_RECHECK_MS` is unset, 0 or
 * invalid.
 */
export const DEFAULT_QUOTA_RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Furthest a known refill time may be: a monthly quota renews within this.
 * A later one is not trusted and the recheck wait applies instead.
 */
export const MAX_ALLOWANCE_PAUSE_MS = 40 * 24 * 60 * 60 * 1000;

/**
 * One provider's allowance gate, in memory: whether its allowance (a
 * monthly quota, or an hourly or daily cap) lets it search now.
 *
 * When a provider learns that its allowance is used up, it pauses the gate
 * until the allowance refills ({@link exhausted}, {@link pauseUntil}).
 * While the gate is paused, {@link isOpen} is false: the provider's
 * `canSearch` keeps it out of planning and estimates, and its HTTP client
 * sends nothing. After a pause ends, the next real search is the check (a
 * refused request costs nothing on the metered APIs), so nothing is polled.
 *
 * Nothing here reaches the user. A new pause logs one warning and the
 * first check after it ends logs one line; a pause that only extends the
 * running one is kept quietly. Each app instance keeps its own gate, and a
 * restart opens it.
 */
export class ProviderAllowance {
  /** End of the current pause (epoch ms), 0 when none. */
  private pausedUntil = 0;
  /** Whether the end of the last pause is still to be logged. */
  private resumeToLog = false;

  /**
   * @param source - Provider source id, carried by the errors
   * @param label - Name in messages and logs ("Google Jobs (SerpApi)")
   * @param logger - The provider's logger (log lines keep its context)
   * @param recheckMs - Pause when no refill time is known (default
   *   `JOBS_PROVIDER_QUOTA_RECHECK_MS`, else {@link DEFAULT_QUOTA_RECHECK_MS})
   */
  constructor(
    private readonly source: string,
    private readonly label: string,
    private readonly logger: LoggerService,
    readonly recheckMs: number = readNonNegativeInt(
      process.env.JOBS_PROVIDER_QUOTA_RECHECK_MS,
      DEFAULT_QUOTA_RECHECK_MS,
    ) || DEFAULT_QUOTA_RECHECK_MS,
  ) {}

  /**
   * Whether the provider may search at `now` (epoch ms): false while
   * paused. The first call after a pause ends logs that searches resume.
   */
  isOpen(now: number = Date.now()): boolean {
    if (now < this.pausedUntil) {
      return false;
    }
    if (this.resumeToLog) {
      this.resumeToLog = false;
      this.logger.log(`${this.label}: resuming searches`);
    }
    return true;
  }

  /**
   * Pauses searches until `until` (epoch ms). The later of two pauses is
   * kept. A pause that starts while the gate is open logs one warning with
   * `reason`; one that only extends the running pause logs nothing.
   */
  pauseUntil(until: number, reason: string): void {
    const now = Date.now();
    if (!(until > now) || until <= this.pausedUntil) {
      return;
    }
    const isNew = this.pausedUntil <= now;
    this.pausedUntil = until;
    if (isNew) {
      this.resumeToLog = true;
      this.logger.warn(
        `${this.label}: ${reason}; searches paused until ${new Date(until).toISOString()}`,
      );
    }
  }

  /**
   * Records that the allowance is used up and returns the error to throw.
   * Searches pause until `until` (epoch ms) when it is given, in the
   * future and at most {@link MAX_ALLOWANCE_PAUSE_MS} away, else for
   * {@link recheckMs}.
   *
   * @returns a `quota_exhausted` {@link JobProviderError}
   */
  exhausted(reason: string, until?: number): JobProviderError {
    const now = Date.now();
    const refill =
      until !== undefined &&
      Number.isFinite(until) &&
      until > now &&
      until - now <= MAX_ALLOWANCE_PAUSE_MS
        ? until
        : now + this.recheckMs;
    this.pauseUntil(refill, reason);
    return new JobProviderError(
      this.source,
      'quota_exhausted',
      `${this.label} allowance used up: ${reason}`,
    );
  }
}
