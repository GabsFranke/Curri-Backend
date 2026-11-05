import type { TaskEventStream } from './task-event-stream';

export type TaskStatus =
  'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'; // Task was interrupted (e.g., server restart, lapsed lease)

/** Shown to a client whose run was interrupted. */
export const TASK_INTERRUPTED_MESSAGE =
  'Curri stopped because the server restarted. Your conversation is saved, so send a message to continue.';

export interface AgentTask {
  taskId: string;
  sessionId?: string; // Associated chat session ID
  status: TaskStatus;
  abortController: AbortController;
  stream: TaskEventStream;
  createdAt: Date;
  updatedAt: Date;
  payload?: Record<string, unknown>;
}

export interface ActiveTaskInfo {
  taskId: string;
  sessionId: string;
  status: TaskStatus;
  createdAt: string;
  canReconnect: boolean;
  /** The CV the run was started for (`context.cvId`), else null. */
  cvId: string | null;
}
