import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSkillsSummaryMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveSkillsSummaryMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_skills_summary_metadata_field_tool',
      description: 'Remove a metadata field from the SkillsSummary section',
      schema: removeSkillsSummaryMetadataFieldSchema,
      func: ({
        field,
      }: z.infer<
        typeof removeSkillsSummaryMetadataFieldSchema
      >): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          skillsSummary: {
            operation: 'REMOVE_METADATA_FIELD',
            field,
          },
        });

        const summary = `Successfully removed metadata field "${field}" from SkillsSummary section`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
          }),
        );
      },
    });
  }
}
