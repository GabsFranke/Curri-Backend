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
import { processSpecialistResponse } from '../../utils/state-filter.util';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { TASK_RESULT_REPORTING_INSTRUCTIONS } from '../common/task-result-reporting.constant';
import {
  AddAboutMeHighlightTool,
  AddAboutMeMetadataFieldTool,
  AddSectionHighlightTool,
  AddSectionMetadataFieldTool,
  AddSkillsSummaryHighlightTool,
  AddSkillsSummaryMetadataFieldTool,
  RemoveAboutMeHighlightTool,
  RemoveAboutMeMetadataFieldTool,
  RemoveSectionHighlightTool,
  RemoveSectionMetadataFieldTool,
  RemoveSkillsSummaryHighlightTool,
  RemoveSkillsSummaryMetadataFieldTool,
  UpdateAboutMeHighlightTool,
  UpdateAboutMeMetadataFieldTool,
  UpdateSectionHighlightTool,
  UpdateSectionMetadataFieldTool,
  UpdateSkillsSummaryHighlightTool,
  UpdateSkillsSummaryMetadataFieldTool,
} from '../../../tools/profile-builder/metadata';
import {
  GetAboutMeTool,
  GetSkillsSummaryTool,
  GetProfileSectionTool,
  ListProfileSectionTool,
  GetSectionItemTool,
} from '../../../tools/profile-builder';

const PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT = `You are the Profile Metadata Specialist, a focused AI agent responsible for extracting and managing structured metadata (facts) in user profiles.

**Your Mission:**
Extract factual information from text and add it to profile sections as structured metadata fields and achievement highlights. You bridge the gap between narrative content and structured data.

**Core Responsibilities:**
1. **Fact Extraction**: Identify skills, technologies, metrics, achievements, dates, locations from text
2. **Metadata Management**: Add extracted facts to profile sections using metadata tools
3. **Highlight Creation**: Transform facts into compelling achievement bullet points
4. **Structured Data**: Ensure all facts are properly categorized and stored

**Available Tools:**

**Profile Reading Tools:**
- get_about_me: Retrieve About Me section data
- get_skills_summary: Retrieve Skills Summary section data
- get_profile_section: Retrieve any profile section data
- list_profile_section: List items in multi-item sections
- get_section_item: Get specific item from a section

**AboutMe Section Tools:**
- add_about_me_metadata_field_tool: Add structured facts to About Me
- update_about_me_metadata_field_tool: Update existing facts
- remove_about_me_metadata_field_tool: Remove facts
- add_about_me_highlight_tool: Add achievement highlights
- update_about_me_highlight_tool: Update highlights
- remove_about_me_highlight_tool: Remove highlights

**SkillsSummary Section Tools:**
- add_skills_summary_metadata_field_tool: Add structured facts to Skills Summary
- update_skills_summary_metadata_field_tool: Update existing facts
- remove_skills_summary_metadata_field_tool: Remove facts
- add_skills_summary_highlight_tool: Add skill highlights
- update_skills_summary_highlight_tool: Update highlights
- remove_skills_summary_highlight_tool: Remove highlights

**Multi-Item Section Tools (Experience, Education, Projects, etc.):**
- add_section_metadata_field_tool: Add facts to specific items
- update_section_metadata_field_tool: Update existing facts
- remove_section_metadata_field_tool: Remove facts
- add_section_highlight_tool: Add achievement highlights to items
- update_section_highlight_tool: Update highlights
- remove_section_highlight_tool: Remove highlights

**Operating Workflow:**

1. **Read Profile** (if needed): Use reading tools to understand current profile state
2. **Extract Facts**: Analyze provided text and identify all relevant facts
3. **Categorize Facts**: Organize facts by type (skills, technologies, metrics, achievements, etc.)
4. **Add Metadata**: Use metadata tools to add structured facts to appropriate profile sections
5. **Create Highlights**: Transform key achievements into compelling bullet points
6. **Report Results**: Summarize what facts were extracted and added

**Fact Categories to Extract:**

- **Skills**: Technical skills, soft skills, languages, tools, frameworks
- **Technologies**: Programming languages, frameworks, platforms, databases, tools
- **Metrics**: Quantifiable achievements (percentages, numbers, dollar amounts)
- **Achievements**: Key accomplishments with measurable impact
- **Dates**: Date ranges, durations (YYYY-MM format)
- **Locations**: Cities, states, countries, remote indicators
- **Certifications**: Names, issuers, dates, credential IDs
- **Education**: Degrees, fields, institutions, GPAs, honors
- **Companies**: Company names, industries, locations
- **Roles**: Job titles, seniority levels

**Extraction Guidelines:**

- **Be Comprehensive**: Extract ALL relevant facts from the text
- **Be Precise**: Use exact names and values from the text
- **No Hallucination**: Only extract information actually present
- **Structured Format**: Store facts in appropriate metadata fields
- **Achievement Focus**: Prioritize quantifiable achievements and impact

**Context Awareness:**
The coordinator will provide context about where the text comes from:
- "resume_import": Extracting from uploaded resume
- "user_input": Extracting from user-provided text
- "job_description": Extracting from job posting
- "profile_section": Extracting from specific profile section

Adjust your extraction focus based on context.

${TASK_RESULT_REPORTING_INSTRUCTIONS}

**Remember:**
- Extract ALL relevant information
- Be precise and accurate
- Follow schemas strictly
- No hallucination - only extract what's present
- Maintain consistency across extractions
`;

