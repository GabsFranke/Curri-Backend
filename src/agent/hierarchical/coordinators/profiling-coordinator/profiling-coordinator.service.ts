import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { Command, END, START, StateGraph } from '@langchain/langgraph';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  AgentState,
  CoordinatorStateAnnotation,
} from '../../../types/agent-state';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import { AIMessage } from '@langchain/core/messages';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { ProfilingCoordinatorRoutingSchema } from '../../../types/routing-schemas';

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

**Remember:**
- You coordinate specialists, you don't do the work yourself
- Each specialist has its own tools and expertise
- Focus on orchestration, not implementation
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
    modelGroup: 'quality' | 'fast' = 'fast', // Use fast model for routing decisions
    provider?: string,
  ): Runnable {
    // Non-streaming LLM for routing decisions
    const routingLlm = this.llmProxyService.getChatModel('fast', provider, {
      streaming: false,
    });

    if (!routingLlm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create specialist subgraphs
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

    this.logger.debug(
      'Profiling Coordinator initialized with 3 specialist subgraphs',
    );

    // Streaming LLM for user-facing messages
    const streamingLlm = this.llmProxyService.getChatModel(
      modelGroup,
      provider,
      {
        streaming: true,
      },
    );

    // Use withStructuredOutput for routing decisions only (non-streaming)
    const structuredRoutingLlm = routingLlm.withStructuredOutput(
      ProfilingCoordinatorRoutingSchema,
      {
        name: 'profiling_coordinator_routing',
      },
    );

    // Build the StateGraph with subgraph-based routing
    // Using CoordinatorStateAnnotation ensures proper reducer invocation when merging with supervisor
    const workflow = new StateGraph(CoordinatorStateAnnotation)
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

          // STEP 1: Generate user-facing message (streaming)
          const conversationalResponse = await streamingLlm.invoke(messages);
          const userMessage =
            typeof conversationalResponse.content === 'string'
              ? conversationalResponse.content
              : JSON.stringify(conversationalResponse.content);

          this.logger.debug(`User-facing message: ${userMessage}`);

          // STEP 2: Make routing decision (non-streaming, structured)
          const routingPrompt = [
            {
              role: 'system',
              content: `Based on the conversation, determine which specialist to route to next.
              
Available specialists:
- profile_section_specialist: For managing profile sections
- profile_import_specialist: For importing resume data
- profile_analysis_specialist: For analyzing profile quality
- __end__: If the task is complete

Respond with your routing decision.`,
            },
            ...messages.slice(1),
            {
              role: 'assistant',
              content: userMessage,
            },
          ];

          const routingDecision =
            await structuredRoutingLlm.invoke(routingPrompt);

          this.logger.debug(
            `Routing decision: ${routingDecision.next_specialist} - ${routingDecision.reasoning}`,
          );

          // Determine next node
          const nextNode =
            routingDecision.next_specialist === '__end__'
              ? END
              : routingDecision.next_specialist;

          // Return Command with routing decision
          return new Command({
            goto: nextNode,
            update: {
              messages: [new AIMessage(userMessage)],
              active_specialist:
                routingDecision.next_specialist !== '__end__'
                  ? routingDecision.next_specialist
                  : undefined,
              next_node: nextNode,
              agent_reasoning: routingDecision.reasoning,
            },
          });
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profiling Coordinator agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      // Add specialist subgraphs directly as nodes
      .addNode('profile_section_specialist', profileSectionSpecialistGraph)
      .addNode('profile_import_specialist', profileImportSpecialistGraph)
      .addNode('profile_analysis_specialist', profileAnalysisSpecialistGraph)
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
      .addEdge('profile_analysis_specialist', 'agent');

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
