import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { createCompleteProfileBuilderToolkit } from '../../../tools/profile-builder/toolkits';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildPrompt } from '../../prompts';

const PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT = buildPrompt('profile_import_specialist');

@Injectable()
export class ProfileImportSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-import');
  }

  /**
   * Creates the Profile Import Specialist graph
   * This specialist reuses existing profile importer tools and profile state tools
   */
  createGraph(
    authUserId: string,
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

    // Reuse existing profile state tools for populating imported data
    const profileToolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      this.profileVersionService,
      authUserId,
    );

    const tools = [...profileToolkit.reading, ...profileToolkit.profileState];

    this.logger.debug(
      `Profile Import Specialist initialized with ${tools.length} tools`,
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
      specialistName: 'Profile Import Specialist',
      systemPrompt: PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}

/**
 * Factory function to create a Profile Import Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileImportSpecialistGraph(
  authUserId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileImportSpecialistService(
    llmProxyService,
    profileDataService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, modelGroup, provider);
}
