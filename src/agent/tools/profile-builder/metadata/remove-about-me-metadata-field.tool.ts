import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

export class RemoveAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'RemoveAboutMeMetadataFieldTool',
      description: 'Remove a metadata field from the AboutMe section',
      schema: removeAboutMeMetadataFieldSchema,
      func: ({
        field,
      }: z.infer<typeof removeAboutMeMetadataFieldSchema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload: {
            aboutMe: {
              operation: 'REMOVE_METADATA_FIELD',
              field,
            },
          },
        };

        const summary = `Successfully removed metadata field "${field}" from AboutMe section`;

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
