import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addSkillsSummaryMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

export class AddSkillsSummaryMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'add_skills_summary_metadata_field_tool',
      description: 'Add or set a metadata field in the SkillsSummary section',
      schema: addSkillsSummaryMetadataFieldSchema,
      func: ({
        field,
        value,
      }: z.infer<
        typeof addSkillsSummaryMetadataFieldSchema
      >): Promise<string> => {
        const payload: Record<string, unknown> = {
          skillsSummary: {
            operation: 'ADD_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction: UiActionDto = createUiAction(
          'UPDATE_PROFILE_ITEM',
          payload,
        );

        const summary = `Successfully added metadata field "${field}" to SkillsSummary section with value: ${JSON.stringify(value)}`;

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
