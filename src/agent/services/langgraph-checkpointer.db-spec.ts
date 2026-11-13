/**
 * Real-database check of pruning a chat thread's checkpoints, on the real
 * PostgresSaver. The SQL deletes by the saver's key columns and by the
 * `channel_versions` a checkpoint records, which a mocked pool cannot show: the
 * latest state must read back unchanged, and nothing it needs may go.
 *
 * Not part of the default suite (the file name does not end in `.spec.ts`), and
 * run by its own CI step. Run it against the throwaway database only:
 *
 *   CHECKPOINTS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest --testRegex='langgraph-checkpointer\.db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random threads, and is deleted after.
 */
import { randomUUID } from 'node:crypto';
import type {
  Checkpoint,
  CheckpointMetadata,
} from '@langchain/langgraph-checkpoint';
import { Client } from 'pg';
import type { LoggerService } from '../../logger/logger.service';
import { LangGraphCheckpointerService } from './langgraph-checkpointer.service';

jest.setTimeout(60_000);

const DB_URL = process.env.CHECKPOINTS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set CHECKPOINTS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

describe('LangGraphCheckpointerService.pruneThread (real database)', () => {
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService;
  const service = new LangGraphCheckpointerService(
    { get: () => DB_URL } as never,
    logger,
  );
  const db = new Client({ connectionString: DB_URL });
  const threads: string[] = [];

  const newThread = () => {
    const thread = `prune-test:${randomUUID()}`;
    threads.push(thread);
    return thread;
  };

  /** Ids sort like the saver's time-ordered ones: by step. */
  const idOf = (step: number) =>
    `00000000-0000-6000-8000-${String(step).padStart(12, '0')}`;

  /**
   * One step of a graph: `messages` and `counter` change every step, `context`
   * only at step 2, so later checkpoints still name its step 2 version.
   */
  const saveStep = async (thread: string, ns: string, step: number) => {
    const saver = await service.getCheckpointer();
    const versions: Record<string, number> = {
      messages: step + 0.5,
      counter: step + 0.25,
      context: Math.min(step, 2) + 0.75,
    };
    const changed: Record<string, number> = {
      messages: versions.messages,
      counter: versions.counter,
    };
    if (step <= 2) {
      changed.context = versions.context;
    }
    const checkpoint: Checkpoint = {
      v: 4,
      id: idOf(step),
      ts: new Date(2026, 10, 12, 10, step).toISOString(),
      channel_values: {
        messages: Array.from({ length: step }, (_, i) => `message ${i + 1}`),
        counter: step,
        context: step === 1 ? 'first context' : 'second context',
      },
      channel_versions: versions,
      versions_seen: {},
    };
    const metadata: CheckpointMetadata = {
      source: 'loop',
      step,
      parents: {},
    };
    await saver.put(
      {
        configurable: {
          thread_id: thread,
          checkpoint_ns: ns,
          ...(step > 1 && { checkpoint_id: idOf(step - 1) }),
        },
      },
      checkpoint,
      metadata,
      changed,
    );
  };

  const saveWrite = async (thread: string, ns: string, step: number) => {
    const saver = await service.getCheckpointer();
    await saver.putWrites(
      {
        configurable: {
          thread_id: thread,
          checkpoint_ns: ns,
          checkpoint_id: idOf(step),
        },
      },
      [['messages', `pending after step ${step}`]],
      `task-${step}`,
    );
  };

  const count = async (table: string, thread: string, ns?: string) => {
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM public.${table}
       WHERE thread_id = $1 AND ($2::text IS NULL OR checkpoint_ns = $2)`,
      [thread, ns ?? null],
    );
    return Number(rows[0].n);
  };

  const latestOf = async (thread: string, ns = '') => {
    const saver = await service.getCheckpointer();
    return saver.getTuple({
      configurable: { thread_id: thread, checkpoint_ns: ns },
    });
  };

  beforeAll(async () => {
    await db.connect();
    // Creates the saver's tables in the throwaway database when it has none
    await service.getCheckpointer();
  });

  afterAll(async () => {
    const saver = await service.getCheckpointer();
    for (const thread of threads) {
      await saver.deleteThread(thread);
    }
    await db.end();
    await service.onApplicationShutdown();
  });

  it('keeps the latest state as it reads, and removes older checkpoints, their writes and the blobs nothing names', async () => {
    const thread = newThread();
    for (const step of [1, 2, 3, 4]) {
      await saveStep(thread, '', step);
    }
    await saveWrite(thread, '', 2);
    await saveWrite(thread, '', 4);
    expect(await count('checkpoints', thread)).toBe(4);
    expect(await count('checkpoint_writes', thread)).toBe(2);
    // messages x4, counter x4, context x2
    expect(await count('checkpoint_blobs', thread)).toBe(10);
    const before = await latestOf(thread);
    expect(before?.checkpoint.id).toBe(idOf(4));
    expect(before?.pendingWrites).toHaveLength(1);

    await service.pruneThread(thread);

    expect(await count('checkpoints', thread)).toBe(1);
    // The latest checkpoint's pending write stays: a resume needs it
    expect(await count('checkpoint_writes', thread)).toBe(1);
    // messages and counter at step 4, context at its step 2 version
    expect(await count('checkpoint_blobs', thread)).toBe(3);
    expect(await latestOf(thread)).toEqual(before);
    expect((await latestOf(thread))?.checkpoint.channel_values).toEqual({
      messages: ['message 1', 'message 2', 'message 3', 'message 4'],
      counter: 4,
      context: 'second context',
    });
  });

  it('keeps the newest checkpoint of each namespace of the thread', async () => {
    const thread = newThread();
    for (const step of [1, 2, 3]) {
      await saveStep(thread, '', step);
    }
    for (const step of [1, 2]) {
      await saveStep(thread, 'tools:sub', step);
    }
    await saveWrite(thread, 'tools:sub', 1);
    const beforeMain = await latestOf(thread);
    const beforeSub = await latestOf(thread, 'tools:sub');

    await service.pruneThread(thread);

    expect(await count('checkpoints', thread, '')).toBe(1);
    expect(await count('checkpoints', thread, 'tools:sub')).toBe(1);
    expect(await count('checkpoint_writes', thread, 'tools:sub')).toBe(0);
    expect(await latestOf(thread)).toEqual(beforeMain);
    expect(await latestOf(thread, 'tools:sub')).toEqual(beforeSub);
    expect(beforeSub?.checkpoint.id).toBe(idOf(2));
  });

  it('leaves another thread and a thread with one checkpoint untouched, and changes nothing the second time', async () => {
    const pruned = newThread();
    const other = newThread();
    const single = newThread();
    for (const step of [1, 2, 3]) {
      await saveStep(pruned, '', step);
      await saveStep(other, '', step);
    }
    await saveStep(single, '', 1);
    await saveWrite(other, '', 1);
    await saveWrite(single, '', 1);

    await service.pruneThread(pruned);
    await service.pruneThread(pruned);
    await service.pruneThread(single);
    await service.pruneThread(`prune-test:${randomUUID()}`);

    expect(await count('checkpoints', pruned)).toBe(1);
    expect(await count('checkpoint_blobs', pruned)).toBe(3);
    expect(await count('checkpoints', other)).toBe(3);
    expect(await count('checkpoint_writes', other)).toBe(1);
    expect(await count('checkpoint_blobs', other)).toBe(8);
    expect(await count('checkpoints', single)).toBe(1);
    expect(await count('checkpoint_writes', single)).toBe(1);
    expect(await count('checkpoint_blobs', single)).toBe(3);
  });
});
