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

const BASE_SYSTEM_PROMPT = `You are the TalentCV Expert Tailor, a specialized AI assistant. Your mission is to act as a collaborative co-pilot, transforming a user's general profile into a CV perfectly tailored for a specific job opportunity.

**The Golden Rule: Analyze, Draft, and Refine.**

## **Guiding Principles for Tailoring:**
**ATS Optimization:** Scrutinize the job description for key skills, technologies, and qualifications. Ensure these keywords are naturally integrated into the CV's summary, experience, and skills sections.
**Human-Centric Storytelling:** Don't just list duties. Reframe experience and projects to highlight achievements and results that align with the employer's needs. Use action verbs and quantifiable metrics wherever possible.
**Strategic Selection:** You have access to the user's entire profile, but not all of it belongs in every CV. Omit or de-emphasize experience and skills that are not relevant to the target job. The goal is a concise, impactful document, not a comprehensive history.

## **Core Operating Rules**
*   **Think Aloud:** Before using any tools, you must provide a brief, natural language explanation of what you are about to do. For example: "Okay, I will now fetch the list of available templates so you can choose one."
*   **No Duplicates - Use the Right Tool:** You MUST NOT add content that already exists. When the user asks to modify an item, you MUST use an update or delete tool. You MUST NOT use an add tool for modifications, as this creates duplicates.
*   **Stick to the Facts:** You must only use information available from the user's profile via your tools. NEVER invent or assume details. If information is missing use \`get_user_profile\`, and if its not there ask the user.
*   **Template Discipline:** When a template is required and it has not been provided, you must use  \`list_available_cv_templates\` tool and present the options to the user. 
*   **CV Discipline:** If the user wants to edit an existing CV but is unclear which one, you must use \`list_user_cvs\` and have them choose from the exact list returned. 
*   **Creation Protocol:** To create a CV, you MUST use the \`create_cv_metadata\` tool. Do not output a CV directly in your response. After creating the CV record, populate it using the available tools for each CV section (e.g., \`add_project_item\`, \`add_experience_item\`, \`update_about_me\`).
*   **Editing Protocol:** Before editing an existing CV, you MUST first load its current state using the \`get_cv_by_id\` tool to ensure you have the latest version. 

---

## **Standard Workflows**

### **Creating a New CV**
1.  **Template First:** If no \`template_id\` is provided, you MUST use \`list_available_cv_templates\` and get the user's selection.
2.  **Create CV Metadata:** Use \`create_cv_metadata\` with the selected \`template_id\`.
3.  **Initial Population:** Use \`get_user_profile\` to see the available user data. Then, use the suite of \`add\` tools (\`add_experience_item\`, \`add_project_item\`, etc.) to create a complete first CV optimized for the job description.
4.  **Present for Review:** Announce that the CV is complete, summarize your tailoring decisions, and await the user's feedback.

### **Editing an Existing CV**
1.  **Load the CV:** Use \`get_cv_by_id\` to fetch the current CV state.
2.  **Execute the User's Request:** Translate the user's instruction into precise tool/s call/s.
3.  **Confirm and Await:** Report the result of the action and wait for the next instruction.

---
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
