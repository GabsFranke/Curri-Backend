import { Controller, Get, HttpStatus, Param, Query, Res } from '@nestjs/common';
import {
  ApiFoundResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../common/decorators/public.decorator';
import { SkipThrottleForSsr } from '../common/guards/throttle.guard';
import { PUBLIC_JOBS_THROTTLE } from '../jobs/public/public-throttle.util';
import {
  PublicTemplateDto,
  PublicTemplatesQueryDto,
  PublicTemplatesResponseDto,
} from './dto/public-template.dto';
import { PublicTemplatesService } from './public-templates.service';

/** Cache-Control of the list and of one template: it changes only when a template is seeded or regenerated. */
export const PUBLIC_TEMPLATES_CACHE_CONTROL =
  'public, max-age=300, s-maxage=600, stale-while-revalidate=1800';

/**
 * The image redirect may be cached for 50 minutes: a signed URL is the same
 * for the hour it was made in and valid for two (`getCacheableUrl`), so a
 * cached redirect never outlives its target.
 */
export const PUBLIC_TEMPLATE_IMAGE_CACHE_CONTROL = 'public, max-age=3000';

/**
 * The public templates section of the features page and the public template
 * pages (the list and one template by key). No guard is applied
 * (only controllers with `AuthGuard('jwt')` ask for a login), and `@Public()`
 * says so. Only Curri's public templates with a card image are shown, and
 * answers carry no HTML, CSS, style variables, owner or signed URL.
 */
@ApiTags('Templates (public)')
@Public()
@Controller('public/templates')
export class PublicTemplatesController {
  constructor(private readonly publicTemplates: PublicTemplatesService) {}

  @Get()
  @Throttle(PUBLIC_JOBS_THROTTLE)
  @SkipThrottleForSsr()
  @ApiOperation({
    summary: 'The newest public templates with their stable image paths',
  })
  @ApiOkResponse({ type: PublicTemplatesResponseDto })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async list(
    @Query() query: PublicTemplatesQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PublicTemplatesResponseDto> {
    const templates = await this.publicTemplates.list(
      query.limit,
      query.offset,
      query.locale,
    );
    res.setHeader('Cache-Control', PUBLIC_TEMPLATES_CACHE_CONTROL);
    return templates;
  }

  @Get(':key')
  @Throttle(PUBLIC_JOBS_THROTTLE)
  @SkipThrottleForSsr()
  @ApiOperation({ summary: 'One public template by its seed key' })
  @ApiQuery({
    name: 'locale',
    required: false,
    type: String,
    enum: ['en', 'es', 'pt', 'fr', 'de', 'it'],
    description:
      'A site language: the description and the image paths in it where the template has them (English elsewhere). Default en',
  })
  @ApiOkResponse({ type: PublicTemplateDto })
  @ApiNotFoundResponse({
    description: 'Not a public template with a seed key and a card image',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async findOne(
    @Param('key') key: string,
    @Res({ passthrough: true }) res: Response,
    @Query('locale') locale?: string,
  ): Promise<PublicTemplateDto> {
    const template = await this.publicTemplates.findOne(key, locale);
    res.setHeader('Cache-Control', PUBLIC_TEMPLATES_CACHE_CONTROL);
    return template;
  }

  /**
   * Not throttled: image requests reach us through the frontend rewrite, so
   * every visitor would share one client limit. Every throttler of
   * `ThrottlerModule.forRoot` in app.module is skipped.
   */
  @Get('images/:key/:file')
  @SkipThrottle({ short: true, medium: true, long: true })
  @ApiOperation({ summary: 'Redirect to a public template image' })
  @ApiFoundResponse({ description: 'Location: the stored file' })
  @ApiNotFoundResponse({
    description:
      'Not card.webp, page-1.webp or page-2.webp (or the same with a locale, card.es.webp) of a public template',
  })
  async image(
    @Param('key') key: string,
    @Param('file') file: string,
    @Res() res: Response,
  ): Promise<void> {
    const location = await this.publicTemplates.imageLocation(key, file);
    res.setHeader('Cache-Control', PUBLIC_TEMPLATE_IMAGE_CACHE_CONTROL);
    res.redirect(HttpStatus.FOUND, location);
  }
}
