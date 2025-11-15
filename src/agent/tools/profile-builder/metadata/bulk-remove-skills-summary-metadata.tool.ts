import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkRemoveSkillsSummaryMetadataSchema = z.object({
  fields: z
    .array(z.string())
    .optional()
    .describe('Optional array of metadata field names to remove'),
  highlightIndices: z
    .array(z.number())
    .optional()
    .describe('Optional array of highlight indices to remove'),
});

export class BulkRemoveSkillsSummaryMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_remove_skills_summary_metadata_tool',
      description:
        'Remove multiple metadata fields and/or highlights from the Skills Summary section in a single operation. More efficient than calling individual remove tools multiple times.',
      schema: bulkRemoveSkillsSummaryMetadataSchema,
      func: ({
        fields,
        highlightIndices,
      }: z.infer<
        typeof bulkRemoveSkillsSummaryMetadataSchema
      >): Promise<string> => {
        const payload: Record<string, unknown> = {
          skillsSummary: {
            operation: 'BULK_REMOVE_METADATA',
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

        const summary = `Successfully removed ${parts.join(' and ')} from Skills Summary section`;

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
