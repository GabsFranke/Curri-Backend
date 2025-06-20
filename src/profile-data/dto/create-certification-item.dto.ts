import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsUrl,
  IsNumber,
} from 'class-validator';

export class CreateCertificationItemDto {
  @ApiProperty({
    description: 'Name of the certification.',
    example: 'Certified Kubernetes Administrator (CKA)',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name: string;

  @ApiProperty({
    description: 'Organization that issued the certification.',
    example: 'The Linux Foundation',
    minLength: 2,
    maxLength: 255,
  })
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  issuing_organization: string;

  @ApiPropertyOptional({
    description: 'Date the certification was issued (ISO 8601 format).',
    example: '2023-01-15',
  })
  @IsOptional()
  @IsDateString()
  issue_date?: string;

  @ApiPropertyOptional({
    description:
      'Date the certification expires (ISO 8601 format), if applicable.',
    example: '2026-01-15',
  })
  @IsOptional()
  @IsDateString()
  expiration_date?: string;

  @ApiPropertyOptional({
    description: 'Order in which the certification should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;

  @ApiPropertyOptional({
    description: 'Credential ID or number.',
    example: 'LF-CKA-123456',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  credential_id?: string;

  @ApiPropertyOptional({
    description: 'URL to verify the certification.',
    example: 'https://certs.linuxfoundation.org/verify/cka-123456',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  credential_url?: string;
}
