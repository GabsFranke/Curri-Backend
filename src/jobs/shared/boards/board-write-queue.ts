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
 * Whether a failed write failed on the database connection before any of
 * its statements could run, so the same write may go through a little
 * later: the server unreachable (P1001), no pooled connection in time
 * (P2024), no transaction started in time (P2028 "Unable to start a
 * transaction"), or the client failing while it connects (an
 * initialization error, P1001 or P1017). A request that ends in P1017
 * (the server closed the connection) is never tried again: Prisma throws
 * it too when the acknowledgement of a COMMIT the server already applied
 * is lost, and the writes are not idempotent (a second run would count
 * a miss or a failure twice).
 */
export function isConnectionWriteError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientInitializationError) {
    return error.errorCode === 'P1001' || error.errorCode === 'P1017';
  }
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return false;
  }
  if (error.code === 'P2028') {
    return error.message.includes('Unable to start a transaction');
  }
  return error.code === 'P1001' || error.code === 'P2024';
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
 * (P1017, which may follow a commit), a lost lease and an aborted caller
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
        const code =
          error instanceof Prisma.PrismaClientKnownRequestError
            ? error.code
            : (error as Prisma.PrismaClientInitializationError).errorCode;
        this.logger.warn(
          `Board index write failed on the database connection (${code}); trying it again in ${wait / 1000} s`,
        );
        await pause(wait, signal);
        if (signal?.aborted) {
          throw error;
        }
      }
    }
  }
}
