import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { JobAnalystService } from '../../specialists/application-domain/job-analyst/job-analyst.service';
import { ContentTailorService } from '../../specialists/application-domain/content-tailor/content-tailor.service';
import { CvAssemblerService } from '../../specialists/application-domain/cv-assembler/cv-assembler.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildPrompt } from '../../prompts';
import { TodoService } from 'src/task-management/services';
import { buildCoordinatorGraph } from '../shared/coordinator-graph-builder';
import { AgentState } from '../../../types/agent-state';

const APPLICATION_COORDINATOR_SYSTEM_PROMPT = buildPrompt(
  'application_coordinator',
);

@Injectable()
export class ApplicationCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly jobAnalystService: JobAnalystService,
    private readonly contentTailorService: ContentTailorService,
    private readonly cvAssemblerService: CvAssemblerService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Creates the Application Coordinator graph
   * This coordinator orchestrates specialist agents for application operations
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'fast',
    provider?: string,
    checkpointer?: BaseCheckpointSaver,
  ): Runnable {
    // Single streaming LLM for both conversation and routing
    const streamingLlm = this.llmProxyService.getChatModel(
      modelGroup,
      provider,
      {
        streaming: true,
      },
    );

    if (!streamingLlm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create specialist subgraphs (compiled)
    const jobAnalystGraph = this.jobAnalystService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const contentTailorGraph = this.contentTailorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const cvAssemblerGraph = this.cvAssemblerService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    // Wrapper functions to filter specialist INPUT and OUTPUT state
    const callJobAnalyst = createSpecialistWrapper(
      jobAnalystGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'job_analyst',
    );

    const callContentTailor = createSpecialistWrapper(
      contentTailorGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'content_tailor',
    );

    const callCvAssembler = createSpecialistWrapper(
      cvAssemblerGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'cv_assembler',
    );

    this.logger.debug(
      'Application Coordinator initialized with 3 specialist subgraphs',
    );

    // Cast LLM to typed version for tool binding
    const typedLlm = streamingLlm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build coordinator graph using shared builder
    return buildCoordinatorGraph({
      coordinatorName: 'application_coordinator',
      systemPrompt: APPLICATION_COORDINATOR_SYSTEM_PROMPT,
      specialists: {
        job_analyst: callJobAnalyst,
        content_tailor: callContentTailor,
        cv_assembler: callCvAssembler,
      },
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      llmProxyService: this.llmProxyService,
      sessionId,
      provider,
      modelGroup,
      checkpointer,
    });
  }
}

/**
 * Factory function to create an Application Coordinator graph
 */
export function createApplicationCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  jobAnalystService: JobAnalystService,
  contentTailorService: ContentTailorService,
  cvAssemblerService: CvAssemblerService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new ApplicationCoordinatorService(
    llmProxyService,
    jobAnalystService,
    contentTailorService,
    cvAssemblerService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
