import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { AgentTask, TaskStatus, ActiveTaskInfo } from './task.interface';
import { PrismaService } from 'src/database/prisma.service';
import { Prisma } from '@prisma/client';
import { LoggerService } from 'src/logger/logger.service';

/** The CV a run targets: `context.cvId` of its invoke payload (or graph state). */
const cvIdOfPayload = (payload: Prisma.JsonValue | null): string | null => {
  const context = (payload as { context?: unknown } | null)?.context;
  const cvId = (context as { cvId?: unknown } | null | undefined)?.cvId;
  return typeof cvId === 'string' ? cvId : null;
};

@Injectable()
export class TaskManagementService implements OnModuleInit {
  private readonly activeTasks = new Map<string, AgentTask>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async onModuleInit() {
    // Cleanup interval - check every 30 minutes for tasks older than 30 minutes
    setInterval(() => void this.cleanupTasks(), 1000 * 60 * 30); // Every 30 minutes
    await this.recoverStaleTasks();
  }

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
    };

    // Add session_id if it exists
    if (sessionId) {
      data.session_id = sessionId;
    }

    const dbTask = await this.prisma.agentTask.create({
      data: data as unknown as Prisma.AgentTaskCreateInput,
    });

    const abortController = new AbortController();
    const stream = new ReplaySubject<string>(100); // Buffer last 100 events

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
    this.logger.log(`Task created and persisted: ${task.taskId}`);
    return task;
  }

  getTask(taskId: string): AgentTask {
    const task = this.activeTasks.get(taskId);
    if (!task) {
      throw new NotFoundException(
        `Task with ID ${taskId} not found or is not active.`,
      );
    }
    return task;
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

    task.status = status;
    task.updatedAt = new Date();
    if (payload) {
      task.payload = payload as Record<string, unknown>;
    } else if (task.payload) {
      data.payload = task.payload as Prisma.JsonObject;
    }

    await this.prisma.agentTask.update({
      where: { id: taskId },
      data,
    });

    this.logger.log(`Task ${taskId} status updated to: ${status}`);
  }

  async getTaskStatusFromDb(taskId: string): Promise<TaskStatus | null> {
    const task = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
      select: { status: true },
    });
    return (task?.status as TaskStatus) || null;
  }

  async cancelTask(taskId: string) {
    const task = this.activeTasks.get(taskId);
    this.logger.log(`Task cancellation requested: ${taskId}`);

    if (!task) {
      this.logger.warn(
        `Task ${taskId} not found in active tasks for cancellation. It might have already been completed or deleted.`,
      );
      return;
    }

    if (task.status === 'running' || task.status === 'pending') {
      await this.updateTaskStatus(taskId, 'cancelled');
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
      this.logger.log(`Task cancellation processed: ${taskId}`);
    } else {
      this.logger.warn(
        `Attempted to cancel task ${taskId} which is not in a cancellable state (${task.status})`,
      );
    }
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
    const timeout = 1000 * 60 * 30; // 30 minutes
    this.logger.log('Running cleanup for stale active tasks...');
    for (const [taskId, task] of this.activeTasks.entries()) {
      const age = now.getTime() - task.createdAt.getTime();
      if (age > timeout) {
        this.logger.warn(`Stale active task ${taskId} is being aborted.`);
        if (task.status === 'running' || task.status === 'pending') {
          task.abortController.abort('TIMEOUT');
          await this.updateTaskStatus(taskId, 'failed');
        }
        this.deleteTask(taskId);
        this.logger.log(`Cleaned up stale active task: ${taskId}`);
      }
    }
  }

  private async recoverStaleTasks() {
    this.logger.log('Recovering stale tasks from previous session...');
    const staleTasks = await this.prisma.agentTask.findMany({
      where: {
        status: {
          in: ['pending', 'running'],
        },
      },
    });

    if (staleTasks.length > 0) {
      this.logger.log(
        `Found ${staleTasks.length} stale tasks. Marking as interrupted for potential recovery.`,
      );
      await this.prisma.agentTask.updateMany({
        where: {
          id: {
            in: staleTasks.map((t: { id: string }) => t.id),
          },
        },
        data: {
          status: 'interrupted',
        },
      });
    } else {
      this.logger.log('No stale tasks found.');
    }
  }

  async saveGraphState(taskId: string, graphState: Record<string, unknown>) {
    const task = this.getTask(taskId);
    const payload = graphState as Prisma.JsonObject;
    task.payload = payload;

    // Prepare the data object for Prisma
    const data: Record<string, unknown> = { payload };

    await this.prisma.agentTask.update({
      where: { id: taskId },
      data,
    });
    this.logger.log(`Saved graph state for task ${taskId}`);
  }

  async loadGraphState(taskId: string): Promise<Record<string, unknown>> {
    const task = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
    });
    if (!task) {
      throw new NotFoundException(`Task with ID ${taskId} not found.`);
    }
    return (task.payload as Record<string, unknown>) || {};
  }

  async injectUserFeedback(taskId: string, feedback: string) {
    const task = this.getTask(taskId);
    if (task.status !== 'paused') {
      throw new BadRequestException(
        'Task is not paused, cannot inject feedback.',
      );
    }
    // This is a simplified placeholder. The actual feedback injection
    // will happen via the agent streaming service by updating the graph's state.
    this.logger.log(`Feedback received for task ${taskId}: ${feedback}`);
    await this.resumeTask(taskId);
  }

  async pauseTask(taskId: string) {
    await this.updateTaskStatus(taskId, 'paused');
    this.logger.log(`Task ${taskId} paused.`);
  }

  async resumeTask(taskId: string) {
    await this.updateTaskStatus(taskId, 'running');
    this.logger.log(`Task ${taskId} resumed.`);
  }

  async getActiveTaskForSession(
    userId: string,
    sessionId: string,
  ): Promise<AgentTask | null> {
    // First check in-memory active tasks
    for (const task of this.activeTasks.values()) {
      if (task.status === 'running' || task.status === 'paused') {
        const dbTask = await this.prisma.agentTask.findUnique({
          where: { id: task.taskId },
        });
        if (
          dbTask?.auth0_user_id === userId &&
          dbTask?.session_id === sessionId
        ) {
          return task;
        }
      }
    }
    return null;
  }

  /**
   * Get active task info for a session (for reconnection purposes)
   * Returns task info if there's an active/running task for the session
   */
  async getActiveTaskInfoForSession(
    userId: string,
    sessionId: string,
  ): Promise<ActiveTaskInfo | null> {
    // Check in-memory active tasks first
    for (const task of this.activeTasks.values()) {
      if (task.status === 'running' || task.status === 'paused') {
        const dbTask = await this.prisma.agentTask.findUnique({
          where: { id: task.taskId },
        });
        if (
          dbTask?.auth0_user_id === userId &&
          dbTask?.session_id === sessionId
        ) {
          return {
            taskId: task.taskId,
            sessionId: sessionId,
            status: task.status,
            createdAt: task.createdAt.toISOString(),
            canReconnect: true,
            cvId: cvIdOfPayload(dbTask.payload),
          };
        }
      }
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
        canReconnect: this.activeTasks.has(dbTask.id),
        cvId: cvIdOfPayload(dbTask.payload),
      };
    }

    return null;
  }

  /**
   * Check if a task can be reconnected to
   */
  canReconnectToTask(taskId: string): boolean {
    const task = this.activeTasks.get(taskId);
    return !!task && (task.status === 'running' || task.status === 'paused');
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
    // Check in-memory first
    const activeTask = this.activeTasks.get(taskId);
    if (activeTask) {
      const dbTask = await this.prisma.agentTask.findUnique({
        where: { id: taskId },
        select: { auth0_user_id: true, session_id: true },
      });

      // Verify ownership
      if (dbTask?.auth0_user_id !== userId) {
        return null;
      }

      return {
        status: activeTask.status,
        canReconnect: activeTask.status === 'running',
        sessionId: dbTask?.session_id || undefined,
      };
    }

    // Check database
    const dbTask = await this.prisma.agentTask.findUnique({
      where: { id: taskId },
    });

    if (!dbTask || dbTask.auth0_user_id !== userId) {
      return null;
    }

    return {
      status: dbTask.status as TaskStatus,
      canReconnect: false,
      sessionId: dbTask.session_id || undefined,
    };
  }
}
