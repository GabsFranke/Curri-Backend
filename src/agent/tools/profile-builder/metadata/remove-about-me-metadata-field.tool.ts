import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { removeAboutMeMetadataFieldSchema } from '../../../schemas/profile-metadata-highlights.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';

export class RemoveAboutMeMetadataFieldTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'remove_about_me_metadata_field_tool',
      description:
        'Remove a metadata field from the AboutMe section. ' +
        'Provide a user_facing_msg parameter to display a clear message to the user.',
      schema: removeAboutMeMetadataFieldSchema,
      func: ({
        field,
        user_facing_msg,
      }: z.infer<typeof removeAboutMeMetadataFieldSchema>): Promise<string> => {
        const uiAction = createUiAction('UPDATE_PROFILE_ITEM', {
          aboutMe: {
            operation: 'REMOVE_METADATA_FIELD',
            field,
          },
        });

        const summary = `Successfully removed metadata field "${field}" from AboutMe section`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
            user_facing_msg,
          }),
        );
      },
    });
  }
}
