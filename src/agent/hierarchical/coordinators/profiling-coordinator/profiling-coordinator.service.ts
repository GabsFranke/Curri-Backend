import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { START, StateGraph, interrupt } from '@langchain/langgraph';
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
import { createRoutingEdge } from '../../utils/routing-edge.util';
import { DocumentMetadataSpecialistService } from '../../specialists/document-metadata/document-metadata-specialist.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool } from 'src/task-management/tools';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  role: PROFILING_COORDINATOR_ROLE,
  focusArea:
    'Profile building, resume import, metadata extraction, and quality analysis',
  specialistCapabilities: PROFILING_SPECIALISTS_CAPABILITIES,
  routingTargets: [
    'profile_metadata_specialist',
    'profile_section_specialist',
    // 'profile_import_specialist', // DISABLED
    'profile_analysis_specialist',
    'document_metadata_specialist',
    'wait_for_user',
    'END',
  ],
});

@Injectable()
export class ProfilingCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileMetadataSpecialistService: ProfileMetadataSpecialistService,
    private readonly profileSectionSpecialistService: ProfileSectionSpecialistService,
    private readonly profileImportSpecialistService: ProfileImportSpecialistService,
    private readonly profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
    private readonly documentMetadataSpecialistService: DocumentMetadataSpecialistService,
    private readonly todoService: TodoService,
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
        modelGroup,
        provider,
      );

    const profileSectionSpecialistGraph =
      this.profileSectionSpecialistService.createGraph(
        authUserId,
        modelGroup,
        provider,
      );

    // const profileImportSpecialistGraph =
    //   this.profileImportSpecialistService.createGraph(
    //     authUserId,
    //     modelGroup,
    //     provider,
    //   );

    const profileAnalysisSpecialistGraph =
      this.profileAnalysisSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
      );

    const documentMetadataSpecialistGraph =
      this.documentMetadataSpecialistService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
        'profiling_coordinator',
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

    // const callProfileImportSpecialist = createSpecialistWrapper(
    //   profileImportSpecialistGraph,
    //   this.logger,
    //   'profile_import_specialist', // DISABLED
    // );

    const callProfileAnalysisSpecialist = createSpecialistWrapper(
      profileAnalysisSpecialistGraph,
      this.logger,
      'profile_analysis_specialist',
    );

    const callDocumentMetadataSpecialist = createSpecialistWrapper(
      documentMetadataSpecialistGraph,
      this.logger,
      'document_metadata_specialist',
    );

    this.logger.debug(
      'Profiling Coordinator initialized with 4 specialist subgraphs (metadata-first approach)',
    );

    // Create TodoWriteTool for coordinator
    const todoWriteTool = new TodoWriteTool(this.todoService, sessionId);
    const tools = [todoWriteTool];

    this.logger.debug(
      `Profiling Coordinator initialized with ${tools.length} tool(s)`,
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'profile_metadata_specialist',
      'profile_section_specialist',
      // 'profile_import_specialist', // DISABLED
      'profile_analysis_specialist',
      'document_metadata_specialist',
      'wait_for_user',
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
      .addNode('wait_for_user', (state: AgentState) => {
        // This node calls interrupt() to pause and wait for user input
        this.logger.debug('wait_for_user node - calling interrupt()');
        const userInput = interrupt('waiting_for_user_input');

        this.logger.debug(`User input received after interrupt: ${userInput}`);

        // When resumed, add the user's message to state as HumanMessage
        // Clear routing state (but keep active_specialist for direct routing)
        return {
          messages: [new HumanMessage(userInput)],
          routing: {
            next_node: undefined,
            reasoning: undefined,
            active_specialist: state.routing?.active_specialist, // Preserve for direct routing
          },
        };
      })
      .addNode('agent', (state: AgentState) =>
        executeAgentNode(state, streamingLlm, this.logger, {
          agentType: 'coordinator',
          agentName: 'Profiling Coordinator',
          systemPrompt: PROFILING_COORDINATOR_SYSTEM_PROMPT,
          allowedNodes,
          enableLoopPrevention: true,
          tools,
          todoService: this.todoService,
        }),
      )
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('profile_metadata_specialist', callProfileMetadataSpecialist)
      .addNode('profile_section_specialist', callProfileSectionSpecialist)
      // .addNode('profile_import_specialist', callProfileImportSpecialist) // DISABLED
      .addNode('profile_analysis_specialist', callProfileAnalysisSpecialist)
      .addNode('document_metadata_specialist', callDocumentMetadataSpecialist)
      // Entry point routing: check if a specialist is active (direct handoff)
      .addConditionalEdges(START, (state: AgentState) => {
        try {
          const activeSpecialist = state.routing?.active_specialist;
          this.logger.debug(
            `Entry point routing - active_specialist: ${activeSpecialist}`,
          );

          // If a specialist is waiting, route directly to it (bypass coordinator agent)
          if (
            activeSpecialist === 'profile_metadata_specialist' ||
            activeSpecialist === 'profile_section_specialist' ||
            activeSpecialist === 'profile_analysis_specialist' ||
            activeSpecialist === 'document_metadata_specialist'
          ) {
            return activeSpecialist;
          }

          // Otherwise, route to coordinator agent for decision
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in entry point routing:',
            getErrorMessage(error),
          );
          return 'agent'; // Default to coordinator agent on error
        }
      })
      // Route based on next_node stored in state (forces explicit routing)
      .addConditionalEdges('agent', createRoutingEdge(this.logger))
      // Specialists return to agent for next decision
      .addEdge('profile_metadata_specialist', 'agent')
      .addEdge('profile_section_specialist', 'agent')
      // .addEdge('profile_import_specialist', 'agent') // DISABLED
      .addEdge('profile_analysis_specialist', 'agent')
      .addEdge('document_metadata_specialist', 'agent')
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
  documentMetadataSpecialistService: DocumentMetadataSpecialistService,
  todoService: TodoService,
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
    documentMetadataSpecialistService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
