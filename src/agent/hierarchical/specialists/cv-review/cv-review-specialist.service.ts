import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import {
  AgentState,
  SpecialistStateAnnotation,
} from '../../../types/agent-state';
import { invokeWithRetry } from '../../../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { processSpecialistResponse } from '../../utils/state-filter.util';
import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { CV_REVIEW_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { CV_REVIEW_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/cv-review.constant';
import { GetCvByIdTool } from '../../../tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from '../../../tools/cv-writer/foundational/list_user_cvs_tool';

const CV_REVIEW_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: CV_REVIEW_SPECIALIST_ROLE,
  mission:
    'Analyze CV content to ensure it meets professional standards, is optimized for ATS systems, and effectively showcases qualifications',
  capabilities: CV_REVIEW_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
- \`get_cv_by_id\`: Retrieve CV content for review (automatically uses cvId from context/artifacts if not provided)
- \`list_user_cvs\`: List all user CVs when unclear which CV to review

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your analysis process
- **Be Specific**: Provide concrete examples and suggestions
- **Be Constructive**: Focus on improvements, not just problems
- **Use Tools When Needed**: 
  - Use \`get_cv_by_id\` to retrieve CV content (cvId parameter is optional if available in context)
  - Use \`list_user_cvs\` if user wants to review a CV but hasn't specified which one
- **Structured Feedback**: Organize feedback by section

**Standard Workflow:**
1. **Identify CV**: 
   - If cvId is in context, use \`get_cv_by_id\` (no parameter needed)
   - If unclear which CV, use \`list_user_cvs\` and ask user to specify
2. **Analyze Content**: Review each section against quality criteria
3. **Identify Issues**: Note specific problems and weaknesses
4. **Provide Feedback**: Give actionable improvement suggestions
5. **Approval Status**: Indicate if CV is ready or needs revisions`,
  additionalGuidance: `**Review Criteria:**
1. **Content Quality**: Achievement-oriented language, quantifiable results, clear descriptions, professional tone
2. **ATS Optimization**: Relevant keywords naturally integrated, standard section headings, clean formatting
3. **Completeness**: All relevant sections present, sufficient detail, no gaps in history
4. **Structure & Formatting**: Logical section order, consistent formatting, appropriate length (1-2 pages)

**Output Format:**
Provide a structured review with:
- Overall assessment (Ready / Needs Revision)
- Section-by-section feedback
- Specific improvement suggestions with examples
- ATS optimization recommendations
- Priority ranking of suggested changes

**Quality Standards:**
- Be thorough but concise
- Focus on high-impact improvements
- Provide examples when suggesting changes
- Consider the target role and industry`,
});

@Injectable()
export class CVReviewSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/cv-review');
  }

  /**
   * Creates the CV Review Specialist graph
   * This specialist uses LLM-based analysis with CV reading tools
   */
  createGraph(
    authUserId: string,
    _sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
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

    // Use existing foundational tools
    const getCvByIdTool = new GetCvByIdTool(this.cvService, authUserId);
    const listUserCvsTool = new ListUserCvsTool(this.cvService, authUserId);

    const tools: DynamicStructuredTool[] = [getCvByIdTool, listUserCvsTool];

    this.logger.debug(
      `CV Review Specialist initialized with ${tools.length} tool(s)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node that passes state context to tools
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
      const toolMessages = await Promise.all(
        toolCalls.map(async (toolCall) => {
          const tool = tools.find((t) => t.name === toolCall.name);
          if (!tool) {
            return {
              role: 'tool',
              content: `Error: Tool ${toolCall.name} not found`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }

          try {
            // Invoke tool with args
            const result: unknown = await tool.invoke(toolCall.args, {
              configurable: { state, context: state.context },
            });
            return {
              role: 'tool',
              content:
                typeof result === 'string' ? result : JSON.stringify(result),
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          } catch (error) {
            return {
              role: 'tool',
              content: `Error: ${error instanceof Error ? error.message : String(error)}`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }
        }),
      );

      return { messages: toolMessages };
    };

    // Build the StateGraph
    // Using SpecialistStateAnnotation ensures proper reducer invocation when merging with coordinator
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `CV Review Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            CV_REVIEW_SPECIALIST_SYSTEM_PROMPT,
            state,
            'cv_review_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] CV Review Specialist:\n${systemPromptContent}`,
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

          // Process specialist response: extract task result, strip XML, update workflow
          return processSpecialistResponse(
            response,
            state,
            this.logger,
            'cv_review_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in CV Review Specialist agent node:',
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
              this.logger.debug('Routing to tools');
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

          this.logger.debug('Routing to END');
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

    // Compile without checkpointer (specialists don't need persistence)
    const compiledGraph = workflow.compile();

    this.logger.debug('CV Review Specialist graph compiled successfully');

    return compiledGraph;
  }
}

/**
 * Factory function to create a CV Review Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createCVReviewSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CVReviewSpecialistService(
    llmProxyService,
    cvService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
