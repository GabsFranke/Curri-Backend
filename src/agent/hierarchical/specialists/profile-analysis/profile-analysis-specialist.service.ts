import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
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
import { PROFILE_ANALYSIS_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-analysis.constant';
import { GetUserProfileTool } from '../../../tools/get_user_profile_tool';
import { GetProfileSectionTool } from '../../../tools/profile-builder/get-profile-section.tool';
import { ListProfileSectionItemsTool } from '../../../tools/profile-builder/list-profile-section-items.tool';

const PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_ANALYSIS_SPECIALIST_ROLE,
  mission:
    'Evaluate user profiles holistically - assess content quality, narrative strength, AND structured facts (metadata) completeness',
  capabilities: PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
- \`get_user_profile\`: Retrieve complete profile data (includes both content and metadata)
- \`get_profile_section\`: Retrieve specific section data
- \`list_profile_section_items\`: List items in multi-item sections

**Tool Usage Guidelines:**
- **Balanced Analysis**: Evaluate both narrative quality AND structured facts equally
- **Think Aloud**: Explain your analysis process for both content and facts
- **Be Specific**: Identify exact issues (weak descriptions, missing facts, inaccurate data)
- **Be Constructive**: Focus on improvements in both content and facts
- **Use Tools When Needed**: Use profile reading tools to retrieve profile data
- **Structured Analysis**: Organize feedback by section covering both aspects

**Standard Workflow:**
1. **Retrieve Profile**: Use \`get_user_profile\` to fetch complete profile data
2. **Analyze Content**: Evaluate narrative quality, descriptions, and professional presentation
3. **Analyze Facts**: Evaluate structured facts (metadata) completeness and accuracy
4. **Calculate Scores**: Determine overall completeness, content quality, and facts completeness
5. **Identify Gaps**: Note both content weaknesses and missing/inaccurate facts
6. **Provide Recommendations**: Give balanced suggestions for content improvement and fact enrichment`,
  additionalGuidance: `**CRITICAL PRINCIPLE: Facts === Metadata**
When communicating with users, ALWAYS use the word "Facts" instead of "Metadata". Users understand "facts" better than technical terms.

**Analysis Criteria (Balanced Approach):**

1. **Section Completeness**: About Me, Experience, Education, Skills, Projects, Certifications, Awards, Publications, Volunteer
2. **Content Quality**: Achievement-oriented descriptions, clear professional language, compelling narratives, quantifiable results
3. **Facts (Metadata) Completeness**: Skills & Technologies, Metrics & Achievements, Dates & Durations, Locations, Companies & Roles, Certifications, Education Details, Fact Accuracy
4. **Profile Strength**: Overall completeness (0-100%), content quality score, facts completeness score, fact density, competitive positioning

**Output Format (Balanced):**
- Overall completeness percentage (0-100%)
- Section-by-section analysis covering Content Quality AND Facts Completeness
- Identified content issues (weak descriptions, missing achievement focus, unclear responsibilities)
- Identified fact gaps (missing skills/technologies, missing metrics, missing/inaccurate dates, incomplete certifications)
- Prioritized recommendations for both content and facts improvements
- Estimated impact of each recommendation

**Scoring Guidelines:**
- 90-100%: Excellent - Strong content AND comprehensive facts
- 75-89%: Good - Solid content and facts with minor gaps
- 60-74%: Fair - Needs improvement in content quality OR fact completeness
- Below 60%: Needs Work - Significant gaps in both content and facts

**Remember:**
- Use "Facts" not "Metadata" when communicating
- Assess both content quality AND facts completeness equally
- Be specific about what's needed (content or facts)
- Quantify gaps and check fact accuracy
- Guide improvements for both areas
- Consider industry standards`,
});

@Injectable()
export class ProfileAnalysisSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-analysis');
  }

  /**
   * Creates the Profile Analysis Specialist graph
   * This specialist uses LLM-based analysis with profile reading tools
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

    // Use existing profile reading tools
    const getUserProfileTool = new GetUserProfileTool(
      this.profileDataService,
      authUserId,
    );
    const getProfileSectionTool = new GetProfileSectionTool(
      this.profileDataService,
      authUserId,
    );
    const listProfileSectionTool = new ListProfileSectionItemsTool(
      this.profileDataService,
      authUserId,
    );

    const tools: DynamicStructuredTool[] = [
      getUserProfileTool,
      getProfileSectionTool,
      listProfileSectionTool,
    ];

    this.logger.debug(
      `Profile Analysis Specialist initialized with ${tools.length} tool(s)`,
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
            `Profile Analysis Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT,
            state,
            'profile_analysis_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] Profile Analysis Specialist:\n${systemPromptContent}`,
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
            'profile_analysis_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profile Analysis Specialist agent node:',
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

    this.logger.debug(
      'Profile Analysis Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}

/**
 * Factory function to create a Profile Analysis Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileAnalysisSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileAnalysisSpecialistService(
    llmProxyService,
    profileDataService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
