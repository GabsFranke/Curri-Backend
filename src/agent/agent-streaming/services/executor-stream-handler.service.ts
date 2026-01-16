import { Injectable } from '@nestjs/common';
import { ReplaySubject } from 'rxjs';
import { LoggerService } from 'src/logger/logger.service';
import { ChatService } from 'src/chat/chat.service';
import { StreamChunk } from '../../types/agent-stream.types';
import { UiActionDto } from '../../dto/ui-action.dto';
import { MessageFactoryService } from './message-factory.service';
import { UiActionQueueService } from './ui-action-queue.service';

@Injectable()
export class ExecutorStreamHandlerService {
  constructor(
    private readonly chatService: ChatService,
    private readonly logger: LoggerService,
    private readonly messageFactory: MessageFactoryService,
    private readonly uiActionQueue: UiActionQueueService,
  ) {
    this.logger.setPath('agent/executor-stream-handler');
  }

  async handleExecutorStreamChunk(
    chunk: StreamChunk,
    subscriber: ReplaySubject<string>,
    authUserId: string,
    sessionId: string,
    agentType: string,
    processedToolCalls: Set<string>,
    modelName?: string,
    startTime?: number,
    cumulativeCreditsUsed?: number,
  ): Promise<void> {
    if ('output' in chunk) {
      const elapsedTime = startTime
        ? (Date.now() - startTime) / 1000
        : undefined;

      const agentMessage = this.messageFactory.createAgentMessage(
        authUserId,
        sessionId,
        agentType,
        chunk.output,
        undefined,
        modelName,
        undefined,
        elapsedTime,
        cumulativeCreditsUsed,
      );
      subscriber.next(
        JSON.stringify({
          event: 'message',
          data: agentMessage,
        }),
      );
      await this.persistMessage(agentMessage);
      return;
    }

    if ('content' in chunk && chunk.content) {
      subscriber.next(
        JSON.stringify({
          event: 'token',
          data: { text: chunk.content },
        }),
      );
    }

    if ('intermediateSteps' in chunk && chunk.intermediateSteps.length > 0) {
      for (const step of chunk.intermediateSteps) {
        if (step.action && !processedToolCalls.has(step.action.toolCallId)) {
          processedToolCalls.add(step.action.toolCallId);

          const elapsedTime = startTime
            ? (Date.now() - startTime) / 1000
            : undefined;

          const toolCallMessage = this.messageFactory.createToolCallMessage(
            authUserId,
            sessionId,
            agentType,
            {
              id: step.action.toolCallId,
              name: step.action.tool,
              args: step.action.toolInput,
            },
            elapsedTime,
            cumulativeCreditsUsed,
          );

          subscriber.next(
            JSON.stringify({
              event: 'message',
              data: toolCallMessage,
            }),
          );
          await this.persistMessage(toolCallMessage);

          if (step.observation) {
            let toolResultContent = step.observation;
            try {
              const parsedObservation: {
                uiAction?: UiActionDto;
                summary?: string;
              } = JSON.parse(step.observation) as {
                uiAction?: UiActionDto;
                summary?: string;
              };
              if (parsedObservation.uiAction) {
                // Queue UI action instead of emitting directly
                // This prevents overflow when LLMs do parallel tool calling
                this.uiActionQueue.queueAction(
                  sessionId,
                  parsedObservation.uiAction,
                  subscriber,
                );
                toolResultContent =
                  parsedObservation.summary ?? 'Tool execution complete.';
              }
            } catch {
              // Not JSON, treat as plain text
            }

            const toolResultMessage =
              this.messageFactory.createToolResultMessage(
                authUserId,
                sessionId,
                agentType,
                step.action.tool,
                toolResultContent,
                step.action.toolCallId,
                elapsedTime,
                cumulativeCreditsUsed,
              );

            subscriber.next(
              JSON.stringify({
                event: 'message',
                data: toolResultMessage,
              }),
            );
            await this.persistMessage(toolResultMessage);
          }
        }
      }
    }
  }

  private async persistMessage(
    message: Parameters<typeof this.chatService.addMessage>[0],
  ): Promise<void> {
    try {
      await this.chatService.addMessage(message);
    } catch (error: unknown) {
      this.logger.error(
        `Failed to persist message: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
    }
  }
}
