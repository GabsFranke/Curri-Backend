import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../cv/cv.service';
import { Logger } from '@nestjs/common';
import { getErrorMessage } from '../../common/utils/error.utils';
import { CvPreviewContentSchema } from '../schemas/cv-preview-content.schema';

const CreateCvDraftToolSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template the user has selected.'),
  cv_name: z
    .string()
    .describe(
      'A descriptive name for the new CV, inferred from the user request (e.g., "Software Engineer CV").',
    ),
  job_description: z
    .string()
    .optional()
    .describe(
      'Any job description text provided by the user that the CV should be tailored to.',
    ),
  initial_content: CvPreviewContentSchema.optional().describe(
    'An optional initial JSON object for the CV content. If not provided, a default empty structure will be used.',
  ),
});

type CreateCvDraftToolType = z.infer<typeof CreateCvDraftToolSchema>;

export class CreateCvDraftTool extends DynamicStructuredTool {
  private readonly logger = new Logger(CreateCvDraftTool.name);

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
  ) {
    super({
      name: 'create_cv_draft',
      description:
        'Use this tool to create a new CV draft. It creates the initial CV record and its content in the system, returning the full CV object.',
      schema: CreateCvDraftToolSchema,
      func: async (args: CreateCvDraftToolType) => {
        this.logger.log(
          `CreateCvDraftTool called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );
        try {
          const result = await this.cvService.createCvDraft(
            this.auth0UserId,
            args.template_id,
            args.cv_name,
            args.job_description,
            args.initial_content,
          );

          if (!result.success) {
            throw result.error;
          }

          const newCv = result.data;
          this.logger.log(`Successfully created new CV with ID: ${newCv.id}`);
          return JSON.stringify(newCv);
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in CreateCvDraftTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to create a new CV draft. Details: ${getErrorMessage(error)}`;
        }
      },
    });
  }
}
