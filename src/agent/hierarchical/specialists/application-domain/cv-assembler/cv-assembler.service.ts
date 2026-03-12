import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { CvService } from 'src/cv/cv.service';
import { TemplatesService } from 'src/cv/templates.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';
import { buildSpecialistGraph } from '../../shared/specialist-graph-builder';
import { buildPrompt } from '../../../prompts';
import { createCvWriterToolkits } from 'src/agent/tools/cv-writer';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { CvOperationQueueService } from 'src/agent/services/cv-operation-queue.service';
import { TodoService } from 'src/task-management/services';

/**
 * CvAssembler Specialist Service
 *
 * Creates and manages CV records, handles template linking, and assembles
 * CV sections. This specialist focuses on CV CRUD operations and structural
 * management.
 *
 * Requirements: 3.3, 3.6, 9.1, 9.2, 9.3, 9.4, 13.6, 14.1, 14.2, 14.3
 */
@Injectable()
export class CvAssemblerService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly templatesService: TemplatesService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly cvOperationQueue: CvOperationQueueService,
    private readonly todoService: TodoService,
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

    // Reuse ALL existing CV writer tools
    const toolkits = createCvWriterToolkits(
      this.cvService,
      this.profileVersionService,
      this.templatesService,
      authUserId,
      sessionId,
      this.cvOperationQueue,
      this.thumbnailDebounceService,
    );

    const tools = [
      ...toolkits.foundational,
      ...toolkits.aboutMe,
      ...toolkits.summary,
      ...toolkits.experience,
      ...toolkits.education,
      ...toolkits.skills,
      ...toolkits.projects,
      ...toolkits.certifications,
      ...toolkits.awards,
      ...toolkits.publications,
      ...toolkits.volunteer,
      ...toolkits.languages,
      ...toolkits.misc,
    ];

    this.logger.debug(
      `CvAssembler Specialist initialized with ${tools.length} tools`,
    );

    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build using shared graph builder (toolNode created internally with routing tool)
    return buildSpecialistGraph({
      specialistName: 'cv_assembler',
      systemPrompt: buildPrompt('cv_assembler_specialist'),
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
export function createCvAssemblerGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  templatesService: TemplatesService,
  thumbnailDebounceService: ThumbnailDebounceService,
  profileVersionService: ProfileVersionService,
  cvOperationQueue: CvOperationQueueService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CvAssemblerService(
    llmProxyService,
    cvService,
    templatesService,
    thumbnailDebounceService,
    profileVersionService,
    cvOperationQueue,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
