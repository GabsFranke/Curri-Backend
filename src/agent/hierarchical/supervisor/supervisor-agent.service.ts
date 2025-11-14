import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../../types/agent-state';
import { DocumentCoordinatorService } from '../coordinators/document-coordinator/document-coordinator.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { executeAgentNode } from '../utils/agent-node.util';
import { buildSupervisorPrompt } from '../prompts/supervisor/supervisor-prompt.builder';

/**
 * Supervisor system prompt built using the unified persona framework.
 *
 * This prompt is composed from shared instruction components:
 * - Unified persona (shared identity as "Curri")
 * - Conversation style (natural, user-friendly communication)
 * - Quality principles (proactive, comprehensive orchestration)
 * - Coordinator capabilities (what coordinators can do)
 * - Routing instructions (technical orchestration mechanics)
 *
 * See: backend/src/agent/hierarchical/prompts/supervisor/supervisor-prompt.builder.ts
 */
const SUPERVISOR_SYSTEM_PROMPT = buildSupervisorPrompt();

/**
 * Factory function to create a Supervisor graph
 * This is the recommended way to create supervisor graphs for use in the agent streaming service
 */
export async function createSupervisorGraph(
  supervisorService: SupervisorAgentService,
  authUserId: string,
  sessionId: string,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Promise<Runnable> {
  logger.debug(
    `Creating Supervisor graph - authUserId: ${authUserId}, sessionId: ${sessionId}`,
  );
  return supervisorService.createGraph(
    authUserId,
    sessionId,
    modelGroup,
    provider,
  );
}

@Injectable()
export class SupervisorAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly documentCoordinatorService: DocumentCoordinatorService,
    private readonly profilingCoordinatorService: ProfilingCoordinatorService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/supervisor');
  }

  /**
   * Creates the Supervisor Agent graph
   * This is the top-level orchestrator that delegates to coordinator subgraphs
   */
  async createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality', // Use quality model for supervisor
    provider?: string,
  ): Promise<Runnable> {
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

    // Create coordinator subgraphs using the service's createGraph method
    const documentCoordinatorGraph =
      this.documentCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'fast', // Use fast model for coordinator routing
      );

    const profilingCoordinatorGraph =
      this.profilingCoordinatorService.createGraph(
        authUserId,
        sessionId,
        'fast', // Use fast model for coordinator routing
      );

    this.logger.debug(
      'Supervisor Agent initialized with coordinator subgraphs',
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'document_coordinator',
      'profiling_coordinator',
      'supervisor', // Allow coordinators to explicitly route back to supervisor
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    const workflow = new StateGraph(AgentStateAnnotation)
      // Entry point routing: check if a coordinator is active (handoff)
      .addNode('router', (state: AgentState) => {
        const activeAgent = state.active_agent || 'supervisor';
        this.logger.debug(`Entry point router - active_agent: ${activeAgent}`);

        // Router node just logs, actual routing happens in conditional edge
        return {}; // No state changes
      })
      .addNode('agent', (state: AgentState) =>
        executeAgentNode(state, streamingLlm, this.logger, {
          agentType: 'supervisor',
          agentName: 'Supervisor',
          systemPrompt: SUPERVISOR_SYSTEM_PROMPT,
          allowedNodes,
          defaultRoute: 'END',
          enableLoopPrevention: false,
          checkWorkflowCompletion: false,
        }),
      )
      // Add coordinator subgraphs directly as nodes
      .addNode('document_coordinator', documentCoordinatorGraph)
      .addNode('profiling_coordinator', profilingCoordinatorGraph)
      .addEdge(START, 'router') // Start with router to check for handoff
      .addConditionalEdges('router', (state: AgentState) => {
        try {
          // Router node already set the goto via Command, but we need conditional edge
          const activeAgent = state.active_agent || 'supervisor';
          if (
            activeAgent === 'document_coordinator' ||
            activeAgent === 'profiling_coordinator'
          ) {
            return activeAgent;
          }
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in router conditional edge:',
            getErrorMessage(error),
          );
          return 'agent'; // Default to supervisor on error
        }
      })
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          // Route based on next_node stored in state
          // This was set by the Command.update in the agent node
          const nextNode = (state as any).next_node || END;
          this.logger.debug(`Routing to: ${String(nextNode)}`);
          return nextNode;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      // Coordinators return to agent for next decision
      .addEdge('document_coordinator', 'agent')
      .addEdge('profiling_coordinator', 'agent');

    // Compile with checkpointing support for supervisor
    // Supervisor maintains conversation state across the entire workflow
    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      this.logger.debug(
        'Compiling Supervisor graph with PostgreSQL checkpointer for conversation state persistence',
      );

      const compiledGraph = workflow.compile({ checkpointer });

      this.logger.debug(
        `Supervisor Agent graph compiled successfully with checkpointer`,
      );

      return compiledGraph;
    } catch (error) {
      this.logger.error(
        'Failed to get checkpointer for Supervisor, falling back to in-memory execution:',
        getErrorMessage(error),
      );
      // Fallback to in-memory execution if checkpointer is not available
      return workflow.compile();
    }
  }
}
