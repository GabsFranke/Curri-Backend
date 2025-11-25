import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { CvService } from 'src/cv/cv.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { GetUserProfileTool } from 'src/agent/tools/get_user_profile_tool';
import { GetCvByIdTool } from 'src/agent/tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from 'src/agent/tools/cv-writer/foundational/list_user_cvs_tool';
import { GetSectionItemTool } from 'src/agent/tools/profile-builder';
import { ListProfileSectionItemsTool } from 'src/agent/tools/profile-builder';
import { GetProfileSectionTool } from 'src/agent/tools/profile-builder';
import { GetSkillsSummaryTool } from 'src/agent/tools/profile-builder';
import { GetAboutMeTool } from 'src/agent/tools/profile-builder';

/**
 * ContentTailor Specialist Service
 *
 * Tailors CV content to match job requirements using human-centric storytelling
 * and achievement framing. This specialist rewrites and optimizes content based
 * on job analysis and user profile data.
 *
 * Requirements: 3.2, 3.5, 9.1, 9.2, 9.3, 9.4, 13.5, 14.1, 14.2, 14.3
 */
@Injectable()
export class ContentTailorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/specialists/application-domain/content-tailor',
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

    // ContentTailor has READ-only tools for profile and CV data
    // It reads data, generates tailored content, and outputs to conversation
    // CvAssembler then uses that content to populate/update CVs
    const tools = [
      // Profile READ tools
      new GetUserProfileTool(this.profileVersionService, authUserId),
      new GetAboutMeTool(this.profileVersionService, authUserId),
      new GetSkillsSummaryTool(this.profileVersionService, authUserId),
      new GetProfileSectionTool(this.profileVersionService, authUserId),
      new ListProfileSectionItemsTool(this.profileVersionService, authUserId),
      new GetSectionItemTool(this.profileVersionService, authUserId),
      // CV READ tools
      new GetCvByIdTool(this.cvService, authUserId),
      new ListUserCvsTool(this.cvService, authUserId),
    ];

    this.logger.debug(
      `ContentTailor Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'ContentTailor Specialist',
      systemPrompt: buildPrompt('content_tailor_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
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
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ContentTailorService(
    llmProxyService,
    profileVersionService,
    cvService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
