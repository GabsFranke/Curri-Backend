import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiConsumes,
  ApiFoundResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { ImageTooLargeInterceptor } from '../common/interceptors/image-too-large.interceptor';
import { SkipThrottleForSsr } from '../common/guards/throttle.guard';
import { publicJobsTracker } from '../jobs/public/public-throttle.util';
import { BlogPublishKeyGuard } from './blog-publish-key.guard';
import { BlogReportService } from './blog-report.service';
import { BlogService } from './blog.service';
import {
  BLOG_DEFAULT_PAGE_SIZE,
  BLOG_MAX_IMAGE_BYTES,
  BLOG_MAX_IMAGES,
  BLOG_REPORTS_DEFAULT_LIMIT,
  BlogPostListQueryDto,
  BlogPostQueryDto,
  blogSearchWords,
  parseBlogPostField,
  type BlogPostDetail,
  type BlogPostList,
  BlogReportDto,
  BlogReportListQueryDto,
  type BlogReportList,
  type MissingBlogTranslations,
  type PublishedBlogPost,
  type PublishedBlogTranslation,
  PutBlogTranslationDto,
  type SentBlogReport,
} from './dto/blog.dto';

/**
 * The image redirect may be cached for 50 minutes: a signed URL is the same
 * for the hour it was made in and valid for two (`getCacheableUrl`), so a
 * cached redirect never outlives its target.
 */
export const BLOG_IMAGE_REDIRECT_CACHE_CONTROL = 'public, max-age=3000';

/** Requests per minute per tracked client on the list and post routes. */
export const BLOG_PUBLIC_RATE_LIMIT = 300;

/**
 * The list and post routes' `@Throttle` options, as the public jobs
 * routes': every throttler tracks clients with `publicJobsTracker`, and the
 * `long` one allows {@link BLOG_PUBLIC_RATE_LIMIT} a minute, well above the
 * jobs routes' since the reads are cheap. The frontend's server rendering
 * (a valid SSR key) is not throttled there: its cached fetches send no
 * visitor IP, so all of them would share the frontend's one bucket.
 */
export const BLOG_PUBLIC_THROTTLE: Parameters<typeof Throttle>[0] = {
  short: { getTracker: publicJobsTracker },
  medium: { getTracker: publicJobsTracker },
  long: {
    limit: BLOG_PUBLIC_RATE_LIMIT,
    ttl: 60_000,
    getTracker: publicJobsTracker,
  },
};

/**
 * The public blog (`/blog`): reads for everyone, and publishing for the
 * holder of `BLOG_PUBLISH_API_KEY`. Every route is `@Public()`, so no user
 * login is asked for; `BlogPublishKeyGuard` alone protects the writes.
 */
@ApiTags('Blog')
@Public()
@Controller('blog')
export class BlogController {
  constructor(
    private readonly blogService: BlogService,
    private readonly blogReportService: BlogReportService,
  ) {}

  @Get('posts')
  @Throttle(BLOG_PUBLIC_THROTTLE)
  @SkipThrottleForSsr()
  @ApiOperation({
    summary: 'List blog posts, newest first, optionally those matching q',
  })
  @ApiOkResponse({
    description:
      '{ items (each with languages), page, pageSize, total, languagesWithPosts }, the posts of ?language (default en)',
  })
  list(@Query() query: BlogPostListQueryDto): Promise<BlogPostList> {
    return this.blogService.list(
      query.page ?? 1,
      query.pageSize ?? BLOG_DEFAULT_PAGE_SIZE,
      blogSearchWords(query.q),
      query.language,
    );
  }

  @Get('posts/:slug')
  @Throttle(BLOG_PUBLIC_THROTTLE)
  @SkipThrottleForSsr()
  @ApiOperation({ summary: 'Get one blog post with its markdown' })
  @ApiNotFoundResponse({
    description: 'No post with that slug in ?language (default en)',
  })
  get(
    @Param('slug') slug: string,
    @Query() query: BlogPostQueryDto,
  ): Promise<BlogPostDetail> {
    return this.blogService.get(slug, query.language);
  }

  /**
   * Not throttled: image requests reach us through the frontend's rewrite,
   * so every visitor would share one client's limit (a post with 6 images
   * would stop loading at about 33 page views a minute, the global 200
   * requests a minute over 6). Every throttler of
   * `ThrottlerModule.forRoot` in app.module is skipped.
   */
  @Get('images/:slug/:file')
  @SkipThrottle({ short: true, medium: true, long: true })
  @ApiOperation({ summary: 'Redirect to a blog image' })
  @ApiFoundResponse({ description: 'Location: the stored file' })
  @ApiNotFoundResponse({ description: 'No such image on that post' })
  async image(
    @Param('slug') slug: string,
    @Param('file') file: string,
    @Res() res: Response,
  ): Promise<void> {
    const location = await this.blogService.imageLocation(slug, file);
    res.setHeader('Cache-Control', BLOG_IMAGE_REDIRECT_CACHE_CONTROL);
    res.redirect(HttpStatus.FOUND, location);
  }

