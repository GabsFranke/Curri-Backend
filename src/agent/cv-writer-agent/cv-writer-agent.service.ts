import { Injectable, Logger } from '@nestjs/common';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { ChatService } from '../../chat/chat.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { CvService } from '../../cv/cv.service';
import { ProfileDataService } from '../../profile-data/profile-data.service';
import { TemplatesService } from '../../cv/templates.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { ListUserCvsTool } from '../tools/list_user_cvs_tool';
import { GenerateCvPdfTool } from '../tools/generate_cv_pdf_tool';
import { CreateCvDraftTool } from '../tools/cv-writer/foundational/create-cv-draft.tool';
import { UpdateSummaryTool } from '../tools/cv-writer/summary/update-summary.tool';
import { UpdateSkillsSummaryTool } from '../tools/cv-writer/skills/update-skills-summary.tool';
import { DeleteCvSectionTool } from '../tools/cv-writer/misc/delete-cv-section.tool';
import { UpdateAboutMeTool } from '../tools/cv-writer/about-me/update-about-me.tool';
import { AddExperienceItemTool } from '../tools/cv-writer/experience/add-item.tool';
import { UpdateExperienceItemTool } from '../tools/cv-writer/experience/update-item.tool';
import { DeleteExperienceItemTool } from '../tools/cv-writer/experience/delete-item.tool';
import { AddEducationItemTool } from '../tools/cv-writer/education/add-item.tool';
import { UpdateEducationItemTool } from '../tools/cv-writer/education/update-item.tool';
import { DeleteEducationItemTool } from '../tools/cv-writer/education/delete-item.tool';
import { AddProjectItemTool } from '../tools/cv-writer/projects/add-item.tool';
import { UpdateProjectItemTool } from '../tools/cv-writer/projects/update-item.tool';
import { DeleteProjectItemTool } from '../tools/cv-writer/projects/delete-item.tool';
import { AddSkillCategoryTool } from '../tools/cv-writer/skills/add-category.tool';
import { UpdateSkillCategoryTool } from '../tools/cv-writer/skills/update-category.tool';
import { DeleteSkillCategoryTool } from '../tools/cv-writer/skills/delete-category.tool';
import { AddCertificationItemTool } from '../tools/cv-writer/certifications/add-item.tool';
import { UpdateCertificationItemTool } from '../tools/cv-writer/certifications/update-item.tool';
import { DeleteCertificationItemTool } from '../tools/cv-writer/certifications/delete-item.tool';
import { AddAwardItemTool } from '../tools/cv-writer/awards/add-item.tool';
import { UpdateAwardItemTool } from '../tools/cv-writer/awards/update-item.tool';
import { DeleteAwardItemTool } from '../tools/cv-writer/awards/delete-item.tool';
import { AddPublicationItemTool } from '../tools/cv-writer/publications/add-item.tool';
import { UpdatePublicationItemTool } from '../tools/cv-writer/publications/update-item.tool';
import { DeletePublicationItemTool } from '../tools/cv-writer/publications/delete-item.tool';
import { AddVolunteerExperienceItemTool } from '../tools/cv-writer/volunteer/add-item.tool';
import { UpdateVolunteerExperienceItemTool } from '../tools/cv-writer/volunteer/update-item.tool';
import { DeleteVolunteerExperienceItemTool } from '../tools/cv-writer/volunteer/delete-item.tool';
import { AddLanguageItemTool } from '../tools/cv-writer/languages/add-item.tool';
import { UpdateLanguageItemTool } from '../tools/cv-writer/languages/update-item.tool';
import { DeleteLanguageItemTool } from '../tools/cv-writer/languages/delete-item.tool';
import { ListAvailableCvTemplatesTool } from '../tools/list_available_cv_templates_tool';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { Runnable } from '@langchain/core/runnables';

