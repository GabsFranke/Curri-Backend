import { StructuredTool } from '@langchain/core/tools';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import {
  BulkAddAboutMeMetadataTool,
  BulkUpdateAboutMeMetadataTool,
  BulkRemoveAboutMeMetadataTool,
  BulkAddSectionMetadataTool,
  BulkUpdateSectionMetadataTool,
  BulkRemoveSectionMetadataTool,
} from '../metadata';

/**
 * Creates a toolkit with all bulk metadata tools
 * These tools allow adding/updating/removing metadata fields in a single operation
 * Much more efficient than single-field operations
 */
export function createBulkMetadataToolkit(
  profileVersionService: ProfileVersionService,
  auth0UserId: string,
): StructuredTool[] {
  return [
    // AboutMe bulk operations
    new BulkAddAboutMeMetadataTool(profileVersionService, auth0UserId),
    new BulkUpdateAboutMeMetadataTool(profileVersionService, auth0UserId),
    new BulkRemoveAboutMeMetadataTool(profileVersionService, auth0UserId),

    // Multi-item sections bulk operations
    new BulkAddSectionMetadataTool(profileVersionService, auth0UserId),
    new BulkUpdateSectionMetadataTool(profileVersionService, auth0UserId),
    new BulkRemoveSectionMetadataTool(profileVersionService, auth0UserId),
  ];
}
