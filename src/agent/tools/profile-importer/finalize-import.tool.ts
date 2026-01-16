import { z } from 'zod';
import { DynamicStructuredTool } from '@langchain/core/tools';
import { LoggerService } from '../../../logger/logger.service';
import { AgentState } from '../../types/agent-state';
import {
  getResourceArtifact,
  setResourceArtifact,
} from '../../hierarchical/utils/artifact-management.util';

export class FinalizeImportTool extends DynamicStructuredTool {
  private readonly logger = new LoggerService();

  constructor() {
    super({
      name: 'finalize_import_tool',
      description:
        'Call this tool ONLY when all data has been successfully extracted and submitted using the other tools. This tool signals that the import process is complete and your job is done.\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: z.object({
        summary: z
          .string()
          .min(1)
          .describe(
            'REQUIRED: A brief, friendly, natural language summary of all the data that was imported.',
          ),
        sectionsImported: z
          .array(z.string())
          .optional()
          .describe(
            'Optional: List of profile sections that were imported (e.g., ["experience", "education", "skills"])',
          ),
        itemsCreated: z
          .number()
          .optional()
          .describe(
            'Optional: Total number of items created across all sections',
          ),
        user_facing_msg: z
          .string()
          .optional()
          .describe(
            'User-friendly message describing what this tool call is doing. ' +
              'Include specific context to help users understand the action. ' +
              'Example: "Finalizing your profile import"',
          ),
      }),
      // eslint-disable-next-line @typescript-eslint/require-await
      func: async (
        args: {
          summary: string;
          sectionsImported?: string[];
          itemsCreated?: number;
          user_facing_msg?: string;
        },
        _runManager?: unknown,
        runnableConfig?: {
          configurable?: {
            state?: AgentState;
          };
        },
      ): Promise<string> => {
        const { summary, sectionsImported, itemsCreated, user_facing_msg } =
          args;
        const userFacingMsg = user_facing_msg;

        // Get state from config
        const state = runnableConfig?.configurable?.state;

        // Get existing profileData artifact (accumulated from profile state tools)
        const profileData = state
          ? getResourceArtifact<Record<string, unknown>>(
              state,
              'profileData',
              this.logger,
            )
          : undefined;

        this.logger.debug(
          `Finalizing import with profileData: ${JSON.stringify(profileData)}`,
        );

        // Create import summary artifact
        const importSummary = {
          summary,
          sectionsImported: sectionsImported || [],
          itemsCreated: itemsCreated || 0,
          timestamp: new Date().toISOString(),
        };

        // Store both profileData and importSummary in shared_artifacts
        let updatedArtifacts: Record<string, unknown> = {};

        if (state) {
          // Store profileData if it exists
          if (profileData) {
            updatedArtifacts = setResourceArtifact(
              state.shared_artifacts || {},
              'profileData',
              profileData,
              this.logger,
            );
          }

          // Store importSummary
          updatedArtifacts = setResourceArtifact(
            updatedArtifacts,
            'importSummary',
            importSummary,
            this.logger,
          );
        } else {
          // No state, create artifacts from scratch
          if (profileData) {
            updatedArtifacts.profileData = profileData;
          }
          updatedArtifacts.importSummary = importSummary;
        }

        this.logger.debug(
          `Finalize import artifacts: ${JSON.stringify(updatedArtifacts)}`,
        );

        // Return summary with artifacts
        return JSON.stringify({
          summary,
          shared_artifacts: updatedArtifacts,
          user_facing_msg: userFacingMsg,
        });
      },
    });

    this.logger.setContext('FinalizeImportTool');
    this.logger.setPath('agent/tools/profile-importer');
  }
}
