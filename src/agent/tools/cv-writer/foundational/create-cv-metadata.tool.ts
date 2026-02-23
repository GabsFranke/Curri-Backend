import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';
import { VALID_SECTION_KEYS_TUPLE } from '../../../schemas/section-visibility.schema';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';
import { AgentState } from '../../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../../hierarchical/utils/artifact-management.util';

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
    .array(
      z.object({
        section: z
          .string()
          .describe('Section name (e.g., experience, education)'),
        title: z.string().describe('Custom title for the section'),
      }),
    )
    .optional()
    .describe(
      "Custom section metadata to override default section titles. Each item should have a 'section' and 'title' property.",
    ),
  user_facing_msg: z
    .string()
    .optional()
    .describe(
      'User-friendly message describing what this tool call is doing. ' +
        'Include specific context (e.g., CV name, purpose) to help users ' +
        'understand the action. Example: "Creating CV for Software Engineer position"',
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
        config?: Record<string, unknown> & {
          configurable?: {
            context?: InvokeAgentContextDto;
            state?: AgentState;
            emitUiAction?: (uiAction: UiActionDto) => void;
          };
        },
      ) => {
        this.logger.log(
          `CreateCvMetadataTool called with args: ${JSON.stringify(args)}`,
        );
        try {
          // Get state, context, and emitter callback from config
          const state = config?.configurable?.state;
          const contextFromConfig = config?.configurable?.context;
          const emitUiAction = config?.configurable?.emitUiAction;

          // Check for existing cvId using artifact precedence
          let existingCvId = state
            ? getResourceArtifact(state, 'cvId', this.logger)
            : undefined;

          // Validate cvId if present
          if (existingCvId && !isValidResourceId(existingCvId)) {
            this.logger.warn(
              `Invalid cvId format in artifacts: ${String(existingCvId)}, falling back to context`,
            );
            existingCvId = contextFromConfig?.cvId;
          }

          // Verify resource exists if cvId is present
          if (existingCvId) {
            const cvExists = await this.cvService.cvExists(
              this.auth0UserId,
              existingCvId,
            );
            if (!cvExists) {
              this.logger.warn(
                `CV ${existingCvId} not found, creating new CV instead`,
              );
              existingCvId = undefined;
            }
          }

          const jobDescription = contextFromConfig?.jobDescription;
          const jobTitle = contextFromConfig?.jobTitle;
          const companyName = contextFromConfig?.companyName;
          const jobPostUrl = contextFromConfig?.jobPostUrl;

          let cvId: string;
          let summary: string;

          if (existingCvId) {
            // Update mode: update existing CV metadata
            this.logger.log(
              `Updating existing CV metadata for CV: ${existingCvId}`,
            );

            // Update basic metadata (name, template, job context)
            const updateResult = await this.cvService.updateCvMetadata(
              this.auth0UserId,
              existingCvId,
              {
                cv_name: args.cv_name,
                template_id: args.template_id,
                job_description: jobDescription,
                job_title: jobTitle,
                company_name: companyName,
                job_post_url: jobPostUrl,
              },
            );

            if (!updateResult.success) {
              throw updateResult.error;
            }

            // Update section metadata if provided
            if (args.section_metadata) {
              // Convert array format to record format
              const sectionMetadataRecord: Record<string, { title: string }> =
                {};
              args.section_metadata.forEach((item) => {
                sectionMetadataRecord[item.section] = { title: item.title };
              });

              const contentResult = await this.cvService.patchCvContent(
                this.auth0UserId,
                existingCvId,
                {
                  section_metadata: sectionMetadataRecord,
                },
              );

              if (!contentResult.success) {
                throw contentResult.error;
              }
            }

            cvId = existingCvId;
            summary = `Successfully updated CV metadata for "${args.cv_name}".`;
          } else {
            // Create mode: create new CV
            this.logger.log('Creating new CV');

            // Convert section_metadata array to record format if provided
            let sectionMetadataRecord:
              | Record<string, { title: string }>
              | undefined;
            if (args.section_metadata) {
              sectionMetadataRecord = {};
              args.section_metadata.forEach((item) => {
                sectionMetadataRecord![item.section] = { title: item.title };
              });
            }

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
              args.sections_to_include ?? undefined,
              sectionMetadataRecord,
            );

            if (!result.success) {
              throw result.error;
            }

            const newCv = result.data;
            cvId = newCv.id;
            summary = `Successfully created a new CV named "${newCv.cv_name}". You will be redirected to the editor shortly.`;
          }

          this.logger.log(`CV operation completed with ID: ${cvId}`);

          const uiAction: UiActionDto = createUiAction('FOCUS_CV', {
            cvId: cvId,
          });

          // Emit UI action via callback if available
          if (emitUiAction) {
            emitUiAction(uiAction);
            this.logger.debug(`Emitted UI action FOCUS_CV via callback`);
          }

          // Store cvId in shared_artifacts
          const updatedArtifacts = state
            ? setResourceArtifact(
                state.shared_artifacts || {},
                'cvId',
                cvId,
                this.logger,
              )
            : { cvId };

          // Return result without uiAction if callback is available
          const response: {
            summary: string;
            shared_artifacts: Record<string, unknown>;
            uiAction?: UiActionDto;
          } = {
            summary,
            shared_artifacts: updatedArtifacts,
          };

          if (!emitUiAction) {
            response.uiAction = uiAction; // Include uiAction only if no callback
          }

          return JSON.stringify(response);
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in CreateCvMetadataTool for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );
          return `Error: Failed to create or update CV. Details: ${getErrorMessage(
            error,
          )}`;
        }
      },
    });
    this.logger.setContext(CreateCvMetadataTool.name);
  }
}