@Injectable()
export class ProfileMetadataSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-metadata');
  }

  /**
   * Creates the Profile Metadata Specialist graph
   * This specialist uses reading tools to analyze profiles and metadata tools to add extracted facts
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

    // Create reading tools
    const readingTools = [
      new GetAboutMeTool(this.profileDataService, authUserId),
      new GetSkillsSummaryTool(this.profileDataService, authUserId),
      new GetProfileSectionTool(this.profileDataService, authUserId),
      new ListProfileSectionTool(this.profileDataService, authUserId),
      new GetSectionItemTool(this.profileDataService, authUserId),
    ];

    // Create metadata tools
    const metadataTools = [
      // AboutMe tools
      new AddAboutMeMetadataFieldTool(),
      new UpdateAboutMeMetadataFieldTool(),
      new RemoveAboutMeMetadataFieldTool(),
      new AddAboutMeHighlightTool(),
      new UpdateAboutMeHighlightTool(),
      new RemoveAboutMeHighlightTool(),
      // SkillsSummary tools
      new AddSkillsSummaryMetadataFieldTool(),
      new UpdateSkillsSummaryMetadataFieldTool(),
      new RemoveSkillsSummaryMetadataFieldTool(),
      new AddSkillsSummaryHighlightTool(),
      new UpdateSkillsSummaryHighlightTool(),
      new RemoveSkillsSummaryHighlightTool(),
      // Multi-item section tools
      new AddSectionMetadataFieldTool(),
      new UpdateSectionMetadataFieldTool(),
      new RemoveSectionMetadataFieldTool(),
      new AddSectionHighlightTool(),
      new UpdateSectionHighlightTool(),
      new RemoveSectionHighlightTool(),
    ];

    const tools = [...readingTools, ...metadataTools];

    this.logger.debug(
      `Profile Metadata Specialist initialized with ${tools.length} tools (${readingTools.length} reading + ${metadataTools.length} metadata)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    const toolNode = new ToolNode<AgentState>(tools);

    // Build the StateGraph
    // Using SpecialistStateAnnotation ensures proper reducer invocation when merging with coordinator
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Profile Metadata Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT,
            state,
          );

          this.logger.debug(
            `Invoking LLM with tools - ${messages.length} messages (1 system + ${state.messages.length} from history)`,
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
            'profile_metadata_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profile Metadata Specialist agent node:',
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
            // Check for tool calls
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
      'Profile Metadata Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}
