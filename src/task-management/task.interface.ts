import { ReplaySubject } from 'rxjs';

export type TaskStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface AgentTask {
  taskId: string;
  status: TaskStatus;
  abortController: AbortController;
  stream: ReplaySubject<string>;
  createdAt: Date;
  updatedAt: Date;
}
