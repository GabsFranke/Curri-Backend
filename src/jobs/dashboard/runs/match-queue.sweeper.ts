import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import cron, { type ScheduledTask } from 'node-cron';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import { QUEUE_SWEEP_STALE_HEAD_MS } from '../core/jobs-dashboard.constants';
import { MatchQueueService } from './match-queue.service';
import { runningLeaseLapsed } from './run-lease';

/** Every minute. */
export const MATCH_QUEUE_SWEEP_CRON = '* * * * *';

/** Most users one sweep recovers; the others wait for the next sweep. */
export const MATCH_QUEUE_SWEEP_MAX_USERS = 100;

/**
 * Best-effort sweeper of the match run queue, so queued work never waits
 * for the user's next read. Every minute it finds the users with a running
 * run whose lease lapsed, or with a run queued for more than 30 s, and runs
 * `MatchQueueService.recover` for each: interrupted runs are settled and
 * every lane left with queued runs and no running run is pumped (the pump
 * also cancels runs queued for more than 2 hours). It reads through the
 * partial index `job_match_runs_active_idx`.
 *
 * Like `JobsMaintenanceService` it is skipped when `NODE_ENV === 'test'`
 * and carries the Cloud Run caveat of `JobRunScheduler`: an idle,
 * CPU-throttled instance may not fire it, and reads still recover.
 *
 * On shutdown (SIGTERM through `app.enableShutdownHooks()` in `main.ts`)
 * its cron stops. A sweep in flight finishes; the pumps it schedules are
 * not started (`JobRunScheduler`), so their runs stay queued for the
 * recovery of another instance (a read, or its sweeper).
 */
@Injectable()
export class MatchQueueSweeper implements OnModuleInit, OnModuleDestroy {
  private task?: ScheduledTask;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: MatchQueueService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') {
      return;
    }
    this.task = cron.schedule(MATCH_QUEUE_SWEEP_CRON, () => this.sweep());
    this.logger.log(
      `Match queue sweeper scheduled (${MATCH_QUEUE_SWEEP_CRON}, best effort)`,
    );
  }

  async onModuleDestroy(): Promise<void> {
    await this.task?.stop();
  }

  /**
   * One sweep; each user's failure is logged, so this never throws.
   *
   * @returns how many users it recovered
   */
  async sweep(now: Date = new Date()): Promise<number> {
    let users: string[];
    try {
      const rows = await this.prisma.jobMatchRun.findMany({
        where: {
          OR: [
            runningLeaseLapsed(now),
            {
              status: 'queued',
              created_at: {
                lt: new Date(now.getTime() - QUEUE_SWEEP_STALE_HEAD_MS),
              },
            },
          ],
        },
        distinct: ['auth0_user_id'],
        select: { auth0_user_id: true },
        take: MATCH_QUEUE_SWEEP_MAX_USERS,
      });
      users = rows.map((row) => row.auth0_user_id);
    } catch (error) {
      this.logFailure('Match queue sweep', error);
      return 0;
    }
    for (const userId of users) {
      try {
        await this.queue.recover(userId);
      } catch (error) {
        this.logFailure(`Match queue sweep of user ${userId}`, error);
      }
    }
    return users.length;
  }

  private logFailure(what: string, error: unknown): void {
    this.logger.error(
      `${what} failed: ${error instanceof Error ? error.message : String(error)}`,
      error instanceof Error ? error.stack : undefined,
    );
  }
}
