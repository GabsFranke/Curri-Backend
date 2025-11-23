import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  START,
  StateGraph,
  interrupt,
  END,
  Command,
} from '@langchain/langgraph';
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
import { DocumentMetadataSpecialistService } from '../../specialists/document-metadata/document-metadata-specialist.service';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool } from 'src/task-management/tools';
import { RoutingTool } from '../../tools/routing.tool';
import { hasAnyToolCalls } from '../../utils/extract-tool-calls.util';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { createToolNode } from '../../specialists/shared/create-tool-node.util';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = buildCoordinatorPrompt({
  role: PROFILING_COORDINATOR_ROLE,
  focusArea:
    'Profile building, resume import, metadata extraction, and quality analysis',
  specialistCapabilities: PROFILING_SPECIALISTS_CAPABILITIES,
  routingTargets: [
    'profile_section_specialist',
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
    private readonly profileSectionSpecialistService: ProfileSectionSpecialistService,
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
    const callProfileSectionSpecialist = createSpecialistWrapper(
      profileSectionSpecialistGraph,
      this.logger,
      'profile_section_specialist',
    );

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

    // Define allowed routing targets for validation
    const allowedNodes = [
      'profile_section_specialist',
      'profile_analysis_specialist',
      'document_metadata_specialist',
      'wait_for_user',
      '__end__',
    ];

    // Create RoutingTool with allowed targets for profiling coordinator
    const routingTool = new RoutingTool(allowedNodes, this.logger);

    const tools = [todoWriteTool, routingTool];

    this.logger.debug(
      `Profiling Coordinator initialized with ${tools.length} tool(s)`,
    );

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
            next_agent: undefined,
            reasoning: undefined,
            active_specialist: state.routing?.active_specialist, // Preserve for direct routing
          },
        };
      })
      .addNode('agent', async (state: AgentState) => {
        const command = await executeAgentNode(
          state,
          streamingLlm,
          this.logger,
          {
            agentType: 'coordinator',
            agentName: 'Profiling Coordinator',
            systemPrompt: PROFILING_COORDINATOR_SYSTEM_PROMPT,
            allowedNodes,
            enableLoopPrevention: true,
            tools,
            todoService: this.todoService,
          },
        );

        // Clear routing decision fields to force fresh routing
        // Tools node will set these when route_to is called
        return new Command({
          update: {
            ...command.update,
            routing: {
              ...state.routing,
              next_agent: undefined,
              reasoning: undefined,
            },
          },
        });
      })
      // Add tools node to execute tool calls (including route_to)
      .addNode('tools', createToolNode(tools))
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
      .addNode('profile_section_specialist', callProfileSectionSpecialist)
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
      // Route based on tool calls first, then routing state
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const lastMessage = state.messages[state.messages.length - 1];

          // Check for tool calls first
          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (hasAnyToolCalls(lastMessage)) {
              this.logger.debug('Routing to tools');
              return 'tools';
            }
          }

          // Check for routing decision in state
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(`Routing to: ${String(target)}`);
            // Note: routing state will be cleared by the node we're routing to
            return target as string;
          }

          // Default to END if no routing decision
          this.logger.debug('No routing decision - defaulting to END');
          return END;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      // Tools route conditionally: if route_to was called, go directly to target
      // Otherwise, return to agent for next decision
      .addConditionalEdges('tools', (state: AgentState) => {
        try {
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(
              `Tools node: route_to was called, routing directly to: ${String(target)}`,
            );
            // Note: routing state will be cleared by the node we're routing to
            return target as string;
          }

          // No routing decision, return to agent
          this.logger.debug('Tools node: returning to agent');
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in tools conditional edge:',
            getErrorMessage(error),
          );
          return 'agent';
        }
      })
      // Specialists return to agent for next decision
      .addEdge('profile_section_specialist', 'agent')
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
    profileSectionSpecialistService,
    profileAnalysisSpecialistService,
    documentMetadataSpecialistService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
