import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { UiActionDto } from '../../../dto/ui-action.dto';

export class UpdateAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateAboutMeMetadataFieldTool',
      description: 'Update an existing metadata field in the AboutMe section',
      schema: updateAboutMeMetadataFieldSchema,
      func: ({
        field,
        value,
      }: z.infer<typeof updateAboutMeMetadataFieldSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
            operation: 'UPDATE_METADATA_FIELD',
            field,
            value,
          },
        };

        const uiAction: UiActionDto = {
          type: 'UPDATE_PROFILE_ITEM',
          payload,
        };

        const summary = `Successfully updated metadata field "${field}" in AboutMe section to: ${JSON.stringify(value)}`;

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
