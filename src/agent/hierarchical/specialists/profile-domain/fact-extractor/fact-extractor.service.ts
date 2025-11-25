import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { StoreExtractedFactsTool } from 'src/agent/tools/fact-extraction';
import {
  GetAboutMeTool,
  GetSkillsSummaryTool,
  GetProfileSectionTool,
  ListProfileSectionItemsTool,
  GetSectionItemTool,
} from 'src/agent/tools/profile-builder';

@Injectable()
export class FactExtractorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/specialists/profile-domain/fact-extractor',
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

    // Reading tools to check current profile state
    const readingTools = [
      new GetAboutMeTool(this.profileVersionService, authUserId),
      new GetSkillsSummaryTool(this.profileVersionService, authUserId),
      new GetProfileSectionTool(this.profileVersionService, authUserId),
      new ListProfileSectionItemsTool(this.profileVersionService, authUserId),
      new GetSectionItemTool(this.profileVersionService, authUserId),
    ];

    // Store extracted facts tool - stores data in shared_context for ProfileCurator
    const storeFactsTool = new StoreExtractedFactsTool();

    const tools = [...readingTools, storeFactsTool];

    this.logger.debug(
      `FactExtractor Specialist initialized with ${tools.length} tools (${readingTools.length} reading, 1 storage)`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (interactive mode for user confirmation)
    return buildSpecialistGraph({
      specialistName: 'FactExtractor Specialist',
      systemPrompt: buildPrompt('fact_extractor_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      interactive: true, // Can present facts and wait for user confirmation
    });
  }
}

/**
 * Factory function for coordinator use
 */
export function createFactExtractorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new FactExtractorService(
    llmProxyService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
