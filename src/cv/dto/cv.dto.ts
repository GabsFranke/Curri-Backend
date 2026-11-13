import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  OmitType,
} from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  ValidateNested,
  IsObject,
  IsArray,
  IsDateString,
  IsISO8601,
  IsIn,
  ArrayMinSize,
  ArrayMaxSize,
  ArrayUnique,
  IsDefined,
  Length,
  MaxLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import { findUnsafeStyleValues } from '../template-safety';
import { Transform, Type } from 'class-transformer';
import {
  CvStatus,
  CvApplicationStatus,
  CvApplicationPriority,
  Prisma,
} from '@prisma/client';
import type { DeepPartial } from 'src/common/types/deep-partial.type';
import type { StyleVariables } from '../style-generation.service';
import { SENIORITIES } from '../../jobs/types/job-search.types';
import { ROLE_CATEGORIES } from '../../jobs/shared/types/job-requirements.types';
import { trimStringItems } from '../../jobs/dto/dto-transforms';
import { VALID_SECTION_KEYS_TUPLE } from '../../agent/schemas/section-visibility.schema';

/**
 * Refuses style overrides with a key or value that could leave its CSS
 * declaration. Overrides are partial, so no section is required.
 */
const IsSafeStyleValues = () =>
  ValidateBy({
    name: 'isSafeStyleValues',
    validator: {
      validate: (value) => findUnsafeStyleValues(value).length === 0,
      defaultMessage: (args) =>
        `style_overrides is not safe: ${findUnsafeStyleValues(args?.value).join(' ')}`,
    },
  });

