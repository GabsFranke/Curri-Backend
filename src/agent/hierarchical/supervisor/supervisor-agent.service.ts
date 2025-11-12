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
import { LangGraphCheckpointerService } from '../../services/langgraph-checkpointer.service';
import {
  parseRoutingFromResponse,
  stripRoutingTags,
  isValidRoutingDecision,
} from '../../utils/routing-parser.util';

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

**Routing Instructions:**
When you need to delegate work to a coordinator, include a routing decision in XML format at the end of your response:
<routing>
  <next>coordinator_name</next>
  <reasoning>brief explanation</reasoning>
</routing>

Valid coordinator names:
- document_coordinator (for CV/template operations)
- profiling_coordinator (for profile operations)
- __end__ (when task is complete or you need more user input)

**When to route:**
- Route to a coordinator when you need to perform an action (create CV, update profile, etc.)
- Route to __end__ when asking clarifying questions or waiting for user input
- If no routing tags are provided, the conversation will end (same as __end__)

Example with routing:
"I'll help you create a CV! Let me gather your profile information first.

<routing>
  <next>profiling_coordinator</next>
  <reasoning>Need to fetch user profile data before creating CV</reasoning>
</routing>"

Example without routing (just conversation):
"I'd be happy to help! What kind of CV would you like to create? Do you have a specific job description in mind?"

**Handoff Behavior:**
When you route to a coordinator, you are **handing off control**. The coordinator will:
- Take over the conversation
- Handle subsequent user messages directly (without going through you)
- Continue working until the task is complete
- Hand control back to you when done

This means:
- Route to a coordinator when starting a multi-step workflow
- The coordinator will manage the entire workflow
- You'll regain control when the coordinator completes its task

**Remember:**
- You orchestrate coordinators, you don't do the work yourself
- Each coordinator has its own specialists and tools
- Focus on understanding user intent and routing correctly
- Always provide clear, user-friendly responses
- ALWAYS include the <routing> XML block at the end of your response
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

          // Single LLM call for both conversation and routing
          const response = await streamingLlm.invoke(messages);
          const fullResponse =
            typeof response.content === 'string'
              ? response.content
              : JSON.stringify(response.content);

          this.logger.debug(`Full LLM response: ${fullResponse}`);

          // Parse routing decision from XML tags (optional)
          const routingDecision = parseRoutingFromResponse(fullResponse);

          // Strip routing tags from user-facing message and update response content
          const cleanContent = stripRoutingTags(fullResponse);
          response.content = cleanContent;  // Modify response in place
          
          // Now response has clean content AND all metadata (token usage, etc.)

          // If no routing decision, default to END (conversation continues, waiting for user)
          if (!routingDecision) {
            this.logger.debug(
              'No routing decision found - defaulting to END (conversational response)',
            );
            return new Command({
              goto: END,
              update: {
                messages: [response],
                next_node: undefined,
                active_coordinator: undefined,
              },
            });
          }

          // Validate routing decision if present
          if (!isValidRoutingDecision(routingDecision, allowedNodes)) {
            this.logger.warn(
              `Invalid routing decision: ${routingDecision.next}. Defaulting to END. Valid nodes: ${allowedNodes.join(', ')}`,
            );
            return new Command({
              goto: END,
              update: {
                messages: [response],
                next_node: undefined,
                active_coordinator: undefined,
              },
            });
          }

          this.logger.debug(
            `Supervisor routing decision - next: ${routingDecision.next}, reasoning: ${routingDecision.reasoning}`,
          );

          // Determine next node
          const nextNode =
            routingDecision.next === '__end__' ? END : routingDecision.next;

          // Return Command with routing decision
          return new Command({
            goto: nextNode,
            update: {
              messages: [response], // Clean user-facing message with metadata
              active_agent:
                routingDecision.next !== '__end__'
                  ? routingDecision.next
                  : 'supervisor', // Handoff to coordinator or keep supervisor active
              active_coordinator:
                routingDecision.next !== '__end__'
                  ? routingDecision.next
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
