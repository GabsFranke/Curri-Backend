import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { Public } from '../../common/decorators/public.decorator';
import { SkipThrottleForSsr } from '../../common/guards/throttle.guard';
import { FeedFacetsResponseDto } from '../dashboard/feed/dto/feed.dto';
import { SalaryOptionsResponseDto } from '../dashboard/feed/dto/salary-options.dto';
import { boardSearchClientOf } from '../shared/services/search-client.util';
import {
  JobBoardFacetsQueryDto,
  JobBoardFeedQueryDto,
  JobBoardFeedResponseDto,
  JobBoardPostingResponseDto,
  JobBoardSalaryOptionsQueryDto,
  JobBoardSearchStateDto,
  JobBoardSitemapPageResponseDto,
  JobBoardSitemapResponseDto,
  JobBoardStatsResponseDto,
} from './dto/job-board-query.dto';
import { JobBoardFeedService } from './job-board-feed.service';
import {
  JobBoardSitemapService,
  SITEMAP_MAX_URLS,
} from './job-board-sitemap.service';
import { JobBoardStatsService } from './job-board-stats.service';
import {
  PUBLIC_DETAIL_CACHE_CONTROL,
  PUBLIC_SEARCH_CACHE_CONTROL,
  PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL,
} from './public-jobs.controller';
import {
  isTrustedSsrRequest,
  PUBLIC_JOBS_THROTTLE,
} from './public-throttle.util';

/**
 * Cache-Control of the board stats: the numbers change at most every 30
 * minutes on an instance (`BOARD_STATS_TTL_MS`).
 */
export const BOARD_STATS_CACHE_CONTROL =
  'public, max-age=300, s-maxage=600, stale-while-revalidate=1800';

/**
 * Cache-Control of the sitemap routes: only the SSR server may read them,
 * so no shared cache may keep an answer to give anyone else.
 */
export const SITEMAP_CACHE_CONTROL = 'private, max-age=300';

/** Refuses a sitemap read that is not from the Next.js SSR server. */
function assertSsrRequest(req: Request): void {
  if (!isTrustedSsrRequest(req)) {
    throw new ForbiddenException('The sitemap is read by the site only.');
  }
}

/**
 * The public job board for visitors with no account, under `job-board`:
 * the dashboard's feed routes (`feed`, `feed/facets`, `salary-options`,
 * `postings/:postingId`) over the whole catalog, with no user state, and
 * the board's numbers (`stats`), and the job pages of the XML sitemap
 * (`sitemap`, `sitemap/:page`). A prefix of its own, since
 * `GET jobs/:source/:jobId` would also match `jobs/feed/facets`.
 *
 * Rate limit: {@link PUBLIC_JOBS_THROTTLE} (60 a minute per tracked
 * client, per route). The sitemap routes answer the Next.js SSR server
 * only (a valid `x-curri-ssr-key`, else 403), unthrottled
 * ({@link SkipThrottleForSsr}): it builds every sitemap page from its one
 * address, and each page is a large read. Cache-Control is set only on
 * successful responses:
 * `no-store` while a search still asks job sites (the page polls), brief
 * when it is degraded or unavailable, else the public search caching.
 *
 * A search's end user (for the job sites that need one) is the visitor the
 * SSR server forwards with its key; none when a visitor is forwarded
 * without the key; else the request's own address and User-Agent
 * ({@link boardSearchClientOf}).
 */
@ApiTags('Jobs (public board)')
@Public()
@Throttle(PUBLIC_JOBS_THROTTLE)
@Controller('job-board')
export class JobBoardController {
  constructor(
    private readonly board: JobBoardFeedService,
    private readonly boardStats: JobBoardStatsService,
    private readonly sitemap: JobBoardSitemapService,
  ) {}

