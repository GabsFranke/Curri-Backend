import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';

/** A registered provider source id: lowercase, starts with a letter, max 32 chars. */
export const JOB_SOURCE_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;

/** Longest external job id accepted from clients. */
export const MAX_JOB_ID_LENGTH = 512;

/** No Unicode control characters (C0, DEL and C1). */
const NO_CONTROL_CHARS_PATTERN = /^\P{Cc}*$/u;

/**
 * Identifies one listing by provider source and external job id.
 *
 * Used both as a request body item (`JobRef`) and as the `@Param()` DTO of
 * every `:source/:jobId` route. Express URL-decodes path params, so `jobId`
 * is validated in its decoded form.
 */
export class JobRefDto {
  @ApiProperty({
    description: 'Lowercase provider source id',
    example: 'fixture',
    pattern: JOB_SOURCE_PATTERN.source,
  })
  @IsString()
  @Matches(JOB_SOURCE_PATTERN, {
    message: 'source must be a lowercase provider id',
  })
  source: string;

  @ApiProperty({
    description: "The provider's external job id",
    example: 'fx-01',
    minLength: 1,
    maxLength: MAX_JOB_ID_LENGTH,
  })
  @IsString()
  @Length(1, MAX_JOB_ID_LENGTH)
  @Matches(NO_CONTROL_CHARS_PATTERN, {
    message: 'jobId must not contain control characters',
  })
  jobId: string;
}
