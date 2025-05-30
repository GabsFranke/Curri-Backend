import { ApiProperty, PartialType, OmitType } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  ValidateNested,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CvStatus, Prisma } from '@prisma/client'; // Assuming CvStatus is an enum in Prisma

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
  job_description_context?: string | null;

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

  @ApiProperty({ example: 'Error during PDF generation.', required: false })
  @IsOptional()
  @IsString()
  error_message?: string | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;
}

// For creating a new CV - initial request, content generation will be handled by agent
export class CreateCvRequestDto {
  @ApiProperty({
    example: 'My First CV',
    description: 'Optional name for the new CV',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  cv_name?: string;

  @ApiProperty({
    example: 't1p2l3t4-e5f6-7890-1234-567890template',
    description: 'ID of the template to use',
  })
  @IsUUID()
  @IsNotEmpty()
  template_id: string;

  // job_description_context might be passed to an agent later, not necessarily at initial CV metadata creation
  @ApiProperty({
    example: 'Software Engineer position at Tech Corp',
    required: false,
    description: 'Initial job description context if available',
  })
  @IsOptional()
  @IsString()
  job_description_context?: string;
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
  ] as const),
) {
  @ApiProperty({ example: 'My Updated CV Name', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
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
