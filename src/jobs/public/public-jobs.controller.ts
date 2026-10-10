import {
  Controller,
  Get,
  HttpStatus,
  Param,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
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
import {
  JobDetailResponseDto,
  PublicJobSearchResponseDto,
} from '../dto/job-listing.dto';
import { JobRefDto } from '../dto/job-ref.dto';
import { toJobListingDto } from '../dto/job.mappers';
import {
  jobNotFoundError,
  jobsHttpError,
  mapJobsError,
} from '../dto/jobs-http-errors';
import { JobSearchService } from '../shared/services/job-search.service';
import { searchClientOf } from '../shared/services/search-client.util';
import type { JobListing } from '../types/job.types';
import { DEFAULT_PAGE_SIZE } from '../types/job-search.types';
import { PublicSearchQueryDto } from './dto/public-search-query.dto';
import { publicJobsTracker } from './public-throttle.util';

export const PUBLIC_SEARCH_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=600';
/**
 * A search whose results are incomplete (`degraded`) or missing
 * (`unavailable`) is cached briefly, so the board recovers soon after the
 * sources do.
 */
export const PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL =
  'public, max-age=0, s-maxage=30';
export const PUBLIC_DETAIL_CACHE_CONTROL =
  'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';

export const EMPTY_QUERY_MESSAGE = 'Enter a keyword to search jobs.';
export const NO_RESULTS_MESSAGE = 'No jobs found. Try a broader search.';

/** Requests per minute per tracked client on each public jobs route. */
export const PUBLIC_JOBS_RATE_LIMIT = 60;

/**
 * Unauthenticated job board API (contract 3.3).
 *
 * Search goes through the shared query log and upserts every provider result
 * into `job_postings`; detail reads the stored posting first and calls the
 * provider only for an unknown one (D17).
 *
 * Rate limit: the `long` throttler is lowered to 60 requests per minute, and
 * every throttler (including the global `short` and `medium` limits, which
 * keep their values) tracks clients with {@link publicJobsTracker}, so SSR
 * traffic is counted per end user rather than per Next.js server.
 *
 * Cache-Control is set only on successful responses, so CDNs never cache a
 * 404 or a 503, and a degraded or unavailable search is cached only
 * briefly ({@link PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL}).
 */
@ApiTags('Jobs (public)')
@Public()
@Throttle({
  short: { getTracker: publicJobsTracker },
  medium: { getTracker: publicJobsTracker },
  long: {
    limit: PUBLIC_JOBS_RATE_LIMIT,
    ttl: 60_000,
    getTracker: publicJobsTracker,
  },
})
@Controller('jobs')
export class PublicJobsController {
  constructor(private readonly jobSearchService: JobSearchService) {}

  @Get('search')
  @ApiOperation({ summary: 'Search the public job board' })
  @ApiOkResponse({ type: PublicJobSearchResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid query parameters, or UNKNOWN_SOURCE',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async search(
    @Query() query: PublicSearchQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PublicJobSearchResponseDto> {
    const providers = this.jobSearchService.getPublicBoardSources();
    const {
      q = '',
      page = 1,
      limit = DEFAULT_PAGE_SIZE,
      remote,
      source,
    } = query;

    if (source !== undefined && !providers.includes(source)) {
      throw jobsHttpError(
        'UNKNOWN_SOURCE',
        HttpStatus.BAD_REQUEST,
        `Unknown job source: ${source}`,
      );
    }

    if (!q) {
      res.setHeader('Cache-Control', PUBLIC_SEARCH_CACHE_CONTROL);
      return {
        jobs: [],
        total: 0,
        page: 1,
        limit,
        hasMore: false,
        degraded: false,
        unavailable: false,
        message: EMPTY_QUERY_MESSAGE,
        providers,
      };
    }

    const result = await this.jobSearchService.search(
      // Only `remote: true` narrows the provider call. `false` is applied by
      // the post-filter alone, so it shares the unfiltered query-log entry
      // instead of costing another metered call.
      [{ query: q, filters: remote === true ? { remote: true } : undefined }],
      {
        filters: { remote, sources: source ? [source] : undefined },
        offset: (page - 1) * limit,
        limit,
        client: searchClientOf(req),
      },
    );

    res.setHeader(
      'Cache-Control',
      result.degraded || result.unavailable
        ? PUBLIC_SEARCH_INCOMPLETE_CACHE_CONTROL
        : PUBLIC_SEARCH_CACHE_CONTROL,
    );
    return {
      jobs: result.jobs.map((job) =>
        toJobListingDto(job, {
          snippet: true,
          terms: this.jobSearchService.getListingTerms(job.source),
        }),
      ),
      total: result.total,
      page,
      limit: result.limit,
      hasMore: result.hasMore,
      degraded: result.degraded,
      unavailable: result.unavailable,
      ...(result.total === 0 && !result.unavailable
        ? { message: NO_RESULTS_MESSAGE }
        : {}),
      providers,
    };
  }

  @Get(':source/:jobId')
  @ApiOperation({ summary: 'Get one job with its full description' })
  @ApiParam({ name: 'source', example: 'fixture' })
  @ApiParam({
    name: 'jobId',
    description: 'External job id, URL-encoded',
    example: 'fx-01',
  })
  @ApiOkResponse({ type: JobDetailResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid params, or UNKNOWN_SOURCE' })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND' })
  @ApiServiceUnavailableResponse({ description: 'PROVIDER_UNAVAILABLE' })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  async getJob(
    @Param() params: JobRefDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<JobDetailResponseDto> {
    let job: JobListing | null;
    try {
      job = await this.jobSearchService.getJob(params.source, params.jobId);
    } catch (error) {
      throw mapJobsError(error);
    }

    if (!job) {
      throw jobNotFoundError();
    }

    res.setHeader('Cache-Control', PUBLIC_DETAIL_CACHE_CONTROL);
    return {
      job: toJobListingDto(job, {
        snippet: false,
        terms: this.jobSearchService.getListingTerms(job.source),
      }),
    };
  }
}
