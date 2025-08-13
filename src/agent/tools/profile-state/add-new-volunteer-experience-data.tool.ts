import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { createVolunteerExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';

const schema = z.object({
  newItems: z
    .array(createVolunteerExperienceSchema)
    .describe('An array of new volunteer experience objects to add.'),
});

export class AddNewVolunteerExperienceDataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'AddNewVolunteerExperienceDataTool',
      description: `Adds one or more new volunteer experiences to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
      func: ({ newItems }: z.infer<typeof schema>): Promise<string> => {
        const uiAction: UiActionDto = {
          type: 'UPDATE_STATE',
          payload: {
            volunteerExperience: {
              newItems,
              updatedItems: [], // No updates in this tool
            },
          },
        };

        const summary = `Successfully processed ${newItems.length} new volunteer experience entries.`;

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
