import { z } from 'zod';
import { createUiAction } from '../../../dto/ui-action.factory';
import { BaseMetadataTool } from './base-metadata-tool';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';

const bulkUpdateSectionMetadataSchema = z.object({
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
  metadata: z
    .array(
      z.object({
        key: z.string().describe('Metadata key'),
        value: z
          .unknown()
          .describe(
            'Metadata value - can be any JSON value: string, number, boolean, array, or object',
          ),
      }),
    )
    .describe('Metadata as array of key-value pairs to update in the item'),
});

export class BulkUpdateSectionMetadataTool extends BaseMetadataTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'bulk_update_section_metadata_tool',
      description:
        'Update metadata fields in a specific item from any multi-item profile section (experience, education, projects, etc.). Metadata is a JSON object that can store additional structured information.',
      schema: bulkUpdateSectionMetadataSchema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { sectionType, canonicalId, metadata } = args as z.infer<
      typeof bulkUpdateSectionMetadataSchema
    >;

    // Convert array format to record format
    // Values can be any JSON type
    const metadataRecord: Record<string, unknown> = {};
    metadata.forEach((item) => {
      metadataRecord[item.key] = item.value;
    });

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
      }
    } catch {
      // Item doesn't exist yet, will create new one with metadata
    }

    // Normalize existing metadata to handle legacy array-like structure
    const existingMetadata =
      (currentData.metadata as Record<string, unknown>) || {};
    const normalizedMetadata = this.normalizeMetadata(existingMetadata);

    // Update metadata (merge with existing)
    const newData = {
      ...currentData,
      metadata: {
        ...normalizedMetadata,
        ...metadataRecord,
      },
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

    const fieldCount = metadata.length;
    const fieldsSummary = metadata
      .map((m) => `${m.key}: ${String(m.value)}`)
      .join(', ');

    const summary = `Updated ${fieldCount} metadata field(s) (${fieldsSummary}) in ${sectionType} item as draft`;

    return { summary, uiAction };
  }
}
