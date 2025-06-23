import { Injectable, Logger } from '@nestjs/common';
import { AgentResponseDto } from 'src/profile-data/dto';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { SubmitProfileSuggestionsTool } from '../tools/submit_profile_suggestions_tool';
import { agentOutputSchema } from '../schemas/suggestions.schema';
import { z } from 'zod';

type AgentOutput = z.infer<typeof agentOutputSchema>;

@Injectable()
export class ProfileImportAgentService {
  private readonly logger = new Logger(ProfileImportAgentService.name);

  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
  ) {
    this.logger.log('ProfileImportAgentService initialized');
  }

  async invoke(
    auth0UserId: string,
    invokeDto: InvokeProfileImporterAgentDto,
    file: Express.Multer.File,
  ): Promise<AgentResponseDto> {
    this.logger.log(`Invoking ProfileImportAgent for user ${auth0UserId}`);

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
- If the resume has fewer items than the existing profile, only suggest changes for the items present in the resume.
- After identifying all changes, generate a brief, friendly, natural language summary of the suggestions.
- Finally, and most importantly, you MUST call the \`submit_profile_suggestions\` tool with the complete summary, all new items, and all updated items.
- Your response MUST be a call to the 'submit_profile_suggestions' tool. Do not provide any other conversational text or pleasantries. Your only valid action is to call the tool.`;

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

    // 3. Invoke the agent
    const agentResult = await agentExecutor.invoke({
      input: '', // Input is constructed in the prompt messages
      chat_history: [],
    });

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

    return {
      sessionId: invokeDto.sessionId ?? 'mock-session-id',
      agentMessages: [
        {
          type: 'text',
          content: parsedResponse.summary,
        },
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
