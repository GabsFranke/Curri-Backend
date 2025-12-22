import { Request } from 'express';
import {
  AppUser,
  SectionType,
  CreatorType,
  ProfileItemVersion,
} from '@prisma/client';
import { JsonValue } from '@prisma/client/runtime/library';
import { ConflictGroup } from './types/profile-version.types';
import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Param,
  Query,
  Body,
  Req,
  UseGuards,
  UnauthorizedException,
  ParseBoolPipe,
  BadRequestException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiQuery,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { ProfileVersionService } from './profile-version.service';
import { LoggerService } from '../logger/logger.service';
import {
  CreateDraftVersionDto,
  CreateItemDto,
  UpdateDraftVersionDto,
  PromoteDraftDto,
  ResolveConflictDto,
  ProfileItemVersionResponseDto,
  ProfileWithDraftsResponseDto,
  ConflictGroupResponseDto,
} from './dto/version-operations.dto';

type ProfileItemView = {
  version: Omit<ProfileItemVersion, 'data'>;
  data: Record<string, unknown>;
  hasDrafts: boolean;
  hasConflicts: boolean;
};

type ConflictGroupView = {
  canonical_id: string;
  section_type: SectionType;
  active_version: ProfileItemView | null;
  draft_versions: ProfileItemView[];
};

/**
 * Controller for profile version operations
 * Handles version-aware CRUD operations for profile items
 */
@ApiTags('Profile Versions')
@ApiBearerAuth()
@Controller('profile')
@UseGuards(AuthGuard('jwt'))
export class ProfileVersionController {
  constructor(
    private readonly profileVersionService: ProfileVersionService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/profile-version-controller');
  }

  /**
   * Transform backend version to frontend ProfileItem structure
   */
  /**
   * Transform backend version to frontend ProfileItem structure
   */
  private transformToProfileItem(version: ProfileItemVersion): ProfileItemView {
    const { data, ...versionMetadata } = version;
    return {
      version: versionMetadata,
      data: data as Record<string, unknown>,
      hasDrafts: false,
      hasConflicts: false,
    };
  }

  /**
   * Transform array of versions to ProfileItem array
   */
  /**
   * Transform array of versions to ProfileItem array
   */
  private transformToProfileItems(
    versions: ProfileItemVersion[],
  ): ProfileItemView[] {
    return versions.map((v) => this.transformToProfileItem(v));
  }

  /**
   * Transform conflict group to frontend structure
   */
  private transformConflictGroup(conflict: ConflictGroup): ConflictGroupView {
    return {
      canonical_id: conflict.canonical_id,
      section_type: conflict.section_type,
      active_version: conflict.active_version
        ? this.transformToProfileItem(conflict.active_version)
        : null,
      draft_versions: this.transformToProfileItems(conflict.draft_versions),
    };
  }

