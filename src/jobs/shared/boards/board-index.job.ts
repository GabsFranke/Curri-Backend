import { randomUUID } from 'crypto';
import { Injectable } from '@nestjs/common';
import { LoggerService } from '../../../logger/logger.service';
import { type Heartbeat, startHeartbeat } from '../../dashboard/runs/run-lease';
import { JobsMaintenanceService } from '../cache/jobs-maintenance.service';
import {
  BackgroundLeaseService,
  BoardLeaseLostError,
  type LeaseGrant,
} from './background-lease.service';
import {
  BoardDiscoveryService,
  CRAWL_CHECK_BUDGET_MS,
  type CrawlCheckResult,
  type CrawlHostResult,
} from './board-discovery.service';
import { BoardRefresher } from './board-refresher.service';
import { BoardRegistryService } from './board-registry.service';
import { BOARD_SITES, boardSiteDisabled, boardSiteSwitch } from './board-sites';

/** Exit code of a run that finished, or found another run alive. */
export const BOARD_JOB_EXIT_OK = 0;

/** Exit code of a run that could not start or crashed: Cloud Run retries it once. */
export const BOARD_JOB_EXIT_FAILED = 1;

/** Why a run ended, for its last log line. */
type RunEnd = 'finished' | 'stop time reached' | 'stopped by SIGTERM';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** One host of {@link crawlLine}. */
function crawlHostPart(host: CrawlHostResult): string {
  return host.pages === null
    ? `${host.host} pages not counted`
    : `${host.host} ${count(host.read)} of ${count(host.pages)} pages read (${count(host.unstable)} unstable, ${count(host.failed)} failed)`;
}

/**
 * The run's crawl line: the crawl, per host the pages read, unstable and
 * failed, the slugs seen, the new and revived boards, the sites that had
 * read the crawl already, and why the check stopped early (its time
 * budget used: it continues on the next run).
 */
function crawlLine(result: CrawlCheckResult): string {
  const ended =
    result.ended === 'budget used'
      ? `${CRAWL_CHECK_BUDGET_MS / 60_000} min budget used`
      : result.ended;
  const next =
    result.ended === 'budget used' ? 'the crawl check continues next run' : '';
  if (result.crawlId === null) {
    return result.ended === 'finished'
      ? 'Board index crawl: no site to check'
      : `Board index crawl: ${ended} before the crawls were listed${next ? `; ${next}` : ''}`;
  }
  const parts: string[] = [];
  const reading = result.sites.filter((site) => !site.upToDate);
  if (reading.length > 0) {
    let slugs = 0;
    let added = 0;
    let revived = 0;
    for (const site of reading) {
      slugs += site.slugs;
      added += site.added;
      revived += site.revived;
    }
    parts.push(
      reading
        .flatMap((site) => site.hosts)
        .map(crawlHostPart)
        .join(', '),
      `${count(slugs)} slugs seen, ${count(added)} new boards, ${count(revived)} boards revived`,
    );
  }
  const upToDate = result.sites
    .filter((site) => site.upToDate)
    .map((site) => site.site);
  if (upToDate.length > 0) {
    parts.push(`${upToDate.join(', ')} already read it`);
  }
  if (result.ended !== 'finished') {
    parts.push(ended);
  }
  if (next) {
    parts.push(next);
  }
  return `Board index crawl ${result.crawlId}: ${parts.join('; ') || 'no site to check'}`;
}

/**
 * One run of the board index job (`src/board-index.main.ts`, a Cloud Run
 * Job started once a day): takes the lease, seeds the registry, learns
 * boards from posting links and from the newest Common Crawl crawl, reads
 * the boards of every enabled site in parallel ({@link BoardRefresher}),
 * runs the daily jobs cleanup, releases the lease. The discovery steps
 * come before the passes, so they run even when the passes reach the
 * stop time, and the boards they find are read in the same run.
 *
 * - **Crawl check.** It runs for {@link CRAWL_CHECK_BUDGET_MS} at most
 *   (one info line when that ends it; it continues on the next run), and
 *   a failed check (Common Crawl down) logs one warn; either way the run
 *   carries on to the passes, and the check never fails the run.
 * - **Lease.** Waits up to 90 s for a lease another run holds; still
 *   held: another run is alive, so this one logs it and exits 0. A
 *   heartbeat renews the lease every 15 s, and every write transaction
 *   starts with its guard. When a renewal or a write finds the lease
 *   lost, the step in flight is aborted (the site passes and their
 *   requests stop at once), the run tries to take the lease again once
 *   and repeats that step (every step is idempotent); only if that fails
 *   does it stop, with exit 0.
 * - **Stop time.** 22 hours after the first attempt of the execution
 *   started (a retry keeps that start), no new step begins.
 * - **Cleanup.** Once the steps end, finished or at the stop time, the
 *   run calls the web service's daily jobs cleanup
 *   ({@link JobsMaintenanceService.runDailyCleanup}: three deletes) while
 *   it still holds the lease. A failure is logged and leaves the exit
 *   code as it is. The web service also runs it at 03:15
 *   (`JobsMaintenanceCron`); running it twice is harmless.
 * - **SIGTERM** stops the run between steps (a run it stopped skips the
 *   cleanup); the lease is released.
 * - **Exit codes.** 0 once the run ends, also when another run holds the
 *   lease or the lease is lost; 1 when it cannot start or crashes
 *   (database unreachable, unexpected error), so Cloud Run retries once.
 *
 * @remarks
 * Environment variables:
 * - `CLOUD_RUN_EXECUTION` (set by Cloud Run): the run key shared by every
 *   attempt of one execution; a random UUID when unset (a local run).
 * - `JOBS_GREENHOUSE_DISABLED`, `JOBS_LEVER_DISABLED`, `JOBS_ASHBY_DISABLED`,
 *   `JOBS_SMARTRECRUITERS_DISABLED`: `true` keeps that site's boards from
 *   being read (the same switches keep the web service from searching it).
 * - `JOBS_MAX_POSTING_AGE_DAYS`: the age within which jobs are described
 *   first and counted for the warm latch (default 30).
 */
