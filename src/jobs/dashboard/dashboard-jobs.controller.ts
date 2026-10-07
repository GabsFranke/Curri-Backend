import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPaymentRequiredResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../auth/authenticated-request.interface';
import { JobRefDto } from '../dto/job-ref.dto';
import { DashboardJobsService } from './dashboard-jobs.service';
import {
  DashboardSearchRequestDto,
  MatchEstimateRequestDto,
  MatchRequestDto,
  SuggestQueriesRequestDto,
  TailorCvRequestDto,
} from './dto/dashboard-requests.dto';
import {
  BuiltQueriesDto,
  DashboardJobSearchResponseDto,
  MatchEstimateDto,
  MatchResponseDto,
  SearchStatusDto,
  SuggestQueriesResponseDto,
  TailorCvResponseDto,
} from './dto/dashboard-responses.dto';

/**
 * Authenticated Jobs For You routes (contract 3.4), except saved searches
 * and saved jobs, which `SavedJobsController` serves under the same prefix.
 */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class DashboardJobsController {
  constructor(private readonly dashboardJobsService: DashboardJobsService) {}

  @Get('search-status')
  @ApiOperation({
    summary: 'Free-match state, profile completeness, last search, providers',
  })
  @ApiOkResponse({ type: SearchStatusDto })
  getStatus(@Req() req: AuthenticatedRequest): Promise<SearchStatusDto> {
    return this.dashboardJobsService.getStatus(req.user.auth0_user_id);
  }

  @Post('queries/build')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Build search queries from the profile (free; AI queries generated once before the free match)',
  })
  @ApiOkResponse({ type: BuiltQueriesDto })
  buildQueries(@Req() req: AuthenticatedRequest): Promise<BuiltQueriesDto> {
    return this.dashboardJobsService.buildQueries(req.user.auth0_user_id);
  }

  @Post('queries/suggest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Suggest more queries (billed per token)' })
  @ApiOkResponse({ type: SuggestQueriesResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiPaymentRequiredResponse({ description: 'Insufficient balance' })
  @ApiConflictResponse({
    description: 'MATCH_IN_PROGRESS: another billed operation is running',
  })
  suggestQueries(
    @Req() req: AuthenticatedRequest,
    @Body() body: SuggestQueriesRequestDto,
  ): Promise<SuggestQueriesResponseDto> {
    return this.dashboardJobsService.suggestQueries(
      req.user.auth0_user_id,
      body.existingQueries,
    );
  }

  @Post('search')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Search jobs for the signed-in user (free)' })
  @ApiOkResponse({ type: DashboardJobSearchResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body, or UNKNOWN_SOURCE' })
  search(
    @Req() req: AuthenticatedRequest,
    @Body() body: DashboardSearchRequestDto,
  ): Promise<DashboardJobSearchResponseDto> {
    return this.dashboardJobsService.search(req.user.auth0_user_id, body);
  }

  @Post('match/estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Estimate the cost of matching jobs (no LLM call)' })
  @ApiOkResponse({ type: MatchEstimateDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  estimate(
    @Req() req: AuthenticatedRequest,
    @Body() body: MatchEstimateRequestDto,
  ): Promise<MatchEstimateDto> {
    return this.dashboardJobsService.estimate(
      req.user.auth0_user_id,
      body.jobs,
    );
  }

  @Post('match')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Score jobs against the profile (first match free, then billed)',
  })
  @ApiOkResponse({ type: MatchResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid body, or MATCH_LIMIT_EXCEEDED (details.maxJobs)',
  })
  @ApiPaymentRequiredResponse({ description: 'Insufficient balance' })
  @ApiConflictResponse({
    description: 'MATCH_IN_PROGRESS, or FREE_MATCH_UNAVAILABLE (expectFree)',
  })
  match(
    @Req() req: AuthenticatedRequest,
    @Body() body: MatchRequestDto,
  ): Promise<MatchResponseDto> {
    return this.dashboardJobsService.match(
      req.user.auth0_user_id,
      body.jobs,
      body.expectFree === true,
    );
  }

  @Post(':source/:jobId/hide')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Hide a job from later searches (idempotent)' })
  @ApiParam({ name: 'source', example: 'fixture' })
  @ApiParam({ name: 'jobId', description: 'External job id, URL-encoded' })
  @ApiNoContentResponse({ description: 'Hidden' })
  @ApiBadRequestResponse({ description: 'Invalid params, or UNKNOWN_SOURCE' })
  @ApiConflictResponse({ description: 'HIDDEN_JOBS_LIMIT (2000 per user)' })
  hide(
    @Req() req: AuthenticatedRequest,
    @Param() params: JobRefDto,
  ): Promise<void> {
    return this.dashboardJobsService.hide(req.user.auth0_user_id, params);
  }

  @Delete(':source/:jobId/hide')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Show a hidden job again (idempotent)' })
  @ApiParam({ name: 'source', example: 'fixture' })
  @ApiParam({ name: 'jobId', description: 'External job id, URL-encoded' })
  @ApiNoContentResponse({ description: 'Not hidden (any more)' })
  @ApiBadRequestResponse({ description: 'Invalid params' })
  unhide(
    @Req() req: AuthenticatedRequest,
    @Param() params: JobRefDto,
  ): Promise<void> {
    return this.dashboardJobsService.unhide(req.user.auth0_user_id, params);
  }

  @Post(':source/:jobId/tailor')
  @ApiOperation({
    summary:
      'Write the job onto a new CV (templateId) or an existing CV (cvId)',
  })
  @ApiParam({ name: 'source', example: 'fixture' })
  @ApiParam({ name: 'jobId', description: 'External job id, URL-encoded' })
  @ApiCreatedResponse({ type: TailorCvResponseDto })
  @ApiBadRequestResponse({
    description: 'Invalid input, TAILOR_TARGET_INVALID, or UNKNOWN_SOURCE',
  })
  @ApiNotFoundResponse({
    description: 'JOB_NOT_FOUND, TEMPLATE_NOT_FOUND, or CV not found',
  })
  tailor(
    @Req() req: AuthenticatedRequest,
    @Param() params: JobRefDto,
    @Body() body: TailorCvRequestDto,
  ): Promise<TailorCvResponseDto> {
    return this.dashboardJobsService.tailor(
      req.user.auth0_user_id,
      params,
      body,
    );
  }
}
