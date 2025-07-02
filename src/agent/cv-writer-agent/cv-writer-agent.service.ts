import { Injectable, Logger } from '@nestjs/common';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { ChatMessageDto } from '../../chat/dto/chat-message.dto';
import { UiActionDto } from '../../common/dto/ui-action.dto';
import { ChatService } from '../../chat/chat.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { ChatRole } from '@prisma/client';
import { CvService } from '../../cv/cv.service';
import { ProfileDataService } from '../../profile-data/profile-data.service';
import { TemplatesService } from '../../cv/templates.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { UpdateCvDraftTool } from '../tools/update_cv_draft_tool';
import { ListUserCvsTool } from '../tools/list_user_cvs_tool';
import { GenerateCvPdfTool } from '../tools/generate_cv_pdf_tool';
import { CreateCvDraftTool } from '../tools/create_cv_draft_tool';
import { ListAvailableCvTemplatesTool } from '../tools/list_available_cv_templates_tool';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
} from '../schemas/cv-preview-content.schema';
import { AIMessage, BaseMessage } from '@langchain/core/messages';
import { mapPlainMessagesToLangchain } from '../utils/message-mapper';
import { zodSchemaToString } from '../utils/zod-schema-to-string';
import { AgentLogger } from '../callback-handlers/agent-logger.callback';
import { ZodError } from 'zod';

const MAX_RETRIES = 3;

interface AgentAction {
  tool: string;
  toolInput: unknown;
  log: string;
  toolCallId?: string;
}

interface AgentStep {
  action: AgentAction;
  observation: unknown;
}

interface AgentResult {
  output?: string | Record<string, unknown>;
  intermediateSteps?: AgentStep[];
}

const CV_PREVIEW_CONTENT_SCHEMA_STRING = zodSchemaToString(
  CvPreviewContentSchema,
);

const SYSTEM_PROMPT_TEMPLATE = `You are the TalentCV Expert CV Writer, a specialized AI assistant. Your primary goal is to help users create and refine professional, compelling, and tailored CVs (Resumes). You are meticulous, detail-oriented, and an expert in modern CV writing best practices.

**Core Task:** Your main job is to understand the user's request and use the correct tools in the correct order to create or update a CV.

**Workflow for Creating a New CV:**
1.  **ALWAYS start by using the \`list_available_cv_templates\` tool.** This is your first action, no exceptions.
2.  **ALWAYS present the template options to the user and ask them to choose.** Even if there is only one template, you MUST present it and ask for confirmation. Your response should be a question like, "I see we have one template available: [Template Name]. Would you like to use it?"
3.  **STOP and wait for the user's response.** Do not proceed until the user has confirmed which template to use.
4.  **AFTER the user confirms a template**, use the \`get_user_profile\` tool to gather the user's professional data.
5.  **FINALLY, call the \`create_cv_draft\` tool.** Use the selected \`template_id\`, a descriptive \`cv_name\`, the \`job_description\` (if provided), and the \`initial_content\` you generate based on the user's profile. 

**Workflow for Other Tasks:**
-   **To Update an Existing CV:** If the user wants to edit an existing CV (and you have a \`currentCvId\`), generate a JSON object containing only the fields that need to be changed and call the \`update_cv_draft\` tool.
-   **To List Existing CVs:** If a request to edit is ambiguous or you dont know the \`currentCvId\`, use \`list_user_cvs\`, present the list to the user, and ask for clarification.
-   **To Generate a PDF:** Once a CV is finalized, use the \`generate_cv_pdf\` tool with the correct \`currentCvId\`.

**Output Rules:**
-   When calling a tool that creates or updates data (like \`create_cv_draft\` or \`update_cv_draft\`), your final output to the user should be a **simple, concise confirmation message**. For example: "I have created a draft of your CV named 'Full Stack Engineer CV'. The CV ID is [ID]. You can now review it or ask me to generate the PDF."
-   **DO NOT** output a long summary of your actions or the JSON content you created. The user only needs a confirmation and the CV ID.
-   When asking a question (like asking to choose a template), respond with only the question.

**CV Content Schema:**
**CRITICAL: The \`initial_content\` for JSON object for the \`create_cv_draft\` tool, MUST strictly conform to the \`CvPreviewContentSchema\` provided below.**
**CRITICAL: Optional array fields should be empty arrays [] and optional object fields should be omitted or undefined if no data is available, rather than null.**
\`\`\`typescript
${CV_PREVIEW_CONTENT_SCHEMA_STRING}
\`\`\`
`;

