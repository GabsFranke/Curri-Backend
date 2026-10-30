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
  Req,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Throttle } from '@nestjs/throttler';
import {
  USER_THROTTLER_NAME,
  UserThrottlerGuard,
} from '../../../common/guards/user-throttle.guard';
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
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import {
  ActiveMatchRunResponseDto,
  LatestSearchRunResponseDto,
  ManualPostingScoreResponseDto,
  MatchEstimateRequestDto,
  MatchRunDto,
  PostingScoreResponseDto,
  ScoreEstimateDto,
  ScoreManualPostingRequestDto,
  SearchRunDto,
  StartMatchRunRequestDto,
  StartSearchRunRequestDto,
} from './dto/runs.dto';
import { searchClientOf } from '../../shared/services/search-client.util';
import {
  MAX_MANUAL_POSTINGS,
  ManualPostingsService,
} from './manual-postings.service';
import { MatchRunsService } from './match-runs.service';
import { SearchRunsService } from './search-runs.service';

/** Pastes per minute per user on `POST postings/manual`. */
export const MANUAL_POSTING_RATE_LIMIT = 10;

/**
 * The `@Throttle` options of `POST postings/manual`, read by
 * `UserThrottlerGuard`: {@link MANUAL_POSTING_RATE_LIMIT} a minute per user
 * (the app-wide IP limits still apply), since every paste stores a posting
 * and may start a paid score.
 */
export const MANUAL_POSTING_THROTTLE: Parameters<typeof Throttle>[0] = {
  [USER_THROTTLER_NAME]: { limit: MANUAL_POSTING_RATE_LIMIT, ttl: 60_000 },
};

