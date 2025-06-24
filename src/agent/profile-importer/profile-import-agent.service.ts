import { Injectable, Logger } from '@nestjs/common';
import { AgentResponseDto, AgentMessageOutput } from 'src/profile-data/dto';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import {
  HumanMessage,
  SystemMessage,
  BaseMessage,
} from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { SubmitProfileSuggestionsTool } from '../tools/submit_profile_suggestions_tool';
import { agentOutputSchema } from '../schemas/suggestions.schema';
import { z } from 'zod';
import { ChatService } from 'src/chat/chat.service';

type AgentOutput = z.infer<typeof agentOutputSchema>;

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
    this.logger.log(
      `Invoking ProfileImportAgent for user ${auth0UserId} with session ${invokeDto.sessionId}`,
    );

    const sessionId = invokeDto.sessionId;
    if (!sessionId) {
      // This case should ideally not happen if the frontend is correctly implemented
      this.logger.error(
        'No session ID provided by the client for profile import.',
      );
      throw new Error('Session ID is required for profile import.');
    }

    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      role: 'USER',
      content:
        invokeDto.userMessage || 'User initiated profile import with a PDF.',
      agent_type: 'UserInteractionToProfileImportAgent',
    });

    // 1. Get user profile
    const getUserProfileTool = new GetUserProfileTool(
      this.profileDataService,
      auth0UserId,
    );
    const userProfileJson = (await getUserProfileTool.call({})) as string;

    // 2. Initialize agent components
    const llm = this.llmProxyService.getChatModel(invokeDto.selectedModelGroup);
    const tools = [new SubmitProfileSuggestionsTool()];

    const systemPrompt = `You are an expert HR assistant and career profile specialist. Your task is to analyze the provided resume, compare its contents to the user's existing profile JSON, and generate a structured list of suggested additions and updates.

- First, meticulously read the entire resume. Extract all professional information, including experience, education, skills, projects, and any other relevant sections.
- Next, compare the extracted information to the data in the provided profile JSON. Determine if an item is new, an update to an existing one, or a duplicate. For updates, merge the information from both sources to create the most complete entry.
- Review the chat history to understand the context of the conversation. If you have already provided suggestions, do not provide them again unless the user asks for a modification.
- After identifying all changes, generate a brief, friendly, natural language summary of the changes.
- For each new or updated item, you MUST provide all the required fields as defined in the tool's schema. For example, every work experience entry must include a 'job_title' and a 'company_name'.
- If a field is not required and you don't have information for it, omit it from the output. Do not use placeholders like 'N/A' or empty strings.
- If you have already called the 'submit_profile_suggestions' tool and the results are in the history, formulate a final, natural language response to the user instead of calling the tool again, unless the user provides new instructions.
- If the user provides new instructions (e.g., "you missed my certification"), re-evaluate and call the tool again if necessary.
- Otherwise, you MUST call the \`submit_profile_suggestions\` tool with the complete summary, all new items, and all updated items.`;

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
            text: 'Please analyze this resume and provide your suggestions.',
          },
          {
            type: 'image_url',
            image_url: {
              url: `data:${file.mimetype};base64,${file.buffer.toString(
                'base64',
              )}`,
            },
          },
        ],
      }),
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

    const historyResult = await this.chatService.getFormattedHistoryForAgent(
      auth0UserId,
      sessionId,
      20,
    );
    if (!historyResult.success) {
      throw historyResult.error;
    }
    const chatHistory: BaseMessage[] = historyResult.data;

    // 3. Invoke the agent
    const agentResult: AgentResult = await agentExecutor.invoke({
      input: '', // Input is constructed in the prompt messages
      chat_history: chatHistory,
    });
    if (agentResult.intermediateSteps) {
      for (const step of agentResult.intermediateSteps) {
        const action = step.action;
        const observation = step.observation;
        await this.chatService.addMessage({
          auth0_user_id: auth0UserId,
          session_id: sessionId,
          role: 'TOOL_CALL',
          content: `Calling tool: ${action.tool}`,
          agent_type: 'ProfileImportAgent',
          metadata: {
            tool_name: action.tool,
            tool_input: action.toolInput,
            log: action.log,
            tool_call_id: action.toolCallId,
          },
        });
        await this.chatService.addMessage({
          auth0_user_id: auth0UserId,
          session_id: sessionId,
          role: 'TOOL_RESULT',
          content:
            typeof observation === 'string'
              ? observation
              : JSON.stringify(observation),
          agent_type: 'ProfileImportAgent',
          metadata: {
            tool_name: action.tool,
            tool_output: observation,
            tool_call_id: action.toolCallId,
          },
        });
      }
    }
    // 4. Parse the agent's response and format it
    let parsedResponse: AgentOutput;
    try {
      // The output from the tool call is a stringified JSON
      const intermediateSteps = agentResult.intermediateSteps;
      if (
        !Array.isArray(intermediateSteps) ||
        intermediateSteps.length === 0 ||
        typeof intermediateSteps[0].observation !== 'string'
      ) {
        this.logger.error(
          'Invalid agent response: intermediateSteps is not in the expected format.',
          intermediateSteps,
        );
        throw new Error('Invalid agent response');
      }
      const toolOutput = intermediateSteps[0].observation;
      parsedResponse = agentOutputSchema.parse(JSON.parse(toolOutput));
    } catch (error) {
      this.logger.error('Failed to parse agent response JSON', error);
      throw new Error('Failed to parse agent response');
    }

    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      role: 'AGENT',
      content: parsedResponse.summary,
      agent_type: 'ProfileImportAgent',
      metadata: { final_output_from_llm: agentResult.output },
    });

    return {
      sessionId: sessionId,
      agentMessages: [
        {
          type: 'text',
          content: parsedResponse.summary,
        } as AgentMessageOutput,
      ],
      status: 'TASK_COMPLETED',
      profileImportSuggestions: {
        summary: parsedResponse.summary,
        newItems: parsedResponse.newItems,
        updatedItems: parsedResponse.updatedItems,
      },
    };
  }
}
