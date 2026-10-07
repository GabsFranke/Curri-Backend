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
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedRequest } from '../../../auth/authenticated-request.interface';
import { JobRefDto } from '../../dto/job-ref.dto';
import { CreateSavedSearchDto } from './dto/create-saved-search.dto';
import { SavedJobDto, SavedJobSearchDto } from './dto/saved-responses.dto';
import { SavedJobsService } from './saved-jobs.service';
import { SavedSearchesService } from './saved-searches.service';

/**
 * Saved searches and saved jobs (contract 3.4).
 *
 * Shares the `dashboard/jobs` prefix with `DashboardJobsController`.
 * `SavedJobsModule` is imported first by `JobsModule`, so these literal
 * routes register first and `DELETE saved-jobs/:source/:jobId` is never
 * captured by `DELETE :source/:jobId/hide` (risk R17).
 */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@Controller('dashboard/jobs')
@UseGuards(AuthGuard('jwt'))
export class SavedJobsController {
  constructor(
    private readonly savedSearchesService: SavedSearchesService,
    private readonly savedJobsService: SavedJobsService,
  ) {}

  @Get('saved-searches')
  @ApiOperation({ summary: 'List saved searches, most recently updated first' })
  @ApiOkResponse({ type: [SavedJobSearchDto] })
  listSavedSearches(
    @Req() req: AuthenticatedRequest,
  ): Promise<SavedJobSearchDto[]> {
    return this.savedSearchesService.list(req.user.auth0_user_id);
  }

  @Post('saved-searches')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Save a search; an existing name is overwritten',
  })
  @ApiCreatedResponse({ type: SavedJobSearchDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiConflictResponse({ description: 'SAVED_SEARCHES_LIMIT (max 20)' })
  saveSearch(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateSavedSearchDto,
  ): Promise<SavedJobSearchDto> {
    return this.savedSearchesService.upsertByName(req.user.auth0_user_id, body);
  }

  @Delete('saved-searches/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved search' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiNotFoundResponse({ description: 'SAVED_SEARCH_NOT_FOUND' })
  deleteSearch(
    @Req() req: AuthenticatedRequest,
    @Param('id') id: string,
  ): Promise<void> {
    return this.savedSearchesService.delete(req.user.auth0_user_id, id);
  }

  @Get('saved-jobs')
  @ApiOperation({
    summary: 'List saved jobs, most recently saved first, with stored scores',
  })
  @ApiOkResponse({ type: [SavedJobDto] })
  listSavedJobs(@Req() req: AuthenticatedRequest): Promise<SavedJobDto[]> {
    return this.savedJobsService.list(req.user.auth0_user_id);
  }

  @Post('saved-jobs')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Save a job with a snapshot of its listing (idempotent)',
  })
  @ApiCreatedResponse({ type: SavedJobDto })
  @ApiBadRequestResponse({ description: 'Invalid body' })
  @ApiNotFoundResponse({ description: 'JOB_NOT_FOUND' })
  @ApiConflictResponse({ description: 'SAVED_JOBS_LIMIT (max 200)' })
  saveJob(
    @Req() req: AuthenticatedRequest,
    @Body() body: JobRefDto,
  ): Promise<SavedJobDto> {
    return this.savedJobsService.save(req.user.auth0_user_id, body);
  }

  @Delete('saved-jobs/:source/:jobId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Unsave a job (idempotent)' })
  @ApiParam({ name: 'source', example: 'fixture' })
  @ApiParam({ name: 'jobId', description: 'External job id, URL-encoded' })
  @ApiNoContentResponse({ description: 'Removed, or was not saved' })
  @ApiBadRequestResponse({ description: 'Invalid params' })
  unsaveJob(
    @Req() req: AuthenticatedRequest,
    @Param() params: JobRefDto,
  ): Promise<void> {
    return this.savedJobsService.unsave(req.user.auth0_user_id, params);
  }
}
