import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { LoggerService } from '../../../logger/logger.service';
import { BackgroundLeaseService, pause } from './background-lease.service';

/**
 * Waits before the two more tries of a write that failed on the database
 * connection ({@link isConnectionWriteError}); after the last one the
 * error is thrown.
 */
export const BOARD_WRITE_RETRY_WAITS_MS: readonly number[] = [5_000, 15_000];

/**
 * Node's codes for a database server the client never reached (what
 * Prisma 6 reported as P1001). Prisma 7's `pg` adapter passes them on, as
 * the `code` of a request error or of the driver's own error when a
 * transaction could not start.
 */
const UNREACHED_SERVER_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/**
 * `pg`'s messages for no connection within `connectionTimeoutMillis`:
 * none free in the pool (Prisma 6's P2024), or a new one not established
 * (Prisma 6's P1001).
 */
const CONNECT_TIMEOUT_MESSAGES: readonly string[] = [
  'timeout exceeded when trying to connect',
  'Connection terminated due to connection timeout',
];

/**
 * Whether a failed write failed on the database connection before any of
 * its statements could run, so the same write may go through a little
 * later: the server unreachable ({@link UNREACHED_SERVER_CODES}), no
 * connection in time ({@link CONNECT_TIMEOUT_MESSAGES}), or no
 * transaction started in time (P2028 "Unable to start a transaction"). A
 * request whose connection dropped (ECONNRESET, "Connection terminated
 * unexpectedly", Prisma 6's P1017) is never tried again: the connection
 * may drop after the server applied a COMMIT, and the writes are not
 * idempotent (a second run would count a miss or a failure twice).
 */
export function isConnectionWriteError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2028'
  ) {
    return error.message.includes('Unable to start a transaction');
  }
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string' && UNREACHED_SERVER_CODES.has(code)) {
    return true;
  }
  return CONNECT_TIMEOUT_MESSAGES.some((message) =>
    error.message.includes(message),
  );
}

/**
 * Whether a failed write ran past its transaction's timeout: Prisma
 * closed the transaction (P2028 "Transaction already closed" or "not
 * found"; "... cannot be executed on an expired transaction" for the
 * 30 s timeout) and rolled it back.
 */
export function isExpiredTransactionError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2028' &&
    /expired transaction|Transaction already closed|Transaction not found/.test(
      error.message,
    )
  );
}

/**
 * The board index job's writes, one transaction at a time: the four site
 * passes share one pooled connection for writing instead of holding four.
 * Each write is one transaction that starts with the lease guard
 * ({@link BackgroundLeaseService.guardedTransaction}, 30 s timeout), so a
 * run that lost its lease never writes. A write that failed on the
 * database connection before any statement ran
 * ({@link isConnectionWriteError}) is tried again after each of
 * {@link BOARD_WRITE_RETRY_WAITS_MS}; a dropped connection mid request
 * (which may follow a commit), a lost lease and an aborted caller
 * are never tried again. A failed write does not stop the ones queued
 * after it.
 */
@Injectable()
export class BoardWriteQueue {
  private readonly logger = new LoggerService(BoardWriteQueue.name);
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly lease: BackgroundLeaseService) {}

  /**
   * Runs `fn` in its own guarded transaction once every write queued
   * before it has ended, trying it again as described on the class.
   *
   * @param signal - Ends the waits before the tries again (the caller's
   *   pass stops)
   * @throws BoardLeaseLostError when the lease is no longer held (the
   *   transaction rolls back); any error of `fn`
   */
  run<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const result = this.tail.then(() => this.write(fn, signal));
    this.tail = result.catch(() => undefined);
    return result;
  }

  private async write<T>(
    fn: (tx: Prisma.TransactionClient) => Promise<T>,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    for (let retry = 0; ; retry += 1) {
      try {
        return await this.lease.guardedTransaction(fn);
      } catch (error) {
        const wait = BOARD_WRITE_RETRY_WAITS_MS[retry];
        if (
          wait === undefined ||
          signal?.aborted ||
          !isConnectionWriteError(error)
        ) {
          throw error;
        }
        const code = (error as { code?: unknown }).code;
        const reason =
          typeof code === 'string' ? code : (error as Error).message;
        this.logger.warn(
          `Board index write failed on the database connection (${reason}); trying it again in ${wait / 1000} s`,
        );
        await pause(wait, signal);
        if (signal?.aborted) {
          throw error;
        }
      }
    }
  }
}
