import { ApiProperty } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsObject,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  Min,
} from 'class-validator';
import { StyleVariables } from '../style-generation.service';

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

  @ApiProperty({ type: Object, description: 'Style variables as JSON object' })
  @IsObject()
  style_variables: StyleVariables;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url: string | null;

  @ApiProperty({
    example: 'https://storage.googleapis.com/bucket/path/thumbnail.png',
    required: false,
    description: 'Signed URL for thumbnail (included in list responses)',
  })
  @IsOptional()
  @IsString()
  thumbnailUrl?: string | null;

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;

  @ApiProperty({ example: ['style-uuid-1', 'style-uuid-2'], required: false })
  @IsOptional()
  @IsUUID('4', { each: true })
  styleIds?: string[];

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

  @ApiProperty({ example: ['style-uuid-1', 'style-uuid-2'], required: false })
  @IsOptional()
  @IsUUID('4', { each: true })
  styleIds?: string[];

  @ApiProperty({
    type: Object,
    description: 'Style variables as dynamic JSON object',
  })
  @IsObject()
  style_variables: StyleVariables;

  // NEW: Layout layer
  @ApiProperty({
    example: '<div>{{#> section "about_me"}}{{/section}}</div>',
    required: false,
  })
  @IsOptional()
  @IsString()
  layout_html?: string;

  // NEW: Section layer
  @ApiProperty({
    type: Object,
    description: 'Sections as JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  sections?: Record<string, string>;

  // NEW: Global CSS layer
  @ApiProperty({
    example: 'body { font-family: var(--font-family); }',
    required: false,
  })
  @IsOptional()
  @IsString()
  global_css?: string;

  // NEW: Section CSS layer
  @ApiProperty({
    type: Object,
    description: 'Section CSS as JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  section_css?: Record<string, string>;

  // DEPRECATED: Legacy fields kept for backward compatibility during migration
  /** @deprecated Use layout_html and sections instead */
  @ApiProperty({
    example: '<div class="cv">{{#about_me}}{{full_name}}{{/about_me}}</div>',
    deprecated: true,
  })
  @IsString()
  @IsNotEmpty()
  html_template: string;

  /** @deprecated Use global_css and section_css instead */
  @ApiProperty({
    example: 'body { font-family: var(--font-family); }',
    deprecated: true,
  })
  @IsString()
  @IsNotEmpty()
  base_css: string;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url?: string;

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

  @ApiProperty({ example: ['style-uuid-1', 'style-uuid-2'], required: false })
  @IsOptional()
  @IsUUID('4', { each: true })
  styleIds?: string[];

  @ApiProperty({
    type: Object,
    description: 'Style variables as dynamic JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  style_variables?: StyleVariables;

  @ApiProperty({ example: 'https://example.com/preview.png', required: false })
  @IsOptional()
  @IsString()
  preview_image_url?: string;

  @ApiProperty({ example: false, required: false })
  @IsOptional()
  @IsBoolean()
  is_public?: boolean;

  // DEPRECATED: Legacy fields kept for backward compatibility during migration
  /** @deprecated Use layout_html and sections via dedicated services instead */
  @ApiProperty({
    example: '<div class="cv">{{#about_me}}{{full_name}}{{/about_me}}</div>',
    required: false,
    deprecated: true,
  })
  @IsOptional()
  @IsString()
  html_template?: string;

  /** @deprecated Use global_css and section_css via dedicated services instead */
  @ApiProperty({
    example: 'body { font-family: var(--font-family); }',
    required: false,
    deprecated: true,
  })
  @IsOptional()
  @IsString()
  base_css?: string;
}

export class TemplateStyleDto {
  @ApiProperty({ example: 'style-uuid' })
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

export class CreateTemplateStyleDto {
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

export class ComposedTemplateDto {
  @ApiProperty({
    example: '<div class="cv">...</div>',
    description: 'Composed HTML with all sections',
  })
  @IsString()
  html: string;

  @ApiProperty({
    example: ':root { --color-primary: #000; } .cv { ... }',
    description: 'Composed CSS with all layers',
  })
  @IsString()
  css: string;

  @ApiProperty({
    type: Object,
    description: 'Style variables used in the template',
  })
  @IsObject()
  variables: StyleVariables;

  @ApiProperty({
    type: Object,
    description: 'Metadata about the composition',
    example: {
      emptySections: [],
      undefinedVariables: [],
    },
  })
  @IsObject()
  metadata: {
    emptySections: string[];
    undefinedVariables: string[];
  };
}
