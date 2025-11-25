import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';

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

    // Create content generation tools
    // Reuse tools from CV writer for content generation
    // TODO: Implement content tailoring tools (get_user_profile, tailor_content, generate_bullet_points)
    const tools: any[] = [];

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
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ContentTailorService(
    llmProxyService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
