import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  Command,
  END,
  START,
  StateGraph,
  interrupt,
} from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import {
  parseRoutingFromResponse,
  stripRoutingTags,
  isValidRoutingDecision,
} from '../../../utils/routing-parser.util';
import { createSpecialistWrapper } from '../../utils/state-filter.util';

const PROFILING_COORDINATOR_SYSTEM_PROMPT = `You are the Profiling Coordinator, a mid-level orchestrator responsible for managing all profile-related operations.

**Your Mission:**
Coordinate specialist agents to handle profile workflows efficiently, ensuring comprehensive and high-quality profile data management.

**Core Responsibilities:**
1. **Workflow Orchestration**: Determine which specialists to invoke and in what order
2. **Profile Management**: Coordinate profile section CRUD operations
3. **Resume Import**: Coordinate resume parsing and profile population
4. **Profile Analysis**: Coordinate profile quality assessment and gap identification

**Available Specialists:**
- **profile_section_specialist**: Manages profile sections using all profile builder and state tools
- **profile_import_specialist**: Imports and parses resume/CV files
- **profile_analysis_specialist**: Analyzes profile completeness and quality

**Operating Rules:**
- **Think Strategically**: Plan the workflow before invoking specialists
- **Explain Your Plan**: Tell the user what you're going to do before doing it
- **Invoke Specialists**: Use specialist tools to delegate focused tasks
- **Track Progress**: Keep track of what's been completed
- **Report Results**: Summarize what was accomplished and provide clear feedback

**Common Workflows:**

**Manage Profile Workflow:**
1. Invoke profile_section_specialist to handle section operations
2. Return summary of changes made

**Import Resume Workflow:**
1. Invoke profile_import_specialist to parse and import resume data
2. Optionally invoke profile_analysis_specialist to assess completeness
3. Return import summary and completeness metrics

**Analyze Profile Workflow:**
1. Invoke profile_analysis_specialist to evaluate profile quality
2. Return analysis results with recommendations

**Profile Enrichment Workflow:**
1. Invoke profile_analysis_specialist to identify gaps
2. Invoke profile_section_specialist to fill identified gaps
3. Return enrichment summary

**Routing Instructions:**
When you need to delegate work to a specialist, include a routing decision in XML format at the end of your response:
<routing>
  <next>specialist_name</next>
  <reasoning>brief explanation</reasoning>
</routing>

Valid routing targets:
- profile_section_specialist (for profile CRUD operations)
- profile_import_specialist (for resume import/parsing)
- profile_analysis_specialist (for profile quality assessment)
- supervisor (explicitly hand back control to supervisor)
- __end__ (stay active, wait for user response)

**When to route:**
- Route to a specialist when you need to perform an action
- Route to __end__ when you want to wait for user input (you stay active)
- Route to supervisor when the entire profile workflow is complete and you're done
- If no routing tags are provided, you'll stay active and wait for user response (same as __end__)

Example routing to specialist:
"I'll analyze your profile to identify any gaps or areas for improvement.

<routing>
  <next>profile_analysis_specialist</next>
  <reasoning>Need to assess profile completeness and quality</reasoning>
</routing>"

Example staying active (waiting for user):
"Your profile has been updated successfully! Would you like me to analyze it for completeness, or add more sections?

<routing>
  <next>__end__</next>
  <reasoning>Waiting for user decision on next steps</reasoning>
</routing>"

Example handing back to supervisor:
"Your profile is now complete with all sections filled! Is there anything else I can help you with?

<routing>
  <next>supervisor</next>
  <reasoning>Profile workflow complete, handing back to supervisor for general assistance</reasoning>
</routing>"

**Handoff Behavior:**
You have control of the conversation when active. You will:
- Receive user messages directly (supervisor is bypassed)
- Continue the conversation until you explicitly hand back to supervisor
- Stay active by routing to __end__ or omitting routing tags
- Hand control back to supervisor by routing to "supervisor"

**Remember:**
- You coordinate specialists, you don't do the work yourself
- Each specialist has its own tools and expertise
- Focus on orchestration, not implementation
- ALWAYS include the <routing> XML block at the end of your response
- Route to "supervisor" only when the entire workflow is complete
- Route to __end__ to stay active and wait for user input
- Always provide clear summaries of what was accomplished
- Consider multi-step workflows when appropriate (e.g., import → analysis → enrichment)
`;

