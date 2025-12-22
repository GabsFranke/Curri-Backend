import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { TemplatesService } from '../../../cv/templates.service';
import { ThumbnailDebounceService } from '../../../cv/thumbnail-debounce.service';
import { getErrorMessage } from '../../../common/utils/error.utils';
import { LoggerService } from '../../../logger/logger.service';
import { AgentState } from '../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../hierarchical/utils/artifact-management.util';

export abstract class BaseTemplateDesignerTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected templatesService: TemplatesService,
    protected auth0UserId: string,
    protected thumbnailDebounceService: ThumbnailDebounceService,
    config: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: config.name,
      description: config.description,
      schema: config.schema,
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: {
          configurable?: {
            state?: AgentState;
          };
        },
      ) => {
        this.logger.log(
          `${config.name} called with args: ${JSON.stringify(args)} by user ${this.auth0UserId}`,
        );

        try {
          // Get state from config
          const state = runnableConfig?.configurable?.state;

          // Retrieve templateId using artifact precedence if not provided in args
          let templateId = args.template_id as string | undefined;
          if (!templateId && state) {
            templateId = getResourceArtifact(state, 'templateId', this.logger);
            if (templateId) {
              this.logger.debug(
                `Using templateId from artifacts/context: ${templateId} for ${config.name}`,
              );
              // Update args with the retrieved templateId
              args.template_id = templateId;
            }
          }

          // Validate templateId format if present (some tools may not require it)
          if (templateId && !isValidResourceId(templateId)) {
            this.logger.warn(
              `Invalid templateId format: ${String(templateId)}, attempting to use context templateId`,
            );
            // Try to fall back to context templateId
            const contextTemplateId = state?.context?.templateId as
              | string
              | undefined;
            if (contextTemplateId && isValidResourceId(contextTemplateId)) {
              this.logger.debug(
                `Falling back to context templateId: ${contextTemplateId}`,
              );
              templateId = contextTemplateId;
              args.template_id = templateId;
            } else {
              return `Error: Invalid templateId format. Expected a valid UUID, got: ${String(templateId)}`;
            }
          }

          // Verify template exists in database if templateId is present
          if (templateId) {
            try {
              const template =
                await this.templatesService.getTemplateById(templateId);
              if (!template) {
                this.logger.error(
                  `Template ${templateId} not found for user ${this.auth0UserId}`,
                );
                return `Error: Template with ID ${templateId} not found. Please ensure the template exists before performing operations on it.`;
              }
            } catch (error) {
              this.logger.error(
                `Error checking template existence: ${getErrorMessage(error)}`,
              );
              return `Error: Template with ID ${templateId} not found. Please ensure the template exists before performing operations on it.`;
            }
          }

          const result = await this.executeOperation(args, state);

          // Schedule debounced thumbnail generation after successful operation
          // Only for operations that modify templates (not read-only operations)
          if (templateId && this.isModifyingOperation(config.name)) {
            this.thumbnailDebounceService.scheduleTemplateThumbnailGeneration(
              templateId,
            );
          }

          // Parse result to check if it contains artifacts
          let resultObj: { shared_artifacts?: Record<string, unknown> };
          try {
            resultObj = JSON.parse(result) as {
              shared_artifacts?: Record<string, unknown>;
            };
          } catch {
            // Not JSON, return as-is
            return result;
          }

          // If templateId was used or created, preserve it in shared_artifacts
          if (templateId || resultObj.shared_artifacts?.templateId) {
            const finalTemplateId =
              (resultObj.shared_artifacts?.templateId as string) || templateId;

            const updatedArtifacts = state
              ? setResourceArtifact(
                  state.shared_artifacts || {},
                  'templateId',
                  finalTemplateId,
                  this.logger,
                )
              : { templateId: finalTemplateId };

            // Merge with any other artifacts from the operation result
            const finalArtifacts = {
              ...updatedArtifacts,
              ...(resultObj.shared_artifacts || {}),
              templateId: finalTemplateId, // Ensure templateId is preserved
            };

            return JSON.stringify({
              ...resultObj,
              shared_artifacts: finalArtifacts,
            });
          }

          return result;
        } catch (error) {
          const errorMessage = getErrorMessage(
            error,
            `Error in ${config.name} for user ${this.auth0UserId}`,
          );
          this.logger.error(
            errorMessage,
            error instanceof Error ? error.stack : undefined,
          );

          // Provide more specific error messages for common validation failures
          if (
            error instanceof Error &&
            error.message.includes(
              'Received tool input did not match expected schema',
            )
          ) {
            return `Error: Invalid input format for ${config.name}. Please check that all required fields are provided and have the correct data types. Details: ${getErrorMessage(error)}`;
          }

          if (error instanceof Error && error.message.includes('template')) {
            return `Error: Template operation failed. ${getErrorMessage(error)}`;
          }

          return `Error: Failed to execute ${config.name}. Details: ${getErrorMessage(error)}`;
        }
      },
    });

    this.logger.setContext(config.name);
    this.logger.setPath('agent/template-designer/tools');
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   */
  protected abstract executeOperation(
    args: Record<string, unknown>,
    state?: AgentState,
  ): Promise<string>;

  /**
   * Determine if this tool operation modifies the template
   * Read-only operations should not trigger thumbnail regeneration
   */
  private isModifyingOperation(toolName: string): boolean {
    const readOnlyOperations = [
      'get_template_by_id',
      'get_style_variables',
      'get_layout',
      'get_section',
      'get_section_css',
      'get_global_css',
      'list_sections',
      'list_section_css',
      'list_available_templates',
      'list_user_templates',
      'list_all_styles',
      'get_top_styles',
      'get_styles_by_names',
    ];

    return !readOnlyOperations.includes(toolName);
  }
}
