import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPaymentRequiredResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import {
  ActiveMatchRunResponseDto,
  LatestSearchRunResponseDto,
  MatchEstimateDto,
  MatchEstimateRequestDto,
  MatchRunDto,
  SearchRunDto,
  StartMatchRunRequestDto,
  StartSearchRunRequestDto,
} from './dto/runs.dto';
import { searchClientOf } from '../../shared/services/search-client.util';
import { MatchRunsService } from './match-runs.service';
import { SearchRunsService } from './search-runs.service';

/**
 * Background search and match runs (contract 3.3). POSTs return 202 with
 * the `queued` run; clients poll `GET .../:runId` about every 2 s while it
 * is `queued` or `running` (contract 3.5). The literal `latest` and
 * `active` routes are declared before `:runId`.
 */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class JobRunsController {
  constructor(
    private readonly searchRuns: SearchRunsService,
    private readonly matchRuns: MatchRunsService,
  ) {}

  @Post('search-runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Start a search run over the saved draft (runs in the background)',
  })
  @ApiAcceptedResponse({ type: SearchRunDto })
  @ApiBadRequestResponse({
    description:
      'Invalid body, DRAFT_EMPTY (no draft query) or LOCATION_REQUIRED (no draft Location)',
  })
  @ApiConflictResponse({
    description: 'SEARCH_IN_PROGRESS (details.runId of the active run)',
  })
  @ApiTooManyRequestsResponse({
    description: 'PROVIDER_BUDGET_EXCEEDED (details.retryAfterSeconds)',
  })
  startSearchRun(
    @Req() req: AuthenticatedRequest,
    @Body() body: StartSearchRunRequestDto,
  ): Promise<SearchRunDto> {
    return this.searchRuns.start(
      req.user.auth0_user_id,
      body,
      searchClientOf(req),
    );
  }

  @Get('search-runs/latest')
  @ApiOperation({ summary: "The user's newest search run, or null" })
  @ApiOkResponse({ type: LatestSearchRunResponseDto })
  async getLatestSearchRun(
    @Req() req: AuthenticatedRequest,
  ): Promise<LatestSearchRunResponseDto> {
    return { run: await this.searchRuns.getLatest(req.user.auth0_user_id) };
  }

  @Get('search-runs/:runId')
  @ApiOperation({ summary: 'One search run (poll while queued or running)' })
  @ApiOkResponse({ type: SearchRunDto })
  @ApiBadRequestResponse({ description: 'runId is not a UUID' })
  @ApiNotFoundResponse({ description: 'RUN_NOT_FOUND' })
  getSearchRun(
    @Req() req: AuthenticatedRequest,
    @Param('runId', ParseUUIDPipe) runId: string,
  ): Promise<SearchRunDto> {
    return this.searchRuns.get(req.user.auth0_user_id, runId);
  }

  @Post('match-runs/estimate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Estimate the cost of scoring postings (no LLM call)',
  })
  @ApiOkResponse({ type: MatchEstimateDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({
    description:
      "JOB_NOT_FOUND: none in the user's feed; ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)",
  })
  estimateMatchRun(
    @Req() req: AuthenticatedRequest,
    @Body() body: MatchEstimateRequestDto,
  ): Promise<MatchEstimateDto> {
    return this.matchRuns.estimate(
      req.user.auth0_user_id,
      body.postingIds ?? [],
    );
  }

  @Post('match-runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Start a match run (first match free, then billed; runs in the background)',
  })
  @ApiAcceptedResponse({ type: MatchRunDto })
  @ApiBadRequestResponse({
    description: 'Invalid body, or MATCH_LIMIT_EXCEEDED (details.maxJobs)',
  })
  @ApiPaymentRequiredResponse({ description: 'Insufficient balance' })
  @ApiNotFoundResponse({
    description:
      "JOB_NOT_FOUND: none in the user's feed; ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)",
  })
  @ApiConflictResponse({
    description:
      'MATCH_IN_PROGRESS (details.runId when a match run is active), or FREE_MATCH_UNAVAILABLE (expectFree)',
  })
  startMatchRun(
    @Req() req: AuthenticatedRequest,
    @Body() body: StartMatchRunRequestDto,
  ): Promise<MatchRunDto> {
    return this.matchRuns.start(req.user.auth0_user_id, {
      postingIds: body.postingIds ?? [],
      expectFree: body.expectFree,
    });
  }

  @Get('match-runs/active')
  @ApiOperation({ summary: "The user's queued or running match run, or null" })
  @ApiOkResponse({ type: ActiveMatchRunResponseDto })
  async getActiveMatchRun(
    @Req() req: AuthenticatedRequest,
  ): Promise<ActiveMatchRunResponseDto> {
    const run = await this.matchRuns.getActive(req.user.auth0_user_id);
    return { run, runs: run ? [run] : [] };
  }

  @Get('match-runs/:runId')
  @ApiOperation({ summary: 'One match run (poll while queued or running)' })
  @ApiOkResponse({ type: MatchRunDto })
  @ApiBadRequestResponse({ description: 'runId is not a UUID' })
  @ApiNotFoundResponse({ description: 'RUN_NOT_FOUND' })
  getMatchRun(
    @Req() req: AuthenticatedRequest,
    @Param('runId', ParseUUIDPipe) runId: string,
  ): Promise<MatchRunDto> {
    return this.matchRuns.get(req.user.auth0_user_id, runId);
  }
}
