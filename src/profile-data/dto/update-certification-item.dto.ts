import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsUrl,
  IsNumber, // Added IsNumber
} from 'class-validator';

export class UpdateCertificationItemDto {
  @ApiPropertyOptional({
    description: 'Name of the certification.',
    example: 'Certified Kubernetes Administrator (CKA) - Renewed',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({
    description: 'Organization that issued the certification.',
    example: 'The Linux Foundation',
    minLength: 2,
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(255)
  issuingOrganization?: string;

  @ApiPropertyOptional({
    description: 'Date the certification was issued (ISO 8601 format).',
    example: '2023-01-15',
  })
  @IsOptional()
  @IsDateString()
  issueDate?: string;

  @ApiPropertyOptional({
    description:
      'Date the certification expires (ISO 8601 format), if applicable.',
    example: '2027-01-15',
  })
  @IsOptional()
  @IsDateString()
  expirationDate?: string;

  @ApiPropertyOptional({
    description: 'Credential ID or number.',
    example: 'LF-CKA-987654',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  credentialId?: string;

  @ApiPropertyOptional({
    description: 'URL to verify the certification.',
    example: 'https://certs.linuxfoundation.org/verify/cka-987654',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  credentialUrl?: string;

  @ApiPropertyOptional({
    description: 'Order in which the item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;
}
