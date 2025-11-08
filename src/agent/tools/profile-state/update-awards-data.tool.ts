import { z } from 'zod';
import { updateAwardSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  updatedItems: z
    .array(updateAwardSchema)
    .describe(
      'An array of existing award objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateAwardsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'update_awards_data_tool',
      description: `Updates one or more existing awards in the user's profile. Use this tool for entries that already have an ID.`,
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
      awards: {
        newItems: [],
        updatedItems,
      },
    });

    const summary = `Successfully processed ${updatedItems.length} updated award entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        awards: {
          newItems: [],
          updatedItems,
        },
      },
    };
  }
}
