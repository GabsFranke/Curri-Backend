import { z } from 'zod';
import { createExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createExperienceSchema)
    .describe('An array of new work experience objects to add.'),
});

export class AddNewExperienceDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_experience_data_tool',
      description: `Adds one or more new work experience entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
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
      experience: {
        newItems,
        updatedItems: [], // No updates in this tool
      },
    });

    const summary = `Successfully processed ${newItems.length} new experience entries.`;

    // Return profile data update for artifact storage
    return {
      summary,
      uiAction,
      profileDataUpdate: {
        experience: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