/**
 * Background search and match runs (contract 3.3). POSTs return 202 with
 * the `queued` run; clients poll a search run (`GET search-runs/:runId`)
 * and the match queue (`GET match-runs/active`) about every 2 s while
 * something is `queued` or `running` (contract 3.5). Match runs queue per
 * user and lane; `POST postings/:postingId/score` scores one card and
 * `POST postings/manual` a job the user pasted. The literal `latest` and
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
    private readonly manualPostings: ManualPostingsService,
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
    summary:
      'Estimate scoring a selection of postings (no LLM call): what a start would queue and cost now',
  })
  @ApiOkResponse({ type: ScoreEstimateDto })
  @ApiBadRequestResponse({
    description:
      'Invalid body (exactly one of selection and postingIds), or UNKNOWN_CURRENCY in the filters',
  })
  @ApiNotFoundResponse({
    description:
      "JOB_NOT_FOUND: no listed id is in the user's feed; ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)",
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PROFILE_EMPTY: no profile section is filled, so there is nothing to score the jobs against; nothing is queued or charged',
  })
  estimateMatchRun(
    @Req() req: AuthenticatedRequest,
    @Body() body: MatchEstimateRequestDto,
  ): Promise<ScoreEstimateDto> {
    return this.matchRuns.estimate(req.user.auth0_user_id, {
      selection: body.selection,
      postingIds: body.postingIds,
    });
  }

  @Post('match-runs')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Queue a match run over a selection (free while free scores are left, at most as many jobs as are left, else billed; runs in the background, after the runs queued before it)',
  })
  @ApiAcceptedResponse({ type: MatchRunDto })
  @ApiBadRequestResponse({
    description:
      'Invalid body (exactly one of selection and postingIds), or UNKNOWN_CURRENCY in the filters',
  })
  @ApiPaymentRequiredResponse({
    description:
      'The estimate is above the balance minus what queued and running runs reserve',
  })
  @ApiNotFoundResponse({
    description:
      "JOB_NOT_FOUND: no listed id is in the user's feed; ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)",
  })
  @ApiConflictResponse({
    description:
      'NOTHING_TO_SCORE: every selected job is queued or scoring, or cannot be scored (details.alreadyQueued, details.runId, details.unscorable), MATCH_QUEUE_FULL (details.maxRuns, details.maxJobs), ESTIMATE_CHANGED (details.estimatedCostCents) or FREE_MATCH_UNAVAILABLE (expectFree with no free score left)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PROFILE_EMPTY: no profile section is filled, so there is nothing to score the jobs against; nothing is queued or charged',
  })
  startMatchRun(
    @Req() req: AuthenticatedRequest,
    @Body() body: StartMatchRunRequestDto,
  ): Promise<MatchRunDto> {
    return this.matchRuns.start(req.user.auth0_user_id, {
      selection: body.selection,
      postingIds: body.postingIds,
      expectFree: body.expectFree,
      maxCostCents: body.maxCostCents,
    });
  }

  @Get('match-runs/active')
  @ApiOperation({
    summary: "The user's queued and running match runs (poll while any)",
  })
  @ApiOkResponse({ type: ActiveMatchRunResponseDto })
  getActiveMatchRuns(
    @Req() req: AuthenticatedRequest,
  ): Promise<ActiveMatchRunResponseDto> {
    return this.matchRuns.getActive(req.user.auth0_user_id);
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

  @Delete('match-runs/:runId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a queued match run' })
  @ApiOkResponse({ type: MatchRunDto, description: 'The cancelled run' })
  @ApiBadRequestResponse({ description: 'runId is not a UUID' })
  @ApiNotFoundResponse({ description: 'RUN_NOT_FOUND' })
  @ApiConflictResponse({
    description: 'RUN_NOT_CANCELLABLE: it started or ended (details.status)',
  })
  cancelMatchRun(
    @Req() req: AuthenticatedRequest,
    @Param('runId', ParseUUIDPipe) runId: string,
  ): Promise<MatchRunDto> {
    return this.matchRuns.cancel(req.user.auth0_user_id, runId);
  }

  @Post('postings/manual')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Store a pasted job as a posting only this user sees, save it, and score it like a card (free while free scores are left, else paid)',
  })
  @ApiAcceptedResponse({
    type: ManualPostingScoreResponseDto,
    description:
      'postingId is the stored posting (the same one for the same pasted text); poll the run as for a card score, then read GET postings/:postingId. No run when that posting already has a current score, or when the body has score false (the posting is only stored and saved).',
  })
  @ApiBadRequestResponse({
    description:
      'Invalid body: description missing or not 200 to 12000 characters, title or company over 300, url over 2048',
  })
  @ApiPaymentRequiredResponse({
    description:
      'The estimate is above the balance minus what queued and running runs reserve',
  })
  @ApiNotFoundResponse({ description: 'ACCOUNT_NOT_FOUND' })
  @ApiConflictResponse({
    description: `MATCH_QUEUE_FULL (details.maxRuns, details.maxJobs); MANUAL_POSTINGS_LIMIT: the user keeps ${MAX_MANUAL_POSTINGS} pasted jobs and this text is not one of them (details.maxPostings)`,
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PROFILE_EMPTY: no profile section is filled, so there is nothing to score the job against. Checked before anything is stored.',
  })
  @ApiTooManyRequestsResponse({
    description: `More than ${MANUAL_POSTING_RATE_LIMIT} pastes in a minute`,
  })
  // After the class-level JWT guard, so the limit is per user, not per IP.
  @UseGuards(UserThrottlerGuard)
  @Throttle(MANUAL_POSTING_THROTTLE)
  scoreManualPosting(
    @Req() req: AuthenticatedRequest,
    @Body() body: ScoreManualPostingRequestDto,
  ): Promise<ManualPostingScoreResponseDto> {
    return this.manualPostings.score(req.user.auth0_user_id, body);
  }

  @Post('postings/:postingId/score')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Score one posting now, in its own lane (free while free scores are left, else paid)',
  })
  @ApiAcceptedResponse({ type: PostingScoreResponseDto })
  @ApiBadRequestResponse({ description: 'postingId is not a UUID' })
  @ApiPaymentRequiredResponse({
    description:
      'The estimate is above the balance minus what queued and running runs reserve',
  })
  @ApiNotFoundResponse({
    description: "JOB_NOT_FOUND: not in the user's feed; ACCOUNT_NOT_FOUND",
  })
  @ApiConflictResponse({
    description: 'MATCH_QUEUE_FULL (details.maxRuns, details.maxJobs)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PROFILE_EMPTY: no profile section is filled, so there is nothing to score the job against; DESCRIPTION_TOO_SHORT: the posting cannot be scored (only a short excerpt from the source with no pasted full description, or too little description). Nothing is queued or charged. Pasting the full description (PUT postings/:postingId/description) makes it scorable.',
  })
  scorePosting(
    @Req() req: AuthenticatedRequest,
    @Param('postingId', ParseUUIDPipe) postingId: string,
  ): Promise<PostingScoreResponseDto> {
    return this.matchRuns.scoreCard(req.user.auth0_user_id, postingId);
  }
}
