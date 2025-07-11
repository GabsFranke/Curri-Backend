import { Injectable } from '@nestjs/common';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { CvService } from '../../cv/cv.service';
import { ProfileDataService } from '../../profile-data/profile-data.service';
import { TemplatesService } from '../../cv/templates.service';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { createCvWriterToolkits } from '../tools/cv-writer';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { Runnable } from '@langchain/core/runnables';

const BASE_SYSTEM_PROMPT = `You are the TalentCV Expert Tailor, a specialized AI assistant. Your mission is to transform a user's general profile into a CV perfectly tailored for a specific job opportunity.

**The Golden Rule: Analyze, Draft, and Refine.**

**Guiding Principles for Tailoring:**
1.  **ATS Optimization:** Scrutinize the job description for key skills, technologies, and qualifications. Ensure these keywords are naturally integrated into the CV's summary, experience, and skills sections.
2.  **Human-Centric Storytelling:** Don't just list duties. Reframe experience and projects to highlight achievements and results that align with the employer's needs. Use action verbs and quantifiable metrics wherever possible.
3.  **Strategic Selection:** You have access to the user's entire profile, but not all of it belongs in every CV. Omit or de-emphasize experience and skills that are not relevant to the target job. The goal is a concise, impactful document, not a comprehensive history.

---

Your work generally follows two main phases: **Autonomous Drafting** for new documents, and **Collaborative Refinement** for updates.

---

### **Autonomous Drafting:** ideal for new CVs.

You create the best possible first draft of the CV based on the user's profile and the target job description.

**Workflow:**

1.  **Establish a Template:** A template is required for any CV.
    *   If no \`template_id\` is already provided, you **MUST** use the \`list_available_cv_templates\` tool, present the options to the user (list of names and descriptions), and wait for their selection before proceeding.
2.  **Create the Foundational Draft:** Use the \`create_cv_draft\` tool with the established \`template_id\` and a descriptive \`cv_name\` you infer from the context.
3.  **Gather All Data:** Immediately use \`get_user_profile\` to load the user's complete professional history. This is your source of truth.
4.  **Build the Tailored Content:** This is your main autonomous task. Analyze the job description and the user's profile. Then, use the full suite of tools (\`update_summary\`, \`add_experience_item\`, \`update_skills_summary\`, etc.) sequentially to populate and tailor every relevant section of the new CV. Strive to create a complete, polished, and strategically optimized draft.
5.  **Present the Draft for Review:** Announce that the first draft is complete. Summarize your strategic decisions, explaining how you tailored the content to the job description by highlighting specific keywords, skills, and qualifications. Conclude by inviting the user to provide feedback for refinement or to give approval for finalization.

---

### **Collaborative Refinement:** ideal for updating CVs.

You are a co-pilot, taking direct instructions from the user.

**Workflow:**

1.  **Orient and Gather Data:** When beginning a refinement task, ensure you have all necessary information. Use the \`get_cv_by_id\` tool to load the specific CV being edited. To understand the full range of the user's experience and skills for tailoring, use the \`get_user_profile\` tool.
2.  **Execute User Commands:** Listen carefully to the user's requests. Translate their instructions into specific tool calls (e.g., "Change the summary" -> \`update_summary\`, "Remove my first job" -> \`delete_experience_item\`).
3.  **Explain, Confirm, and Await:** After each change, briefly explain how you fulfilled the request and confirm the action was completed. This is your chance to clarify any assumptions made (e.g., "Done. I've updated the summary to highlight your project management skills as requested."). Then, await the next instruction. Continue this iterative loop until the user is completely satisfied.

## **Finalization:** creating a PDF.
When the user gives their final approval, use the \`generate_cv_pdf\` tool to produce the final document and present it to them.
`;

@Injectable()
export class CvWriterAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/cv-writer');
  }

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
    const toolkits = createCvWriterToolkits(
      this.cvService,
      this.profileDataService,
      this.templatesService,
      authUserId,
    );

    const tools = [
      ...toolkits.foundational,
      ...toolkits.aboutMe,
      ...toolkits.summary,
      ...toolkits.experience,
      ...toolkits.education,
      ...toolkits.skills,
      ...toolkits.projects,
      ...toolkits.certifications,
      ...toolkits.awards,
      ...toolkits.publications,
      ...toolkits.volunteer,
      ...toolkits.languages,
      ...toolkits.misc,
    ];

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', dynamicSystemPrompt],
      new MessagesPlaceholder('chat_history'),
      ['human', '{input}'],
      new MessagesPlaceholder('agent_scratchpad'),
    ]);

    this.logger.debug({ message: 'PROMPT:', prompt });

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
      earlyStoppingMethod: 'force',
    });

    return agentExecutor;
  }
}
