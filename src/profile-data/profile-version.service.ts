import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { ProfileEmbeddingService } from './services/profile-embedding.service';
import {
  ProfileItemStatus,
  CreatorType,
  SectionType,
  ProfileItemVersion as PrismaProfileItemVersion,
  Prisma,
} from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/client';
import {
  ProfileItemVersion,
  ConflictGroup,
  ProfileWithDrafts,
  CreateDraftVersionOptions,
  PromoteDraftOptions,
  RevertToVersionOptions,
  ResolveConflictOptions,
  UpdateSingleItemSectionOptions,
  SingleItemSectionType,
  ListSectionType,
  CreateListItemOptions,
  UpdateListItemOptions,
} from './types/profile-version.types';
import { randomUUID } from 'crypto';
import { parseItemDataMetadata } from './schemas/item-metadata.schema';
import { deepEqual } from 'fast-equals';

/**
 * Service for managing profile item versions
 * Implements the version-aware data model for profile management
 */
@Injectable()
export class ProfileVersionService {
  private readonly MAX_VERSIONS = 10;

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly embeddingService: ProfileEmbeddingService,
  ) {
    this.logger.log('ProfileVersionService initialized');
  }

  /**
   * Get active profile items for a user
   * @param userId - Auth0 user ID
   * @param sectionType - Optional: filter by section type
   * @returns Array of active profile items
   */
  async getActiveProfile(
    userId: string,
    sectionType?: SectionType,
  ): Promise<ProfileItemVersion[]> {
    this.logger.log(`Getting active profile, section: ${sectionType || 'all'}`);

    const where: Prisma.ProfileItemVersionWhereInput = {
      auth0_user_id: userId,
      status: ProfileItemStatus.ACTIVE,
    };

    if (sectionType) {
      where.section_type = sectionType;
    }

    const versions = await this.prisma.profileItemVersion.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    return versions.map((v) => this.mapPrismaToVersion(v));
  }

  /**
   * Get profile with both active and draft items
   * Used by agents to see pending changes and avoid duplicates
   * @param userId - Auth0 user ID
   * @param sectionType - Optional: filter by section type
   * @returns Object containing active and draft items
   */
  async getProfileWithDrafts(
    userId: string,
    sectionType?: SectionType,
  ): Promise<ProfileWithDrafts> {
    this.logger.log(
      `Getting profile with drafts, section: ${sectionType || 'all'}`,
    );

    const where: Prisma.ProfileItemVersionWhereInput = {
      auth0_user_id: userId,
      status: {
        in: [ProfileItemStatus.ACTIVE, ProfileItemStatus.DRAFT],
      },
    };

    if (sectionType) {
      where.section_type = sectionType;
    }

    const versions = await this.prisma.profileItemVersion.findMany({
      where,
      orderBy: { created_at: 'desc' },
    });

    const active = versions
      .filter((v) => v.status === ProfileItemStatus.ACTIVE)
      .map((v) => this.mapPrismaToVersion(v));

    const allDrafts = versions
      .filter((v) => v.status === ProfileItemStatus.DRAFT)
      .map((v) => this.mapPrismaToVersion(v));

    // Filter out drafts that are identical to their active parent
    // This prevents users from seeing drafts with no actual changes
    const drafts = this.filterIdenticalDrafts(allDrafts, active);

    if (allDrafts.length > drafts.length) {
      this.logger.log(
        `Filtered out ${allDrafts.length - drafts.length} identical draft(s)`,
      );
    }

    return { active, drafts };
  }

  /**
   * Get a single version by ID
   * @param userId - Auth0 user ID (another user's version reads as missing)
   * @param versionId - Version ID
   * @returns Profile item version
   */
  async getVersionById(
    userId: string,
    versionId: string,
  ): Promise<ProfileItemVersion | null> {
    this.logger.log(`Getting version by id: ${versionId}`);

    const version = await this.prisma.profileItemVersion.findFirst({
      where: { id: versionId, auth0_user_id: userId },
    });

    if (!version) {
      return null;
    }

    return this.mapPrismaToVersion(version);
  }

  /**
   * Get version history for multiple canonical items (bulk)
   * @param userId - Auth0 user ID (for authorization)
   * @param canonicalIds - Array of canonical IDs
   * @returns Map of canonical ID to version history
   */
  async getBulkVersionHistory(
    userId: string,
    canonicalIds: string[],
  ): Promise<Record<string, { versions: ProfileItemVersion[] }>> {
    this.logger.log(
      `Getting bulk version history for ${canonicalIds.length} items`,
    );

    // Fetch all versions in a single query
    const versions = await this.prisma.profileItemVersion.findMany({
      where: {
        canonical_id: { in: canonicalIds },
        auth0_user_id: userId, // Security: only fetch user's own items
      },
      orderBy: { version: 'desc' },
    });

    // Group by canonical_id
    const grouped: Record<string, ProfileItemVersion[]> = {};
    for (const version of versions) {
      if (!grouped[version.canonical_id]) {
        grouped[version.canonical_id] = [];
      }
      grouped[version.canonical_id].push(this.mapPrismaToVersion(version));
    }

    // Return as map with consistent structure
    const result: Record<string, { versions: ProfileItemVersion[] }> = {};
    for (const canonicalId of canonicalIds) {
      result[canonicalId] = {
        versions: grouped[canonicalId] || [],
      };
    }

    this.logger.log(
      `Fetched version history for ${Object.keys(grouped).length} items in bulk`,
    );

    return result;
  }

  /**
   * Get version history for a canonical item
   * @param userId - Auth0 user ID (another user's item reads as missing)
   * @param canonicalId - Canonical ID of the item
   * @returns Array of all versions ordered by version number descending
   */
  async getVersionHistory(
    userId: string,
    canonicalId: string,
  ): Promise<ProfileItemVersion[]> {
    this.logger.log(`Getting version history for canonical_id: ${canonicalId}`);

    const versions = await this.prisma.profileItemVersion.findMany({
      where: { canonical_id: canonicalId, auth0_user_id: userId },
      orderBy: { version: 'desc' },
    });

    if (versions.length === 0) {
      throw new NotFoundException(
        `No versions found for canonical_id: ${canonicalId}`,
      );
    }

    return versions.map((v) => this.mapPrismaToVersion(v));
  }

  /**
   * Get conflicts (items with multiple draft versions)
   * @param userId - Auth0 user ID
   * @param sectionType - Optional: filter by section type
   * @returns Array of conflict groups
   */
  async getConflicts(
    userId: string,
    sectionType?: SectionType,
  ): Promise<ConflictGroup[]> {
    this.logger.log(`Getting conflicts, section: ${sectionType || 'all'}`);

    const where: Prisma.ProfileItemVersionWhereInput = {
      auth0_user_id: userId,
    };

    if (sectionType) {
      where.section_type = sectionType;
    }

    // Get all versions (active and draft)
    const versions = await this.prisma.profileItemVersion.findMany({
      where: {
        ...where,
        status: {
          in: [ProfileItemStatus.ACTIVE, ProfileItemStatus.DRAFT],
        },
      },
      orderBy: { version: 'desc' },
    });

    // Group by canonical_id
    const grouped = new Map<string, PrismaProfileItemVersion[]>();
    for (const version of versions) {
      if (!grouped.has(version.canonical_id)) {
        grouped.set(version.canonical_id, []);
      }
      grouped.get(version.canonical_id)!.push(version);
    }

    // Find conflicts (items with multiple drafts)
    const conflicts: ConflictGroup[] = [];
    for (const [canonicalId, itemVersions] of grouped.entries()) {
      const drafts = itemVersions.filter(
        (v) => v.status === ProfileItemStatus.DRAFT,
      );
      const active = itemVersions.find(
        (v) => v.status === ProfileItemStatus.ACTIVE,
      );

      // Conflict exists if there are 2+ drafts
      if (drafts.length >= 2) {
        conflicts.push({
          canonical_id: canonicalId,
          section_type: itemVersions[0].section_type,
          active_version: active ? this.mapPrismaToVersion(active) : null,
          draft_versions: drafts.map((v) => this.mapPrismaToVersion(v)),
        });
      }
    }

    this.logger.log(`Found ${conflicts.length} conflicts`);
    return conflicts;
  }

  /**
   * Whether the user has an active or draft item with this canonical id
   * @param userId - Auth0 user ID
   * @param sectionType - Section the item belongs to
   * @param canonicalId - Canonical ID to look for
   */
  async hasItem(
    userId: string,
    sectionType: SectionType,
    canonicalId: string,
  ): Promise<boolean> {
    const found = await this.prisma.profileItemVersion.findFirst({
      where: {
        canonical_id: canonicalId,
        auth0_user_id: userId,
        section_type: sectionType,
        status: { in: [ProfileItemStatus.ACTIVE, ProfileItemStatus.DRAFT] },
      },
      select: { id: true },
    });
    return found !== null;
  }

  /**
   * The next version number of a canonical id. It counts every row of the id,
   * whatever its status or owner, because the unique key is the canonical id
   * plus the version, and a draft or a superseded row holds a number too.
   */
  private async nextVersionFor(
    tx: Prisma.TransactionClient,
    canonicalId: string,
  ): Promise<number> {
    const { _max } = await tx.profileItemVersion.aggregate({
      where: { canonical_id: canonicalId },
      _max: { version: true },
    });
    return (_max.version ?? 0) + 1;
  }

  /**
   * Create a draft version
   * @param options - Creation options
   * @returns Created draft version
   */
  async createDraftVersion(
    options: CreateDraftVersionOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, sectionType, createdBy, canonicalId } = options;
    const data = this.validateItemMetadata(sectionType, options.data);

    this.logger.log(
      `Creating draft version, section: ${sectionType}, canonicalId: ${canonicalId || 'new'}`,
    );

    // A single-item section has one item per user, at the id derived from
    // the user, so a supplied id (possibly another user's) is not used.
    const lookupId =
      sectionType === SectionType.ABOUT_ME ||
      sectionType === SectionType.SKILLS_SUMMARY
        ? this.generateCanonicalId(sectionType, userId)
        : canonicalId;

    const newVersion = await this.prisma.$transaction(async (tx) => {
      // Determine canonical_id
      let finalCanonicalId = lookupId;
      let parentVersion: PrismaProfileItemVersion | null = null;

      if (lookupId) {
        // ONE DRAFT RULE: Only one draft per item at a time
        // If a draft already exists, replace it with the new one
        const existingDraft = await tx.profileItemVersion.findFirst({
          where: {
            canonical_id: lookupId,
            auth0_user_id: userId,
            status: ProfileItemStatus.DRAFT,
          },
          orderBy: { version: 'desc' },
        });

        if (existingDraft) {
          this.logger.log(
            `Replacing existing draft ${existingDraft.id} with new draft for canonical_id ${lookupId}`,
          );

          // Delete the old draft (whether user-edited or not)
          await tx.profileItemVersion.delete({
            where: { id: existingDraft.id },
          });
        }

        // Updating existing item - find current active version
        parentVersion = await tx.profileItemVersion.findFirst({
          where: {
            canonical_id: lookupId,
            auth0_user_id: userId,
            status: ProfileItemStatus.ACTIVE,
          },
          orderBy: { version: 'desc' },
        });

        if (!parentVersion) {
          // No active version, find latest version
          parentVersion = await tx.profileItemVersion.findFirst({
            where: { canonical_id: lookupId, auth0_user_id: userId },
            orderBy: { version: 'desc' },
          });
        }

        if (!parentVersion && !existingDraft) {
          // The caller has nothing under this id: it is unused or another
          // user's. Both start a new item, so the id is never shared. A draft
          // of the caller's own (an item staged but never accepted) keeps its id.
          finalCanonicalId = this.generateCanonicalId(sectionType, userId);
        }
      } else {
        // Creating new item - generate canonical_id
        finalCanonicalId = this.generateCanonicalId(sectionType, userId);
      }

      // Create the draft version
      return tx.profileItemVersion.create({
        data: {
          auth0_user_id: userId,
          canonical_id: finalCanonicalId!,
          section_type: sectionType,
          version: await this.nextVersionFor(tx, finalCanonicalId!),
          parent_id: parentVersion?.id || null,
          status: ProfileItemStatus.DRAFT,
          created_by: createdBy,
          user_approved: false,
          user_edited: false,
          data: data as Prisma.InputJsonValue,
        },
      });
    });

    this.logger.log(
      `Created draft version ${newVersion.id} (v${newVersion.version}) for canonical_id: ${newVersion.canonical_id}`,
    );

    return this.mapPrismaToVersion(newVersion);
  }

  /**
   * Promote a draft version to active
   * @param options - Promotion options
   * @returns Promoted version
   */
  async promoteDraftToActive(
    options: PromoteDraftOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, versionId, userEdited = false } = options;

    this.logger.log(`Promoting draft version ${versionId} to active`);

    // Get the draft version
    const draftVersion = await this.prisma.profileItemVersion.findFirst({
      where: { id: versionId, auth0_user_id: userId },
    });

    if (!draftVersion) {
      throw new NotFoundException(`Version ${versionId} not found`);
    }

    if (draftVersion.status !== ProfileItemStatus.DRAFT) {
      throw new BadRequestException(
        `Version ${versionId} is not a draft (status: ${draftVersion.status})`,
      );
    }

    // Use transaction to ensure atomicity. Every write is scoped to the
    // draft's owner: if another user's rows share the canonical id, the
    // promote fails on the unique index instead of touching them.
    const result = await this.prisma.$transaction(async (tx) => {
      // Mark current active version as superseded
      const currentActive = await tx.profileItemVersion.findFirst({
        where: {
          canonical_id: draftVersion.canonical_id,
          auth0_user_id: draftVersion.auth0_user_id,
          status: ProfileItemStatus.ACTIVE,
        },
      });

      if (currentActive) {
        await tx.profileItemVersion.update({
          where: { id: currentActive.id },
          data: { status: ProfileItemStatus.SUPERSEDED },
        });
        this.logger.log(`Marked version ${currentActive.id} as SUPERSEDED`);
      }

      // Promote draft to active
      const promoted = await tx.profileItemVersion.update({
        where: { id: versionId },
        data: {
          status: ProfileItemStatus.ACTIVE,
          user_approved: true,
          user_edited: userEdited || draftVersion.user_edited,
        },
      });

      // Delete other drafts for this canonical_id (conflict resolution)
      const deletedDrafts = await tx.profileItemVersion.deleteMany({
        where: {
          canonical_id: draftVersion.canonical_id,
          auth0_user_id: draftVersion.auth0_user_id,
          status: ProfileItemStatus.DRAFT,
          id: { not: versionId },
        },
      });

      if (deletedDrafts.count > 0) {
        this.logger.log(
          `Deleted ${deletedDrafts.count} conflicting draft(s) for canonical_id: ${draftVersion.canonical_id}`,
        );
      }

      return promoted;
    });

    // Archive old versions if needed
    await this.archiveOldVersions(
      draftVersion.auth0_user_id,
      draftVersion.canonical_id,
    );

    // Generate embedding asynchronously (fire-and-forget)
    this.embeddingService
      .generateChunkedEmbeddingsAsync(result.id)
      .catch((err: unknown) =>
        this.logger.error(
          `Embedding generation failed for version ${result.id}`,
          err instanceof Error ? err.stack : String(err),
        ),
      );

    this.logger.log(`Promoted version ${versionId} to ACTIVE`);
    return this.mapPrismaToVersion(result);
  }

  /**
   * Revert to a previous version by creating a new active version from old data
   * @param options - Revert options
   * @returns New active version created from old data
   */
  async revertToVersion(
    options: RevertToVersionOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, canonicalId, versionId } = options;

    this.logger.log(
      `Reverting canonical_id ${canonicalId} to version ${versionId}`,
    );

    // Get the version to revert to
    const targetVersion = await this.prisma.profileItemVersion.findFirst({
      where: { id: versionId, auth0_user_id: userId },
    });

    if (!targetVersion) {
      throw new NotFoundException(`Version ${versionId} not found`);
    }

    if (targetVersion.canonical_id !== canonicalId) {
      throw new BadRequestException(
        `Version ${versionId} does not belong to canonical_id ${canonicalId}`,
      );
    }

    // Get the owner's current active version (another user's rows on the
    // same canonical id are never superseded)
    const currentActive = await this.prisma.profileItemVersion.findFirst({
      where: {
        canonical_id: canonicalId,
        auth0_user_id: targetVersion.auth0_user_id,
        status: ProfileItemStatus.ACTIVE,
      },
      orderBy: { version: 'desc' },
    });

    // Use transaction
    const result = await this.prisma.$transaction(async (tx) => {
      // Mark current active as superseded
      if (currentActive) {
        await tx.profileItemVersion.update({
          where: { id: currentActive.id },
          data: { status: ProfileItemStatus.SUPERSEDED },
        });
      }

      // Create new version with old data
      const newVersion = await tx.profileItemVersion.create({
        data: {
          auth0_user_id: targetVersion.auth0_user_id,
          canonical_id: canonicalId,
          section_type: targetVersion.section_type,
          version: await this.nextVersionFor(tx, canonicalId),
          parent_id: versionId, // Link to the version we're reverting to
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER, // User initiated the revert
          user_approved: true,
          user_edited: false,
          data: targetVersion.data as Prisma.InputJsonValue, // Copy data from target version
        },
      });

      return newVersion;
    });

    // Archive old versions if needed
    await this.archiveOldVersions(targetVersion.auth0_user_id, canonicalId);

    // Generate embedding asynchronously (fire-and-forget)
    this.embeddingService
      .generateChunkedEmbeddingsAsync(result.id)
      .catch((err: unknown) =>
        this.logger.error(
          `Embedding generation failed for reverted version ${result.id}`,
          err instanceof Error ? err.stack : String(err),
        ),
      );

    this.logger.log(
      `Reverted canonical_id ${canonicalId} to version ${versionId}, created new version ${result.id}`,
    );
    return this.mapPrismaToVersion(result);
  }

  /**
   * Update draft data in-place (for user editing of drafts)
   * @param userId - Auth0 user ID (another user's version reads as missing)
   * @param versionId - ID of the draft version to update
   * @param data - New data for the draft
   * @param userEdited - Whether this edit was made by the user
   * @returns Updated draft version
   */
  async updateDraftData(
    userId: string,
    versionId: string,
    data: JsonValue,
    userEdited = true,
  ): Promise<ProfileItemVersion> {
    this.logger.log(`Updating draft data for version ${versionId}`);

    const version = await this.prisma.profileItemVersion.findFirst({
      where: { id: versionId, auth0_user_id: userId },
    });

    if (!version) {
      throw new NotFoundException(`Version ${versionId} not found`);
    }

    if (version.status !== ProfileItemStatus.DRAFT) {
      throw new BadRequestException(
        `Version ${versionId} is not a draft (status: ${version.status})`,
      );
    }

    const validData = this.validateItemMetadata(version.section_type, data);

    const updated = await this.prisma.profileItemVersion.update({
      where: { id: versionId },
      data: {
        data: validData as Prisma.InputJsonValue,
        user_edited: userEdited,
      },
    });

    this.logger.log(`Updated draft version ${versionId}`);
    return this.mapPrismaToVersion(updated);
  }

  /**
   * Delete a draft version
   * @param userId - Auth0 user ID (another user's version reads as missing)
   * @param versionId - ID of the draft version to delete
   */
  async deleteDraft(userId: string, versionId: string): Promise<void> {
    this.logger.log(`Deleting draft version ${versionId}`);

    const version = await this.prisma.profileItemVersion.findFirst({
      where: { id: versionId, auth0_user_id: userId },
    });

    if (!version) {
      throw new NotFoundException(`Version ${versionId} not found`);
    }

    if (version.status !== ProfileItemStatus.DRAFT) {
      throw new BadRequestException(
        `Version ${versionId} is not a draft (status: ${version.status})`,
      );
    }

    await this.prisma.profileItemVersion.delete({
      where: { id: versionId },
    });

    this.logger.log(`Deleted draft version ${versionId}`);
  }

  /**
   * Resolve a conflict by choosing one draft and deleting others
   * @param options - Conflict resolution options
   * @returns Promoted version
   */
  async resolveConflict(
    options: ResolveConflictOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, canonicalId, chosenVersionId } = options;

    this.logger.log(
      `Resolving conflict for canonical_id ${canonicalId}, choosing version ${chosenVersionId}`,
    );

    // Verify the chosen version exists and is a draft
    const chosenVersion = await this.prisma.profileItemVersion.findFirst({
      where: { id: chosenVersionId, auth0_user_id: userId },
    });

    if (!chosenVersion) {
      throw new NotFoundException(`Version ${chosenVersionId} not found`);
    }

    if (chosenVersion.canonical_id !== canonicalId) {
      throw new BadRequestException(
        `Version ${chosenVersionId} does not belong to canonical_id ${canonicalId}`,
      );
    }

    if (chosenVersion.status !== ProfileItemStatus.DRAFT) {
      throw new BadRequestException(
        `Version ${chosenVersionId} is not a draft`,
      );
    }

    // Promote the chosen version (this will also delete other drafts)
    return this.promoteDraftToActive({ userId, versionId: chosenVersionId });
  }

  /**
   * Get a single-item section (AboutMe or SkillsSummary)
   * Returns the active version data or null if not exists
   * @param userId - Auth0 user ID
   * @param sectionType - Section type (ABOUT_ME or SKILLS_SUMMARY)
   * @returns Profile item data or null
   */
  async getSingleItemSection(
    userId: string,
    sectionType: SingleItemSectionType,
  ): Promise<JsonValue | null> {
    this.logger.log(`Getting single item section ${sectionType}`);

    // Generate deterministic canonical_id
    const canonicalId = this.generateCanonicalId(sectionType, userId);

    // Get active version
    const activeVersion = await this.prisma.profileItemVersion.findFirst({
      where: {
        auth0_user_id: userId,
        canonical_id: canonicalId,
        status: ProfileItemStatus.ACTIVE,
      },
      orderBy: { version: 'desc' },
    });

    if (!activeVersion) {
      this.logger.log(
        `No active version found for ${sectionType}, user ${userId}`,
      );
      return null;
    }

    return activeVersion.data;
  }

  /**
   * Update a single-item section (AboutMe or SkillsSummary)
   * Creates a new version and marks the old one as superseded
   * @param options - Update options
   * @returns Created version
   */
  async updateSingleItemSection(
    options: UpdateSingleItemSectionOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, sectionType, createdBy } = options;

    this.logger.log(
      `Updating single item section ${sectionType}, createdBy: ${createdBy}`,
    );

    // Validate section type
    if (sectionType !== 'ABOUT_ME' && sectionType !== 'SKILLS_SUMMARY') {
      throw new BadRequestException(
        `Section type ${String(sectionType)} is not a single-item section`,
      );
    }

    const data = this.validateItemMetadata(sectionType, options.data);

    // Generate deterministic canonical_id
    const canonicalId = this.generateCanonicalId(sectionType, userId);

    // Get the user's current active version
    const currentActive = await this.prisma.profileItemVersion.findFirst({
      where: {
        canonical_id: canonicalId,
        auth0_user_id: userId,
        status: ProfileItemStatus.ACTIVE,
      },
      orderBy: { version: 'desc' },
    });

    const isUserCreated = createdBy === CreatorType.USER;

    // Use transaction to ensure atomicity
    const result = await this.prisma.$transaction(async (tx) => {
      // If user-created, mark old version as superseded FIRST to avoid unique constraint violation
      if (isUserCreated && currentActive) {
        await tx.profileItemVersion.update({
          where: { id: currentActive.id },
          data: { status: ProfileItemStatus.SUPERSEDED },
        });
        this.logger.log(`Marked version ${currentActive.id} as SUPERSEDED`);
      }

      // One draft per item: an agent draft replaces the user's earlier one,
      // as createDraftVersion does
      if (!isUserCreated) {
        await tx.profileItemVersion.deleteMany({
          where: {
            canonical_id: canonicalId,
            auth0_user_id: userId,
            status: ProfileItemStatus.DRAFT,
          },
        });
      }

      // Create new version AFTER marking old one as superseded
      const newVersion = await tx.profileItemVersion.create({
        data: {
          auth0_user_id: userId,
          canonical_id: canonicalId,
          section_type: sectionType,
          version: await this.nextVersionFor(tx, canonicalId),
          parent_id: currentActive?.id || null,
          status: isUserCreated
            ? ProfileItemStatus.ACTIVE
            : ProfileItemStatus.DRAFT,
          created_by: createdBy,
          user_approved: isUserCreated,
          user_edited: isUserCreated,
          data: data as Prisma.InputJsonValue,
        },
      });

      return newVersion;
    });

    // Archive old versions if needed (only if we created an active version)
    if (isUserCreated) {
      await this.archiveOldVersions(userId, canonicalId);
    }

    this.logger.log(
      `${isUserCreated ? 'Updated' : 'Created draft for'} single item section ${sectionType}, version ${result.id} (v${result.version})`,
    );

    // Generate embedding asynchronously if ACTIVE (fire-and-forget)
    if (result.status === ProfileItemStatus.ACTIVE) {
      this.embeddingService
        .generateChunkedEmbeddingsAsync(result.id)
        .catch((err: unknown) =>
          this.logger.error(
            `Embedding generation failed for version ${result.id}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }

    return this.mapPrismaToVersion(result);
  }

  /**
   * Get list item section (Experience, Education, etc.)
   * Returns all active items for the section
   * @param userId - Auth0 user ID
   * @param sectionType - Section type (any list section)
   * @returns Array of profile item data
   */
  async getListItemSection(
    userId: string,
    sectionType: ListSectionType,
  ): Promise<JsonValue[]> {
    this.logger.log(`Getting list item section ${sectionType}`);

    // Validate section type is not a single-item section (runtime check for safety)
    const sectionTypeValue = sectionType as string;
    if (
      sectionTypeValue === 'ABOUT_ME' ||
      sectionTypeValue === 'SKILLS_SUMMARY'
    ) {
      throw new BadRequestException(
        `Section type ${sectionType} is not a list section`,
      );
    }

    // Get all active versions for this section
    const activeVersions = await this.prisma.profileItemVersion.findMany({
      where: {
        auth0_user_id: userId,
        section_type: sectionType,
        status: ProfileItemStatus.ACTIVE,
      },
      orderBy: { created_at: 'desc' },
    });

    this.logger.log(
      `Found ${activeVersions.length} active items for ${sectionType}`,
    );

    return activeVersions.map((v) => {
      const data = v.data;
      const result = {
        ...(typeof data === 'object' && data !== null
          ? (data as Record<string, unknown>)
          : {}),
        canonical_id: v.canonical_id,
        version: v.version,
        created_at: v.created_at,
        created_by: v.created_by,
      };
      return result as unknown as JsonValue;
    });
  }

  /**
   * Create a new list item
   * @param options - Creation options
   * @returns Created version
   */
  async createListItem(
    options: CreateListItemOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, sectionType, createdBy } = options;

    this.logger.log(
      `Creating list item, section: ${sectionType}, createdBy: ${createdBy}`,
    );

    // Validate section type is not a single-item section (runtime check for safety)
    const sectionTypeValue = sectionType as string;
    if (
      sectionTypeValue === 'ABOUT_ME' ||
      sectionTypeValue === 'SKILLS_SUMMARY'
    ) {
      throw new BadRequestException(
        `Section type ${sectionType} is not a list section`,
      );
    }

    const data = this.validateItemMetadata(sectionType, options.data);

    // Generate unique canonical_id for this item
    const canonicalId = this.generateCanonicalId(sectionType, userId);

    const isUserCreated = createdBy === CreatorType.USER;

    // Create the first version of this item
    const newVersion = await this.prisma.profileItemVersion.create({
      data: {
        auth0_user_id: userId,
        canonical_id: canonicalId,
        section_type: sectionType,
        version: 1,
        parent_id: null,
        status: isUserCreated
          ? ProfileItemStatus.ACTIVE
          : ProfileItemStatus.DRAFT,
        created_by: createdBy,
        user_approved: isUserCreated,
        user_edited: isUserCreated,
        data: data as Prisma.InputJsonValue,
      },
    });

    this.logger.log(
      `Created list item ${newVersion.id} (v1) with canonical_id: ${canonicalId}, status: ${newVersion.status}`,
    );

    // Generate embedding asynchronously if ACTIVE (fire-and-forget)
    if (newVersion.status === ProfileItemStatus.ACTIVE) {
      this.embeddingService
        .generateChunkedEmbeddingsAsync(newVersion.id)
        .catch((err: unknown) =>
          this.logger.error(
            `Embedding generation failed for version ${newVersion.id}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }

    return this.mapPrismaToVersion(newVersion);
  }

  /**
   * Update an existing list item
   * Creates a new version and marks the old one as superseded (if user-created)
   * @param options - Update options
   * @returns Created version
   */
  async updateListItem(
    options: UpdateListItemOptions,
  ): Promise<ProfileItemVersion> {
    const { userId, canonicalId, createdBy } = options;

    this.logger.log(
      `Updating list item ${canonicalId}, createdBy: ${createdBy}`,
    );

    // Get current active version
    const currentActive = await this.prisma.profileItemVersion.findFirst({
      where: {
        canonical_id: canonicalId,
        auth0_user_id: userId,
        status: ProfileItemStatus.ACTIVE,
      },
      orderBy: { version: 'desc' },
    });

    if (!currentActive) {
      throw new NotFoundException(
        `No active version found for canonical_id: ${canonicalId}`,
      );
    }

    // Validate section type is not a single-item section
    if (
      currentActive.section_type === SectionType.ABOUT_ME ||
      currentActive.section_type === SectionType.SKILLS_SUMMARY
    ) {
      throw new BadRequestException(
        `Cannot use updateListItem for single-item section ${currentActive.section_type}`,
      );
    }

    const data = this.validateItemMetadata(
      currentActive.section_type,
      options.data,
    );

    const isUserCreated = createdBy === CreatorType.USER;

    // Use transaction to ensure atomicity
    const result = await this.prisma.$transaction(async (tx) => {
      // If user-created, mark old version as superseded FIRST to avoid unique constraint violation
      if (isUserCreated) {
        await tx.profileItemVersion.update({
          where: { id: currentActive.id },
          data: { status: ProfileItemStatus.SUPERSEDED },
        });
        this.logger.log(`Marked version ${currentActive.id} as SUPERSEDED`);
      }

      // Create new version AFTER marking old one as superseded
      const newVersion = await tx.profileItemVersion.create({
        data: {
          auth0_user_id: currentActive.auth0_user_id,
          canonical_id: canonicalId,
          section_type: currentActive.section_type,
          version: await this.nextVersionFor(tx, canonicalId),
          parent_id: currentActive.id,
          status: isUserCreated
            ? ProfileItemStatus.ACTIVE
            : ProfileItemStatus.DRAFT,
          created_by: createdBy,
          user_approved: isUserCreated,
          user_edited: isUserCreated,
          data: data as Prisma.InputJsonValue,
        },
      });

      return newVersion;
    });

    // Archive old versions if needed (only if we created an active version)
    if (isUserCreated) {
      await this.archiveOldVersions(userId, canonicalId);
    }

    this.logger.log(
      `${isUserCreated ? 'Updated' : 'Created draft for'} list item ${canonicalId}, version ${result.id} (v${result.version})`,
    );

    // Generate embedding asynchronously if ACTIVE (fire-and-forget)
    if (result.status === ProfileItemStatus.ACTIVE) {
      this.embeddingService
        .generateChunkedEmbeddingsAsync(result.id)
        .catch((err: unknown) =>
          this.logger.error(
            `Embedding generation failed for version ${result.id}`,
            err instanceof Error ? err.stack : String(err),
          ),
        );
    }

    return this.mapPrismaToVersion(result);
  }

  /**
   * Delete a list item by marking all its versions as ARCHIVED
   * @param userId - Auth0 user ID (another user's item reads as missing)
   * @param canonicalId - Canonical ID of the item to delete
   */
  async deleteListItem(userId: string, canonicalId: string): Promise<void> {
    this.logger.log(`Deleting list item ${canonicalId}`);

    // Get the item to verify it exists and is not a single-item section
    const item = await this.prisma.profileItemVersion.findFirst({
      where: { canonical_id: canonicalId, auth0_user_id: userId },
    });

    if (!item) {
      throw new NotFoundException(
        `No item found with canonical_id: ${canonicalId}`,
      );
    }

    // Validate section type is not a single-item section
    if (
      item.section_type === SectionType.ABOUT_ME ||
      item.section_type === SectionType.SKILLS_SUMMARY
    ) {
      throw new BadRequestException(
        `Cannot delete single-item section ${item.section_type}. Use updateSingleItemSection to clear data instead.`,
      );
    }

    // Mark all versions as ARCHIVED and delete their chunks, so the profile
    // searches stop finding the item. The update goes first: it waits for a
    // chunk write that holds a version row, and the delete then sees the
    // chunks that write committed.
    const result = await this.prisma.$transaction(async (tx) => {
      const archived = await tx.profileItemVersion.updateMany({
        where: { canonical_id: canonicalId, auth0_user_id: userId },
        data: { status: ProfileItemStatus.ARCHIVED },
      });
      await tx.profileItemChunk.deleteMany({
        where: { canonical_id: canonicalId, auth0_user_id: userId },
      });
      return archived;
    });

    this.logger.log(
      `Marked ${result.count} version(s) as ARCHIVED for canonical_id: ${canonicalId}`,
    );
  }

  /**
   * Archive old versions beyond the limit
   * Keeps the latest MAX_VERSIONS versions, moves older ones to archive
   * @param userId - Auth0 user ID (only this user's versions are archived)
   * @param canonicalId - Canonical ID of the item
   */
  async archiveOldVersions(userId: string, canonicalId: string): Promise<void> {
    this.logger.log(`Archiving old versions for canonical_id: ${canonicalId}`);

    // Get all non-archived versions ordered by version desc
    const versions = await this.prisma.profileItemVersion.findMany({
      where: {
        canonical_id: canonicalId,
        auth0_user_id: userId,
        status: { not: ProfileItemStatus.ARCHIVED },
      },
      orderBy: { version: 'desc' },
    });

    // If we have more than MAX_VERSIONS, archive the oldest ones
    if (versions.length > this.MAX_VERSIONS) {
      const versionsToArchive = versions.slice(this.MAX_VERSIONS);

      await this.prisma.$transaction(async (tx) => {
        // Move to archive table
        for (const version of versionsToArchive) {
          await tx.profileItemVersionArchive.create({
            data: {
              id: version.id,
              auth0_user_id: version.auth0_user_id,
              canonical_id: version.canonical_id,
              section_type: version.section_type,
              version: version.version,
              data: version.data as Prisma.InputJsonValue,
              created_by: version.created_by,
              created_at: version.created_at,
            },
          });
        }

        // Delete from main table
        await tx.profileItemVersion.deleteMany({
          where: {
            id: { in: versionsToArchive.map((v) => v.id) },
            auth0_user_id: userId,
          },
        });
      });

      this.logger.log(
        `Archived ${versionsToArchive.length} old version(s) for canonical_id: ${canonicalId}`,
      );
    }
  }

  /**
   * Normalize and validate the item's metadata against its section schema.
   * Wrong types are rejected with a 400 that names each bad field.
   */
  private validateItemMetadata(
    sectionType: SectionType,
    data: JsonValue,
  ): JsonValue {
    const result = parseItemDataMetadata(sectionType, data);
    if (!result.success) {
      throw new BadRequestException(result.error);
    }
    return result.data as JsonValue;
  }

  /**
   * Generate a canonical ID for a new item
   * Single-item sections use deterministic IDs, list sections use UUIDs
   */
  private generateCanonicalId(
    sectionType: SectionType,
    userId: string,
  ): string {
    const singleItemSections: SectionType[] = [
      SectionType.ABOUT_ME,
      SectionType.SKILLS_SUMMARY,
    ];

    if (singleItemSections.includes(sectionType)) {
      // Deterministic ID for single-item sections
      return `${sectionType.toLowerCase()}-${userId}`;
    } else {
      // UUID for list sections
      return `${sectionType.toLowerCase()}-${randomUUID()}`;
    }
  }

  /**
   * Map Prisma model to our type
   */
  private mapPrismaToVersion(
    prismaVersion: PrismaProfileItemVersion,
  ): ProfileItemVersion {
    return {
      id: prismaVersion.id,
      auth0_user_id: prismaVersion.auth0_user_id,
      canonical_id: prismaVersion.canonical_id,
      section_type: prismaVersion.section_type,
      version: prismaVersion.version,
      parent_id: prismaVersion.parent_id,
      status: prismaVersion.status,
      created_by: prismaVersion.created_by,
      created_at: prismaVersion.created_at,
      user_approved: prismaVersion.user_approved,
      user_edited: prismaVersion.user_edited,
      data: prismaVersion.data,
    };
  }

  /**
   * Filter out drafts that are identical to their active parent
   * This prevents users from seeing drafts with no actual changes
   * @param drafts - Array of draft versions
   * @param active - Array of active versions
   * @returns Filtered array of drafts (only non-identical ones)
   */
  private filterIdenticalDrafts(
    drafts: ProfileItemVersion[],
    active: ProfileItemVersion[],
  ): ProfileItemVersion[] {
    return drafts.filter((draft) => {
      // Find the active parent with the same canonical_id
      const activeParent = active.find(
        (a) => a.canonical_id === draft.canonical_id,
      );

      // If no active parent exists, keep the draft (it's a new item)
      if (!activeParent) {
        return true;
      }

      // Deep compare the data objects
      const isIdentical = this.areDataObjectsEqual(
        draft.data,
        activeParent.data,
      );

      // If identical, filter it out (return false)
      // If different, keep it (return true)
      if (isIdentical) {
        this.logger.log(
          `Filtering out identical draft ${draft.id} for canonical_id: ${draft.canonical_id}`,
        );
        return false;
      }

      // Debug: Log what's different (to help troubleshoot false positives)
      this.logger.debug(
        `Keeping draft ${draft.id} for ${draft.canonical_id} - detected changes`,
      );
      this.logger.debug(`Draft data: ${JSON.stringify(draft.data)}`);
      this.logger.debug(`Active data: ${JSON.stringify(activeParent.data)}`);

      return true;
    });
  }

  /**
   * Deep equality check for data objects
   * Uses fast-equals library for reliable deep comparison
   * @param obj1 - First object
   * @param obj2 - Second object
   * @returns True if objects are deeply equal
   */
  private areDataObjectsEqual(obj1: JsonValue, obj2: JsonValue): boolean {
    try {
      // Use fast-equals for deep comparison
      // This handles nested objects, arrays, dates, RegExp, Maps, Sets, etc.
      // and is much faster and more reliable than custom implementations
      return deepEqual(obj1, obj2);
    } catch (error) {
      this.logger.error(
        `Error comparing data objects: ${String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      // If comparison fails, assume they're different (keep the draft)
      return false;
    }
  }
}
