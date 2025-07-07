import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { updateVolunteerExperienceSchema } from '../../schemas/user-profile-for-import.schema';

const schema = z.object({
  updatedItems: z
    .array(updateVolunteerExperienceSchema)
    .describe(
      'An array of existing volunteer experience objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateVolunteerExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'UpdateVolunteerExperienceDataTool',
      description: `Updates one or more existing volunteer experiences in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
      func: ({ updatedItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction = {
          type: 'UPDATE_STATE',
          payload: {
            volunteerExperience: {
              newItems: [], // No new items in this tool
              updatedItems,
            },
          },
        };

        const summary = `Successfully processed ${updatedItems.length} updated volunteer experience entries.`;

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
