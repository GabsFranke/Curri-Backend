import { Body, Controller, Get, Put, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import {
  PutScoreSettingsRequestDto,
  PutScoreSettingsResponseDto,
  ScoreSettingsDto,
} from './dto/score-settings.dto';
import { ScoreSettingsService } from './score-settings.service';

/** The scoring settings of the signed-in user: auto-score and its limit. */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class ScoreSettingsController {
  constructor(private readonly settings: ScoreSettingsService) {}

  @Get('score-settings')
  @ApiOperation({
    summary: 'The scoring settings (the defaults when never saved)',
  })
  @ApiOkResponse({ type: ScoreSettingsDto })
  getScoreSettings(
    @Req() req: AuthenticatedRequest,
  ): Promise<ScoreSettingsDto> {
    return this.settings.get(req.user.auth0_user_id);
  }

  @Put('score-settings')
  @ApiOperation({
    summary:
      'Save auto-score and its per-search limit (turning it off cancels the queued paid auto-score runs)',
  })
  @ApiOkResponse({ type: PutScoreSettingsResponseDto })
  @ApiBadRequestResponse({
    description:
      'Neither field sent, an unknown field, or limitCents out of 10..500',
  })
  @ApiNotFoundResponse({
    description:
      'ACCOUNT_NOT_FOUND: the account no longer exists (sign in again)',
  })
  putScoreSettings(
    @Req() req: AuthenticatedRequest,
    @Body() body: PutScoreSettingsRequestDto,
  ): Promise<PutScoreSettingsResponseDto> {
    return this.settings.put(req.user.auth0_user_id, body);
  }
}
