import { z } from 'zod';
import { updateSkillSchema } from '../../schemas/user-profile-for-import.schema';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseProfileStateTool } from './base-profile-state-tool';

const schema = z.object({
  updatedItems: z
    .array(updateSkillSchema)
    .describe(
      'An array of existing skill objects to update. Each item MUST have an ID.',
    ),
});

export class UpdateSkillsDataTool extends BaseProfileStateTool {
  constructor() {
    super({
      name: 'update_skills_data_tool',
      description: `Updates one or more existing skills in the user's profile. Use this tool for entries that already have an ID.`,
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
      skills: {
        newItems: [],
        updatedItems,
      },
    });

    const summary = `Successfully processed ${updatedItems.length} updated skill entries.`;

    return {
      summary,
      uiAction,
      profileDataUpdate: {
        skills: {
          newItems: [],
          updatedItems,
        },
      },
    };
  }
}
