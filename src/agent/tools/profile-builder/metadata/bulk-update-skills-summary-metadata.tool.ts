import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkUpdateSkillsSummaryMetadataSchema = z.object({
  fields: z
    .array(
      z.object({
        field: z.string().describe('The metadata field name'),
        value: z.unknown().describe('The new value for this field'),
      }),
    )
    .optional()
    .describe('Optional array of metadata fields to update'),
  highlights: z
    .array(
      z.object({
        index: z.number().describe('The index of the highlight to update'),
        text: z.string().describe('The new text for the highlight'),
      }),
    )
    .optional()
    .describe('Optional array of highlights to update'),
});

export class BulkUpdateSkillsSummaryMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_update_skills_summary_metadata_tool',
      description:
        'Update multiple metadata fields and/or highlights in the Skills Summary section in a single operation. More efficient than calling individual update tools multiple times.',
      schema: bulkUpdateSkillsSummaryMetadataSchema,
      func: ({
        fields,
        highlights,
      }: z.infer<
        typeof bulkUpdateSkillsSummaryMetadataSchema
      >): Promise<string> => {
        const payload: Record<string, unknown> = {
          skillsSummary: {
            operation: 'BULK_UPDATE_METADATA',
            ...(fields &&
              fields.length > 0 && {
                fields: fields.reduce(
                  (acc, { field, value }) => {
                    acc[field] = value;
                    return acc;
                  },
                  {} as Record<string, unknown>,
                ),
              }),
            ...(highlights && highlights.length > 0 && { highlights }),
          },
        };

        const uiAction: UiActionDto = createUiAction(
          'UPDATE_PROFILE_ITEM',
          payload,
        );

        const parts: string[] = [];
        if (fields && fields.length > 0) {
          const fieldsSummary = fields.map(({ field }) => field).join(', ');
          parts.push(`${fields.length} metadata fields (${fieldsSummary})`);
        }
        if (highlights && highlights.length > 0) {
          parts.push(`${highlights.length} highlights`);
        }

        const summary = `Successfully updated ${parts.join(' and ')} in Skills Summary section`;

        return Promise.resolve(
          JSON.stringify({
            summary,
            uiAction,
          }),
        );
      },
    });
  }
}
