import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { BackgroundLeaseService } from './background-lease.service';

/**
 * The board index job's writes, one transaction at a time: the four site
 * passes share one pooled connection for writing instead of holding four.
 * Each write is one transaction that starts with the lease guard
 * ({@link BackgroundLeaseService.guardedTransaction}, 30 s timeout), so a
 * run that lost its lease never writes. A failed write does not stop the
 * ones queued after it.
 */
@Injectable()
export class BoardWriteQueue {
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly lease: BackgroundLeaseService) {}

  /**
   * Runs `fn` in its own guarded transaction once every write queued
   * before it has ended.
   *
   * @throws BoardLeaseLostError when the lease is no longer held (the
   *   transaction rolls back); any error of `fn`
   */
  run<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const result = this.tail.then(() => this.lease.guardedTransaction(fn));
    this.tail = result.catch(() => undefined);
    return result;
  }
}
