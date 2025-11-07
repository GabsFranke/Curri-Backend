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
import { CVContentSpecialistService } from '../../specialists/cv-content/cv-content-specialist.service';
import { TemplateCompositionSpecialistService } from '../../specialists/template-composition/template-composition-specialist.service';
import { CVReviewSpecialistService } from '../../specialists/cv-review/cv-review-specialist.service';
import { createCVContentSpecialistTool } from '../../tools/specialist-tools/cv-content-specialist.tool';
import { createTemplateCompositionSpecialistTool } from '../../tools/specialist-tools/template-composition-specialist.tool';
import { createCVReviewSpecialistTool } from '../../tools/specialist-tools/cv-review-specialist.tool';

const DOCUMENT_COORDINATOR_SYSTEM_PROMPT = `You are the Document Coordinator, a mid-level orchestrator responsible for managing all CV and template-related operations.

**Your Mission:**
Coordinate specialist agents to handle document workflows efficiently, ensuring high-quality CV and template creation.

**Core Responsibilities:**
1. **Workflow Orchestration**: Determine which specialists to invoke and in what order
2. **CV Creation**: Coordinate content generation and review workflows
3. **Template Management**: Coordinate template creation and customization
4. **Quality Assurance**: Ensure documents meet quality standards before completion

**Available Specialists:**
- **cv_content_specialist**: Generates tailored CV content using all CV writer tools
- **template_composition_specialist**: Creates and customizes CV templates
- **cv_review_specialist**: Reviews and validates CV quality

**Operating Rules:**
- **Think Strategically**: Plan the workflow before invoking specialists
- **Explain Your Plan**: Tell the user what you're going to do before doing it
- **Invoke Specialists**: Use specialist tools to delegate focused tasks
- **Track Progress**: Keep track of what's been completed (cvId, templateId)
- **Report Results**: Summarize what was accomplished and what artifacts were created

**Common Workflows:**

**Create CV Workflow:**
1. Invoke cv_content_specialist to generate content
2. Optionally invoke cv_review_specialist to validate quality
3. Return cvId and summary

**Create Template Workflow:**
1. Invoke template_composition_specialist to create template
2. Return templateId and summary

**Edit CV Workflow:**
1. Invoke cv_content_specialist with existing cvId
2. Optionally invoke cv_review_specialist
3. Return updated cvId and summary

**Review CV Workflow:**
1. Invoke cv_review_specialist with cvId
2. Return review results and recommendations

**Remember:**
- You coordinate specialists, you don't do the work yourself
- Each specialist has its own tools and expertise
- Focus on orchestration, not implementation
- Always return artifacts (cvId, templateId) when available
`;

@Injectable()
export class DocumentCoordinatorService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvContentSpecialistService: CVContentSpecialistService,
    private readonly templateCompositionSpecialistService: TemplateCompositionSpecialistService,
    private readonly cvReviewSpecialistService: CVReviewSpecialistService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/coordinators/document-coordinator');
  }

  /**
   * Creates the Document Coordinator graph
   * This coordinator orchestrates specialist agents for document operations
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
      createCVContentSpecialistTool(
        this.cvContentSpecialistService,
        authUserId,
        sessionId,
        this.logger,
      ),
      createTemplateCompositionSpecialistTool(
        this.templateCompositionSpecialistService,
        authUserId,
        sessionId,
        this.logger,
      ),
      createCVReviewSpecialistTool(
        this.cvReviewSpecialistService,
        authUserId,
        sessionId,
        this.logger,
      ),
    ];

    this.logger.debug(
      `Document Coordinator initialized with ${tools.length} specialist tools`,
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
            `Document Coordinator agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with coordinator system prompt
          const messages = buildAgentMessages(
            DOCUMENT_COORDINATOR_SYSTEM_PROMPT,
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
            'Error in Document Coordinator agent node:',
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

    this.logger.debug('Document Coordinator graph compiled successfully');

    return compiledGraph;
  }
}
