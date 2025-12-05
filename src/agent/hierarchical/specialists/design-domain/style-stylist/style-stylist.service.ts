import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { GetStyleVariablesTool } from '../../../../tools/template-designer/get-style-variables.tool';
import { SetStyleVariablesTool } from '../../../../tools/template-designer/set-style-variables.tool';
import { GetBaseCssTool } from '../../../../tools/template-designer/get-base-css.tool';
import { SetBaseCssTool } from '../../../../tools/template-designer/set-base-css.tool';
import { GetTemplateByIdTool } from '../../../../tools/template-designer/get-template-by-id.tool';
import { ListAllStylesTool } from '../../../../tools/template-designer/list-all-styles.tool';
import { GetStylesByNamesTool } from '../../../../tools/template-designer/get-styles-by-names.tool';

@Injectable()
export class StyleStylistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly templateValidationService: TemplateValidationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/specialists/design-domain/style-stylist',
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

    // Create CSS/styling tools
    // Reuse existing template designer tools for styling operations
    const tools = [
      new GetStyleVariablesTool(this.templatesService, authUserId),
      new SetStyleVariablesTool(this.templatesService, authUserId),
      new GetBaseCssTool(this.templatesService, authUserId),
      new SetBaseCssTool(
        this.templatesService,
        authUserId,
        this.templateValidationService,
      ),
      new GetTemplateByIdTool(this.templatesService, authUserId),
      new ListAllStylesTool(this.templatesService, authUserId),
      new GetStylesByNamesTool(this.templatesService, authUserId),
    ];

    this.logger.debug(
      `StyleStylist Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'StyleStylist Specialist',
      systemPrompt: buildPrompt('style_stylist_specialist'),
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
export function createStyleStylistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  templateValidationService: TemplateValidationService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new StyleStylistService(
    llmProxyService,
    templatesService,
    templateValidationService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
