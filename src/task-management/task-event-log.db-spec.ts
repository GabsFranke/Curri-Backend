/**
 * Real-database checks of the shared chat event log, with two
 * TaskManagementService + TaskEventLogService pairs on one database standing
 * in for two Cloud Run instances, A running the task and B serving a stream
 * that landed elsewhere. The ticks are driven by hand (`flushOnce`,
 * `pollOnce`, `retentionOnce`), so no timer runs.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`), and run by its own CI step. Run it against the throwaway database only:
 *
 *   TASK_MANAGEMENT_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest --testRegex='task-event-log\.db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users, and is deleted
 * afterwards.
 */
import { randomUUID } from 'crypto';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { TaskEventLogService } from './task-event-log.service';
import type { SequencedEvent } from './task-event-stream';
import { TaskManagementService } from './task-management.service';

jest.setTimeout(60_000);

const DB_URL = process.env.TASK_MANAGEMENT_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TASK_MANAGEMENT_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);
const MINUTE = 60_000;

describe('shared chat event log (real database)', () => {
  const client = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const prisma = client as unknown as PrismaService;
  const users: string[] = [];
  const taskIds: string[] = [];

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await client.agentTaskEvent.deleteMany({
      where: { task_id: { in: taskIds } },
    });
    // The session foreign key restricts, so the tasks go before the users
    await client.agentTask.deleteMany({ where: { id: { in: taskIds } } });
    await client.appUser.deleteMany({
      where: { auth0_user_id: { in: users } },
    });
    await client.$disconnect();
  });

  /** One instance: a service and its event log, with a logger of its own. */
  function instance() {
    const logger = {
      log: jest.fn(),
      warn: jest.fn(),
      error: jest.fn(),
      debug: jest.fn(),
    };
    const log = new TaskEventLogService(
      prisma,
      logger as unknown as LoggerService,
    );
    const service = new TaskManagementService(
      prisma,
      logger as unknown as LoggerService,
      log,
    );
    return { log, service, logger };
  }
  type Instance = ReturnType<typeof instance>;

  async function createUser() {
    const id = `event-log-test|${RUN}-${randomUUID().slice(0, 8)}`;
    users.push(id);
    await client.appUser.create({
      data: {
        auth0_user_id: id,
        email: `${id.replace('|', '-')}@example.test`,
      },
    });
    const session = await client.chatSession.create({
      data: { auth0_user_id: id },
    });
    return { id, sessionId: session.id };
  }

  /** A running task started on `on`. */
  async function startTask(on: Instance) {
    const user = await createUser();
    const task = await on.service.createTask(user.id, {
      session_id: user.sessionId,
    });
    taskIds.push(task.taskId);
    await on.service.updateTaskStatus(task.taskId, 'running');
    return task;
  }
  type Task = Awaited<ReturnType<typeof startTask>>;

  /** Emits `count` events on the task and returns their data, in order. */
  function emit(task: Task, label: string, count: number): string[] {
    const sent: string[] = [];
    for (let i = 1; i <= count; i++) {
      const data = JSON.stringify({ event: `${label}${i}`, data: { i } });
      task.stream.next(data);
      sent.push(data);
    }
    return sent;
  }

  /** A stream open on `on` for the task. */
  function read(on: Instance, taskId: string, after = 0) {
    const received: SequencedEvent[] = [];
    const state = { done: false, error: undefined as unknown };
    const subscription = on.log.tail(taskId, after).subscribe({
      next: (event) => received.push(event),
      error: (error: unknown) => (state.error = error),
      complete: () => (state.done = true),
    });
    return { received, state, subscription };
  }
  const idsOf = (events: SequencedEvent[]) => events.map((e) => e.id);
  const dataOf = (events: SequencedEvent[]) => events.map((e) => e.data);
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  const rowsOf = (taskId: string) =>
    client.agentTaskEvent.findMany({
      where: { task_id: taskId },
      orderBy: { first_seq: 'asc' },
    });
  const flushedOf = (on: Instance, taskId: string) =>
    (
      on.log as unknown as { tracked: Map<string, { flushed: number }> }
    ).tracked.get(taskId)?.flushed;

  it('serves the same ids and data, in order, to a stream on another instance, for events from before and after it subscribed', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const before = emit(task, 'before', 3);
    await a.log.flushOnce();

    const reader = read(b, task.taskId);
    await b.log.pollOnce();
    expect(idsOf(reader.received)).toEqual([1, 2, 3]);

    const after = emit(task, 'after', 2);
    await a.log.flushOnce();
    await b.log.pollOnce();
    expect(idsOf(reader.received)).toEqual([1, 2, 3, 4, 5]);
    expect(dataOf(reader.received)).toEqual([...before, ...after]);
    expect(reader.state.done).toBe(false);

    const last = emit(task, 'last', 1);
    await a.service.updateTaskStatus(task.taskId, 'completed');
    await b.log.pollOnce();
    expect(dataOf(reader.received)).toEqual([...before, ...after, ...last]);
    expect(reader.state.done).toBe(true);
    expect(reader.state.error).toBeUndefined();
  });

  it('gives a reconnect on another instance with `after` in the middle of a stored row no gap and no duplicate', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 6);
    await a.log.flushOnce();
    sent.push(...emit(task, 'f', 4));
    await a.log.flushOnce();
    expect((await rowsOf(task.taskId)).map((r) => r.first_seq)).toEqual([1, 7]);

    // 3 is inside the row 1 to 6
    const first = read(b, task.taskId, 3);
    await b.log.pollOnce();
    expect(idsOf(first.received)).toEqual(range(4, 10));
    expect(dataOf(first.received)).toEqual(sent.slice(3));

    // And 8 is inside the row 7 to 10
    const second = read(b, task.taskId, 8);
    await b.log.pollOnce();
    expect(idsOf(second.received)).toEqual([9, 10]);
    expect(idsOf(first.received)).toEqual(range(4, 10));
  });

  it('gives two readers on different cursors of one task theirs, each exactly once', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    emit(task, 'e', 6);
    await a.log.flushOnce();

    const low = read(b, task.taskId, 0);
    const high = read(b, task.taskId, 4);
    await b.log.pollOnce();
    expect(idsOf(low.received)).toEqual(range(1, 6));
    expect(idsOf(high.received)).toEqual([5, 6]);

    emit(task, 'f', 3);
    await a.log.flushOnce();
    await b.log.pollOnce();
    await b.log.pollOnce();
    expect(idsOf(low.received)).toEqual(range(1, 9));
    expect(idsOf(high.received)).toEqual([5, 6, 7, 8, 9]);

    // Unsubscribing removes the reader: it gets nothing more
    high.subscription.unsubscribe();
    emit(task, 'g', 1);
    await a.log.flushOnce();
    await b.log.pollOnce();
    expect(idsOf(low.received)).toEqual(range(1, 10));
    expect(idsOf(high.received)).toEqual([5, 6, 7, 8, 9]);
  });

  it('loses nothing in a flush that fails, and does not move the position', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 3);
    jest
      .spyOn(client, '$executeRaw')
      .mockRejectedValueOnce(new Error('db down'));

    await expect(a.log.flushOnce()).resolves.toBe(false);

    expect(await rowsOf(task.taskId)).toHaveLength(0);
    expect(flushedOf(a, task.taskId)).toBe(0);
    expect(a.logger.warn).toHaveBeenCalledTimes(1);

    sent.push(...emit(task, 'f', 2));
    await expect(a.log.flushOnce()).resolves.toBe(true);

    expect(flushedOf(a, task.taskId)).toBe(5);
    const reader = read(b, task.taskId);
    await b.log.pollOnce();
    expect(dataOf(reader.received)).toEqual(sent);
    expect(a.logger.warn).toHaveBeenCalledTimes(1);
    expect(a.logger.log).toHaveBeenCalledWith(
      expect.stringContaining('recovered'),
    );
  });

  it('logs a failure that repeats once, not at every tick', async () => {
    const a = instance();
    const task = await startTask(a);
    emit(task, 'e', 2);
    jest.spyOn(client, '$executeRaw').mockRejectedValue(new Error('db down'));

    for (let i = 0; i < 4; i++) {
      await a.log.flushOnce();
    }

    expect(a.logger.warn).toHaveBeenCalledTimes(1);
    expect(a.logger.error).not.toHaveBeenCalled();
  });

  it('keeps one row with the superset, and shows a reader each event once, after an insert that committed but reported failure', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 3);
    const real = client.$executeRaw.bind(client) as (
      ...args: unknown[]
    ) => Promise<number>;
    jest.spyOn(client, '$executeRaw').mockImplementationOnce((async (
      ...args: unknown[]
    ) => {
      await real(...args);
      throw new Error('connection lost after commit');
    }) as never);

    await expect(a.log.flushOnce()).resolves.toBe(false);
    expect(await rowsOf(task.taskId)).toHaveLength(1);
    expect(flushedOf(a, task.taskId)).toBe(0);

    const reader = read(b, task.taskId);
    await b.log.pollOnce();
    expect(idsOf(reader.received)).toEqual([1, 2, 3]);

    sent.push(...emit(task, 'f', 2));
    await expect(a.log.flushOnce()).resolves.toBe(true);

    const rows = await rowsOf(task.taskId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ first_seq: 1, last_seq: 5 });
    expect(JSON.parse(rows[0].events)).toEqual(sent);

    await b.log.pollOnce();
    expect(idsOf(reader.received)).toEqual([1, 2, 3, 4, 5]);
    expect(dataOf(reader.received)).toEqual(sent);
  });

  it('stores every event before the status is visible when the task completes between ticks, and the reader gets the last event, then ends', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 3);
    const reader = read(b, task.taskId);
    await b.log.pollOnce();
    expect(reader.received).toHaveLength(0);

    // What the table holds at the moment the status is written
    let storedAtStatusWrite: string[] | undefined;
    const realUpdate = client.agentTask.update.bind(client.agentTask) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    jest.spyOn(client.agentTask, 'update').mockImplementation(((
      ...args: unknown[]
    ) => {
      return (async () => {
        const rows = await rowsOf(task.taskId);
        storedAtStatusWrite = rows.flatMap(
          (r) => JSON.parse(r.events) as string[],
        );
        return realUpdate(...args);
      })();
    }) as never);

    await a.service.updateTaskStatus(task.taskId, 'completed');

    expect(storedAtStatusWrite).toEqual(sent);
    expect(
      (await client.agentTask.findUniqueOrThrow({ where: { id: task.taskId } }))
        .status,
    ).toBe('completed');

    await b.log.pollOnce();
    expect(dataOf(reader.received)).toEqual(sent);
    expect(reader.state.done).toBe(true);
  });

  it.each(['failed', 'cancelled', 'interrupted'] as const)(
    'stores every event before %s is written, too',
    async (status) => {
      const a = instance();
      const task = await startTask(a);
      const sent = emit(task, 'e', 2);

      await a.service.updateTaskStatus(task.taskId, status);

      const rows = await rowsOf(task.taskId);
      expect(rows.flatMap((r) => JSON.parse(r.events) as string[])).toEqual(
        sent,
      );
    },
  );

  it('flushes at shutdown before it marks the task interrupted', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 4);
    const reader = read(b, task.taskId);

    await a.service.beforeApplicationShutdown();
    await b.log.pollOnce();

    expect(dataOf(reader.received)).toEqual(sent);

    advanceClock(4_000);
    await b.log.pollOnce();
    expect(reader.state.done).toBe(true);
  });

  it('does not let a task that finishes between the two reads end a reader before it has the last events', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 2);
    await a.log.flushOnce();
    const reader = read(b, task.taskId);

    // The run ends right after the poll has read the rows
    const real = client.$queryRaw.bind(client) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    jest.spyOn(client, '$queryRaw').mockImplementationOnce((async (
      ...args: unknown[]
    ) => {
      const rows = await real(...args);
      sent.push(...emit(task, 'last', 2));
      await a.service.updateTaskStatus(task.taskId, 'completed');
      return rows;
    }) as never);

    await b.log.pollOnce();
    expect(reader.state.done).toBe(false);
    await b.log.pollOnce();

    expect(dataOf(reader.received)).toEqual(sent);
    expect(reader.state.done).toBe(true);
  });

  /** Moves the clock the event log reads forward, for the grace after a stop. */
  function advanceClock(ms: number) {
    const base = Date.now();
    jest.spyOn(Date, 'now').mockReturnValue(base + ms);
  }

  it('ends a reader of an interrupted task after the grace, and a reader of a task that does not exist at once', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 2);
    await a.log.flushOnce();
    const reader = read(b, task.taskId);
    const missing = read(b, randomUUID());
    await client.agentTask.update({
      where: { id: task.taskId },
      data: { status: 'interrupted' },
    });

    await b.log.pollOnce();

    expect(dataOf(reader.received)).toEqual(sent);
    expect(reader.state.done).toBe(false);
    expect(missing.received).toHaveLength(0);
    expect(missing.state.done).toBe(true);
    expect(missing.state.error).toBeUndefined();

    advanceClock(4_000);
    await b.log.pollOnce();

    expect(reader.state.done).toBe(true);
    expect(reader.state.error).toBeUndefined();
  });

  it('gives a reader of a stopped run the events the run flushes after the stop, and ends it only after them', async () => {
    const a = instance();
    const c = instance();
    const task = await startTask(a);
    const before = emit(task, 'e', 2);
    await a.log.flushOnce();
    const reader = read(c, task.taskId);
    await c.log.pollOnce();
    expect(dataOf(reader.received)).toEqual(before);

    // Another instance writes the stop with no flush of the run's events
    await client.agentTask.update({
      where: { id: task.taskId },
      data: { status: 'cancelled' },
    });
    await c.log.pollOnce();
    expect(reader.state.done).toBe(false);

    // The run sees the stop, and emits its last events through its next flush
    const after = emit(task, 'stopped', 2);
    await a.log.flushOnce();
    advanceClock(4_000);
    await c.log.pollOnce();

    expect(dataOf(reader.received)).toEqual([...before, ...after]);
    expect(reader.state.done).toBe(false);

    await c.log.pollOnce();
    expect(reader.state.done).toBe(true);
  });

  it('ends a reader of a completed task at once', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 2);
    const reader = read(b, task.taskId);

    await a.service.updateTaskStatus(task.taskId, 'completed');
    await b.log.pollOnce();

    expect(dataOf(reader.received)).toEqual(sent);
    expect(reader.state.done).toBe(true);
  });

  it('ends every reader of a task before the application shuts down', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const reader = read(b, task.taskId);
    const second = read(b, task.taskId);

    b.log.beforeApplicationShutdown();

    expect(reader.state.done).toBe(true);
    expect(second.state.done).toBe(true);
  });

  it('inserts once per flush however many tasks have new events', async () => {
    const a = instance();
    const b = instance();
    const tasks = await Promise.all(
      Array.from({ length: 12 }, () => startTask(a)),
    );
    const sent = tasks.map((task, i) => emit(task, `t${i}-`, i + 1));
    const insert = jest.spyOn(client, '$executeRaw');

    await a.log.flushOnce();

    expect(insert).toHaveBeenCalledTimes(1);
    for (const [i, task] of tasks.entries()) {
      const reader = read(b, task.taskId);
      await b.log.pollOnce();
      expect(dataOf(reader.received)).toEqual(sent[i]);
      reader.subscription.unsubscribe();
    }
  });

  it('runs no query when nobody reads, and none when nothing is pending', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    emit(task, 'e', 2);
    await a.log.flushOnce();
    const insert = jest.spyOn(client, '$executeRaw');
    const select = jest.spyOn(client, '$queryRaw');
    const statuses = jest.spyOn(client.agentTask, 'findMany');

    await a.log.flushOnce();
    await b.log.pollOnce();
    expect(insert).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(statuses).not.toHaveBeenCalled();

    const reader = read(b, task.taskId);
    reader.subscription.unsubscribe();
    await b.log.pollOnce();
    expect(select).not.toHaveBeenCalled();
    expect(statuses).not.toHaveBeenCalled();
  });

  it('stops tracking a task once it ended and is fully flushed', async () => {
    const a = instance();
    const task = await startTask(a);
    emit(task, 'e', 2);
    task.stream.complete();

    await a.log.flushOnce();

    expect(flushedOf(a, task.taskId)).toBeUndefined();
    expect(await rowsOf(task.taskId)).toHaveLength(1);
  });

  it('keeps tracking an ended task whose events could not be stored, then stores them', async () => {
    const a = instance();
    const task = await startTask(a);
    const sent = emit(task, 'e', 2);
    task.stream.complete();
    jest
      .spyOn(client, '$executeRaw')
      .mockRejectedValueOnce(new Error('db down'));

    await a.log.flushOnce();
    expect(flushedOf(a, task.taskId)).toBe(0);

    await a.log.flushOnce();
    expect(flushedOf(a, task.taskId)).toBeUndefined();
    const rows = await rowsOf(task.taskId);
    expect(rows.flatMap((r) => JSON.parse(r.events) as string[])).toEqual(sent);
  });

  describe('retention', () => {
    async function taskWith(status: string, updatedAt: Date, createdAt: Date) {
      const user = await createUser();
      const row = await client.agentTask.create({
        data: {
          auth0_user_id: user.id,
          session_id: user.sessionId,
          status,
          updatedAt,
        },
      });
      taskIds.push(row.id);
      await client.agentTaskEvent.create({
        data: {
          task_id: row.id,
          first_seq: 1,
          last_seq: 1,
          events: JSON.stringify(['x']),
          created_at: createdAt,
        },
      });
      return row.id;
    }

    it('keeps active and recently finished tasks, deletes finished ones over 10 minutes old and anything over 2 hours old', async () => {
      const a = instance();
      const now = Date.now();
      const ago = (ms: number) => new Date(now - ms);
      const activeOld = await taskWith(
        'running',
        ago(30 * MINUTE),
        ago(30 * MINUTE),
      );
      const pendingOld = await taskWith(
        'pending',
        ago(30 * MINUTE),
        ago(30 * MINUTE),
      );
      const finishedRecent = await taskWith(
        'completed',
        ago(5 * MINUTE),
        ago(20 * MINUTE),
      );
      const finishedOld = await taskWith(
        'completed',
        ago(11 * MINUTE),
        ago(12 * MINUTE),
      );
      const interruptedOld = await taskWith(
        'interrupted',
        ago(11 * MINUTE),
        ago(12 * MINUTE),
      );
      const activeAncient = await taskWith(
        'running',
        ago(30 * MINUTE),
        ago(121 * MINUTE),
      );

      await a.log.retentionOnce();

      const stored = async (id: string) => (await rowsOf(id)).length;
      expect(await stored(activeOld)).toBe(1);
      expect(await stored(pendingOld)).toBe(1);
      expect(await stored(finishedRecent)).toBe(1);
      expect(await stored(finishedOld)).toBe(0);
      expect(await stored(interruptedOld)).toBe(0);
      expect(await stored(activeAncient)).toBe(0);
    });

    it('logs a failure and does not throw', async () => {
      const a = instance();
      jest
        .spyOn(client, '$executeRaw')
        .mockRejectedValueOnce(new Error('db down'));

      await expect(a.log.retentionOnce()).resolves.toBeUndefined();

      expect(a.logger.warn).toHaveBeenCalledTimes(1);
    });
  });

  it('round-trips non-ASCII text, quotes, backslashes and an escaped NUL exactly', async () => {
    const a = instance();
    const b = instance();
    const task = await startTask(a);
    const sent = [
      JSON.stringify({
        event: 'token',
        data: {
          text: 'Curriculum vitae: Jose Munoz, 日本語, emoji 🚀, ñandú, ü',
        },
      }),
      JSON.stringify({
        event: 'token',
        data: { text: 'say "hi", a\\b, \\n is not a newline, \\u0041' },
      }),
      JSON.stringify('\u0000'),
      JSON.stringify({
        event: 'token',
        data: { text: 'raw NUL \u0000 inside' },
      }),
      'plain text, not JSON: "quoted" \\ back \u0000 nul',
    ];
    for (const data of sent) {
      task.stream.next(data);
    }

    await a.log.flushOnce();
    const reader = read(b, task.taskId);
    await b.log.pollOnce();

    expect(dataOf(reader.received)).toEqual(sent);
  });
});
