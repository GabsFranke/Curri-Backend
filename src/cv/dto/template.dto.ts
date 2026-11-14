import { ApiProperty, OmitType } from '@nestjs/swagger';
import {
  IsString,
  IsOptional,
  IsUUID,
  IsArray,
  IsObject,
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  ArrayMaxSize,
  IsIn,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SITE_LANGUAGES } from '../../users/site-languages';
import type { StyleVariables } from '../style-generation.service';
import type { TemplateCheckSummary } from '../template-check.util';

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

  @ApiProperty({
    example: 'https://example.com/preview.png',
    required: false,
    description: 'The stored key of the card image (not a URL to fetch)',
  })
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

  @ApiProperty({
    type: [String],
    description:
      'URLs of the large preview page images (the first two pages, the same URL for an hour); empty until they are generated',
  })
  previewPageUrls: string[];

  @ApiProperty()
  created_at: Date;

  @ApiProperty()
  updated_at: Date;

  @ApiProperty({ example: ['ats', 'modern'], required: false })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  styleIds?: string[];

  @ApiProperty({
    example: [{ id: 'ats', name: 'ATS' }],
    description: 'The styles of the template, with their names',
  })
  styles: { id: string; name: string }[];

  @ApiProperty({ example: 'user-uuid', required: false })
  @IsOptional()
  @IsString()
  auth0_user_id?: string | null;

  @ApiProperty({ example: true })
  @IsBoolean()
  is_public: boolean;

  @ApiProperty({
    example: false,
    description:
      'True when the template prints a photo; a CV on it cannot be exported until the user has one',
  })
  @IsBoolean()
  has_photo_spot: boolean;

  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      'What the last template check found: fields that are not shown, fields that cannot be edited, the photo spot and whether the template failed to render. Null when no check has run',
  })
  check: TemplateCheckSummary | null;
}

const TEMPLATE_NAME_MAX = 120;
const TEMPLATE_DESCRIPTION_MAX = 2000;
const TEMPLATE_STYLES_MAX = 20;
/** The longest style id, as `template-groups.ts` allows. */
const STYLE_ID_MAX = 100;

