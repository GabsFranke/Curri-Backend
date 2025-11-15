import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkAddAboutMeMetadataSchema = z.object({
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
    .describe('Optional array of achievement highlights to add'),
});

export class BulkAddAboutMeMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_add_about_me_metadata_tool',
      description:
        'Add multiple metadata fields and/or highlights to the About Me section in a single operation. More efficient than calling individual add tools multiple times.',
      schema: bulkAddAboutMeMetadataSchema,
      func: ({
        fields,
        highlights,
      }: z.infer<typeof bulkAddAboutMeMetadataSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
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

        const summary = `Successfully added ${fields.length} metadata fields (${fieldsSummary})${highlightsSummary} to About Me section`;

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
