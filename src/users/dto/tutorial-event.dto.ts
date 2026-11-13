import {
  IsString,
  IsEnum,
  IsOptional,
  IsObject,
  MaxLength,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export enum TutorialEventType {
  STEP_STARTED = 'STEP_STARTED',
  STEP_COMPLETED = 'STEP_COMPLETED',
  STEP_SKIPPED = 'STEP_SKIPPED',
  TUTORIAL_COMPLETED = 'TUTORIAL_COMPLETED',
  TUTORIAL_SKIPPED = 'TUTORIAL_SKIPPED',
}

export class CreateTutorialEventDto {
  @ApiProperty({
    description: 'Type of tutorial event',
    enum: TutorialEventType,
    example: TutorialEventType.STEP_STARTED,
  })
  @IsEnum(TutorialEventType)
  eventType: TutorialEventType;

  @ApiProperty({
    description: 'Tutorial step identifier',
    example: 'needs_credits',
  })
  @IsString()
  @MaxLength(100)
  step: string;

  @ApiProperty({
    description: 'Additional metadata about the event',
    required: false,
    example: { duration: 120, source: 'modal' },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;
}
