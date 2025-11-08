import { z } from 'zod';
import { createAwardSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createAwardSchema)
    .describe('An array of new award objects to add.'),
});

export class AddNewAwardsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_awards_data_tool',
      description: `Adds one or more new awards to the user's profile. Use this tool for entries that do not have an existing ID.`,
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
      awards: {
        newItems,
        updatedItems: [],
      },
    });

    const summary = `Successfully processed ${newItems.length} new award entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        awards: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
