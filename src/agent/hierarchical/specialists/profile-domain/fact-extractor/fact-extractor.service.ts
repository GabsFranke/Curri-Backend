import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { sendExtractedFactsTool } from 'src/agent/hierarchical/tools/fact-extractor/send-extracted-facts.tool';
import {
  GetAboutMeTool,
  GetSkillsSummaryTool,
  GetProfileSectionTool,
  ListProfileSectionItemsTool,
  GetSectionItemTool,
} from 'src/agent/tools/profile-builder';
import { SearchProfileTool } from 'src/agent/tools/profile-builder/search-profile.tool';
import { GetUserProfileTool } from 'src/agent/tools/get_user_profile_tool';
import { TodoService } from 'src/task-management/services/todo.service';
import { ProfileSemanticSearchService } from 'src/profile-data/services/profile-semantic-search.service';

@Injectable()
export class FactExtractorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly todoService: TodoService,
    private readonly profileSemanticSearchService: ProfileSemanticSearchService,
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

    // Reading tools to check current profile state
    const readingTools = [
      new GetUserProfileTool(this.profileVersionService, authUserId),
      new GetAboutMeTool(this.profileVersionService, authUserId),
      new GetSkillsSummaryTool(this.profileVersionService, authUserId),
      new GetProfileSectionTool(this.profileVersionService, authUserId),
      new ListProfileSectionItemsTool(this.profileVersionService, authUserId),
      new GetSectionItemTool(this.profileVersionService, authUserId),
    ];

    // Semantic search tool - find relevant profile items
    const searchTools = [
      new SearchProfileTool(this.profileSemanticSearchService, authUserId),
    ];

    // Send extracted facts tool - sends data to ProfileCurator via message passing
    const tools = [...readingTools, ...searchTools, sendExtractedFactsTool];

    this.logger.debug(
      `FactExtractor Specialist initialized with ${tools.length} tools (${readingTools.length} reading, ${searchTools.length} search, 1 storage)`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (interactive mode for user confirmation)
    return buildSpecialistGraph({
      specialistName: 'fact_extractor',
      systemPrompt: buildPrompt('fact_extractor_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      sessionId,
      interactive: true, // Can present facts and wait for user confirmation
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
export function createFactExtractorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileVersionService: ProfileVersionService,
  todoService: TodoService,
  profileSemanticSearchService: ProfileSemanticSearchService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new FactExtractorService(
    llmProxyService,
    profileVersionService,
    todoService,
    profileSemanticSearchService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
