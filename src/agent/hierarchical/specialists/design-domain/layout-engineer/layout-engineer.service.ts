import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { GetHtmlTemplateTool } from '../../../../tools/template-designer/get-html-template.tool';
import { SetHtmlTemplateTool } from '../../../../tools/template-designer/set-html-template.tool';
import { GetTemplateByIdTool } from '../../../../tools/template-designer/get-template-by-id.tool';

@Injectable()
export class LayoutEngineerService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/specialists/design-domain/layout-engineer',
    );
  }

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

    // Create template HTML management tools
    // Reuse existing template designer tools for HTML operations
    const tools = [
      new GetHtmlTemplateTool(this.templatesService, authUserId),
      new SetHtmlTemplateTool(this.templatesService, authUserId),
      new GetTemplateByIdTool(this.templatesService, authUserId),
    ];

    this.logger.debug(
      `LayoutEngineer Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'LayoutEngineer Specialist',
      systemPrompt: buildPrompt('layout_engineer_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      provider,
    });
  }
}

/**
 * Factory function for coordinator use
 */
export function createLayoutEngineerGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new LayoutEngineerService(
    llmProxyService,
    templatesService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
