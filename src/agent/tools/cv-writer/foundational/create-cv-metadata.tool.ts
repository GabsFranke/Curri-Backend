import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { BaseCvTool } from '../base-cv-tool';
import { CvOperationQueueService } from '../../../services/cv-operation-queue.service';

const CreateCvMetadataToolSchema = z.object({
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
});

type CreateCvMetadataToolType = z.infer<typeof CreateCvMetadataToolSchema>;

export class CreateCvMetadataTool extends BaseCvTool {
  constructor(
    cvService: CvService,
    auth0UserId: string,
    chat_session_id: string,
    cvOperationQueue: CvOperationQueueService,
  ) {
    super(cvService, auth0UserId, cvOperationQueue, {
      name: 'create_cv_metadata',
      description:
        'Use this tool to create a new CV record. It creates the initial CV record and returns a redirect action to the new CV editor.',
      schema: CreateCvMetadataToolSchema,
    });
    this.chat_session_id = chat_session_id;
  }

  private chat_session_id: string;

  protected async executeOperation(
    args: CreateCvMetadataToolType,
  ): Promise<string> {
    const result = await this.cvService.createCvDraft(
      this.auth0UserId,
      args.template_id,
      args.cv_name,
      args.job_description,
      undefined,
      this.chat_session_id,
    );

    if (!result.success) {
      throw result.error;
    }

    const newCv = result.data;
    this.logger.log(`Successfully created new CV with ID: ${newCv.id}`);

    const uiAction: UiActionDto = createUiAction('FOCUS_CV', {
      cvId: newCv.id,
    });

    return JSON.stringify({
      uiAction,
      summary: `Successfully created a new CV named "${newCv.cv_name}". You will be redirected to the editor shortly.`,
    });
  }
}
