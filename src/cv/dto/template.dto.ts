import { ApiProperty, PartialType } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsEnum,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SubscriptionTier } from '@prisma/client'; // Import the enum

// Assuming a SubscriptionTier enum might exist elsewhere or will be defined
// For now, using a string type for simplicity if the enum is not yet defined.
// enum SubscriptionTier { BASIC = 'BASIC', STANDARD = 'STANDARD', PREMIUM = 'PREMIUM' }

export class TemplateDto {
  @ApiProperty({
    example: 'clx0k4x5j0000m8x0h7f3k2q1',
    description: 'Unique identifier for the template',
  })
  @IsString()
  id: string;

  @ApiProperty({
    example: 'Modern Professional CV',
    description: 'Name of the template',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'A clean and modern template suitable for tech professionals.',
    description: 'Description of the template',
    nullable: true, // Align with Prisma schema (String?)
  })
  @IsString()
  @IsOptional()
  description?: string | null;

  @ApiProperty({
    example: 'https://example.com/previews/modern_professional.png',
    description: 'URL to a preview image of the template',
    nullable: true, // Align with Prisma schema (String?)
  })
  @IsString()
  @IsOptional()
  preview_image_url?: string | null;

  @ApiProperty({
    enum: SubscriptionTier,
    example: SubscriptionTier.PREMIUM,
    description: 'Required subscription tier to use this template',
  })
  @IsEnum(SubscriptionTier)
  required_tier: SubscriptionTier; // Non-nullable in Prisma schema

  // html_structure and css_styles are typically not sent in list responses
  // but would be part of a detailed GET /templates/{id} or when creating/updating.
}

export class CreateTemplateDto {
  @ApiProperty({
    example: 'Modern Professional CV',
    description: 'Name of the template',
  })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'A clean and modern template suitable for tech professionals.',
    description: 'Description of the template',
    required: false,
    nullable: true, // Align with Prisma schema
  })
  @IsString()
  @IsOptional()
  description?: string | null;

  @ApiProperty({
    example: '<html>...</html>',
    description: 'HTML structure of the template',
  })
  @IsString()
  @IsNotEmpty()
  html_structure: string;

  @ApiProperty({
    example: 'body { font-family: Arial; }',
    description: 'CSS styles for the template',
  })
  @IsString()
  @IsNotEmpty()
  css_styles: string;

  @ApiProperty({
    example: 'https://example.com/previews/modern_professional.png',
    description: 'URL to a preview image of the template',
    required: false,
    nullable: true, // Align with Prisma schema
  })
  @IsString()
  @IsOptional()
  preview_image_url?: string | null;

  @ApiProperty({
    enum: SubscriptionTier,
    example: SubscriptionTier.PREMIUM,
    description: 'Required subscription tier to use this template',
  })
  @IsEnum(SubscriptionTier)
  @IsNotEmpty() // Non-nullable in Prisma schema
  required_tier: SubscriptionTier;
}

export class UpdateTemplateDto extends PartialType(CreateTemplateDto) {
  // Ensure required_tier in Update DTO is also correctly typed if present
  // and other fields from CreateTemplateDto are correctly inherited by PartialType
  @ApiProperty({
    enum: SubscriptionTier,
    example: SubscriptionTier.PREMIUM,
    description: 'Required subscription tier to use this template',
    required: false,
  })
  @IsEnum(SubscriptionTier)
  @IsOptional()
  required_tier?: SubscriptionTier;

  @ApiProperty({
    example: 'A clean and modern template suitable for tech professionals.',
    description: 'Description of the template',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  description?: string | null;

  @ApiProperty({
    example: 'https://example.com/previews/modern_professional.png',
    description: 'URL to a preview image of the template',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  preview_image_url?: string | null;
}

// For list responses, we might want a simpler DTO without html_structure and css_styles
export class TemplateListItemDto {
  @ApiProperty({ example: 'clx0k4x5j0000m8x0h7f3k2q1' })
  @IsString()
  id: string;

  @ApiProperty({ example: 'Modern Professional CV' })
  @IsString()
  name: string;

  @ApiProperty({
    example: 'A clean and modern template.',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  description?: string | null;

  @ApiProperty({
    example: 'https://example.com/previews/modern.png',
    required: false,
    nullable: true,
  })
  @IsString()
  @IsOptional()
  preview_image_url?: string | null;

  @ApiProperty({ enum: SubscriptionTier, example: SubscriptionTier.PREMIUM })
  @IsEnum(SubscriptionTier)
  required_tier: SubscriptionTier; // Non-nullable in Prisma
}

export class TemplateListResponseDto {
  @ApiProperty({ type: [TemplateListItemDto] })
  @ValidateNested({ each: true })
  @Type(() => TemplateListItemDto)
  items: TemplateListItemDto[];
}

// For a detailed GET /templates/{id} response that includes structure and styles
export class DetailedTemplateDto extends TemplateDto {
  @ApiProperty({
    example: '<html>...</html>',
    description: 'HTML structure of the template',
  })
  @IsString()
  html_structure: string;

  @ApiProperty({
    example: 'body { font-family: Arial; }',
    description: 'CSS styles for the template',
  })
  @IsString()
  css_styles: string;
}
