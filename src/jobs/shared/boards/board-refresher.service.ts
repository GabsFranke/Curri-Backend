import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { rawQuerySqlState } from '../../../database/prisma-errors';
import { LoggerService } from '../../../logger/logger.service';
import { maxPostingAgeDays } from '../postings/posting.constants';
import type { UsdConverter } from '../postings/posting.mapper';
import {
  BOARD_DESCRIPTION_BATCH,
  BoardPostingsStore,
  type BoardTableBytes,
  type BoardWriteResult,
  type DescriptionOutcome,
} from './board-postings.store';
import { BoardRegistryService } from './board-registry.service';
import {
  BOARD_QUARANTINE_AFTER_STARTS,
  type BoardStatus,
} from './board-schedule';
import type { BoardSite } from './board-sites';
import { boardDisplayName } from './board-url.util';
import {
  BoardWriteQueue,
  isExpiredTransactionError,
} from './board-write-queue';
import { CurrencyRatesReader } from './currency-rates.reader';
import { AshbyReader } from './readers/ashby.reader';
import {
  type BoardRead,
  type BoardReader,
  type BoardRef,
  type DescriptionTarget,
  isRateLimited,
} from './readers/board-reader';
import { GreenhouseReader } from './readers/greenhouse.reader';
import { LeverReader } from './readers/lever.reader';
import { SmartRecruitersReader } from './readers/smartrecruiters.reader';

const DAY_MS = 24 * 60 * 60 * 1000;

/** A failed board is read once more this long after its failure, at the end of the site's board reads. */
export const BOARD_FAILED_RETRY_AFTER_MS = 15 * 60 * 1000;

/** The first throttle pause of a site without a longer `Retry-After`; doubles per throttle in a row. */
export const BOARD_THROTTLE_PAUSE_MS = 60 * 1000;

/** Longest doubled throttle pause. */
export const BOARD_MAX_THROTTLE_PAUSE_MS = 30 * 60 * 1000;

/** When a pass stops starting new work, and its abort signal. */
export interface BoardPassOptions {
  /** No request starts from then on; work in flight is written. */
  stopAt: Date;
  /** Aborts the requests in flight and stops the pass (SIGTERM, a lost lease). */
  signal?: AbortSignal;
}

/** Why a pass ended. */
export type BoardPassEnd = 'finished' | 'stop time reached' | 'stopped';

/** What one site's pass did (its summary line). */
export interface SitePassSummary {
  site: BoardSite;
  ended: BoardPassEnd;
  /** Boards read, each counted once by its last outcome. */
  boards: number;
  withJobs: number;
  empty: number;
  notFound: number;
  /** Boards retired by this read (a third 404 in a row). */
  retired: number;
  failed: number;
  /** The site's jobs in the index after the pass. */
  jobs: number;
  added: number;
  closed: number;
  shared: number;
  descriptions: number;
  descriptionFailures: number;
  waiting: number;
  recentWaiting: number;
  requests: number;
  bytes: number;
  pauses: number;
  ms: number;
  warmAt: Date | null;
}

/** What {@link BoardRefresher.refreshBoard} did for the dry run. */
export interface BoardRefreshReport {
  site: BoardSite;
  slug: string;
  /** The board's status after the read, or `failed`. */
  status: BoardStatus | 'failed' | 'stopped';
  /** The board's jobs in the index. */
  jobs: number;
  /** Of them, posted within the max posting age or undated. */
  recent: number;
  descriptions: number;
  requests: number;
  bytes: number;
  ms: number;
  error?: string;
}

/** One board's outcome in a pass. */
type BoardOutcome =
  | { kind: 'read'; result: BoardWriteResult }
  | { kind: 'failed'; error: string }
  | { kind: 'stopped'; reason: BoardPassEnd }
  | { kind: 'gone' };

