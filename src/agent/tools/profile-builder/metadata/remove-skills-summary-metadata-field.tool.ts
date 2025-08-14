import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeSkillsSummaryMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveSkillsSummaryMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveSkillsSummaryMetadataFieldTool',
      description: 'Remove a metadata field from the SkillsSummary section',
      schema: removeSkillsSummaryMetadataFieldSchema,
      func: ({
        field,
      }: z.infer<
        typeof removeSkillsSummaryMetadataFieldSchema
      >): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            skillsSummary: {
              operation: 'REMOVE_METADATA_FIELD',
              field,
            },
          },
        };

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
