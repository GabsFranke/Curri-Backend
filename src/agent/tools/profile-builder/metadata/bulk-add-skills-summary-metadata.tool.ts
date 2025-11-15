import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkAddSkillsSummaryMetadataSchema = z.object({
  fields: z
    .array(
      z.object({
        field: z.string().describe('The metadata field name'),
        value: z.unknown().describe('The value to set for this field'),
      }),
    )
    .describe('Array of metadata fields to add'),
  highlights: z
    .array(z.string())
    .optional()
    .describe('Optional array of skill highlights to add'),
});

export class BulkAddSkillsSummaryMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_add_skills_summary_metadata_tool',
      description:
        'Add multiple metadata fields and/or highlights to the Skills Summary section in a single operation. More efficient than calling individual add tools multiple times.',
      schema: bulkAddSkillsSummaryMetadataSchema,
      func: ({
        fields,
        highlights,
      }: z.infer<
        typeof bulkAddSkillsSummaryMetadataSchema
      >): Promise<string> => {
        const payload: Record<string, unknown> = {
          skillsSummary: {
            operation: 'BULK_ADD_METADATA',
            fields: fields.reduce(
              (acc, { field, value }) => {
                acc[field] = value;
                return acc;
              },
              {} as Record<string, unknown>,
            ),
            ...(highlights && highlights.length > 0 && { highlights }),
          },
        };

        const uiAction: UiActionDto = createUiAction(
          'UPDATE_PROFILE_ITEM',
          payload,
        );

        const fieldsSummary = fields
          .map(({ field }) => field)
          .join(', ');
        const highlightsSummary = highlights
          ? ` and ${highlights.length} highlights`
          : '';

        const summary = `Successfully added ${fields.length} metadata fields (${fieldsSummary})${highlightsSummary} to Skills Summary section`;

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
