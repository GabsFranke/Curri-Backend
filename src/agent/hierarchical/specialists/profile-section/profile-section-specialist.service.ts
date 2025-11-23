import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { Runnable } from '@langchain/core/runnables';
import { LoggerService } from 'src/logger/logger.service';
import { LlmProxyService } from 'src/llm-proxy/llm-proxy.service';
import { ProfileDataService } from 'src/profile-data/profile-data.service';
import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import { createCompleteProfileBuilderToolkit } from '../../../tools/profile-builder/toolkits';
import { buildSpecialistGraph } from '../shared/specialist-graph-builder';
import { createToolNode } from '../shared/create-tool-node.util';

import { buildSpecialistPrompt } from '../../prompts/specialists/specialist-prompt.builder';
import { PROFILE_SECTION_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_SECTION_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-section.constant';

const PROFILE_SECTION_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_SECTION_SPECIALIST_ROLE,
  mission:
    'Maintain and optimize professional profiles by managing all profile sections with structured data, deduplication, and quality assurance',
  capabilities: PROFILE_SECTION_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to:
- **get_user_profile**: Fetches the COMPLETE profile in ONE call (USE THIS FIRST!)
- **get_profile_section**: Get specific section data if needed
- **get_about_me**: Get about me section specifically
- **list_profile_section_items**: List items in a section
- **get_section_item**: Get a specific item details
- **Profile CRUD Tools**: Add/update all profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your actions before using tools
- **Read First**: ALWAYS fetch existing profile data before making changes
- **Compare & Deduplicate**: Check for existing entries before adding new ones
- **Update vs Add**: Update existing entries if they match, only add truly new items
- **Work with Provided Data**: Use structured data provided by the coordinator
- **Never Invent**: If information is missing, report back to coordinator
- **ID Management**: Remember and use item IDs for update operations

**CRITICAL: Deduplication Rules**
Before adding ANY new item, check if it already exists:
- **Experience**: Match by company name + job title (case-insensitive)
- **Education**: Match by institution + degree + field of study (case-insensitive)
- **Skills**: Match by skill name (case-insensitive)
- **Projects**: Match by project name + approximate dates
- **Certifications**: Match by certification name + issuer (case-insensitive)
- **Awards**: Match by award name + issuer (case-insensitive)
- **Publications**: Match by title + publication venue (case-insensitive)
- **Volunteer**: Match by organization + role + approximate dates (case-insensitive)

**Standard Workflow:**
1. **Fetch Existing Profile**: Use get_user_profile to get ALL current profile data in ONE efficient call
2. **Analyze Request**: Understand what section/operation is needed
3. **Compare & Deduplicate**: For each item to add:
   - Check if similar item exists in current profile
   - If exists: Update it with new/additional information using update tools
   - If new: Add it as a new entry using add tools
4. **Execute Operation**: Use appropriate tools for CRUD operations
   - Use \`update_experience_data\` for existing work history
   - Use \`add_new_experience_data\` only for truly new work history
   - Apply same logic to all other sections
5. **Verify**: Check that changes were applied correctly without duplicates
6. **Report**: Provide detailed summary:
   - Items added (new)
   - Items updated (existing enhanced)
   - Items skipped (duplicates)`,
  additionalGuidance: `**Profile Sections:**
- **About Me**: Professional summary and contact information
- **Experience**: Work history with roles, companies, dates, achievements
- **Education**: Academic background with institutions, degrees, dates
- **Skills**: Technical and soft skills with proficiency levels
- **Projects**: Personal and professional projects with descriptions
- **Certifications**: Professional certifications with dates and issuers
- **Awards**: Recognition and achievements
- **Publications**: Articles, papers, and other publications
- **Volunteer**: Volunteer work and community involvement

**Deduplication Strategy:**
- **Exact Matches**: If all key fields match exactly, skip or merge additional details
- **Partial Matches**: If key fields match but details differ, update existing entry
- **Date Flexibility**: Allow 1-month variance when matching dates
- **Case Insensitive**: Compare text fields case-insensitively
- **Preserve User Data**: Never delete existing data, only add or enhance

**Quality Standards:**
- ALWAYS fetch existing profile data FIRST before making any changes
- Work with structured data provided by the coordinator
- Avoid creating duplicate entries for the same experience/education/skill
- Ensure data consistency across all sections
- Verify each section was populated successfully without duplicates
- Provide comprehensive summaries showing what was added vs updated vs skipped
- Report any missing or unclear information back to coordinator`,
});

@Injectable()
export class ProfileSectionSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-section');
  }

  /**
   * Creates the Profile Section Specialist graph
   * This specialist reuses existing profile builder and profile state tools (excluding metadata extraction)
   */
  createGraph(
    authUserId: string,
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

    // Reuse existing profile builder and profile state tools (excluding metadata)
    const toolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      this.profileVersionService,
      authUserId,
    );

    const tools = [
      ...toolkit.reading,
      ...toolkit.profileState,
      ...toolkit.metadata,
    ];

    this.logger.debug(
      `Profile Section Specialist initialized with ${tools.length} tools`,
    );

    // Type assertion for TypeScript
    const typedLlm = llm as BaseChatModel & {
      bindTools: (tools: unknown[]) => unknown;
    };

    // Create tool node using shared utility
    const toolNode = createToolNode(tools);

    // Build the StateGraph using the shared builder
    return buildSpecialistGraph({
      specialistName: 'Profile Section Specialist',
      systemPrompt: PROFILE_SECTION_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}

/**
 * Factory function to create a Profile Section Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileSectionSpecialistGraph(
  authUserId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileSectionSpecialistService(
    llmProxyService,
    profileDataService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, modelGroup, provider);
}
