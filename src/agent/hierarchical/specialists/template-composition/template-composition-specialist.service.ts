import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { TemplatesService } from 'src/cv/templates.service';
import { TemplateValidationService } from 'src/cv/template-validation.service';
import { TemplateDesignerToolkit } from '../../../tools/template-designer/template-designer.toolkit';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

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

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Template Composition Specialist',
      systemPrompt: TEMPLATE_COMPOSITION_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'document_coordinator',
    });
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
