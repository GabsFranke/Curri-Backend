import {
  BeforeApplicationShutdown,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Observable, Subscriber } from 'rxjs';
import { PrismaService } from 'src/database/prisma.service';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { SequencedEvent, TaskEventStream } from './task-event-stream';

const FLUSH_MS = 250;
const POLL_MS = 250;
const RETENTION_MS = 60_000;
// A task that ended without its events reaching the database stays tracked
// this long, for the database to come back
const GIVE_UP_MS = 5 * 60_000;
const FINISHED_KEEP_MS = 10 * 60_000;
const ANY_KEEP_MS = 2 * 60 * 60_000;
// A stop or an interruption writes the status without flushing the run's last
// events: the run's own instance sees it within 2 s and then flushes. Readers
// of such a task wait this long after first seeing the status, and until a poll
// brings no new rows.
const STOP_GRACE_MS = 3_000;

interface Tracked {
  stream: TaskEventStream;
  /** The highest id known to be in the table. */
  flushed: number;
  endedAt?: number;
}

interface Reader {
  subscriber: Subscriber<SequencedEvent>;
  /** The highest id sent to this reader. */
  cursor: number;
}

interface EventRow {
  task_id: string;
  first_seq: number;
  events: string;
}

/**
 * The events of the chat runs of this instance, copied to a table so that a
 * stream that lands on another instance can read them. One insert per tick
 * covers every run here, so the commit rate does not grow with the runs. The
 * instance running a task serves its own streams from memory, not from here.
 */
