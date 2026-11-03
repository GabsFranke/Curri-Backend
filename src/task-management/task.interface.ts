import type { TaskEventStream } from './task-event-stream';

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'paused'
  | 'interrupted'; // Task was interrupted (e.g., server restart, client disconnect)

export interface AgentTask {
  taskId: string;
  sessionId?: string; // Associated chat session ID
  status: TaskStatus;
  abortController: AbortController;
  stream: TaskEventStream;
  createdAt: Date;
  updatedAt: Date;
  payload?: Record<string, unknown>;
  lastEventIndex?: number; // Track last event sent for reconnection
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
