import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkRemoveSectionMetadataSchema = z.object({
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
    .array(z.string())
    .optional()
    .describe('Optional array of metadata field names to remove'),
  highlightIndices: z
    .array(z.number())
    .optional()
    .describe('Optional array of highlight indices to remove'),
});

export class BulkRemoveSectionMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_remove_section_metadata_tool',
      description:
        'Remove multiple metadata fields and/or highlights from a specific item in any multi-item profile section (experience, education, projects, etc.) in a single operation. More efficient than calling individual remove tools multiple times.',
      schema: bulkRemoveSectionMetadataSchema,
      func: ({
        sectionType,
        itemId,
        fields,
        highlightIndices,
      }: z.infer<typeof bulkRemoveSectionMetadataSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          [sectionType]: {
            operation: 'BULK_REMOVE_METADATA',
            itemId,
            ...(fields && fields.length > 0 && { fields }),
            ...(highlightIndices &&
              highlightIndices.length > 0 && { highlightIndices }),
          },
        };

        const uiAction: UiActionDto = createUiAction(
          'UPDATE_PROFILE_ITEM',
          payload,
        );

        const parts: string[] = [];
        if (fields && fields.length > 0) {
          parts.push(`${fields.length} metadata fields (${fields.join(', ')})`);
        }
        if (highlightIndices && highlightIndices.length > 0) {
          parts.push(`${highlightIndices.length} highlights`);
        }

        const summary = `Successfully removed ${parts.join(' and ')} from ${sectionType} item ${itemId}`;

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
