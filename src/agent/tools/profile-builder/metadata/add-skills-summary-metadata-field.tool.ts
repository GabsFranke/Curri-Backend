import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { addSkillsSummaryMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class AddSkillsSummaryMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddSkillsSummaryMetadataFieldTool',
      description: 'Add or set a metadata field in the SkillsSummary section',
      schema: addSkillsSummaryMetadataFieldSchema,
      func: ({
        field,
        value,
      }: z.infer<
        typeof addSkillsSummaryMetadataFieldSchema
      >): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            skillsSummary: {
              operation: 'ADD_METADATA_FIELD',
              field,
              value,
            },
          },
        };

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