// For representing a full CvMetadata object, often used as a response
export class CvMetadataDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-1234-567890abcdef' })
  @IsUUID()
  id: string;

  @ApiProperty({ example: 'user_123abc' })
  @IsString()
  auth0_user_id: string;

  @ApiProperty({ example: 'My Awesome CV', required: false })
  @IsOptional()
  @IsString()
  cv_name?: string | null;

  @ApiProperty({ example: 'session_xyz789', required: false })
  @IsOptional()
  @IsString()
  chat_session_id?: string | null;

  @ApiProperty({ enum: CvStatus, example: CvStatus.DRAFT })
  @IsEnum(CvStatus)
  status: CvStatus;

  @ApiProperty({ example: 't1p2l3t4-e5f6-7890-1234-567890template' })
  @IsUUID()
  template_id: string;

  @ApiProperty({
    example: 'Software Engineer position at Tech Corp',
    required: false,
  })
  @IsOptional()
  @IsString()
  job_description?: string | null;

  @ApiProperty({
    example: 'Senior Software Engineer',
    required: false,
  })
  @IsOptional()
  @IsString()
  job_title?: string | null;

  @ApiProperty({
    example: 'Acme Corp',
    required: false,
  })
  @IsOptional()
  @IsString()
  company_name?: string | null;

  @ApiProperty({
    example: 'https://example.com/jobs/123',
    required: false,
  })
  @IsOptional()
  @IsString()
  job_post_url?: string | null;

  @ApiProperty({
    type: Object, // Changed from 'object' to Object
    description: 'Structured JSON of the CV content for preview',
    required: false,
    // additionalProperties: true, // May not be needed with type: Object
  })
  @IsOptional()
  @IsObject() // Basic validation, more specific schema validation done by agent/service
  preview_content?: Prisma.JsonValue | null;

  @ApiProperty({ example: 'users/user_123abc/cvs/my_cv.pdf', required: false })
  @IsOptional()
  @IsString()
  pdf_storage_location_key?: string | null;

  @ApiProperty({ example: false })
  @IsBoolean()
  is_favorite: boolean;

  @ApiProperty({
    type: Object,
    description: 'Style overrides as JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  @IsSafeStyleValues()
  style_overrides?: Prisma.JsonValue | null;

  @ApiProperty({
    type: Object,
    description: 'Section visibility settings as JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  section_visibility?: Prisma.JsonValue | null;

  @ApiProperty({
    type: [String],
    description:
      'Section keys in the order the user put them; sections not listed follow in the template order',
    required: false,
  })
  @IsOptional()
  @IsArray()
  section_order?: Prisma.JsonValue | null;

  @ApiProperty({ example: 'Error during PDF generation.', required: false })
  @IsOptional()
  @IsString()
  error_message?: string | null;

  @ApiProperty({ example: 'v1.2', required: false })
  @IsOptional()
  @IsString()
  version?: string | null;

  @ApiProperty({ example: 'Notes about this CV', required: false })
  @IsOptional()
  @IsString()
  notes?: string | null;

  @ApiProperty({
    example: 'users/user_123abc/cvs/thumbnails/my_cv_thumb.png',
    required: false,
  })
  @IsOptional()
  @IsString()
  thumbnail_storage_location_key?: string | null;

  @ApiProperty({
    example: 'https://storage.googleapis.com/bucket/path/thumbnail.png',
    required: false,
    description: 'Signed URL for thumbnail (included in list responses)',
  })
  @IsOptional()
  @IsString()
  thumbnailUrl?: string | null;

  @ApiProperty({
    example: ['backend', 'senior', 'nodejs'],
    required: false,
    type: [String],
  })
  @IsArray()
  @IsString({ each: true })
  tags: string[];

  @ApiProperty({ example: '2025-10-26T12:00:00Z', required: false })
  @IsOptional()
  last_downloaded_at?: Date | null;

  @ApiProperty({ example: 3 })
  application_count: number;

  @ApiProperty({
    enum: [...SENIORITIES],
    nullable: true,
    required: false,
    description:
      'From the job title, as job postings are classified; null without a job title',
  })
  @IsOptional()
  @IsIn(SENIORITIES)
  seniority?: string | null;

  @ApiProperty({
    enum: [...ROLE_CATEGORIES],
    nullable: true,
    required: false,
    description:
      'From the cached extraction of the posting a Tailor CV wrote; null when there is none',
  })
  @IsOptional()
  @IsIn(ROLE_CATEGORIES)
  role_category?: string | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;
}

/**
 * Length bounds of the free-text fields of a CV and its applications. They
 * are well above what a person writes and far below the 10 MB body limit.
 */
const NAME_MAX = 120;
export const TITLE_MAX = 200;
const URL_MAX = 2048;
const NOTES_MAX = 2000;
const JOB_DESCRIPTION_MAX = 20_000;

/** Most tags one bulk tag request may name. */
export const CV_BULK_MAX_TAGS = 20;

/** Longest tag a bulk tag request may name, after trimming. */
export const CV_TAG_MAX_LENGTH = 50;

/** Most tags a CV may hold after a bulk `add_tags`. */
export const CV_MAX_TAGS = 30;

export class CreateCvDraftDto {
  @ApiProperty({
    example: 'My First CV',
    description: 'A descriptive name for the new CV',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX)
  cv_name: string;

  @ApiProperty({
    example: 't1p2l3t4-e5f6-7890-1234-567890template',
    description: 'ID of the template to use',
  })
  @IsUUID()
  @IsNotEmpty()
  template_id: string;

  @ApiProperty({
    example: 'Software Engineer position at Tech Corp',
    required: false,
    description: 'Initial job description context if available',
  })
  @IsOptional()
  @IsString()
  @MaxLength(JOB_DESCRIPTION_MAX)
  job_description?: string;

  @ApiProperty({
    example: 'Senior Software Engineer',
    required: false,
    description: 'Job title for the role',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  job_title?: string;

  @ApiProperty({
    example: 'Acme Corp',
    required: false,
    description: 'Company name for the role',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  company_name?: string;

  @ApiProperty({
    example: 'https://example.com/jobs/123',
    required: false,
    description: 'Job posting URL',
  })
  @IsOptional()
  @IsString()
  @MaxLength(URL_MAX)
  job_post_url?: string;

  @ApiProperty({
    description: 'Optional initial JSON object for the CV content.',
    type: Object,
    required: false,
  })
  @IsOptional()
  @IsObject()
  initial_content?: Prisma.JsonValue;

  @ApiProperty({
    example: 'session_xyz789',
    required: false,
    description: 'The chat session ID if the CV is created within a chat',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  chat_session_id?: string;
}

// For updating CV metadata (name, favorite status, etc., but not preview_content directly via this DTO)
export class UpdateCvMetadataDto extends PartialType(
  OmitType(CvMetadataDto, [
    'id',
    'auth0_user_id',
    'preview_content', // preview_content is updated via a separate flow/agent
    'pdf_storage_location_key',
    'created_at',
    'updated_at',
    'chat_session_id', // Usually managed by chat/agent sessions
    'status', // Status is usually managed by the system/agents
    'error_message', // Usually managed by the system
    'application_count', // Managed by the system
    'last_downloaded_at', // Will be defined with proper validation below
    'thumbnail_storage_location_key', // Written only by thumbnail generation: a stored key is signed and later deleted
    'seniority', // Derived from job_title
    'role_category', // Written by Tailor CV only
  ] as const),
) {
  @ApiProperty({ example: 'My Updated CV Name', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(NAME_MAX)
  cv_name?: string;

  @ApiProperty({ example: true, required: false })
  @IsOptional()
  @IsBoolean()
  is_favorite?: boolean;

  @ApiProperty({
    example: 'new_template_id_uuid',
    required: false,
    description: 'Change the template for this CV',
  })
  @IsOptional()
  @IsUUID()
  template_id?: string;

  @ApiProperty({
    example: ['backend', 'senior', 'nodejs'],
    required: false,
    description: 'Tags for organizing CVs',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CV_MAX_TAGS)
  @IsString({ each: true })
  @MaxLength(CV_TAG_MAX_LENGTH, { each: true })
  tags?: string[];

  @ApiProperty({
    example: '2025-10-26T12:00:00Z',
    required: false,
    description: 'Last downloaded timestamp',
  })
  @IsOptional()
  @IsDateString()
  last_downloaded_at?: string;

  @ApiProperty({
    example: 'Software Engineer position at Tech Corp',
    required: false,
    description: 'Job description for the role',
  })
  @IsOptional()
  @IsString()
  @MaxLength(JOB_DESCRIPTION_MAX)
  job_description?: string;

  @ApiProperty({
    example: 'Senior Software Engineer',
    required: false,
    description: 'Job title for the role',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  job_title?: string;

  @ApiProperty({
    example: 'Acme Corp',
    required: false,
    description: 'Company name for the role',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  company_name?: string;

  @ApiProperty({
    example: 'https://example.com/jobs/123',
    required: false,
    description: 'Job posting URL',
  })
  @IsOptional()
  @IsString()
  @MaxLength(URL_MAX)
  job_post_url?: string;

  @ApiProperty({
    example: 'v1.2',
    required: false,
    description: 'Version number',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  version?: string;

  @ApiProperty({
    example: 'Notes about this CV',
    required: false,
    description: 'Additional notes',
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX)
  notes?: string;

  @ApiPropertyOptional({
    example: '2025-10-26T12:00:00.000Z',
    description:
      'The updated_at this client last saw. When it is no longer the current updated_at the save is refused with 409 and nothing is written. Omit to skip the check.',
  })
  @IsOptional()
  @IsISO8601()
  expected_updated_at?: string;
}

// For updating CV content (preview_content and section_metadata)
export class UpdateCvContentPayloadDto {
  @ApiProperty({
    type: Object,
    description: 'Partial preview content updates',
    required: false,
  })
  @IsOptional()
  @IsObject()
  preview_content?: DeepPartial<Prisma.JsonObject>;

  @ApiProperty({
    type: Object,
    description:
      'The whole section metadata; it replaces the stored one, so a key left out is removed',
    required: false,
  })
  @IsOptional()
  @IsObject()
  section_metadata?: DeepPartial<Prisma.JsonObject>;

  @ApiPropertyOptional({
    example: '2025-10-26T12:00:00.000Z',
    description:
      'The updated_at this client last saw. When it is no longer the current updated_at the save is refused with 409 and nothing is written. Omit to skip the check.',
  })
  @IsOptional()
  @IsISO8601()
  expected_updated_at?: string;
}

// For paginated list response
export class PaginatedCvMetadataListDto {
  @ApiProperty({ type: [CvMetadataDto] })
  @ValidateNested({ each: true })
  @Type(() => CvMetadataDto)
  data: CvMetadataDto[];

  @ApiProperty({ example: 100 })
  total: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  totalPages: number;
}

// For download URL response
export class CvDownloadUrlDto {
  @ApiProperty({
    example: 'https://storage.googleapis.com/bucket/path/to/cv.pdf',
  })
  @IsString()
  downloadUrl: string;

  @ApiProperty({
    example: 'my_awesome_cv_2024-05-30_a1b2c3d4.pdf',
    required: false,
  })
  @IsOptional()
  @IsString()
  pdfFileName?: string;
}

// This DTO is for the template details needed for rendering
export class DetailedTemplateDto {
  @ApiProperty({ example: 't1p2l3t4-e5f6-7890-1234-567890template' })
  @IsUUID()
  id: string;

  @ApiProperty({ example: 'Classic Modern' })
  @IsString()
  name: string;

  @ApiProperty({ example: '<div>...</div>' })
  @IsString()
  html_structure: string;

  @ApiProperty({ example: 'body { font-family: "Arial"; }' })
  @IsString()
  css_styles: string;
}

// This DTO combines CV metadata with its full template for rendering previews efficiently.
export class CvWithTemplateDto extends CvMetadataDto {
  @ApiProperty({ type: () => DetailedTemplateDto })
  @ValidateNested()
  @Type(() => DetailedTemplateDto)
  template: DetailedTemplateDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The Jobs posting the CV was tailored for, else the one posting its applications were made from; null when none',
  })
  posting_id?: string | null;
}

// DTO for updating CV style overrides and section visibility
export class UpdateCvCustomizationDto {
  @ApiProperty({
    type: Object,
    description:
      'The whole style overrides object (a partial StyleVariables object); it replaces the stored one, so {} resets the CV to its template. Omit to leave the stored overrides unchanged.',
    required: false,
  })
  @IsOptional()
  @IsObject()
  @IsSafeStyleValues()
  style_overrides?: DeepPartial<StyleVariables>;

  @ApiProperty({
    type: Object,
    description: 'Section visibility settings',
    example: {
      experience: true,
      education: true,
      skills: false,
      projects: true,
    },
    required: false,
  })
  @IsOptional()
  @IsObject()
  section_visibility?: Record<string, boolean>;

  @ApiProperty({
    type: [String],
    enum: VALID_SECTION_KEYS_TUPLE,
    description:
      'Section keys in the order the user put them. Each column of the template renders its sections in this order; sections not listed follow in the template order.',
    example: ['experience', 'summary', 'skills'],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(VALID_SECTION_KEYS_TUPLE, { each: true })
  section_order?: string[];

  @ApiProperty({
    example: 'new_template_id_uuid',
    required: false,
    description: 'Switch to a different template',
  })
  @IsOptional()
  @IsUUID()
  template_id?: string;

  @ApiPropertyOptional({
    example: '2025-10-26T12:00:00.000Z',
    description:
      'The updated_at this client last saw. When it is no longer the current updated_at the save is refused with 409 and nothing is written. Omit to skip the check.',
  })
  @IsOptional()
  @IsISO8601()
  expected_updated_at?: string;
}

// DTO for merging template and CV styles
export class MergedStylesDto {
  @ApiProperty({ type: Object, description: 'Final merged style variables' })
  @IsObject()
  final_styles: Record<string, unknown>;

  @ApiProperty({ example: 'body { font-family: var(--font-family); }' })
  @IsString()
  composed_css: string;

  @ApiProperty({
    type: Object,
    description: 'Section visibility configuration',
  })
  @IsObject()
  section_visibility: Record<string, boolean>;
}

// DTO for updating CV status
export class UpdateCvStatusDto {
  @ApiProperty({
    enum: CvStatus,
    example: CvStatus.PREVIEW_READY,
    description: 'The new status for the CV',
  })
  @IsEnum(CvStatus)
  status: CvStatus;
}

// DTO for creating a CV application
export class CreateCvApplicationDto {
  @ApiProperty({
    example: 'Acme Corp',
    description: 'Company name (required)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX)
  company_name: string;

  @ApiProperty({
    example: 'Senior Software Engineer',
    required: false,
    description: 'Job title',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  job_title?: string;

  @ApiProperty({
    example: '2025-10-26T00:00:00Z',
    description: 'Application date (required)',
  })
  @IsDateString()
  @IsNotEmpty()
  application_date: string;

  @ApiProperty({
    enum: CvApplicationStatus,
    example: CvApplicationStatus.APPLIED,
    required: false,
    description: 'Application status',
  })
  @IsOptional()
  @IsEnum(CvApplicationStatus)
  status?: CvApplicationStatus;

  @ApiProperty({
    example: 'Great culture fit, team of 10 engineers',
    required: false,
    description: 'Notes about the application',
  })
  @IsOptional()
  @IsString()
  @MaxLength(NOTES_MAX)
  notes?: string;

  @ApiProperty({
    example: 'https://example.com/jobs/123',
    required: false,
    description: 'Job posting URL',
  })
  @IsOptional()
  @IsString()
  @MaxLength(URL_MAX)
  application_url?: string;

  @ApiProperty({
    example: 'Jane Smith',
    required: false,
    description: 'Contact person or recruiter name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX)
  contact_person?: string;

  @ApiProperty({
    example: '2025-11-15T00:00:00Z',
    required: false,
    description: 'Follow-up date',
  })
  @IsOptional()
  @IsDateString()
  follow_up_date?: string;

  @ApiProperty({
    enum: CvApplicationPriority,
    example: CvApplicationPriority.HIGH,
    required: false,
    description: 'Priority level',
  })
  @IsOptional()
  @IsEnum(CvApplicationPriority)
  priority?: CvApplicationPriority;

  @ApiProperty({
    example: 'LinkedIn',
    required: false,
    description: 'Application source',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  source?: string;
}

/** Validates a PATCH field that is given, null included. */
const isGiven = (_dto: object, value: unknown) => value !== undefined;

/**
 * DTO for updating a CV application. A field left out keeps its value and
 * null clears an optional one; company_name, application_date and status
 * are required, so null is refused.
 */
export class UpdateCvApplicationDto extends PartialType(
  OmitType(CreateCvApplicationDto, [
    'company_name',
    'application_date',
    'status',
  ] as const),
) {
  @ApiPropertyOptional({
    example: 'Acme Corp',
    description: 'Company name; null is refused',
  })
  @ValidateIf(isGiven)
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX)
  company_name?: string;

  @ApiPropertyOptional({
    example: '2025-10-26T00:00:00Z',
    description: 'Application date; null is refused',
  })
  @ValidateIf(isGiven)
  @IsDateString()
  application_date?: string;

  @ApiPropertyOptional({
    enum: CvApplicationStatus,
    example: CvApplicationStatus.INTERVIEWING,
    description: 'Application status; null is refused',
  })
  @ValidateIf(isGiven)
  @IsEnum(CvApplicationStatus)
  status?: CvApplicationStatus;
}

/** Actions `POST /cvs/bulk` applies. */
export const CV_BULK_ACTIONS = [
  'delete',
  'archive',
  'restore',
  'favorite',
  'unfavorite',
  'add_tags',
  'remove_tags',
] as const;
export type CvBulkAction = (typeof CV_BULK_ACTIONS)[number];

/** Most CVs one bulk request may name. */
export const CV_BULK_MAX_IDS = 100;

/** Whether `action` takes `tags`. */
export function isCvTagAction(action: unknown): boolean {
  return action === 'add_tags' || action === 'remove_tags';
}

/** `POST /cvs/bulk` body. */
export class BulkCvActionDto {
  @ApiProperty({ enum: [...CV_BULK_ACTIONS], example: 'archive' })
  @IsIn(CV_BULK_ACTIONS)
  action: CvBulkAction;

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: CV_BULK_MAX_IDS,
    uniqueItems: true,
    description: `CV ids (UUIDs), 1 to ${CV_BULK_MAX_IDS}, no repeats`,
    example: ['a1b2c3d4-e5f6-4890-9234-567890abcdef'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CV_BULK_MAX_IDS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids: string[];

  @ApiPropertyOptional({
    type: [String],
    minItems: 1,
    maxItems: CV_BULK_MAX_TAGS,
    description: `Required for add_tags and remove_tags, rejected for the other actions: 1 to ${CV_BULK_MAX_TAGS} tags, each trimmed and 1 to ${CV_TAG_MAX_LENGTH} chars`,
    example: ['backend', 'remote'],
  })
  // Validated for the tag actions, and whenever given, so that tags sent
  // with another action fail the check below instead of being ignored.
  @ValidateIf(
    (dto: BulkCvActionDto) =>
      isCvTagAction(dto.action) || dto.tags !== undefined,
  )
  @ValidateBy({
    name: 'tagsOnlyForTagActions',
    validator: {
      validate: (_value, args) =>
        isCvTagAction((args?.object as BulkCvActionDto | undefined)?.action),
      defaultMessage: () => 'tags is only allowed for add_tags and remove_tags',
    },
  })
  @IsDefined({ message: 'tags is required for add_tags and remove_tags' })
  @Transform(trimStringItems)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(CV_BULK_MAX_TAGS)
  @IsString({ each: true })
  @Length(1, CV_TAG_MAX_LENGTH, { each: true })
  tags?: string[];
}

/** Why a bulk action failed for one CV. */
export const CV_BULK_FAILURE_REASONS = [
  'not_found',
  'error',
  'tag_limit',
] as const;
export type CvBulkFailureReason = (typeof CV_BULK_FAILURE_REASONS)[number];

export class BulkCvActionFailureDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef' })
  id: string;

  @ApiProperty({
    enum: [...CV_BULK_FAILURE_REASONS],
    description: `not_found: not one of the caller's CVs; tag_limit: the tags would exceed ${CV_MAX_TAGS}; error: the write failed`,
  })
  reason: CvBulkFailureReason;
}

/** `POST /cvs/bulk` response. */
export class BulkCvActionResultDto {
  @ApiProperty({
    type: [String],
    description:
      'Ids the action succeeded for, in request order; a no-op (archiving an archived CV) counts',
  })
  succeeded: string[];

  @ApiProperty({ type: [BulkCvActionFailureDto] })
  failed: BulkCvActionFailureDto[];
}
