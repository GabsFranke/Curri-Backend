import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { BaseCheckpointSaver } from '@langchain/langgraph';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileInterviewerService } from '../../specialists/profile-domain/profile-interviewer/profile-interviewer.service';
import { FactExtractorService } from '../../specialists/profile-domain/fact-extractor/fact-extractor.service';
import { ProfileTailorService } from '../../specialists/profile-domain/profile-tailor/profile-tailor.service';
import { ProfileCoachService } from '../../specialists/profile-domain/profile-coach/profile-coach.service';
import { ProfileCuratorService } from '../../specialists/profile-domain/profile-curator/profile-curator.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildPrompt } from '../../prompts';
import { TodoService } from 'src/task-management/services';
import { buildCoordinatorGraph } from '../shared/coordinator-graph-builder';
import { AgentState } from '../../../types/agent-state';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = buildPrompt(
  'profiling_coordinator',
);

@Injectable()
export class ProfilingCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileInterviewerService: ProfileInterviewerService,
    private readonly factExtractorService: FactExtractorService,
    private readonly profileTailorService: ProfileTailorService,
    private readonly profileCoachService: ProfileCoachService,
    private readonly profileCuratorService: ProfileCuratorService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Creates the Profiling Coordinator graph
   * This coordinator orchestrates specialist agents for profile operations
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'fast',
    provider?: string,
    checkpointer?: BaseCheckpointSaver,
  ): Runnable {
    // Single streaming LLM for both conversation and routing
    const streamingLlm = this.llmProxyService.getChatModel(
      modelGroup,
      provider,
      {
        streaming: true,
      },
    );

    if (!streamingLlm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create specialist subgraphs for profile domain
    const profileInterviewerGraph = this.profileInterviewerService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const factExtractorGraph = this.factExtractorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const profileTailorGraph = this.profileTailorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const profileCoachGraph = this.profileCoachService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const profileCuratorGraph = this.profileCuratorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    // Wrapper functions to filter specialist INPUT and OUTPUT state
    // INPUT: Removes coordinator's tool calls (prevents specialists learning about other specialists)
    // OUTPUT: Removes specialist's tool calls (prevents bloating coordinator context)
    const callProfileInterviewer = createSpecialistWrapper(
      profileInterviewerGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'profile_interviewer',
    );

    const callFactExtractor = createSpecialistWrapper(
      factExtractorGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'fact_extractor',
    );

    const callProfileTailor = createSpecialistWrapper(
      profileTailorGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'profile_tailor',
    );

    const callProfileCoach = createSpecialistWrapper(
      profileCoachGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'profile_coach',
    );

    const callProfileCurator = createSpecialistWrapper(
      profileCuratorGraph as Runnable<AgentState, AgentState>,
      this.logger,
      'profile_curator',
    );

    this.logger.debug(
      'Profiling Coordinator initialized with 5 profile domain specialist subgraphs',
    );

    // Cast LLM to typed version for tool binding
    const typedLlm = streamingLlm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Build coordinator graph using shared builder
    return buildCoordinatorGraph({
      coordinatorName: 'profiling_coordinator',
      systemPrompt: PROFILING_COORDINATOR_SYSTEM_PROMPT,
      specialists: {
        profile_interviewer: callProfileInterviewer,
        fact_extractor: callFactExtractor,
        profile_tailor: callProfileTailor,
        profile_coach: callProfileCoach,
        profile_curator: callProfileCurator,
      },
      typedLlm,
      logger: this.logger,
      todoService: this.todoService,
      llmProxyService: this.llmProxyService,
      sessionId,
      provider,
      modelGroup,
      checkpointer,
    });
  }
}

/**
 * Factory function to create a Profiling Coordinator graph
 * This is the recommended way to create coordinator subgraphs for use in the supervisor
 */
export function createProfilingCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileInterviewerService: ProfileInterviewerService,
  factExtractorService: FactExtractorService,
  profileTailorService: ProfileTailorService,
  profileCoachService: ProfileCoachService,
  profileCuratorService: ProfileCuratorService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new ProfilingCoordinatorService(
    llmProxyService,
    profileInterviewerService,
    factExtractorService,
    profileTailorService,
    profileCoachService,
    profileCuratorService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