/** The running state of one pass. */
interface Pass {
  site: BoardSite;
  reader: BoardReader;
  options: BoardPassOptions;
  /** Salaries to USD at the stored rates, read once at the pass's start. */
  toUsd: UsdConverter;
  /** Throttles in a row (a read that got through resets it). */
  throttles: number;
  pauses: number;
  descriptions: number;
  descriptionFailures: number;
  /** Last outcome per board id. */
  outcomes: Map<string, BoardOutcome>;
}

function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** `ms` as "12 s", "7 min" or "3 h 4 min". */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.round(ms / 60_000);
  return minutes < 60
    ? `${minutes} min`
    : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Why a pass stopped short: aborted, else its stop time came (or would come during a pause). */
function stoppedBecause(options: BoardPassOptions): BoardPassEnd {
  return options.signal?.aborted ? 'stopped' : 'stop time reached';
}

/**
 * Whether a failed write failed on its own data, so it would fail again
 * however often it ran: a Postgres data exception (SQLSTATE class 22,
 * such as 22P02 or 22021, which Prisma reports as P2010 for a raw query)
 * or a bound value Prisma refuses (a validation error, such as a lone
 * surrogate). A connection, pool or transaction error (an unreachable
 * server, a dropped connection, P2028), a lost lease and anything else is
 * not. A request whose connection dropped is not tried again by the write
 * queue ({@link BoardWriteQueue}): it may drop after a COMMIT went
 * through, and running the write again would count its misses and
 * failures twice; it ends the pass.
 */
export function isDataWriteError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientValidationError) {
    return true;
  }
  return rawQuerySqlState(error)?.startsWith('22') ?? false;
}

/**
 * Whether a failed write lost a lock conflict to another writer and was
 * rolled back: a deadlock (SQLSTATE 40P01) or a serialization failure
 * (40001), as Prisma reports them for a raw query (P2010) or a model
 * query (P2034). Such a board write is not tried again in its
 * transaction: it counts as the board's failed read.
 */
export function isLockConflictError(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  if (error.code === 'P2034') {
    return true;
  }
  const sqlState = rawQuerySqlState(error);
  return sqlState === '40P01' || sqlState === '40001';
}

/**
 * Whether a failed write counts as a failure of the board or job it
 * wrote, and the pass carries on: it failed on its own data
 * ({@link isDataWriteError}) or ran past its transaction timeout
 * ({@link isExpiredTransactionError}), and rolled back.
 */
function failedOnItsOwn(error: unknown): boolean {
  return isDataWriteError(error) || isExpiredTransactionError(error);
}

