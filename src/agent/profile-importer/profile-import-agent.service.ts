import { Injectable, Logger } from '@nestjs/common';
import { AgentResponseDto } from 'src/profile-data/dto';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import {
  HumanMessage,
  SystemMessage,
  BaseMessage,
  AIMessage,
} from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import {
  ProfileImportType,
  profileImportSchema,
} from '../schemas/profile-import.schema';
import { ZodError } from 'zod';
import { ChatService } from 'src/chat/chat.service';
import { AgentLogger } from '../callback-handlers/agent-logger.callback';
import { ChatMessageDto } from 'src/chat/dto/chat-message.dto';
import { getErrorMessage } from 'src/common/utils/error.utils';
import { SubmitExperienceDataTool } from '../tools/profile-importer/submit-experience-data.tool';
import { SubmitEducationDataTool } from '../tools/profile-importer/submit-education-data.tool';
import { SubmitSkillsDataTool } from '../tools/profile-importer/submit-skills-data.tool';
import { SubmitCertificationsDataTool } from '../tools/profile-importer/submit-certifications-data.tool';
import { SubmitProjectsDataTool } from '../tools/profile-importer/submit-projects-data.tool';
import { SubmitPublicationsDataTool } from '../tools/profile-importer/submit-publications-data.tool';
import { SubmitAwardsDataTool } from '../tools/profile-importer/submit-awards-data.tool';
import { SubmitVolunteerExperienceDataTool } from '../tools/profile-importer/submit-volunteer-experience-data.tool';
import { FinalizeImportTool } from '../tools/profile-importer/finalize-import.tool';

const MAX_RETRIES = 3;

interface AgentAction {
  tool: string;
  toolInput: Record<string, unknown>;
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

@Injectable()
export class ProfileImportAgentService {
  private readonly logger = new Logger(ProfileImportAgentService.name);

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly chatService: ChatService,
  ) {
    this.logger.log('ProfileImportAgentService initialized');
  }

