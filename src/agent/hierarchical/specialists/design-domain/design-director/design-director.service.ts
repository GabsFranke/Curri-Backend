import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { GetTemplateByIdTool } from '../../../../tools/template-designer/get-template-by-id.tool';
import { GetTopStylesTool } from '../../../../tools/template-designer/get-top-styles.tool';
import { GetStylesByNamesTool } from '../../../../tools/template-designer/get-styles-by-names.tool';
import { sendDesignSpecTool } from '../../../tools/design-director/send-design-spec.tool';
import { TodoService } from 'src/task-management/services/todo.service';

@Injectable()
export class DesignDirectorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Creates the DesignDirector specialist graph.
   *
   * DesignDirector is the PLANNER in the design domain:
   * - Analyzes user design requirements
   * - Explores available styles to understand design philosophy
   * - Creates structured design specifications
   * - Sends specs to TemplateEngineer for implementation
   */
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

    // Tools for planning role:
    // - GetTemplateByIdTool: understand current template state
    // - GetTopStylesTool: get top N recommended styles (token-efficient)
    // - GetStylesByNamesTool: fetch specific styles to understand design philosophy
    // - sendDesignSpecTool: send specifications to TemplateEngineer
    const tools = [
      new GetTemplateByIdTool(
        this.templatesService,
        authUserId,
        this.thumbnailDebounceService,
      ),
      new GetTopStylesTool(
        this.templatesService,
        authUserId,
        this.thumbnailDebounceService,
      ),
      new GetStylesByNamesTool(
        this.templatesService,
        authUserId,
        this.thumbnailDebounceService,
      ),
      sendDesignSpecTool,
    ];

    this.logger.debug(
      `DesignDirector Specialist (Planner) initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    return buildSpecialistGraph({
      specialistName: 'design_director',
      systemPrompt: buildPrompt('design_director_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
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
export function createDesignDirectorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  thumbnailDebounceService: ThumbnailDebounceService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new DesignDirectorService(
    llmProxyService,
    templatesService,
    thumbnailDebounceService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
