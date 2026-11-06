/**
 * Real-database checks of chat runs across instances, with two
 * TaskManagementService objects on one database standing in for two Cloud Run
 * instances: a live lease survives another instance booting, a lapsed or
 * missing lease is swept to `interrupted`, status and reconnect are read from
 * the database, cancel works from the other instance, the stream ticket,
 * shutdown, and the owner aborting a run whose row ended elsewhere.
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`), and run by its own CI step. Run it against the throwaway database only:
 *
 *   TASK_MANAGEMENT_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/task-management --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users, and is deleted
 * afterwards.
 */
import { createHash, randomUUID } from 'crypto';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../database/prisma-adapter';
import type { PrismaService } from '../database/prisma.service';
import type { LoggerService } from '../logger/logger.service';
import { TaskManagementService } from './task-management.service';
import { TaskEventLogService } from './task-event-log.service';

jest.setTimeout(60_000);

const DB_URL = process.env.TASK_MANAGEMENT_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set TASK_MANAGEMENT_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const RUN = randomUUID().slice(0, 8);

describe('task management across instances (real database)', () => {
  const client = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const prisma = client as unknown as PrismaService;
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;
  // Two instances of the service on one database
  const instanceA = new TaskManagementService(
    prisma,
    logger,
    new TaskEventLogService(prisma, logger),
  );
  const instanceB = new TaskManagementService(
    prisma,
    logger,
    new TaskEventLogService(prisma, logger),
  );

  const users: string[] = [];
  const taskIds: string[] = [];

  afterAll(async () => {
    instanceA.onModuleDestroy();
    instanceB.onModuleDestroy();
    // The session foreign key restricts, so the tasks go before the users
    await client.agentTask.deleteMany({ where: { id: { in: taskIds } } });
    await client.appUser.deleteMany({
      where: { auth0_user_id: { in: users } },
    });
    await client.$disconnect();
  });

  /** A new user with a chat session. */
  async function createUser() {
    const id = `task-test|${RUN}-${randomUUID().slice(0, 8)}`;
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

  /** The same user in another chat: a chat has one active run at a time. */
  async function anotherChat(user: { id: string; sessionId: string }) {
    const session = await client.chatSession.create({
      data: { auth0_user_id: user.id },
    });
    return { id: user.id, sessionId: session.id };
  }

  /** A running task started on `instance`. */
  async function startTask(
    instance: TaskManagementService,
    user: { id: string; sessionId: string },
  ) {
    const task = await instance.createTask(user.id, {
      session_id: user.sessionId,
    });
    taskIds.push(task.taskId);
    await instance.updateTaskStatus(task.taskId, 'running');
    return task;
  }

  const rowOf = (taskId: string) =>
    client.agentTask.findUniqueOrThrow({ where: { id: taskId } });

  const lapseLease = (taskId: string) =>
    client.agentTask.update({
      where: { id: taskId },
      data: { lease_expires_at: new Date(Date.now() - 1000) },
    });

  it('keeps a task with a live lease running when another instance boots', async () => {
    const user = await createUser();
    const task = await startTask(instanceA, user);

    await instanceB.onModuleInit();
    instanceB.onModuleDestroy();

    expect((await rowOf(task.taskId)).status).toBe('running');
    expect(task.abortController.signal.aborted).toBe(false);
  });

  it('sweeps a lapsed lease and a missing lease to interrupted, and leaves a live one', async () => {
    const user = await createUser();
    const make = async (lease: Date | null, status = 'running') => {
      const chat = await anotherChat(user);
      const row = await client.agentTask.create({
        data: {
          auth0_user_id: user.id,
          session_id: chat.sessionId,
          status,
          lease_expires_at: lease,
        },
      });
      taskIds.push(row.id);
      return row.id;
    };
    const lapsed = await make(new Date(Date.now() - 1000));
    const lapsedPending = await make(new Date(Date.now() - 1000), 'pending');
    const missing = await make(null);
    const live = await make(new Date(Date.now() + 60_000));
    const finished = await make(null, 'completed');

    await instanceB.sweepLapsedTasks();

    const statusOf = async (id: string) => (await rowOf(id)).status;
    expect(await statusOf(lapsed)).toBe('interrupted');
    expect(await statusOf(lapsedPending)).toBe('interrupted');
    expect(await statusOf(missing)).toBe('interrupted');
    expect(await statusOf(live)).toBe('running');
    expect(await statusOf(finished)).toBe('completed');
  });

  it('reports a task running on another instance as reconnectable', async () => {
    const user = await createUser();
    const task = await startTask(instanceA, user);

    const status = await instanceB.getTaskStatusWithInfo(task.taskId, user.id);
    const active = await instanceB.getActiveTaskInfoForSession(
      user.id,
      user.sessionId,
    );

    expect(instanceB.getLocalTask(task.taskId)).toBeUndefined();
    expect(status).toEqual({
      status: 'running',
      canReconnect: true,
      sessionId: user.sessionId,
    });
    expect(active).toMatchObject({
      taskId: task.taskId,
      status: 'running',
      canReconnect: true,
    });

    await lapseLease(task.taskId);

    expect(
      (await instanceB.getTaskStatusWithInfo(task.taskId, user.id))
        ?.canReconnect,
    ).toBe(false);
  });

  it('cancels from the other instance, and the owner aborts on its next check', async () => {
    const user = await createUser();
    const task = await startTask(instanceA, user);
    const seen: string[] = [];
    task.stream.events().subscribe(({ data }) => seen.push(data));

    await instanceB.cancelTask(task.taskId, user.id);

    expect((await rowOf(task.taskId)).status).toBe('cancelled');
    expect(task.abortController.signal.aborted).toBe(false);

    await instanceA.abortTasksEndedElsewhere();

    expect(task.abortController.signal.aborted).toBe(true);
    expect(task.abortController.signal.reason).toBe('USER_CANCELLED');
    expect(task.status).toBe('cancelled');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('Agent task cancelled.');

    // It acts once
    await instanceA.abortTasksEndedElsewhere();
    expect(seen).toHaveLength(1);
  });

  it('cancels at once on the instance that runs the task', async () => {
    const user = await createUser();
    const task = await startTask(instanceA, user);

    await instanceA.cancelTask(task.taskId, user.id);

    expect((await rowOf(task.taskId)).status).toBe('cancelled');
    expect(task.abortController.signal.reason).toBe('USER_CANCELLED');
  });

  it('refuses a cancel by another user and leaves the task alone', async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const task = await startTask(instanceA, owner);

    await expect(
      instanceB.cancelTask(task.taskId, stranger.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      instanceA.cancelTask(task.taskId, stranger.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await instanceA.abortTasksEndedElsewhere();

    expect((await rowOf(task.taskId)).status).toBe('running');
    expect(task.abortController.signal.aborted).toBe(false);
  });

  it('does not let a task cancelled while pending become running', async () => {
    const user = await createUser();
    const task = await instanceA.createTask(user.id, {
      session_id: user.sessionId,
    });
    taskIds.push(task.taskId);

    await instanceB.cancelTask(task.taskId, user.id);
    await instanceA.updateTaskStatus(task.taskId, 'running');

    expect((await rowOf(task.taskId)).status).toBe('cancelled');
  });

  it('renews the lease of a running task, and not one that ended', async () => {
    const user = await createUser();
    const running = await startTask(instanceA, user);
    const cancelled = await startTask(instanceA, await anotherChat(user));
    await instanceB.cancelTask(cancelled.taskId, user.id);
    const soon = new Date(Date.now() + 5000);
    await client.agentTask.updateMany({
      where: { id: { in: [running.taskId, cancelled.taskId] } },
      data: { lease_expires_at: soon },
    });

    await instanceA.renewLeases();

    const renewed = (await rowOf(running.taskId)).lease_expires_at;
    expect(renewed!.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect((await rowOf(cancelled.taskId)).lease_expires_at).toEqual(soon);
  });

  describe('stream ticket', () => {
    it('is accepted on any instance for its window, and only its hash is stored', async () => {
      const user = await createUser();
      const task = await startTask(instanceA, user);

      const ticket = await instanceB.issueStreamTicket(task.taskId, user.id);

      expect(await instanceA.acceptsStreamTicket(task.taskId, ticket)).toBe(
        true,
      );
      expect(await instanceB.acceptsStreamTicket(task.taskId, ticket)).toBe(
        true,
      );
      const row = await rowOf(task.taskId);
      expect(row.stream_ticket_hash).toBe(
        createHash('sha256').update(ticket).digest('hex'),
      );
      expect(JSON.stringify(row)).not.toContain(ticket);
      expect(Buffer.from(ticket, 'base64url')).toHaveLength(32);
      const windowMs = row.stream_ticket_expires_at!.getTime() - Date.now();
      expect(windowMs).toBeGreaterThan(50_000);
      expect(windowMs).toBeLessThanOrEqual(60_000);
    });

    it('is refused when wrong, expired, or for another task', async () => {
      const user = await createUser();
      const task = await startTask(instanceA, user);
      const other = await startTask(instanceA, await anotherChat(user));
      const ticket = await instanceA.issueStreamTicket(task.taskId, user.id);

      expect(await instanceB.acceptsStreamTicket(task.taskId, 'nope')).toBe(
        false,
      );
      expect(await instanceB.acceptsStreamTicket(task.taskId, '')).toBe(false);
      expect(await instanceB.acceptsStreamTicket(other.taskId, ticket)).toBe(
        false,
      );
      expect(await instanceB.acceptsStreamTicket('no-such-task', ticket)).toBe(
        false,
      );

      await client.agentTask.update({
        where: { id: task.taskId },
        data: { stream_ticket_expires_at: new Date(Date.now() - 1000) },
      });

      expect(await instanceB.acceptsStreamTicket(task.taskId, ticket)).toBe(
        false,
      );
    });

    it('is not issued to another user, or for an unknown task', async () => {
      const owner = await createUser();
      const stranger = await createUser();
      const task = await startTask(instanceA, owner);

      await expect(
        instanceB.issueStreamTicket(task.taskId, stranger.id),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        instanceB.issueStreamTicket('no-such-task', owner.id),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect((await rowOf(task.taskId)).stream_ticket_hash).toBeNull();
    });

    it('is issued for a task that has finished', async () => {
      const user = await createUser();
      const task = await startTask(instanceA, user);
      await instanceA.updateTaskStatus(task.taskId, 'completed');

      const ticket = await instanceB.issueStreamTicket(task.taskId, user.id);

      expect(await instanceA.acceptsStreamTicket(task.taskId, ticket)).toBe(
        true,
      );
    });
  });

  it('marks local tasks interrupted and aborts them at shutdown, and only those', async () => {
    const user = await createUser();
    const first = await startTask(instanceA, user);
    const second = await startTask(instanceA, await anotherChat(user));
    const finished = await startTask(instanceA, await anotherChat(user));
    await instanceA.updateTaskStatus(finished.taskId, 'completed');
    const remote = await startTask(instanceB, await anotherChat(user));

    await instanceA.beforeApplicationShutdown();

    for (const task of [first, second]) {
      expect((await rowOf(task.taskId)).status).toBe('interrupted');
      expect(task.abortController.signal.reason).toBe('SHUTDOWN');
    }
    expect((await rowOf(finished.taskId)).status).toBe('completed');
    expect(finished.abortController.signal.aborted).toBe(false);
    expect((await rowOf(remote.taskId)).status).toBe('running');
    expect(remote.abortController.signal.aborted).toBe(false);
  });

  it('aborts a run whose row was swept to interrupted while its owner is alive', async () => {
    const user = await createUser();
    const task = await startTask(instanceA, user);
    await lapseLease(task.taskId);

    await instanceB.sweepLapsedTasks();
    expect((await rowOf(task.taskId)).status).toBe('interrupted');
    expect(task.abortController.signal.aborted).toBe(false);

    await instanceA.abortTasksEndedElsewhere();

    expect(task.abortController.signal.aborted).toBe(true);
    expect(task.abortController.signal.reason).toBe('LEASE_LOST');
  });

  describe('one active run per chat', () => {
    const conflict = {
      message: 'Curri is still working on this chat.',
      code: 'CHAT_RUN_ACTIVE',
    };

    it('lets one of two concurrent creates through and refuses the other', async () => {
      const user = await createUser();

      const results = await Promise.allSettled([
        instanceA.createTask(user.id, { session_id: user.sessionId }),
        instanceB.createTask(user.id, { session_id: user.sessionId }),
      ]);

      const created = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r) => r.status === 'rejected');
      for (const r of created) {
        taskIds.push(r.value.taskId);
      }
      expect(created).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const reason = refused[0].reason as ConflictException;
      expect(reason).toBeInstanceOf(ConflictException);
      expect(reason.getResponse()).toEqual(conflict);
      expect(
        await client.agentTask.count({
          where: { session_id: user.sessionId },
        }),
      ).toBe(1);
    });

    it('refuses a second run while the first is pending or running', async () => {
      const user = await createUser();
      const first = await instanceA.createTask(user.id, {
        session_id: user.sessionId,
      });
      taskIds.push(first.taskId);

      await expect(
        instanceB.createTask(user.id, { session_id: user.sessionId }),
      ).rejects.toBeInstanceOf(ConflictException);

      await instanceA.updateTaskStatus(first.taskId, 'running');

      await expect(
        instanceB.createTask(user.id, { session_id: user.sessionId }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('is not blocked by a run whose lease has lapsed, which becomes interrupted', async () => {
      const user = await createUser();
      const crashed = await startTask(instanceA, user);
      await lapseLease(crashed.taskId);

      const next = await instanceB.createTask(user.id, {
        session_id: user.sessionId,
      });
      taskIds.push(next.taskId);

      expect((await rowOf(crashed.taskId)).status).toBe('interrupted');
      expect((await rowOf(next.taskId)).status).toBe('pending');
    });

    it('is not blocked by a run with no lease at all', async () => {
      const user = await createUser();
      const old = await client.agentTask.create({
        data: {
          auth0_user_id: user.id,
          session_id: user.sessionId,
          status: 'running',
          lease_expires_at: null,
        },
      });
      taskIds.push(old.id);

      const next = await instanceA.createTask(user.id, {
        session_id: user.sessionId,
      });
      taskIds.push(next.taskId);

      expect((await rowOf(old.id)).status).toBe('interrupted');
    });

    it.each(['completed', 'failed', 'cancelled', 'interrupted'] as const)(
      'is not blocked by a %s run',
      async (status) => {
        const user = await createUser();
        const first = await startTask(instanceA, user);
        await instanceA.updateTaskStatus(first.taskId, status);

        const next = await instanceB.createTask(user.id, {
          session_id: user.sessionId,
        });
        taskIds.push(next.taskId);

        expect((await rowOf(next.taskId)).status).toBe('pending');
        expect((await rowOf(first.taskId)).status).toBe(status);
      },
    );

    it('sweeps only the chat it creates in', async () => {
      const user = await createUser();
      const live = await startTask(instanceA, user);
      const otherChat = await anotherChat(user);
      const lapsedElsewhere = await startTask(instanceA, otherChat);
      await lapseLease(lapsedElsewhere.taskId);

      const next = await instanceB.createTask(user.id, {
        session_id: await anotherChat(user).then((c) => c.sessionId),
      });
      taskIds.push(next.taskId);

      expect((await rowOf(live.taskId)).status).toBe('running');
      // Another chat's lapsed row is left for the periodic sweep
      expect((await rowOf(lapsedElsewhere.taskId)).status).toBe('running');
    });

    it('lets another chat of the same user, and another user, run at once', async () => {
      const user = await createUser();
      const stranger = await createUser();
      await startTask(instanceA, user);

      const sameUser = await startTask(instanceB, await anotherChat(user));
      const otherUser = await startTask(instanceB, stranger);

      expect((await rowOf(sameUser.taskId)).status).toBe('running');
      expect((await rowOf(otherUser.taskId)).status).toBe('running');
    });
  });
});
