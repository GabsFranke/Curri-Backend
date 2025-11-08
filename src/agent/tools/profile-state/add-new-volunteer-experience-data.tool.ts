import { z } from 'zod';
import { createVolunteerExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createVolunteerExperienceSchema)
    .describe('An array of new volunteer experience objects to add.'),
});

export class AddNewVolunteerExperienceDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_volunteer_experience_data_tool',
      description: `Adds one or more new volunteer experiences to the user's profile. Use this tool for entries that do not have an existing ID.`,
      schema,
    });
  }

  protected executeOperation(args: Record<string, unknown>): {
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
    profileDataUpdate: Record<string, unknown>;
  } {
    const { newItems } = args as z.infer<typeof schema>;

    const uiAction = createUiAction('UPDATE_STATE', {
      volunteerExperience: {
        newItems,
        updatedItems: [],
      },
    });

    const summary = `Successfully processed ${newItems.length} new volunteer experience entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        volunteerExperience: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
