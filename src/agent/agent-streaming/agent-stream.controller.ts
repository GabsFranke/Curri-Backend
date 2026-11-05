import {
  Controller,
  Param,
  Query,
  Req,
  Sse,
  UseGuards,
  type MessageEvent as SseMessage,
} from '@nestjs/common';
import { Observable } from 'rxjs';
import type { Request } from 'express';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { TaskEventLogService } from 'src/task-management/task-event-log.service';
import { LoggerService } from 'src/logger/logger.service';
import { StreamTicketGuard } from './stream-ticket.guard';

const SSE_HEARTBEAT_MS = 15_000;

/**
 * The stream route, apart from AgentStreamingController because that class
 * carries the JWT guard, which runs before any route guard. `EventSource`
 * cannot send a token, so {@link StreamTicketGuard} checks a ticket instead.
 */
@Controller('agent/tasks')
export class AgentStreamController {
  constructor(
    private readonly logger: LoggerService,
    private readonly taskManagementService: TaskManagementService,
    private readonly eventLog: TaskEventLogService,
  ) {}

  /**
   * Every message carries its sequence id. A client that reconnects passes the
   * last id it saw as `after` (or `Last-Event-ID`) and gets only what came
   * later. A `ping` every 15 s keeps proxies from cutting an idle stream.
   */
  @Sse(':taskId/stream/:ticket')
  @UseGuards(StreamTicketGuard)
  stream(
    @Req() req: Request,
    @Param('taskId') taskId: string,
    @Query('after') after?: string,
  ): Observable<SseMessage> {
    const seen = Number.parseInt(
      after ?? (req.headers['last-event-id'] as string | undefined) ?? '',
      10,
    );
    const afterSeq = Number.isSafeInteger(seen) && seen > 0 ? seen : 0;

    // Memory on the instance running the task, the shared table elsewhere
    const local = this.taskManagementService.getLocalTask(taskId);
    const source = local
      ? local.stream.events(afterSeq)
      : this.eventLog.tail(taskId, afterSeq);

    req.on('close', () => {
      this.logger.log(`Client disconnected from task stream: ${taskId}`);
    });

    return new Observable<SseMessage>((subscriber) => {
      // A ping repeats the last id, so it never moves the client's position
      let lastId = String(afterSeq);
      const heartbeat = setInterval(() => {
        subscriber.next({
          type: 'message',
          id: lastId,
          data: JSON.stringify({ event: 'ping', data: {} }),
        });
      }, SSE_HEARTBEAT_MS);
      const events = source.subscribe({
        next: ({ id, data }) => {
          lastId = String(id);
          subscriber.next({ type: 'message', id: lastId, data });
        },
        error: (error: unknown) => subscriber.error(error),
        complete: () => subscriber.complete(),
      });
      return () => {
        clearInterval(heartbeat);
        events.unsubscribe();
      };
    });
  }
}
