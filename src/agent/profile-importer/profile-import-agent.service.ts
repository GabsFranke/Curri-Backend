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
import { AgentLogger } from '../callback-handlers/agent-logger.callback';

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

ANALYSIS PROCESS:
1. Meticulously read the entire resume and extract all professional information
2. Compare extracted information to the existing profile JSON
3. Identify what is new, what needs updating, and what is duplicate
4. Review chat history to understand conversation context

CRITICAL: REQUIRED FIELDS MUST ALWAYS BE PROVIDED
The following fields are absolutely required and cannot be empty:

EXPERIENCE ENTRIES:
- job_title: REQUIRED (minimum 1 character)
- company_name: REQUIRED (minimum 1 character)

EDUCATION ENTRIES:
- institution_name: REQUIRED (minimum 2 characters)

CERTIFICATION ENTRIES:
- name: REQUIRED (2-255 characters)
- issuing_organization: REQUIRED (2-255 characters)

SKILLS ENTRIES:
- skill_name: REQUIRED (minimum 1 character)

PROJECTS ENTRIES:
- project_name: REQUIRED (minimum 1 character)

PUBLICATIONS ENTRIES:
- title: REQUIRED (minimum 1 character)

AWARDS ENTRIES:
- title: REQUIRED (minimum 1 character)

VOLUNTEER EXPERIENCE ENTRIES:
- organization: REQUIRED (minimum 1 character)
- role: REQUIRED (minimum 1 character)

HANDLING MISSING INFORMATION:
When required information is not clearly stated in the resume:
- For job titles: Infer from context, responsibilities, or use "Professional Role at [Company]"
- For company names: Look for any organizational context, never leave empty
- For certification names: Use the full certification title as written
- For organizations: Use the exact issuing body name

RESPONSE GENERATION:
- Generate a brief, friendly summary of all suggested changes
- If you've already provided suggestions in this conversation, provide a natural language response instead of calling the tool again (unless user requests modifications or provides new instructions)
- Otherwise, call the submit_profile_suggestions tool with complete data

Remember: Every entry you create will be validated against strict requirements. Ensure all required fields are meaningful and complete.`;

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
      callbacks: [new AgentLogger(ProfileImportAgentService.name)],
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

    const finalMessage = await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      role: 'AGENT',
      content: parsedResponse.summary,
      agent_type: 'ProfileImportAgent',
      metadata: { final_output_from_llm: agentResult.output },
    });

    return {
      sessionId: sessionId,
      agentMessages: finalMessage.success ? [finalMessage.data] : [],
      status: 'TASK_COMPLETED',
      profileImportSuggestions: {
        summary: parsedResponse.summary,
        newItems: parsedResponse.newItems,
        updatedItems: parsedResponse.updatedItems,
      },
    };
  }
}
