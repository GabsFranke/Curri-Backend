import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { START, StateGraph, END, Command } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../../types/agent-state';
import { ApplicationCoordinatorService } from '../coordinators/application-coordinator/application-coordinator.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { DesignCoordinatorService } from '../coordinators/design-coordinator/design-coordinator.service';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import { executeAgentNode } from '../utils/agent-node.util';
import { buildPrompt } from '../prompts';
import { TodoService } from 'src/task-management/services';
import { TaskManagementService } from 'src/task-management/task-management.service';
import { TodoWriteTool, TodoReadTool } from 'src/agent/hierarchical/tools';
import { SupervisorRoutingTool } from '../tools/supervisor-routing.tool';
import { hasAnyToolCalls } from '../utils/extract-tool-calls.util';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { createToolNode } from '../specialists/shared/create-tool-node.util';

/**
 * Supervisor system prompt built using the unified prompt system.
 *
 * This prompt is composed from modular components organized in XML structure:
 * - Identity: Unified Curri persona with supervisor role
 * - Capabilities: What the supervisor can do
 * - Constraints: What the supervisor should not do
 * - Context: System context and available data
 * - Workflow: Step-by-step orchestration process
 * - Tool Usage: How to use routing and todo management tools
 * - Output Format: Response formatting guidelines
 * - Examples: Concrete examples of supervisor behavior
 *
 * See: backend/src/agent/hierarchical/prompts/supervisor/
 */
