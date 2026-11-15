import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Templates on the public page: the default and the most one answer holds. */
export const PUBLIC_TEMPLATES_MAX_LIMIT = 24;

/** The stable path prefix the frontend rewrites to `GET /public/templates/images`. */
export const PUBLIC_TEMPLATE_IMAGE_PREFIX =
  '/features/professional-templates/images';

/** Query string of `GET /public/templates`. */
export class PublicTemplatesQueryDto {
  @ApiPropertyOptional({
    minimum: 1,
    maximum: PUBLIC_TEMPLATES_MAX_LIMIT,
    default: PUBLIC_TEMPLATES_MAX_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PUBLIC_TEMPLATES_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    minimum: 0,
    default: 0,
    description: 'Templates to skip, to read the next page',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @ApiPropertyOptional({
    enum: ['en', 'es', 'pt', 'fr', 'de', 'it'],
    default: 'en',
    description:
      'A site language: the descriptions and the card and page image paths in it where a template has them (English elsewhere, and for any other value)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  locale?: string;
}

/** A template as a visitor sees it: no HTML, CSS, style variables, owner or signed URL. */
export class PublicTemplateDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'The seed key, also the image route key' })
  key!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) description!: string | null;
  @ApiProperty({ type: [String], description: 'Style names' })
  styles!: string[];
  @ApiProperty() has_photo_spot!: boolean;
  @ApiProperty({ description: 'Stable path of the card image' })
  card!: string;
  @ApiProperty({
    type: [String],
    description: 'Stable paths of the page images that exist (up to 2)',
  })
  pages!: string[];
}

export class PublicTemplatesResponseDto {
  @ApiProperty({ type: [PublicTemplateDto] }) data!: PublicTemplateDto[];
  @ApiProperty({ description: 'All templates that qualify, not only these' })
  total!: number;
}
