import { DynamicStructuredTool } from '@langchain/core/tools';
import { z } from 'zod';
import { ProfileVersionService } from '../../../../profile-data/profile-version.service';
import { SectionType } from '@prisma/client';
import { LoggerService } from '../../../../logger/logger.service';
import {
  getResourceArtifact,
  setResourceArtifact,
  isValidResourceId,
} from '../../shared/artifact-management.util';
import { serializePerKey } from '../../shared/serialize-per-key.util';
import {
  getToolState,
  type ToolRuntimeConfig,
} from '../../shared/tool-runtime.util';
import { createUiAction } from '../../../dto/ui-action.factory';
import {
  mergeEvidenceByHighlight,
  normalizeItemMetadata,
} from '../../../../profile-data/schemas/item-metadata.schema';

/**
 * Base class for metadata tools that use the versioning system
 * Provides common functionality for metadata operations on profile items
 */
export abstract class BaseMetadataTool extends DynamicStructuredTool {
  protected readonly profileVersionService: ProfileVersionService;
  protected readonly auth0UserId: string;
  protected readonly logger = new LoggerService();

  constructor(
    profileVersionService: ProfileVersionService,
    auth0UserId: string,
    config: {
      name: string;
      description: string;
      schema: z.ZodSchema<Record<string, unknown>>;
    },
  ) {
    super({
      name: config.name,
      description:
        config.description +
        '\n\nProvide a user_facing_msg parameter to display a clear message to the user.',
      schema: config.schema,
      func: async (
        args: Record<string, unknown>,
        _runManager?: unknown,
        runnableConfig?: ToolRuntimeConfig,
      ): Promise<string> => {
        // Extract user_facing_msg for logging/streaming
        const userFacingMsg = args.user_facing_msg as string | undefined;

        this.logger.debug(
          `${config.name} called with args: ${JSON.stringify(args)}`,
        );

        if (userFacingMsg) {
          this.logger.debug(`User-facing message: ${userFacingMsg}`);
        }

        try {
          // Get state and emitter callback from config
          const state = getToolState(runnableConfig);
          const emitUiAction = runnableConfig?.configurable?.emitUiAction;

          // Implement artifact-based ID retrieval for itemId (for section-level metadata tools)
          if (!args.itemId && state && args.sectionType) {
            const itemId = getResourceArtifact(state, 'item_id', this.logger);
            if (itemId) {
              this.logger.debug(
                `Using item_id from shared_artifacts: ${itemId} for ${config.name}`,
              );
              args.itemId = itemId;
            }
          }

          // Log itemId source if present
          if (args.itemId) {
            const source = state?.shared_artifacts?.item_id
              ? 'artifacts'
              : 'parameter';
            const itemIdValue = args.itemId as unknown;
            const itemIdStr =
              typeof itemIdValue === 'string'
                ? itemIdValue
                : String(itemIdValue);
            this.logger.debug(`item_id source: ${source}, value: ${itemIdStr}`);

            // Validate itemId format if provided
            if (!isValidResourceId(itemIdValue)) {
              const invalidIdStr =
                typeof itemIdValue === 'string'
                  ? itemIdValue
                  : String(itemIdValue);
              this.logger.warn(`Invalid item_id format: ${invalidIdStr}`);
              return JSON.stringify({
                error: 'InvalidResourceId',
                message: `Invalid item_id format. Expected a valid UUID, got: ${invalidIdStr}`,
                required_id: 'item_id',
                provided_value: invalidIdStr,
                user_facing_msg: userFacingMsg,
              });
            }
          }

          // Execute the tool-specific operation. It reads the draft, merges
          // and writes it, so parallel calls for one user take turns.
          const result = await serializePerKey(this.auth0UserId, () =>
            this.executeOperation(args),
          );

          // Emit UI action via callback if available
          if (emitUiAction) {
            emitUiAction(result.uiAction);
            this.logger.debug(
              `Emitted UI action ${result.uiAction.type} via callback`,
            );
          } else {
            this.logger.warn(
              `emitUiAction callback not available, including uiAction in response (legacy mode)`,
            );
          }

          // Preserve itemId in shared_artifacts if it was used
          let updatedArtifacts = state?.shared_artifacts || {};
          if (args.itemId && state) {
            updatedArtifacts = setResourceArtifact(
              updatedArtifacts,
              'item_id',
              args.itemId,
              this.logger,
            );
          }

          // Return simple message without uiAction if callback is available
          if (emitUiAction) {
            return JSON.stringify({
              summary: result.summary,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          } else {
            // Legacy mode: include uiAction in response
            return JSON.stringify({
              ...result,
              shared_artifacts: updatedArtifacts,
              user_facing_msg: userFacingMsg,
            });
          }
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          this.logger.error(`Error in ${config.name}:`, errorMessage);
          return JSON.stringify({
            error: 'ToolExecutionFailed',
            message: `Failed to execute ${config.name}. Details: ${errorMessage}`,
            tool_name: config.name,
            user_facing_msg: userFacingMsg,
          });
        }
      },
    });

    this.profileVersionService = profileVersionService;
    this.auth0UserId = auth0UserId;
    this.logger.setContext(config.name);
  }

  /**
   * Execute the metadata operation
   * Must be implemented by subclasses
   */
  protected abstract executeOperation(args: Record<string, unknown>): Promise<{
    summary: string;
    uiAction: ReturnType<typeof createUiAction>;
  }>;

  /**
   * Map section type string to Prisma SectionType enum
   */
  protected getSectionType(sectionType: string): SectionType {
    const mapping: Record<string, SectionType> = {
      aboutMe: SectionType.ABOUT_ME,
      skillsSummary: SectionType.SKILLS_SUMMARY,
      experience: SectionType.EXPERIENCE,
      education: SectionType.EDUCATION,
      projects: SectionType.PROJECTS,
      certifications: SectionType.CERTIFICATIONS,
      awards: SectionType.AWARDS,
      publications: SectionType.PUBLICATIONS,
      volunteer: SectionType.VOLUNTEER_EXPERIENCE,
    };

    const mapped = mapping[sectionType];
    if (!mapped) {
      throw new Error(`Unknown section type: ${sectionType}`);
    }
    return mapped;
  }

  /**
   * Throws a tool error when the user has no item with this id, so a metadata
   * write never starts a new item under a wrong id. Call it before any write.
   */
  protected async assertItemExists(
    sectionType: SectionType,
    canonicalId: string,
  ): Promise<void> {
    const exists = await this.profileVersionService.hasItem(
      this.auth0UserId,
      sectionType,
      canonicalId,
    );
    if (!exists) {
      throw new Error(
        `No item with id ${canonicalId} exists in this section, so nothing was changed. Use the id of an existing item.`,
      );
    }
  }

  /**
   * An item's metadata with `incoming` over `existing`. Incoming `evidence`
   * is merged by highlight index instead of replacing the whole list: an
   * incoming entry replaces the stored entry for its index, the others stay.
   */
  protected mergeItemMetadata(
    existing: Record<string, unknown>,
    incoming: Record<string, unknown>,
  ): Record<string, unknown> {
    const merged = { ...existing, ...incoming };
    if (incoming.evidence !== undefined) {
      merged.evidence = mergeEvidenceByHighlight(
        existing.evidence,
        incoming.evidence,
      );
    }
    return merged;
  }

  /**
   * Normalizes metadata to the canonical shape.
   * Handles legacy data where metadata was stored as {"0": {key: "x", value: "y"}, "1": {...}}
   * and converts it to a flat structure {"x": "y", ...}. Also dedupes skills and
   * technologies case-insensitively and, when highlightCount is given, drops
   * evidence entries that point outside the item's highlights.
   *
   * @param metadata - Metadata object that may contain array-like structure
   * @param highlightCount - Number of highlights on the item, if known
   * @returns Normalized flat metadata object
   */
  protected normalizeMetadata(
    metadata: Record<string, unknown>,
    highlightCount?: number,
  ): Record<string, unknown> {
    return normalizeItemMetadata(metadata, highlightCount);
  }

  /**
   * About Me's metadata after a write: `incoming` over `existing`, with every
   * `details` row written as a plain key. A stored row whose label a key
   * already has is dropped, so a stale "Notice period: 30 days" row cannot
   * come back next to a newer "Notice period" key. An incoming row replaces a
   * stored key of its label, but not an incoming key. A row without a key or
   * a value is dropped, and `details` of any other shape is left as it is.
   */
  protected mergeAboutMeMetadata(
    existing: Record<string, unknown>,
    incoming: Record<string, unknown>,
  ): Record<string, unknown> {
    const rowsOf = (details: unknown) =>
      Array.isArray(details) &&
      details.every((row) => typeof row === 'object' && row !== null)
        ? (details as Array<Record<string, unknown>>)
        : null;
    const label = (key: string) =>
      key
        .trim()
        .replace(/([a-z\d])([A-Z])/g, '$1 $2')
        .replace(/[_\s]+/g, ' ')
        .toLowerCase();
    const text = (value: unknown) =>
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
        ? String(value).trim()
        : '';

    const incomingRows = rowsOf(incoming.details);
    const existingRows = rowsOf(existing.details);
    const merged: Record<string, unknown> = { ...existing, ...incoming };
    const kept =
      incoming.details !== undefined && !incomingRows
        ? incoming.details
        : incoming.details === undefined && !existingRows
          ? existing.details
          : undefined;
    delete merged.details;
    const keyed = (keys: string[], key: string) =>
      keys.some((other) => other !== 'details' && label(other) === label(key));
    const fromRows: string[] = [];
    for (const row of incomingRows ?? []) {
      const key = text(row.key);
      const value = text(row.value);
      if (key === '' || value === '') continue;
      if (keyed(Object.keys(incoming), key) || keyed(fromRows, key)) continue;
      for (const other of Object.keys(existing)) {
        if (other !== 'details' && label(other) === label(key))
          delete merged[other];
      }
      merged[key] = value;
      fromRows.push(key);
    }
    for (const row of existingRows ?? []) {
      const key = text(row.key);
      const value = text(row.value);
      if (key === '' || value === '' || keyed(Object.keys(merged), key))
        continue;
      merged[key] = value;
    }
    return kept === undefined ? merged : { ...merged, details: kept };
  }
}
