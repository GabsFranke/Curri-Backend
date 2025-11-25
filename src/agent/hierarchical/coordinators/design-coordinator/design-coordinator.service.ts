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
import { LayoutEngineerService } from '../../specialists/design-domain/layout-engineer/layout-engineer.service';
import { StyleStylistService } from '../../specialists/design-domain/style-stylist/style-stylist.service';
import { createSpecialistWrapper } from '../../utils/state-filter.util';
import { buildPrompt } from '../../prompts';
import { executeAgentNode } from '../../utils/agent-node.util';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { TodoService } from 'src/task-management/services';
import { TodoWriteTool } from 'src/task-management/tools';
import { RoutingTool } from '../../tools/routing.tool';
import { hasAnyToolCalls } from '../../utils/extract-tool-calls.util';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { createToolNode } from '../../specialists/shared/create-tool-node.util';

const DESIGN_COORDINATOR_SYSTEM_PROMPT = buildPrompt('design_coordinator');

@Injectable()
export class DesignCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly layoutEngineerService: LayoutEngineerService,
    private readonly styleStylistService: StyleStylistService,
    private readonly todoService: TodoService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/coordinators/design-coordinator');
  }

  /**
   * Creates the Design Coordinator graph
   * This coordinator orchestrates specialist agents for template design operations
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
    const layoutEngineerGraph = this.layoutEngineerService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    const styleStylistGraph = this.styleStylistService.createGraph(
      authUserId,
      sessionId,
      modelGroup,
      provider,
    );

    // Wrapper functions to filter specialist INPUT and OUTPUT state
    // INPUT: Removes coordinator's tool calls (prevents specialists learning about other specialists)
    // OUTPUT: Removes specialist's tool calls (prevents bloating coordinator context)
    const callLayoutEngineer = createSpecialistWrapper(
      layoutEngineerGraph,
      this.logger,
      'layout_engineer',
    );

    const callStyleStylist = createSpecialistWrapper(
      styleStylistGraph,
      this.logger,
      'style_stylist',
    );

    this.logger.debug(
      'Design Coordinator initialized with 2 specialist subgraphs',
    );

    // Create TodoWriteTool for coordinator
    const todoWriteTool = new TodoWriteTool(this.todoService, sessionId);

    // Define allowed routing targets for validation
    const allowedNodes = [
      'layout_engineer',
      'style_stylist',
      'wait_for_user',
      '__end__',
    ];

    // Create RoutingTool with allowed targets for design coordinator
    const routingTool = new RoutingTool(allowedNodes, this.logger);

    const tools = [todoWriteTool, routingTool];

    this.logger.debug(
      `Design Coordinator initialized with ${tools.length} tool(s)`,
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
            agentName: 'Design Coordinator',
            systemPrompt: DESIGN_COORDINATOR_SYSTEM_PROMPT,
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
      .addNode('layout_engineer', callLayoutEngineer)
      .addNode('style_stylist', callStyleStylist)
      // Entry point routing: check if a specialist is active (direct handoff)
      .addConditionalEdges(START, (state: AgentState) => {
        try {
          const activeSpecialist = state.routing?.active_specialist;
          this.logger.debug(
            `Entry point routing - active_specialist: ${activeSpecialist}`,
          );

          // If a specialist is waiting, route directly to it (bypass coordinator agent)
          if (
            activeSpecialist === 'layout_engineer' ||
            activeSpecialist === 'style_stylist'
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
      .addEdge('layout_engineer', 'agent')
      .addEdge('style_stylist', 'agent')
      // wait_for_user returns to agent after user responds
      .addEdge('wait_for_user', 'agent');

    // Compile with independent checkpointer for task memory
    // Using checkpointer: true gives this coordinator its own checkpointer instance
    // This allows it to maintain independent task context separate from the supervisor
    const compiledGraph = workflow.compile({ checkpointer: true });

    this.logger.debug(
      'Design Coordinator graph compiled successfully with independent checkpointer',
    );

    return compiledGraph;
  }
}

/**
 * Factory function to create a Design Coordinator graph
 * This is the recommended way to create coordinator subgraphs for use in the supervisor
 */
export function createDesignCoordinatorGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  layoutEngineerService: LayoutEngineerService,
  styleStylistService: StyleStylistService,
  todoService: TodoService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new DesignCoordinatorService(
    llmProxyService,
    layoutEngineerService,
    styleStylistService,
    todoService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
