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
import { UiActionDto } from '../../dto/ui-action.dto';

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
            emitUiAction?: (uiAction: UiActionDto) => void;
          };
        },
      ) => {
        this.logger.log(
          `${config.name} called with args: ${JSON.stringify(args)}`,
        );

        try {
          // Get state and emitter callback from config
          const state = runnableConfig?.configurable?.state;
          const emitUiAction = runnableConfig?.configurable?.emitUiAction;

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

          // Emit UI action via callback if available and present in result
          if (emitUiAction && result.uiAction) {
            emitUiAction(result.uiAction);
            this.logger.debug(
              `Emitted UI action ${result.uiAction.type} via callback`,
            );
          }

          // If templateId was used or created, preserve it in shared_artifacts
          if (templateId || result.shared_artifacts?.templateId) {
            const finalTemplateId =
              (result.shared_artifacts?.templateId as string) || templateId;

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
              ...(result.shared_artifacts || {}),
              templateId: finalTemplateId, // Ensure templateId is preserved
            };

            // Return result without uiAction if callback is available
            const responseObj = { ...result };
            if (emitUiAction) {
              delete responseObj.uiAction; // Remove uiAction from response
            }

            return JSON.stringify({
              ...responseObj,
              shared_artifacts: finalArtifacts,
            });
          }

          // Return result without uiAction if callback is available
          const responseObj = { ...result };
          if (emitUiAction) {
            delete responseObj.uiAction;
          }

          return JSON.stringify(responseObj);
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
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   * Returns an object with message, optional uiAction, and optional shared_artifacts
   */
  protected abstract executeOperation(
    args: Record<string, unknown>,
    state?: AgentState,
  ): Promise<{
    message?: string;
    uiAction?: UiActionDto;
    shared_artifacts?: Record<string, unknown>;
    [key: string]: unknown; // Allow other fields like template_id, etc.
  }>;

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
