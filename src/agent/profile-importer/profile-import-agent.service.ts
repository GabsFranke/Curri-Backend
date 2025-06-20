import 'multer';
import { Injectable, Logger } from '@nestjs/common';
import { HumanMessage } from '@langchain/core/messages';
import { v4 as uuidv4 } from 'uuid';
import { ChatService } from '../../chat/chat.service';
import { ChatRole } from '@prisma/client';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import { AgentResponseDto } from '../../profile-data/dto/agent-response.dto';
import { UserProfileDataForImportDto } from './dto/user-profile-data-for-import.dto';
import { userProfileForImportJsonSchema } from './schemas/user-profile-for-import.schema';

@Injectable()
export class ProfileImportAgentService {
  private readonly logger = new Logger(ProfileImportAgentService.name);

  constructor(
    private readonly chatService: ChatService,
    private readonly llmProxyService: LlmProxyService,
  ) {}

  async invoke(
    invokeDto: InvokeProfileImporterAgentDto,
    auth0UserId: string,
    file: Express.Multer.File,
  ): Promise<AgentResponseDto> {
    const { sessionId: existingSessionId, userMessage } = invokeDto;
    const sessionId = existingSessionId || uuidv4();

    const fileInfo = `File: ${file.originalname} (${(file.size / 1024).toFixed(
      2,
    )} KB)`;
    const messageToSave = userMessage
      ? `${userMessage}\n\n${fileInfo}`
      : fileInfo;

    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      agent_type: 'profile-importer',
      role: ChatRole.USER,
      content: messageToSave,
    });

    const llm = this.llmProxyService.getChatModel(invokeDto.selectedModelGroup);

    const pdfBase64String = file.buffer.toString('base64');

    const schemaAsJsonString = JSON.stringify(
      userProfileForImportJsonSchema,
      null,
      2,
    );
    const textualPrompt = `You are an expert assistant specializing in parsing resumes (CVs). Your task is to extract structured information from the provided PDF document and format it as a JSON object. The JSON object must strictly adhere to the following JSON schema:

      \`\`\`json
      ${schemaAsJsonString}
      \`\`\`

      Please analyze the document carefully and extract the data into the specified JSON format.
      For all date fields as described in the schema, ALWAYS convert to ISO 8601 format (YYYY-MM-DD). Examples:
      - "mayo de 2023" → "2023-05-01"
      - "Spring 2023" → "2023-03-01"
      - "2023" → "2023-01-01"
      Never return dates in any other format. If you cannot determine the exact day, use the 1st of the month.`;

    const messages = [
      new HumanMessage({
        content: [
          { type: 'text', text: textualPrompt },
          {
            type: 'image_url',
            image_url: `data:application/pdf;base64,${pdfBase64String}`,
          },
        ],
      }),
    ];

    const llmResponse = await llm.invoke(messages);
    let profileSuggestionData: UserProfileDataForImportDto | undefined =
      undefined;

    if (typeof llmResponse.content === 'string') {
      let jsonString = llmResponse.content;

      // Proactively strip markdown fences if they exist
      const jsonMatch = jsonString.match(/```json\n([\s\S]*?)\n```/);
      if (jsonMatch && jsonMatch[1]) {
        jsonString = jsonMatch[1];
      }

      try {
        profileSuggestionData = JSON.parse(
          jsonString,
        ) as UserProfileDataForImportDto;
      } catch (parseError) {
        this.logger.error(
          'Failed to parse LLM response content into JSON.',
          parseError,
        );
        this.logger.debug(`Raw LLM response: ${llmResponse.content}`);
      }
    } else {
      this.logger.warn(
        'LLM response content was not a string.',
        llmResponse.content,
      );
    }

    const agentResponseMessage =
      'Profile data extracted. Please review the suggestions.';
    await this.chatService.addMessage({
      auth0_user_id: auth0UserId,
      session_id: sessionId,
      agent_type: 'profile-importer',
      role: ChatRole.AGENT,
      content: agentResponseMessage,
      metadata: { profileSuggestionData },
    });

    const agentMessages = [
      { type: 'assistant', content: agentResponseMessage },
    ];

    return {
      sessionId,
      agentMessages,
      status: 'AWAITING_USER_INPUT',
      profileSuggestionData,
    };
  }
}
