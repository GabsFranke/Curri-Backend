import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildPrompt } from '../../prompts';
import { GetUserProfileTool } from '../../../tools/get_user_profile_tool';
import { GetProfileSectionTool } from '../../../tools/profile-builder/get-profile-section.tool';
import { ListProfileSectionItemsTool } from '../../../tools/profile-builder/list-profile-section-items.tool';

const PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT = buildPrompt('profile_analysis_specialist');

@Injectable()
export class ProfileAnalysisSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-analysis');
  }

  /**
   * Creates the Profile Analysis Specialist graph
   * This specialist uses LLM-based analysis with profile reading tools
   */
  createGraph(
    authUserId: string,
    _sessionId: string,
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

    // Use existing profile reading tools
    const getUserProfileTool = new GetUserProfileTool(
      this.profileVersionService,
      authUserId,
    );
    const getProfileSectionTool = new GetProfileSectionTool(
      this.profileVersionService,
      authUserId,
    );
    const listProfileSectionTool = new ListProfileSectionItemsTool(
      this.profileVersionService,
      authUserId,
    );

    const tools: DynamicStructuredTool[] = [
      getUserProfileTool,
      getProfileSectionTool,
      listProfileSectionTool,
    ];

    this.logger.debug(
      `Profile Analysis Specialist initialized with ${tools.length} tool(s)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph
    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Profile Analysis Specialist',
      systemPrompt: PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}

/**
 * Factory function to create a Profile Analysis Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileAnalysisSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileAnalysisSpecialistService(
    llmProxyService,
    profileDataService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
