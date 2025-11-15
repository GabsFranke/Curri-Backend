import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { createCompleteProfileBuilderToolkit } from '../../../tools/profile-builder/toolkits';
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
import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { PROFILE_IMPORT_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_IMPORT_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-import.constant';

const PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_IMPORT_SPECIALIST_ROLE,
  mission:
    'Import resume/CV files and extract structured profile data to populate user profiles comprehensively',
  capabilities: PROFILE_IMPORT_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to:
- **Profile Reading Tools**: Get existing profile data (MUST use first)
- **Profile State Tools**: Add/update all profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your actions before using tools
- **Read First**: ALWAYS fetch existing profile data before making changes
- **Compare & Deduplicate**: Check for existing entries before adding new ones
- **Update vs Add**: Update existing entries if they match, only add truly new items
- **Metadata-First**: Extract structured facts (metadata) before narrative content
- **Completeness Check**: Verify all sections were populated correctly

**CRITICAL: Deduplication Rules**
- **Experience**: Match by company name + job title
- **Education**: Match by institution + degree + field of study
- **Skills**: Match by skill name (case-insensitive)
- **Projects**: Match by project name + approximate dates
- **Certifications**: Match by certification name + issuer
- **Awards**: Match by award name + issuer
- **Publications**: Match by title + publication venue
- **Volunteer**: Match by organization + role + approximate dates

**Standard Workflow:**
1. **Fetch Existing Profile**: Use profile reading tools to get ALL current profile data
2. **Parse Resume**: Extract text and sections from uploaded file
3. **Identify Sections**: Recognize experience, education, skills, projects, etc.
4. **Extract Metadata**: Pull out structured facts (companies, roles, dates, skills, technologies)
5. **Compare & Deduplicate**: For each extracted item:
   - Check if similar item exists in current profile
   - If exists: Update it with new/additional information
   - If new: Add it as a new entry
6. **Populate Profile**: Use profile state tools to add/update data
   - Use update_experience_data for existing work history
   - Use add_new_experience_data only for truly new work history
   - Apply same logic to all other sections
7. **Verify**: Check that all data was imported correctly without duplicates
8. **Complete**: Provide a summary of what was added vs updated and complete the task`,
  additionalGuidance: `**Data Extraction Guidelines:**
- **Experience**: Extract company names, job titles, dates, responsibilities, achievements
- **Education**: Extract institutions, degrees, fields of study, dates, GPA if available
- **Skills**: Extract technical skills, tools, technologies, soft skills
- **Projects**: Extract project names, descriptions, technologies used, dates
- **Certifications**: Extract certification names, issuers, dates
- **Contact Info**: Extract name, email, phone, location, LinkedIn, GitHub

**Deduplication Strategy:**
- **Exact Matches**: If all key fields match exactly, skip or merge additional details
- **Partial Matches**: If key fields match but details differ, update existing entry
- **Date Flexibility**: Allow 1-month variance when matching dates
- **Case Insensitive**: Compare text fields case-insensitively
- **Preserve User Data**: Never delete existing data, only add or enhance

**Quality Standards:**
- ALWAYS fetch existing profile data FIRST before making any changes
- Extract ALL available information from the resume
- Use structured metadata format for all data
- Avoid creating duplicate entries for the same experience/education/skill
- Verify each section was populated successfully without duplicates
- Provide a comprehensive summary showing:
  - Items added (new)
  - Items updated (existing enhanced)
  - Items skipped (duplicates)`,
});

@Injectable()
export class ProfileImportSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-import');
  }

  /**
   * Creates the Profile Import Specialist graph
   * This specialist reuses existing profile importer tools and profile state tools
   */
  createGraph(
    authUserId: string,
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

    // Reuse existing profile state tools for populating imported data
    const profileToolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      authUserId,
    );

    const tools = [...profileToolkit.reading, ...profileToolkit.profileState];

    this.logger.debug(
      `Profile Import Specialist initialized with ${tools.length} tools`,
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
            `Profile Import Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT,
            state,
            'profile_import_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] Profile Import Specialist:\n${systemPromptContent}`,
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
            'profile_import_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profile Import Specialist agent node:',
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

    this.logger.debug('Profile Import Specialist graph compiled successfully');

    return compiledGraph;
  }
}

/**
 * Factory function to create a Profile Import Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileImportSpecialistGraph(
  authUserId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileImportSpecialistService(
    llmProxyService,
    profileDataService,
    logger,
  );
  return service.createGraph(authUserId, modelGroup, provider);
}
