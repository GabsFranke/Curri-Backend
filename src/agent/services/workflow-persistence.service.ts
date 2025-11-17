import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { LoggerService } from '../../logger/logger.service';
import { WorkflowTask } from '../types/agent-state';
import {
  WorkflowSessionStatus,
  WorkflowTaskStatus,
  WorkflowTaskTier,
} from '@prisma/client';

/**
 * Service for persisting workflow state to the database
 * Handles loading, saving, completing, and abandoning workflows
 */
@Injectable()
export class WorkflowPersistenceService {
  private readonly logger = new LoggerService('WorkflowPersistenceService');

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Load the active workflow for a chat session
   * Returns null if no active workflow exists
   */
  async loadWorkflow(
    chatSessionId: string,
  ): Promise<{ sessionId: string; tasks: WorkflowTask[] } | null> {
    try {
      this.logger.debug(
        `Loading active workflow for chat session: ${chatSessionId}`,
      );

      const workflowSession = await this.prisma.workflowSession.findFirst({
        where: {
          chat_session_id: chatSessionId,
          status: WorkflowSessionStatus.ACTIVE,
        },
        include: {
          tasks: {
            orderBy: {
              task_index: 'asc',
            },
          },
        },
      });

      if (!workflowSession) {
        this.logger.debug(
          `No active workflow found for chat session: ${chatSessionId}`,
        );
        return null;
      }

      // Convert database tasks to WorkflowTask format
      const tasks: WorkflowTask[] = workflowSession.tasks.map((dbTask) => ({
        index: dbTask.task_index,
        id: dbTask.task_id,
        depth: dbTask.depth,
        tier: dbTask.tier.toLowerCase() as
          | 'supervisor'
          | 'coordinator'
          | 'specialist',
        agent: dbTask.agent,
        description: dbTask.description,
        status: dbTask.status.toLowerCase() as
          | 'pending'
          | 'in_progress'
          | 'completed'
          | 'failed'
          | 'cancelled',
        result: dbTask.result as unknown,
        goal: dbTask.goal ?? undefined,
        context: dbTask.context ?? undefined,
        constraints: dbTask.constraints ?? undefined,
      }));

      this.logger.debug(
        `Loaded workflow session ${workflowSession.id} with ${tasks.length} tasks`,
      );

      return {
        sessionId: workflowSession.id,
        tasks,
      };
    } catch (error) {
      this.logger.error(
        `Failed to load workflow for chat session ${chatSessionId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /**
   * Save or update a workflow and its tasks
   * Uses transactions to ensure atomic updates
   */
  async saveWorkflow(
    chatSessionId: string,
    tasks: WorkflowTask[],
    workflowSessionId?: string,
  ): Promise<string | null> {
    try {
      this.logger.debug(
        `Saving workflow for chat session: ${chatSessionId} (${tasks.length} tasks)`,
      );

      const result = await this.prisma.$transaction(async (tx) => {
        // Find or create workflow session
        let session;
        if (workflowSessionId) {
          session = await tx.workflowSession.findUnique({
            where: { id: workflowSessionId },
          });
        }

        if (!session) {
          // Create new workflow session
          session = await tx.workflowSession.create({
            data: {
              chat_session_id: chatSessionId,
              status: WorkflowSessionStatus.ACTIVE,
            },
          });
          this.logger.debug(`Created new workflow session: ${session.id}`);
        } else {
          // Update existing session timestamp
          session = await tx.workflowSession.update({
            where: { id: session.id },
            data: { updated_at: new Date() },
          });
        }

        // Upsert all tasks
        for (const task of tasks) {
          await tx.workflowTask.upsert({
            where: {
              workflow_session_id_task_id: {
                workflow_session_id: session.id,
                task_id: task.id,
              },
            },
            create: {
              workflow_session_id: session.id,
              task_index: task.index,
              task_id: task.id,
              depth: task.depth,
              tier: task.tier.toUpperCase() as WorkflowTaskTier,
              agent: task.agent,
              description: task.description,
              status: task.status.toUpperCase() as WorkflowTaskStatus,
              result: task.result as object,
              goal: task.goal ?? null,
              context: task.context ?? null,
              constraints: task.constraints ?? null,
            },
            update: {
              task_index: task.index,
              depth: task.depth,
              tier: task.tier.toUpperCase() as WorkflowTaskTier,
              agent: task.agent,
              description: task.description,
              status: task.status.toUpperCase() as WorkflowTaskStatus,
              result: task.result as object,
              goal: task.goal ?? null,
              context: task.context ?? null,
              constraints: task.constraints ?? null,
            },
          });
        }

        this.logger.debug(
          `Saved ${tasks.length} tasks to workflow session ${session.id}`,
        );

        return session.id;
      });

      return result;
    } catch (error) {
      this.logger.error(
        `Failed to save workflow for chat session ${chatSessionId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return null;
    }
  }

  /**
   * Mark a workflow as completed
   */
  async completeWorkflow(workflowSessionId: string): Promise<boolean> {
    try {
      this.logger.debug(`Completing workflow session: ${workflowSessionId}`);

      await this.prisma.workflowSession.update({
        where: { id: workflowSessionId },
        data: {
          status: WorkflowSessionStatus.COMPLETED,
          completed_at: new Date(),
        },
      });

      this.logger.debug(
        `Workflow session ${workflowSessionId} marked as completed`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to complete workflow session ${workflowSessionId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  /**
   * Mark a workflow as abandoned
   */
  async abandonWorkflow(workflowSessionId: string): Promise<boolean> {
    try {
      this.logger.debug(`Abandoning workflow session: ${workflowSessionId}`);

      await this.prisma.workflowSession.update({
        where: { id: workflowSessionId },
        data: {
          status: WorkflowSessionStatus.ABANDONED,
          completed_at: new Date(),
        },
      });

      this.logger.debug(
        `Workflow session ${workflowSessionId} marked as abandoned`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Failed to abandon workflow session ${workflowSessionId}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }
}
