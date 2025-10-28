import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';
import { VALID_SECTION_KEYS_TUPLE } from '../../../schemas/section-visibility.schema';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';

const CreateCvMetadataToolSchema = z.object({
  template_id: z
    .string()
    .describe('The ID of the template the user has selected.'),
  cv_name: z
    .string()
    .describe(
      'A descriptive name for the new CV, inferred from the user request (e.g., "Software Engineer CV").',
    ),
  sections_to_include: z
    .array(z.enum(VALID_SECTION_KEYS_TUPLE))
    .optional()
    .describe(
      `A list of section keys to include in the CV. Valid keys are: ${VALID_SECTION_KEYS_TUPLE.join(', ')}. If not provided, all sections will be visible by default.`,
    ),
  section_metadata: z
    .record(z.string(), z.any())
    .optional()
    .describe(
      "Custom section metadata to override default section titles. Each key should match a section name (e.g., 'experience', 'education') with a 'title' property.",
    ),
});

type CreateCvMetadataToolType = z.infer<typeof CreateCvMetadataToolSchema>;

export class CreateCvMetadataTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor(
    private cvService: CvService,
    private auth0UserId: string,
    private chat_session_id: string,
  ) {
    super({
      name: 'create_cv_metadata',
      description:
        'Use this tool to create a new CV record. It creates the initial CV record and returns a redirect action to the new CV editor. The job context (job description, job title, company name, job post URL) will be automatically included from the initial context if provided. You must declare which sections you intend to create by providing a list of section keys in the "sections_to_include" parameter. You can optionally customize section titles by providing "section_metadata" with title properties for each section.',
      schema: CreateCvMetadataToolSchema,
      func: async (
        args: CreateCvMetadataToolType,
        _runManager?: unknown,
        config?: { configurable?: { context?: InvokeAgentContextDto } },
      ) => {
        this.logger.log(
          `CreateCvMetadataTool called with args: ${JSON.stringify(args)} by user ${
            this.auth0UserId
          }`,
        );
        try {
          // Get context from config (passed from custom tool node)
          const contextFromConfig = config?.configurable?.context;

          const jobDescription = contextFromConfig?.jobDescription;
          const jobTitle = contextFromConfig?.jobTitle;
          const companyName = contextFromConfig?.companyName;
          const jobPostUrl = contextFromConfig?.jobPostUrl;

          const result = await this.cvService.createCvDraft(
            this.auth0UserId,
            args.template_id,
            args.cv_name,
            jobDescription,
            jobTitle,
            companyName,
            jobPostUrl,
            undefined, // initial_content
            this.chat_session_id,
            args.sections_to_include,
            args.section_metadata,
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
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in CreateCvMetadataTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to create a new CV draft. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(CreateCvMetadataTool.name);
    this.logger.setPath('agent/cv-writer/tools');
  }
}