export class CreateTemplateDto {
  @ApiProperty({ example: 'My Custom Template' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEMPLATE_NAME_MAX)
  name: string;

  @ApiProperty({ example: 'A custom template for my CVs', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(TEMPLATE_DESCRIPTION_MAX)
  description?: string;

  @ApiProperty({ example: ['ats', 'modern'], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEMPLATE_STYLES_MAX)
  @IsString({ each: true })
  @MaxLength(STYLE_ID_MAX, { each: true })
  styleIds?: string[];

  @ApiProperty({
    type: Object,
    description: 'Style variables as dynamic JSON object',
  })
  @IsObject()
  style_variables: StyleVariables;

  @ApiProperty({
    description:
      'Ignored: only the server writes a template preview. Still accepted so clients that send it are not refused.',
    required: false,
  })
  @IsOptional()
  @IsString()
  preview_image_url?: string;
}

/**
 * What the server itself may create a template with: the request DTO plus the
 * content layers. Only code that has validated the content passes it; an HTTP
 * request never does.
 */
export interface CreateTemplateInput extends CreateTemplateDto {
  layout_html?: string;
  sections?: Record<string, string>;
  global_css?: string;
  section_css?: Record<string, string>;
}

export class UpdateTemplateDto {
  @ApiProperty({ example: 'Updated Template Name', required: false })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TEMPLATE_NAME_MAX)
  name?: string;

  @ApiProperty({ example: 'Updated description', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(TEMPLATE_DESCRIPTION_MAX)
  description?: string;

  @ApiProperty({ example: ['ats', 'modern'], required: false })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TEMPLATE_STYLES_MAX)
  @IsString({ each: true })
  @MaxLength(STYLE_ID_MAX, { each: true })
  styleIds?: string[];

  @ApiProperty({
    type: Object,
    description: 'Style variables as dynamic JSON object',
    required: false,
  })
  @IsOptional()
  @IsObject()
  style_variables?: StyleVariables;

  @ApiProperty({
    description:
      'Ignored: only the server writes a template preview. Still accepted so clients that send it are not refused.',
    required: false,
  })
  @IsOptional()
  @IsString()
  preview_image_url?: string;
}

/** The optional body of `POST /templates/:id/duplicate`. */
export class DuplicateTemplateDto {
  @ApiProperty({
    example: 'My copy',
    required: false,
    description: 'New name for the duplicated template',
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEMPLATE_NAME_MAX)
  name?: string;
}

export class TemplateStyleDto {
  @ApiProperty({ example: 'ats' })
  @IsString()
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

/** A template as the list shows it: no style variables, HTML or CSS. */
export class TemplateListItemDto extends OmitType(DetailedTemplateDto, [
  'style_variables',
] as const) {}

/** A template of the most used list: the list item and how many of the user's CVs use it. */
export class MostUsedTemplateDto extends TemplateListItemDto {
  @ApiProperty({ example: 3, description: "The user's CVs that use it" })
  cv_count: number;
}

/** One row of the gallery: a style (or with / without photo) and its first templates. */
export class TemplateRowDto {
  @ApiProperty({
    example: 'modern',
    description:
      'The row as a group: a style id, `with-photo` or `without-photo`. GET /templates?group= lists it.',
  })
  group: string;

  @ApiProperty({ example: 'Modern', description: 'What the row is called' })
  label: string;

  @ApiProperty({
    example: 42,
    description: 'Templates in the row, whatever the batch shows of them',
  })
  total: number;

  @ApiProperty({
    type: [String],
    description:
      'The first templates of the row in the asked order, ids into `templates`',
  })
  templateIds: string[];
}

/** A batch of the gallery's rows with the templates they show. */
export class TemplateRowsDto {
  @ApiProperty({ type: [TemplateRowDto] })
  rows: TemplateRowDto[];

  @ApiProperty({
    type: [TemplateListItemDto],
    description:
      'Every template the rows of the batch show, each once even when several rows show it',
  })
  templates: TemplateListItemDto[];

  @ApiProperty({ example: 30, description: 'Rows there are, in all batches' })
  totalRows: number;

  @ApiProperty({
    example: 6,
    nullable: true,
    type: Number,
    description: 'The offset of the next batch, null at the end',
  })
  nextOffset: number | null;
}

export class TemplateStyleInUseDto {
  @ApiProperty({ example: 'modern' })
  id: string;

  @ApiProperty({ example: 'Modern' })
  name: string;

  @ApiProperty({ example: 12, description: 'Templates the user can see' })
  count: number;
}

export class PaginatedTemplatesDto {
  @ApiProperty({ type: [TemplateListItemDto] })
  data: TemplateListItemDto[];

  @ApiProperty({ example: 100 })
  total: number;

  @ApiProperty({ example: 10 })
  limit: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 10 })
  totalPages: number;
}

export class SampleOptionsDto {
  @ApiProperty({
    required: false,
    example: 'maya-chen',
    description:
      "The persona whose CV fills the page (an id from GET /templates/:templateId/sample-personas). Omitted or unknown: the template's own.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  persona?: string;

  @ApiProperty({
    required: false,
    type: Object,
    example: { languages: true, projects: false },
    description:
      'Sections to show (true) or hide (false). Those left out keep the default (see default_section_visibility of GET /templates/:templateId/sample-personas).',
  })
  @IsOptional()
  @IsObject()
  section_visibility?: Record<string, boolean>;

  @ApiProperty({
    required: false,
    type: [String],
    example: ['skills', 'experience'],
    description:
      "The section order, as a CV's section_order. Omitted: the template's order.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  section_order?: string[];

  @ApiProperty({
    required: false,
    enum: SITE_LANGUAGES,
    example: 'es',
    description:
      "The language of the sample: the persona's translated CV (English where it has none), the section titles, dates and words in it. Omitted: English.",
  })
  @IsOptional()
  @IsIn(SITE_LANGUAGES)
  locale?: string;
}

export class RenderTemplateDto {
  @ApiProperty({
    required: false,
    type: Object,
    description:
      "The style variables the template's scene pictures are drawn from (the template's own with the CV's style overrides on top). Omit it for the template's own. At most 64 KB.",
  })
  @IsOptional()
  @IsObject()
  style_variables?: StyleVariables;

  @ApiProperty({
    required: false,
    type: Object,
    description:
      'CV data to render the template with: the preview content fields at the top level, plus section_metadata, section_visibility and section_order. Omit it to render with a sample CV (see sample).',
  })
  @IsOptional()
  @IsObject()
  data?: Record<string, unknown>;

  @ApiProperty({
    required: false,
    type: SampleOptionsDto,
    description:
      'Without data: which persona and sections the sample CV shows. Ignored with data.',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => SampleOptionsDto)
  sample?: SampleOptionsDto;

  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      'The CV the data is from. Its own photo is printed, else the profile photo. A CV that is not yours is ignored.',
  })
  @IsOptional()
  @IsUUID()
  cvId?: string;

  @ApiProperty({
    required: false,
    description:
      "False leaves the 3D pictures out (the page then shows without them), for a browser that draws them itself from the template's scene. True by default.",
  })
  @IsOptional()
  @IsBoolean()
  scenes?: boolean;
}

export class SamplePersonaDto {
  @ApiProperty({ example: 'maya-chen' })
  id: string;

  @ApiProperty({ example: 'Maya Chen' })
  full_name: string;

  @ApiProperty({ example: 'Senior Product Designer' })
  target_job_title: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'A small portrait (80 by 100 WebP) as a data URI; null while the persona has no portrait.',
  })
  avatar: string | null;
}

export class SamplePersonasDto {
  @ApiProperty({
    example: 'maya-chen',
    description: 'The persona this template shows when none is asked for.',
  })
  default_persona: string;

  @ApiProperty({
    type: Object,
    example: { about_me: true, summary: true, projects: false },
    description:
      'The sections a sample shows when none are asked for: those a new CV starts with, without Projects (two pages).',
  })
  default_section_visibility: Record<string, boolean>;

  @ApiProperty({ type: [SamplePersonaDto] })
  personas: SamplePersonaDto[];
}

export class RenderedTemplateDto {
  @ApiProperty({
    example: '<div class="cv-container">...</div>',
    description: 'The template rendered with the data and sanitized',
  })
  html: string;
}

export class ComposedTemplateDto {
  @ApiProperty({
    example: '<div class="cv-container">...</div>',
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

  @ApiProperty({
    description:
      'True when the template draws 3D pictures (it has a scene.js). They are not in html here: POST /templates/:templateId/render returns them.',
  })
  has_scenes: boolean;

  @ApiProperty({
    required: false,
    description:
      "The template's scene.js (plain three.js), only when it has one. A browser draws the pictures from it with the scene runtime.",
  })
  scene_js?: string;

  @ApiProperty({
    required: false,
    description:
      'How much of each spot size the view draws, only when the template has a scene. The same scale POST /templates/:templateId/render uses.',
  })
  scene_scale?: number;

  @ApiProperty({
    required: false,
    description:
      'Names the runner and three.js files at /public/scene-runtime/:version/:file, only when the template has a scene.',
  })
  scene_runtime_version?: string;
}
