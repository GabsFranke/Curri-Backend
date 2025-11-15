import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { UiActionDto } from '../../../dto/ui-action.dto';
import { createUiAction } from '../../../dto/ui-action.factory';

const bulkRemoveAboutMeMetadataSchema = z.object({
  fields: z
    .array(z.string())
    .optional()
    .describe('Optional array of metadata field names to remove'),
  highlightIndices: z
    .array(z.number())
    .optional()
    .describe('Optional array of highlight indices to remove'),
});

export class BulkRemoveAboutMeMetadataTool extends DynamicStructuredTool {
  constructor() {
    super({
      name: 'bulk_remove_about_me_metadata_tool',
      description:
        'Remove multiple metadata fields and/or highlights from the About Me section in a single operation. More efficient than calling individual remove tools multiple times.',
      schema: bulkRemoveAboutMeMetadataSchema,
      func: ({
        fields,
        highlightIndices,
      }: z.infer<typeof bulkRemoveAboutMeMetadataSchema>): Promise<string> => {
        const payload: Record<string, unknown> = {
          aboutMe: {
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

        const summary = `Successfully removed ${parts.join(' and ')} from About Me section`;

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