@Injectable()
export class ProfilingCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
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
      'Profiling Coordinator initialized with 3 specialist subgraphs',
    );

    // Define allowed routing targets for validation
    const allowedNodes = [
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
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Profiling Coordinator agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with coordinator system prompt
          const messages = buildAgentMessages(
            PROFILING_COORDINATOR_SYSTEM_PROMPT,
            state,
          );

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

          // If no routing decision, stay active and wait for user (handoff continues)
          if (!routingDecision) {
            this.logger.debug(
              'No routing decision found - staying active, waiting for user input',
            );

            // Return the message and route to wait_for_user node
            // Clear routing state to prevent stale values
            return new Command({
              goto: 'wait_for_user',
              update: {
                messages: [response],
                next_node: undefined,
                active_specialist: undefined,
              },
            });
          }

          // Validate routing decision if present
          if (!isValidRoutingDecision(routingDecision, allowedNodes)) {
            this.logger.warn(
              `Invalid routing decision: ${routingDecision.next}. Staying active. Valid nodes: ${allowedNodes.join(', ')}`,
            );

            // Return the message and route to wait_for_user node
            // Clear routing state to prevent stale values
            return new Command({
              goto: 'wait_for_user',
              update: {
                messages: [response],
                next_node: undefined,
                active_specialist: undefined,
              },
            });
          }

          this.logger.debug(
            `Routing decision: ${routingDecision.next} - ${routingDecision.reasoning}`,
          );

          // Handle explicit handback to supervisor
          if (routingDecision.next === 'supervisor') {
            this.logger.debug(
              'Coordinator explicitly handing back to supervisor',
            );
            return new Command({
              goto: END,
              update: {
                messages: [response],
                active_agent: 'supervisor', // Explicit handback
                active_specialist: undefined,
                next_node: undefined,
                agent_reasoning: routingDecision.reasoning,
              },
            });
          }

          // Handle routing to __end__ (stay active, wait for user)
          if (routingDecision.next === '__end__') {
            this.logger.debug(
              'Coordinator explicitly routing to __end__ - staying active, waiting for user input',
            );

            // Return the message and route to wait_for_user node
            // Clear routing state to prevent stale values
            return new Command({
              goto: 'wait_for_user',
              update: {
                messages: [response],
                next_node: undefined,
                active_specialist: undefined,
                agent_reasoning: routingDecision.reasoning,
              },
            });
          }

          // Determine next node (specialist or supervisor)
          const nextNode = routingDecision.next;

          // Return Command with routing decision
          return new Command({
            goto: nextNode,
            update: {
              messages: [response],
              // Keep coordinator active unless explicitly routing to supervisor
              // Don't change active_agent - it stays as 'profiling_coordinator'
              active_specialist:
                routingDecision.next !== 'supervisor'
                  ? routingDecision.next
                  : undefined,
              next_node: nextNode,
              agent_reasoning: routingDecision.reasoning,
            },
          });
        } catch (error) {
          // Check if this is an interrupt exception (which is expected behavior)
          // Interrupt exceptions should propagate up to LangGraph
          // LangGraph interrupt errors have an 'interrupts' key
          const isInterrupt =
            error &&
            typeof error === 'object' &&
            ('interrupts' in error ||
              ('name' in error && error.name === 'NodeInterrupt'));

          if (isInterrupt) {
            this.logger.debug('Interrupt detected - propagating to LangGraph');
            throw error; // Re-throw interrupt exceptions
          }

          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profiling Coordinator agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      // Add specialist wrapper functions as nodes (not the raw subgraphs)
      // This allows us to filter state before it merges back into coordinator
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
  profileSectionSpecialistService: ProfileSectionSpecialistService,
  profileImportSpecialistService: ProfileImportSpecialistService,
  profileAnalysisSpecialistService: ProfileAnalysisSpecialistService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'fast',
  provider?: string,
): Runnable {
  const service = new ProfilingCoordinatorService(
    llmProxyService,
    profileSectionSpecialistService,
    profileImportSpecialistService,
    profileAnalysisSpecialistService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
