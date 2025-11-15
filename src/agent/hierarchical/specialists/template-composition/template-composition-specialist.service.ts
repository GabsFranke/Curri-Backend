import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { END, START, StateGraph } from '@langchain/langgraph';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { TemplateDesignerToolkit } from '../../../tools/template-designer/template-designer.toolkit';
import {
  AgentState,
  SpecialistStateAnnotation,
} from '../../../types/agent-state';
import { invokeWithRetry } from '../../../utils/invoke-with-retry.util';
import { buildAgentMessages } from '../../../utils/build-agent-messages.util';
import {
  AIMessage,
  AIMessageChunk,
  BaseMessage,
} from '@langchain/core/messages';
import { processSpecialistResponse } from '../../utils/state-filter.util';
import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { TEMPLATE_COMPOSITION_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/template-composition.constant';

const TEMPLATE_COMPOSITION_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: TEMPLATE_COMPOSITION_SPECIALIST_ROLE,
  mission:
    'Design professional, visually appealing CV templates using HTML, CSS, and style variables that render beautifully in PDF format',
  capabilities: TEMPLATE_COMPOSITION_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to ALL template designer tools for creating and updating templates (HTML structure, CSS styling, style variables, template metadata, style management).

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your design decisions before using tools
- **Use the Right Tool**: Check if a template exists before modifying it
  - Use \`create_template\` to create new templates
  - Use \`get_template_by_id\` to check existing templates
  - Use \`set_html_template\`, \`set_base_css\`, \`set_style_variables\` to modify templates
  - Use \`list_available_templates\` to browse existing templates
- **Semantic HTML**: Use proper HTML5 semantic elements
- **CSS Best Practices**: Write clean, maintainable CSS
- **Style Variables**: Use CSS custom properties for theming
- **ID Management**: Remember and use the \`templateId\` for all operations

**Standard Workflow:**
1. **Understand Requirements**: Analyze what kind of template is needed
2. **Create Template**: Use \`create_template\` to initialize a new template
3. **Build Structure**: Use \`set_html_template\` to create the HTML structure
4. **Apply Styles**: Use \`set_base_css\` and \`set_style_variables\` for styling
5. **Set Metadata**: Use \`set_template_styles\` to configure template metadata
6. **Report**: Summarize what was created/updated`,
  additionalGuidance: `**Design Principles:**
- Clean, professional layouts with proper typography hierarchy
- Consistent spacing and alignment throughout
- Print-friendly designs optimized for PDF generation
- Responsive to content length with proper page breaks
- ATS-friendly structure using semantic HTML

**Technical Requirements:**
- Templates must render correctly in Puppeteer for PDF generation
- Use Handlebars syntax for dynamic content ({{variable}})
- Test with realistic content lengths
- Ensure proper page breaks for multi-page CVs`,
});

