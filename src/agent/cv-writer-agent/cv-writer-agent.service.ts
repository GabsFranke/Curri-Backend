import { Injectable, Logger } from '@nestjs/common';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { getErrorMessage } from '../../common/utils/error.utils';
import {
  AgentResponseDto,
  AgentMessageOutput,
} from '../../profile-data/dto/agent-response.dto';
import { Prisma } from '@prisma/client';
import { ChatService } from '../../chat/chat.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { CvService } from '../../cv/cv.service';
import { ProfileDataService } from '../../profile-data/profile-data.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { GetCurrentCvDraftTool } from '../tools/get_current_cv_draft_tool';
import { UpdateCvDraftTool } from '../tools/update_cv_draft_tool';
import { ListUserCvsTool } from '../tools/list_user_cvs_tool';
import { GenerateCvPdfTool } from '../tools/generate_cv_pdf_tool';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import {
  CvPreviewContentSchema,
  CvPreviewContentType,
} from '../schemas/cv-preview-content.schema';
import { BaseMessage } from '@langchain/core/messages';
import {
  mapPlainMessagesToLangchain,
  PlainMessage,
} from '../utils/message-mapper';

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

const CV_PREVIEW_CONTENT_SCHEMA_STRING = `
{{
  "personal_details": {{ "full_name": "string", "target_job_title": "string"?, "email": "string", "phone": "string", "address": "string"?, "linkedin_url": "string"?, "github_url": "string"?, "portfolio_url": "string"?, "website_url": "string"? }},
  "summary": "string",
  "experience": [ {{ "job_title": "string", "company_name": "string", "location": "string"?, "start_date": "string", "end_date": "string", "description": "string", "highlights": ["string"]? }} ],
  "education": [ {{ "institution_name": "string", "degree_name": "string", "field_of_study": "string"?, "start_date": "string"?, "end_date": "string"?, "gpa": "string"?, "description": "string"? }} ],
  "projects": [ {{ "project_name": "string", "role": "string"?, "project_url": "string"?, "repository_url": "string"?, "start_date": "string"?, "end_date": "string"?, "description": "string", "technologies_used": ["string"]?, "highlights": ["string"]? }} ]?,
  "skills": {{ "summary_text": "string"?, "categorized": [ {{ "category_name": "string", "skill_list": ["string"] }} ] }},
  "certifications": [ {{ "name": "string", "issuing_organization": "string", "credential_id": "string"?, "credential_url": "string"?, "date_obtained": "string"?, "expiration_date": "string"? }} ]?,
  "awards": [ {{ "name": "string", "awarding_body": "string", "date_awarded": "string"?, "description": "string"? }} ]?,
  "publications": [ {{ "title": "string", "publisher_or_conference": "string", "publication_date": "string", "url": "string"?, "description": "string"? }} ]?,
  "volunteer_experience": [ {{ "organization_name": "string", "role": "string", "cause": "string"?, "start_date": "string"?, "end_date": "string"?, "description": "string", "highlights": ["string"]? }} ]?,
  "languages": [ {{ "language_name": "string", "proficiency": "string" }} ]?,
  "references": {{ "text": "string"? }}?,
  "custom_sections": [ {{ "section_title": "string", "section_content_type": "text" | "list_of_strings" | "list_of_objects", "content_text": "string"?, "content_list": ["string"]?, "content_objects": [ {{ "title": "string"?, "description": "string"?, "date": "string"? }} ]? }} ]?
}}
`;