  @Get('stats')
  @ApiOperation({
    summary:
      'The whole board in numbers: open jobs a visitor can find, their companies, and when the company job boards were last checked',
  })
  @ApiOkResponse({ type: JobBoardStatsResponseDto })
  @ApiServiceUnavailableResponse({
    description: 'STATS_UNAVAILABLE: never counted yet, and counting failed',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getStats(
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobBoardStatsResponseDto> {
    const stats = await this.boardStats.stats();
    res.setHeader('Cache-Control', BOARD_STATS_CACHE_CONTROL);
    return stats;
  }

  @Get('sitemap')
  @SkipThrottleForSsr()
  @ApiOperation({
    summary:
      'How many job pages the XML sitemap lists (indexable postings: syndication allowed, full text, open, posted at most 90 days ago or undated), and how many per sitemap page',
  })
  @ApiOkResponse({ type: JobBoardSitemapResponseDto })
  @ApiForbiddenResponse({ description: 'Not the SSR server (no valid key)' })
  async getSitemap(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobBoardSitemapResponseDto> {
    assertSsrRequest(req);
    const summary = await this.sitemap.summary();
    res.setHeader('Cache-Control', SITEMAP_CACHE_CONTROL);
    return summary;
  }

  @Get('sitemap/:page')
  @SkipThrottleForSsr()
  @ApiOperation({
    summary: `One page of the XML sitemap's job pages, by posting id (at most ${SITEMAP_MAX_URLS})`,
  })
  @ApiParam({
    name: 'page',
    schema: { type: 'integer', minimum: 0 },
    description: 'From 0; a page past the last has no job pages',
  })
  @ApiOkResponse({ type: JobBoardSitemapPageResponseDto })
  @ApiBadRequestResponse({ description: 'page is not a whole number' })
  @ApiForbiddenResponse({ description: 'Not the SSR server (no valid key)' })
  async getSitemapPage(
    @Param('page', ParseIntPipe) page: number,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobBoardSitemapPageResponseDto> {
    assertSsrRequest(req);
    const urls = await this.sitemap.page(page);
    res.setHeader('Cache-Control', SITEMAP_CACHE_CONTROL);
    return urls;
  }

  @Get('feed')
  @ApiOperation({
    summary:
      'One page of the public job board: the latest jobs, filtered, sorted and stacked as the dashboard feed',
  })
  @ApiOkResponse({ type: JobBoardFeedResponseDto })
  @ApiBadRequestResponse({
    description:
      'Invalid query (view, hideViewed, hideApplied, matchTiers, sources and sort=match included), or UNKNOWN_CURRENCY',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getFeed(
    @Query() query: JobBoardFeedQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobBoardFeedResponseDto> {
    const feed = await this.board.getFeed(query, boardSearchClientOf(req));
    res.setHeader('Cache-Control', cacheControlOf(feed.search));
    return feed;
  }

  @Get('feed/facets')
  @ApiOperation({
    summary:
      'Value counts over the jobs of the board (no filters), for the filter dialog',
  })
  @ApiOkResponse({ type: FeedFacetsResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid query' })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getFacets(
    @Query() query: JobBoardFacetsQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<FeedFacetsResponseDto> {
    const { facets, search } = await this.board.getFacets(
      query,
      boardSearchClientOf(req),
    );
    res.setHeader('Cache-Control', cacheControlOf(search));
    return facets;
  }

  @Get('salary-options')
  @ApiOperation({
    summary:
      'Salary filter options: the default currency (first where country), the currencies with an exchange rate (codes only) and 5 suggested minimums',
  })
  @ApiOkResponse({ type: SalaryOptionsResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid query, or UNKNOWN_CURRENCY',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getSalaryOptions(
    @Query() query: JobBoardSalaryOptionsQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SalaryOptionsResponseDto> {
    const options = await this.board.getSalaryOptions(query);
    res.setHeader('Cache-Control', PUBLIC_SEARCH_CACHE_CONTROL);
    return options;
  }

  @Get('postings/:postingId')
  @ApiOperation({ summary: 'One job of the board with the full description' })
  @ApiParam({
    name: 'postingId',
    format: 'uuid',
    description: 'FeedItem.postingId',
  })
  @ApiOkResponse({ type: JobBoardPostingResponseDto })
  @ApiBadRequestResponse({ description: 'postingId is not a UUID' })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND' })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getPosting(
    @Param('postingId', ParseUUIDPipe) postingId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobBoardPostingResponseDto> {
    const posting = await this.board.getPosting(postingId);
    res.setHeader('Cache-Control', PUBLIC_DETAIL_CACHE_CONTROL);
    return posting;
  }
}

/**
 * Cache-Control of a board answer: `no-store` while job sites are still
 * being asked, brief when some did not answer, else the public search
 * caching.
 */
function cacheControlOf(search: JobBoardSearchStateDto): string {
  if (search.pending) {
    return 'no-store';
  }
  return search.degraded || search.unavailable
    ? PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL
    : PUBLIC_SEARCH_CACHE_CONTROL;
}
