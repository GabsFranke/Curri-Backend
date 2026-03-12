import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { submitGatheredInformationTool } from 'src/agent/hierarchical/tools/profile-interviewer/submit-gathered-information.tool';
import { TodoService } from 'src/task-management/services/todo.service';

@Injectable()
export class ProfileInterviewerService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
    provider?: string,
    checkpointer?: BaseCheckpointSaver,
  ): Runnable {
    const llm = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: false,
    });

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create conversational tools for asking questions and retrieving context
    const tools: unknown[] = [submitGatheredInformationTool];

    this.logger.debug(
      `ProfileInterviewer Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (interactive mode for asking questions)
    return buildSpecialistGraph({
      specialistName: 'profile_interviewer',
      systemPrompt: buildPrompt('profile_interviewer_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      sessionId,
      interactive: true, // Asks questions and waits for user responses
      provider,
      llmProxyService: this.llmProxyService,
      modelGroup,
      checkpointer,
    });
  }
}

/**
 * Factory function for coordinator use
 */
export function createProfileInterviewerGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileInterviewerService(
    llmProxyService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
