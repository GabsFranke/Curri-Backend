import { z } from 'zod';
import { updateEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { CreatorType } from '@prisma/client';

const schema = z.object({
  updatedItems: z
    .array(updateEducationSchema)
    .describe(
      'An array of existing education objects to update. Each item MUST have an ID.',
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context to help users understand the action. ' +
        'Example: "Updating your education at Stanford University"',
    ),
});

type UpdateEducationItem = z.infer<typeof updateEducationSchema>;

// Profile Item as sent to UI
interface UiProfileItem extends UpdateEducationItem {
  id: string;
  canonical_id: string;
  version: number;
}

export class UpdateEducationDataTool extends BaseProfileStateTool {
  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
  ) {
    super(profileVersionService, auth0UserId, {
      name: 'update_education_data_tool',
      description: `Updates one or more existing education entries in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
    });
  }

  protected async executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }> {
    const { updatedItems } = schema.parse(args);

    const sectionType = this.getSectionType('education');
    const results = {
      updated: [] as UiProfileItem[],
      skipped: [] as UiProfileItem[],
    };

    // Fail before writing anything when an id belongs to no item of this user
    await this.assertItemsExist(
      sectionType,
      updatedItems.map((item) => item.id),
    );

    let droppedEvidence = '';

    for (const updatedItem of updatedItems) {
      const canonicalId = updatedItem.id;

      if (!canonicalId) {
        this.logger.warn('Update item missing ID, skipping');
        results.skipped.push(updatedItem as unknown as UiProfileItem);
        continue;
      }

      try {
        // Get existing data (draft takes priority over active)
        const existingData = await this.getExistingData(
          canonicalId,
          sectionType,
        );

        // Merge updated data with existing data (metadata keys are merged, not replaced)
        const mergedData = this.mergeProfileData(existingData, updatedItem);

        const transformedData = this.transformMetadataForStorage(mergedData);
        const draftVersion =
          await this.profileVersionService.createDraftVersion({
            userId: this.auth0UserId,
            sectionType,
            data: transformedData,
            createdBy: CreatorType.AGENT,
            canonicalId,
          });

        droppedEvidence += this.droppedEvidenceNote(
          updatedItem as Record<string, unknown>,
          mergedData,
        );

        results.updated.push({
          ...(draftVersion.data as unknown as UpdateEducationItem),
          canonical_id: draftVersion.canonical_id,
          version: draftVersion.version,
          id: draftVersion.id,
        });
      } catch (error) {
        this.logger.error(
          `Failed to create draft for canonical_id ${canonicalId}:`,
          String(error),
        );
        results.skipped.push(updatedItem as unknown as UiProfileItem);
      }
    }

    const uiAction = createUiAction('PROFILE_ITEMS_STAGED', {
      section: 'education',
      updated: results.updated,
      skipped: results.skipped,
    });

    const summary = `Updated ${results.updated.length} education item(s), skipped ${results.skipped.length} item(s).${droppedEvidence}`;

    return {
      summary,
      uiAction,
    };
  }
}
