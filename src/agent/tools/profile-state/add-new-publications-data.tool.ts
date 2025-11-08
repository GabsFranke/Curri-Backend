import { z } from 'zod';
import { createPublicationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createPublicationSchema)
    .describe('An array of new publication objects to add.'),
});

export class AddNewPublicationsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_publications_data_tool',
      description: `Adds one or more new publications to the user's profile. Use this tool for entries that do not have an existing ID.`,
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
      publications: {
        newItems,
        updatedItems: [],
      },
    });

    const summary = `Successfully processed ${newItems.length} new publication entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        publications: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
