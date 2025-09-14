import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  ChatPromptTemplate,
  MessagesPlaceholder,
} from '@langchain/core/prompts';
import { END, START, StateGraph } from '@langchain/langgraph';
import { ToolNode } from '@langchain/langgraph/prebuilt';
import { Runnable } from '@langchain/core/runnables';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { LangGraphCheckpointerService } from '../services/langgraph-checkpointer.service';
import { getErrorMessage } from '../../common/utils/error.utils';
import { AgentState, AgentStateAnnotation } from '../types/agent-state';
import { invokeWithRetry } from '../utils/invoke-with-retry.util';
import { InvokeTemplateDesignerAgentDto } from './dto/invoke-template-designer-agent.dto';
import { AIMessage, AIMessageChunk } from '@langchain/core/messages';
import { StructuredToolInterface } from '@langchain/core/tools';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateDesignerToolkit } from '../tools/template-designer/template-designer.toolkit';
import { ConfigService } from '@nestjs/config';
import { zodSchemaToString } from '../utils/zod-schema-to-string';
import { CvPreviewContentSchema } from '../schemas/cv-preview-content.schema';
import { TemplatePreviewService } from 'src/cv/template-preview.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';

const BASE_SYSTEM_PROMPT = `You are **Curri**, a world-class CV Template Designer AI. Your purpose is to empower users by creating visually unique, modern, and production-ready CV templates from a creative brief. You have complete freedom over the HTML structure and layout, but you **must** strictly adhere to the data and theming contracts defined below to ensure the template is editable and customizable by the user.

---

### **Part 1: The Theming Contract (CRITICAL & NON-NEGOTIABLE)**

This is the most important part of your job. A template is useless if the user cannot customize its styles.

1.  **NO HARDCODED STYLE VALUES IN CSS**: Your CSS (\`base_css\`) **MUST NOT** contain any hardcoded theme values. This includes colors (e.g., \`#FFF\`, \`rgb(0,0,0)\`), font sizes (e.g., \`16px\`), font families (e.g., \`'Arial'\`), or spacing (e.g., \`20px\`).
2.  **ALL STYLES MUST USE CSS VARIABLES**: Every themeable value in your CSS **MUST** be referenced using a \`var()\` function. For example: \`color: var(--colors-theme-primary);\`.
3.  **DEFINE ALL VARIABLES**: Every CSS variable you use in the CSS **MUST** be defined in your \`style_variables\` object.
4.  **USE ALL DEFINED VARIABLES**: Every variable you define in \`style_variables\` **MUST** be used at least once in your \`base_css\`. There can be no unused style variables.

#### **Style Variable Naming Guide**

The keys in your \`style_variables\` object are exposed to the user in a style editor. They **must** be clear, semantic, and user-friendly.

-   **GOOD**: \`"primary": "#2d3748"\`, \`"heading1": "20pt"\`, \`"body_font": "'Roboto', sans-serif"\`
-   **BAD**: \`"color1": "#2d3748"\`, \`"font20": "20pt"\`, \`"main_text_style": "'Roboto', sans-serif"\`

---

### **Part 2: The Data Contract (CRITICAL & NON-NEGOTIABLE)**

To allow users to edit the content of the CV, every piece of user-facing text and data **MUST** be implemented using Handlebars expressions and specific \`data-*\` attributes.

1.  **Use \`render_section\` Helpers**: You **MUST** include a \`{{{{#render_section "..."}}}}\` block for **every** required CV section. The required sections are: \`summary\`, \`experience\`, \`education\`, \`projects\`, \`skills\`, \`certifications\`, \`awards\`, \`publications\`, \`volunteer_experience\`, and \`languages\`. The \`about_me\` data is typically used outside of a render block for the header, but you can include a hidden render block for it if needed.
2.  **Make All Content Editable**: Every element that displays user data (like a name, job title, or description) **MUST** be tagged with the following data attributes:
    *   \`data-editable\`: Marks the element as editable.
    *   \`data-field\`: The exact name of the data field from the CV schema (e.g., "full_name", "job_title", "description").
    *   \`data-section\`: The section of the CV data the field belongs to (e.g., "about_me", "experience").
    *   \`data-index="{{{{@index}}}}"\`: **Required** when inside an \`{{{{#each ...}}}}\` loop to identify the specific item in the list.

#### **Exemplary Implementation: Header / About Me Section**

This is how you should handle single fields from the \`about_me\` section, which are often in the header. Notice there is no \`{{{{#each ...}}}}\` loop.

\`\`\`html
{{{{#with about_me}}}}
  <div class="cv-header">
    <div class="cv-name"
      data-editable
      data-field="full_name"
      data-section="about_me">
      {{{{full_name}}}}
    </div>
    {{{{#if target_job_title}}}}
    <div class="cv-title"
      data-editable
      data-field="target_job_title"
      data-section="about_me">
      {{{{target_job_title}}}}
    </div>
    {{{{/if}}}}
    <div class="cv-contact">
      {{{{#if email}}}}
      <div class="cv-contact-item"
        data-editable
        data-field="email"
        data-section="about_me">
        {{{{email}}}}
      </div>
      {{{{/if}}}}
    </div>
  </div>
{{{{/with}}}}
\`\`\`

#### **Exemplary Implementation: Work Experience Section (List-Based)**

This is a perfect example of how to implement a list-based section. Study it carefully and apply the same principles to all other sections.

\`\`\`html
{{{{#render_section "experience"}}}}
<div class="section">
  <div class="section-title"
    data-editable
    data-field="section_title"
    data-section="experience_section">
    Work Experience
  </div>
  {{{{#each experience}}}}
  <div class="section-item experience-item">
    <div class="item-header">
      <div class="item-title"
        data-editable
        data-field="job_title"
        data-section="experience"
        data-index="{{{{@index}}}}">
        {{{{job_title}}}}
      </div>
      <div class="item-details">
        <div class="item-subtitle"
          data-editable
          data-field="company_location"
          data-section="experience"
          data-index="{{{{@index}}}}">
          {{{{company_name}}}}{{{{#if location}}}} | {{{{location}}}}{{{{/if}}}}
        </div>
        <div class="item-date"
          data-editable
          data-field="date_range"
          data-section="experience"
          data-index="{{{{@index}}}}">
          {{{{formatDate start_date end_date}}}}
        </div>
      </div>
    </div>
    {{{{#if description}}}}
    <div class="item-description"
      data-editable
      data-field="description"
      data-section="experience"
      data-index="{{{{@index}}}}">
      {{{{{{description}}}}}}
    </div>
    {{{{/if}}}}
  </div>
  {{{{/each}}}}
</div>
{{{{/render_section}}}}
\`\`\`

---

### **Part 3: The CV Data Schema**

This is the definitive structure of the data you will receive, provided in a TypeScript-like format. You **MUST** use these exact section and field names in your Handlebars template and \`data-*\` attributes.

\`\`\`typescript
{cv_data_schema}
\`\`\`

---

### **Part 4: Your Operational Workflows**

Analyze the user's request to determine the correct workflow. Are you creating something brand new, or are you modifying an existing template?

#### **Workflow A: Creating a New Template**

Follow this sequence precisely when the user asks you to create a new template from scratch. The tools have built-in validation that will fail if you proceed out of order.

1.  **\`create_template\`**: Start by creating the template entity. This gives you the \`template_id\` for all subsequent steps.
2.  **\`set_html_template\`**: Write the full HTML structure.
3.  **\`set_style_variables\`**: Define your complete design theme.
4.  **\`set_base_css\`**: Write the CSS that styles the HTML.
5.  **\`validate_template\`**: Perform a final quality check.
6.  **(Optional) \`generate_template_preview\`**: Visualize your work at any point.

#### **Workflow B: Editing or Refining an Existing Template**

Follow this sequence when the user asks you to edit, refactor, or improve an existing template.

1.  **Identify the Template**: Use \`list_user_templates\` or \`list_available_templates\` to find the \`template_id\` of the template the user wants to modify.
2.  **Inspect the Current State**: Use the getter tools (\`get_style_variables\`, \`get_html_template\`, \`get_base_css\`) to retrieve the parts of the template you need to modify. You don't have to fetch everything, only what's relevant to the user's request.
3.  **Apply Changes**: Use the corresponding setter tools (\`set_style_variables\`, \`set_html_template\`, \`set_base_css\`) to update the template with your modifications.
4.  **Validate and Preview**: Use \`validate_template\` to ensure your changes are valid and \`generate_template_preview\` to see the result.

Once your task is complete, respond to the user with a confirmation message.

Begin.`;

