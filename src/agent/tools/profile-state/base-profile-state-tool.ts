import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { mergeWith } from 'lodash';
import { LoggerService } from '../../../logger/logger.service';
import { createUiAction } from '../../dto/ui-action.factory';
import { ProfileVersionService } from '../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/client';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../shared/artifact-management.util';
import { serializePerKey } from '../shared/serialize-per-key.util';
import {
  getToolState,
  type ToolRuntimeConfig,
} from '../shared/tool-runtime.util';
import {
  droppedEvidenceNote,
  remapEvidenceToHighlights,
} from '../../../profile-data/schemas/item-metadata.schema';

/**
 * Base class for profile state management tools
 * Uses ProfileVersionService to persist drafts to database
 */
export abstract class BaseProfileStateTool extends DynamicStructuredTool {
  protected readonly logger = new LoggerService();

  constructor(
    protected readonly profileVersionService: ProfileVersionService,
    protected readonly auth0UserId: string,
    toolConfig: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: toolConfig.name,
      description:
        toolConfig.description +
        '\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: toolConfig.schema,
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: ToolRuntimeConfig,
      ) => {
        // Extract user_facing_msg for logging/streaming
        const userFacingMsg = args.user_facing_msg as string | undefined;

        this.logger.debug(
          `${toolConfig.name} called with args: ${JSON.stringify(args)}`,
        );

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Get state and emitter callback from config
          const state = getToolState(runnableConfig);
          const emitUiAction = runnableConfig?.configurable?.emitUiAction;

          // Check for canonical_id in shared_artifacts if not provided in args
          if (!args.canonical_id && state) {
            const canonicalId = getResourceArtifact(
              state,
              'canonical_id',
              this.logger,
            );
            if (canonicalId) {
              this.logger.debug(
                `Using canonical_id from shared_artifacts: ${canonicalId} for ${toolConfig.name}`,
              );
              args.canonical_id = canonicalId;
            }
          }

          // Log canonical_id source if present
          if (args.canonical_id) {
            const source = state?.shared_artifacts?.canonical_id
              ? 'artifacts'
              : 'parameter';
            const canonicalIdValue = args.canonical_id as unknown;
            const canonicalIdStr =
              typeof canonicalIdValue === 'string'
                ? canonicalIdValue
                : String(canonicalIdValue);
            this.logger.debug(
              `canonical_id source: ${source}, value: ${canonicalIdStr}`,
            );

            // Validate canonical_id format if provided
            if (!isValidResourceId(canonicalIdValue)) {
              const invalidIdStr =
                typeof canonicalIdValue === 'string'
                  ? canonicalIdValue
                  : String(canonicalIdValue);
              this.logger.warn(`Invalid canonical_id format: ${invalidIdStr}`);
              return JSON.stringify({
                error: 'InvalidResourceId',
                message: `Invalid canonical_id format. Expected a valid UUID, got: ${invalidIdStr}`,
                required_id: 'canonical_id',
                provided_value: invalidIdStr,
                user_facing_msg: userFacingMsg,
              });
            }
          }

          // Execute the tool-specific operation. It reads the draft, merges
          // and writes it, so parallel calls for one user take turns.
          const { summary, uiAction } = await serializePerKey(
            this.auth0UserId,
            () => this.executeOperation(args),
          );

          // Emit UI action via callback if available
          if (emitUiAction) {
            emitUiAction(uiAction);
            this.logger.debug(
              `Emitted UI action ${uiAction.type} via callback`,
            );
          } else {
            this.logger.warn(
              `emitUiAction callback not available, including uiAction in response (legacy mode)`,
            );
          }

          // Preserve canonical_id in shared_artifacts if it was used
          let updatedArtifacts = state?.shared_artifacts || {};
          if (args.canonical_id && state) {
            updatedArtifacts = setResourceArtifact(
              updatedArtifacts,
              'canonical_id',
              args.canonical_id,
              this.logger,
            );
          }

          // Return simple message without uiAction if callback is available
          if (emitUiAction) {
            return JSON.stringify({
              summary,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          } else {
            // Legacy mode: include uiAction in response
            return JSON.stringify({
              summary,
              uiAction,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          }
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error in ${toolConfig.name}:`, errorMessage);
          return JSON.stringify({
            error: 'ToolExecutionFailed',
            message: `Failed to execute ${toolConfig.name}. Details: ${errorMessage}`,
            tool_name: toolConfig.name,
            user_facing_msg: userFacingMsg,
          });
        }
      },
    });

    this.logger.setContext(toolConfig.name);
  }

  /**
   * Abstract method that subclasses must implement to define their specific operation
   * @returns Object containing summary and uiAction (PROFILE_ITEMS_STAGED)
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }>;

  /**
   * Helper method to get section type enum from string
   */
  protected getSectionType(sectionName: string): SectionType {
    const sectionTypeMap: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      skills: SectionType.SKILLS,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      certifications: SectionType.CERTIFICATIONS,
      projects: SectionType.PROJECTS,
      publications: SectionType.PUBLICATIONS,
      awards: SectionType.AWARDS,
      volunteerExperience: SectionType.VOLUNTEER_EXPERIENCE,
    };

    const sectionType = sectionTypeMap[sectionName];
    if (!sectionType) {
      throw new Error(`Unknown section type: ${sectionName}`);
    }

    return sectionType;
  }

  /**
   * Helper method to get existing data for an item (draft takes priority over active)
   * @param canonicalId - The canonical ID of the item
   * @param sectionType - The section type
   * @returns Existing data or empty object if not found
   */
  protected async getExistingData(
    canonicalId: string,
    sectionType: SectionType,
  ): Promise<Record<string, unknown>> {
    try {
      const existingProfile =
        await this.profileVersionService.getProfileWithDrafts(
          this.auth0UserId,
          sectionType,
        );

      // Find existing item (check drafts first, then active)
      const existingDraft = existingProfile.drafts.find(
        (d) => d.canonical_id === canonicalId,
      );
      const existingActive = existingProfile.active.find(
        (a) => a.canonical_id === canonicalId,
      );

      return (
        (existingDraft?.data as Record<string, unknown>) ||
        (existingActive?.data as Record<string, unknown>) ||
        {}
      );
    } catch (error) {
      this.logger.warn(
        `Could not fetch existing data for ${canonicalId}:`,
        String(error),
      );
      return {};
    }
  }

  /**
   * Throws a tool error when the user has no item with one of these ids, so an
   * update never starts a new item under a wrong id. Call it before any write,
   * so a bad id creates nothing. Entries without an id are left to the caller.
   */
  protected async assertItemsExist(
    sectionType: SectionType,
    canonicalIds: Array<string | undefined>,
  ): Promise<void> {
    const missing: string[] = [];
    for (const canonicalId of new Set(canonicalIds)) {
      if (
        canonicalId &&
        !(await this.profileVersionService.hasItem(
          this.auth0UserId,
          sectionType,
          canonicalId,
        ))
      ) {
        missing.push(canonicalId);
      }
    }
    if (missing.length > 0) {
      throw new Error(
        `No item with id ${missing.join(', ')} exists in this section, so nothing was updated. Use the id of an existing item.`,
      );
    }
  }

  /**
   * The note to append to an update's summary when the evidence the agent sent
   * points past the highlights the item ends up with. Empty when none does.
   */
  protected droppedEvidenceNote(
    updatedItem: Record<string, unknown>,
    mergedData: Record<string, unknown>,
  ): string {
    const sent = (updatedItem.metadata as Record<string, unknown> | undefined)
      ?.evidence;
    const highlights = mergedData.highlights;
    return droppedEvidenceNote(
      sent,
      Array.isArray(highlights) ? highlights.length : 0,
    );
  }

  /**
   * Transforms metadata for storage. Now that metadata is always an object in the schema,
   * this mainly handles backward compatibility with legacy array format if encountered.
   *
   * @param data - Profile item data that may contain metadata
   * @returns Transformed data with metadata as object, cast to JsonValue for Prisma compatibility
   */
  protected transformMetadataForStorage<T extends Record<string, unknown>>(
    data: T,
  ): JsonValue {
    if (!data.metadata) {
      return data as JsonValue;
    }

    // If metadata is already an object, return as-is
    if (!Array.isArray(data.metadata)) {
      return data as JsonValue;
    }

    // Handle legacy array format (backward compatibility)
    // Convert [{key: "foo", value: "bar"}] to {foo: "bar"}
    const metadataArray = data.metadata as Array<{
      key: string;
      value: unknown;
    }>;
    const metadataObject: Record<string, unknown> = {};

    metadataArray.forEach((item) => {
      if (item?.key) {
        metadataObject[item.key] = item.value;
      }
    });

    return {
      ...data,
      metadata: metadataObject,
    } as JsonValue;
  }

  /**
   * Normalizes metadata from array-like structure to flat object.
   * Handles legacy data where metadata was stored as {"0": {key: "x", value: "y"}, "1": {...}}
   * Converts to flat structure: {"x": "y", ...}
   *
   * @param metadata - Metadata object that may contain array-like structure
   * @returns Normalized flat metadata object
   */
  private normalizeMetadata(
    metadata: Record<string, unknown>,
  ): Record<string, unknown> {
    const normalized: Record<string, unknown> = {};

    for (const key in metadata) {
      const value = metadata[key];

      // Check if this is an array-like entry with numeric key and {key, value} structure
      if (
        /^\d+$/.test(key) &&
        value !== null &&
        typeof value === 'object' &&
        'key' in value &&
        'value' in value
      ) {
        // Extract the actual key-value pair
        const item = value as { key: string; value: unknown };
        normalized[item.key] = item.value;
      } else {
        // Keep as-is (already in correct format)
        normalized[key] = value;
      }
    }

    return normalized;
  }

  /**
   * Deep merges two profile items using lodash.mergeWith with custom array handling.
   * - metadata: Deep merges keys (new values override existing, nested objects are merged)
   * - arrays (highlights, skills, etc.): Replaces array entirely instead of merging by index
   * - other fields: New values override existing
   *
   * Normalizes legacy metadata structure before merging. When `highlights` is
   * replaced and the update sends no evidence of its own, the stored evidence
   * follows each highlight's text to its new index (entries whose text is gone
   * are dropped), since evidence points at highlights by index.
   *
   * @param existingData - Current data from database
   * @param updatedData - New data from agent
   * @returns Merged data with metadata properly combined
   */
  protected mergeProfileData<T extends Record<string, unknown>>(
    existingData: T,
    updatedData: Partial<T>,
  ): T {
    // Normalize existing metadata to handle legacy array-like structure
    const normalizedExisting: Record<string, unknown> = { ...existingData };

    if (
      'metadata' in normalizedExisting &&
      normalizedExisting.metadata &&
      typeof normalizedExisting.metadata === 'object'
    ) {
      normalizedExisting.metadata = this.normalizeMetadata(
        normalizedExisting.metadata as Record<string, unknown>,
      );
    }

    // Use lodash.mergeWith with custom array handling
    // Arrays are replaced entirely instead of merged by index
    const merged = mergeWith(
      {},
      normalizedExisting,
      updatedData,
      (_objValue, srcValue): unknown => {
        // If the source value is an array, replace the entire array
        if (Array.isArray(srcValue)) {
          return srcValue;
        }
        // Otherwise, use default merge behavior
        return undefined;
      },
    ) as T;

    const metadata = merged.metadata as Record<string, unknown> | undefined;
    const sentMetadata = updatedData.metadata as
      Record<string, unknown> | undefined;
    if (
      Array.isArray(updatedData.highlights) &&
      Array.isArray(normalizedExisting.highlights) &&
      Array.isArray(metadata?.evidence) &&
      sentMetadata?.evidence === undefined
    ) {
      metadata.evidence = remapEvidenceToHighlights(
        metadata.evidence as unknown[],
        normalizedExisting.highlights as unknown[],
        updatedData.highlights as unknown[],
      );
    }

    return merged;
  }
}
