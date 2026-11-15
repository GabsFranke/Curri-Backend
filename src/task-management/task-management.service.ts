import { createHash, randomBytes } from 'crypto';
import {
  BeforeApplicationShutdown,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { TaskEventStream } from './task-event-stream';
import { TaskEventLogService } from './task-event-log.service';
import { AgentTask, TaskStatus, ActiveTaskInfo } from './task.interface';
import { PrismaService } from 'src/database/prisma.service';
import { Prisma } from '@prisma/client';
import { LoggerService } from 'src/logger/logger.service';
import { getErrorMessage } from 'src/common/utils/error.utils';

/** The CV a run targets: `context.cvId` of its invoke payload (or graph state). */
const cvIdOfPayload = (payload: Prisma.JsonValue | null): string | null => {
  const context = (payload as { context?: unknown } | null)?.context;
  const cvId = (context as { cvId?: unknown } | null | undefined)?.cvId;
  return typeof cvId === 'string' ? cvId : null;
};

const ACTIVE: TaskStatus[] = ['pending', 'running'];
const ENDED: TaskStatus[] = ['completed', 'failed', 'cancelled', 'interrupted'];
const isActive = (status: string): boolean =>
  (ACTIVE as string[]).includes(status);

// The owner renews every 15 s for 60 s, as run-lease.ts does for match runs
const LEASE_MS = 60_000;
const LEASE_RENEW_MS = 15_000;
const STATUS_CHECK_MS = 2_000;
const SWEEP_MS = 30_000;
const CLEANUP_MS = 30 * 60_000;
const STREAM_TICKET_MS = 60_000;

/** Prisma `P2002`: a unique constraint rejected the write. */
const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  'code' in error &&
  error.code === 'P2002';

const hashTicket = (ticket: string): string =>
  createHash('sha256').update(ticket).digest('hex');

/**
 * A chat run lives in one process, so `activeTasks` holds only the tasks
 * running here. Their status is in the database, which every instance reads.
 */
@Injectable()
export class TaskManagementService
  implements OnModuleInit, OnModuleDestroy, BeforeApplicationShutdown
{
  private readonly activeTasks = new Map<string, AgentTask>();
  private timers: NodeJS.Timeout[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly eventLog: TaskEventLogService,
  ) {}

  async onModuleInit() {
    this.timers = [
      setInterval(() => void this.cleanupTasks(), CLEANUP_MS),
      setInterval(() => void this.renewLeases(), LEASE_RENEW_MS),
      setInterval(() => void this.abortTasksEndedElsewhere(), STATUS_CHECK_MS),
      setInterval(() => void this.sweepLapsedTasks(), SWEEP_MS),
    ];
    for (const timer of this.timers) {
      timer.unref();
    }
    await this.sweepLapsedTasks();
  }

  onModuleDestroy() {
    for (const timer of this.timers) {
      clearInterval(timer);
    }
    this.timers = [];
  }

  /** Tasks running in this process that have not ended. */
  private localActiveTasks(): AgentTask[] {
    return [...this.activeTasks.values()].filter((t) => isActive(t.status));
  }

  /**
   * One active run per chat: a second one, from another tab or device, would
   * write to the same LangGraph thread. The partial unique index on
   * `session_id` refuses it, and a run whose lease has lapsed is swept first,
   * so a crash does not block the chat until the next sweep.
   */
  async createTask(
    auth0UserId: string,
    payload?: Prisma.JsonObject,
  ): Promise<AgentTask> {
    // Extract session_id from payload if it exists
    let sessionId: string | undefined;
    if (
      payload &&
      'session_id' in payload &&
      typeof payload.session_id === 'string'
    ) {
      sessionId = payload.session_id;
    }

    // Prepare the data object for Prisma
    const data: Record<string, unknown> = {
      auth0_user_id: auth0UserId,
      status: 'pending',
      payload: payload || Prisma.JsonNull,
      lease_expires_at: new Date(Date.now() + LEASE_MS),
    };

    // Add session_id if it exists
    if (sessionId) {
      data.session_id = sessionId;
    }

    if (sessionId) {
      await this.sweepLapsedTasks(sessionId);
    }

    let dbTask;
    try {
      dbTask = await this.prisma.agentTask.create({
        data: data as unknown as Prisma.AgentTaskCreateInput,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException({
          message: 'Curri is still working on this chat.',
          code: 'CHAT_RUN_ACTIVE',
        });
      }
      throw error;
    }

    const abortController = new AbortController();
    const stream = new TaskEventStream();

    const task: AgentTask = {
      taskId: dbTask.id,
      status: 'pending',
      abortController,
      stream,
      createdAt: dbTask.createdAt,
      updatedAt: dbTask.updatedAt,
      payload: payload,
    };

    this.activeTasks.set(task.taskId, task);
    this.eventLog.track(task.taskId, stream);
    this.logger.log(`Task created and persisted: ${task.taskId}`);
    return task;
  }

  /** A task running in this process, else NotFound. */
  getTask(taskId: string): AgentTask {
    const task = this.activeTasks.get(taskId);
    if (!task) {
      throw new NotFoundException({
        message: `Task with ID ${taskId} not found or is not active.`,
        code: 'TASK_ID_NOT_ACTIVE',
        params: { taskId },
      });
    }
    return task;
  }

  getLocalTask(taskId: string): AgentTask | undefined {
    return this.activeTasks.get(taskId);
  }

  async updateTaskStatus(
    taskId: string,
    status: TaskStatus,
    payload?: Prisma.JsonValue,
  ) {
    const task = this.activeTasks.get(taskId);
    // Prepare the data object for Prisma
    const data: Record<string, unknown> = {
      status,
      updatedAt: new Date(),
    };

    if (payload) {
      data.payload = payload;
    }

    if (!task) {
      this.logger.warn(
        `Task ${taskId} not found in active tasks for status update. It might have been completed or cancelled.`,
      );
      const dbTask = await this.prisma.agentTask.findUnique({
        where: { id: taskId },
      });
      if (dbTask) {
        if (!payload) {
          data.payload = dbTask.payload ?? Prisma.JsonNull;
        }
        await this.prisma.agentTask.update({ where: { id: taskId }, data });
        this.logger.log(
          `Task ${taskId} status updated to: ${status} in DB directly.`,
        );
      }
      return;
    }

    if (payload) {
      task.payload = payload as Record<string, unknown>;
    } else if (task.payload) {
      data.payload = task.payload;
    }

    if (status === 'running') {
      // A cancel that landed while the task was pending must stay cancelled
      const { count } = await this.prisma.agentTask.updateMany({
        where: { id: taskId, status: 'pending' },
        data,
      });
      if (count === 0) {
        this.logger.warn(
          `Task ${taskId} is no longer pending, so it was not set to running.`,
        );
        return;
      }
      task.status = status;
    } else {
      // The events first: a reader on another instance stops at the status,
      // and must have read every event by then
      if (ENDED.includes(status)) {
        await this.eventLog.flush();
      }
      // Before the write, so the status check never reads an ended row under
      // a task still marked active here
      task.status = status;
      await this.prisma.agentTask.update({
        where: { id: taskId },
        data,
      });
    }

    task.updatedAt = new Date();
    this.logger.log(`Task ${taskId} status updated to: ${status}`);
  }

  /**
   * Cancels an active task of this user, on whichever instance runs it. A task
   * running here stops at once; on another instance its owner sees the status
   * in {@link abortTasksEndedElsewhere}.
   */
  async cancelTask(taskId: string, userId: string) {
    this.logger.log(`Task cancellation requested: ${taskId}`);
    const row = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
      select: { auth0_user_id: true, status: true },
    });
    if (!row || row.auth0_user_id !== userId) {
      throw new NotFoundException({
        message: `Task with ID ${taskId} not found.`,
        code: 'TASK_ID_NOT_FOUND',
        params: { taskId },
      });
    }

    if (!isActive(row.status)) {
      this.logger.warn(
        `Attempted to cancel task ${taskId} which is not in a cancellable state (${row.status})`,
      );
      return;
    }

    // Marked before the write, so the status check does not cancel it twice
    const task = this.activeTasks.get(taskId);
    const local = task && isActive(task.status) ? task : undefined;
    if (local) {
      local.status = 'cancelled';
    }
    try {
      await this.prisma.agentTask.updateMany({
        where: { id: taskId, status: { in: ACTIVE } },
        data: { status: 'cancelled' },
      });
    } finally {
      // Stop means stop: a failed write must not leave the run going, marked
      // ended here, where neither the status check nor a retry would reach it
      if (local) {
        this.abortCancelled(local);
      }
    }
    this.logger.log(`Task cancellation processed: ${taskId}`);
  }

  private abortCancelled(task: AgentTask) {
    task.status = 'cancelled';
    task.abortController.abort('USER_CANCELLED');
    task.stream.next(
      JSON.stringify({
        event: 'ui_action',
        data: {
          type: 'SHOW_SNACKBAR',
          payload: { message: 'Agent task cancelled.' },
        },
      }),
    );
  }

  deleteTask(taskId: string) {
    const task = this.activeTasks.get(taskId);
    if (task) {
      task.stream.complete();
      this.activeTasks.delete(taskId);
      this.logger.log(`Task ${taskId} removed from active tasks.`);
    } else {
      this.logger.warn(
        `Attempted to delete task ${taskId} which is not in active tasks.`,
      );
    }
  }

  private async cleanupTasks() {
    const now = new Date();
    this.logger.log('Running cleanup for stale active tasks...');
    for (const [taskId, task] of this.activeTasks.entries()) {
      const age = now.getTime() - task.createdAt.getTime();
      if (age > CLEANUP_MS) {
        this.logger.warn(`Stale active task ${taskId} is being aborted.`);
        if (isActive(task.status)) {
          task.abortController.abort('TIMEOUT');
          await this.updateTaskStatus(taskId, 'failed');
        }
        this.deleteTask(taskId);
        this.logger.log(`Cleaned up stale active task: ${taskId}`);
      }
    }
  }

  /** Renews the lease of every task running here, in one query. */
  async renewLeases() {
    const ids = this.localActiveTasks().map((t) => t.taskId);
    if (ids.length === 0) {
      return;
    }
    try {
      await this.prisma.agentTask.updateMany({
        where: { id: { in: ids }, status: { in: ACTIVE } },
        data: { lease_expires_at: new Date(Date.now() + LEASE_MS) },
      });
    } catch (error) {
      this.logger.warn(`Task lease renewal failed: ${getErrorMessage(error)}`);
    }
  }

  /**
   * Aborts the tasks running here whose row is no longer active: cancelled
   * from another instance, or swept to `interrupted` while this one was alive.
   */
  async abortTasksEndedElsewhere() {
    const ids = this.localActiveTasks().map((t) => t.taskId);
    if (ids.length === 0) {
      return;
    }
    try {
      const ended = await this.prisma.agentTask.findMany({
        where: { id: { in: ids }, status: { notIn: ACTIVE } },
        select: { id: true, status: true },
      });
      for (const { id, status } of ended) {
        const task = this.activeTasks.get(id);
        if (!task || !isActive(task.status)) {
          continue;
        }
        if (status === 'cancelled') {
          this.abortCancelled(task);
        } else {
          this.logger.warn(`Task ${id} lost its lease (${status}); aborting.`);
          task.status = status as TaskStatus;
          task.abortController.abort('LEASE_LOST');
        }
      }
    } catch (error) {
      this.logger.warn(`Task status check failed: ${getErrorMessage(error)}`);
    }
  }

  /**
   * Marks active tasks with a missing or lapsed lease `interrupted`, those of
   * one chat or all.
   */
  async sweepLapsedTasks(sessionId?: string) {
    try {
      const { count } = await this.prisma.agentTask.updateMany({
        where: {
          ...(sessionId ? { session_id: sessionId } : {}),
          status: { in: ACTIVE },
          OR: [
            { lease_expires_at: null },
            { lease_expires_at: { lt: new Date() } },
          ],
        },
        data: { status: 'interrupted' },
      });
      if (count > 0) {
        this.logger.log(
          `Marked ${count} tasks with a lapsed lease interrupted.`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Task sweep failed: ${getErrorMessage(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }

  /**
   * Before the HTTP server closes: the runs here end with this process, so
   * their rows must not wait for the lease to lapse. Must not throw.
   */
  async beforeApplicationShutdown() {
    const tasks = this.localActiveTasks();
    if (tasks.length === 0) {
      return;
    }
    try {
      // Before the status, for the same reason as in updateTaskStatus
      await this.eventLog.flush();
      await this.prisma.agentTask.updateMany({
        where: {
          id: { in: tasks.map((t) => t.taskId) },
          status: { in: ACTIVE },
        },
        data: { status: 'interrupted' },
      });
    } catch (error) {
      this.logger.error(
        `Could not mark tasks interrupted at shutdown: ${getErrorMessage(error)}`,
      );
    } finally {
      for (const task of tasks) {
        task.status = 'interrupted';
        task.abortController.abort('SHUTDOWN');
      }
    }
  }

  /**
   * Get active task info for a session (for reconnection purposes).
   * Returns the run still alive, else one that stopped within 5 minutes.
   */
  async getActiveTaskInfoForSession(
    userId: string,
    sessionId: string,
  ): Promise<ActiveTaskInfo | null> {
    const alive = await this.prisma.agentTask.findFirst({
      where: {
        auth0_user_id: userId,
        session_id: sessionId,
        status: { in: ACTIVE },
        lease_expires_at: { gt: new Date() },
      },
      orderBy: { updatedAt: 'desc' },
    });
    if (alive) {
      return {
        taskId: alive.id,
        sessionId: sessionId,
        status: alive.status as TaskStatus,
        createdAt: alive.createdAt.toISOString(),
        canReconnect: true,
        cvId: cvIdOfPayload(alive.payload),
      };
    }

    // Check database for recently interrupted tasks (within last 5 minutes)
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000);
    const dbTask = await this.prisma.agentTask.findFirst({
      where: {
        auth0_user_id: userId,
        session_id: sessionId,
        status: { in: ['running', 'interrupted'] },
        updatedAt: { gte: fiveMinutesAgo },
      },
      orderBy: { updatedAt: 'desc' },
    });

    if (dbTask) {
      return {
        taskId: dbTask.id,
        sessionId: sessionId,
        status: dbTask.status as TaskStatus,
        createdAt: dbTask.createdAt.toISOString(),
        canReconnect: false,
        cvId: cvIdOfPayload(dbTask.payload),
      };
    }

    return null;
  }

  /**
   * Get task status with additional reconnection info
   */
  async getTaskStatusWithInfo(
    taskId: string,
    userId: string,
  ): Promise<{
    status: TaskStatus;
    canReconnect: boolean;
    sessionId?: string;
  } | null> {
    const dbTask = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
    });

    if (!dbTask || dbTask.auth0_user_id !== userId) {
      return null;
    }

    return {
      status: dbTask.status as TaskStatus,
      canReconnect:
        isActive(dbTask.status) &&
        !!dbTask.lease_expires_at &&
        dbTask.lease_expires_at.getTime() > Date.now(),
      sessionId: dbTask.session_id || undefined,
    };
  }

  /**
   * A one-minute ticket for the stream route, whose `EventSource` cannot send
   * the login token. Only the hash is stored.
   */
  async issueStreamTicket(taskId: string, userId: string): Promise<string> {
    const row = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
      select: { auth0_user_id: true },
    });
    if (!row || row.auth0_user_id !== userId) {
      throw new NotFoundException({
        message: `Task with ID ${taskId} not found.`,
        code: 'TASK_ID_NOT_FOUND',
        params: { taskId },
      });
    }
    const ticket = randomBytes(32).toString('base64url');
    await this.prisma.agentTask.update({
      where: { id: taskId },
      data: {
        stream_ticket_hash: hashTicket(ticket),
        stream_ticket_expires_at: new Date(Date.now() + STREAM_TICKET_MS),
      },
    });
    return ticket;
  }

  async acceptsStreamTicket(taskId: string, ticket: string): Promise<boolean> {
    const matches = await this.prisma.agentTask.count({
      where: {
        id: taskId,
        stream_ticket_hash: hashTicket(ticket),
        stream_ticket_expires_at: { gt: new Date() },
      },
    });
    return matches > 0;
  }
}
