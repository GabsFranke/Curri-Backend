import { z } from 'zod';
import { updateExperienceSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  updatedItems: z
    .array(updateExperienceSchema)
    .describe(
      'An array of existing work experience objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateExperienceDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'update_experience_data_tool',
      description: `Updates one or more existing work experience entries in the user's profile. Use this tool for entries that already have an ID.`,
      schema,
    });
  }

  protected executeOperation(args: Record<string, unknown>): {
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
    profileDataUpdate: Record<string, unknown>;
  } {
    const { updatedItems } = args as z.infer<typeof schema>;

    const uiAction = createUiAction('UPDATE_STATE', {
      experience: {
        newItems: [], // No new items in this tool
        updatedItems,
      },
    });

    const summary = `Successfully processed ${updatedItems.length} updated experience entries.`;

    // Return profile data update for artifact storage
    return {
      summary,
      uiAction,
      profileDataUpdate: {
        experience: {
          newItems: [],
          updatedItems,
        },
      },
    };
  }
}
