import { z } from 'zod';
import { createEducationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createEducationSchema)
    .describe('An array of new education objects to add.'),
});

export class AddNewEducationDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_education_data_tool',
      description: `Adds one or more new education entries to the user's profile. Use this tool for entries that do not have an existing ID.`,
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
      education: {
        newItems,
        updatedItems: [],
      },
    });

    const summary = `Successfully processed ${newItems.length} new education entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        education: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
