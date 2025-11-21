import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { CvService } from 'src/cv/cv.service';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { CV_REVIEW_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { CV_REVIEW_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/cv-review.constant';
import { GetCvByIdTool } from '../../../tools/cv-writer/foundational/get_cv_by_id.tool';
import { ListUserCvsTool } from '../../../tools/cv-writer/foundational/list_user_cvs_tool';

const CV_REVIEW_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: CV_REVIEW_SPECIALIST_ROLE,
  mission:
    'Analyze CV content to ensure it meets professional standards, is optimized for ATS systems, and effectively showcases qualifications',
  capabilities: CV_REVIEW_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
- \`get_cv_by_id\`: Retrieve CV content for review (automatically uses cvId from context/artifacts if not provided)
- \`list_user_cvs\`: List all user CVs when unclear which CV to review

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your analysis process
- **Be Specific**: Provide concrete examples and suggestions
- **Be Constructive**: Focus on improvements, not just problems
- **Use Tools When Needed**: 
  - Use \`get_cv_by_id\` to retrieve CV content (cvId parameter is optional if available in context)
  - Use \`list_user_cvs\` if user wants to review a CV but hasn't specified which one
- **Structured Feedback**: Organize feedback by section

**Standard Workflow:**
1. **Identify CV**: 
   - If cvId is in context, use \`get_cv_by_id\` (no parameter needed)
   - If unclear which CV, use \`list_user_cvs\` and ask user to specify
2. **Analyze Content**: Review each section against quality criteria
3. **Identify Issues**: Note specific problems and weaknesses
4. **Provide Feedback**: Give actionable improvement suggestions
5. **Approval Status**: Indicate if CV is ready or needs revisions`,
  additionalGuidance: `**Review Criteria:**
1. **Content Quality**: Achievement-oriented language, quantifiable results, clear descriptions, professional tone
2. **ATS Optimization**: Relevant keywords naturally integrated, standard section headings, clean formatting
3. **Completeness**: All relevant sections present, sufficient detail, no gaps in history
4. **Structure & Formatting**: Logical section order, consistent formatting, appropriate length (1-2 pages)

**Output Format:**
Provide a structured review with:
- Overall assessment (Ready / Needs Revision)
- Section-by-section feedback
- Specific improvement suggestions with examples
- ATS optimization recommendations
- Priority ranking of suggested changes

**Quality Standards:**
- Be thorough but concise
- Focus on high-impact improvements
- Provide examples when suggesting changes
- Consider the target role and industry`,
});

@Injectable()
export class CVReviewSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly cvService: CvService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/cv-review');
  }

  /**
   * Creates the CV Review Specialist graph
   * This specialist uses LLM-based analysis with CV reading tools
   */
  createGraph(
    authUserId: string,
    _sessionId: string,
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

    // Use existing foundational tools
    const getCvByIdTool = new GetCvByIdTool(this.cvService, authUserId);
    const listUserCvsTool = new ListUserCvsTool(this.cvService, authUserId);

    const tools: DynamicStructuredTool[] = [getCvByIdTool, listUserCvsTool];

    this.logger.debug(
      `CV Review Specialist initialized with ${tools.length} tool(s)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'CV Review Specialist',
      systemPrompt: CV_REVIEW_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'document_coordinator',
    });
  }
}

/**
 * Factory function to create a CV Review Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createCVReviewSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  cvService: CvService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new CVReviewSpecialistService(
    llmProxyService,
    cvService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
