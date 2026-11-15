import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Request } from 'express';
import { TaskManagementService } from 'src/task-management/task-management.service';

/**
 * The credential of the stream route: the ticket from
 * `POST :taskId/stream-ticket`, checked once, when connecting. It is a guard
 * because an async `@Sse` handler that throws, under an interceptor, reaches
 * the client as an open 200 stream: the headers go first. A guard runs before
 * them, so a refused ticket is a real 404, the same for an unknown task.
 */
@Injectable()
export class StreamTicketGuard implements CanActivate {
  constructor(private readonly taskManagementService: TaskManagementService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { taskId, ticket } = context.switchToHttp().getRequest<Request>()
      .params as { taskId: string; ticket: string };
    if (
      !(await this.taskManagementService.acceptsStreamTicket(taskId, ticket))
    ) {
      throw new NotFoundException({
        message: 'Task not found',
        code: 'TASK_NOT_FOUND',
      });
    }
    return true;
  }
}
