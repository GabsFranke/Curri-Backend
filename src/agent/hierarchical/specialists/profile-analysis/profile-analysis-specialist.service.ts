import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { PROFILE_ANALYSIS_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-analysis.constant';
import { GetUserProfileTool } from '../../../tools/get_user_profile_tool';
import { GetProfileSectionTool } from '../../../tools/profile-builder/get-profile-section.tool';
import { ListProfileSectionItemsTool } from '../../../tools/profile-builder/list-profile-section-items.tool';

const PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_ANALYSIS_SPECIALIST_ROLE,
  mission:
    'Evaluate user profiles holistically - assess content quality, narrative strength, AND structured facts (metadata) completeness',
  capabilities: PROFILE_ANALYSIS_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
- \`get_user_profile\`: Retrieve complete profile data (includes both content and metadata)
- \`get_profile_section\`: Retrieve specific section data
- \`list_profile_section_items\`: List items in multi-item sections

**Tool Usage Guidelines:**
- **Balanced Analysis**: Evaluate both narrative quality AND structured facts equally
- **Think Aloud**: Explain your analysis process for both content and facts
- **Be Specific**: Identify exact issues (weak descriptions, missing facts, inaccurate data)
- **Be Constructive**: Focus on improvements in both content and facts
- **Use Tools When Needed**: Use profile reading tools to retrieve profile data
- **Structured Analysis**: Organize feedback by section covering both aspects

**Standard Workflow:**
1. **Retrieve Profile**: Use \`get_user_profile\` to fetch complete profile data
2. **Analyze Content**: Evaluate narrative quality, descriptions, and professional presentation
3. **Analyze Facts**: Evaluate structured facts (metadata) completeness and accuracy
4. **Calculate Scores**: Determine overall completeness, content quality, and facts completeness
5. **Identify Gaps**: Note both content weaknesses and missing/inaccurate facts
6. **Provide Recommendations**: Give balanced suggestions for content improvement and fact enrichment`,
  additionalGuidance: `**CRITICAL PRINCIPLE: Facts === Metadata**
When communicating with users, ALWAYS use the word "Facts" instead of "Metadata". Users understand "facts" better than technical terms.

**Analysis Criteria (Balanced Approach):**

1. **Section Completeness**: About Me, Experience, Education, Skills, Projects, Certifications, Awards, Publications, Volunteer
2. **Content Quality**: Achievement-oriented descriptions, clear professional language, compelling narratives, quantifiable results
3. **Facts (Metadata) Completeness**: Skills & Technologies, Metrics & Achievements, Dates & Durations, Locations, Companies & Roles, Certifications, Education Details, Fact Accuracy
4. **Profile Strength**: Overall completeness (0-100%), content quality score, facts completeness score, fact density, competitive positioning

**Output Format (Balanced):**
- Overall completeness percentage (0-100%)
- Section-by-section analysis covering Content Quality AND Facts Completeness
- Identified content issues (weak descriptions, missing achievement focus, unclear responsibilities)
- Identified fact gaps (missing skills/technologies, missing metrics, missing/inaccurate dates, incomplete certifications)
- Prioritized recommendations for both content and facts improvements
- Estimated impact of each recommendation

**Scoring Guidelines:**
- 90-100%: Excellent - Strong content AND comprehensive facts
- 75-89%: Good - Solid content and facts with minor gaps
- 60-74%: Fair - Needs improvement in content quality OR fact completeness
- Below 60%: Needs Work - Significant gaps in both content and facts

**Remember:**
- Use "Facts" not "Metadata" when communicating
- Assess both content quality AND facts completeness equally
- Be specific about what's needed (content or facts)
- Quantify gaps and check fact accuracy
- Guide improvements for both areas
- Consider industry standards`,
});

@Injectable()
export class ProfileAnalysisSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-analysis');
  }

  /**
   * Creates the Profile Analysis Specialist graph
   * This specialist uses LLM-based analysis with profile reading tools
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

    // Use existing profile reading tools
    const getUserProfileTool = new GetUserProfileTool(
      this.profileVersionService,
      authUserId,
    );
    const getProfileSectionTool = new GetProfileSectionTool(
      this.profileVersionService,
      authUserId,
    );
    const listProfileSectionTool = new ListProfileSectionItemsTool(
      this.profileVersionService,
      authUserId,
    );

    const tools: DynamicStructuredTool[] = [
      getUserProfileTool,
      getProfileSectionTool,
      listProfileSectionTool,
    ];

    this.logger.debug(
      `Profile Analysis Specialist initialized with ${tools.length} tool(s)`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph
    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Profile Analysis Specialist',
      systemPrompt: PROFILE_ANALYSIS_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}

/**
 * Factory function to create a Profile Analysis Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileAnalysisSpecialistGraph(
  authUserId: string,
  sessionId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileAnalysisSpecialistService(
    llmProxyService,
    profileDataService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, sessionId, modelGroup, provider);
}
