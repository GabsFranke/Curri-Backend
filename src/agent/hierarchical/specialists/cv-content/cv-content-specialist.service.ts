import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { TemplatesService } from 'src/cv/templates.service';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { createCvWriterToolkits } from '../../../tools/cv-writer';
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
import { CV_CONTENT_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { CV_CONTENT_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/cv-content.constant';

const CV_CONTENT_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: CV_CONTENT_SPECIALIST_ROLE,
  mission:
    'Transform profile data into compelling, job-specific CV content optimized for both ATS systems and human readers',
  capabilities: CV_CONTENT_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to ALL CV writer tools for creating and updating CV content across all sections (experience, education, skills, projects, certifications, awards, publications, volunteer, languages, about-me, summary).

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your actions before using tools
- **Use the Right Tool**: Check if content exists before modifying it
  - Use \`update\` tools for existing content
  - Use \`add\` tools for new content
  - Use \`get\` tools to check what exists
- **Stick to Facts**: Only use information from the user's profile via tools
- **Never Invent**: If information is missing, use \`get_user_profile\` or ask the user
- **ID Management**: Remember and use the \`cvId\` for all operations

**Standard Workflow:**
1. **Load Profile**: Use \`get_user_profile\` to see available data
2. **Analyze Job**: Extract key requirements from the job description
3. **Create/Update CV**: Use appropriate tools for each section
4. **Optimize**: Ensure ATS keywords are naturally integrated
5. **Report**: Summarize what was created/updated`,
  additionalGuidance: `**Quality Standards:**
- Focus on achievements and quantifiable results
- Tailor content to the specific job opportunity
- Maintain a professional, achievement-oriented tone
- Ensure consistency across all sections
- Integrate keywords naturally for ATS optimization`,
});

@Injectable()
export class CVContentSpecialistService {
  private readonly cvOperationQueue = new CvOperationQueueService();

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/cv-content');
  }

  /**
   * Creates the CV Content Specialist graph
   * This specialist reuses ALL existing CV writer tools
   */
  createGraph(
    authUserId: string,
    sessionId: string,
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

    // Reuse ALL existing CV writer tools
    const toolkits = createCvWriterToolkits(
      this.cvService,
      this.profileDataService,
      this.templatesService,
      authUserId,
      sessionId,
      this.cvOperationQueue,
    );

    const tools = [
      ...toolkits.foundational,
      ...toolkits.aboutMe,
      ...toolkits.summary,
      ...toolkits.experience,
      ...toolkits.education,
      ...toolkits.skills,
      ...toolkits.projects,
      ...toolkits.certifications,
      ...toolkits.awards,
      ...toolkits.publications,
      ...toolkits.volunteer,
      ...toolkits.languages,
      ...toolkits.misc,
    ];

    this.logger.debug(
      `CV Content Specialist initialized with ${tools.length} tools`,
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
      let mergedArtifacts: Record<string, unknown> = {};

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

            // Extract artifacts from tool response if present
            let contentStr: string;
            if (typeof result === 'string') {
              contentStr = result;
              try {
                const parsed: unknown = JSON.parse(result);
                if (
                  parsed &&
                  typeof parsed === 'object' &&
                  'shared_artifacts' in parsed &&
                  parsed.shared_artifacts &&
                  typeof parsed.shared_artifacts === 'object'
                ) {
                  mergedArtifacts = {
                    ...mergedArtifacts,
                    ...(parsed.shared_artifacts as Record<string, unknown>),
                  };
                  this.logger.debug(
                    `Extracted artifacts from ${toolCall.name}: ${JSON.stringify(parsed.shared_artifacts)}`,
                  );
                }
              } catch {
                // Not JSON or no artifacts, use as-is
              }
            } else {
              contentStr = JSON.stringify(result);
            }

            return {
              role: 'tool',
              content: contentStr,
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

      // Return messages and any extracted artifacts
      const result: {
        messages: unknown[];
        shared_artifacts?: Record<string, unknown>;
      } = {
        messages: toolMessages,
      };

      if (Object.keys(mergedArtifacts).length > 0) {
        result.shared_artifacts = mergedArtifacts;
        this.logger.debug(
          `Tool node returning artifacts: ${JSON.stringify(mergedArtifacts)}`,
        );
      }

      return result;
    };

    // Build the StateGraph
    // Using SpecialistStateAnnotation ensures proper reducer invocation when merging with coordinator
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `CV Content Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            CV_CONTENT_SPECIALIST_SYSTEM_PROMPT,
            state,
            'cv_content_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] CV Content Specialist:\n${systemPromptContent}`,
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
            'cv_content_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in CV Content Specialist agent node:',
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

    this.logger.debug('CV Content Specialist graph compiled successfully');

    return compiledGraph;
  }
}

/**
 * Factory function to create a CV Content Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createCVContentSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  profileDataService: ProfileDataService,
  templatesService: TemplatesService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CVContentSpecialistService(
    llmProxyService,
    cvService,
    profileDataService,
    templatesService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
