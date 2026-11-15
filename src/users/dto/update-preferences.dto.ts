import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';
import { SITE_LANGUAGES, type SiteLanguage } from '../site-languages';

export class TutorialPreferencesDto {
  @ApiProperty({
    description: 'Current tutorial step',
    example: 'needs_credits',
    required: false,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  currentStep?: string;

  @ApiProperty({
    description: 'Timestamp when tutorial was completed',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  completedAt?: string | null;

  @ApiProperty({
    description: 'Timestamp when tutorial was skipped',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  skippedAt?: string | null;

  @ApiProperty({
    description: 'Whether profile tour was completed',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  profileTourCompleted?: boolean;

  @ApiProperty({
    description: 'Whether dashboard tour was completed',
    example: true,
    required: false,
  })
  @IsOptional()
  @IsBoolean()
  dashboardTourCompleted?: boolean;
}

export class UpdatePreferencesDto {
  @ApiProperty({
    description: 'Tutorial preferences',
    type: TutorialPreferencesDto,
    required: false,
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => TutorialPreferencesDto)
  tutorial?: TutorialPreferencesDto;

  @ApiProperty({
    description: 'Site language of the user',
    enum: SITE_LANGUAGES,
    example: 'es',
    required: false,
  })
  @IsOptional()
  @IsIn(SITE_LANGUAGES)
  language?: SiteLanguage;
}
