import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';
import { TemplateLayoutService } from 'src/cv/template-layout.service';
import { TemplateSectionService } from 'src/cv/template-section.service';
import { TemplateCssService } from 'src/cv/template-css.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { TemplateDesignerToolkit } from '../../../../tools/template-designer/template-designer.toolkit';
import { TodoService } from 'src/task-management/services/todo.service';

@Injectable()
export class TemplateEngineerService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly templateLayoutService: TemplateLayoutService,
    private readonly templateSectionService: TemplateSectionService,
    private readonly templateCssService: TemplateCssService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Creates the TemplateEngineer specialist graph.
   *
   * TemplateEngineer is the EXECUTOR in the design domain:
   * - Receives design specifications from DesignDirector
   * - Has ALL template manipulation tools (HTML + CSS + Creation)
   * - Implements the design changes according to specs
   * - Can create new templates if needed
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

    // Use toolkit to get ALL template manipulation tools
    // Includes: HTML editing, CSS editing, template creation, style fetching, etc.
    const tools = TemplateDesignerToolkit.createTools(
      this.templatesService,
      authUserId,
      this.templateLayoutService,
      this.templateSectionService,
      this.templateCssService,
      this.thumbnailDebounceService,
    );

    this.logger.debug(
      `TemplateEngineer Specialist (Executor) initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    return buildSpecialistGraph({
      specialistName: 'template_engineer',
      systemPrompt: buildPrompt('template_engineer_specialist'),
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
export function createTemplateEngineerGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  thumbnailDebounceService: ThumbnailDebounceService,
  templateLayoutService: TemplateLayoutService,
  templateSectionService: TemplateSectionService,
  templateCssService: TemplateCssService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new TemplateEngineerService(
    llmProxyService,
    templatesService,
    thumbnailDebounceService,
    templateLayoutService,
    templateSectionService,
    templateCssService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
