import { ConflictException, NotFoundException } from '@nestjs/common';
import { TaskManagementService } from './task-management.service';
import type { PrismaService } from 'src/database/prisma.service';
import type { LoggerService } from 'src/logger/logger.service';
import type { TaskEventLogService } from './task-event-log.service';

describe('TaskManagementService', () => {
  const prisma = {
    agentTask: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      count: jest.fn(),
    },
  };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const eventLog = { track: jest.fn(), flush: jest.fn() };
  let service: TaskManagementService;

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.agentTask.updateMany.mockResolvedValue({ count: 1 });
    service = new TaskManagementService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
      eventLog as unknown as TaskEventLogService,
    );
  });

  const row = (payload: unknown, extra: Record<string, unknown> = {}) => ({
    id: 'task-1',
    auth0_user_id: 'user-1',
    session_id: 'session-1',
    status: 'running',
    payload,
    lease_expires_at: new Date(Date.now() + 60_000),
    createdAt: new Date('2026-10-29T10:00:00.000Z'),
    updatedAt: new Date('2026-10-29T10:00:00.000Z'),
    ...extra,
  });

  describe('getActiveTaskInfoForSession', () => {
    it('names the CV of a run whose lease holds, and can be reconnected', async () => {
      prisma.agentTask.findFirst.mockResolvedValue(
        row({ session_id: 'session-1', context: { cvId: 'cv-1' } }),
      );

      const info = await service.getActiveTaskInfoForSession(
        'user-1',
        'session-1',
      );

      expect(info).toMatchObject({
        taskId: 'task-1',
        status: 'running',
        canReconnect: true,
        cvId: 'cv-1',
      });
      expect(prisma.agentTask.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { in: ['pending', 'running'] },
            lease_expires_at: { gt: expect.any(Date) as Date },
          }) as unknown,
        }),
      );
    });

    it('names the CV of an interrupted run read from the database, without reconnect', async () => {
      prisma.agentTask.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          row(
            { context: { cvId: 'cv-2' } },
            { status: 'interrupted', lease_expires_at: null },
          ),
        );

      const info = await service.getActiveTaskInfoForSession(
        'user-1',
        'session-1',
      );

      expect(info).toMatchObject({
        taskId: 'task-1',
        status: 'interrupted',
        canReconnect: false,
        cvId: 'cv-2',
      });
    });

    it('is null when nothing is alive or recently interrupted', async () => {
      prisma.agentTask.findFirst.mockResolvedValue(null);

      await expect(
        service.getActiveTaskInfoForSession('user-1', 'session-1'),
      ).resolves.toBeNull();
    });

    it.each([
      ['no context', { session_id: 'session-1' }],
      ['a string context', { context: 'cv please' }],
      ['a context without a cvId', { context: { jobTitle: 'Engineer' } }],
      ['no payload', null],
    ])('has a null cvId for %s', async (_name, payload) => {
      prisma.agentTask.findFirst.mockResolvedValue(row(payload));

      const info = await service.getActiveTaskInfoForSession(
        'user-1',
        'session-1',
      );

      expect(info?.cvId).toBeNull();
    });
  });

  describe('getTaskStatusWithInfo', () => {
    it.each([
      ['a running task with a live lease', 'running', 60_000, true],
      ['a pending task with a live lease', 'pending', 60_000, true],
      ['a running task with a lapsed lease', 'running', -1_000, false],
      ['a running task with no lease', 'running', null, false],
      ['a finished task', 'completed', 60_000, false],
    ])('reads %s from the row', async (_name, status, leaseIn, expected) => {
      prisma.agentTask.findUnique.mockResolvedValue(
        row(null, {
          status,
          lease_expires_at:
            leaseIn === null ? null : new Date(Date.now() + leaseIn),
        }),
      );

      const info = await service.getTaskStatusWithInfo('task-1', 'user-1');

      expect(info).toEqual({
        status,
        canReconnect: expected,
        sessionId: 'session-1',
      });
    });

    it('is null for another user, or for a task that does not exist', async () => {
      prisma.agentTask.findUnique.mockResolvedValueOnce(row(null));
      await expect(
        service.getTaskStatusWithInfo('task-1', 'user-2'),
      ).resolves.toBeNull();

      prisma.agentTask.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.getTaskStatusWithInfo('task-9', 'user-1'),
      ).resolves.toBeNull();
    });
  });

  describe('createTask and updateTaskStatus', () => {
    it('gives a new task a lease of about 60 seconds', async () => {
      prisma.agentTask.create.mockResolvedValue(row({}, { status: 'pending' }));

      await service.createTask('user-1', { session_id: 'session-1' });

      const data = (
        prisma.agentTask.create.mock.calls[0] as [
          { data: { lease_expires_at: Date } },
        ]
      )[0].data;
      const leaseMs = data.lease_expires_at.getTime() - Date.now();
      expect(leaseMs).toBeGreaterThan(55_000);
      expect(leaseMs).toBeLessThanOrEqual(60_000);
    });

    it('sweeps the lapsed active rows of its own chat before it creates the task', async () => {
      prisma.agentTask.create.mockResolvedValue(row({}, { status: 'pending' }));

      await service.createTask('user-1', { session_id: 'session-1' });

      expect(prisma.agentTask.updateMany).toHaveBeenCalledWith({
        where: {
          session_id: 'session-1',
          status: { in: ['pending', 'running'] },
          OR: [
            { lease_expires_at: null },
            { lease_expires_at: { lt: expect.any(Date) } },
          ],
        },
        data: { status: 'interrupted' },
      });
      expect(
        prisma.agentTask.updateMany.mock.invocationCallOrder[0],
      ).toBeLessThan(prisma.agentTask.create.mock.invocationCallOrder[0]);
    });

    it('is a 409 CHAT_RUN_ACTIVE when the chat has an active run, and tracks nothing', async () => {
      prisma.agentTask.create.mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
      );

      const error = await service
        .createTask('user-1', { session_id: 'session-1' })
        .catch((thrown: unknown) => thrown);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toEqual({
        message: 'Curri is still working on this chat.',
        code: 'CHAT_RUN_ACTIVE',
      });
      expect(eventLog.track).not.toHaveBeenCalled();
    });

    it('does not turn another database error into a conflict', async () => {
      prisma.agentTask.create.mockRejectedValue(new Error('connection lost'));

      await expect(
        service.createTask('user-1', { session_id: 'session-1' }),
      ).rejects.toThrow('connection lost');
    });

    it('writes running only over a pending row, and leaves a cancelled task as it is', async () => {
      prisma.agentTask.create.mockResolvedValue(row({}, { status: 'pending' }));
      const task = await service.createTask('user-1', {
        session_id: 'session-1',
      });
      prisma.agentTask.updateMany.mockResolvedValue({ count: 0 });

      await service.updateTaskStatus('task-1', 'running');

      expect(prisma.agentTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'task-1', status: 'pending' },
        }),
      );
      expect(task.status).toBe('pending');
    });
  });

  describe('events of a run', () => {
    const startTask = async () => {
      prisma.agentTask.create.mockResolvedValue(row({}, { status: 'pending' }));
      return service.createTask('user-1', { session_id: 'session-1' });
    };

    it('tracks the stream of a new task for the event log', async () => {
      const task = await startTask();

      expect(eventLog.track).toHaveBeenCalledWith('task-1', task.stream);
    });

    it.each(['completed', 'failed', 'cancelled', 'interrupted'] as const)(
      'flushes the events before it writes %s',
      async (status) => {
        await startTask();

        await service.updateTaskStatus('task-1', status);

        expect(eventLog.flush).toHaveBeenCalledTimes(1);
        expect(eventLog.flush.mock.invocationCallOrder[0]).toBeLessThan(
          prisma.agentTask.update.mock.invocationCallOrder[0],
        );
      },
    );

    it('does not flush for running, and not for a task that is not here', async () => {
      await startTask();
      await service.updateTaskStatus('task-1', 'running');
      prisma.agentTask.findUnique.mockResolvedValue(null);
      await service.updateTaskStatus('other-task', 'completed');

      expect(eventLog.flush).not.toHaveBeenCalled();
    });

    it('flushes at shutdown before it marks the tasks interrupted', async () => {
      await startTask();

      await service.beforeApplicationShutdown();

      expect(eventLog.flush).toHaveBeenCalledTimes(1);
      // The last call: creating the task swept its chat first
      expect(eventLog.flush.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.agentTask.updateMany.mock.invocationCallOrder.at(-1)!,
      );
    });
  });

  describe('cancelTask', () => {
    it('is NotFound for another user, and for a task that does not exist, and changes nothing', async () => {
      prisma.agentTask.findUnique.mockResolvedValueOnce(row(null));
      await expect(
        service.cancelTask('task-1', 'user-2'),
      ).rejects.toBeInstanceOf(NotFoundException);

      prisma.agentTask.findUnique.mockResolvedValueOnce(null);
      await expect(
        service.cancelTask('task-9', 'user-1'),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(prisma.agentTask.updateMany).not.toHaveBeenCalled();
    });

    it('returns quietly for a task that has finished', async () => {
      prisma.agentTask.findUnique.mockResolvedValue(
        row(null, { status: 'completed' }),
      );

      await expect(
        service.cancelTask('task-1', 'user-1'),
      ).resolves.toBeUndefined();

      expect(prisma.agentTask.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('timers', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    it('survives a failed sweep at boot', async () => {
      prisma.agentTask.updateMany.mockRejectedValue(new Error('db down'));

      await expect(service.onModuleInit()).resolves.toBeUndefined();

      service.onModuleDestroy();
      expect(logger.error).toHaveBeenCalled();
    });

    it('stops every timer on destroy', async () => {
      jest.useFakeTimers();
      await service.onModuleInit();
      expect(jest.getTimerCount()).toBe(4);

      service.onModuleDestroy();

      expect(jest.getTimerCount()).toBe(0);
    });

    it('never holds the process open with a timer', async () => {
      await service.onModuleInit();

      const timers = (service as unknown as { timers: NodeJS.Timeout[] })
        .timers;
      service.onModuleDestroy();

      expect(timers).toHaveLength(4);
      expect(timers.every((t) => !t.hasRef())).toBe(true);
    });

    it('skips its queries when no task runs here', async () => {
      await service.renewLeases();
      await service.abortTasksEndedElsewhere();

      expect(prisma.agentTask.updateMany).not.toHaveBeenCalled();
      expect(prisma.agentTask.findMany).not.toHaveBeenCalled();
    });
  });
});
