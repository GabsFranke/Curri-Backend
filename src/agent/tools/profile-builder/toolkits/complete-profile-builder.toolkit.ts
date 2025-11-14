import { ProfileDataService } from 'src/profile-data/profile-data.service';
import {
  // Profile Reading Tools
  GetAboutMeTool,
  GetSkillsSummaryTool,
  GetProfileSectionTool,
  ListProfileSectionItemsTool,
  GetSectionItemTool,
  createAllMetadataFieldsToolkit,
} from '../index';
import {
  // Profile State Toolkits
  createCompleteProfileToolkit,
} from '../../profile-state/toolkits';
import {
  // Metadata & Highlights Toolkits
  createSingleRecordMetadataToolkit,
  createMultiItemMetadataToolkit,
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
   */
  metadata: Array<ReturnType<typeof createAllMetadataFieldsToolkit>[number]>;
}

/**
 * Creates a complete toolkit with all Profile Builder tools
 *
 * @param profileDataService - Service for profile data operations
 * @param authUserId - Authenticated user ID
 * @returns Complete toolkit with reading, state, and metadata tools
 */
export function createCompleteProfileBuilderToolkit(
  profileDataService: ProfileDataService,
  authUserId: string,
): ProfileBuilderToolkit {
  // Profile Reading Tools (Phase 1)
  const readingTools = [
    new GetAboutMeTool(profileDataService, authUserId),
    new GetSkillsSummaryTool(profileDataService, authUserId),
    new GetProfileSectionTool(profileDataService, authUserId),
    new ListProfileSectionItemsTool(profileDataService, authUserId),
    new GetSectionItemTool(profileDataService, authUserId),
  ];

  // Profile State Management Tools (Phase 2)
  const profileStateTools = createCompleteProfileToolkit();

  // Metadata & Highlights Tools (Phase 3)
  const singleRecordMetadataTools = createSingleRecordMetadataToolkit();
  const multiItemMetadataTools = createMultiItemMetadataToolkit();

  const metadataTools = [
    ...singleRecordMetadataTools,
    ...multiItemMetadataTools,
  ];

  return {
    reading: readingTools,
    profileState: profileStateTools,
    metadata: metadataTools,
  };
}

/**
 * Creates a focused toolkit for profile analysis workflows
 * Includes reading tools and metadata tools, excludes heavy CRUD operations
 *
 * @param profileDataService - Service for profile data operations
 * @param authUserId - Authenticated user ID
 * @returns Focused toolkit for analysis and optimization
 */
export function createProfileAnalysisToolkit(
  profileDataService: ProfileDataService,
  authUserId: string,
) {
  const readingTools = [
    new GetAboutMeTool(profileDataService, authUserId),
    new GetSkillsSummaryTool(profileDataService, authUserId),
    new GetProfileSectionTool(profileDataService, authUserId),
    new ListProfileSectionItemsTool(profileDataService, authUserId),
    new GetSectionItemTool(profileDataService, authUserId),
  ];

  const metadataTools = [
    ...createSingleRecordMetadataToolkit(),
    ...createMultiItemMetadataToolkit(),
  ];

  return [...readingTools, ...metadataTools];
}

/**
 * Creates a toolkit focused on content creation workflows
 * Includes reading tools and profile state tools for adding new content
 *
 * @param profileDataService - Service for profile data operations
 * @param authUserId - Authenticated user ID
 * @returns Toolkit optimized for content creation
 */
export function createProfileCreationToolkit(
  profileDataService: ProfileDataService,
  authUserId: string,
) {
  const readingTools = [
    new GetAboutMeTool(profileDataService, authUserId),
    new GetSkillsSummaryTool(profileDataService, authUserId),
    new GetProfileSectionTool(profileDataService, authUserId),
    new ListProfileSectionItemsTool(profileDataService, authUserId),
    new GetSectionItemTool(profileDataService, authUserId),
  ];

  const profileStateTools = createCompleteProfileToolkit();

  return [...readingTools, ...profileStateTools];
}
