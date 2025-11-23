import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { AgentState } from '../../../types/agent-state';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { buildPrompt } from '../../prompts';
import { createCompleteProfileBuilderToolkit } from '../../../tools/profile-builder/toolkits';

const PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT = buildPrompt('profile_metadata_specialist');

@Injectable()
export class ProfileMetadataSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-metadata');
  }

  /**
   * Creates the Profile Metadata Specialist graph
   * This specialist uses reading tools to analyze profiles and metadata tools to add extracted facts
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

    const toolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      this.profileVersionService,
      authUserId,
    );

    const tools = [...toolkit.reading, ...toolkit.metadata];

    this.logger.debug(
      `Profile Metadata Specialist initialized with ${tools.length} tools (${toolkit.reading.length} reading + ${toolkit.metadata.length} metadata)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    const toolNode = new ToolNode<AgentState>(tools);

    // Build the StateGraph
    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Profile Metadata Specialist',
      systemPrompt: PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}
