import { Injectable, Logger } from '@nestjs/common';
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
import { ChatService } from 'src/chat/chat.service';
import { SubmitExperienceDataTool } from '../tools/profile-importer/submit-experience-data.tool';
import { SubmitEducationDataTool } from '../tools/profile-importer/submit-education-data.tool';
import { SubmitSkillsDataTool } from '../tools/profile-importer/submit-skills-data.tool';
import { SubmitCertificationsDataTool } from '../tools/profile-importer/submit-certifications-data.tool';
import { SubmitProjectsDataTool } from '../tools/profile-importer/submit-projects-data.tool';
import { SubmitPublicationsDataTool } from '../tools/profile-importer/submit-publications-data.tool';
import { SubmitAwardsDataTool } from '../tools/profile-importer/submit-awards-data.tool';
import { SubmitVolunteerExperienceDataTool } from '../tools/profile-importer/submit-volunteer-experience-data.tool';
import { FinalizeImportTool } from '../tools/profile-importer/finalize-import.tool';
import { Runnable } from '@langchain/core/runnables';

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

  createGraph(
    auth0UserId: string,
    invokeDto: InvokeProfileImporterAgentDto,
    file: Express.Multer.File,
  ): Runnable {
    const { selected_model_group } = invokeDto;
    const llm = this.llmProxyService.getChatModel(
      selected_model_group,
      undefined,
      {
        streaming: true,
      },
    );
    const tools = [
      new SubmitExperienceDataTool(),
      new SubmitEducationDataTool(),
      new SubmitSkillsDataTool(),
      new SubmitCertificationsDataTool(),
      new SubmitProjectsDataTool(),
      new SubmitPublicationsDataTool(),
      new SubmitAwardsDataTool(),
      new SubmitVolunteerExperienceDataTool(),
      new FinalizeImportTool(),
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

    const getUserProfileTool = new GetUserProfileTool(
      this.profileDataService,
      auth0UserId,
    );

    const prompt = ChatPromptTemplate.fromMessages([
      new SystemMessage(systemPrompt),
      new MessagesPlaceholder('chat_history'),
      new HumanMessage({
        content: [
          {
            type: 'text',
            text: `Here is the user's existing profile data: ${JSON.stringify(
              getUserProfileTool.call({}),
            )}`,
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
    });

    return agentExecutor;
  }
}
