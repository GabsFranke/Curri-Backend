import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import { SavedGapDto } from './dto/saved-gaps.dto';
import { SavedGapsService } from './saved-gaps.service';

/** The profile's gaps panel: unmet requirements of the user's saved jobs. */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class SavedGapsController {
  constructor(private readonly gaps: SavedGapsService) {}

  @Get('saved/gaps')
  @ApiOperation({
    summary:
      'Requirements the user does not meet across their scored saved jobs, grouped by text (must-haves first, then by count)',
  })
  @ApiOkResponse({ type: [SavedGapDto] })
  getSavedGaps(@Req() req: AuthenticatedRequest): Promise<SavedGapDto[]> {
    return this.gaps.gaps(req.user.auth0_user_id);
  }
}
