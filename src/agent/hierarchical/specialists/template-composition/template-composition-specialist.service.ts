import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';
import { TemplateDesignerToolkit } from '../../../tools/template-designer/template-designer.toolkit';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildPrompt } from '../../prompts';

const TEMPLATE_COMPOSITION_SPECIALIST_SYSTEM_PROMPT = buildPrompt('template_composition_specialist');

@Injectable()
export class TemplateCompositionSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly templateValidationService: TemplateValidationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/template-composition');
  }

  /**
   * Creates the Template Composition Specialist graph
   * This specialist reuses ALL existing template designer tools
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
    provider?: string,
  ): Runnable {
    const llm = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: false,
    });

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Reuse ALL existing template designer tools
    const tools = TemplateDesignerToolkit.createTools(
      this.templatesService,
      authUserId,
      this.templateValidationService,
    );

    this.logger.debug(
      `Template Composition Specialist initialized with ${tools.length} tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Template Composition Specialist',
      systemPrompt: TEMPLATE_COMPOSITION_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'document_coordinator',
    });
  }
}

/**
 * Factory function to create a Template Composition Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createTemplateCompositionSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  templateValidationService: TemplateValidationService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new TemplateCompositionSpecialistService(
    llmProxyService,
    templatesService,
    templateValidationService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
