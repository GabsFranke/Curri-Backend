import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { TemplatesService } from 'src/cv/templates.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { createCvWriterToolkits } from '../../../tools/cv-writer';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool } from 'src/task-management/tools';

import { buildPrompt } from '../../prompts';

const CV_CONTENT_SPECIALIST_SYSTEM_PROMPT = buildPrompt('cv_content_specialist');

@Injectable()
export class CVContentSpecialistService {
  private readonly cvOperationQueue = new CvOperationQueueService();

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly templatesService: TemplatesService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/cv-content');
  }

  /**
   * Creates the CV Content Specialist graph
   * This specialist reuses ALL existing CV writer tools
   */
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

    // Reuse ALL existing CV writer tools
    const toolkits = createCvWriterToolkits(
      this.cvService,
      this.profileVersionService,
      this.templatesService,
      authUserId,
      sessionId,
      this.cvOperationQueue,
    );

    // Create TodoWriteTool for specialist
    const todoWriteTool = new TodoWriteTool(this.todoService, sessionId);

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
      todoWriteTool,
    ];

    this.logger.debug(
      `CV Content Specialist initialized with ${tools.length} tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility (includes artifact handling)
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'CV Content Specialist',
      systemPrompt: CV_CONTENT_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'document_coordinator',
    });
  }
}

/**
 * Factory function to create a CV Content Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createCVContentSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  templatesService: TemplatesService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CVContentSpecialistService(
    llmProxyService,
    cvService,
    profileDataService,
    profileVersionService,
    templatesService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
