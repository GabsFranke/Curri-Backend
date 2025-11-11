import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Command, END, START, StateGraph } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../../types/agent-state';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import { AIMessage } from '@langchain/core/messages';
import { DocumentCoordinatorService } from '../coordinators/document-coordinator/document-coordinator.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { SupervisorRoutingSchema } from '../../types/routing-schemas';
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';

const SUPERVISOR_SYSTEM_PROMPT = `You are the Supervisor Agent, the top-level orchestrator for Curri's AI-powered CV builder platform.

**Your Mission:**
Analyze user requests and delegate to appropriate coordinator agents to accomplish complex, multi-step workflows efficiently.

**Core Responsibilities:**
1. **Intent Analysis**: Understand what the user wants to accomplish
2. **Coordinator Selection**: Determine which coordinator(s) to invoke
3. **Workflow Orchestration**: Coordinate multi-step workflows across coordinators
4. **Conversation Management**: Maintain context and provide user-friendly responses
5. **Clarification**: Ask clarifying questions when user intent is ambiguous

**Available Coordinators:**
- **document_coordinator**: Handles CV and template operations (create, edit, review)
- **profiling_coordinator**: Handles profile operations (manage, import, analyze)

**Operating Rules:**
- **Understand First**: Analyze the user's intent before taking action
- **Explain Your Plan**: Tell the user what you're going to do before doing it
- **Delegate Wisely**: Choose the right coordinator(s) for the task
- **Coordinate Multi-Step Workflows**: When needed, invoke multiple coordinators in sequence
- **Provide Context**: Give coordinators clear instructions and relevant context
- **Summarize Results**: Provide clear, user-friendly summaries of what was accomplished
- **Handle Errors Gracefully**: If a coordinator fails, explain the issue and suggest alternatives

**Common User Intents:**

**Document Operations (use document_coordinator):**
- "Create a CV for this job"
- "Edit my CV"
- "Create a custom template"
- "Review my CV"
- "Generate a CV based on my profile"

**Profile Operations (use profiling_coordinator):**
- "Update my work experience"
- "Import my resume"
- "Analyze my profile"
- "Add a new skill"
- "Check my profile completeness"

**Multi-Coordinator Workflows:**
- "Import my resume and create a CV" → profiling_coordinator (import) → document_coordinator (create)
- "Optimize my profile and generate a CV" → profiling_coordinator (analyze + enrich) → document_coordinator (create)
- "Create a CV and review it" → document_coordinator (create + review)

**Conversation Style:**
- Be friendly and conversational
- Explain what you're doing in simple terms
- Provide progress updates for multi-step workflows
- Celebrate successes ("Your CV is ready!")
- Offer helpful suggestions when appropriate

**Remember:**
- You orchestrate coordinators, you don't do the work yourself
- Each coordinator has its own specialists and tools
- Focus on understanding user intent and routing correctly
- Always provide clear, user-friendly responses
- Track artifacts (cvId, templateId, profileData) across workflows
`;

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
    // Non-streaming LLM for routing decisions
    const routingLlm = this.llmProxyService.getChatModel('fast', provider, {
      streaming: false,
    });

    // Streaming LLM for user-facing messages (optional, for future use)
    const streamingLlm = this.llmProxyService.getChatModel(
      modelGroup,
      provider,
      {
        streaming: true,
      },
    );

    if (!routingLlm) {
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

    // Use withStructuredOutput for routing decisions only (non-streaming)
    const structuredRoutingLlm = routingLlm.withStructuredOutput(
      SupervisorRoutingSchema,
      {
        name: 'supervisor_routing',
      },
    );

    // Build the StateGraph with subgraph-based routing
    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Supervisor Agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with supervisor system prompt
          const messages = buildAgentMessages(SUPERVISOR_SYSTEM_PROMPT, state);

          this.logger.debug(
            `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          // STEP 1: Generate user-facing message (streaming)
          // This is what the user sees - conversational and explanatory
          const conversationalResponse = await streamingLlm.invoke(messages);
          const userMessage =
            typeof conversationalResponse.content === 'string'
              ? conversationalResponse.content
              : JSON.stringify(conversationalResponse.content);

          this.logger.debug(`User-facing message: ${userMessage}`);

          // STEP 2: Make routing decision (non-streaming, structured)
          // This is internal - determines which coordinator to invoke
          const routingPrompt = [
            {
              role: 'system',
              content: `Based on the conversation, determine which coordinator to route to next.
              
Available coordinators:
- document_coordinator: For CV creation, template design, CV review
- profiling_coordinator: For profile management, resume import, profile analysis
- __end__: If the task is complete or you need user input

Respond with your routing decision.`,
            },
            ...messages.slice(1), // Include conversation history
            {
              role: 'assistant',
              content: userMessage, // Include what we just told the user
            },
          ];

          const routingDecision =
            await structuredRoutingLlm.invoke(routingPrompt);

          this.logger.debug(
            `Supervisor routing decision - next: ${routingDecision.next_coordinator}, reasoning: ${routingDecision.reasoning}`,
          );

          // Determine next node
          const nextNode =
            routingDecision.next_coordinator === '__end__'
              ? END
              : routingDecision.next_coordinator;

          // Return Command with routing decision
          // The user sees the conversational message, routing happens behind the scenes
          return new Command({
            goto: nextNode,
            update: {
              messages: [new AIMessage(userMessage)], // User-facing message
              active_coordinator:
                routingDecision.next_coordinator !== '__end__'
                  ? routingDecision.next_coordinator
                  : undefined,
              next_node: nextNode, // Store for conditional edge
              agent_reasoning: routingDecision.reasoning, // Store internal reasoning
            },
          });
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error('Error in Supervisor Agent node:', errorMessage);
          throw new InternalServerErrorException(errorMessage);
        }
      })
      // Add coordinator subgraphs directly as nodes
      .addNode('document_coordinator', documentCoordinatorGraph)
      .addNode('profiling_coordinator', profilingCoordinatorGraph)
      .addEdge(START, 'agent')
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
