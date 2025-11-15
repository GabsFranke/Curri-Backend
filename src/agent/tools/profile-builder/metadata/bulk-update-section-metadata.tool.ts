import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkUpdateSectionMetadataSchema = z.object({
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

export class BulkUpdateSectionMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_update_section_metadata_tool',
      description:
        'Update multiple metadata fields and/or highlights in a specific item from any multi-item profile section (experience, education, projects, etc.) in a single operation. More efficient than calling individual update tools multiple times.',
      schema: bulkUpdateSectionMetadataSchema,
      func: ({
        sectionType,
        itemId,
        fields,
        highlights,
      }: z.infer<typeof bulkUpdateSectionMetadataSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'BULK_UPDATE_METADATA',
            itemId,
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

        const summary = `Successfully updated ${parts.join(' and ')} in ${sectionType} item ${itemId}`;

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
