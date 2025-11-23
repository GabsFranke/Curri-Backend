import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildPrompt } from '../../prompts';
import { GetCvByIdTool } from '../../../tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from '../../../tools/cv-writer/foundational/list_user_cvs_tool';

const CV_REVIEW_SPECIALIST_SYSTEM_PROMPT = buildPrompt('cv_review_specialist');

@Injectable()
export class CVReviewSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/cv-review');
  }

  /**
   * Creates the CV Review Specialist graph
   * This specialist uses LLM-based analysis with CV reading tools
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

    // Use existing foundational tools
    const getCvByIdTool = new GetCvByIdTool(this.cvService, authUserId);
    const listUserCvsTool = new ListUserCvsTool(this.cvService, authUserId);

    const tools: DynamicStructuredTool[] = [getCvByIdTool, listUserCvsTool];

    this.logger.debug(
      `CV Review Specialist initialized with ${tools.length} tool(s)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'CV Review Specialist',
      systemPrompt: CV_REVIEW_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'document_coordinator',
    });
  }
}

/**
 * Factory function to create a CV Review Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createCVReviewSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CVReviewSpecialistService(
    llmProxyService,
    cvService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
