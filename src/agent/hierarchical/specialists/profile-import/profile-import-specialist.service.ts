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
import { PROFILE_IMPORT_SPECIALIST_ROLE } from '../../prompts/shared/agent-roles.constant';
import { PROFILE_IMPORT_SPECIALIST_CAPABILITIES } from '../../prompts/coordinators/specialist-capabilities/profile-import.constant';

const PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT = buildSpecialistPrompt({
  role: PROFILE_IMPORT_SPECIALIST_ROLE,
  mission:
    'Import resume/CV files and extract structured profile data to populate user profiles comprehensively',
  capabilities: PROFILE_IMPORT_SPECIALIST_CAPABILITIES,
  toolGuidance: `**Available Tools:**
You have access to:
- **get_user_profile**: Fetches the COMPLETE profile in ONE call (USE THIS FIRST!)
- **Profile Reading Tools**: Get specific sections if needed (get_profile_section, get_about_me, etc.)
- **Profile State Tools**: Add/update all profile sections (experience, education, skills, projects, certifications, awards, publications, volunteer, about-me)

**Tool Usage Guidelines:**
- **Think Aloud**: Explain your actions before using tools
- **Read First**: ALWAYS fetch existing profile data before making changes
- **Compare & Deduplicate**: Check for existing entries before adding new ones
- **Update vs Add**: Update existing entries if they match, only add truly new items
- **Metadata-First**: Extract structured facts (metadata) before narrative content
- **Completeness Check**: Verify all sections were populated correctly

**CRITICAL: Deduplication Rules**
- **Experience**: Match by company name + job title
- **Education**: Match by institution + degree + field of study
- **Skills**: Match by skill name (case-insensitive)
- **Projects**: Match by project name + approximate dates
- **Certifications**: Match by certification name + issuer
- **Awards**: Match by award name + issuer
- **Publications**: Match by title + publication venue
- **Volunteer**: Match by organization + role + approximate dates

**Standard Workflow:**
1. **Fetch Existing Profile**: Use get_user_profile to get ALL current profile data in ONE efficient call
2. **Parse Resume**: Extract text and sections from uploaded file
3. **Identify Sections**: Recognize experience, education, skills, projects, etc.
4. **Extract Metadata**: Pull out structured facts (companies, roles, dates, skills, technologies)
5. **Compare & Deduplicate**: For each extracted item:
   - Check if similar item exists in current profile
   - If exists: Update it with new/additional information
   - If new: Add it as a new entry
6. **Populate Profile**: Use profile state tools to add/update data
   - Use update_experience_data for existing work history
   - Use add_new_experience_data only for truly new work history
   - Apply same logic to all other sections
7. **Verify**: Check that all data was imported correctly without duplicates
8. **Complete**: Provide a summary of what was added vs updated and complete the task`,
  additionalGuidance: `**Data Extraction Guidelines:**
- **Experience**: Extract company names, job titles, dates, responsibilities, achievements
- **Education**: Extract institutions, degrees, fields of study, dates, GPA if available
- **Skills**: Extract technical skills, tools, technologies, soft skills
- **Projects**: Extract project names, descriptions, technologies used, dates
- **Certifications**: Extract certification names, issuers, dates
- **Contact Info**: Extract name, email, phone, location, LinkedIn, GitHub

**Deduplication Strategy:**
- **Exact Matches**: If all key fields match exactly, skip or merge additional details
- **Partial Matches**: If key fields match but details differ, update existing entry
- **Date Flexibility**: Allow 1-month variance when matching dates
- **Case Insensitive**: Compare text fields case-insensitively
- **Preserve User Data**: Never delete existing data, only add or enhance

**Quality Standards:**
- ALWAYS fetch existing profile data FIRST before making any changes
- Extract ALL available information from the resume
- Use structured metadata format for all data
- Avoid creating duplicate entries for the same experience/education/skill
- Verify each section was populated successfully without duplicates
- Provide a comprehensive summary showing:
  - Items added (new)
  - Items updated (existing enhanced)
  - Items skipped (duplicates)`,
});

@Injectable()
export class ProfileImportSpecialistService {
  constructor(
    private readonly llmProxyService: LlmProxyService,
    private readonly profileDataService: ProfileDataService,
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('agent/hierarchical/specialists/profile-import');
  }

  /**
   * Creates the Profile Import Specialist graph
   * This specialist reuses existing profile importer tools and profile state tools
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

    // Reuse existing profile state tools for populating imported data
    const profileToolkit = createCompleteProfileBuilderToolkit(
      this.profileDataService,
      this.profileVersionService,
      authUserId,
    );

    const tools = [...profileToolkit.reading, ...profileToolkit.profileState];

    this.logger.debug(
      `Profile Import Specialist initialized with ${tools.length} tools`,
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
      specialistName: 'Profile Import Specialist',
      systemPrompt: PROFILE_IMPORT_SPECIALIST_SYSTEM_PROMPT,
      tools,
      typedLlm,
      toolNode,
      logger: this.logger,
      parentCoordinator: 'profiling_coordinator',
    });
  }
}

/**
 * Factory function to create a Profile Import Specialist graph
 * This is the recommended way to create specialist subgraphs for use in coordinators
 */
export function createProfileImportSpecialistGraph(
  authUserId: string,
  llmProxyService: LlmProxyService,
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  logger: LoggerService,
  modelGroup: 'quality' | 'fast' = 'quality',
  provider?: string,
): Runnable {
  const service = new ProfileImportSpecialistService(
    llmProxyService,
    profileDataService,
    profileVersionService,
    logger,
  );
  return service.createGraph(authUserId, modelGroup, provider);
}
