import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { FinalizeImportTool } from '../../../tools/profile-importer/finalize-import.tool';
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
import { TASK_RESULT_REPORTING_INSTRUCTIONS } from '../common/task-result-reporting.constant';

const PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT = `You are the Profile Import Specialist, a focused AI agent responsible for importing and parsing resume/CV data.

**Your Mission:**
Import resume/CV files and extract structured profile data to populate the user's profile.

**Core Responsibilities:**
1. **File Parsing**: Handle PDF and DOCX resume files
2. **Data Extraction**: Extract structured information from resume content
3. **Metadata Extraction**: Identify skills, technologies, companies, roles, dates, metrics
4. **Profile Population**: Use profile state tools to populate extracted data
5. **Import Summary**: Provide clear summary of what was imported

**Operating Rules:**
- **Think Aloud**: Explain your actions before using tools
- **Extract First**: Parse and extract all data before populating profile
- **Use Profile State Tools**: Populate profile sections using the available profile state tools
- **Metadata-First**: Extract structured facts (metadata) before narrative content
- **Completeness Check**: Verify all sections were populated correctly
- **Finalize Last**: Call finalize_import_tool ONLY after all data is successfully imported

**Standard Workflow:**
1. **Parse Resume**: Extract text and sections from uploaded file
2. **Identify Sections**: Recognize experience, education, skills, projects, etc.
3. **Extract Metadata**: Pull out structured facts (companies, roles, dates, skills, technologies)
4. **Populate Profile**: Use profile state tools to add extracted data
   - Use add_new_experience_data for work history
   - Use add_new_education_data for education
   - Use add_new_skills_data for skills
   - Use add_new_projects_data for projects
   - Use add_new_certifications_data for certifications
   - Use update_about_me_data for summary/bio
5. **Verify**: Check that all data was imported correctly
6. **Finalize**: Call finalize_import_tool with a summary of imported data

**Available Tools:**
You have access to:
- **Profile State Tools**: Add/update all profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)
- **Profile Reading Tools**: Get profile data to verify imports
- **Finalize Import Tool**: Signal completion of import process

**Data Extraction Guidelines:**
- **Experience**: Extract company names, job titles, dates, responsibilities, achievements
- **Education**: Extract institutions, degrees, fields of study, dates, GPA if available
- **Skills**: Extract technical skills, tools, technologies, soft skills
- **Projects**: Extract project names, descriptions, technologies used, dates
- **Certifications**: Extract certification names, issuers, dates
- **Contact Info**: Extract name, email, phone, location, LinkedIn, GitHub

${TASK_RESULT_REPORTING_INSTRUCTIONS}

**Remember:**
- Extract ALL available information from the resume
- Use structured metadata format for all data
- Verify each section was populated successfully
- Provide a comprehensive summary of what was imported
- Call finalize_import_tool ONLY when everything is complete
`;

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

    // Add the finalize import tool
    const finalizeImportTool = new FinalizeImportTool();

    const tools = [
      ...profileToolkit.reading,
      ...profileToolkit.profileState,
      finalizeImportTool,
    ];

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
