/**
 * The lifecycle of a company board: when each board is read again, decided
 * by what its last read found. Pure functions; the registry and the
 * refresher write what they return.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Taken off every interval, so "N days" means "due on the daily run N
 * days later": a board read late in one run (the runs take hours) is due
 * at the start of the run N days on.
 */
export const BOARD_DUE_SLACK_MS = 4 * 60 * 60 * 1000;

/** 404 answers in a row that retire a board (gone at least 7 days). */
export const BOARD_RETIRE_AFTER_MISSES = 3;

/**
 * Claims without a finished write after which a board is skipped by every
 * run until someone resets `unfinished_reads`: one crash may be chance, two
 * in a row is the board.
 */
export const BOARD_QUARANTINE_AFTER_STARTS = 2;

/** Longest `last_error` kept (logs only). */
export const BOARD_LAST_ERROR_MAX_CHARS = 200;

/**
 * Where a board stands:
 * - `pending`: seeded, never read; read before any other board;
 * - `active`: its last read listed at least one job;
 * - `empty`: its last read answered with no jobs (SmartRecruiters answers
 *   an unknown company the same way);
 * - `missing`: its last read answered 404;
 * - `retired`: {@link BOARD_RETIRE_AFTER_MISSES} 404s in a row; never
 *   read again until a newer crawl or a new link names it (back to
 *   `pending`).
 */
export type BoardStatus =
  | 'pending'
  | 'active'
  | 'empty'
  | 'missing'
  | 'retired';

/** The columns of a `company_boards` row the lifecycle reads. */
export interface BoardScheduleState {
  status: BoardStatus;
  last_read_had_jobs: boolean;
  unfinished_reads: number;
  consecutive_missing: number;
  consecutive_failures: number;
}

/**
 * What one read of a board found:
 * - `listed`: an answer listing `openJobs` jobs (0: empty);
 * - `missing`: a 404;
 * - `failed`: a timeout, a 5xx after retries or an answer of an unknown
 *   shape; `error` is already redacted (no URL, no secret).
 *
 * A throttle is none of these: the same board is read again once it ends.
 */
export type BoardReadOutcome =
  | { kind: 'listed'; openJobs: number }
  | { kind: 'missing' }
  | { kind: 'failed'; error: string };

/**
 * The `company_boards` columns a read sets ({@link boardAfterRead}); a
 * field left undefined keeps its stored value.
 */
export interface BoardReadUpdate {
  status: BoardStatus;
  /** Null for a retired board, which is never due. */
  next_refresh_at: Date | null;
  unfinished_reads: number;
  consecutive_missing: number;
  consecutive_failures: number;
  last_error: string | null;
  last_read_at?: Date;
  last_read_had_jobs?: boolean;
  open_jobs?: number;
}

/** The `company_boards` columns a claim sets ({@link boardClaim}). */
export interface BoardClaimUpdate {
  read_started_at: Date;
  unfinished_reads: number;
  next_refresh_at: Date;
}

/** When a board read at `now` is due again, `days` daily runs later. */
function dueAfter(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS - BOARD_DUE_SLACK_MS);
}

/**
 * Days between two reads of a board in its current state: 1 for `pending`
 * and `active`; for `empty`, 1 when the read before had jobs (to confirm)
 * and 7 otherwise; for `missing`, 1 after the first 404 and 6 after the
 * second.
 */
export function boardIntervalDays(board: BoardScheduleState): number {
  switch (board.status) {
    case 'empty':
      return board.last_read_had_jobs ? 1 : 7;
    case 'missing':
      return board.consecutive_missing >= 2 ? 6 : 1;
    default:
      return 1;
  }
}

/**
 * What a read of `board` at `now` that found `outcome` writes:
 * - jobs listed: `active`, due in 1 day;
 * - none listed: `empty`, due in 1 day when the read before had jobs,
 *   else in 7;
 * - a 404: `missing`, due in 1 day after the first and 6 after the
 *   second; the third in a row retires it;
 * - a failure: the status and the read results are kept,
 *   `consecutive_failures` grows, `last_error` keeps the first
 *   {@link BOARD_LAST_ERROR_MAX_CHARS} characters, and it is due on the
 *   next run.
 *
 * Every outcome clears `unfinished_reads`: the read finished.
 */
export function boardAfterRead(
  board: BoardScheduleState,
  outcome: BoardReadOutcome,
  now: Date,
): BoardReadUpdate {
  switch (outcome.kind) {
    case 'listed': {
      const hasJobs = outcome.openJobs > 0;
      const status: BoardStatus = hasJobs ? 'active' : 'empty';
      return {
        status,
        next_refresh_at: dueAfter(now, boardIntervalDays({ ...board, status })),
        unfinished_reads: 0,
        consecutive_missing: 0,
        consecutive_failures: 0,
        last_error: null,
        last_read_at: now,
        last_read_had_jobs: hasJobs,
        open_jobs: outcome.openJobs,
      };
    }
    case 'missing': {
      const missing = board.consecutive_missing + 1;
      const retired = missing >= BOARD_RETIRE_AFTER_MISSES;
      return {
        status: retired ? 'retired' : 'missing',
        next_refresh_at: retired
          ? null
          : dueAfter(
              now,
              boardIntervalDays({
                ...board,
                status: 'missing',
                consecutive_missing: missing,
              }),
            ),
        unfinished_reads: 0,
        consecutive_missing: missing,
        consecutive_failures: 0,
        last_error: null,
        last_read_at: now,
        last_read_had_jobs: false,
        open_jobs: 0,
      };
    }
    case 'failed':
      return {
        status: board.status,
        next_refresh_at: dueAfter(now, 1),
        unfinished_reads: 0,
        consecutive_missing: board.consecutive_missing,
        consecutive_failures: board.consecutive_failures + 1,
        last_error: outcome.error.slice(0, BOARD_LAST_ERROR_MAX_CHARS),
      };
  }
}

/**
 * What claiming `board` at `now`, before its first request, writes: the
 * read's start, one more unfinished read, and the next read one interval
 * ({@link boardIntervalDays}) on. The read's write (or its handled
 * failure) clears `unfinished_reads`, so a board that brought the whole
 * process down is not first in line again, and is skipped once
 * {@link isBoardQuarantined}.
 */
export function boardClaim(
  board: BoardScheduleState,
  now: Date,
): BoardClaimUpdate {
  return {
    read_started_at: now,
    unfinished_reads: board.unfinished_reads + 1,
    next_refresh_at: dueAfter(now, boardIntervalDays(board)),
  };
}

/**
 * Whether `board` is skipped by every run: its last
 * {@link BOARD_QUARANTINE_AFTER_STARTS} reads started and never finished.
 */
export function isBoardQuarantined(
  board: Pick<BoardScheduleState, 'unfinished_reads'>,
): boolean {
  return board.unfinished_reads >= BOARD_QUARANTINE_AFTER_STARTS;
}
