import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import { PUBLIC_JOBS_THROTTLE } from '../../public/public-throttle.util';
import { searchClientOf } from '../../shared/services/search-client.util';
import { SearchStatusDto } from '../core/dto/status.dto';
import { BoardImportService } from './board-import.service';
import {
  BoardImportRequestDto,
  BoardImportResponseDto,
} from './dto/board-import.dto';
import {
  FeedFacetsQueryDto,
  FeedFacetsResponseDto,
  FeedQueryDto,
  FeedResponseDto,
  JobStateResponseDto,
  PostingDetailResponseDto,
  PutPostingDescriptionRequestDto,
  TailorCvRequestDto,
  TailorCvResponseDto,
} from './dto/feed.dto';
import {
  SalaryOptionsQueryDto,
  SalaryOptionsResponseDto,
} from './dto/salary-options.dto';
import { JobFeedService } from './job-feed.service';
import { JobStatesService } from './job-states.service';
import { JobTailorService } from './job-tailor.service';
import { JobsStatusService } from './jobs-status.service';
import { SalaryOptionsService } from './salary-options.service';

const POSTING_PARAM = {
  name: 'postingId',
  format: 'uuid',
  description: 'job_postings id (FeedItem.postingId)',
};

/**
 * Authenticated feed routes under `dashboard/jobs` (contract 3.3):
 * `search-status`, `feed`, `feed/facets`, `salary-options`,
 * `postings/:postingId` with its
 * state mutations and pasted description, and tailor. The user id always comes from the JWT.
 */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class JobsFeedController {
  constructor(
    private readonly statusService: JobsStatusService,
    private readonly feedService: JobFeedService,
    private readonly statesService: JobStatesService,
    private readonly tailorService: JobTailorService,
    private readonly salaryOptions: SalaryOptionsService,
    private readonly boardImport: BoardImportService,
  ) {}

  @Get('search-status')
  @ApiOperation({
    summary:
      'Free scores, profile completeness, latest finished search run, providers',
  })
  @ApiOkResponse({ type: SearchStatusDto })
  getStatus(@Req() req: AuthenticatedRequest): Promise<SearchStatusDto> {
    return this.statusService.getStatus(req.user.auth0_user_id);
  }

  @Get('feed')
  @ApiOperation({
    summary: 'One page of the job feed (database read, no provider call)',
  })
  @ApiOkResponse({ type: FeedResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid query' })
  getFeed(
    @Req() req: AuthenticatedRequest,
    @Query() query: FeedQueryDto,
  ): Promise<FeedResponseDto> {
    return this.feedService.getFeed(req.user.auth0_user_id, query);
  }

  @Post('feed/board-import')
  @HttpCode(HttpStatus.OK)
  @Throttle(PUBLIC_JOBS_THROTTLE)
  @ApiOperation({
    summary:
      "Bring the public board's jobs into the inbox as the newest search (what the All view shows): the latest jobs, or the board search sent (words, Location, filters), at most 200; jobs already in it keep their marks and score",
  })
  @ApiOkResponse({ type: BoardImportResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid body, or UNKNOWN_CURRENCY',
  })
  @ApiNotFoundResponse({ description: 'ACCOUNT_NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'SEARCH_IN_PROGRESS (details.runId): a search of the user is queued or running, and keeps the All view',
  })
  @ApiTooManyRequestsResponse({ description: 'More than 60 requests/min' })
  importBoard(
    @Req() req: AuthenticatedRequest,
    @Body() body: BoardImportRequestDto,
  ): Promise<BoardImportResponseDto> {
    return this.boardImport.importBoard(
      req.user.auth0_user_id,
      body,
      searchClientOf(req),
    );
  }

  @Get('feed/facets')
  @ApiOperation({
    summary:
      'Value counts over every row of a feed view (no filters, no date rule), for the filter dialog',
  })
  @ApiOkResponse({ type: FeedFacetsResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid query' })
  getFeedFacets(
    @Req() req: AuthenticatedRequest,
    @Query() query: FeedFacetsQueryDto,
  ): Promise<FeedFacetsResponseDto> {
    return this.feedService.getFacets(
      req.user.auth0_user_id,
      query.view ?? 'all',
    );
  }

  @Get('salary-options')
  @ApiOperation({
    summary:
      'Salary filter options: the default currency (first draft Location), the currencies with an exchange rate (codes only) and 5 suggested minimums in a currency and period',
  })
  @ApiOkResponse({ type: SalaryOptionsResponseDto })
  @ApiBadRequestResponse({
    description:
      'Malformed currency or period, or UNKNOWN_CURRENCY: no exchange rate for the currency',
  })
  getSalaryOptions(
    @Req() req: AuthenticatedRequest,
    @Query() query: SalaryOptionsQueryDto,
  ): Promise<SalaryOptionsResponseDto> {
    return this.salaryOptions.getOptions(req.user.auth0_user_id, query);
  }

  @Get('postings/:postingId')
  @ApiOperation({
    summary: 'One posting of the feed with the full description',
  })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: PostingDetailResponseDto })
  @ApiBadRequestResponse({ description: 'postingId is not a UUID' })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  getPosting(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<PostingDetailResponseDto> {
    return this.feedService.getDetail(req.user.auth0_user_id, postingId);
  }

  @Post('postings/:postingId/seen')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Mark the posting seen (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  markSeen(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.markSeen(req.user.auth0_user_id, postingId);
  }

  @Post('postings/:postingId/save')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Save the posting (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  save(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.save(req.user.auth0_user_id, postingId);
  }

  @Delete('postings/:postingId/save')
  @ApiOperation({ summary: 'Unsave the posting (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  unsave(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.unsave(req.user.auth0_user_id, postingId);
  }

  @Post('postings/:postingId/hide')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Hide the posting (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  hide(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.hide(req.user.auth0_user_id, postingId);
  }

  @Delete('postings/:postingId/hide')
  @ApiOperation({ summary: 'Unhide the posting (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  unhide(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.unhide(req.user.auth0_user_id, postingId);
  }

  @Post('postings/:postingId/applied')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record that the user applied (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  markApplied(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.markApplied(req.user.auth0_user_id, postingId);
  }

  @Delete('postings/:postingId/applied')
  @ApiOperation({ summary: 'Unmark the posting as applied (idempotent)' })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  unmarkApplied(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.unmarkApplied(req.user.auth0_user_id, postingId);
  }

  @Put('postings/:postingId/description')
  @ApiOperation({
    summary:
      'Save the full description the user pasted for the posting (replaces an earlier one); used for scoring and tailoring',
  })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiBadRequestResponse({
    description:
      'postingId is not a UUID, or text is not 200 to 12000 characters after trimming',
  })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  putDescription(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
    @Body() body: PutPostingDescriptionRequestDto,
  ): Promise<JobStateResponseDto> {
    return this.statesService.setCustomDescription(
      req.user.auth0_user_id,
      postingId,
      body.text,
    );
  }

  @Delete('postings/:postingId/description')
  @ApiOperation({
    summary: 'Remove the pasted description (idempotent)',
  })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: JobStateResponseDto })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND: not in the feed' })
  deleteDescription(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<JobStateResponseDto> {
    return this.statesService.clearCustomDescription(
      req.user.auth0_user_id,
      postingId,
    );
  }

  @Post('postings/:postingId/tailor')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Write the posting onto a new CV (templateId) or an existing CV (cvId); reuses an earlier tailored CV unless forceNew',
  })
  @ApiParam(POSTING_PARAM)
  @ApiOkResponse({ type: TailorCvResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid body, or TAILOR_TARGET_INVALID',
  })
  @ApiNotFoundResponse({
    description: 'JOB_NOT_FOUND, TEMPLATE_NOT_FOUND, or CV_NOT_FOUND',
  })
  @ApiConflictResponse({
    description:
      'TAILOR_IN_PROGRESS: another tailor of this posting is running',
  })
  tailor(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
    @Body() body: TailorCvRequestDto,
  ): Promise<TailorCvResponseDto> {
    return this.tailorService.tailor(req.user.auth0_user_id, postingId, body);
  }
}
