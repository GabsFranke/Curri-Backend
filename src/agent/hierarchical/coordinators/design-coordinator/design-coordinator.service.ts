import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { DesignDirectorService } from '../../specialists/design-domain/design-director/design-director.service';
import { TemplateEngineerService } from '../../specialists/design-domain/template-engineer/template-engineer.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildPrompt } from '../../prompts';
import { TodoService } from 'src/task-management/services';
import { buildCoordinatorGraph } from '../shared/coordinator-graph-builder';
import { AgentState } from '../../../types/agent-state';

const DESIGN_COORDINATOR_SYSTEM_PROMPT = buildPrompt('design_coordinator');

@Injectable()
export class DesignCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly designDirectorService: DesignDirectorService,
    private readonly templateEngineerService: TemplateEngineerService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Creates the Design Coordinator graph
   *
   * This coordinator orchestrates the Planner + Executor architecture:
   * - DesignDirector (Planner): Analyzes requirements, creates specs
   * - TemplateEngineer (Executor): Implements changes with all tools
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
    const designDirectorGraph = this.designDirectorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const templateEngineerGraph = this.templateEngineerService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    // Wrapper functions to filter specialist INPUT and OUTPUT state
    const callDesignDirector = createSpecialistWrapper(
      designDirectorGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'design_director',
    );

    const callTemplateEngineer = createSpecialistWrapper(
      templateEngineerGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'template_engineer',
    );

    this.logger.debug(
      'Design Coordinator initialized with 2 specialist subgraphs (Planner + Executor)',
    );

    // Cast LLM to typed version for tool binding
    const typedLlm = streamingLlm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build coordinator graph using shared builder
    return buildCoordinatorGraph({
      coordinatorName: 'design_coordinator',
      systemPrompt: DESIGN_COORDINATOR_SYSTEM_PROMPT,
      specialists: {
        design_director: callDesignDirector,
        template_engineer: callTemplateEngineer,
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
 * Factory function to create a Design Coordinator graph
 */
export function createDesignCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  designDirectorService: DesignDirectorService,
  templateEngineerService: TemplateEngineerService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new DesignCoordinatorService(
    llmProxyService,
    designDirectorService,
    templateEngineerService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
