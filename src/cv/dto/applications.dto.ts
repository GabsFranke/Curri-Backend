import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateBy,
  ValidateIf,
} from 'class-validator';
import {
  CvApplicationStatus,
  type CvApplication,
  type CvApplicationEvent,
} from '@prisma/client';
import type { MatchTier } from '../../jobs/types/job-search.types';
import {
  CreateCvApplicationDto,
  TITLE_MAX,
  UpdateCvApplicationDto,
} from './cv.dto';

/** `source` of an application made from a Jobs For You posting, unless given. */
export const JOBS_FOR_YOU_SOURCE = 'jobs-for-you';

/**
 * `POST /applications` body: an application, sent with one of your CVs or
 * none, and made from a Jobs For You posting or not. With `posting_id`,
 * `company_name`, `job_title` and `application_url` default to the
 * posting's, so `company_name` is required only without it.
 */
export class CreateApplicationDto extends OmitType(CreateCvApplicationDto, [
  'company_name',
] as const) {
  @ApiPropertyOptional({
    example: 'Acme Corp',
    description:
      "Company name; required without posting_id, else the posting's",
  })
  @ValidateIf(
    (dto: CreateApplicationDto, value: unknown) =>
      value !== undefined || dto.posting_id == null,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITLE_MAX)
  company_name?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef',
    description: 'One of your CVs, the one the application was sent with',
  })
  @IsOptional()
  @IsUUID()
  cv_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    example: 'b2c3d4e5-f6a7-4901-8345-67890abcdef1',
    description:
      'The Jobs For You posting the application is for. One application per posting: when you already have one, it is returned unchanged with 200.',
  })
  @IsOptional()
  @IsUUID()
  posting_id?: string;
}

/** `PATCH /applications/:id` body. */
export class UpdateApplicationDto extends UpdateCvApplicationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    nullable: true,
    example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef',
    description:
      'One of your CVs, the one the application was sent with; null removes the CV',
  })
  @IsOptional()
  @IsUUID()
  cv_id?: string | null;
}

/** An application as the API returns it, with the CV it was sent with. */
export type ApplicationWithCv = CvApplication & {
  cv: { id: string; cv_name: string | null } | null;
};

/** One status change; `from_status` null = the application was added. */
export type ApplicationEvent = Omit<CvApplicationEvent, 'application_id'>;

/** `GET /applications/:id`: the application and its events, oldest first. */
export type ApplicationDetail = ApplicationWithCv & {
  events: ApplicationEvent[];
};

/** Most jobs `GET /applications/saved-jobs` returns. */
export const SAVED_JOBS_MAX = 200;

/** `GET /applications/saved-jobs`: a job saved in Jobs For You, not applied to. */
export type SavedJob = {
  posting_id: string;
  title: string;
  company: string;
  location: string;
  is_remote: boolean;
  url: string;
  saved_at: Date;
  match_tier: MatchTier | null;
  match_overall: number | null;
  /** Only while that CV exists and is the user's. */
  tailored_cv_id: string | null;
};

/** Actions `POST /applications/bulk` applies. */
export const APPLICATION_BULK_ACTIONS = ['move', 'delete'] as const;
export type ApplicationBulkAction = (typeof APPLICATION_BULK_ACTIONS)[number];

/** Most applications one bulk request may name. */
export const APPLICATION_BULK_MAX_IDS = 100;

/** `POST /applications/bulk` body. */
export class BulkApplicationActionDto {
  @ApiProperty({ enum: [...APPLICATION_BULK_ACTIONS], example: 'move' })
  @IsIn(APPLICATION_BULK_ACTIONS)
  action: ApplicationBulkAction;

  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: APPLICATION_BULK_MAX_IDS,
    uniqueItems: true,
    description: `Application ids (UUIDs), 1 to ${APPLICATION_BULK_MAX_IDS}, no repeats`,
    example: ['a1b2c3d4-e5f6-4890-9234-567890abcdef'],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(APPLICATION_BULK_MAX_IDS)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids: string[];

  @ApiPropertyOptional({
    enum: CvApplicationStatus,
    example: CvApplicationStatus.REJECTED,
    description: 'The status to move to: required for move, refused for delete',
  })
  // Validated for move, and whenever given, so that a status sent with
  // delete fails the check below instead of being ignored.
  @ValidateIf(
    (dto: BulkApplicationActionDto) =>
      dto.action === 'move' || dto.status !== undefined,
  )
  @ValidateBy({
    name: 'statusOnlyForMove',
    validator: {
      validate: (_value, args) =>
        (args?.object as BulkApplicationActionDto | undefined)?.action ===
        'move',
      defaultMessage: () => 'status is only allowed for move',
    },
  })
  @IsDefined({ message: 'status is required for move' })
  @IsEnum(CvApplicationStatus)
  status?: CvApplicationStatus;
}

/** Why a bulk action failed for one application. */
export const APPLICATION_BULK_FAILURE_REASONS = ['not_found', 'error'] as const;
export type ApplicationBulkFailureReason =
  (typeof APPLICATION_BULK_FAILURE_REASONS)[number];

export class BulkApplicationActionFailureDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-4890-9234-567890abcdef' })
  id: string;

  @ApiProperty({
    enum: [...APPLICATION_BULK_FAILURE_REASONS],
    description:
      "not_found: not one of the caller's applications; error: the write failed",
  })
  reason: ApplicationBulkFailureReason;
}

/** `POST /applications/bulk` response. */
export class BulkApplicationActionResultDto {
  @ApiProperty({
    type: [String],
    description:
      'Ids the action succeeded for, in request order; a move to the status an application has counts, with no event',
  })
  succeeded: string[];

  @ApiProperty({ type: [BulkApplicationActionFailureDto] })
  failed: BulkApplicationActionFailureDto[];

  @ApiProperty({
    type: 'array',
    items: { type: 'object' },
    description:
      'The moved applications after the move, as GET /applications returns them, in request order; empty for delete',
  })
  applications: ApplicationWithCv[];
}
