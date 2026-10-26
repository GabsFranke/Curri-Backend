import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsNotIn,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const BLOG_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const BLOG_SLUG_MAX_LENGTH = 80;
/**
 * Slugs no post may take: the frontend sends `/blog/images/...` to the image
 * redirect, so a post at `/blog/images` could never be reached.
 */
export const BLOG_RESERVED_SLUGS: readonly string[] = ['images'];
export const BLOG_TITLE_MAX_LENGTH = 120;
export const BLOG_DESCRIPTION_MAX_LENGTH = 300;
export const BLOG_EXCERPT_MAX_LENGTH = 500;
export const BLOG_BODY_MAX_LENGTH = 100_000;

/** An image file name: no path separators, a png, jpeg or webp extension. */
export const BLOG_IMAGE_FILE_PATTERN =
  /^[a-z0-9][a-z0-9._-]*\.(png|jpe?g|webp)$/;
export const BLOG_IMAGE_FILE_MAX_LENGTH = 100;
export const BLOG_IMAGE_ALT_MAX_LENGTH = 300;
export const BLOG_IMAGE_MAX_DIMENSION = 10_000;
export const BLOG_MAX_IMAGES = 20;
export const BLOG_MAX_IMAGE_BYTES = 5 * 1024 * 1024;
/**
 * All images of one publish together: Cloud Run refuses an HTTP/1 request
 * over 32 MiB before it reaches the app, so the images stay well under it.
 */
export const BLOG_MAX_TOTAL_IMAGE_BYTES = 30 * 1024 * 1024;
export const BLOG_IMAGE_CONTENT_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
];

export const BLOG_DEFAULT_PAGE_SIZE = 12;
export const BLOG_MAX_PAGE_SIZE = 50;
/** Highest list page served: far beyond the posts there will be, and a bounded OFFSET. */
export const BLOG_MAX_PAGE = 10_000;

/** One entry of `post.images`: an uploaded file and how to show it. */
export class BlogImageInputDto {
  @IsString()
  @MaxLength(BLOG_IMAGE_FILE_MAX_LENGTH)
  @Matches(BLOG_IMAGE_FILE_PATTERN)
  file: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(BLOG_IMAGE_ALT_MAX_LENGTH)
  alt: string;

  @IsInt()
  @Min(1)
  @Max(BLOG_IMAGE_MAX_DIMENSION)
  width: number;

  @IsInt()
  @Min(1)
  @Max(BLOG_IMAGE_MAX_DIMENSION)
  height: number;
}

/** The `post` field of `POST /blog/posts`, a JSON string. */
export class CreateBlogPostDto {
  @IsString()
  @MaxLength(BLOG_SLUG_MAX_LENGTH)
  @Matches(BLOG_SLUG_PATTERN)
  @IsNotIn(BLOG_RESERVED_SLUGS, {
    message: 'slug $value is reserved: /blog/images/ serves post images',
  })
  slug: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(BLOG_TITLE_MAX_LENGTH)
  title: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(BLOG_DESCRIPTION_MAX_LENGTH)
  description: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(BLOG_EXCERPT_MAX_LENGTH)
  excerpt: string;

  /** Images are referenced as `images/<file>`. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(BLOG_BODY_MAX_LENGTH)
  bodyMarkdown: string;

  /** The `file` of one of `images`; none = no cover. */
  @IsOptional()
  @IsString()
  @Matches(BLOG_IMAGE_FILE_PATTERN)
  coverImage?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(BLOG_MAX_IMAGES)
  @ArrayUnique((image: BlogImageInputDto) => image?.file)
  @ValidateNested({ each: true })
  @Type(() => BlogImageInputDto)
  images?: BlogImageInputDto[];
}

/** Query string of `GET /blog/posts`. */
export class BlogPostListQueryDto {
  @ApiPropertyOptional({ minimum: 1, maximum: BLOG_MAX_PAGE, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(BLOG_MAX_PAGE)
  page?: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: BLOG_MAX_PAGE_SIZE,
    default: BLOG_DEFAULT_PAGE_SIZE,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(BLOG_MAX_PAGE_SIZE)
  pageSize?: number;
}

/** The pipe options of `main.ts`, for the `post` field the global pipe cannot see inside. */
const postFieldPipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
  transformOptions: { enableImplicitConversion: true },
});

/**
 * Parses and validates the `post` field of a multipart publish. The global
 * pipe only sees a string there, so the JSON is validated here with the
 * same options. Throws a 400 for anything but a valid post object.
 */
export async function parseBlogPostField(
  field: unknown,
): Promise<CreateBlogPostDto> {
  if (typeof field !== 'string') {
    throw new BadRequestException('The post field is required');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(field);
  } catch {
    throw new BadRequestException('The post field is not valid JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new BadRequestException('The post field must be a JSON object');
  }
  return (await postFieldPipe.transform(parsed, {
    type: 'body',
    metatype: CreateBlogPostDto,
    data: 'post',
  })) as CreateBlogPostDto;
}

/** A post in the list, and the head of a post. */
export interface BlogPostSummary {
  slug: string;
  title: string;
  description: string;
  excerpt: string;
  /** `/blog/images/<slug>/<file>`, or null without a cover. */
  coverImageUrl: string | null;
  coverImageAlt: string | null;
  publishedAt: string;
  updatedAt: string;
}

export interface BlogPostList {
  items: BlogPostSummary[];
  page: number;
  pageSize: number;
  total: number;
}

export interface BlogImageView {
  /** `/blog/images/<slug>/<file>` */
  url: string;
  alt: string;
  width: number;
  height: number;
}

export interface BlogPostDetail extends BlogPostSummary {
  bodyMarkdown: string;
  images: BlogImageView[];
}

export interface PublishedBlogPost {
  slug: string;
  /** `/blog/<slug>` */
  url: string;
}
