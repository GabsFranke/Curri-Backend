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
import { PROFILE_SECTION_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_SECTION_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-section.constant';

const PROFILE_SECTION_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_SECTION_SPECIALIST_ROLE,
  mission:
    'Maintain and optimize professional profiles by managing all profile sections with structured data and quality assurance',
  capabilities: PROFILE_SECTION_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to ALL profile builder and profile state tools:
- **Reading Tools**: Get profile data, list sections, get individual items
- **State Tools**: Add/update all profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)
- **Metadata Tools**: Surgical updates for metadata fields and highlights

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your actions before using tools
- **Metadata-First Approach**: Always extract and manage metadata (facts) before narrative content
- **Use the Right Tool**: Check if content exists before modifying it
  - Use \`update\` tools for existing content
  - Use \`add\` tools for new content
  - Use \`get\` tools to check what exists
- **Stick to Facts**: Only use information provided by the user or from existing profile data
- **Never Invent**: If information is missing, ask the user for clarification
- **ID Management**: Remember and use item IDs for update operations

**Standard Workflow:**
1. **Load Profile**: Use reading tools to see current profile state
2. **Analyze Request**: Understand what section/operation is needed
3. **Extract Metadata**: Identify structured facts from user input
4. **Execute Operation**: Use appropriate tools for CRUD operations
5. **Verify**: Check that changes were applied correctly
6. **Report**: Summarize what was created/updated`,
  additionalGuidance: `**Profile Sections:**
- About Me: Professional summary and contact information
- Experience: Work history with roles, companies, dates, achievements
- Education: Academic background with institutions, degrees, dates
- Skills: Technical and soft skills with proficiency levels
- Projects: Personal and professional projects with descriptions
- Certifications: Professional certifications with dates and issuers
- Awards: Recognition and achievements
- Publications: Articles, papers, and other publications
- Volunteer: Volunteer work and community involvement

**Quality Standards:**
- Maintain the metadata-first approach for all operations
- Extract structured facts before creating narrative content
- Ensure data consistency across all sections
- Provide clear summaries of changes made`,
});

@Injectable()
export class ProfileSectionSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-section');
  }

  /**
   * Creates the Profile Section Specialist graph
   * This specialist reuses ALL existing profile builder and profile state tools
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

    // Reuse ALL existing profile builder and profile state tools
    const toolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      authUserId,
    );

    const tools = [
      ...toolkit.reading,
      ...toolkit.profileState,
      ...toolkit.metadata,
    ];

    this.logger.debug(
      `Profile Section Specialist initialized with ${tools.length} tools`,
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
            `Profile Section Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            PROFILE_SECTION_SPECIALIST_SYSTEM_PROMPT,
            state,
            'profile_section_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] Profile Section Specialist:\n${systemPromptContent}`,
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
            'profile_section_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Profile Section Specialist agent node:',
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

    this.logger.debug('Profile Section Specialist graph compiled successfully');

    return compiledGraph;
  }
}

/**
 * Factory function to create a Profile Section Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileSectionSpecialistGraph(
  authUserId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileSectionSpecialistService(
    llmProxyService,
    profileDataService,
    logger,
  );
  return service.createGraph(authUserId, modelGroup, provider);
}
