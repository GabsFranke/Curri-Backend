import { z } from 'zod';
import { createCertificationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  newItems: z
    .array(createCertificationSchema)
    .describe('An array of new certification objects to add.'),
});

export class AddNewCertificationsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'add_new_certifications_data_tool',
      description: `Adds one or more new certifications to the user's profile. Use this tool for entries that do not have an existing ID.`,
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
      certifications: {
        newItems,
        updatedItems: [],
      },
    });

    const summary = `Successfully processed ${newItems.length} new certification entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        certifications: {
          newItems,
          updatedItems: [],
        },
      },
    };
  }
}
