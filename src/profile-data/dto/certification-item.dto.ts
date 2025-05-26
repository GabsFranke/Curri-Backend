import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CertificationItemDto {
  @ApiProperty({
    description: 'Unique identifier for the certification item.',
    example: 'clqj4f6ghi0003c9m5qrst1234',
  })
  id: string;

  @ApiProperty({
    description: 'Order in which the certification should be displayed.',
    example: 1,
    type: Number,
  })
  display_order: number;

  @ApiProperty({
    description: 'Name of the certification.',
    example: 'Certified Kubernetes Administrator (CKA)',
  })
  name: string;

  @ApiProperty({
    description: 'Organization that issued the certification.',
    example: 'The Linux Foundation',
  })
  issuingOrganization: string;

  @ApiPropertyOptional({
    description: 'Date the certification was issued (ISO 8601 format).',
    example: '2023-01-15T00:00:00.000Z',
  })
  issueDate?: Date;

  @ApiPropertyOptional({
    description:
      'Date the certification expires (ISO 8601 format), if applicable. Phase 2 field.',
    example: '2026-01-15T00:00:00.000Z',
  })
  expiration_date?: Date;

  @ApiPropertyOptional({
    description:
      'Date the certification expires (ISO 8601 format), if applicable.',
    example: '2026-01-15T00:00:00.000Z',
    nullable: true,
  })
  expirationDate?: Date | null;

  @ApiPropertyOptional({
    description: 'Credential ID or number.',
    example: 'LF-CKA-123456',
  })
  credentialId?: string;

  @ApiPropertyOptional({
    description: 'URL to verify the certification.',
    example: 'https://certs.linuxfoundation.org/verify/cka-123456',
  })
  credentialUrl?: string;

  @ApiProperty({
    description: 'Timestamp of when the certification item was created.',
    example: '2023-04-01T08:00:00.000Z',
  })
  createdAt: Date;

  @ApiProperty({
    description: 'Timestamp of when the certification item was last updated.',
    example: '2023-04-05T10:20:00.000Z',
  })
  updatedAt: Date;
}
