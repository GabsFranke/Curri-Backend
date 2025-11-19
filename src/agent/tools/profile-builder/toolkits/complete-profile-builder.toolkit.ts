import { ProfileDataService } from 'src/profile-data/profile-data.service';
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
  createSingleRecordMetadataToolkit,
  createMultiItemMetadataToolkit,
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
   * Uses bulk operations by default for efficiency
   */
  metadata: Array<ReturnType<typeof createBulkMetadataToolkit>[number]>;

  /**
   * Legacy single-field metadata tools (kept for backward compatibility)
   */
  legacyMetadata?: {
    singleRecord: ReturnType<typeof createSingleRecordMetadataToolkit>;
    multiItem: ReturnType<typeof createMultiItemMetadataToolkit>;
  };
}

/**
 * Creates a complete toolkit with all Profile Builder tools
 *
 * @param profileDataService - Service for profile data operations (deprecated, kept for compatibility)
 * @param profileVersionService - Service for profile version operations
 * @param authUserId - Authenticated user ID
 * @param useBulkTools - Whether to use bulk tools (default: true for efficiency)
 * @returns Complete toolkit with reading, state, and metadata tools
 */
export function createCompleteProfileBuilderToolkit(
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  authUserId: string,
  useBulkTools: boolean = true,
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
  // Use bulk tools by default for efficiency (9 tools vs 18 single-field tools)
  const metadataTools = useBulkTools
    ? createBulkMetadataToolkit()
    : [
        ...createSingleRecordMetadataToolkit(),
        ...createMultiItemMetadataToolkit(),
      ];

  return {
    reading: readingTools,
    profileState: profileStateTools,
    metadata: metadataTools,
    ...(useBulkTools && {
      legacyMetadata: {
        singleRecord: createSingleRecordMetadataToolkit(),
        multiItem: createMultiItemMetadataToolkit(),
      },
    }),
  };
}

/**
 * Creates a focused toolkit for profile analysis workflows
 * Includes reading tools and metadata tools, excludes heavy CRUD operations
 *
 * @param profileVersionService - Service for profile version operations
 * @param authUserId - Authenticated user ID
 * @param useBulkTools - Whether to use bulk tools (default: true for efficiency)
 * @returns Focused toolkit for analysis and optimization
 */
export function createProfileAnalysisToolkit(
  profileVersionService: ProfileVersionService,
  authUserId: string,
  useBulkTools: boolean = true,
) {
  const readingTools = [
    new GetUserProfileTool(profileVersionService, authUserId),
    new GetAboutMeTool(profileVersionService, authUserId),
    new GetSkillsSummaryTool(profileVersionService, authUserId),
    new GetProfileSectionTool(profileVersionService, authUserId),
    new ListProfileSectionItemsTool(profileVersionService, authUserId),
    new GetSectionItemTool(profileVersionService, authUserId),
  ];

  const metadataTools = useBulkTools
    ? createBulkMetadataToolkit()
    : [
        ...createSingleRecordMetadataToolkit(),
        ...createMultiItemMetadataToolkit(),
      ];

  return [...readingTools, ...metadataTools];
}

/**
 * Creates a toolkit focused on content creation workflows
 * Includes reading tools and profile state tools for adding new content
 *
 * @param profileDataService - Service for profile data operations (deprecated, kept for compatibility)
 * @param profileVersionService - Service for profile version operations
 * @param authUserId - Authenticated user ID
 * @returns Toolkit optimized for content creation
 */
export function createProfileCreationToolkit(
  profileDataService: ProfileDataService,
  profileVersionService: ProfileVersionService,
  authUserId: string,
) {
  const readingTools = [
    new GetUserProfileTool(profileVersionService, authUserId),
    new GetAboutMeTool(profileVersionService, authUserId),
    new GetSkillsSummaryTool(profileVersionService, authUserId),
    new GetProfileSectionTool(profileVersionService, authUserId),
    new ListProfileSectionItemsTool(profileVersionService, authUserId),
    new GetSectionItemTool(profileVersionService, authUserId),
  ];

  const profileStateTools = createCompleteProfileToolkit(
    profileVersionService,
    authUserId,
  );

  return [...readingTools, ...profileStateTools];
}
