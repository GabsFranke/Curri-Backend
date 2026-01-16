import { IsOptional, IsObject, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class TutorialPreferencesDto {
  @ApiProperty({
    description: 'Current tutorial step',
    example: 'needs_credits',
    required: false,
  })
  @IsOptional()
  currentStep?: string;

  @ApiProperty({
    description: 'Timestamp when tutorial was completed',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  completedAt?: Date | null;

  @ApiProperty({
    description: 'Timestamp when tutorial was skipped',
    example: '2024-01-15T10:30:00Z',
    required: false,
  })
  @IsOptional()
  skippedAt?: Date | null;

  @ApiProperty({
    description: 'Whether profile tour was completed',
    example: true,
    required: false,
  })
  @IsOptional()
  profileTourCompleted?: boolean;

  @ApiProperty({
    description: 'Whether dashboard tour was completed',
    example: true,
    required: false,
  })
  @IsOptional()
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
}
