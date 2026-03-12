import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { CvService } from 'src/cv/cv.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { GetUserProfileTool } from 'src/agent/tools/get_user_profile_tool';
import { GetCvByIdTool } from 'src/agent/tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from 'src/agent/tools/cv-writer/foundational/list_user_cvs_tool';
import {
  GetSectionItemTool,
  SearchProfileTool,
} from 'src/agent/tools/profile-builder';
import { ListProfileSectionItemsTool } from 'src/agent/tools/profile-builder';
import { GetProfileSectionTool } from 'src/agent/tools/profile-builder';
import { GetSkillsSummaryTool } from 'src/agent/tools/profile-builder';
import { GetAboutMeTool } from 'src/agent/tools/profile-builder';
import { sendTailoredContentTool } from 'src/agent/hierarchical/tools/content-tailor/send-tailored-content.tool';
import { TodoService } from 'src/task-management/services/todo.service';
import { ProfileSemanticSearchService } from 'src/profile-data/services/profile-semantic-search.service';

/**
 * ContentTailor Specialist Service
 *
 * Writes complete CV content tailored to job requirements using human-centric
 * storytelling and achievement framing. This specialist generates all CV sections
 * (summary, experience bullets, skills, etc.) based on job analysis and user
 * profile data, then sends the content to CvAssembler for database population.
 *
 */
@Injectable()
export class ContentTailorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly cvService: CvService,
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

    // Profile READ tools - fetch user profile data
    const readingTools = [
      new GetUserProfileTool(this.profileVersionService, authUserId),
      new GetAboutMeTool(this.profileVersionService, authUserId),
      new GetSkillsSummaryTool(this.profileVersionService, authUserId),
      new GetProfileSectionTool(this.profileVersionService, authUserId),
      new ListProfileSectionItemsTool(this.profileVersionService, authUserId),
      new GetSectionItemTool(this.profileVersionService, authUserId),
      // CV READ tools - for modifying existing CVs
      new GetCvByIdTool(this.cvService, authUserId),
      new ListUserCvsTool(this.cvService, authUserId),
    ];

    // Semantic search tool - find relevant profile items for job matching
    const searchTools = [
      new SearchProfileTool(this.profileSemanticSearchService, authUserId),
    ];

    // Send tailored content tool - sends complete CV content to CvAssembler via message passing
    const tools = [...readingTools, ...searchTools, sendTailoredContentTool];

    this.logger.debug(
      `ContentTailor Specialist initialized with ${tools.length} tools (${readingTools.length} reading, ${searchTools.length} search, 1 send)`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'content_tailor',
      systemPrompt: buildPrompt('content_tailor_specialist'),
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
export function createContentTailorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileVersionService: ProfileVersionService,
  cvService: CvService,
  todoService: TodoService,
  profileSemanticSearchService: ProfileSemanticSearchService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ContentTailorService(
    llmProxyService,
    profileVersionService,
    cvService,
    todoService,
    profileSemanticSearchService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
