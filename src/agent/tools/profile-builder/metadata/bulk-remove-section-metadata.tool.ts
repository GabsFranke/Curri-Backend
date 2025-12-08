import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

const bulkRemoveSectionMetadataSchema = z.object({
  sectionType: z
    .enum([
      'experience',
      'education',
      'projects',
      'certifications',
      'awards',
      'publications',
      'volunteer',
    ])
    .describe('The type of profile section'),
  canonicalId: z
    .string()
    .describe('The canonical ID of the specific item in the section'),
  metadataKeys: z
    .array(z.string())
    .describe('Array of metadata field keys to remove from the item'),
});

export class BulkRemoveSectionMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_remove_section_metadata_tool',
      description:
        'Remove metadata fields from a specific item in any multi-item profile section (experience, education, projects, etc.). Metadata is a JSON object that can store additional structured information.',
      schema: bulkRemoveSectionMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { sectionType, canonicalId, metadataKeys } = args as z.infer<
      typeof bulkRemoveSectionMetadataSchema
    >;

    const prismaSection = this.getSectionType(sectionType);

    // Get existing data (check drafts first, then active)
    let currentData: Record<string, unknown> = {};
    try {
      const existingProfile =
        await this.profileVersionService.getProfileWithDrafts(
          this.auth0UserId,
          prismaSection,
        );

      // Find existing item (check drafts first, then active)
      const existingDraft = existingProfile.drafts.find(
        (d) => d.canonical_id === canonicalId,
      );
      const existingActive = existingProfile.active.find(
        (a) => a.canonical_id === canonicalId,
      );

      if (existingDraft) {
        const data = existingDraft.data;
        currentData =
          typeof data === 'object' && data !== null
            ? (data as Record<string, unknown>)
            : {};
      } else if (existingActive) {
        const data = existingActive.data;
        currentData =
          typeof data === 'object' && data !== null
            ? (data as Record<string, unknown>)
            : {};
      } else {
        throw new Error(
          `Cannot remove metadata from non-existent item: ${canonicalId}`,
        );
      }
    } catch {
      throw new Error(
        `Cannot remove metadata from non-existent item: ${canonicalId}`,
      );
    }

    // Remove metadata keys
    const newMetadata = {
      ...((currentData.metadata as Record<string, unknown>) || {}),
    };
    for (const key of metadataKeys) {
      delete newMetadata[key];
    }

    const newData = {
      ...currentData,
      metadata: newMetadata,
    };

    // Create draft version
    const draftVersion = await this.profileVersionService.createDraftVersion({
      userId: this.auth0UserId,
      sectionType: prismaSection,
      data: newData as JsonValue,
      createdBy: CreatorType.AGENT,
      canonicalId,
    });

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: sectionType,
      updated: [
        {
          ...(typeof draftVersion.data === 'object' &&
          draftVersion.data !== null
            ? (draftVersion.data as Record<string, unknown>)
            : {}),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        },
      ],
    });

    const summary = `Removed ${metadataKeys.length} metadata field(s) (${metadataKeys.join(', ')}) from ${sectionType} item as draft`;

    return { summary, uiAction };
  }
}
