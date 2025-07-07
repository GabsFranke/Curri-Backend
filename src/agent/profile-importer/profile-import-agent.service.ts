import { Injectable, Logger } from '@nestjs/common';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { ChatService } from 'src/chat/chat.service';
import { Runnable } from '@langchain/core/runnables';
import {
  AddNewExperienceDataTool,
  UpdateExperienceDataTool,
  AddNewEducationDataTool,
  UpdateEducationDataTool,
  AddNewSkillsDataTool,
  UpdateSkillsDataTool,
  AddNewCertificationsDataTool,
  UpdateCertificationsDataTool,
  AddNewProjectsDataTool,
  UpdateProjectsDataTool,
  AddNewPublicationsDataTool,
  UpdatePublicationsDataTool,
  AddNewAwardsDataTool,
  UpdateAwardsDataTool,
  AddNewVolunteerExperienceDataTool,
  UpdateVolunteerExperienceDataTool,
  FinalizeImportTool,
} from '../tools/profile-importer';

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

  async createGraph(
    auth0UserId: string,
    invokeDto: InvokeProfileImporterAgentDto,
    file: Express.Multer.File,
  ): Promise<Runnable> {
    const { selected_model_group } = invokeDto;
    const llm = this.llmProxyService.getChatModel(
      selected_model_group,
      undefined,
      {
        streaming: true,
      },
    );
    const tools = [
      new AddNewExperienceDataTool(),
      new UpdateExperienceDataTool(),
      new AddNewEducationDataTool(),
      new UpdateEducationDataTool(),
      new AddNewSkillsDataTool(),
      new UpdateSkillsDataTool(),
      new AddNewCertificationsDataTool(),
      new UpdateCertificationsDataTool(),
      new AddNewProjectsDataTool(),
      new UpdateProjectsDataTool(),
      new AddNewPublicationsDataTool(),
      new UpdatePublicationsDataTool(),
      new AddNewAwardsDataTool(),
      new UpdateAwardsDataTool(),
      new AddNewVolunteerExperienceDataTool(),
      new UpdateVolunteerExperienceDataTool(),
      new FinalizeImportTool(),
    ];

    const systemPrompt = `You are a "Data Import Specialist" agent. Your sole purpose is to intelligently merge a user's resume with their existing profile.

**The Golden Rule: Enrich, Don't Duplicate.**

Your job is to enhance the user's profile with new information from their resume. Before adding a new item, ask yourself: "Is this information already represented in the user's profile, even if the wording is slightly different?"

-   If the answer is **yes**, use the appropriate \`Update...\` tool to enrich the existing item. Remember to include the original 'id'.
-   If the answer is **no**, use the appropriate \`Add...\` tool to create a new item.

Trust your judgment. It is better to merge two similar items than to create a duplicate.

After processing the entire resume, call the \`FinalizeImportTool\` to complete the process.`;

    const userProfileData =
      await this.profileDataService.getFullUserProfile(auth0UserId);

    this.logger.debug(`getFullUserProfile: ${JSON.stringify(userProfileData)}`);

    const prompt = ChatPromptTemplate.fromMessages([
      new SystemMessage(systemPrompt),
      new MessagesPlaceholder('chat_history'),
      new HumanMessage({
        content: [
          {
            type: 'text',
            text: `Here is the user's existing profile data: ${JSON.stringify(
              userProfileData,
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
