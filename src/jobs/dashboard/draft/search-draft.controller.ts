import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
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
  ApiPaymentRequiredResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import {
  BuildQueriesRequestDto,
  BuildQueriesResponseDto,
  PutSearchDraftRequestDto,
  SearchDraftDto,
  SuggestQueriesRequestDto,
  SuggestQueriesResponseDto,
} from './dto/draft.dto';
import { SearchDraftService } from './search-draft.service';

const ACCOUNT_NOT_FOUND_DOC =
  'ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)';

/**
 * The server-side search draft (contract 3.3): `search-draft`,
 * `search-draft/suggest` and `queries/build`.
 */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class SearchDraftController {
  constructor(private readonly searchDraftService: SearchDraftService) {}

  @Get('search-draft')
  @ApiOperation({
    summary: 'The search draft; defaults (updatedAt: null) when never saved',
  })
  @ApiOkResponse({ type: SearchDraftDto })
  getDraft(@Req() req: AuthenticatedRequest): Promise<SearchDraftDto> {
    return this.searchDraftService.get(req.user.auth0_user_id);
  }

  @Put('search-draft')
  @ApiOperation({
    summary:
      'Replace the search draft (last write wins; AI keys of removed queries are dropped)',
  })
  @ApiOkResponse({ type: SearchDraftDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({ description: ACCOUNT_NOT_FOUND_DOC })
  putDraft(
    @Req() req: AuthenticatedRequest,
    @Body() body: PutSearchDraftRequestDto,
  ): Promise<SearchDraftDto> {
    return this.searchDraftService.put(req.user.auth0_user_id, body);
  }

  @Post('search-draft/suggest')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Append up to 3 AI job titles to the draft, plus one per non-English Location language, from what the user describes and the profile (billed per token)',
  })
  @ApiOkResponse({ type: SuggestQueriesResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiPaymentRequiredResponse({
    description:
      'Insufficient balance for the estimate plus what queued and running match runs reserve',
  })
  @ApiNotFoundResponse({ description: ACCOUNT_NOT_FOUND_DOC })
  @ApiConflictResponse({
    description:
      'MATCH_IN_PROGRESS: another query suggestion or a build is running (match runs never block it)',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'PROFILE_EMPTY: nothing to suggest from (no request, no searches in the draft, nothing in the profile); nothing was charged',
  })
  @ApiServiceUnavailableResponse({
    description: 'The model call failed; nothing was charged',
  })
  suggest(
    @Req() req: AuthenticatedRequest,
    @Body() body: SuggestQueriesRequestDto,
  ): Promise<SuggestQueriesResponseDto> {
    return this.searchDraftService.suggest(
      req.user.auth0_user_id,
      body?.request,
    );
  }

  @Post('queries/build')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Build the starter queries from the whole profile with AI into the draft (free while the user has free scores left, then billed per token; the cached list of the current profile is free)',
  })
  @ApiOkResponse({ type: BuildQueriesResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiPaymentRequiredResponse({
    description:
      'A paid build: insufficient balance for the estimate plus what queued and running match runs reserve',
  })
  @ApiNotFoundResponse({ description: ACCOUNT_NOT_FOUND_DOC })
  @ApiConflictResponse({
    description:
      'MATCH_IN_PROGRESS: a query suggestion or another build is running',
  })
  @ApiServiceUnavailableResponse({
    description: 'The model call failed; nothing was charged or written',
  })
  build(
    @Req() req: AuthenticatedRequest,
    @Body() body: BuildQueriesRequestDto,
  ): Promise<BuildQueriesResponseDto> {
    return this.searchDraftService.build(req.user.auth0_user_id, body.mode);
  }
}
