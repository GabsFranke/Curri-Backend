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
import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { PROFILE_METADATA_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_METADATA_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-metadata.constant';
import { createCompleteProfileBuilderToolkit } from '../../../tools/profile-builder/toolkits';

const PROFILE_METADATA_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_METADATA_SPECIALIST_ROLE,
  mission:
    'Extract factual information from text and add it to profile sections as structured metadata fields and achievement highlights',
  capabilities: PROFILE_METADATA_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**

**Profile Reading Tools:**
- get_about_me: Retrieve About Me section data
- get_skills_summary: Retrieve Skills Summary section data
- get_profile_section: Retrieve any profile section data
- list_profile_section_items: List items in multi-item sections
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
6. **Report Results**: Summarize what facts were extracted and added`,
  additionalGuidance: `**Fact Categories to Extract:**
- Skills, Technologies, Metrics, Achievements, Dates (YYYY-MM format)
- Locations, Certifications, Education, Companies, Roles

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

**Remember:**
- Extract ALL relevant information
- Be precise and accurate
- Follow schemas strictly
- No hallucination - only extract what's present
- Maintain consistency across extractions`,
});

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

    const toolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      authUserId,
    );

    const tools = [...toolkit.reading, ...toolkit.metadata];

    this.logger.debug(
      `Profile Metadata Specialist initialized with ${tools.length} tools (${toolkit.reading.length} reading + ${toolkit.metadata.length} metadata)`,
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
