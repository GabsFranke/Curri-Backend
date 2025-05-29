import { ApiProperty, OmitType } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsUUID,
  IsEnum,
  IsBoolean,
  IsObject,
  ValidateNested,
  IsArray,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CvStatus, Prisma } from '@prisma/client'; // Assuming CvStatus enum is in Prisma client

// Base DTO for CvMetadata, reflecting the Prisma model
export class CvMetadataDto {
  @ApiProperty({
    example: 'clx0k4x5j0000m8x0h7f3k2q1',
    description: 'Unique identifier for the CV metadata record',
  })
  @IsUUID()
  id: string;

  @ApiProperty({ example: 'auth0|user123', description: 'User ID from Auth0' })
  @IsString()
  auth0_user_id: string;

  @ApiProperty({
    example: 'My Software Engineer CV',
    description: 'Name of the CV',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  cv_name?: string | null;

  @ApiProperty({
    example: 'session_abc123',
    description: 'Associated chat session ID',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  chat_session_id?: string | null;

  @ApiProperty({
    enum: CvStatus,
    example: CvStatus.DRAFT,
    description: 'Current status of the CV',
  })
  @IsEnum(CvStatus)
  status: CvStatus;

  @ApiProperty({
    example: 'tpl_abc123',
    description: 'ID of the template used for this CV',
  })
  @IsUUID()
  template_id: string;

  @ApiProperty({
    example: 'Looking for a challenging role in backend development...',
    description: 'Job description context used for tailoring',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  job_description_context?: string | null;

  @ApiProperty({
    description: 'Structured JSON content of the CV for preview',
    required: false,
    // type: 'object', // Removed
    nullable: true,
  })
  @IsObject()
  @IsOptional()
  preview_content?: Prisma.JsonValue | null; // Prisma.JsonValue can represent any JSON structure

  // content_embedding is not typically part of request/response DTOs directly

  @ApiProperty({
    example: 'cvs/user123/my_cv.pdf',
    description: 'Storage location key for the generated PDF',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  pdf_storage_location_key?: string | null;

  @ApiProperty({
    example: true,
    description: 'Whether this CV is marked as a favorite',
  })
  @IsBoolean()
  is_favorite: boolean;

  @ApiProperty({
    example: 'Error during PDF generation.',
    description: 'Error message if processing failed',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  error_message?: string | null;

  @ApiProperty({ description: 'Timestamp of creation' })
  created_at: Date;

  @ApiProperty({ description: 'Timestamp of last update' })
  updated_at: Date;
}

// DTO for creating a new CV metadata record (initial request, perhaps from agent)
// Some fields will be set by the service (id, auth0_user_id from context, status initially DRAFT, timestamps)
export class CreateCvRequestDto {
  @ApiProperty({
    example: 'My First CV',
    description: 'Name for the CV',
    required: false,
  })
  @IsString()
  @IsOptional()
  cv_name?: string;

  @ApiProperty({
    example: 'tpl_abc123',
    description: 'ID of the template to use',
  })
  @IsUUID()
  @IsNotEmpty()
  template_id: string;

  @ApiProperty({
    example: 'Looking for a challenging role...',
    description: 'Job description context',
    required: false,
  })
  @IsString()
  @IsOptional()
  job_description_context?: string;

  @ApiProperty({
    description: 'Initial structured JSON content for the CV preview',
    required: false,
    // type: 'object', // Removed
  })
  @IsObject()
  @IsOptional()
  preview_content?: Prisma.JsonValue; // Or a more specific DTO if the structure is fixed

  // chat_session_id might be passed if this creation is part of an agent interaction
  @ApiProperty({
    example: 'session_abc123',
    description: 'Associated chat session ID',
    required: false,
  })
  @IsString()
  @IsOptional()
  chat_session_id?: string;
}

// DTO for updating CV metadata (e.g., renaming, changing favorite status)
export class UpdateCvMetadataDto {
  @ApiProperty({
    example: 'My Updated CV Name',
    description: 'New name for the CV',
    required: false,
  })
  @IsString()
  @IsOptional()
  cv_name?: string;

  @ApiProperty({
    example: false,
    description: 'New favorite status',
    required: false,
  })
  @IsBoolean()
  @IsOptional()
  is_favorite?: boolean;

  @ApiProperty({
    enum: CvStatus,
    example: CvStatus.FINALIZED,
    description: 'New status for the CV',
    required: false,
  })
  @IsEnum(CvStatus)
  @IsOptional()
  status?: CvStatus;

  @ApiProperty({
    description: 'Updated structured JSON content for the CV preview',
    required: false,
    // type: 'object', // Removed
  })
  @IsObject()
  @IsOptional()
  preview_content?: Prisma.JsonValue;
}

// DTO for paginated list of CV metadata
export class CvMetadataListItemDto extends OmitType(CvMetadataDto, [
  'job_description_context',
  'preview_content',
  'error_message',
  // 'auth0_user_id' // Often not needed in list items if context is user-specific
] as const) {}

export class PaginatedCvMetadataListDto {
  @ApiProperty({ type: [CvMetadataListItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CvMetadataListItemDto)
  items: CvMetadataListItemDto[];

  @ApiProperty({ example: 100, description: 'Total number of items' })
  total: number;

  @ApiProperty({ example: 1, description: 'Current page number' })
  page: number;

  @ApiProperty({ example: 10, description: 'Number of items per page' })
  limit: number;
}

// DTO for PDF generation status/response
export class PdfGenerationStatusDto {
  @ApiProperty({ example: 'clx0k4x5j0000m8x0h7f3k2q1', description: 'CV ID' })
  @IsUUID()
  cvId: string;

  @ApiProperty({
    example: 'PROCESSING | COMPLETED | FAILED',
    description: 'Status of PDF generation',
  })
  @IsString() // Could be an enum if more defined states
  status: string;

  @ApiProperty({
    example: '/static/cvs/user123/my_cv.pdf',
    description: 'Download URL for the PDF',
    required: false,
  })
  @IsString()
  @IsOptional()
  downloadUrl?: string;

  @ApiProperty({
    example: 'Error during PDF generation.',
    description: 'Error message if failed',
    required: false,
  })
  @IsString()
  @IsOptional()
  errorMessage?: string;
}

export class CvDownloadUrlDto {
  @ApiProperty({
    example: 'https://storage.googleapis.com/bucket/cv.pdf?signature=...',
    description: 'Secure download URL for the CV PDF',
  })
  @IsString()
  downloadUrl: string;
}
