import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  MaxLength,
  MinLength,
  IsDateString,
  IsUrl,
  IsNumber, // Added IsNumber
  IsUUID,
} from 'class-validator';

export class UpdateCertificationItemDto {
  @ApiProperty({
    description: 'The unique identifier of the certification item to update.',
    example: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
  })
  @IsUUID()
  id: string;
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
  issuing_organization?: string;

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
    example: '2027-01-15',
  })
  @IsOptional()
  @IsDateString()
  expiration_date?: string;

  @ApiPropertyOptional({
    description: 'Credential ID or number.',
    example: 'LF-CKA-987654',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  credential_id?: string;

  @ApiPropertyOptional({
    description: 'URL to verify the certification.',
    example: 'https://certs.linuxfoundation.org/verify/cka-987654',
  })
  @IsOptional()
  @IsUrl()
  @MaxLength(500)
  credential_url?: string;

  @ApiPropertyOptional({
    description: 'Order in which the item should be displayed.',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  display_order?: number;
}