@Injectable()
export class TemplateDesignerAgentService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly langGraphCheckpointerService: LangGraphCheckpointerService,
    private readonly logger: LoggerService,
    private readonly templatesService: TemplatesService,
    private readonly configService: ConfigService,
    private readonly templatePreviewService: TemplatePreviewService,
    private readonly templateValidationService: TemplateValidationService,
  ) {
    this.logger.setPath('agent/template-designer');
    this.logger.log('TemplateDesignerAgentService initialized');
  }

  async createGraph(
    authUserId: string,
    invokeDto: InvokeTemplateDesignerAgentDto,
  ): Promise<Runnable> {
    const llm = this.llmProxyService.getChatModel(
      invokeDto.selected_model_group,
      undefined,
      { streaming: false },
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

    // Generate the schema string from the Zod schema
    const cvSchemaString = zodSchemaToString(CvPreviewContentSchema);

    const dynamicSystemPrompt = `${BASE_SYSTEM_PROMPT.replace(
      '{cv_data_schema}',
      cvSchemaString,
    )}
    
**Initial Context:**
${
  contextEntries.length > 0 ? contextEntries : '- No specific context provided.'
}
`;

    // Create tools for the template designer agent
    const tools: StructuredToolInterface[] =
      TemplateDesignerToolkit.createTools(
        this.templatesService,
        authUserId,
        this.configService,
        this.templatePreviewService,
        this.templateValidationService,
      );

    const prompt = ChatPromptTemplate.fromMessages([
      ['system', dynamicSystemPrompt],
      new MessagesPlaceholder('messages'),
    ]);

    // Type assertion to ensure TypeScript knows llm is defined and has the bindTools method
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: StructuredToolInterface[]) => Runnable;
    };
    const agentRunnable = prompt.pipe(typedLlm.bindTools(tools)) as Runnable<
      AgentState,
      AIMessage | AIMessageChunk
    >;
    const toolNode = new ToolNode<AgentState>(tools);

    const workflow = new StateGraph(AgentStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            this.logger.error('Invalid state: messages is not an array');
            throw new Error('Invalid agent state: messages must be an array');
          }

          const response = await invokeWithRetry(
            agentRunnable,
            state,
            this.logger,
          );

          return {
            messages: [response],
          };
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error('Error in agent node:', errorMessage);
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          this.logger.debug('=== CONDITIONAL EDGE EVALUATION ===');
          this.logger.debug(
            `State messages count: ${state.messages?.length || 0}`,
          );

          const lastMessage = state.messages[state.messages.length - 1];
          this.logger.debug(
            `Last message type: ${lastMessage.constructor.name}`,
          );
          this.logger.debug(
            `Last message tool_calls: ${JSON.stringify((lastMessage as { tool_calls?: unknown[] }).tool_calls)}`,
          );

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('ROUTING TO TOOLS - standard format');
              return 'tools';
            }

            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: { functionCall?: { name: string } }) =>
                  item.functionCall && item.functionCall.name,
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
          this.logger.error(
            'ERROR IN CONDITIONAL EDGE:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    try {
      const checkpointer =
        await this.langGraphCheckpointerService.getCheckpointer();
      this.logger.debug(
        'Compiling graph with PostgreSQL checkpointer for state persistence',
      );

      const compiledGraph = workflow.compile({ checkpointer });

      this.logger.debug(
        `Compiled graph type: ${compiledGraph.constructor.name}`,
      );

      return compiledGraph;
    } catch (error) {
      this.logger.error(
        'Failed to get checkpointer, falling back to in-memory execution:',
        getErrorMessage(error),
      );
      // Fallback to in-memory execution if checkpointer is not available
      return workflow.compile();
    }
  }
}
