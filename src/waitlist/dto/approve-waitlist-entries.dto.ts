import {
  IsArray,
  IsEmail,
  IsUUID,
  IsInt,
  Min,
  Max,
  IsOptional,
} from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export class ApproveWaitlistEntriesDto {
  @ApiProperty({
    description: 'Array of waitlist entry UUIDs to approve',
    example: ['123e4567-e89b-12d3-a456-426614174000'],
    required: false,
  })
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  ids?: string[];

  @ApiProperty({
    description: 'Array of email addresses to approve',
    example: ['user1@example.com', 'user2@example.com'],
    required: false,
  })
  @IsArray()
  @IsEmail({}, { each: true })
  @IsOptional()
  emails?: string[];

  @ApiProperty({
    description: 'Approve the first N pending entries',
    example: 10,
    minimum: 1,
    maximum: 1000,
    required: false,
  })
  @IsInt()
  @Min(1)
  @Max(1000)
  @IsOptional()
  first?: number;
}
