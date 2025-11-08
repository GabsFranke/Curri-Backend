import { z } from 'zod';
import { updateCertificationSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  updatedItems: z
    .array(updateCertificationSchema)
    .describe(
      'An array of existing certification objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateCertificationsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'update_certifications_data_tool',
      description: `Updates one or more existing certifications in the user's profile. Use this tool for entries that already have an ID.`,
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
      certifications: {
        newItems: [],
        updatedItems,
      },
    });

    const summary = `Successfully processed ${updatedItems.length} updated certification entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        certifications: {
          newItems: [],
          updatedItems,
        },
      },
    };
  }
}
