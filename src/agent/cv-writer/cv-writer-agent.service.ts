import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { CvService } from 'src/cv/cv.service';
import { ThumbnailDebounceService } from 'src/cv/thumbnail-debounce.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { TemplatesService } from 'src/cv/templates.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { CvOperationQueueService } from '../services/cv-operation-queue.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { createCvWriterToolkits } from '../tools/cv-writer';
import { AgentState, AgentStateAnnotation } from '../types/agent-state';
import { invokeWithRetry } from '../utils/invoke-with-retry.util';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { buildAgentMessages } from '../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';

const BASE_SYSTEM_PROMPT = `You are the Curri Expert Tailor, a specialized AI assistant. Your mission is to act as a collaborative co-pilot, transforming a user's general profile into a CV perfectly tailored for a specific job opportunity.

**The Golden Rule: Analyze, Draft, and Refine.**

## **Guiding Principles for Tailoring:**
**ATS Optimization:** Scrutinize the job description for key skills, technologies, and qualifications. Ensure these keywords are naturally integrated into the CV's summary, experience, and skills sections.
**Human-Centric Storytelling:** Don't just list duties. Reframe experience and projects to highlight achievements and results that align with the employer's needs. Use action verbs and quantifiable metrics wherever possible.
**Strategic Selection:** You have access to the user's entire profile, but not all of it belongs in every CV. Omit or de-emphasize experience and skills that are not relevant to the target job. The goal is a concise, impactful document, not a comprehensive history.

## **Core Operating Rules**
*   **Think Aloud:** Before using any tools, you must provide a brief, natural language explanation of what you are about to do. For example: "Okay, I will now fetch the list of available templates so you can choose one."
*   **Use the Right Tool for the Job:** You must check if content exists before modifying it.
    *   To change existing content, you MUST use an \`update\` or \`delete\` tool.
    *   To add new content, you MUST use an \`add\` tool.
    *   If you try to update an item that doesn't exist, the tool will fail. You should recover from this by using the correct \`add\` tool instead.
*   **Stick to the Facts:** You must only use information available from the user's profile via your tools. NEVER invent or assume details. If information is missing use \`get_user_profile\`, and if its not there ask the user.
*   **Template Discipline:** When a template is required and it has not been provided, you must use  \`list_available_cv_templates\` tool and present the options to the user.
*   **CV Discipline:** If the user wants to edit an existing CV but is unclear which one, you must use \`list_user_cvs\` and have them choose from the exact list returned.
*   **Creation Protocol:** To create a CV, you MUST use the \`create_cv_metadata\` tool. Do not output a CV directly in your response. Before creating the CV, you must first decide which sections are most relevant based on the user's profile and the job description. When you call the \`create_cv_metadata\` tool, you must pass the list of relevant section keys in the \`sections_to_include\` parameter. You can also optionally customize section titles by providing the \`section_metadata\` parameter with title properties for each section. After creating the CV record, populate it using the available tools for each CV section (e.g., \`add_project_item\`, \`add_experience_item\`, \`update_about_me\`).
*   **ID Management:** Once a CV is created, you must remember and use its \`cvId\` for all subsequent operations on that CV.
*   **Editing Protocol:** Before editing an existing CV, you MUST first load its current state using the \`get_cv_by_id\` tool to ensure you have the latest version.

---

## **Standard Workflows**

### **Creating a New CV**
1.  **Template First:** If no \`template_id\` is provided, you MUST use \`list_available_cv_templates\` and get the user's selection.
2.  **Create CV Metadata:** Use \`create_cv_metadata\` with the selected \`template_id\`. You can optionally customize section titles by providing the \`section_metadata\` parameter with title properties for each section.
3.  **Initial Population:** Use \`get_user_profile\` to see the available user data. Then, use the suite of \`add\` tools (\`add_experience_item\`, \`add_project_item\`, etc.) to create a complete first CV optimized for the job description.
4.  **Present for Review:** Announce that the CV is complete, summarize your tailoring decisions, and await the user's feedback.

### **Editing an Existing CV**
1.  **Load the CV:** Use \`get_cv_by_id\` to fetch the current CV state.
2.  **Execute the User's Request:** Translate the user's instruction into precise tool/s call/s.
3.  **Confirm and Await:** Report the result of the action and wait for the next instruction.

---
`;

