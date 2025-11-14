import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph, interrupt } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import { HumanMessage } from '@langchain/core/messages';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfileMetadataSpecialistService } from '../../specialists/profile-metadata/profile-metadata-specialist.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildCoordinatorPrompt } from '../../prompts/coordinators/coordinator-prompt.builder';
import { PROFILING_COORDINATOR_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILING_SPECIALISTS_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profiling-specialists.constant';
import { executeAgentNode } from '../../utils/agent-node.util';
import { getErrorMessage } from '../../../../common/utils/error.utils';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  role: PROFILING_COORDINATOR_ROLE,
  focusArea:
    'Profile building, resume import, metadata extraction, and quality analysis',
  specialistCapabilities: PROFILING_SPECIALISTS_CAPABILITIES,
  routingTargets: [
    'profile_metadata_specialist',
    'profile_section_specialist',
    'profile_import_specialist',
    'profile_analysis_specialist',
    'supervisor',
    '__end__',
  ],
  additionalGuidance: `**Metadata-First Approach:**

I follow a metadata-first philosophy where facts are extracted and structured before profile updates:
- When users provide narrative text, I extract facts first, then update the profile
- I make users aware of missing facts that could strengthen their profile
- I ensure all profile data is structured, searchable, and ready for CV generation
- I think "facts first, content second" in all workflows

**Strategic Workflows:**
- Import resume → Extract metadata → Populate profile → Analyze completeness
- Analyze gaps → Guide user → Extract metadata → Enrich profile
- Review quality → Identify weak sections → Help enhance → Validate improvements`,
});

@Injectable()
export class ProfilingCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileMetadataSpecialistService: ProfileMetadataSpecialistService,
    private readonly profileSectionSpecialistService: ProfileSectionSpecialistService,
    private readonly profileImportSpecialistService: ProfileImportSpecialistService,
    private readonly profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath(
      'agent/hierarchical/coordinators/profiling-coordinator',
    );
  }

  /**
   * Creates the Profiling Coordinator graph
   * This coordinator orchestrates specialist agents for profile operations
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'fast',
    provider?: string,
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

    // Create specialist subgraphs (compiled)
    const profileMetadataSpecialistGraph =
      this.profileMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for metadata extraction
        provider,
      );

    const profileSectionSpecialistGraph =
      this.profileSectionSpecialistService.createGraph(
        authUserId,
        'quality', // Use quality model for profile building
        provider,
      );

    const profileImportSpecialistGraph =
      this.profileImportSpecialistService.createGraph(
        authUserId,
        'quality', // Use quality model for import parsing
        provider,
      );

    const profileAnalysisSpecialistGraph =
      this.profileAnalysisSpecialistService.createGraph(
        authUserId,
        sessionId,
        'quality', // Use quality model for analysis
        provider,
      );

    // Wrapper functions to filter specialist state before returning to coordinator
    // This prevents bloating coordinator context with tool calls and tool messages
    const callProfileMetadataSpecialist = createSpecialistWrapper(
      profileMetadataSpecialistGraph,
      this.logger,
      'profile_metadata_specialist',
    );

    const callProfileSectionSpecialist = createSpecialistWrapper(
      profileSectionSpecialistGraph,
      this.logger,
      'profile_section_specialist',
    );

    const callProfileImportSpecialist = createSpecialistWrapper(
      profileImportSpecialistGraph,
      this.logger,
      'profile_import_specialist',
    );

    const callProfileAnalysisSpecialist = createSpecialistWrapper(
      profileAnalysisSpecialistGraph,
      this.logger,
      'profile_analysis_specialist',
    );

    this.logger.debug(
      'Profiling Coordinator initialized with 4 specialist subgraphs (metadata-first approach)',
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'profile_metadata_specialist',
      'profile_section_specialist',
      'profile_import_specialist',
      'profile_analysis_specialist',
      'supervisor',
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
      .addNode('wait_for_user', (state: AgentState) => {
        // This node calls interrupt() to pause and wait for user input
        this.logger.debug('wait_for_user node - calling interrupt()');
        const userInput = interrupt('waiting_for_user_input');

        // When resumed, add the user's message to state as HumanMessage
        return {
          messages: [new HumanMessage(userInput)],
        };
      })
      .addNode('agent', (state: AgentState) =>
        executeAgentNode(state, streamingLlm, this.logger, {
          agentType: 'coordinator',
          agentName: 'Profiling Coordinator',
          systemPrompt: PROFILING_COORDINATOR_SYSTEM_PROMPT,
          allowedNodes,
          defaultRoute: 'wait_for_user',
          enableLoopPrevention: true,
          checkWorkflowCompletion: true,
        }),
      )
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('profile_metadata_specialist', callProfileMetadataSpecialist)
      .addNode('profile_section_specialist', callProfileSectionSpecialist)
      .addNode('profile_import_specialist', callProfileImportSpecialist)
      .addNode('profile_analysis_specialist', callProfileAnalysisSpecialist)
      .addEdge(START, 'agent')
      // Route based on next_node stored in state
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const nextNode = (state as any).next_node || END;
          this.logger.debug(`Conditional edge routing to: ${String(nextNode)}`);
          return nextNode;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      // Specialists return to agent for next decision
      .addEdge('profile_metadata_specialist', 'agent')
      .addEdge('profile_section_specialist', 'agent')
      .addEdge('profile_import_specialist', 'agent')
      .addEdge('profile_analysis_specialist', 'agent')
      // wait_for_user returns to agent after user responds
      .addEdge('wait_for_user', 'agent');

    // Compile with independent checkpointer for task memory
    // Using checkpointer: true gives this coordinator its own checkpointer instance
    // This allows it to maintain independent task context separate from the supervisor
    const compiledGraph = workflow.compile({ checkpointer: true });

    this.logger.debug(
      'Profiling Coordinator graph compiled successfully with independent checkpointer',
    );

    return compiledGraph;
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
  profileMetadataSpecialistService: ProfileMetadataSpecialistService,
  profileSectionSpecialistService: ProfileSectionSpecialistService,
  profileImportSpecialistService: ProfileImportSpecialistService,
  profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new ProfilingCoordinatorService(
    llmProxyService,
    profileMetadataSpecialistService,
    profileSectionSpecialistService,
    profileImportSpecialistService,
    profileAnalysisSpecialistService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
