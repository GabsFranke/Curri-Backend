import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { createProfileCreationToolkit } from 'src/agent/tools/profile-builder/toolkits/complete-profile-builder.toolkit';
import { createBulkMetadataToolkit } from 'src/agent/tools/profile-builder/toolkits';
import { SearchProfileTool } from 'src/agent/tools/profile-builder/search-profile.tool';
import { TodoService } from 'src/task-management/services/todo.service';
import { ProfileSemanticSearchService } from 'src/profile-data/services/profile-semantic-search.service';

@Injectable()
export class ProfileCuratorService {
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

    // Use Profile Creation Toolkit for read + CRUD operations
    // Plus Bulk Metadata Toolkit for granular metadata management
    // This gives ProfileCurator the ability to:
    // 1. Read existing data to check for duplicates ("Enrich, Don't Duplicate")
    // 2. Create and update profile data with surgical precision
    // 3. Add, update, and remove individual metadata fields
    const tools = [
      ...createProfileCreationToolkit(this.profileVersionService, authUserId),
      ...createBulkMetadataToolkit(this.profileVersionService, authUserId),
      // Semantic search tool - find relevant profile items
      new SearchProfileTool(this.profileSemanticSearchService, authUserId),
    ];

    this.logger.debug(
      `ProfileCurator Specialist initialized with ${tools.length} tools (read + CRUD + metadata + search)`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (interactive mode for user confirmation of changes)
    return buildSpecialistGraph({
      specialistName: 'profile_curator',
      systemPrompt: buildPrompt('profile_curator_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      sessionId,
      interactive: true, // Can present changes and wait for user confirmation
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
export function createProfileCuratorGraph(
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
  const service = new ProfileCuratorService(
    llmProxyService,
    profileVersionService,
    todoService,
    profileSemanticSearchService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