const SUPERVISOR_SYSTEM_PROMPT = buildPrompt('supervisor');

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
    private readonly applicationCoordinatorService: ApplicationCoordinatorService,
    private readonly profilingCoordinatorService: ProfilingCoordinatorService,
    private readonly designCoordinatorService: DesignCoordinatorService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly todoService: TodoService,
    private readonly taskManagementService: TaskManagementService,
    private readonly logger: LoggerService,
  ) {}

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
    // Use lower temperature for better tool calling reliability with Gemini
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

    // Get fallback LLM for quota errors
    const fallbackLlm = this.llmProxyService.getFallbackChatModel(modelGroup, {
      streaming: true,
    });

    // Create coordinator subgraphs using the service's createGraph method
    const applicationCoordinatorGraph =
      this.applicationCoordinatorService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
      );

    const profilingCoordinatorGraph =
      this.profilingCoordinatorService.createGraph(
        authUserId,
        sessionId,
        modelGroup,
        provider,
      );

    const designCoordinatorGraph = this.designCoordinatorService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    this.logger.debug(
      'Supervisor Agent initialized with coordinator subgraphs',
    );

    // Create TodoWriteTool for supervisor
    const todoWriteTool = new TodoWriteTool(this.todoService, sessionId);

    // Create TodoReadTool for supervisor
    const todoReadTool = new TodoReadTool(this.todoService, sessionId);

    // Create SupervisorRoutingTool with allowed coordinator targets
    const routingTool = new SupervisorRoutingTool(
      [
        'application_coordinator',
        'profiling_coordinator',
        'design_coordinator',
        '__end__',
      ],
      this.logger,
    );

    const tools = [todoWriteTool, todoReadTool, routingTool];

    this.logger.debug(
      `Supervisor Agent initialized with ${tools.length} tool(s)`,
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
      'application_coordinator',
      'profiling_coordinator',
      'design_coordinator',
      '__end__',
    ];

    // Build the StateGraph with subgraph-based routing
    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        const update = await executeAgentNode(
          state,
          streamingLlm,
          this.logger,
          {
            agentType: 'supervisor',
            agentName: 'supervisor',
            systemPrompt: SUPERVISOR_SYSTEM_PROMPT,
            allowedNodes,
            enableLoopPrevention: false,
            tools,
            todoService: this.todoService,
            taskManagementService: this.taskManagementService,
            provider,
            llmProxyService: this.llmProxyService,
            fallbackLlm: fallbackLlm || undefined,
          },
        );

        return new Command({ update });
      })
      // Add tools node to execute tool calls (including route_to)
      .addNode('tools', createToolNode(tools))
      // Add coordinator subgraphs directly as nodes
      .addNode('application_coordinator', applicationCoordinatorGraph)
      .addNode('profiling_coordinator', profilingCoordinatorGraph)
      .addNode('design_coordinator', designCoordinatorGraph)
      // Entry point routing: check if a coordinator is active (handoff)
      .addConditionalEdges(START, (state: AgentState) => {
        try {
          const activeAgent = state.routing?.active_agent || 'supervisor';
          this.logger.debug(
            `Entry point routing - active_agent: ${activeAgent}`,
          );

          if (
            activeAgent === 'application_coordinator' ||
            activeAgent === 'profiling_coordinator' ||
            activeAgent === 'design_coordinator'
          ) {
            return activeAgent;
          }
          return 'agent';
        } catch (error) {
          this.logger.error(
            'Error in entry point routing:',
            getErrorMessage(error),
          );
          return 'agent'; // Default to supervisor on error
        }
      })
      // Route based on tool calls first, then routing state, then natural completion
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const lastMessage = state.messages[state.messages.length - 1];

          // PRIORITY 1: Check for tool calls first
          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (hasAnyToolCalls(lastMessage)) {
              this.logger.debug('Routing to tools');
              return 'tools';
            }
          }

          // PRIORITY 2: Check for routing decision in state (explicit route_to call)
          const nextNode = state.routing?.next_agent;
          if (nextNode) {
            const target = nextNode === '__end__' ? END : nextNode;
            this.logger.debug(`Explicit routing to: ${String(target)}`);
            // Note: routing state will be cleared by the node we're routing to
            return target as string;
          }

          // PRIORITY 3: Check for natural completion via finish_reason
          if (lastMessage instanceof AIMessage) {
            const finishReason = (
              lastMessage.response_metadata as Record<string, unknown>
            )?.finish_reason as string | undefined;
            const stopReason = (
              lastMessage.response_metadata as Record<string, unknown>
            )?.stop_reason as string | undefined;

            // Check both finish_reason (OpenAI/GLM) and stop_reason (Anthropic)
            if (finishReason === 'stop' || stopReason === 'end_turn') {
              this.logger.debug(
                `Model signaled natural completion (${finishReason || stopReason}) - routing to END`,
              );
              return END;
            }

            // Log unexpected finish_reason for debugging
            if (finishReason && finishReason !== 'stop') {
              this.logger.warn(
                `Supervisor: Unexpected finish_reason: ${finishReason}`,
              );
            }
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
      // Coordinators route back to entry point to check if they're still active
      .addConditionalEdges('application_coordinator', (state: AgentState) => {
        try {
          const activeAgent = state.routing?.active_agent || 'supervisor';
          this.logger.debug(
            `Application coordinator exit - active_agent: ${activeAgent}`,
          );

          if (activeAgent === 'application_coordinator') {
            return 'application_coordinator'; // Stay in coordinator
          }
          if (activeAgent === 'profiling_coordinator') {
            return 'profiling_coordinator'; // Switch to profiling coordinator
          }
          if (activeAgent === 'design_coordinator') {
            return 'design_coordinator'; // Switch to design coordinator
          }
          return 'agent'; // Return to supervisor
        } catch (error) {
          this.logger.error(
            'Error in application coordinator routing:',
            getErrorMessage(error),
          );
          return 'agent';
        }
      })
      .addConditionalEdges('profiling_coordinator', (state: AgentState) => {
        try {
          const activeAgent = state.routing?.active_agent || 'supervisor';
          this.logger.debug(
            `Profiling coordinator exit - active_agent: ${activeAgent}`,
          );

          if (activeAgent === 'profiling_coordinator') {
            return 'profiling_coordinator'; // Stay in coordinator
          }
          if (activeAgent === 'application_coordinator') {
            return 'application_coordinator'; // Switch to application coordinator
          }
          if (activeAgent === 'design_coordinator') {
            return 'design_coordinator'; // Switch to design coordinator
          }
          return 'agent'; // Return to supervisor
        } catch (error) {
          this.logger.error(
            'Error in profiling coordinator routing:',
            getErrorMessage(error),
          );
          return 'agent';
        }
      })
      .addConditionalEdges('design_coordinator', (state: AgentState) => {
        try {
          const activeAgent = state.routing?.active_agent || 'supervisor';
          this.logger.debug(
            `Design coordinator exit - active_agent: ${activeAgent}`,
          );

          if (activeAgent === 'design_coordinator') {
            return 'design_coordinator'; // Stay in coordinator
          }
          if (activeAgent === 'application_coordinator') {
            return 'application_coordinator'; // Switch to application coordinator
          }
          if (activeAgent === 'profiling_coordinator') {
            return 'profiling_coordinator'; // Switch to profiling coordinator
          }
          return 'agent'; // Return to supervisor
        } catch (error) {
          this.logger.error(
            'Error in design coordinator routing:',
            getErrorMessage(error),
          );
          return 'agent';
        }
      });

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