  /**
   * Get active profile items for a section
   * GET /api/v1/profile/:sectionType
   */
  @Get(':sectionType')
  @ApiOperation({
    summary: 'Get active profile items for a section',
    description:
      'Returns active profile items. Use includeDrafts=true to also get draft items.',
  })
  @ApiParam({
    name: 'sectionType',
    description: 'Section type',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @ApiQuery({
    name: 'includeDrafts',
    description: 'Include draft items in response',
    required: false,
    type: Boolean,
    example: false,
  })
  @ApiResponse({
    status: 200,
    description:
      'Active profile items (or active + drafts if includeDrafts=true)',
    type: [ProfileItemVersionResponseDto],
  })
  @ApiResponse({
    status: 200,
    description: 'Profile with drafts (when includeDrafts=true)',
    type: ProfileWithDraftsResponseDto,
  })
  async getProfileSection(
    @Param('sectionType') sectionType: string,
    @Query('includeDrafts', new ParseBoolPipe({ optional: true }))
    includeDrafts?: boolean,
    @Req() req?: Request,
  ): Promise<
    ProfileItemView[] | { active: ProfileItemView[]; drafts: ProfileItemView[] }
  > {
    const auth0UserId = (req?.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    // Validate section type
    if (!Object.values(SectionType).includes(sectionType as SectionType)) {
      throw new BadRequestException(`Invalid section type: ${sectionType}`);
    }

    this.logger.log(
      `GET /profile/${sectionType}?includeDrafts=${includeDrafts || false} called by user ${auth0UserId}`,
    );

    if (includeDrafts) {
      const result = await this.profileVersionService.getProfileWithDrafts(
        auth0UserId,
        sectionType as SectionType,
      );
      return {
        active: this.transformToProfileItems(result.active),
        drafts: this.transformToProfileItems(result.drafts),
      };
    } else {
      const items = await this.profileVersionService.getActiveProfile(
        auth0UserId,
        sectionType as SectionType,
      );
      return this.transformToProfileItems(items);
    }
  }

  /**
   * Get version history for multiple canonical items (bulk)
   * POST /api/v1/profile/versions/bulk
   */
  @Post('versions/bulk')
  @ApiOperation({
    summary: 'Get version history for multiple canonical items',
    description:
      'Returns version histories for multiple items in a single request',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        canonicalIds: {
          type: 'array',
          items: { type: 'string' },
          example: ['experience-123', 'skills-456'],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Version histories keyed by canonical ID',
  })
  async getBulkVersionHistory(
    @Body() body: { canonicalIds: string[] },
    @Req() req: Request,
  ): Promise<Record<string, unknown>> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/versions/bulk called by user ${auth0UserId} for ${body.canonicalIds.length} items`,
    );

    const result = await this.profileVersionService.getBulkVersionHistory(
      auth0UserId,
      body.canonicalIds,
    );

    // Transform each version history - return ItemVersion[] not ProfileItem[]
    const transformed: Record<string, unknown> = {};
    for (const [canonicalId, history] of Object.entries(result)) {
      const current =
        history.versions.find((v) => v.status === 'ACTIVE') || null;

      transformed[canonicalId] = {
        canonical_id: canonicalId,
        versions: history.versions, // Return raw versions, not transformed ProfileItems
        current: current ? this.transformToProfileItem(current) : null,
      };
    }

    return transformed;
  }

  /**
   * Get version history for a canonical item
   * GET /api/v1/profile/versions/:canonicalId
   */
  @Get('versions/:canonicalId')
  @ApiOperation({
    summary: 'Get version history for a canonical item',
    description:
      'Returns all versions for a specific item ordered by version number descending',
  })
  @ApiParam({
    name: 'canonicalId',
    description: 'Canonical ID of the item',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Version history',
    type: [ProfileItemVersionResponseDto],
  })
  @ApiResponse({
    status: 404,
    description: 'No versions found for canonical ID',
  })
  async getVersionHistory(
    @Param('canonicalId') canonicalId: string,
    @Req() req: Request,
  ): Promise<{
    canonical_id: string;
    versions: ProfileItemVersion[];
    current: ProfileItemView | null;
  }> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `GET /profile/versions/${canonicalId} called by user ${auth0UserId}`,
    );

    const versions =
      await this.profileVersionService.getVersionHistory(canonicalId);

    // Verify user owns this item
    if (versions.length > 0 && versions[0].auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to view this item',
      );
    }

    // For version history, return ItemVersion[] (flat structure), not ProfileItem[]
    const current = versions.find((v) => v.status === 'ACTIVE') || null;

    return {
      canonical_id: canonicalId,
      versions: versions, // Return raw versions, not transformed ProfileItems
      current: current ? this.transformToProfileItem(current) : null,
    };
  }

  /**
   * Get conflicts (items with multiple draft versions)
   * GET /api/v1/profile/conflicts
   */
  @Get('conflicts')
  @ApiOperation({
    summary: 'Get conflicts',
    description: 'Returns items with multiple draft versions (conflicts)',
  })
  @ApiQuery({
    name: 'sectionType',
    description: 'Filter by section type',
    required: false,
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @ApiResponse({
    status: 200,
    description: 'Conflict groups',
    type: [ConflictGroupResponseDto],
  })
  async getConflicts(
    @Query('sectionType') sectionType?: string,
    @Req() req?: Request,
  ): Promise<ConflictGroupView[]> {
    const auth0UserId = (req?.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    // Validate section type if provided
    if (
      sectionType &&
      !Object.values(SectionType).includes(sectionType as SectionType)
    ) {
      throw new BadRequestException(`Invalid section type: ${sectionType}`);
    }

    this.logger.log(
      `GET /profile/conflicts?sectionType=${sectionType || 'all'} called by user ${auth0UserId}`,
    );

    const conflicts = await this.profileVersionService.getConflicts(
      auth0UserId,
      sectionType as SectionType | undefined,
    );
    return conflicts.map((c) => this.transformConflictGroup(c));
  }

  /**
   * Create a new item (active immediately)
   * POST /api/v1/profile/:sectionType
   */
  @Post(':sectionType')
  @ApiOperation({
    summary: 'Create a new profile item',
    description: 'Creates a new item with ACTIVE status (user-created)',
  })
  @ApiParam({
    name: 'sectionType',
    description: 'Section type',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @ApiBody({ type: CreateItemDto })
  @ApiResponse({
    status: 201,
    description: 'Created item',
    type: ProfileItemVersionResponseDto,
  })
  async createItem(
    @Param('sectionType') sectionType: string,
    @Body() createItemDto: CreateItemDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    // Validate section type
    if (!Object.values(SectionType).includes(sectionType as SectionType)) {
      throw new BadRequestException(`Invalid section type: ${sectionType}`);
    }

    // Ensure sectionType in DTO matches path parameter
    if (createItemDto.sectionType !== sectionType) {
      throw new BadRequestException(
        'Section type in body must match path parameter',
      );
    }

    this.logger.log(
      `POST /profile/${sectionType} called by user ${auth0UserId}`,
    );

    // Check if this is a single-item section
    let result;
    if (
      sectionType === SectionType.ABOUT_ME ||
      sectionType === SectionType.SKILLS_SUMMARY
    ) {
      // Use updateSingleItemSection for single-item sections
      result = await this.profileVersionService.updateSingleItemSection({
        userId: auth0UserId,
        sectionType: sectionType,
        data: createItemDto.data as JsonValue,
        createdBy: 'USER',
      });
    } else {
      // Use createListItem for list sections
      result = await this.profileVersionService.createListItem({
        userId: auth0UserId,
        sectionType: sectionType,
        data: createItemDto.data as JsonValue,
        createdBy: 'USER',
      });
    }
    return this.transformToProfileItem(result);
  }

  /**
   * Create a draft version
   * POST /api/v1/profile/:sectionType/draft
   */
  @Post(':sectionType/draft')
  @ApiOperation({
    summary: 'Create a draft version',
    description:
      'Creates a draft version that requires user approval. Can be for a new item or an update to existing item.',
  })
  @ApiParam({
    name: 'sectionType',
    description: 'Section type',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @ApiBody({ type: CreateDraftVersionDto })
  @ApiResponse({
    status: 201,
    description: 'Created draft version',
    type: ProfileItemVersionResponseDto,
  })
  async createDraft(
    @Param('sectionType') sectionType: string,
    @Body() createDraftDto: CreateDraftVersionDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    // Validate section type
    if (!Object.values(SectionType).includes(sectionType as SectionType)) {
      throw new BadRequestException(`Invalid section type: ${sectionType}`);
    }

    // Ensure sectionType in DTO matches path parameter
    if (createDraftDto.sectionType !== sectionType) {
      throw new BadRequestException(
        'Section type in body must match path parameter',
      );
    }

    this.logger.log(
      `POST /profile/${sectionType}/draft called by user ${auth0UserId}`,
    );

    const result = await this.profileVersionService.createDraftVersion({
      userId: auth0UserId,
      sectionType: createDraftDto.sectionType,
      data: createDraftDto.data as JsonValue,
      createdBy: createDraftDto.createdBy,
      canonicalId: createDraftDto.canonicalId,
    });
    return this.transformToProfileItem(result);
  }

  /**
   * Update a draft version
   * PUT /api/v1/profile/versions/:versionId
   */
  @Put('versions/:versionId')
  @ApiOperation({
    summary: 'Update a draft version',
    description: 'Updates the data of an existing draft version',
  })
  @ApiParam({
    name: 'versionId',
    description: 'Version ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiBody({ type: UpdateDraftVersionDto })
  @ApiResponse({
    status: 200,
    description: 'Updated draft version',
    type: ProfileItemVersionResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Version not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Version is not a draft',
  })
  async updateDraft(
    @Param('versionId') versionId: string,
    @Body() updateDraftDto: UpdateDraftVersionDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `PUT /profile/versions/${versionId} called by user ${auth0UserId}`,
    );

    // Get the version to verify ownership and status
    const version = await this.profileVersionService.getVersionById(versionId);

    if (!version) {
      throw new BadRequestException('Version not found');
    }

    if (version.auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to update this version',
      );
    }

    if (version.status !== 'DRAFT') {
      throw new BadRequestException('Can only update draft versions');
    }

    // Update the draft data in-place
    const result = await this.profileVersionService.updateDraftData(
      versionId,
      updateDraftDto.data as JsonValue,
      updateDraftDto.user_edited,
    );

    return this.transformToProfileItem(result);
  }

  /**
   * Update an active item (creates new ACTIVE version with history)
   * PUT /api/v1/profile/:sectionType/:canonicalId
   */
  @Put(':sectionType/:canonicalId')
  @ApiOperation({
    summary: 'Update an active item',
    description:
      'Creates a new ACTIVE version and supersedes the old one (preserves history)',
  })
  @ApiParam({
    name: 'sectionType',
    description: 'Section type',
    enum: Object.values(SectionType),
    example: 'EXPERIENCE',
  })
  @ApiParam({
    name: 'canonicalId',
    description: 'Canonical ID of the item',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiBody({ type: UpdateDraftVersionDto })
  @ApiResponse({
    status: 200,
    description: 'New ACTIVE version created',
    type: ProfileItemVersionResponseDto,
  })
  async updateActiveItem(
    @Param('sectionType') sectionType: string,
    @Param('canonicalId') canonicalId: string,
    @Body() updateDto: UpdateDraftVersionDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `PUT /profile/${sectionType}/${canonicalId} called by user ${auth0UserId}`,
    );

    // Check if this is a single-item section or list section
    const isSingleItemSection =
      sectionType === 'ABOUT_ME' || sectionType === 'SKILLS_SUMMARY';

    let result;
    if (isSingleItemSection) {
      // Use updateSingleItemSection for single-item sections
      result = await this.profileVersionService.updateSingleItemSection({
        userId: auth0UserId,
        sectionType: sectionType,
        data: updateDto.data as JsonValue,
        createdBy: CreatorType.USER,
      });
    } else {
      // Use updateListItem for list sections
      result = await this.profileVersionService.updateListItem({
        canonicalId,
        data: updateDto.data as JsonValue,
        createdBy: CreatorType.USER,
      });
    }

    return this.transformToProfileItem(result);
  }

  /**
   * Delete a draft version
   * DELETE /api/v1/profile/versions/:versionId
   *
   * NOTE: This route MUST come before :sectionType/:canonicalId to avoid route conflicts
   */
  @Delete('versions/:versionId')
  @ApiOperation({
    summary: 'Delete a draft version',
    description: 'Deletes a draft version (reject)',
  })
  @ApiParam({
    name: 'versionId',
    description: 'Version ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'Draft deleted successfully',
  })
  @ApiResponse({
    status: 404,
    description: 'Version not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Version is not a draft',
  })
  async deleteDraft(
    @Param('versionId') versionId: string,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `DELETE /profile/versions/${versionId} called by user ${auth0UserId}`,
    );

    // Get the version to verify ownership
    const version = await this.profileVersionService.getVersionById(versionId);

    if (!version) {
      throw new BadRequestException('Version not found');
    }

    if (version.auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to delete this version',
      );
    }

    await this.profileVersionService.deleteDraft(versionId);

    return { message: 'Draft deleted successfully' };
  }

  /**
   * Delete an item (archives all versions)
   * DELETE /api/v1/profile/:sectionType/:canonicalId
   */
  @Delete(':sectionType/:canonicalId')
  @ApiOperation({
    summary: 'Delete an item',
    description: 'Archives all versions of an item (marks as ARCHIVED)',
  })
  @ApiParam({
    name: 'sectionType',
    description: 'Section type',
    enum: Object.values(SectionType),
    example: 'EXPERIENCE',
  })
  @ApiParam({
    name: 'canonicalId',
    description: 'Canonical ID of the item',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 204,
    description: 'Item deleted successfully',
  })
  async deleteItem(
    @Param('sectionType') sectionType: string,
    @Param('canonicalId') canonicalId: string,
    @Req() req: Request,
  ): Promise<void> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `DELETE /profile/${sectionType}/${canonicalId} called by user ${auth0UserId}`,
    );

    // Use deleteListItem (works for both single and list items)
    await this.profileVersionService.deleteListItem(canonicalId);
  }

  /**
   * Bulk promote drafts to active
   * POST /api/v1/profile/versions/bulk-promote
   */
  @Post('versions/bulk-promote')
  @ApiOperation({
    summary: 'Bulk promote drafts to active',
    description:
      'Promotes multiple draft versions to active status in a single request',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        versionIds: {
          type: 'array',
          items: { type: 'string' },
          example: ['version-id-1', 'version-id-2'],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Bulk promotion results',
  })
  async bulkPromoteDrafts(
    @Body() body: { versionIds: string[] },
    @Req() req: Request,
  ): Promise<{
    results: ProfileItemView[];
    errors: Array<{ versionId: string; error: string }>;
  }> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/versions/bulk-promote called by user ${auth0UserId} for ${body.versionIds.length} versions`,
    );

    const results: ProfileItemView[] = [];
    const errors: Array<{ versionId: string; error: string }> = [];

    // Process each version
    for (const versionId of body.versionIds) {
      try {
        // Verify ownership
        const version =
          await this.profileVersionService.getVersionById(versionId);
        if (!version) {
          errors.push({ versionId, error: 'Version not found' });
          continue;
        }
        if (version.auth0_user_id !== auth0UserId) {
          errors.push({ versionId, error: 'Unauthorized' });
          continue;
        }

        const result = await this.profileVersionService.promoteDraftToActive({
          versionId,
        });
        results.push(this.transformToProfileItem(result));
      } catch (error) {
        errors.push({
          versionId,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    this.logger.log(
      `Bulk promote completed: ${results.length} succeeded, ${errors.length} failed`,
    );

    return { results, errors };
  }

  /**
   * Bulk delete drafts
   * POST /api/v1/profile/versions/bulk-delete
   */
  @Post('versions/bulk-delete')
  @ApiOperation({
    summary: 'Bulk delete drafts',
    description: 'Deletes multiple draft versions in a single request',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        versionIds: {
          type: 'array',
          items: { type: 'string' },
          example: ['version-id-1', 'version-id-2'],
        },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Bulk deletion results',
  })
  async bulkDeleteDrafts(
    @Body() body: { versionIds: string[] },
    @Req() req: Request,
  ): Promise<{
    successCount: number;
    errors: Array<{ versionId: string; error: string }>;
  }> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/versions/bulk-delete called by user ${auth0UserId} for ${body.versionIds.length} versions`,
    );

    let successCount = 0;
    const errors: Array<{ versionId: string; error: string }> = [];

    // Process each version
    for (const versionId of body.versionIds) {
      try {
        // Verify ownership
        const version =
          await this.profileVersionService.getVersionById(versionId);
        if (!version) {
          errors.push({ versionId, error: 'Version not found' });
          continue;
        }
        if (version.auth0_user_id !== auth0UserId) {
          errors.push({ versionId, error: 'Unauthorized' });
          continue;
        }

        await this.profileVersionService.deleteDraft(versionId);
        successCount++;
      } catch (error) {
        errors.push({
          versionId,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      }
    }

    this.logger.log(
      `Bulk delete completed: ${successCount} succeeded, ${errors.length} failed`,
    );

    return { successCount, errors };
  }

  /**
   * Promote a draft to active
   * POST /api/v1/profile/versions/:versionId/promote
   */
  @Post('versions/:versionId/promote')
  @ApiOperation({
    summary: 'Promote a draft to active',
    description:
      'Promotes a draft version to active status (accept). Marks previous active version as superseded.',
  })
  @ApiParam({
    name: 'versionId',
    description: 'Version ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiBody({ type: PromoteDraftDto, required: false })
  @ApiResponse({
    status: 200,
    description: 'Promoted version',
    type: ProfileItemVersionResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Version not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Version is not a draft',
  })
  async promoteDraft(
    @Param('versionId') versionId: string,
    @Body() promoteDraftDto: PromoteDraftDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/versions/${versionId}/promote called by user ${auth0UserId}`,
    );

    // Get the version directly by ID to verify ownership
    const version = await this.profileVersionService.getVersionById(versionId);

    if (!version) {
      throw new BadRequestException('Version not found');
    }

    if (version.auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to promote this version',
      );
    }

    const result = await this.profileVersionService.promoteDraftToActive({
      versionId,
      userEdited: promoteDraftDto?.userEdited,
    });
    return this.transformToProfileItem(result);
  }

  /**
   * Revert to a previous version
   * POST /api/v1/profile/versions/:versionId/revert
   */
  @Post('versions/:versionId/revert')
  @ApiOperation({
    summary: 'Revert to a previous version',
    description:
      'Creates a new active version from an old version data. The old version data is copied to a new version.',
  })
  @ApiParam({
    name: 'versionId',
    description: 'Version ID to revert to',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiResponse({
    status: 200,
    description: 'New active version created from old data',
    type: ProfileItemVersionResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Version not found',
  })
  async revertToVersion(
    @Param('versionId') versionId: string,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/versions/${versionId}/revert called by user ${auth0UserId}`,
    );

    // Get the version to verify ownership and get canonical_id
    const version = await this.profileVersionService.getVersionById(versionId);

    if (!version) {
      throw new BadRequestException('Version not found');
    }

    if (version.auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to revert this version',
      );
    }

    const result = await this.profileVersionService.revertToVersion({
      canonicalId: version.canonical_id,
      versionId,
    });
    return this.transformToProfileItem(result);
  }

  /**
   * Resolve a conflict
   * POST /api/v1/profile/conflicts/:canonicalId/resolve
   */
  @Post('conflicts/:canonicalId/resolve')
  @ApiOperation({
    summary: 'Resolve a conflict',
    description:
      'Resolves a conflict by choosing one draft version to promote. Other drafts are deleted.',
  })
  @ApiParam({
    name: 'canonicalId',
    description: 'Canonical ID of the conflicted item',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  @ApiBody({ type: ResolveConflictDto })
  @ApiResponse({
    status: 200,
    description: 'Promoted version (conflict resolved)',
    type: ProfileItemVersionResponseDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Version not found',
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid conflict resolution',
  })
  async resolveConflict(
    @Param('canonicalId') canonicalId: string,
    @Body() resolveConflictDto: ResolveConflictDto,
    @Req() req: Request,
  ): Promise<ProfileItemView> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException('User not authenticated');
    }

    this.logger.log(
      `POST /profile/conflicts/${canonicalId}/resolve called by user ${auth0UserId}`,
    );

    // Get the version to verify ownership
    const versions =
      await this.profileVersionService.getVersionHistory(canonicalId);

    if (versions.length === 0) {
      throw new BadRequestException('Canonical ID not found');
    }

    if (versions[0].auth0_user_id !== auth0UserId) {
      throw new UnauthorizedException(
        'You do not have permission to resolve this conflict',
      );
    }

    const result = await this.profileVersionService.resolveConflict({
      canonicalId,
      chosenVersionId: resolveConflictDto.chosenVersionId,
    });
    return this.transformToProfileItem(result);
  }
}