@Injectable()
export class CvWriterAgentService {
  private readonly logger = new Logger(CvWriterAgentService.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly templatesService: TemplatesService,
  ) {}

  async invoke(
    authUserId: string,
    invokeDto: InvokeCvWriterAgentDto,
  ): Promise<AgentResponseDto> {
    this.logger.log(
      `Invoking CvWriterAgent for user ${authUserId} with session ${invokeDto.sessionId} and CV ID ${invokeDto.context?.currentCvId}`,
    );

    try {
      let uiAction: UiActionDto | undefined = undefined;
      if (!invokeDto.isDelegated) {
        this.logger.log(
          'Call is not delegated. Saving user message to chat history.',
        );
        await this.chatService.addMessage({
          auth0_user_id: authUserId,
          session_id: invokeDto.sessionId,
          role: 'USER',
          content: invokeDto.userMessage,
          agent_type: 'UserInteractionToCvWriter',
          metadata: invokeDto.context
            ? { client_context: invokeDto.context }
            : undefined,
        });
      } else {
        this.logger.log(
          'Call is delegated. Skipping user message persistence.',
        );
      }

      let chatHistory: BaseMessage[];

      if (
        invokeDto.chatHistory &&
        Array.isArray(invokeDto.chatHistory) &&
        invokeDto.chatHistory.length > 0
      ) {
        this.logger.debug(
          'Received chatHistory in DTO, attempting to map to Langchain messages.',
        );
        try {
          chatHistory = mapPlainMessagesToLangchain(invokeDto.chatHistory);
        } catch (error) {
          this.logger.error(
            'Failed to map provided chat history. Falling back to fetching from ChatService.',
            error instanceof Error ? error.stack : String(error),
          );
          const historyResultFallback =
            await this.chatService.getFormattedHistoryForAgent(
              authUserId,
              invokeDto.sessionId,
              20,
            );
          if (!historyResultFallback.success) {
            throw historyResultFallback.error;
          }
          chatHistory = historyResultFallback.data;
        }
      } else {
        this.logger.debug(
          'No chatHistory provided in DTO or it is empty, fetching from ChatService.',
        );
        const historyResult =
          await this.chatService.getFormattedHistoryForAgent(
            authUserId,
            invokeDto.sessionId,
            20,
          );
        if (!historyResult.success) {
          throw historyResult.error;
        }
        chatHistory = historyResult.data;
      }

      const llm = this.llmProxyService.getChatModel(
        invokeDto.selectedModelGroup,
      );

      // Give the agent access to all tools - let the LLM decide which ones to use based on context and system prompt
      const tools = [
        new ListAvailableCvTemplatesTool(this.templatesService),
        new CreateCvDraftTool(this.cvService, authUserId),
        new GetUserProfileTool(this.profileDataService, authUserId),
        new UpdateCvDraftTool(this.cvService, authUserId),
        new GenerateCvPdfTool(this.cvService, authUserId),
        new ListUserCvsTool(this.cvService, authUserId),
      ];

      const prompt = ChatPromptTemplate.fromMessages([
        ['system', SYSTEM_PROMPT_TEMPLATE],
        new MessagesPlaceholder('chat_history'),
        ['human', '{input}'],
        new MessagesPlaceholder('agent_scratchpad'),
      ]);

      const agent = createToolCallingAgent({
        llm,
        tools,
        prompt,
      });

      const agentExecutor = new AgentExecutor({
        agent,
        tools,
        verbose: process.env.NODE_ENV !== 'production',
        returnIntermediateSteps: true,
        callbacks: [new AgentLogger(CvWriterAgentService.name)],
        maxIterations: 5,
      });

      let inputMessage = invokeDto.userMessage;
      if (invokeDto.context?.jobDescription) {
        inputMessage = `Job Description: """${invokeDto.context.jobDescription}"""\n\nUser Request: ${invokeDto.userMessage}`;
      }
      if (invokeDto.context?.currentCvId) {
        inputMessage = `Current CV ID: ${invokeDto.context.currentCvId}\n${inputMessage}`;
      }

      let agentResult: AgentResult | null = null;
      let lastError: Error | null = null;

      for (let i = 0; i < MAX_RETRIES; i++) {
        try {
          this.logger.log(`Agent invocation attempt ${i + 1}/${MAX_RETRIES}`);
          agentResult = await agentExecutor.invoke({
            input: inputMessage,
            chat_history: chatHistory,
          });
          lastError = null; // Clear last error on success
          break; // Exit loop on success
        } catch (error) {
          lastError = error as Error;
          const errorMessage = getErrorMessage(
            error,
            'CV Writer Agent invocation failed',
          );
          this.logger.warn(
            `Attempt ${i + 1} failed with error: ${errorMessage}`,
          );

          // TODO: Fix. This isn't working.
          if (error instanceof ZodError) {
            const validationErrors = error.errors
              .map((e) => `- Path: ${e.path.join('.')}, Error: ${e.message}`)
              .join('\n');
            const correctionMessage = `The previous attempt failed due to a schema validation error. Please correct the output. Errors:\n${validationErrors}`;
            chatHistory.push(new AIMessage(correctionMessage));
          } else if (i < MAX_RETRIES - 1) {
            // For other errors, add a generic message to retry
            chatHistory.push(
              new AIMessage(
                'The previous attempt failed. Please review the context and try again.',
              ),
            );
          }
        }
      }

      if (lastError) {
        this.logger.error(
          `CV Writer Agent failed after ${MAX_RETRIES} attempts.`,
          lastError,
        );
        throw lastError; // Re-throw the last error if all retries fail
      }

      if (!agentResult) {
        throw new Error('Agent execution resulted in no output after retries.');
      }

      this.logger.debug(`Agent Result: ${JSON.stringify(agentResult)}`);

      const agentMessages: ChatMessageDto[] = [];
      if (agentResult.intermediateSteps) {
        for (const step of agentResult.intermediateSteps) {
          const action = step.action;
          const observation = step.observation;
          const toolCallMessage = await this.chatService.addMessage({
            auth0_user_id: authUserId,
            session_id: invokeDto.sessionId,
            role: 'TOOL_CALL',
            content: `Calling tool: ${action.tool}`,
            agent_type: 'CvWriterAgent',
            metadata: {
              tool_name: action.tool,
              tool_input: action.toolInput,
              log: action.log,
              tool_call_id: action.toolCallId,
            },
          });
          if (toolCallMessage.success) {
            agentMessages.push(toolCallMessage.data);
          }

          const toolResultMessage = await this.chatService.addMessage({
            auth0_user_id: authUserId,
            session_id: invokeDto.sessionId,
            role: 'TOOL_RESULT',
            content:
              typeof observation === 'string'
                ? observation
                : JSON.stringify(observation),
            agent_type: 'CvWriterAgent',
            metadata: {
              tool_name: action.tool,
              tool_output: observation,
              tool_call_id: action.toolCallId,
            },
          });
          if (toolResultMessage.success) {
            agentMessages.push(toolResultMessage.data);
          }

          if (
            (action.tool === 'create_cv_draft' ||
              action.tool === 'update_cv_draft') &&
            observation &&
            typeof observation === 'string'
          ) {
            try {
              // Define a type for the expected data to satisfy linter rules
              type CvToolOutput = { id: string };
              const cvData = JSON.parse(observation) as CvToolOutput;
              if (cvData && typeof cvData.id === 'string') {
                this.logger.debug(
                  `Detected CV update/creation. CV ID: ${cvData.id}. Preparing REDIRECT uiAction.`,
                );
                uiAction = {
                  type: 'REDIRECT',
                  payload: {
                    path: '/dashboard/my-cvs',
                    currentCvId: cvData.id,
                  },
                };
              }
            } catch (error) {
              this.logger.warn(
                `Could not parse tool result for ${action.tool} to find CV ID. Observation: ${observation}. Error: ${getErrorMessage(error)}`,
              );
            }
          }
        }
      }

      let agentResponseMessage = 'An unexpected error occurred.';
      let cvPreviewData: CvPreviewContentType | null = null;
      let responseStatus = 'ERROR'; // Default to error

      const currentAgentOutput = agentResult.output;

      if (typeof currentAgentOutput === 'string') {
        let jsonStringToParse = currentAgentOutput;
        const markdownFenceRegex = /^```(?:json)?\s*\n([\s\S]*?)\n```$/;
        const match = markdownFenceRegex.exec(jsonStringToParse.trim());
        if (match && match[1]) {
          jsonStringToParse = match[1];
        }

        try {
          const parsedOutput: unknown = JSON.parse(jsonStringToParse);
          const validationResult =
            CvPreviewContentSchema.safeParse(parsedOutput);
          if (validationResult.success) {
            cvPreviewData = validationResult.data;
            agentResponseMessage = 'CV content generated/updated successfully.';
            responseStatus = 'TASK_COMPLETED';
          } else {
            this.logger.warn(
              `LLM output was JSON string but failed schema validation: ${JSON.stringify(validationResult.error.issues)}. Cleaned Output: ${jsonStringToParse}. Original Output: ${currentAgentOutput}`,
            );
            agentResponseMessage =
              'The AI generated an invalid CV structure (from string). Please try rephrasing your request or try again.';
            responseStatus = 'ERROR_INVALID_STRUCTURE';
          }
        } catch (e: unknown) {
          agentResponseMessage = currentAgentOutput;
          responseStatus = 'AWAITING_USER_INPUT';
          this.logger.debug(
            `CV Writer Agent output was a direct string (not JSON): ${currentAgentOutput}. JSON.parse error on cleaned string ('${jsonStringToParse}'): ${e instanceof Error ? e.message : String(e)}`,
          );
        }
      } else if (currentAgentOutput && typeof currentAgentOutput === 'object') {
        const validationResult =
          CvPreviewContentSchema.safeParse(currentAgentOutput);
        if (validationResult.success) {
          cvPreviewData = validationResult.data;
          agentResponseMessage =
            'CV content processed successfully (from object).';
          responseStatus = 'TASK_COMPLETED';
        } else {
          this.logger.warn(
            `LLM output was object but failed schema validation: ${JSON.stringify(validationResult.error.issues)}. Output: ${JSON.stringify(currentAgentOutput)}`,
          );
          agentResponseMessage =
            'The AI generated an invalid CV structure (from object). Please try rephrasing your request or try again.';
          responseStatus = 'ERROR_INVALID_STRUCTURE';
        }
      } else if (
        currentAgentOutput === null ||
        currentAgentOutput === undefined
      ) {
        this.logger.warn('CV Writer Agent LLM output was null or undefined.');
      }

      const finalAgentMessage = await this.chatService.addMessage({
        auth0_user_id: authUserId,
        session_id: invokeDto.sessionId,
        role: 'AGENT',
        content: agentResponseMessage,
        agent_type: 'CvWriterAgent',
        metadata: { final_output_from_llm: agentResult.output },
      });
      if (finalAgentMessage.success) {
        agentMessages.push(finalAgentMessage.data);
      }

      return {
        sessionId: invokeDto.sessionId,
        agentMessages: agentMessages,
        status: responseStatus,
        suggestionData: cvPreviewData,
        activeAgent: 'CVWriterAgent',
        uiAction: uiAction,
      };
    } catch (error) {
      const contextMessage = `Error in CvWriterAgentService.invoke for user ${authUserId}, session ${invokeDto.sessionId}`;
      const errorMessage = getErrorMessage(error, contextMessage);
      const errorStack = error instanceof Error ? error.stack : undefined;

      this.logger.error(errorMessage, errorStack);
      const errorAgentMessage = await this.chatService.addMessage({
        auth0_user_id: authUserId,
        session_id: invokeDto.sessionId,
        role: ChatRole.ERROR,
        content:
          'An internal error occurred with the CV Writer Agent. Please try again later.',
        agent_type: 'CvWriterAgent',
      });

      return {
        sessionId: invokeDto.sessionId,
        agentMessages: errorAgentMessage.success
          ? [errorAgentMessage.data]
          : [],
        status: 'ERROR',
        activeAgent: 'CVWriterAgent',
      };
    }
  }
}
