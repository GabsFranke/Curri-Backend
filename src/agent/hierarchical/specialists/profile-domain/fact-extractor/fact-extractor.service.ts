import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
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
import { GetUserProfileTool } from 'src/agent/tools/get_user_profile_tool';
import { TodoService } from 'src/task-management/services/todo.service';

@Injectable()
export class FactExtractorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly todoService: TodoService,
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
      new GetUserProfileTool(this.profileVersionService, authUserId),
      new GetAboutMeTool(this.profileVersionService, authUserId),
      new GetSkillsSummaryTool(this.profileVersionService, authUserId),
      new GetProfileSectionTool(this.profileVersionService, authUserId),
      new ListProfileSectionItemsTool(this.profileVersionService, authUserId),
      new GetSectionItemTool(this.profileVersionService, authUserId),
    ];

    // Send extracted facts tool - sends data to ProfileCurator via message passing
    const tools = [...readingTools, sendExtractedFactsTool];

    this.logger.debug(
      `FactExtractor Specialist initialized with ${tools.length} tools (${readingTools.length} reading, 1 storage)`,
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
      interactive: true, // Can present facts and wait for user confirmation
      provider,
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
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new FactExtractorService(
    llmProxyService,
    profileVersionService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