@Injectable()
export class TaskEventLogService
  implements OnModuleInit, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly tracked = new Map<string, Tracked>();
  private readonly readers = new Map<string, Set<Reader>>();
  private readonly failing = new Set<string>();
  /** When each task whose status was stopped or interrupted was first seen so. */
  private readonly stoppedSeenAt = new Map<string, number>();
  private timers: NodeJS.Timeout[] = [];
  private flushChain: Promise<boolean> = Promise.resolve(true);
  private flushQueued = 0;
  private pollChain: Promise<void> = Promise.resolve();
  private pollQueued = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit() {
    this.timers = [
      setInterval(() => {
        if (this.flushQueued === 0) {
          void this.flushOnce();
        }
      }, FLUSH_MS),
      setInterval(() => {
        if (this.pollQueued === 0) {
          void this.pollOnce();
        }
      }, POLL_MS),
      setInterval(() => void this.retentionOnce(), RETENTION_MS),
    ];
    for (const timer of this.timers) {
      timer.unref();
    }
  }

  onModuleDestroy() {
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers = [];
  }

  /**
   * Ends the streams of readers here. Their clients reconnect to a live
   * instance. Without this, the server would wait for them to close and run
   * until it is killed.
   */
  beforeApplicationShutdown() {
    for (const readers of [...this.readers.values()]) {
      for (const reader of [...readers]) {
        reader.subscriber.complete();
      }
    }
  }

  /** Starts copying the events of a task running here. */
  track(taskId: string, stream: TaskEventStream) {
    this.tracked.set(taskId, { stream, flushed: 0 });
  }

  /**
   * One insert for every task with new events. A call during another waits
   * for it and then runs. Never throws; resolves false if the insert failed.
   */
  flushOnce(): Promise<boolean> {
    this.flushQueued++;
    const run = this.flushChain.then(() => this.doFlush());
    this.flushChain = run;
    return run.finally(() => this.flushQueued--);
  }

  /** The last flush of a run: one attempt and one retry. Never throws. */
  async flush() {
    if (!(await this.flushOnce())) {
      await this.flushOnce();
    }
  }

  private async doFlush(): Promise<boolean> {
    const ids: string[] = [];
    const firsts: number[] = [];
    const lasts: number[] = [];
    const events: string[] = [];
    for (const [taskId, { stream, flushed }] of this.tracked) {
      const last = stream.lastId;
      if (last > flushed) {
        ids.push(taskId);
        firsts.push(flushed + 1);
        lasts.push(last);
        events.push(JSON.stringify(stream.dataBetween(flushed + 1, last)));
      }
    }

    let ok = true;
    if (ids.length > 0) {
      try {
        await this.prisma.$executeRaw`
          INSERT INTO user_content.agent_task_events (task_id, first_seq, last_seq, events)
          SELECT * FROM unnest(${ids}::text[], ${firsts}::int[], ${lasts}::int[], ${events}::text[])
          ON CONFLICT (task_id, first_seq)
          DO UPDATE SET last_seq = EXCLUDED.last_seq, events = EXCLUDED.events`;
        ids.forEach((id, i) => {
          const entry = this.tracked.get(id);
          if (entry) {
            entry.flushed = lasts[i];
          }
        });
        this.reportSuccess('Task event flush');
      } catch (error) {
        ok = false;
        this.reportFailure('Task event flush', error);
      }
    }

    const now = Date.now();
    for (const [taskId, entry] of this.tracked) {
      if (!entry.stream.hasEnded) {
        continue;
      }
      entry.endedAt ??= now;
      if (
        entry.flushed >= entry.stream.lastId ||
        now - entry.endedAt > GIVE_UP_MS
      ) {
        this.tracked.delete(taskId);
      }
    }
    return ok;
  }

  /**
   * The events of a task with an id above `after`, as they reach the table,
   * until its status is no longer active. Ends, never errors; the client then
   * reads the status itself.
   */
  tail(taskId: string, after: number): Observable<SequencedEvent> {
    return new Observable<SequencedEvent>((subscriber) => {
      const reader: Reader = { subscriber, cursor: after };
      const forTask = this.readers.get(taskId) ?? new Set<Reader>();
      forTask.add(reader);
      this.readers.set(taskId, forTask);
      return () => {
        forTask.delete(reader);
        if (forTask.size === 0 && this.readers.get(taskId) === forTask) {
          this.readers.delete(taskId);
        }
      };
    });
  }

  /**
   * Reads what the readers here have not seen. Does nothing while nobody
   * reads. Never throws.
   */
  pollOnce(): Promise<void> {
    this.pollQueued++;
    const run = this.pollChain.then(() => this.doPoll());
    this.pollChain = run;
    return run.finally(() => this.pollQueued--);
  }

  private async doPoll() {
    // A reader that arrives during the queries waits for the next poll: the
    // rows below start after the lowest cursor seen here
    const snapshot = new Map(
      [...this.readers].map(([taskId, set]) => [taskId, [...set]]),
    );
    if (snapshot.size === 0) {
      return;
    }
    const ids = [...snapshot.keys()];
    const cursors = ids.map((id) =>
      Math.min(...snapshot.get(id)!.map((reader) => reader.cursor)),
    );

    try {
      // Status first: if it is already terminal, the rows read after it are
      // complete, because the final flush comes before the status is written.
      // A stop writes its status without that flush: see STOP_GRACE_MS.
      const tasks = await this.prisma.agentTask.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true },
      });
      const rows = await this.prisma.$queryRaw<EventRow[]>`
        SELECT e.task_id, e.first_seq, e.events
        FROM unnest(${ids}::text[], ${cursors}::int[]) AS c(task_id, cursor)
        JOIN user_content.agent_task_events e
          ON e.task_id = c.task_id AND e.last_seq > c.cursor
        ORDER BY e.task_id, e.first_seq`;

      for (const row of rows) {
        const data = JSON.parse(row.events) as string[];
        for (const reader of snapshot.get(row.task_id) ?? []) {
          data.forEach((item, index) => {
            const id = row.first_seq + index;
            if (id > reader.cursor && !reader.subscriber.closed) {
              reader.cursor = id;
              reader.subscriber.next({ id, data: item });
            }
          });
        }
      }

      const status = new Map(tasks.map((task) => [task.id, task.status]));
      const gotRows = new Set(rows.map((row) => row.task_id));
      const now = Date.now();
      for (const taskId of this.stoppedSeenAt.keys()) {
        if (!snapshot.has(taskId)) {
          this.stoppedSeenAt.delete(taskId);
        }
      }
      for (const [taskId, readers] of snapshot) {
        const current = status.get(taskId);
        if (current === 'pending' || current === 'running') {
          this.stoppedSeenAt.delete(taskId);
          continue;
        }
        if (current === 'cancelled' || current === 'interrupted') {
          const seenAt = this.stoppedSeenAt.get(taskId) ?? now;
          this.stoppedSeenAt.set(taskId, seenAt);
          if (now - seenAt < STOP_GRACE_MS || gotRows.has(taskId)) {
            continue;
          }
        }
        this.stoppedSeenAt.delete(taskId);
        for (const reader of readers) {
          reader.subscriber.complete();
        }
      }
      this.reportSuccess('Task event read');
    } catch (error) {
      this.reportFailure('Task event read', error);
    }
  }

  /** Deletes the events of finished tasks, and any that are old. Never throws. */
  async retentionOnce() {
    // Prisma 7 binds a Date as UTC wall time, which these timestamp columns
    // hold, so the cutoffs are passed as Dates (see prisma-adapter.ts)
    const now = Date.now();
    const finishedBefore = new Date(now - FINISHED_KEEP_MS);
    const anyBefore = new Date(now - ANY_KEEP_MS);
    try {
      await this.prisma.$executeRaw`
        DELETE FROM user_content.agent_task_events
        WHERE created_at < ${anyBefore}
          OR EXISTS (
            SELECT 1 FROM user_content.agent_tasks t
            WHERE t.id = agent_task_events.task_id
              AND t.status NOT IN ('pending', 'running')
              AND t."updatedAt" < ${finishedBefore})`;
      this.reportSuccess('Task event retention');
    } catch (error) {
      this.reportFailure('Task event retention', error);
    }
  }

  private reportFailure(what: string, error: unknown) {
    if (!this.failing.has(what)) {
      this.failing.add(what);
      this.logger.warn(`${what} failed: ${getErrorMessage(error)}`);
    }
  }

  private reportSuccess(what: string) {
    if (this.failing.delete(what)) {
      this.logger.log(`${what} recovered.`);
    }
  }
}