/** An error's message, short, for `last_error` and logs (no URL, no secret: the HTTP client never puts them in a message). */
function describe(error: unknown): string {
  return (error instanceof Error ? error.message : String(error))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

/**
 * The daily pass of the board index, one site at a time per call
 * ({@link runSite}; {@link runSites} runs several in parallel):
 *
 * 1. every board due at the start (pending first, then oldest due; boards
 *    whose last two reads never finished are skipped, and logged once),
 *    each claimed, read and written in one transaction;
 * 2. the boards that failed, once more, at least
 *    {@link BOARD_FAILED_RETRY_AFTER_MS} after their failure;
 * 3. the description backlog ({@link BoardPostingsStore.nextDescriptionBatch}),
 *    written {@link BOARD_DESCRIPTION_BATCH} at a time, until it is empty;
 *    once its recent part is done, the warm latch is tried
 *    ({@link BoardPostingsStore.markWarm}), so the site answers from the
 *    index while the older texts are fetched, and a site it warms is swept
 *    of orphans at once (as below);
 * 4. the site's end: `last_run_at`, the warm latch, and one summary line;
 *    once the site is warm, the orphan sweep
 *    ({@link BoardPostingsStore.closeOrphans}) first closes the site's
 *    postings no board lists, so its search shows only listed jobs; and,
 *    warm or not, the prune ({@link BoardPostingsStore.pruneClosed})
 *    deletes its postings closed more than a day ago that no board lists
 *    and no user holds.
 *
 * Salaries are converted at the stored exchange rates, read once at the
 * start of each pass ({@link CurrencyRatesReader}).
 *
 * Pacing is the readers' clients' (one request a second per host). A
 * throttle the client did not wait out pauses the whole site for the
 * longer of its `Retry-After` and {@link BOARD_THROTTLE_PAUSE_MS} doubled
 * per throttle in a row (at most {@link BOARD_MAX_THROTTLE_PAUSE_MS}), then
 * the same board or posting is read again; it is never a failure. Any
 * other failed read keeps the board's status and counts a failure; a
 * failed description call parks the job until the board's next list read.
 * A write that fails on its data or runs past its transaction timeout
 * counts as a failure of its board or job ({@link failedOnItsOwn}); one
 * that fails on the database connection ends the pass, after the write
 * queue's tries when none of its statements can have run
 * ({@link BoardWriteQueue}).
 * From the stop time on no request starts and work in flight is written;
 * an abort (SIGTERM, a lost lease) stops the requests in flight. A board
 * claimed but not read when the pass stops is released, so a stop never
 * counts as a read that brought the process down. A lost lease is thrown
 * ({@link BoardLeaseLostError}).
 */
@Injectable()
export class BoardRefresher {
  private readonly logger = new LoggerService(BoardRefresher.name);
  private readonly readers: Readonly<Record<BoardSite, BoardReader>>;

  constructor(
    private readonly registry: BoardRegistryService,
    private readonly store: BoardPostingsStore,
    private readonly queue: BoardWriteQueue,
    private readonly rates: CurrencyRatesReader,
    greenhouse: GreenhouseReader,
    lever: LeverReader,
    ashby: AshbyReader,
    smartRecruiters: SmartRecruitersReader,
  ) {
    this.readers = {
      greenhouse,
      lever,
      ashby,
      smartrecruiters: smartRecruiters,
    };
  }

  /**
   * The passes of `sites` in parallel. The first one to fail (a lost
   * lease, a database error) stops the others, and its error is thrown
   * once they have all stopped.
   */
  async runSites(
    sites: readonly BoardSite[],
    options: BoardPassOptions,
  ): Promise<SitePassSummary[]> {
    const controller = new AbortController();
    const forward = (): void => controller.abort(options.signal?.reason);
    if (options.signal?.aborted) {
      forward();
    }
    options.signal?.addEventListener('abort', forward, { once: true });
    let failure: { error: unknown } | undefined;
    try {
      const settled = await Promise.allSettled(
        sites.map((site) =>
          this.runSite(site, { ...options, signal: controller.signal }).catch(
            (error: unknown) => {
              failure ??= { error };
              controller.abort(error);
              throw error;
            },
          ),
        ),
      );
      if (failure) {
        throw failure.error;
      }
      return settled.map(
        (outcome) => (outcome as PromiseFulfilledResult<SitePassSummary>).value,
      );
    } finally {
      options.signal?.removeEventListener('abort', forward);
    }
  }

  /** One site's pass, as described on the class. */
  async runSite(
    site: BoardSite,
    options: BoardPassOptions,
  ): Promise<SitePassSummary> {
    const startedAt = Date.now();
    const pass = await this.newPass(site, options);
    const usage = { ...pass.reader.usage };

    for (const slug of await this.store.quarantinedBoards(
      site,
      BOARD_QUARANTINE_AFTER_STARTS,
    )) {
      this.logger.warn(
        `Board index ${site}: board "${slug}" skipped: two reads never finished; reset with UPDATE "user_content"."company_boards" SET unfinished_reads = 0 WHERE site = '${site}' AND slug = '${slug}'`,
      );
    }

    let ended: BoardPassEnd = 'finished';
    const failed: Array<{ board: BoardRef; at: number }> = [];
    for (const due of await this.registry.dueBoards(site, this.now())) {
      const stop = this.stopReason(options);
      if (stop) {
        ended = stop;
        break;
      }
      const board: BoardRef = {
        id: due.id,
        slug: due.slug,
        status: due.status,
      };
      const outcome = await this.readBoard(pass, board);
      if (outcome.kind === 'failed') {
        failed.push({ board, at: Date.now() });
      } else if (outcome.kind === 'stopped') {
        ended = outcome.reason;
        break;
      }
    }
    for (const { board, at } of ended === 'finished' ? failed : []) {
      const retryAt = at + BOARD_FAILED_RETRY_AFTER_MS;
      if (retryAt >= options.stopAt.getTime()) {
        ended = 'stop time reached';
        break;
      }
      await this.sleep(retryAt - Date.now(), options.signal);
      const stop = this.stopReason(options);
      if (stop) {
        ended = stop;
        break;
      }
      const retried = await this.readBoard(pass, board);
      if (retried.kind === 'stopped') {
        ended = retried.reason;
        break;
      }
    }
    if (ended === 'finished') {
      ended = await this.describeBacklog(pass);
    }

    const cutoff = this.cutoff();
    const warm = options.signal?.aborted
      ? { warmAt: null, warmedNow: false }
      : await this.queue.run(
          (tx) => this.store.finishSite(tx, site, cutoff),
          options.signal,
        );
    if (warm.warmedNow) {
      this.logWarm(site);
    }
    if (warm.warmAt && !options.signal?.aborted) {
      await this.closeOrphans(site, options.signal);
    }
    if (!options.signal?.aborted) {
      await this.pruneClosed(site, options.signal);
    }
    const summary = await this.summarize(
      pass,
      ended,
      startedAt,
      usage,
      warm.warmAt,
    );
    this.logSummary(summary);
    return summary;
  }

  /**
   * Reads one board by slug (as given, case kept) for the dry run, adding
   * it as a `link` board when the registry does not have it; then, unless
   * `listsOnly`, fetches the descriptions its jobs still need.
   */
  async refreshBoard(
    site: BoardSite,
    slug: string,
    options: BoardPassOptions & { listsOnly?: boolean },
  ): Promise<BoardRefreshReport> {
    const startedAt = Date.now();
    const pass = await this.newPass(site, options);
    const usage = { ...pass.reader.usage };
    let found = await this.store.boardBySlug(site, slug);
    if (!found) {
      await this.queue.run(
        (tx) =>
          this.registry.addBoards(tx, site, [
            {
              slug,
              origin: 'link',
              companyName: boardDisplayName(slug),
              companyNameSource: 'slug',
            },
          ]),
        options.signal,
      );
      found = await this.store.boardBySlug(site, slug);
    }
    if (!found) {
      throw new Error(`"${slug}" is not a ${site} board slug`);
    }
    const outcome = await this.readBoard(pass, { ...found, slug });
    if (outcome.kind === 'read' && !options.listsOnly) {
      await this.describeBacklog(pass, found.id);
    }
    const counts = await this.store.boardJobCounts(found.id, this.cutoff());
    return {
      site,
      slug,
      status:
        outcome.kind === 'read'
          ? outcome.result.status
          : outcome.kind === 'failed'
            ? 'failed'
            : 'stopped',
      jobs: counts.jobs,
      recent: counts.recent,
      descriptions: pass.descriptions,
      requests: pass.reader.usage.requests - usage.requests,
      bytes: pass.reader.usage.bytes - usage.bytes,
      ms: Date.now() - startedAt,
      error: outcome.kind === 'failed' ? outcome.error : undefined,
    };
  }

  /** `pg_total_relation_size` of each table the index writes, in bytes. */
  indexBytes(): Promise<BoardTableBytes> {
    return this.store.tableBytes();
  }

  /** The current time (a seam for specs). */
  protected now(): Date {
    return new Date();
  }

  /** Resolves after `ms`, or at once when `signal` aborts (a seam for specs). */
  protected sleep(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      if (signal?.aborted || ms <= 0) {
        resolve();
        return;
      }
      const done = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  /** The reader of `site` (a seam for specs). */
  protected readerFor(site: BoardSite): BoardReader {
    return this.readers[site];
  }

  private async newPass(
    site: BoardSite,
    options: BoardPassOptions,
  ): Promise<Pass> {
    return {
      site,
      reader: this.readerFor(site),
      options,
      toUsd: await this.rates.load(),
      throttles: 0,
      pauses: 0,
      descriptions: 0,
      descriptionFailures: 0,
      outcomes: new Map(),
    };
  }

  /**
   * The oldest posting date a job counts as recent from
   * (`JOBS_MAX_POSTING_AGE_DAYS`): the description backlog fetches the
   * texts of jobs posted since then (or undated) first, and the warm
   * latch waits for those only. A search shows jobs of every age.
   */
  private cutoff(): Date {
    return new Date(this.now().getTime() - maxPostingAgeDays() * DAY_MS);
  }

  /** Why no new request may start, if one may not. */
  private stopReason(options: BoardPassOptions): BoardPassEnd | undefined {
    if (options.signal?.aborted) {
      return 'stopped';
    }
    return Date.now() >= options.stopAt.getTime()
      ? 'stop time reached'
      : undefined;
  }

  /**
   * Claims, reads and writes one board; a throttle pauses the site and
   * reads it again. A write that fails on its data or runs past its
   * transaction timeout ({@link failedOnItsOwn}), or loses a lock conflict
   * to a search writing the same postings ({@link isLockConflictError}),
   * counts as a failed read of the board, written in a transaction of its
   * own.
   *
   * @throws BoardLeaseLostError when a write finds the lease lost; any
   *   other write error (the database unreachable after the write
   *   queue's tries), which ends the pass
   */
  private async readBoard(pass: Pass, board: BoardRef): Promise<BoardOutcome> {
    const { site, reader } = pass;
    const { signal } = pass.options;
    if (
      !(await this.queue.run(
        (tx) => this.store.claim(tx, board.id, this.now()),
        signal,
      ))
    ) {
      return { kind: 'gone' };
    }
    const stored = await this.store.storedJobs(board.id);
    let read: BoardRead | undefined;
    while (!read) {
      try {
        read = await reader.readBoard(board, stored, signal);
      } catch (error) {
        if (signal?.aborted) {
          return this.stopped(pass, board);
        }
        if (isRateLimited(error)) {
          if (
            !(await this.pauseForThrottle(
              pass,
              error.retryAfterMs,
              `board "${board.slug}"`,
            ))
          ) {
            return this.stopped(pass, board);
          }
          continue;
        }
        return this.failed(pass, board, describe(error));
      }
    }
    pass.throttles = 0;
    try {
      const fetched = read;
      const result = await this.queue.run(
        (tx) =>
          this.store.writeBoardRead(
            tx,
            site,
            board.id,
            fetched,
            this.now(),
            pass.toUsd,
          ),
        signal,
      );
      const outcome: BoardOutcome = { kind: 'read', result };
      pass.outcomes.set(board.id, outcome);
      return outcome;
    } catch (error) {
      if (!failedOnItsOwn(error) && !isLockConflictError(error)) {
        await this.releaseOutsideLease(board);
        throw error;
      }
      this.logger.warn(
        `Board index ${site}: could not write board "${board.slug}": ${describe(error)}`,
      );
      return this.failed(pass, board, `write failed: ${describe(error)}`);
    }
  }

  /** Records a failed read of `board` (kept as `last_error`). */
  private async failed(
    pass: Pass,
    board: BoardRef,
    error: string,
  ): Promise<BoardOutcome> {
    this.logger.debug(
      `Board index ${pass.site}: board "${board.slug}" failed: ${error}`,
    );
    await this.queue.run(
      (tx) => this.store.writeBoardFailure(tx, board.id, error, this.now()),
      pass.options.signal,
    );
    const outcome: BoardOutcome = { kind: 'failed', error };
    pass.outcomes.set(board.id, outcome);
    return outcome;
  }

  /**
   * Releases the claim of a board the pass stopped before reading (best
   * effort): aborted, or a throttle pause that would pass the stop time.
   */
  private async stopped(pass: Pass, board: BoardRef): Promise<BoardOutcome> {
    await this.queue
      .run((tx) => this.store.releaseClaim(tx, board.id), pass.options.signal)
      .catch(() => this.releaseOutsideLease(board));
    return { kind: 'stopped', reason: stoppedBecause(pass.options) };
  }

  /**
   * Releases the claim of `board` without the lease guard (best effort),
   * for when the guarded write cannot run: a lost lease would otherwise
   * keep the claim as an unfinished read, which costs the board its day
   * and, twice in a row, quarantines it.
   */
  private async releaseOutsideLease(board: BoardRef): Promise<void> {
    await this.store.releaseClaimOutsideLease(board.id).catch(() => undefined);
  }

  /**
   * Pauses the site after a throttle (logged once), as described on the
   * class.
   *
   * @returns false when the pause would pass the stop time, or the pass
   *   was aborted: stop instead
   */
  private async pauseForThrottle(
    pass: Pass,
    retryAfterMs: number | undefined,
    what: string,
  ): Promise<boolean> {
    pass.throttles += 1;
    pass.pauses += 1;
    const doubled = Math.min(
      BOARD_THROTTLE_PAUSE_MS * 2 ** Math.min(pass.throttles - 1, 20),
      BOARD_MAX_THROTTLE_PAUSE_MS,
    );
    const pauseMs = Math.max(retryAfterMs ?? 0, doubled);
    if (Date.now() + pauseMs >= pass.options.stopAt.getTime()) {
      this.logger.warn(
        `Board index ${pass.site}: throttled on ${what}; a ${formatDuration(pauseMs)} pause would pass the stop time, so the pass stops`,
      );
      return false;
    }
    this.logger.warn(
      `Board index ${pass.site}: throttled on ${what}; pausing the site for ${formatDuration(pauseMs)}`,
    );
    await this.sleep(pauseMs, pass.options.signal);
    return !pass.options.signal?.aborted;
  }

  /**
   * The orphan sweep of a warm site, one guarded transaction per batch
   * ({@link BoardPostingsStore.closeOrphans}); logs how many it closed.
   */
  private async closeOrphans(
    site: BoardSite,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    let closed = 0;
    let after = '';
    for (;;) {
      const batch = await this.queue.run(
        (tx) => this.store.closeOrphans(tx, site, after),
        signal,
      );
      closed += batch.closed;
      if (batch.lastId === null || signal?.aborted) {
        break;
      }
      after = batch.lastId;
    }
    if (closed > 0) {
      this.logger.log(
        `Board index ${site}: ${count(closed)} postings no board lists closed`,
      );
    }
  }

  /**
   * The prune of the site's closed postings, one guarded transaction per
   * batch ({@link BoardPostingsStore.pruneClosed}); logs how many it
   * deleted. A batch that loses a lock conflict ({@link isLockConflictError})
   * rolls back and leaves the rest to the next pass, with a warn line.
   */
  private async pruneClosed(
    site: BoardSite,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    let deleted = 0;
    let after = '';
    for (;;) {
      let batch: { deleted: number; lastId: string | null };
      try {
        batch = await this.queue.run(
          (tx) => this.store.pruneClosed(tx, site, after),
          signal,
        );
      } catch (error) {
        if (!isLockConflictError(error)) {
          throw error;
        }
        this.logger.warn(
          `Board index ${site}: the prune of closed postings stopped after ${count(deleted)}: ${describe(error)}; the next pass goes on`,
        );
        return;
      }
      deleted += batch.deleted;
      if (batch.lastId === null || signal?.aborted) {
        break;
      }
      after = batch.lastId;
    }
    if (deleted > 0) {
      this.logger.log(
        `Board index ${site}: ${count(deleted)} closed postings no one holds deleted`,
      );
    }
  }

  private logWarm(site: BoardSite): void {
    this.logger.log(
      `Board index ${site} is warm: every starter and crawl board was read and every recent job described`,
    );
  }

  /**
   * Fetches the backlog's descriptions until it is empty or the pass
   * stops. In a site's pass (not the dry run's one board), the first batch
   * with no recent job tries the warm latch, once, before its texts are
   * fetched: the backlog gives recent jobs first, so none is left.
   */
  private async describeBacklog(
    pass: Pass,
    boardId?: string,
  ): Promise<BoardPassEnd> {
    const { reader, options } = pass;
    if (!reader.readDescription) {
      return 'finished';
    }
    const cutoff = this.cutoff();
    let warmTried = boardId !== undefined;
    for (;;) {
      const stop = this.stopReason(options);
      if (stop) {
        return stop;
      }
      const batch = await this.store.nextDescriptionBatch(
        pass.site,
        cutoff,
        BOARD_DESCRIPTION_BATCH,
        boardId,
      );
      if (batch.length === 0) {
        return 'finished';
      }
      if (!warmTried && !batch.some((job) => job.recent)) {
        warmTried = true;
        await this.warmEarly(pass.site, cutoff, options.signal);
      }
      const outcomes: DescriptionOutcome[] = [];
      let ended: BoardPassEnd | undefined;
      for (const job of batch) {
        ended = this.stopReason(options);
        if (ended) {
          break;
        }
        const outcome = await this.describeJob(pass, job);
        if (!outcome) {
          ended = stoppedBecause(options);
          break;
        }
        outcomes.push(outcome);
      }
      if (outcomes.length > 0 && !options.signal?.aborted) {
        await this.writeDescriptions(pass, batch, outcomes);
      }
      if (ended) {
        return ended;
      }
    }
  }

  /**
   * Tries the warm latch in the middle of the pass
   * ({@link BoardPostingsStore.markWarm}); a site it warms is swept of
   * orphans at once, as at the end of a pass, not some hours later. A
   * sweep batch that loses a lock conflict ({@link isLockConflictError}),
   * such as to a search still on the live path for the minute its
   * instance trusts the warm state it read, ends only the sweep, with a
   * warn line: the end of the pass sweeps again. An aborted pass writes
   * nothing more.
   */
  private async warmEarly(
    site: BoardSite,
    cutoff: Date,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (signal?.aborted) {
      return;
    }
    const warm = await this.queue.run(
      (tx) => this.store.markWarm(tx, site, cutoff),
      signal,
    );
    if (!warm.warmedNow) {
      return;
    }
    this.logWarm(site);
    if (signal?.aborted) {
      return;
    }
    try {
      await this.closeOrphans(site, signal);
    } catch (error) {
      if (!isLockConflictError(error)) {
        throw error;
      }
      this.logger.warn(
        `Board index ${site}: the orphan sweep stopped: ${describe(error)}; the end of the pass sweeps again`,
      );
    }
  }

  /**
   * Writes one batch of the backlog. A write that fails on its data or
   * runs past its transaction timeout ({@link failedOnItsOwn}) is retried
   * one job at a time, and a job whose own write still fails that way is
   * parked like a failed description call, with one warn line, so the
   * pass carries on and the job is not picked again before its board's
   * next list read. Any other error (a lost lease, a dropped connection,
   * or the database unreachable or a pool timeout after the write
   * queue's tries) ends the pass, and no job is parked for it.
   *
   * @throws BoardLeaseLostError when a write finds the lease lost; any
   *   other write error that does not count as the job's failure
   */
  private async writeDescriptions(
    pass: Pass,
    batch: readonly DescriptionTarget[],
    outcomes: readonly DescriptionOutcome[],
  ): Promise<void> {
    const { signal } = pass.options;
    try {
      await this.queue.run(
        (tx) => this.store.writeDescriptions(tx, outcomes),
        signal,
      );
      return;
    } catch (error) {
      if (!failedOnItsOwn(error)) {
        throw error;
      }
    }
    for (const outcome of outcomes) {
      if (signal?.aborted) {
        return;
      }
      try {
        await this.queue.run(
          (tx) => this.store.writeDescriptions(tx, [outcome]),
          signal,
        );
      } catch (error) {
        if (!failedOnItsOwn(error)) {
          throw error;
        }
        const job = batch.find((target) => target.id === outcome.id);
        this.logger.warn(
          `Board index ${pass.site}: could not write the description of job ${job?.externalId ?? outcome.id} on board "${job?.slug ?? ''}": ${describe(error)}; parked until the board's next list read`,
        );
        await this.queue.run(
          (tx) =>
            this.store.writeDescriptions(tx, [
              { id: outcome.id, failed: true },
            ]),
          signal,
        );
      }
    }
  }

  /**
   * One job's description; a failed call parks the job. Null when the pass
   * stops before it is read.
   */
  private async describeJob(
    pass: Pass,
    job: DescriptionTarget,
  ): Promise<DescriptionOutcome | null> {
    const { signal } = pass.options;
    for (;;) {
      try {
        const read = await pass.reader.readDescription!(job, signal);
        pass.throttles = 0;
        pass.descriptions += 1;
        return { id: job.id, description: read.description, url: read.url };
      } catch (error) {
        if (signal?.aborted) {
          return null;
        }
        if (isRateLimited(error)) {
          if (
            !(await this.pauseForThrottle(
              pass,
              error.retryAfterMs,
              `job ${job.externalId}`,
            ))
          ) {
            return null;
          }
          continue;
        }
        this.logger.debug(
          `Board index ${pass.site}: description of job ${job.externalId} on board "${job.slug}" failed: ${describe(error)}`,
        );
        pass.descriptionFailures += 1;
        return { id: job.id, failed: true };
      }
    }
  }

  private async summarize(
    pass: Pass,
    ended: BoardPassEnd,
    startedAt: number,
    usage: { requests: number; bytes: number },
    warmAt: Date | null,
  ): Promise<SitePassSummary> {
    const summary: SitePassSummary = {
      site: pass.site,
      ended,
      boards: pass.outcomes.size,
      withJobs: 0,
      empty: 0,
      notFound: 0,
      retired: 0,
      failed: 0,
      jobs: await this.store.jobCount(pass.site),
      added: 0,
      closed: 0,
      shared: 0,
      descriptions: pass.descriptions,
      descriptionFailures: pass.descriptionFailures,
      waiting: 0,
      recentWaiting: 0,
      requests: pass.reader.usage.requests - usage.requests,
      bytes: pass.reader.usage.bytes - usage.bytes,
      pauses: pass.pauses,
      ms: Date.now() - startedAt,
      warmAt,
    };
    for (const outcome of pass.outcomes.values()) {
      if (outcome.kind === 'failed') {
        summary.failed += 1;
      } else if (outcome.kind === 'read') {
        const { result } = outcome;
        summary.added += result.added;
        summary.closed += result.closed;
        summary.shared += result.shared;
        if (result.status === 'active') {
          summary.withJobs += 1;
        } else if (result.status === 'empty') {
          summary.empty += 1;
        } else if (result.status === 'retired') {
          summary.retired += 1;
        } else {
          summary.notFound += 1;
        }
      }
    }
    const waiting = await this.store.undescribed(pass.site, this.cutoff());
    summary.waiting = waiting.waiting;
    summary.recentWaiting = waiting.recent;
    return summary;
  }

  private logSummary(summary: SitePassSummary): void {
    const ended =
      summary.ended === 'finished' ? '' : ` (pass ${summary.ended})`;
    this.logger.log(
      `Board index ${summary.site}: ${count(summary.boards)} boards in ${formatDuration(summary.ms)} (${count(summary.withJobs)} with jobs, ${count(summary.empty)} empty, ${count(summary.notFound)} not found, ${count(summary.retired)} retired, ${count(summary.failed)} failed); ${count(summary.jobs)} jobs (+${count(summary.added)} new, -${count(summary.closed)} closed, ${count(summary.shared)} shared with another board); ${count(summary.descriptions)} descriptions fetched, ${count(summary.waiting)} waiting (${count(summary.recentWaiting)} within ${maxPostingAgeDays()} days); ${count(summary.requests)} requests, ${(summary.bytes / 1e9).toFixed(2)} GB; paused ${count(summary.pauses)} times for throttling${ended}`,
    );
  }
}
