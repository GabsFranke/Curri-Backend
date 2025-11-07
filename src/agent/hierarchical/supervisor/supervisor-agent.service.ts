import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../../types/agent-state';
import { invokeWithRetry } from '../../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { DocumentCoordinatorService } from '../coordinators/document-coordinator/document-coordinator.service';
import { ProfilingCoordinatorService } from '../coordinators/profiling-coordinator/profiling-coordinator.service';
import { createDocumentCoordinatorTool } from '../tools/coordinator-tools/document-coordinator.tool';
import { createProfilingCoordinatorTool } from '../tools/coordinator-tools/profiling-coordinator.tool';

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

@Injectable()
export class SupervisorAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly documentCoordinatorService: DocumentCoordinatorService,
    private readonly profilingCoordinatorService: ProfilingCoordinatorService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/supervisor');
  }

  /**
   * Creates the Supervisor Agent graph
   * This is the top-level orchestrator that delegates to coordinator agents
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality', // Use quality model for supervisor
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

    // Create coordinator tools
    const tools = [
      createDocumentCoordinatorTool(
        this.documentCoordinatorService,
        authUserId,
        sessionId,
        this.logger,
      ),
      createProfilingCoordinatorTool(
        this.profilingCoordinatorService,
        authUserId,
        sessionId,
        this.logger,
      ),
    ];

    this.logger.debug(
      `Supervisor Agent initialized with ${tools.length} coordinator tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node that invokes coordinator tools with state passing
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
            this.logger.debug(`Invoking coordinator tool: ${toolCall.name}`);

            // Invoke coordinator tool with state context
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
              `Coordinator tool ${toolCall.name} completed successfully`,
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
              `Error invoking coordinator tool ${toolCall.name}: ${errorMsg}`,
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
          this.logger.error('Error in Supervisor Agent node:', errorMessage);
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

    // Compile with checkpointing support for supervisor
    // Note: Checkpointer will be added when integrating with the agent streaming service
    const compiledGraph = workflow.compile();

    this.logger.debug('Supervisor Agent graph compiled successfully');

    return compiledGraph;
  }
}
