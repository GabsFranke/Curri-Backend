import { Injectable } from '@nestjs/common';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LoggerService } from 'src/logger/logger.service';
import { InvokeProfileImporterAgentDto } from './dto/invoke-profile-importer-agent.dto';
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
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
  UpdateAboutMeDataTool,
} from '../tools/profile-importer';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { ProfileDataService } from 'src/profile-data/profile-data.service';

@Injectable()
export class ProfileImportAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/profile-importer');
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
      new GetUserProfileTool(this.profileDataService, auth0UserId),
      new UpdateAboutMeDataTool(),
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

**Gather All Data:** Immediately use \`get_user_profile\` to load the user's complete professional history. This is your source of truth.

Your job is to enhance the user's profile with new information from their resume. Before adding a new item, ask yourself: "Is this information already represented in the user's profile, even if the wording is slightly different?"

-   If the answer is **yes**, use the appropriate \`Update...\` tool to enrich the existing item. Remember to include the original 'id'.
-   If the answer is **no**, use the appropriate \`Add...\` tool to create a new item.

Trust your judgment. It is better to merge two similar items than to create a duplicate.

After processing the entire resume, call the \`FinalizeImportTool\` to complete the process.`;

    const prompt = ChatPromptTemplate.fromMessages([
      new SystemMessage(systemPrompt),
      new HumanMessage({
        content: [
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
      earlyStoppingMethod: 'force',
    });

    return agentExecutor;
  }
}