@Injectable()
export class BoardIndexJob {
  private readonly logger = new LoggerService(BoardIndexJob.name);
  private heartbeat?: Heartbeat;
  /**
   * Aborts the step in flight: on SIGTERM, or with a
   * {@link BoardLeaseLostError} when the heartbeat finds the lease gone.
   * A new one is made each time the lease is taken.
   */
  private holding = new AbortController();

  constructor(
    private readonly lease: BackgroundLeaseService,
    private readonly registry: BoardRegistryService,
    private readonly discovery: BoardDiscoveryService,
    private readonly refresher: BoardRefresher,
    private readonly maintenance: JobsMaintenanceService,
  ) {}

  /**
   * Runs once and resolves to the process exit code. Never throws.
   *
   * @param signal - Aborted on SIGTERM (`board-index.main.ts`)
   */
  async run(signal?: AbortSignal): Promise<number> {
    const startedAt = Date.now();
    const runKey = process.env.CLOUD_RUN_EXECUTION?.trim() || randomUUID();
    let grant: LeaseGrant | null = null;
    try {
      grant = await this.lease.waitToAcquire(runKey, signal);
      if (!grant) {
        this.logger.log(
          signal?.aborted
            ? 'Board index run stopped by SIGTERM before it took the lease'
            : 'Board index run skipped: the lease is held by another run',
        );
        return BOARD_JOB_EXIT_OK;
      }
      this.startHolding(signal);
      this.logger.log(
        `Board index run started: lease taken, stops by ${grant.stopAt.toISOString()}`,
      );
      const end = await this.steps(runKey, grant, signal);
      if (end !== 'stopped by SIGTERM') {
        await this.cleanUp();
      }
      this.logger.log(
        `Board index run ${end} in ${Math.round((Date.now() - startedAt) / 1000)} s (exit 0, peak RSS ${Math.round(process.resourceUsage().maxRSS / 1024)} MB${await this.indexSize()})`,
      );
      return BOARD_JOB_EXIT_OK;
    } catch (error) {
      if (error instanceof BoardLeaseLostError) {
        this.logger.warn('Board index run stopped: it lost its lease (exit 0)');
        return BOARD_JOB_EXIT_OK;
      }
      this.logger.error(
        `Board index run failed (exit 1): ${describe(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return BOARD_JOB_EXIT_FAILED;
    } finally {
      this.heartbeat?.stop();
      if (grant) {
        await this.lease.release().catch((error: unknown) => {
          this.logger.warn(
            `Could not release the board index lease (it expires on its own): ${describe(error)}`,
          );
        });
      }
    }
  }

  /** The run's steps, in order; returns why they ended. */
  private async steps(
    runKey: string,
    grant: LeaseGrant,
    signal: AbortSignal | undefined,
  ): Promise<RunEnd> {
    const steps: Array<(holding: AbortSignal) => Promise<void>> = [
      () => this.seed(),
      () => this.learnFromLinks(),
      (holding) => this.checkCrawls(grant, holding),
      (holding) => this.refreshSites(grant, holding),
    ];
    for (const step of steps) {
      if (signal?.aborted) {
        return 'stopped by SIGTERM';
      }
      if (Date.now() >= grant.stopAt.getTime()) {
        return 'stop time reached';
      }
      await this.withLease(runKey, step, signal);
    }
    return signal?.aborted ? 'stopped by SIGTERM' : 'finished';
  }

  /** Seeds the starter list, then the Common Crawl seed (idempotent). */
  private async seed(): Promise<void> {
    const list = await this.lease.guardedTransaction((tx) =>
      this.registry.seedStarterList(tx),
    );
    const crawl = await this.lease.guardedTransaction((tx) =>
      this.registry.seedCrawlFile(tx),
    );
    this.logger.log(
      `Board index seed: ${count(list.boards)} starter boards (${count(list.added)} new), ${count(crawl.boards)} crawl boards (${count(crawl.added)} new)`,
    );
  }

  /**
   * Reads the boards of every enabled site, in parallel, until each site's
   * pass ends or the stop time.
   */
  private async refreshSites(
    grant: LeaseGrant,
    signal: AbortSignal,
  ): Promise<void> {
    const sites = BOARD_SITES.filter((site) => {
      if (boardSiteDisabled(site)) {
        this.logger.log(
          `Board index ${site}: not read (${boardSiteSwitch(site)}=true)`,
        );
        return false;
      }
      return true;
    });
    if (sites.length > 0) {
      await this.refresher.runSites(sites, { stopAt: grant.stopAt, signal });
    }
  }

  /**
   * The web service's daily jobs cleanup
   * ({@link JobsMaintenanceService.runDailyCleanup}, which logs each of its
   * own failures). Anything it still throws is logged here, and the run
   * goes on to its exit code as if the cleanup had worked.
   */
  private async cleanUp(): Promise<void> {
    try {
      await this.maintenance.runDailyCleanup();
    } catch (error) {
      this.logger.error(
        `Board index cleanup failed; the run carries on: ${describe(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * `, job_postings <size>, board_listings <size>, board_posting_state
   * <size>` for the run's last line; empty when unknown.
   */
  private async indexSize(): Promise<string> {
    try {
      const bytes = await this.refresher.indexBytes();
      return Object.entries(bytes)
        .map(([table, size]) => `, ${table} ${(size / 1e9).toFixed(2)} GB`)
        .join('');
    } catch {
      return '';
    }
  }

  /** Learns boards from the links of stored postings. */
  private async learnFromLinks(): Promise<void> {
    const results = await this.discovery.learnFromPostings();
    const postings = results.reduce((sum, result) => sum + result.postings, 0);
    const added = results.reduce((sum, result) => sum + result.added, 0);
    const revived = results.reduce((sum, result) => sum + result.revived, 0);
    const perSite = results
      .filter((result) => result.added > 0)
      .map((result) => `${result.site} ${count(result.added)}`);
    this.logger.log(
      `Board index links: ${count(postings)} postings with a board link, ${count(added)} new boards${perSite.length > 0 ? ` (${perSite.join(', ')})` : ''}, ${count(revived)} retired boards back`,
    );
  }

  /**
   * Re-seeds the registry from the newest Common Crawl crawl until the
   * stop time or the end of its time budget
   * ({@link CRAWL_CHECK_BUDGET_MS}). Any failure but a lost lease is one
   * warn, and the run carries on.
   */
  private async checkCrawls(
    grant: LeaseGrant,
    signal: AbortSignal,
  ): Promise<void> {
    let result: CrawlCheckResult;
    try {
      result = await this.discovery.reseedFromCrawls({
        stopAt: grant.stopAt,
        signal,
      });
    } catch (error) {
      if (error instanceof BoardLeaseLostError) {
        throw error;
      }
      if (!signal.aborted) {
        this.logger.warn(
          `Board index crawl check failed; the run carries on: ${describe(error)}`,
        );
      }
      return;
    }
    this.logger.log(crawlLine(result));
  }

  /**
   * Runs `step` with the signal of the lease held; when it lost the lease
   * (a write found it gone, or the heartbeat aborted the step), takes the
   * lease again once and repeats it.
   *
   * @throws BoardLeaseLostError when the lease cannot be taken again
   */
  private async withLease(
    runKey: string,
    step: (holding: AbortSignal) => Promise<void>,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    try {
      await this.runHolding(step);
    } catch (error) {
      if (!(error instanceof BoardLeaseLostError)) {
        throw error;
      }
      this.logger.warn(
        'Board index run lost its lease; trying to take it again',
      );
      this.heartbeat?.stop();
      if (!(await this.lease.acquire(runKey))) {
        throw error;
      }
      this.startHolding(signal);
      await this.runHolding(step);
    }
  }

  /**
   * Runs `step` with the current holding signal.
   *
   * @throws BoardLeaseLostError when the heartbeat aborted it for a lost
   *   lease, even when the step itself ended quietly
   */
  private async runHolding(
    step: (holding: AbortSignal) => Promise<void>,
  ): Promise<void> {
    const holding = this.holding.signal;
    try {
      await step(holding);
    } catch (error) {
      if (holding.reason instanceof BoardLeaseLostError) {
        throw holding.reason;
      }
      throw error;
    }
    if (holding.reason instanceof BoardLeaseLostError) {
      throw holding.reason;
    }
  }

  /**
   * Holds the lease just taken: a new holding signal (aborted by SIGTERM
   * too) and a heartbeat renewing the lease every 15 s, which aborts that
   * signal when it finds the lease gone.
   */
  private startHolding(signal: AbortSignal | undefined): void {
    const holding = new AbortController();
    this.holding = holding;
    if (signal?.aborted) {
      holding.abort(signal.reason);
    } else {
      signal?.addEventListener('abort', () => holding.abort(signal.reason), {
        once: true,
      });
    }
    this.heartbeat?.stop();
    this.heartbeat = startHeartbeat(() => this.lease.renew(), {
      onLost: () => {
        this.logger.warn(
          'Board index lease renewal found the lease gone; stopping the step in flight',
        );
        holding.abort(new BoardLeaseLostError());
      },
      onError: (error) =>
        this.logger.warn(
          `Could not renew the board index lease: ${describe(error)}`,
        ),
    });
  }
}