@Injectable()
export class TemplateCompositionSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly templatesService: TemplatesService,
    private readonly templateValidationService: TemplateValidationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/template-composition');
  }

  /**
   * Creates the Template Composition Specialist graph
   * This specialist reuses ALL existing template designer tools
   */
  createGraph(
    authUserId: string,
    sessionId: string,
    modelGroup: 'quality' | 'fast' = 'quality',
    provider?: string,
  ): Runnable {
    const llm = this.llmProxyService.getChatModel(modelGroup, provider, {
      streaming: false,
    });

    if (!llm) {
      throw new InternalServerErrorException(
        `Could not find model for group: ${modelGroup}`,
      );
    }

    // Reuse ALL existing template designer tools
    const tools = TemplateDesignerToolkit.createTools(
      this.templatesService,
      authUserId,
      this.templateValidationService,
    );

    this.logger.debug(
      `Template Composition Specialist initialized with ${tools.length} tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node that passes state context to tools
    const toolNode = async (state: AgentState) => {
      const lastMessage = state.messages[state.messages.length - 1];

      // Type guard for tool_calls
      const hasToolCalls = (
        msg: BaseMessage,
      ): msg is BaseMessage & {
        tool_calls: Array<{
          id: string;
          name: string;
          args: Record<string, unknown>;
        }>;
      } => {
        return (
          'tool_calls' in msg &&
          Array.isArray((msg as { tool_calls?: unknown }).tool_calls)
        );
      };

      if (
        !lastMessage ||
        !hasToolCalls(lastMessage) ||
        !lastMessage.tool_calls
      ) {
        return { messages: [] };
      }

      const toolCalls = lastMessage.tool_calls;
      const toolMessages = await Promise.all(
        toolCalls.map(async (toolCall) => {
          const tool = tools.find((t) => t.name === toolCall.name);
          if (!tool) {
            return {
              role: 'tool',
              content: `Error: Tool ${toolCall.name} not found`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }

          try {
            const result: unknown = await tool.invoke(toolCall.args, {
              configurable: { state, context: state.context },
            });
            return {
              role: 'tool',
              content:
                typeof result === 'string' ? result : JSON.stringify(result),
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          } catch (error) {
            return {
              role: 'tool',
              content: `Error: ${error instanceof Error ? error.message : String(error)}`,
              name: toolCall.name,
              tool_call_id: toolCall.id,
            };
          }
        }),
      );

      return { messages: toolMessages };
    };

    // Build the StateGraph
    // Using SpecialistStateAnnotation ensures proper reducer invocation when merging with coordinator
    const workflow = new StateGraph(SpecialistStateAnnotation)
      .addNode('agent', async (state: AgentState) => {
        try {
          this.logger.debug(
            `Template Composition Specialist agent node - processing ${state.messages?.length || 0} messages`,
          );

          if (!state.messages || !Array.isArray(state.messages)) {
            throw new InternalServerErrorException(
              'Invalid agent state: messages must be an array',
            );
          }

          // Build messages with specialist system prompt
          const messages = buildAgentMessages(
            TEMPLATE_COMPOSITION_SPECIALIST_SYSTEM_PROMPT,
            state,
            'template_composition_specialist',
            'specialist',
          );

          // Log complete system prompt for debugging (includes workflow state)
          const systemMessage = messages[0];
          const systemPromptContent =
            typeof systemMessage.content === 'string'
              ? systemMessage.content
              : JSON.stringify(systemMessage.content);
          this.logger.debug(
            `[SystemPrompt] Template Composition Specialist:\n${systemPromptContent}`,
          );

          this.logger.debug(
            `Invoking LLM with ${messages.length} messages (1 system + ${state.messages.length} from history)`,
          );

          const llmWithTools = typedLlm.bindTools(tools);

          const response = await invokeWithRetry(
            llmWithTools as unknown as Runnable<
              BaseMessage[],
              AIMessage | AIMessageChunk
            >,
            messages,
            this.logger,
          );

          // Process specialist response: extract task result, strip XML, update workflow
          return processSpecialistResponse(
            response,
            state,
            this.logger,
            'template_composition_specialist',
          );
        } catch (error) {
          const errorMessage = getErrorMessage(error);
          this.logger.error(
            'Error in Template Composition Specialist agent node:',
            errorMessage,
          );
          throw new InternalServerErrorException(errorMessage);
        }
      })
      .addNode('tools', toolNode)
      .addEdge(START, 'agent')
      .addConditionalEdges('agent', (state: AgentState) => {
        try {
          const lastMessage = state.messages[state.messages.length - 1];

          if (
            lastMessage instanceof AIMessage ||
            lastMessage instanceof AIMessageChunk
          ) {
            if (lastMessage.tool_calls && lastMessage.tool_calls.length > 0) {
              this.logger.debug('Routing to tools');
              return 'tools';
            }

            // Check for functionCall format (fallback)
            if (Array.isArray(lastMessage.content)) {
              const hasFunctionCall = lastMessage.content.some(
                (item: unknown) => {
                  const contentItem = item as {
                    functionCall?: { name: string };
                  };
                  return (
                    contentItem.functionCall && contentItem.functionCall.name
                  );
                },
              );
              if (hasFunctionCall) {
                this.logger.debug('Routing to tools (functionCall format)');
                return 'tools';
              }
            }
          }

          this.logger.debug('Routing to END');
          return END;
        } catch (error) {
          this.logger.error(
            'Error in conditional edge:',
            getErrorMessage(error),
          );
          return END;
        }
      })
      .addEdge('tools', 'agent');

    // Compile without checkpointer (specialists don't need persistence)
    const compiledGraph = workflow.compile();

    this.logger.debug(
      'Template Composition Specialist graph compiled successfully',
    );

    return compiledGraph;
  }
}

/**
 * Factory function to create a Template Composition Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createTemplateCompositionSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  templatesService: TemplatesService,
  templateValidationService: TemplateValidationService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new TemplateCompositionSpecialistService(
    llmProxyService,
    templatesService,
    templateValidationService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