  /**
   * Multipart: the `post` field (JSON) and one `images` part per image, its
   * file name the image's `file`. No multer storage is set, so files stay
   * in memory (`file.buffer`).
   */
  @Post('posts')
  @UseGuards(BlogPublishKeyGuard)
  @UseInterceptors(
    ImageTooLargeInterceptor,
    FilesInterceptor('images', BLOG_MAX_IMAGES, {
      limits: { fileSize: BLOG_MAX_IMAGE_BYTES },
    }),
  )
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Publish a blog post with its images' })
  @ApiBadRequestResponse({ description: 'Invalid post or images' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiConflictResponse({ description: 'A post with that slug exists' })
  async create(
    @Body('post') postField: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PublishedBlogPost> {
    const post = await parseBlogPostField(postField);
    return this.blogService.create(post, files ?? []);
  }

  /**
   * Replaces a post, sent as `create` takes it: the `post` field, whose
   * slug must be the URL's, and one `images` part per image, every image
   * uploaded again. The post keeps its URL, `publishedAt` and stored report.
   */
  @Put('posts/:slug')
  @UseGuards(BlogPublishKeyGuard)
  @UseInterceptors(
    ImageTooLargeInterceptor,
    FilesInterceptor('images', BLOG_MAX_IMAGES, {
      limits: { fileSize: BLOG_MAX_IMAGE_BYTES },
    }),
  )
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Replace a blog post and its images' })
  @ApiOkResponse({ description: '{ slug, url }' })
  @ApiBadRequestResponse({
    description: "Invalid post or images, or a slug other than the URL's",
  })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiNotFoundResponse({ description: 'No post with that slug' })
  async update(
    @Param('slug') slug: string,
    @Body('post') postField: unknown,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<PublishedBlogPost> {
    const post = await parseBlogPostField(postField);
    return this.blogService.update(slug, post, files ?? []);
  }

  @Post('posts/:slug/report')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: "Email the agent's report on a post to BLOG_REPORT_EMAIL",
  })
  @ApiAcceptedResponse({ description: '{ sent: true, previewUrl? }' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiNotFoundResponse({ description: 'No post with that slug' })
  report(
    @Param('slug') slug: string,
    @Body() body: BlogReportDto,
  ): Promise<SentBlogReport> {
    return this.blogReportService.send(slug, body.markdown);
  }

  /** For the agent: which threads and sources earlier runs used. */
  @Get('reports')
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: "The agent's latest reports, newest first" })
  @ApiOkResponse({
    description:
      '{ items: [{ slug, title, publishedAt, reportedAt, markdown }] }',
  })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  listReports(@Query() query: BlogReportListQueryDto): Promise<BlogReportList> {
    return this.blogReportService.list(
      query.limit ?? BLOG_REPORTS_DEFAULT_LIMIT,
    );
  }

  /**
   * Creates or replaces the `language` version of an English post. Images
   * are the original's, so the body is JSON, not multipart.
   */
  @Put('posts/:slug/translations/:language')
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Create or replace the translation of a blog post',
  })
  @ApiOkResponse({ description: '{ slug, language, url }' })
  @ApiBadRequestResponse({
    description:
      'Invalid translation, a language that is not a site language other than en, or an image not in the original',
  })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiNotFoundResponse({ description: 'No English post with that slug' })
  putTranslation(
    @Param('slug') slug: string,
    @Param('language') language: string,
    @Body() body: PutBlogTranslationDto,
  ): Promise<PublishedBlogTranslation> {
    return this.blogService.putTranslation(slug, language, body);
  }

  @Delete('posts/:slug/translations/:language')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete the translation of a blog post' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiBadRequestResponse({ description: 'Not a language to translate into' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiNotFoundResponse({ description: 'No such translation' })
  async removeTranslation(
    @Param('slug') slug: string,
    @Param('language') language: string,
  ): Promise<void> {
    await this.blogService.removeTranslation(slug, language);
  }

  /** For the agent: the translations still to write. */
  @Get('translations/missing')
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'English posts missing a translation, newest first',
  })
  @ApiOkResponse({ description: '[{ slug, missing: ["es", ...] }]' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  missingTranslations(): Promise<MissingBlogTranslations[]> {
    return this.blogService.missingTranslations();
  }

  @Delete('posts/:slug')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(BlogPublishKeyGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Delete a blog post and its images' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiUnauthorizedResponse({ description: 'Missing or wrong key' })
  @ApiNotFoundResponse({ description: 'No post with that slug' })
  async remove(@Param('slug') slug: string): Promise<void> {
    await this.blogService.remove(slug);
  }
}
