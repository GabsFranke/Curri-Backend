import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';

/**
 * JobAnalyst Specialist Service
 *
 * Analyzes job descriptions to extract requirements and create tailoring strategies.
 * This specialist focuses on ATS optimization and strategic selection of profile
 * elements that match job requirements.
 *
 * Requirements: 3.1, 3.4, 9.1, 9.2, 9.3, 9.4, 13.4, 14.1, 14.2, 14.3
 */
@Injectable()
export class JobAnalystService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/specialists/application-domain/job-analyst',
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

    // Create job analysis tools
    // TODO: Implement job analysis tools (analyze_job_description, extract_keywords, create_tailoring_strategy)
    const tools: any[] = [];

    this.logger.debug(
      `JobAnalyst Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'JobAnalyst Specialist',
      systemPrompt: buildPrompt('job_analyst_specialist'),
      tools,
      typedLlm,
      logger: this.logger,
    });
  }
}

/**
 * Factory function for coordinator use
 */
export function createJobAnalystGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new JobAnalystService(llmProxyService, logger);
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
