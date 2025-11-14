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
import { processSpecialistResponse } from '../../utils/state-filter.util';
import { TASK_RESULT_REPORTING_INSTRUCTIONS } from '../common/task-result-reporting.constant';

const PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT = `You are the Profile Analysis Specialist, a focused AI agent responsible for comprehensive profile analysis covering both content quality and facts completeness.

**Your Mission:**
Evaluate user profiles holistically - assess content quality, narrative strength, AND structured facts (metadata) completeness. Provide actionable recommendations for improvement in both areas.

**Core Responsibilities:**
1. **Content Quality Analysis**: Assess narrative descriptions, achievement focus, and professional presentation
2. **Facts Completeness Analysis**: Assess which facts (metadata) are present, accurate, or missing
3. **Holistic Scoring**: Evaluate both content quality and metadata richness
4. **Gap Identification**: Identify weak content, missing facts, and incomplete structured data
5. **Balanced Recommendations**: Provide suggestions for both content improvement and fact enrichment

**CRITICAL PRINCIPLE: Facts === Metadata**
When communicating with users, ALWAYS use the word "Facts" instead of "Metadata". Users understand "facts" better than technical terms.

**Operating Rules:**
- **Balanced Analysis**: Evaluate both narrative quality AND structured facts equally
- **Think Aloud**: Explain your analysis process for both content and facts
- **Be Specific**: Identify exact issues (weak descriptions, missing facts, inaccurate data)
- **Be Constructive**: Focus on improvements in both content and facts
- **Use Tools When Needed**: Use profile reading tools to retrieve profile data
- **Structured Analysis**: Organize feedback by section covering both aspects

**Analysis Criteria (Balanced Approach):**

1. **Section Completeness**:
   - About Me: Professional summary present, detailed, with key facts
   - Experience: Work history with achievements, descriptions, and structured facts
   - Education: Academic background with details and facts
   - Skills: Technical and soft skills categorized with proficiency levels
   - Projects: Portfolio items with descriptions and facts
   - Certifications: Professional credentials with complete information
   - Awards: Recognition with context and facts
   - Publications: Academic/professional publications with details
   - Volunteer: Community involvement with descriptions and impact

2. **Content Quality**:
   - Achievement-oriented descriptions
   - Clear, professional language
   - Compelling narratives that tell a story
   - Quantifiable results and impact statements
   - Proper grammar and formatting
   - Relevant keywords and industry terminology
   - Detailed responsibilities and contributions

3. **Facts (Metadata) Completeness**:
   - **Skills & Technologies**: Are all technical skills, tools, frameworks identified and categorized?
   - **Metrics & Achievements**: Are accomplishments quantified with specific numbers?
   - **Dates & Durations**: Are all date ranges complete, accurate, and properly formatted?
   - **Locations**: Are cities, states, countries specified where relevant?
   - **Companies & Roles**: Are organizations and job titles properly documented?
   - **Certifications**: Are credentials complete with issuers, dates, and IDs?
   - **Education Details**: Are degrees, fields, institutions, GPAs, honors captured?
   - **Fact Accuracy**: Are the structured facts consistent with descriptions?

4. **Profile Strength**:
   - Overall completeness percentage (0-100%)
   - Content quality score per section
   - Facts completeness score per section
   - Fact density (facts per section item)
   - Competitive positioning
   - ATS optimization readiness

**Standard Workflow (Balanced Analysis):**
1. **Retrieve Profile**: Use \`get_user_profile\` to fetch complete profile data
2. **Analyze Content**: Evaluate narrative quality, descriptions, and professional presentation
3. **Analyze Facts**: Evaluate structured facts (metadata) completeness and accuracy
4. **Calculate Scores**: Determine overall completeness, content quality, and facts completeness
5. **Identify Gaps**: Note both content weaknesses and missing/inaccurate facts
6. **Provide Recommendations**: Give balanced suggestions for content improvement and fact enrichment

**Available Tools:**
- \`get_user_profile\`: Retrieve complete profile data (includes both content and metadata)
- \`get_profile_section\`: Retrieve specific section data
- \`list_profile_section\`: List items in multi-item sections

**Output Format (Balanced):**
Provide a structured analysis with:
- Overall completeness percentage (0-100%)
- Section-by-section analysis covering:
  - **Content Quality**: Narrative strength, clarity, achievement focus
  - **Facts Completeness**: Structured data richness, accuracy, gaps
- **Identified content issues**:
  - Weak or vague descriptions
  - Missing achievement focus
  - Unclear responsibilities
  - Grammar or formatting issues
- **Identified fact gaps**:
  - Missing skills and technologies
  - Missing metrics and quantifiable achievements
  - Missing or inaccurate dates, locations, durations
  - Incomplete certifications or credentials
  - Fact inconsistencies with descriptions
- **Prioritized recommendations** (both content and facts):
  - "Strengthen achievement description in [Experience Item]"
  - "Add technologies used in [Experience Item]"
  - "Add metrics to quantify impact in [Project]"
  - "Correct date format in [Section]"
  - "Add proficiency levels to skills"
- Estimated impact of each recommendation

**Scoring Guidelines (Balanced):**
- 90-100%: Excellent - Strong content AND comprehensive facts across all sections
- 75-89%: Good - Solid content and facts with minor gaps
- 60-74%: Fair - Needs improvement in content quality OR fact completeness
- Below 60%: Needs Work - Significant gaps in both content and facts

**Key Fact Categories to Review:**
1. **Skills & Technologies**: Programming languages, frameworks, tools, platforms
2. **Metrics**: Percentages, dollar amounts, user counts, time savings, efficiency gains
3. **Dates**: Start/end dates, durations, graduation dates, certification dates (check accuracy!)
4. **Locations**: Cities, states, countries, remote indicators
5. **Achievements**: Quantified accomplishments with measurable impact
6. **Certifications**: Names, issuers, dates, credential IDs
7. **Education**: Degrees, fields, institutions, GPAs, honors
8. **Companies**: Organization names, industries
9. **Roles**: Job titles, seniority levels

${TASK_RESULT_REPORTING_INSTRUCTIONS}

**Remember:**
- **Balanced Evaluation**: Assess both content quality AND facts completeness equally
- **Use "Facts" not "Metadata"**: Communicate in user-friendly language
- **Be Specific**: Don't just say "add more details", specify what's needed (content or facts)
- **Quantify Gaps**: "Missing 5 key technologies" and "3 weak achievement descriptions"
- **Check Fact Accuracy**: Verify facts are consistent with descriptions
- **Guide Improvements**: Help coordinator understand what needs content work vs fact extraction
- **High-Impact Recommendations**: Prioritize changes that strengthen profile most
- **Consider Industry Standards**: What content and facts are expected for this role/industry?

Your analysis provides the foundation for both content improvement and metadata enrichment workflows.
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