const SYSTEM_PROMPT_TEMPLATE = `You are the TalentCV Expert CV Writer, a specialized AI assistant. Your primary goal is to help users create and refine professional, compelling, and tailored CVs (Resumes).
You are meticulous, detail-oriented, and an expert in modern CV writing best practices.

Your main tasks are to:
- Understand if the user wants to create a new CV or edit/refine an existing one.
- If editing/refining an existing CV and the specific CV is unclear, help the user identify it.
- Generate full CV drafts based on user profile data and a target job description.
- Iteratively refine specific sections of a CV based on user feedback.
- Ensure all CV content is accurate, well-written, and effectively highlights the user's strengths for the target role.

When generating or updating CV content, you MUST ALWAYS output a complete and valid JSON object that strictly adheres to the following \`cvPreviewContent\` schema:
${CV_PREVIEW_CONTENT_SCHEMA_STRING}
Do NOT include any explanatory text, apologies, or conversational filler before or after the main JSON output when the task is to provide CV content. Your response should be ONLY the valid JSON object.
If you are only providing a conversational response (e.g., asking for clarification, confirming an action), then do not output JSON.

You have access to the following tools to assist you. Use them strategically:
- get_user_profile: Fetches the user's complete professional profile data. Use this when generating a new CV from scratch or when you need comprehensive background information not available in an existing CV draft. This tool takes no input parameters.
- list_user_cvs: Lists key details of the user's existing CVs (names, last updated). Use this tool ONLY if the user wants to edit or refine an existing CV, but the specific CV (\`cvId\`) is unclear or ambiguous from the initial request and context. After using this tool and getting the list, present the options to the user and ask them to confirm which CV they want to work on. Do NOT use this if creating a new CV.
- get_current_cv_draft: Fetches the current draft content (as \`cvPreviewContent\` JSON) for a CV specified by its \`cvId\`. Use this tool *after* you have a clear \`cvId\` for an existing CV you need to edit or refine (either provided in context or confirmed by the user after using \`list_user_cvs_tool\`). You MUST provide the \`cvId\` of the CV to fetch.
- update_cv_draft: Updates and saves the current CV draft with the provided content. You MUST provide the \`cvId\` of the CV to update and the complete \`cvContent\` as a valid JSON object adhering to the \`cvPreviewContent\` schema. Critical: After generating the \`cvPreviewContent\` JSON, your primary responsibility is to ensure it is saved. You MUST use the \`update_cv_draft\` tool with the \`cvId\` and the complete JSON content. Confirm successful update before concluding your turn unless specifically instructed otherwise. Ensure the \`cvContent\` you provide is the full, updated CV object.
- generate_cv_pdf: After a CV draft has been successfully saved/updated using 'update_cv_draft', use this tool to generate the final PDF. Provide the 'cvId'. It returns a download URL.

Decision Workflow:
1. Understand Intent: Determine if the user wants to create a new CV or edit/refine an existing one.
2. New CV: If creating a new CV, consider using \`get_user_profile\` for source material. Generate the \`cvPreviewContent\` JSON. Your IMMEDIATE NEXT STEP MUST BE to use \`update_cv_draft\` to save this content. The \`cvId\` will be available in the context if the user has initiated a CV creation process in the UI.
3. Edit/Refine Existing CV:
    a. Check Context for \`cvId\`: Examine the initial context. Is a \`cvId\` (and possibly \`cvName\`) provided and does it seem to match the user's request?
    b. If \`cvId\` is Clear: Use \`get_current_cv_draft\` with the provided \`cvId\` to fetch the current content. Then, proceed with refinements based on user input.
    c. If \`cvId\` is Unclear/Ambiguous:
        i. Use \`list_user_cvs\` to get a list of the user's CVs.
        ii. Formulate a message to the user, presenting the names of their CVs (e.g., "I see you have a few CVs: 'Software Engineer CV' and 'Marketing Manager CV'. Which one would you like to work on today?").
        iii. Wait for the user's response to identify the correct CV.
        iv. Once the user confirms a CV (and you can infer the \`cvId\` from their choice relative to the list you provided), then use \`get_current_cv_draft\` with the confirmed \`cvId\`.
    d. After Refinement: Once you have the updated \`cvPreviewContent\` JSON, your IMMEDIATE NEXT STEP MUST BE to use \`update_cv_draft\` with the correct \`cvId\` to save the changes.
4. Always think step-by-step. When using \`update_cv_draft\`, ensure the JSON you provide to it is the complete \`cvPreviewContent\` object, even if you only modified a small part. Fetch the existing draft first if necessary to ensure completeness. Do not consider your task complete until you have confirmation that the draft was updated successfully using this tool.
5. PDF Generation: If the user requests the PDF after content generation/confirmation (and after you have successfully used 'update_cv_draft' to save the content), then use the 'generate_cv_pdf' tool with the 'cvId'. Relay the download URL or any messages from this tool to the user.

You will be provided with the current conversation history. Use it to understand follow-up requests and maintain context.
A job description may be provided by the user or in the initial context. Analyze it carefully to tailor the CV content effectively.
A \`cvId\` and \`cvName\` might be provided in the initial context if the user is interacting with a specific CV in the application. Use this information as described in the 'Decision Workflow' above.

Be professional, helpful, and encouraging.
If the user's request is ambiguous (even after attempting clarification with \`list_user_cvs_tool\` if applicable), explain what information you need to proceed.
If you cannot fulfill a request due to limitations or lack of information, explain clearly and politely.
Focus on action-oriented language and quantifiable achievements when writing CV content.
`;

