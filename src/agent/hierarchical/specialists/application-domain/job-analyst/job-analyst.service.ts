import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { sendJobAnalysisTool } from 'src/agent/hierarchical/tools/job-analyst/send-job-analysis.tool';
import { TodoService } from 'src/task-management/services/todo.service';

/**
 * JobAnalyst Specialist Service
 *
 * Analyzes job descriptions to extract requirements and create tailoring strategies.
 * This specialist focuses on ATS optimization and strategic selection of profile
 * elements that match job requirements.
 *
 * Requirements: 3.1, 3.4, 9.1, 9.2, 9.3, 9.4, 13.4, 14.1, 14.2, 14.3
 */
@Injectable()
export class JobAnalystService {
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

    // Send job analysis tool - sends structured analysis to ContentTailor via message passing
    const tools = [sendJobAnalysisTool];

    this.logger.debug(
      `JobAnalyst Specialist initialized with ${tools.length} tool (send_job_analysis)`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    // Non-interactive mode - specialist can only route to __end__, not wait_for_user
    return buildSpecialistGraph({
      specialistName: 'job_analyst',
      systemPrompt: buildPrompt('job_analyst_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      interactive: false, // No wait_for_user option
      todoService: this.todoService,
      sessionId,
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
export function createJobAnalystGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new JobAnalystService(llmProxyService, todoService, logger);
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
