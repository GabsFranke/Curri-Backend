import { ProfileVersionService } from 'src/profile-data/profile-version.service';
import {
  // Profile Reading Tools
  GetAboutMeTool,
  GetSkillsSummaryTool,
  GetProfileSectionTool,
  ListProfileSectionItemsTool,
  GetSectionItemTool,
} from '../index';
import { GetUserProfileTool } from '../../get_user_profile_tool';
import {
  // Profile State Toolkits
  createCompleteProfileToolkit,
} from '../../profile-state/toolkits';
import {
  // Metadata & Highlights Toolkits
  createBulkMetadataToolkit,
} from './index';

/**
 * Complete Profile Builder Toolkit
 * Combines all profile reading, state management, and metadata tools
 * for comprehensive profile building and optimization workflows
 */
export interface ProfileBuilderToolkit {
  /**
   * Profile reading tools for analyzing current state
   */
  reading: Array<
    | GetUserProfileTool
    | GetAboutMeTool
    | GetSkillsSummaryTool
    | GetProfileSectionTool
    | ListProfileSectionItemsTool
    | GetSectionItemTool
  >;

  /**
   * Profile state management tools for CRUD operations
   */
  profileState: ReturnType<typeof createCompleteProfileToolkit>;

  /**
   * Metadata and highlights tools for surgical updates
   * Uses bulk operations for efficiency
   */
  metadata: Array<ReturnType<typeof createBulkMetadataToolkit>[number]>;
}

/**
 * Creates a complete toolkit with all Profile Builder tools
 *
 * @param profileVersionService - Service for profile version operations
 * @param authUserId - Authenticated user ID
 * @returns Complete toolkit with reading, state, and metadata tools
 */
export function createCompleteProfileBuilderToolkit(
  profileVersionService: ProfileVersionService,
  authUserId: string,
): ProfileBuilderToolkit {
  // Profile Reading Tools (Phase 1) - Now using ProfileVersionService
  const readingTools = [
    new GetUserProfileTool(profileVersionService, authUserId),
    new GetAboutMeTool(profileVersionService, authUserId),
    new GetSkillsSummaryTool(profileVersionService, authUserId),
    new GetProfileSectionTool(profileVersionService, authUserId),
    new ListProfileSectionItemsTool(profileVersionService, authUserId),
    new GetSectionItemTool(profileVersionService, authUserId),
  ];

  // Profile State Management Tools (Phase 2)
  const profileStateTools = createCompleteProfileToolkit(
    profileVersionService,
    authUserId,
  );

  // Metadata & Highlights Tools (Phase 3)
  // Use bulk tools for efficiency
  const metadataTools = createBulkMetadataToolkit(
    profileVersionService,
    authUserId,
  );

  return {
    reading: readingTools,
    profileState: profileStateTools,
    metadata: metadataTools,
  };
}
