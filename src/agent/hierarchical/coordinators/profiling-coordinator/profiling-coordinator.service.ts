import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../../../types/agent-state';
import { invokeWithRetry } from '../../../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { ProfileSectionSpecialistService } from '../../specialists/profile-section/profile-section-specialist.service';
import { ProfileImportSpecialistService } from '../../specialists/profile-import/profile-import-specialist.service';
import { ProfileAnalysisSpecialistService } from '../../specialists/profile-analysis/profile-analysis-specialist.service';
import { createProfileSectionSpecialistTool } from '../../tools/specialist-tools/profile-section-specialist.tool';
import { createProfileImportSpecialistTool } from '../../tools/specialist-tools/profile-import-specialist.tool';
import { createProfileAnalysisSpecialistTool } from '../../tools/specialist-tools/profile-analysis-specialist.tool';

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
    const llm = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: false,
    });

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Create specialist tools
    const tools = [
      createProfileSectionSpecialistTool(
        this.profileSectionSpecialistService,
        authUserId,
        this.logger,
      ),
      createProfileImportSpecialistTool(
        this.profileImportSpecialistService,
        authUserId,
        this.logger,
      ),
      createProfileAnalysisSpecialistTool(
        this.profileAnalysisSpecialistService,
        authUserId,
        sessionId,
        this.logger,
      ),
    ];

    this.logger.debug(
      `Profiling Coordinator initialized with ${tools.length} specialist tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node that invokes specialist tools with state passing
    const toolNode = async (state: AgentState) => {
      const lastMessage = state.messages[state.messages.length - 1];

      // Type guard for tool_calls
      const hasToolCalls = (
        msg: BaseMessage,
      ): msg is BaseMessage & {
        tool_calls: Array<{
          id: string;
          name: string;
          args: Record<string, unknown>;
        }>;
      } => {
        return (
          'tool_calls' in msg &&
          Array.isArray((msg as { tool_calls?: unknown }).tool_calls)
        );
      };

      if (
        !lastMessage ||
        !hasToolCalls(lastMessage) ||
        !lastMessage.tool_calls
      ) {
        return { messages: [] };
      }

      const toolCalls = lastMessage.tool_calls;

      this.logger.debug(`Tool node processing ${toolCalls.length} tool calls`);

      const toolMessages = await Promise.all(
        toolCalls.map(async (toolCall) => {
          const tool = tools.find((t) => t.name === toolCall.name);
          if (!tool) {
            this.logger.error(`Tool ${toolCall.name} not found`);
            return {
              role: 'tool',
              content: `Error: Tool ${toolCall.name} not found`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }

          try {
            this.logger.debug(`Invoking specialist tool: ${toolCall.name}`);

            // Invoke specialist tool with state context
            // Type assertion needed due to union type of tools array
            const result: unknown = await (
              tool as {
                invoke: (
                  args: Record<string, unknown>,
                  config?: { configurable?: Record<string, unknown> },
                ) => Promise<unknown>;
              }
            ).invoke(toolCall.args, {
              configurable: { state, context: state.context },
            });

            this.logger.debug(
              `Specialist tool ${toolCall.name} completed successfully`,
            );

            return {
              role: 'tool',
              content:
                typeof result === 'string' ? result : JSON.stringify(result),
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          } catch (error) {
            const errorMsg =
              error instanceof Error ? error.message : String(error);
            this.logger.error(
              `Error invoking specialist tool ${toolCall.name}: ${errorMsg}`,
            );
            return {
              role: 'tool',
              content: `Error: ${errorMsg}`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }
        }),
      );

      return { messages: toolMessages };
    };

    // Build the StateGraph
    const workflow = new StateGraph(AgentStateAnnotation)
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

          const llmWithTools = typedLlm.bindTools(tools);

          const response = await invokeWithRetry(
            llmWithTools as unknown as Runnable<
              BaseMessage[],
              AIMessage | AIMessageChunk
            >,
            messages,
            this.logger,
          );

          return {
            messages: [response],
          };
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profiling Coordinator agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const lastMessage = state.messages[state.messages.length - 1];

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug(
                `Routing to tools - ${lastMessage.tool_calls.length} tool calls`,
              );
              return 'tools';
            }

            // Check for functionCall format (fallback)
            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: unknown) => {
                  const contentItem = item as {
                    functionCall?: { name: string };
                  };
                  return (
                    contentItem.functionCall && contentItem.functionCall.name
                  );
                },
              );
              if (hasFunctionCall) {
                this.logger.debug('Routing to tools (functionCall format)');
                return 'tools';
              }
            }
          }

          this.logger.debug('Routing to END - workflow complete');
          return END;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    // Compile without checkpointer (coordinators don't need persistence)
    const compiledGraph = workflow.compile();

    this.logger.debug('Profiling Coordinator graph compiled successfully');

    return compiledGraph;
  }
}
