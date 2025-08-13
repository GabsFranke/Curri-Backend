import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateSkillsSummaryMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';

export class UpdateSkillsSummaryMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateSkillsSummaryMetadataFieldTool',
      description:
        'Update an existing metadata field in the SkillsSummary section',
      schema: updateSkillsSummaryMetadataFieldSchema,
      func: ({
        field,
        value,
      }: z.infer<
        typeof updateSkillsSummaryMetadataFieldSchema
      >): Promise<string> => {
        const payload: Record<string, unknown> = {
          skillsSummary: {
            operation: 'UPDATE_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload,
        };

        const summary = `Successfully updated metadata field "${field}" in SkillsSummary section to: ${JSON.stringify(value)}`;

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
