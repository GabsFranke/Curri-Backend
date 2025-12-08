import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LayoutEngineerService } from '../../specialists/design-domain/layout-engineer/layout-engineer.service';
import { StyleStylistService } from '../../specialists/design-domain/style-stylist/style-stylist.service';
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
    private readonly layoutEngineerService: LayoutEngineerService,
    private readonly styleStylistService: StyleStylistService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/coordinators/design-coordinator');
  }

  /**
   * Creates the Design Coordinator graph
   * This coordinator orchestrates specialist agents for design operations
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'fast',
    provider?: string,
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
    const layoutEngineerGraph = this.layoutEngineerService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const styleStylistGraph = this.styleStylistService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    // Wrapper functions to filter specialist INPUT and OUTPUT state
    const callLayoutEngineer = createSpecialistWrapper(
      layoutEngineerGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'layout_engineer',
    );

    const callStyleStylist = createSpecialistWrapper(
      styleStylistGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'style_stylist',
    );

    this.logger.debug(
      'Design Coordinator initialized with 2 specialist subgraphs',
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
        layout_engineer: callLayoutEngineer,
        style_stylist: callStyleStylist,
      },
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      sessionId,
      provider,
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
  layoutEngineerService: LayoutEngineerService,
  styleStylistService: StyleStylistService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new DesignCoordinatorService(
    llmProxyService,
    layoutEngineerService,
    styleStylistService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