  async invoke(
    auth0UserId: string,
    invokeDto: InvokeProfileImporterAgentDto,
    file: Express.Multer.File,
  ): Promise<AgentResponseDto> {
    const { sessionId, userMessage, selectedModelGroup } = invokeDto;
    this.logger.log(
      `Invoking ProfileImportAgent for user ${auth0UserId} with session ${sessionId}`,
    );

    if (!sessionId) {
      this.logger.error('No session ID provided for profile import.');
      throw new Error('Session ID is required for profile import.');
    }

    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      role: 'USER',
      content: userMessage || 'User initiated profile import with a PDF.',
      agent_type: 'UserInteractionToProfileImportAgent',
    });

    const getUserProfileTool = new GetUserProfileTool(
      this.profileDataService,
      auth0UserId,
    );
    const userProfileJson = (await getUserProfileTool.call({})) as string;

    const llm = this.llmProxyService.getChatModel(selectedModelGroup);
    const tools = [
      SubmitExperienceDataTool,
      SubmitEducationDataTool,
      SubmitSkillsDataTool,
      SubmitCertificationsDataTool,
      SubmitProjectsDataTool,
      SubmitPublicationsDataTool,
      SubmitAwardsDataTool,
      SubmitVolunteerExperienceDataTool,
      FinalizeImportTool,
    ];

    const systemPrompt = `You are a "Data Import Specialist" agent. Your sole purpose is to extract structured data from a user's resume and submit it using a specific set of tools. You MUST NOT respond directly to the user. Your only output should be tool calls.

WORKFLOW:
1.  **Analyze**: Meticulously read the resume and compare it against the user's existing profile data.
2.  **Extract & Submit**: For EACH section of the profile (Experience, Education, Skills, etc.) that has new or updated information, you MUST call the corresponding tool to submit the data for that section.
    -   Example: If you find two new jobs, call \`SubmitExperienceDataTool\` with an array of those two job objects.
    -   Example: If you find ten new skills, call \`SubmitSkillsDataTool\` with an array of those ten skill objects.
3.  **Handle Failures**: If a tool call fails due to a validation error, the error message will be provided to you. You MUST correct the data based on the error and try calling the tool again.
4.  **Finalize**: After you have successfully called all the necessary data submission tools, you MUST call the \`FinalizeImportTool\`. After this tool is called, your task is complete. You MUST then provide a final, natural-language summary of the changes as your answer. Do not call any more tools.

CRITICAL RULES:
-   You MUST first compare the data from the resume with the user's existing profile data. Do NOT submit any data that is already present and identical in the user's profile. Only call a tool if you find new information or changes to existing information.
-   You MUST call the specific tool for each piece of data. Do not try to group different data types.
-   You MUST preserve the existing 'id' when submitting an update.
-   If the resume is empty or contains no relevant information, call \`FinalizeImportTool\` with a summary indicating that no data was found.

HANDLING UPDATES:
When you find an item in the resume that corresponds to an existing item in the user's profile (it will have an 'id'), your goal is to ENRICH the existing data, not replace it.
-   **NEVER** remove or overwrite existing data with an empty or null value if the resume is simply missing that piece of information.
-   **ALWAYS** preserve the existing 'id' when submitting an update.
-   **Example 1: Updating a Description.** The user's profile has an experience entry with an 'id' and a 'job_title' but no 'description'. The resume provides a detailed description for that same job. You should call \`SubmitExperienceDataTool\` with the original 'id', 'job_title', and the NEW 'description' from the resume.
-   **Example 2: Updating a Date.** The user's profile has a project with an 'id' and a 'description', but the 'end_date' is null. The resume indicates the project is now finished and provides an end date. You should call \`SubmitProjectsDataTool\` with the original 'id', 'description', and the NEW 'end_date'.`;

    const prompt = ChatPromptTemplate.fromMessages([
      new SystemMessage(systemPrompt),
      new MessagesPlaceholder('chat_history'),
      new HumanMessage({
        content: [
          {
            type: 'text',
            text: `Here is the user's existing profile data: ${userProfileJson}`,
          },
          {
            type: 'text',
            text: 'Please analyze this resume and import the data.',
          },
          {
            type: 'media',
            mimeType: file.mimetype,
            data: file.buffer.toString('base64'),
          },
        ],
      }),
      new MessagesPlaceholder('agent_scratchpad'),
    ]);

    const agent = createToolCallingAgent({ llm, tools, prompt });
    const agentExecutor = new AgentExecutor({
      agent,
      tools,
      verbose: process.env.NODE_ENV !== 'production',
      returnIntermediateSteps: true,
      callbacks: [new AgentLogger(ProfileImportAgentService.name)],
      maxIterations: 10,
    });

    const historyResult = await this.chatService.getFormattedHistoryForAgent(
      auth0UserId,
      sessionId,
      20,
    );
    if (!historyResult.success) throw historyResult.error;
    const langchainChatHistory: BaseMessage[] = historyResult.data;

    const agentMessages: ChatMessageDto[] = [];
    let agentResult: AgentResult | null = null;
    let lastError: Error | null = null;

    for (let i = 0; i < MAX_RETRIES; i++) {
      try {
        this.logger.log(`Agent invocation attempt ${i + 1}/${MAX_RETRIES}`);
        agentResult = await agentExecutor.invoke({
          chat_history: langchainChatHistory,
        });
        lastError = null;
        break;
      } catch (error) {
        lastError = error as Error;
        const errorMessage = getErrorMessage(error, 'Agent invocation failed');
        this.logger.warn(`Attempt ${i + 1} failed with error: ${errorMessage}`);

        if (error instanceof ZodError) {
          const validationErrors = error.errors
            .map((e) => `- Path: ${e.path.join('.')}, Error: ${e.message}`)
            .join('\n');
          const correctionMessage = `The previous attempt failed due to a schema validation error. Please correct the output. Errors:\n${validationErrors}`;
          this.logger.warn(`${correctionMessage}`);
          langchainChatHistory.push(new AIMessage(correctionMessage));
        } else if (i < MAX_RETRIES - 1) {
          const correctionMessage = `The previous attempt failed with an unexpected error: ${errorMessage}.

CRITICAL REMINDER: Your task is to respond with a valid JSON object to call one of the available tools. Do not respond with conversational text. Please review the available tools and the required data structure, then try again.`;
          this.logger.warn(`${correctionMessage}`);
          langchainChatHistory.push(new AIMessage(correctionMessage));
        }
      }
    }

    if (lastError) {
      this.logger.error(
        `Agent failed after ${MAX_RETRIES} attempts.`,
        lastError,
      );
      await this.chatService.addMessage({
        auth0_user_id: auth0UserId,
        session_id: sessionId,
        role: 'AGENT',
        content:
          'I encountered an unexpected issue while trying to import your profile. Please try again later.',
        agent_type: 'ProfileImportAgent',
      });
      return {
        sessionId: sessionId,
        agentMessages: agentMessages, // Return the partial history
        status: 'TASK_FAILED',
        uiAction: {
          type: 'SHOW_SNACKBAR',
          payload: {
            message: 'Failed to import profile data after multiple attempts.',
            color: 'error',
          },
        },
      };
    }

    if (!agentResult || !agentResult.intermediateSteps) {
      throw new Error('Agent execution resulted in no output after retries.');
    }

    // Accumulate data and differentiate between new and updated items
    const initialProfile = profileImportSchema.parse(
      JSON.parse(userProfileJson),
    );
    const existingIds = new Set<string>();
    for (const section of Object.values(initialProfile)) {
      if (Array.isArray(section)) {
        for (const item of section) {
          if (item && typeof item === 'object' && 'id' in item && item.id) {
            existingIds.add(String(item.id));
          }
        }
      }
    }

    const newItems: ProfileImportType = {};
    const updatedItems: ProfileImportType = {};
    let finalSummary =
      'Profile import complete. The data has been added to your profile.';
    let isFinalized = false;

    for (const step of agentResult.intermediateSteps) {
      const { action, observation } = step;
      const { tool, toolInput, toolCallId, log } = action;

      // Persist TOOL_CALL message
      const toolCallMessage = await this.chatService.addMessage({
        auth0_user_id: auth0UserId,
        session_id: sessionId,
        role: 'TOOL_CALL',
        content: `Calling tool: ${tool}`,
        agent_type: 'ProfileImportAgent',
        metadata: {
          tool_name: tool,
          tool_input: toolInput,
          log: log,
          tool_call_id: toolCallId,
        },
      });
      if (toolCallMessage.success) {
        agentMessages.push(toolCallMessage.data);
      }

      // Persist TOOL_RESULT message
      const toolResultMessage = await this.chatService.addMessage({
        auth0_user_id: auth0UserId,
        session_id: sessionId,
        role: 'TOOL_RESULT',
        content:
          typeof observation === 'string'
            ? observation
            : JSON.stringify(observation),
        agent_type: 'ProfileImportAgent',
        metadata: {
          tool_name: tool,
          tool_output: observation,
          tool_call_id: toolCallId,
        },
      });
      if (toolResultMessage.success) {
        agentMessages.push(toolResultMessage.data);
      }

      if (tool === 'FinalizeImportTool') {
        finalSummary = (toolInput.summary as string) || finalSummary;
        isFinalized = true;
        continue;
      }

      // The tool input is an object like { experience: [...] }
      // We need to get the key (e.g., 'experience') and the array of items
      const sectionKey = Object.keys(toolInput)[0] as keyof ProfileImportType;
      const items = toolInput[sectionKey] as { id?: string }[] | undefined;

      const isKeyOfProfileImport = (
        key: string,
      ): key is keyof ProfileImportType => {
        return key in profileImportSchema.shape;
      };

      if (isKeyOfProfileImport(sectionKey) && Array.isArray(items)) {
        const newItemsRecord = newItems as Record<
          string,
          unknown[] | null | undefined
        >;
        const updatedItemsRecord = updatedItems as Record<
          string,
          unknown[] | null | undefined
        >;

        if (!newItemsRecord[sectionKey]) {
          newItemsRecord[sectionKey] = [];
        }
        if (!updatedItemsRecord[sectionKey]) {
          updatedItemsRecord[sectionKey] = [];
        }

        for (const item of items) {
          if (item.id && existingIds.has(item.id)) {
            updatedItemsRecord[sectionKey]?.push(item);
          } else {
            newItemsRecord[sectionKey]?.push(item);
          }
        }
      }
      // Note: Logic for non-array sections like 'aboutMe' could be added here if needed.
    }

    if (!isFinalized) {
      this.logger.warn('Agent finished without calling FinalizeImportTool.');
    }

    // Persist the final agent message
    const finalMessage = await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      role: 'AGENT',
      content: finalSummary,
      agent_type: 'ProfileImportAgent',
      metadata: { final_output_from_llm: agentResult.output },
    });
    if (finalMessage.success) agentMessages.push(finalMessage.data);

    return {
      sessionId: sessionId,
      agentMessages: agentMessages,
      status: 'TASK_COMPLETED',
      uiAction: {
        type: 'UPDATE_STATE',
        payload: {
          profileImportData: {
            summary: finalSummary,
            newItems: newItems,
            updatedItems: updatedItems,
          },
        },
      },
    };
  }
}
