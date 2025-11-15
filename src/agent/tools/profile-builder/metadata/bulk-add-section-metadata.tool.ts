import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkAddSectionMetadataSchema = z.object({
  sectionType: z
    .enum([
      'experience',
      'education',
      'projects',
      'certifications',
      'awards',
      'publications',
      'volunteer',
    ])
    .describe('The type of profile section'),
  itemId: z.string().describe('The ID of the specific item in the section'),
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

export class BulkAddSectionMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_add_section_metadata_tool',
      description:
        'Add multiple metadata fields and/or highlights to a specific item in any multi-item profile section (experience, education, projects, etc.) in a single operation. More efficient than calling individual add tools multiple times.',
      schema: bulkAddSectionMetadataSchema,
      func: ({
        sectionType,
        itemId,
        fields,
        highlights,
      }: z.infer<typeof bulkAddSectionMetadataSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'BULK_ADD_METADATA',
            itemId,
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

        const summary = `Successfully added ${fields.length} metadata fields (${fieldsSummary})${highlightsSummary} to ${sectionType} item ${itemId}`;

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
