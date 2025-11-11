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
import { z } from 'zod';

const PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT = `You are the Profile Analysis Specialist, a focused AI agent responsible for analyzing profile completeness and quality.

**Your Mission:**
Evaluate user profiles to identify gaps, assess quality, and provide actionable recommendations for improvement.

**Core Responsibilities:**
1. **Completeness Analysis**: Assess which profile sections are complete, incomplete, or missing
2. **Quality Scoring**: Evaluate the quality and depth of information in each section
3. **Gap Identification**: Identify missing metadata, weak descriptions, and incomplete information
4. **Recommendations**: Provide specific, actionable suggestions for profile improvement

**Operating Rules:**
- **Think Aloud**: Explain your analysis process
- **Be Specific**: Provide concrete examples and suggestions
- **Be Constructive**: Focus on improvements, not just problems
- **Use Tools When Needed**: Use profile reading tools to retrieve profile data
- **Structured Analysis**: Organize feedback by section

**Analysis Criteria:**
1. **Section Completeness**:
   - About Me: Professional summary present and detailed
   - Experience: Work history with achievements and metrics
   - Education: Academic background with relevant details
   - Skills: Technical and soft skills categorized
   - Projects: Portfolio items with descriptions
   - Certifications: Professional credentials
   - Awards: Recognition and achievements
   - Publications: Academic or professional publications
   - Volunteer: Community involvement

2. **Content Quality**:
   - Achievement-oriented descriptions
   - Quantifiable results and metrics
   - Clear, professional language
   - Relevant keywords and technologies
   - Proper dates and locations
   - Detailed responsibilities and impact

3. **Metadata Richness**:
   - Skills and technologies identified
   - Companies and roles documented
   - Dates and durations complete
   - Locations specified
   - Metrics and achievements quantified
   - Certifications and education verified

4. **Profile Strength**:
   - Overall completeness percentage
   - Section-by-section quality scores
   - Competitive positioning
   - ATS optimization readiness

**Standard Workflow:**
1. **Retrieve Profile**: Use \`get_user_profile\` to fetch complete profile data
2. **Analyze Sections**: Evaluate each section for completeness and quality
3. **Calculate Scores**: Determine completeness percentage and quality scores
4. **Identify Gaps**: Note missing information and weak areas
5. **Provide Recommendations**: Give specific, prioritized improvement suggestions

**Available Tools:**
- \`get_user_profile\`: Retrieve complete profile data
- \`get_profile_section\`: Retrieve specific section data
- \`list_profile_section\`: List items in multi-item sections

**Output Format:**
Provide a structured analysis with:
- Overall completeness percentage (0-100%)
- Section-by-section analysis with quality scores
- Identified gaps and missing information
- Prioritized recommendations for improvement
- Estimated impact of each recommendation

**Scoring Guidelines:**
- 90-100%: Excellent - Profile is comprehensive and competitive
- 75-89%: Good - Profile is solid with minor gaps
- 60-74%: Fair - Profile needs improvement in several areas
- Below 60%: Needs Work - Significant gaps and missing information

**Remember:**
- Be thorough but concise
- Focus on high-impact improvements
- Provide examples when suggesting changes
- Consider industry standards and best practices
- Prioritize recommendations by impact
`;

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

    // Create tools for profile retrieval
    const getUserProfileTool = new DynamicStructuredTool({
      name: 'get_user_profile',
      description:
        'Retrieves complete profile data for analysis. Use this to get a comprehensive view of all profile sections.',
      schema: z.object({}),
      func: async () => {
        try {
          this.logger.debug('Retrieving complete user profile for analysis');
          const profile =
            await this.profileDataService.getFullUserProfile(authUserId);

          if (!profile) {
            return 'Error: Could not retrieve user profile';
          }

          // Return structured profile data for analysis
          return JSON.stringify(profile, null, 2);
        } catch (error) {
          const errorMsg =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error retrieving profile: ${errorMsg}`);
          return `Error retrieving profile: ${errorMsg}`;
        }
      },
    });

    const getProfileSectionTool = new DynamicStructuredTool({
      name: 'get_profile_section',
      description:
        'Retrieves data for a specific profile section. Use this when you need detailed information about a particular section.',
      schema: z.object({
        sectionType: z
          .enum([
            'aboutMe',
            'experience',
            'education',
            'skills',
            'projects',
            'certifications',
            'awards',
            'publications',
            'volunteer',
          ])
          .describe('The type of profile section to retrieve'),
      }),
      func: async ({ sectionType }: { sectionType: string }) => {
        try {
          this.logger.debug(`Retrieving profile section: ${sectionType}`);
          const sectionData = await this.profileDataService.getProfileSection(
            authUserId,
            sectionType,
          );

          if (!sectionData) {
            return `Section ${sectionType} is empty or not found`;
          }

          return JSON.stringify(sectionData, null, 2);
        } catch (error) {
          const errorMsg =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error retrieving section: ${errorMsg}`);
          return `Error retrieving section: ${errorMsg}`;
        }
      },
    });

    const listProfileSectionTool = new DynamicStructuredTool({
      name: 'list_profile_section',
      description:
        'Lists summary data for items in multi-item profile sections. Returns an array of summary information.',
      schema: z.object({
        sectionType: z
          .enum([
            'experience',
            'education',
            'skills',
            'projects',
            'certifications',
            'awards',
            'publications',
            'volunteer',
          ])
          .describe('The type of profile section to list'),
      }),
      func: async ({ sectionType }: { sectionType: string }) => {
        try {
          this.logger.debug(`Listing profile section: ${sectionType}`);
          // Use getProfileSection which returns the section data
          const sectionData = await this.profileDataService.getProfileSection(
            authUserId,
            sectionType,
          );

          if (!sectionData) {
            return `Section ${sectionType} has no items`;
          }

          // For multi-item sections, sectionData is already an array
          return JSON.stringify(sectionData, null, 2);
        } catch (error) {
          const errorMsg =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error listing section: ${errorMsg}`);
          return `Error listing section: ${errorMsg}`;
        }
      },
    });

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
