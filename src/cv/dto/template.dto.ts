import { SubscriptionTier } from '@prisma/client';
import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsEnum,
  IsObject,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  Min,
} from 'class-validator';
import { IStyleVariables } from '../style-generation.service';

export class DetailedTemplateDto {
  @ApiProperty({ example: 'template-uuid' })
  @IsUUID()
  id: string;

  @ApiProperty({ example: 'Professional Template' })
  @IsString()
  name: string;

  @ApiProperty({ example: 'A modern professional template', required: false })
  @IsOptional()
  @IsString()
  description: string | null;

  @ApiProperty({ example: '<div>{{name}}</div>' })
  @IsString()
  html_template: string;

  @ApiProperty({ type: Object, description: 'Style variables as JSON object' })
  @IsObject()
  style_variables: Record<string, unknown>; // Represents the JSON object from Prisma's JsonValue

  @ApiProperty({ example: 'body { font-family: var(--font-family); }' })
  @IsString()
  base_css: string;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url: string | null;

  @ApiProperty({ enum: SubscriptionTier })
  @IsEnum(SubscriptionTier)
  required_tier: SubscriptionTier;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;

  @ApiProperty({ example: 'category-uuid', required: false })
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @ApiProperty({ example: 'user-uuid', required: false })
  @IsOptional()
  @IsString()
  auth0_user_id?: string | null;

  @ApiProperty({ example: true })
  @IsBoolean()
  is_public: boolean;
}

export class CreateTemplateDto {
  @ApiProperty({ example: 'My Custom Template' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ example: 'A custom template for my CVs', required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 'category-uuid', required: false })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({
    type: Object,
    description: 'Style variables as IStyleVariables object',
  })
  @IsObject()
  style_variables: IStyleVariables;

  @ApiProperty({ example: 'body { font-family: var(--font-family); }' })
  @IsString()
  @IsNotEmpty()
  base_css: string;

  @ApiProperty({
    example: '<div class="cv">{{#about_me}}{{full_name}}{{/about_me}}</div>',
  })
  @IsString()
  @IsNotEmpty()
  html_template: string;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url?: string;

  @ApiProperty({ enum: SubscriptionTier, example: SubscriptionTier.FREE })
  @IsEnum(SubscriptionTier)
  required_tier: SubscriptionTier;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  @IsBoolean()
  is_public?: boolean;
}

export class UpdateTemplateDto {
  @ApiProperty({ example: 'Updated Template Name', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  name?: string;

  @ApiProperty({ example: 'Updated description', required: false })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 'category-uuid', required: false })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiProperty({
    type: Object,
    description: 'Style variables as IStyleVariables object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  style_variables?: IStyleVariables;

  @ApiProperty({
    example: 'body { font-family: var(--font-family); }',
    required: false,
  })
  @IsOptional()
  @IsString()
  base_css?: string;

  @ApiProperty({
    example: '<div class="cv">{{#about_me}}{{full_name}}{{/about_me}}</div>',
    required: false,
  })
  @IsOptional()
  @IsString()
  html_template?: string;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url?: string;

  @ApiProperty({ enum: SubscriptionTier, required: false })
  @IsOptional()
  @IsEnum(SubscriptionTier)
  required_tier?: SubscriptionTier;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  @IsBoolean()
  is_public?: boolean;
}

export class TemplateCategoryDto {
  @ApiProperty({ example: 'category-uuid' })
  @IsUUID()
  id: string;

  @ApiProperty({ example: 'Professional' })
  @IsString()
  name: string;

  @ApiProperty({
    example: 'Professional templates for corporate jobs',
    required: false,
  })
  @IsOptional()
  @IsString()
  description: string | null;

  @ApiProperty({ example: 1 })
  @IsNumber()
  sort_order: number;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;
}

export class CreateTemplateCategoryDto {
  @ApiProperty({ example: 'Creative' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({
    example: 'Creative templates for design roles',
    required: false,
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ example: 1, required: false })
  @IsOptional()
  @IsNumber()
  @Min(0)
  sort_order?: number;
}

export class PaginatedTemplatesDto {
  @ApiProperty({ type: [DetailedTemplateDto] })
  data: DetailedTemplateDto[];

  @ApiProperty({ example: 100 })
  total: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  totalPages: number;
}
