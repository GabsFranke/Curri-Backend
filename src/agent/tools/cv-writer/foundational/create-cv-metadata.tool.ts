import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { CvService } from '../../../../cv/cv.service';
import { UiActionDto } from 'src/agent/dto/ui-action.dto';
import { createUiAction } from 'src/agent/dto/ui-action.factory';
import { getErrorMessage } from '../../../../common/utils/error.utils';
import { LoggerService } from 'src/logger/logger.service';
import { VALID_SECTION_KEYS_TUPLE } from '../../../schemas/section-visibility.schema';
import { InvokeAgentContextDto } from 'src/agent/dto/invoke-agent-context.dto';
import { CV_LANGUAGE_PATTERN } from '../../../../cv/cv-language';
import {
  setResourceArtifact,
  isValidResourceId,
} from '../../shared/artifact-management.util';

/** Whether CV content holds any text: a new CV's default content holds none. */
export function hasCvContent(value: unknown): boolean {
  if (typeof value === 'string') {
    return value.trim() !== '';
  }
  if (Array.isArray(value)) {
    return value.some(hasCvContent);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).some(hasCvContent);
  }
  return false;
}
import {
  getToolContext,
  getToolState,
  type ToolRuntimeConfig,
} from '../../shared/tool-runtime.util';

const CreateCvMetadataToolSchema = z.object({
  cv_id: z
    .string()
    .optional()
    .describe(
      'The id of an existing CV to change instead of creating one: pass it to rename a CV or change its template. Omit it to create a CV.',
    ),
  template_id: z
    .string()
    .describe('The ID of the template the user has selected.'),
  cv_name: z
    .string()
    .describe(
      'A descriptive name for the new CV, inferred from the user request (e.g., "Software Engineer CV").',
    ),
  language: z
    .string()
    .regex(CV_LANGUAGE_PATTERN)
    .describe(
      'The language the CV content is written in, as a lowercase two-letter ISO 639-1 code (en, es, pt, fr, de, it, ...). Dates, the word for present and the default section titles print in it. With cv_id, a different code switches the CV to that language. For a language other than en, es, pt, fr, de or it, also pass section_metadata with the titles in that language.',
    ),
  sections_to_include: z
    .array(z.enum(VALID_SECTION_KEYS_TUPLE))
    .optional()
    .describe(
      `A list of section keys to include in the CV. Valid keys are: ${VALID_SECTION_KEYS_TUPLE.join(', ')}. If not provided, all sections will be visible by default.`,
    ),
  posting_id: z
    .string()
    .optional()
    .describe(
      'The posting_id of the saved or Jobs For You job this CV is for (from get_job or the context). Its title, company, full description and URL are attached from the posting, so you do not pass the job fields.',
    ),
  job_title: z
    .string()
    .optional()
    .describe(
      "The job this CV is for, when it has no posting_id. Pass the job fields when the CV is for a job other than the working context's, for example one of several jobs; otherwise the context's job is used.",
    ),
  company_name: z
    .string()
    .optional()
    .describe('The company of the job this CV is for.'),
  job_description: z
    .string()
    .optional()
    .describe(
      'The full description of the job this CV is for, copied as it is (from get_job or the context), never shortened.',
    ),
  job_post_url: z
    .string()
    .optional()
    .describe('The URL of the job posting this CV is for.'),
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
        'Use this tool to create a new CV record, or with cv_id to rename an existing CV or change its template. It returns a redirect action to the CV editor. When the CV in the working context is still empty (the New CV page made it for this chat), it fills that CV instead of creating another; every other call without cv_id creates a new CV. The job of the working context (job description, job title, company name, job post URL) is attached unless you pass the job fields yourself. You must declare which sections you intend to create by providing a list of section keys in the "sections_to_include" parameter. You can optionally customize section titles by providing "section_metadata" with title properties for each section.',
      schema: CreateCvMetadataToolSchema,
      func: async (
        args: CreateCvMetadataToolType,
        _runManager?: unknown,
        config?: ToolRuntimeConfig,
      ) => {
        this.logger.log(
          `CreateCvMetadataTool called with args: ${JSON.stringify(args)}`,
        );
        try {
          // Get state, context, and emitter callback from config
          const state = getToolState(config);
          const contextFromConfig =
            getToolContext<InvokeAgentContextDto>(config);
          const emitUiAction = config?.configurable?.emitUiAction;

          // The empty CV the New CV page made for this chat is filled, not
          // duplicated. Any other call creates a CV: the last CV made in the
          // thread (shared_artifacts) never decides it, so a second CV in one
          // chat is a CV of its own.
          let existingCvId: string | undefined;
          const contextCvId = contextFromConfig?.cvId;
          const requestedCvId: string | undefined = args.cv_id;
          if (requestedCvId) {
            // An explicit CV is changed (renamed, new template); the update
            // checks that it belongs to the user
            if (!isValidResourceId(requestedCvId)) {
              return `Error: "${String(args.cv_id)}" is not a CV id.`;
            }
            existingCvId = requestedCvId;
          } else if (contextCvId && isValidResourceId(contextCvId)) {
            const current = await this.cvService.getCvMetadataById(
              this.auth0UserId,
              contextCvId,
            );
            if (
              current.success &&
              !hasCvContent(current.data.preview_content)
            ) {
              existingCvId = contextCvId;
            }
          }

          // A posting's own fields beat text the model copied: a long
          // description copied through the model comes back shortened
          const posting = args.posting_id
            ? await this.cvService.jobFieldsForPosting(
                this.auth0UserId,
                args.posting_id,
              )
            : undefined;
          if (args.posting_id && !posting) {
            return `Error: No job posting with id "${args.posting_id}".`;
          }
          const jobDescription =
            posting?.job_description ??
            args.job_description ??
            contextFromConfig?.jobDescription;
          const jobTitle =
            posting?.job_title ?? args.job_title ?? contextFromConfig?.jobTitle;
          const companyName =
            posting?.company_name ??
            args.company_name ??
            contextFromConfig?.companyName;
          const jobPostUrl =
            posting?.job_post_url ??
            args.job_post_url ??
            contextFromConfig?.jobPostUrl;

          let cvId: string;
          let summary: string;

          if (existingCvId) {
            // Update mode: update existing CV metadata
            this.logger.log(
              `Updating existing CV metadata for CV: ${existingCvId}`,
            );

            // Update basic metadata (name, template, job context)
            // patchCvMetadata, because updateCvMetadata writes only the name,
            // favorite and template and would drop the job fields. It writes
            // an empty string where update skipped it, hence the `||`.
            const updateResult = await this.cvService.patchCvMetadata(
              this.auth0UserId,
              existingCvId,
              {
                cv_name: args.cv_name || undefined,
                template_id: args.template_id || undefined,
                job_description: jobDescription,
                job_title: jobTitle,
                company_name: companyName,
                job_post_url: jobPostUrl,
                language: args.language,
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
              Record<string, { title: string }> | undefined;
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
              undefined, // role_category
              args.language,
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