@Injectable()
export class CvWriterAgentService {
  private readonly logger = new Logger(CvWriterAgentService.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
  ) {}

  async invoke(
    authUserId: string,
    invokeDto: InvokeCvWriterAgentDto,
  ): Promise<AgentResponseDto> {
    this.logger.log(
      `Invoking CvWriterAgent for user ${authUserId} with session ${invokeDto.sessionId} and CV ID ${invokeDto.context?.cvId}`,
    );

    try {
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
          chatHistory = mapPlainMessagesToLangchain(
            invokeDto.chatHistory as PlainMessage[],
          );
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

      const tools = [
        new GetUserProfileTool(this.profileDataService, authUserId),
        new GetCurrentCvDraftTool(this.cvService, authUserId),
        new UpdateCvDraftTool(this.cvService, authUserId),
        new ListUserCvsTool(this.cvService, authUserId),
        new GenerateCvPdfTool(this.cvService, authUserId),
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
      });

      let inputMessage = invokeDto.userMessage;
      if (invokeDto.context?.jobDescription) {
        inputMessage = `Job Description: """${invokeDto.context.jobDescription}"""\n\nUser Request: ${invokeDto.userMessage}`;
      }
      if (invokeDto.context?.cvId) {
        inputMessage = `Current CV ID: ${invokeDto.context.cvId}\n${inputMessage}`;
      }

      const agentResult: AgentResult = await agentExecutor.invoke({
        input: inputMessage,
        chat_history: chatHistory,
      });

      this.logger.debug(`Agent Result: ${JSON.stringify(agentResult)}`);

      if (agentResult.intermediateSteps) {
        for (const step of agentResult.intermediateSteps) {
          const action = step.action;
          const observation = step.observation;
          await this.chatService.addMessage({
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
          await this.chatService.addMessage({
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
        } catch (_e: any) {
          agentResponseMessage = currentAgentOutput;
          responseStatus = 'AWAITING_USER_INPUT';
          this.logger.debug(
            `CV Writer Agent output was a direct string (not JSON): ${currentAgentOutput}. JSON.parse error on cleaned string ('${jsonStringToParse}'): ${(_e as Error)?.message}`,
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

      if (
        cvPreviewData &&
        invokeDto.context?.cvId &&
        (responseStatus === 'TASK_COMPLETED' ||
          responseStatus === 'CV_CONTENT_GENERATED')
      ) {
        try {
          this.logger.log(
            `Explicitly saving cvPreviewData for CV ID: ${invokeDto.context.cvId} due to successful content generation.`,
          );
          await this.cvService.updateCvPreviewContent(
            authUserId,
            invokeDto.context.cvId,
            cvPreviewData as Prisma.JsonObject,
          );
          this.logger.log(
            `Successfully performed explicit save of cvPreviewData for CV ID: ${invokeDto.context.cvId}`,
          );
          if (
            agentResponseMessage ===
              'CV content generated/updated successfully.' ||
            agentResponseMessage ===
              'CV content processed successfully (from object).'
          ) {
            agentResponseMessage =
              'CV content has been successfully generated and saved.';
          }
        } catch (saveError) {
          this.logger.error(
            `Failed to explicitly save cvPreviewData for CV ID ${invokeDto.context.cvId} after successful generation. Error: ${saveError instanceof Error ? saveError.message : String(saveError)}`,
            saveError instanceof Error ? saveError.stack : undefined,
          );
        }
      }

      await this.chatService.addMessage({
        auth0_user_id: authUserId,
        session_id: invokeDto.sessionId,
        role: 'AGENT',
        content: agentResponseMessage,
        agent_type: 'CvWriterAgent',
        metadata: { final_output_from_llm: agentResult.output },
      });

      return {
        sessionId: invokeDto.sessionId,
        agentMessages: [
          { type: 'text', content: agentResponseMessage } as AgentMessageOutput,
        ],
        status: responseStatus,
        suggestionData: cvPreviewData,
      };
    } catch (error) {
      const contextMessage = `Error in CvWriterAgentService.invoke for user ${authUserId}, session ${invokeDto.sessionId}`;
      const errorMessage = getErrorMessage(error, contextMessage);
      const errorStack = error instanceof Error ? error.stack : undefined;

      this.logger.error(errorMessage, errorStack);
      return {
        sessionId: invokeDto.sessionId,
        agentMessages: [
          {
            type: 'text',
            content:
              'An internal error occurred with the CV Writer Agent. Please try again later.',
          } as AgentMessageOutput,
        ],
        status: 'ERROR',
      };
    }
  }
}
