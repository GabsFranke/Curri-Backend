import { Injectable } from '@nestjs/common';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { END, START, StateGraph } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { TemplatesService } from 'src/cv/templates.service';
import { createCvWriterToolkits } from '../tools/cv-writer';
import {
  ConversationalAgentState,
  ConversationalAgentStateAnnotation,
} from '../types/conversational-agent-state';
import { InvokeConversationalCvAgentDto } from './dto/invoke-conversational-cv-agent.dto';
import {
  AIMessage,
  AIMessageChunk,
  ToolMessage,
} from '@langchain/core/messages';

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
export class ConversationalCvAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly profileDataService: ProfileDataService,
    private readonly templatesService: TemplatesService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/conversational-cv-agent');
  }

  createGraph(
    authUserId: string,
    invokeDto: InvokeConversationalCvAgentDto,
  ): Runnable {
    const llm = this.llmProxyService.getChatModel(
      invokeDto.selected_model_group,
      undefined,
      { streaming: true },
    );

    if (!llm) {
      throw new Error(
        `Could not find model for group: ${invokeDto.selected_model_group}`,
      );
    }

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
      new MessagesPlaceholder('messages'),
    ]);

    // Type assertion to ensure TypeScript knows llm is defined and has the bindTools method
    const typedLlm = llm as BaseChatModel & { bindTools: Function };
    const agentRunnable = prompt.pipe(typedLlm.bindTools(tools));
    const toolNode = new ToolNode<ConversationalAgentState>(tools);

    const workflow = new StateGraph(ConversationalAgentStateAnnotation)
      .addNode('agent', async (state: ConversationalAgentState) => {
        const response = await agentRunnable.invoke(state);
        return {
          messages: [response],
        };
      })
      .addNode('tools', async (state: ConversationalAgentState) => {
        this.logger.debug('=== TOOLS NODE EXECUTION ===');
        const lastMessage = state.messages[state.messages.length - 1];
        this.logger.debug(
          `Tools node - message type: ${lastMessage.constructor.name}`,
        );
        const toolResults = [];

        if (
          (lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk) &&
          Array.isArray(lastMessage.content)
        ) {
          for (const contentItem of lastMessage.content) {
            if ((contentItem as any).functionCall) {
              const { name, args } = (contentItem as any).functionCall;

              // Find the tool by name
              const tool = tools.find((t) => t.name === name);
              if (tool) {
                try {
                  const result = await tool.invoke(args || {});
                  toolResults.push({
                    type: 'tool_result',
                    tool_call_id: `manual_${Date.now()}`,
                    content: result,
                    name: name,
                  } as any);
                } catch (error) {
                  toolResults.push({
                    type: 'tool_result',
                    tool_call_id: `manual_${Date.now()}`,
                    content: `Error executing tool ${name}: ${error.message}`,
                    name: name,
                  } as any);
                }
              }
            }
          }
        }

        return {
          messages: toolResults.map(
            (result) =>
              new ToolMessage({
                content: result.content,
                tool_call_id: result.tool_call_id,
                name: result.name,
              }),
          ),
        };
      })
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: ConversationalAgentState) => {
        try {
          this.logger.debug('=== CONDITIONAL EDGE EVALUATION ===');
          const lastMessage = state.messages[state.messages.length - 1];
          this.logger.debug(
            `Last message type: ${lastMessage.constructor.name}`,
          );
          this.logger.debug(
            `Last message tool_calls: ${JSON.stringify((lastMessage as any).tool_calls)}`,
          );

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            // Check for standard tool_calls format
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('ROUTING TO TOOLS - standard format');
              return 'tools';
            }

            // Check for functionCall format in content array (fallback)
            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: any) => item.functionCall && item.functionCall.name,
              );
              if (hasFunctionCall) {
                this.logger.debug('ROUTING TO TOOLS - functionCall format');
                return 'tools';
              }
            }
          }
          this.logger.debug('ROUTING TO END');
          return END;
        } catch (error) {
          this.logger.error('ERROR IN CONDITIONAL EDGE:', error);
          return END;
        }
      })
      .addEdge('tools', 'agent');

    return workflow.compile();
  }
}