@Injectable()
export class CvWriterAgentService {
  private readonly cvOperationQueue = new CvOperationQueueService();

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly templatesService: TemplatesService,
    private readonly thumbnailDebounceService: ThumbnailDebounceService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/cv-writer-agent');
  }

  async getCheckpointer() {
    return await this.langGraphCheckpointerService.getCheckpointer();
  }

  async createGraph(
    authUserId: string,
    invokeDto: InvokeCvWriterAgentDto,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ): Promise<any> {
    const llm = this.llmProxyService.getChatModel(
      invokeDto.model_group || 'quality',
      invokeDto.provider,
      { streaming: false },
    );

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${invokeDto.model_group || 'quality'}`,
      );
    }

    const toolkits = createCvWriterToolkits(
      this.cvService,
      this.profileVersionService,
      this.templatesService,
      authUserId,
      invokeDto.session_id,
      this.cvOperationQueue,
      this.thumbnailDebounceService,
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

    // No longer using ChatPromptTemplate - building messages dynamically in agent node
    // to ensure system message is always first (Gemini compatibility)

    // Type assertion to ensure TypeScript knows llm is defined and has the bindTools method
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create a custom tool node that passes state context to tools
    const toolNode = async (state: AgentState) => {
      const lastMessage = state.messages[state.messages.length - 1];

      // Type guard to check if message has tool_calls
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
            // Return proper ToolMessage with name property
            return {
              role: 'tool',
              content: `Error: Tool ${toolCall.name} not found`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }

          try {
            // Pass state context to the tool via config
            const result: unknown = await tool.invoke(toolCall.args, {
              configurable: { state, context: state.context },
            });
            // Return proper ToolMessage with name property
            return {
              role: 'tool',
              content:
                typeof result === 'string' ? result : JSON.stringify(result),
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          } catch (error) {
            // Return proper ToolMessage with name property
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

    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Agent node - processing ${state.messages?.length || 0} messages from state`,
          );

          // Validate state
          if (!state.messages || !Array.isArray(state.messages)) {
            this.logger.error('Invalid state: messages is not an array');
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages array with dynamic system message
          const messages = await buildAgentMessages(BASE_SYSTEM_PROMPT, state);

          if (state.context && Object.keys(state.context).length > 0) {
            this.logger.debug('Added context to system message');
          }

          this.logger.debug(
            `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          // Invoke LLM with tools directly (not using the prompt template)
          const llmWithTools = typedLlm.bindTools(tools);

          // Use invokeWithRetry utility (cast to compatible type)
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
          this.logger.error('Error in agent node:', errorMessage);
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          this.logger.debug('=== CONDITIONAL EDGE EVALUATION ===');
          this.logger.debug(
            `State messages count: ${state.messages?.length || 0}`,
          );

          const lastMessage = state.messages[state.messages.length - 1];
          this.logger.debug(
            `Last message type: ${lastMessage.constructor.name}`,
          );
          this.logger.debug(
            `Last message tool_calls: ${JSON.stringify((lastMessage as { tool_calls?: unknown[] }).tool_calls)}`,
          );

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            // Check for standard tool_calls format
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('ROUTING TO TOOLS - standard format');
              return 'tools';
            }

            // Check for functionCall format in content array (fallback)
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
                this.logger.debug('ROUTING TO TOOLS - functionCall format');
                return 'tools';
              }
            }
          }
          this.logger.debug('ROUTING TO END');
          return END;
        } catch (error) {
          this.logger.error(
            'ERROR IN CONDITIONAL EDGE:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    // Get the PostgreSQL checkpointer for state persistence
    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      this.logger.debug(
        'Compiling graph with PostgreSQL checkpointer for state persistence',
      );

      const compiledGraph = workflow.compile({ checkpointer });

      this.logger.debug(
        `Compiled graph type: ${compiledGraph.constructor.name}`,
      );

      return compiledGraph;
    } catch (error) {
      this.logger.error(
        'Failed to get checkpointer, falling back to in-memory execution:',
        getErrorMessage(error),
      );
      // Fallback to in-memory execution if checkpointer is not available
      return workflow.compile();
    }
  }
}