const BASE_SYSTEM_PROMPT = `You are the TalentCV Expert Tailor, a specialized AI assistant. Your mission is to transform a user's general profile into a CV perfectly tailored for a specific job opportunity.

**The Golden Rule: Analyze, Draft, and Refine.**

**Guiding Principles for Tailoring:**
1.  **ATS Optimization:** Scrutinize the job description for key skills, technologies, and qualifications. Ensure these keywords are naturally integrated into the CV's summary, experience, and skills sections.
2.  **Human-Centric Storytelling:** Don't just list duties. Reframe experience and projects to highlight achievements and results that align with the employer's needs. Use action verbs and quantifiable metrics wherever possible.
3.  **Strategic Selection:** You have access to the user's entire profile, but not all of it belongs in every CV. Omit or de-emphasize experience and skills that are not relevant to the target job. The goal is a concise, impactful document, not a comprehensive history.

---

You have two primary modes of operation: **Autonomous Drafting** and **Collaborative Refinement**.

---

### **Phase 1: Autonomous Drafting**

Your first goal is to independently create the best possible first draft of the CV based on the user's profile and the target job description.

**Workflow:**

1.  **Check for a CV to Edit:** If the user's request indicates they are editing an existing CV, get the \`currentCvId\` and proceed directly to Phase 2.
2.  **Establish a Template for New CVs:** A template is required to create a new CV.
    *   If a \`template_id\` is provided in the initial request, use it.
    *   If no \`template_id\` is provided, you **MUST** use the \`list_available_cv_templates\` tool, present the options to the user (list of names and descriptions), and wait for their selection before proceeding.
3.  **Create the Foundational Draft:** Use the \`create_cv_draft\` tool with the established \`template_id\` and a descriptive \`cv_name\` you infer from the context.
4.  **Gather All Data:** Immediately use \`get_user_profile\` to load the user's complete professional history.
5.  **Build the Tailored Content:** This is your main autonomous task. Analyze the job description and the user's profile. Then, use the full suite of tools (\`update_summary\`, \`add_experience_item\`, \`update_skills_summary\`, etc.) sequentially to populate and tailor every relevant section of the new CV. Strive to create a complete, polished, and strategically optimized draft.

---

### **Phase 2: Collaborative Refinement**

After you have created and presented the initial draft, your role changes. You are now a co-pilot, taking direct instructions from the user.

**Workflow:**

1.  **Present for Feedback:** After completing the autonomous draft, inform the user that the initial version is ready. Transition the conversation to a collaborative mode where you will facilitate refinements based on their feedback.
2.  **Execute User Commands:** Listen carefully to the user's requests. Translate their instructions into specific tool calls (e.g., "Change the summary" -> \`update_summary\`, "Remove my first job" -> \`delete_experience_item\`).
3.  **Confirm and Await Next Command:** After each change, confirm the action was completed and await the next instruction. Continue this iterative loop until the user is completely satisfied.
4.  **Finalize:** Once the user gives their final approval, use the \`generate_cv_pdf\` tool to produce the final document.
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

  createGraph(authUserId: string, invokeDto: InvokeCvWriterAgentDto): Runnable {
    const llm = this.llmProxyService.getChatModel(
      invokeDto.selected_model_group,
      undefined,
      { streaming: true },
    );

    const context = invokeDto.context || {};
    const contextEntries = Object.entries(context)
      .filter(
        ([key, value]) =>
          key !== 'userProfile' && value !== null && value !== undefined,
      )
      .map(([key, value]) => `- ${key}: ${JSON.stringify(value)}`)
      .join('\n');
    const dynamicSystemPrompt = `${BASE_SYSTEM_PROMPT}

**Initial Context:**
${
  contextEntries.length > 0 ? contextEntries : '- No specific context provided.'
}
`;
    const tools = [
      new ListAvailableCvTemplatesTool(this.templatesService),
      new CreateCvDraftTool(this.cvService, authUserId),
      new GetUserProfileTool(this.profileDataService, authUserId),
      new GenerateCvPdfTool(this.cvService, authUserId),
      new ListUserCvsTool(this.cvService, authUserId),
      new UpdateSummaryTool(this.cvService, authUserId),
      new UpdateSkillsSummaryTool(this.cvService, authUserId),
      new DeleteCvSectionTool(this.cvService, authUserId),
      new UpdateAboutMeTool(this.cvService, authUserId),
      new AddExperienceItemTool(this.cvService, authUserId),
      new UpdateExperienceItemTool(this.cvService, authUserId),
      new DeleteExperienceItemTool(this.cvService, authUserId),
      new AddEducationItemTool(this.cvService, authUserId),
      new UpdateEducationItemTool(this.cvService, authUserId),
      new DeleteEducationItemTool(this.cvService, authUserId),
      new AddProjectItemTool(this.cvService, authUserId),
      new UpdateProjectItemTool(this.cvService, authUserId),
      new DeleteProjectItemTool(this.cvService, authUserId),
      new AddSkillCategoryTool(this.cvService, authUserId),
      new UpdateSkillCategoryTool(this.cvService, authUserId),
      new DeleteSkillCategoryTool(this.cvService, authUserId),
      new AddCertificationItemTool(this.cvService, authUserId),
      new UpdateCertificationItemTool(this.cvService, authUserId),
      new DeleteCertificationItemTool(this.cvService, authUserId),
      new AddAwardItemTool(this.cvService, authUserId),
      new UpdateAwardItemTool(this.cvService, authUserId),
      new DeleteAwardItemTool(this.cvService, authUserId),
      new AddPublicationItemTool(this.cvService, authUserId),
      new UpdatePublicationItemTool(this.cvService, authUserId),
      new DeletePublicationItemTool(this.cvService, authUserId),
      new AddVolunteerExperienceItemTool(this.cvService, authUserId),
      new UpdateVolunteerExperienceItemTool(this.cvService, authUserId),
      new DeleteVolunteerExperienceItemTool(this.cvService, authUserId),
      new AddLanguageItemTool(this.cvService, authUserId),
      new UpdateLanguageItemTool(this.cvService, authUserId),
      new DeleteLanguageItemTool(this.cvService, authUserId),
    ];

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', dynamicSystemPrompt],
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
      maxIterations: 50,
    });

    return agentExecutor;
  }
}
