import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsEnum,
  IsBoolean,
  IsOptional,
  IsObject,
  IsArray,
  ArrayMaxSize,
  IsUUID,
} from 'class-validator';
import { SectionType, CreatorType } from '@prisma/client';

/**
 * DTO for creating a draft version
 */
export class CreateDraftVersionDto {
  @ApiProperty({
    description: 'Section type for the draft',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @IsEnum(SectionType)
  @IsNotEmpty()
  sectionType: SectionType;

  @ApiProperty({
    description: 'Data for the draft version',
    example: {
      job_title: 'Senior Developer',
      company_name: 'Acme Corp',
      start_date: '2020-01-01',
    },
  })
  @IsObject()
  @IsNotEmpty()
  data: Record<string, unknown>;

  @ApiProperty({
    description: 'Creator type',
    enum: CreatorType,
    example: 'USER',
  })
  @IsEnum(CreatorType)
  @IsNotEmpty()
  createdBy: CreatorType;

  @ApiPropertyOptional({
    description:
      'Canonical ID of existing item (for updates). Omit for new items.',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  @IsString()
  @IsOptional()
  canonicalId?: string;
}

/**
 * DTO for creating a new item (active immediately)
 */
export class CreateItemDto {
  @ApiProperty({
    description: 'Section type for the item',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  @IsEnum(SectionType)
  @IsNotEmpty()
  sectionType: SectionType;

  @ApiProperty({
    description: 'Data for the item',
    example: {
      job_title: 'Senior Developer',
      company_name: 'Acme Corp',
      start_date: '2020-01-01',
    },
  })
  @IsObject()
  @IsNotEmpty()
  data: Record<string, unknown>;
}

/**
 * DTO for updating a draft version
 */
export class UpdateDraftVersionDto {
  @ApiProperty({
    description: 'Updated data for the draft version',
    example: {
      job_title: 'Lead Developer',
      company_name: 'Acme Corp',
      start_date: '2020-01-01',
    },
  })
  @IsObject()
  @IsNotEmpty()
  data: Record<string, unknown>;

  @ApiPropertyOptional({
    description: 'Whether this edit was made by the user',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  user_edited?: boolean;
}

/**
 * DTO for promoting a draft to active
 */
export class PromoteDraftDto {
  @ApiPropertyOptional({
    description: 'Whether the user edited the draft before promoting',
    example: false,
  })
  @IsBoolean()
  @IsOptional()
  userEdited?: boolean;
}

/**
 * DTO for bulk promote and bulk delete of draft versions.
 * Version ids are Prisma uuid() values (v4), but the showcase seed writes
 * v5-shaped ids, so any UUID version is accepted.
 */
export class BulkVersionIdsDto {
  @ApiProperty({
    type: [String],
    maxItems: 100,
    description: 'Version ids (UUIDs), at most 100',
    example: ['123e4567-e89b-42d3-a456-426614174000'],
  })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  versionIds: string[];
}

/**
 * DTO for resolving a conflict
 */
export class ResolveConflictDto {
  @ApiProperty({
    description: 'ID of the version to promote (chosen version)',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  @IsString()
  @IsNotEmpty()
  chosenVersionId: string;
}

/**
 * Response DTO for version operations
 */
export class ProfileItemVersionResponseDto {
  @ApiProperty({
    description: 'Version ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
  })
  id: string;

  @ApiProperty({
    description: 'User ID',
    example: 'auth0|123456789',
  })
  auth0_user_id: string;

  @ApiProperty({
    description: 'Canonical ID (logical item ID)',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  canonical_id: string;

  @ApiProperty({
    description: 'Section type',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  section_type: SectionType;

  @ApiProperty({
    description: 'Version number',
    example: 1,
  })
  version: number;

  @ApiProperty({
    description: 'Parent version ID',
    example: '123e4567-e89b-12d3-a456-426614174000',
    nullable: true,
  })
  parent_id: string | null;

  @ApiProperty({
    description: 'Version status',
    example: 'ACTIVE',
  })
  status: string;

  @ApiProperty({
    description: 'Creator type',
    enum: CreatorType,
    example: 'USER',
  })
  created_by: CreatorType;

  @ApiProperty({
    description: 'Creation timestamp',
    example: '2024-01-01T00:00:00.000Z',
  })
  created_at: Date;

  @ApiProperty({
    description: 'Whether user approved this version',
    example: true,
  })
  user_approved: boolean;

  @ApiProperty({
    description: 'Whether user edited this version',
    example: false,
  })
  user_edited: boolean;

  @ApiProperty({
    description: 'Item data',
    example: {
      job_title: 'Senior Developer',
      company_name: 'Acme Corp',
      start_date: '2020-01-01',
    },
  })
  data: Record<string, unknown>;
}

/**
 * Response DTO for profile with drafts
 */
export class ProfileWithDraftsResponseDto {
  @ApiProperty({
    description: 'Active profile items',
    type: [ProfileItemVersionResponseDto],
  })
  active: ProfileItemVersionResponseDto[];

  @ApiProperty({
    description: 'Draft profile items',
    type: [ProfileItemVersionResponseDto],
  })
  drafts: ProfileItemVersionResponseDto[];
}

/**
 * Response DTO for conflict groups
 */
export class ConflictGroupResponseDto {
  @ApiProperty({
    description: 'Canonical ID of the conflicted item',
    example: 'experience-123e4567-e89b-12d3-a456-426614174000',
  })
  canonical_id: string;

  @ApiProperty({
    description: 'Section type',
    enum: SectionType,
    example: 'EXPERIENCE',
  })
  section_type: SectionType;

  @ApiProperty({
    description: 'Active version (if exists)',
    type: ProfileItemVersionResponseDto,
    nullable: true,
  })
  active_version: ProfileItemVersionResponseDto | null;

  @ApiProperty({
    description: 'Conflicting draft versions',
    type: [ProfileItemVersionResponseDto],
  })
  draft_versions: ProfileItemVersionResponseDto[];
}
