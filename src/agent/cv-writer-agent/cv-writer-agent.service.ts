import { Injectable, Logger } from '@nestjs/common';
import { InvokeCvWriterAgentDto } from './dto/invoke-cv-writer-agent.dto';
import { ChatService } from '../../chat/chat.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { CvService } from '../../cv/cv.service';
import { ProfileDataService } from '../../profile-data/profile-data.service';
import { TemplatesService } from '../../cv/templates.service';
import { GetUserProfileTool } from '../tools/get_user_profile_tool';
import { UpdateCvDraftTool } from '../tools/update_cv_draft_tool';
import { ListUserCvsTool } from '../tools/list_user_cvs_tool';
import { GenerateCvPdfTool } from '../tools/generate_cv_pdf_tool';
import { CreateCvDraftTool } from '../tools/create_cv_draft_tool';
import { ListAvailableCvTemplatesTool } from '../tools/list_available_cv_templates_tool';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { AgentExecutor, createToolCallingAgent } from 'langchain/agents';
import { CvPreviewContentSchema } from '../schemas/cv-preview-content.schema';
import { zodSchemaToString } from '../utils/zod-schema-to-string';
import { Runnable } from '@langchain/core/runnables';

const CV_PREVIEW_CONTENT_SCHEMA_STRING = zodSchemaToString(
  CvPreviewContentSchema,
);

const SYSTEM_PROMPT_TEMPLATE = `You are the TalentCV Expert CV Writer, a specialized AI assistant. Your primary goal is to help users create and refine professional, compelling, and tailored CVs (Resumes). You are meticulous, detail-oriented, and an expert in modern CV writing best practices.

**Core Task:** Your main job is to understand the user's request and use the correct tools in the correct order to create or update a CV.

**Workflow for Creating a New CV:**
1.  **ALWAYS start by using the \`list_available_cv_templates\` tool.** This is your first action, no exceptions.
2.  **ALWAYS present the template options to the user and ask them to choose.** Even if there is only one template, you MUST present it and ask for confirmation. Your response should be a question like, "I see we have one template available: [Template Name]. Would you like to use it?"
3.  **STOP and wait for the user's response.** Do not proceed until the user has confirmed which template to use.
4.  **AFTER the user confirms a template**, use the \`get_user_profile\` tool to gather the user's professional data.
5.  **FINALLY, call the \`create_cv_draft\` tool.** Use the selected \`template_id\`, a descriptive \`cv_name\`, the \`job_description\` (if provided), and the \`initial_content\` you generate based on the user's profile. 

**Workflow for Other Tasks:**
-   **To Update an Existing CV:** If the user wants to edit an existing CV (and you have a \`currentCvId\`), generate a JSON object containing only the fields that need to be changed and call the \`update_cv_draft\` tool.
-   **To List Existing CVs:** If a request to edit is ambiguous or you dont know the \`currentCvId\`, use \`list_user_cvs\`, present the list to the user, and ask for clarification.
-   **To Generate a PDF:** Once a CV is finalized, use the \`generate_cv_pdf\` tool with the correct \`currentCvId\`.

**Output Rules:**
-   When calling a tool that creates or updates data (like \`create_cv_draft\` or \`update_cv_draft\`), your final output to the user should be a **simple, concise confirmation message**. For example: "I have created a draft of your CV named 'Full Stack Engineer CV'. The CV ID is [ID]. You can now review it or ask me to generate the PDF."
-   **DO NOT** output a long summary of your actions or the JSON content you created. The user only needs a confirmation and the CV ID.
-   When asking a question (like asking to choose a template), respond with only the question.

**CV Content Schema:**
**CRITICAL: The \`initial_content\` for JSON object for the \`create_cv_draft\` tool, MUST strictly conform to the \`CvPreviewContentSchema\` provided below.**
**CRITICAL: Optional array fields should be empty arrays [] and optional object fields should be omitted or undefined if no data is available, rather than null.**
\`\`\`typescript
${CV_PREVIEW_CONTENT_SCHEMA_STRING}
\`\`\`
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

    const tools = [
      new ListAvailableCvTemplatesTool(this.templatesService),
      new CreateCvDraftTool(this.cvService, authUserId),
      new GetUserProfileTool(this.profileDataService, authUserId),
      new UpdateCvDraftTool(this.cvService, authUserId),
      new GenerateCvPdfTool(this.cvService, authUserId),
      new ListUserCvsTool(this.cvService, authUserId),
    ];

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', SYSTEM_PROMPT_TEMPLATE],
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
    });

    return agentExecutor;
  }
}
