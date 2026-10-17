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
import { SearchDraftDto } from '../draft/dto/draft.dto';
import {
  CreateSavedSearchRequestDto,
  SavedJobSearchDto,
} from './dto/saved-search.dto';
import { SavedSearchesService } from './saved-searches.service';

/** Saved searches (contract 3.3): snapshots of the search draft. */
@ApiTags('Jobs (dashboard)')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
@UseGuards(AuthGuard('jwt'))
@Controller('dashboard/jobs')
export class SavedSearchesController {
  constructor(private readonly savedSearchesService: SavedSearchesService) {}

  @Get('saved-searches')
  @ApiOperation({ summary: 'List saved searches, most recently updated first' })
  @ApiOkResponse({ type: [SavedJobSearchDto] })
  list(@Req() req: AuthenticatedRequest): Promise<SavedJobSearchDto[]> {
    return this.savedSearchesService.list(req.user.auth0_user_id);
  }

  @Post('saved-searches')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary:
      'Save the current search draft under a name; an existing name is overwritten',
  })
  @ApiCreatedResponse({ type: SavedJobSearchDto })
  @ApiBadRequestResponse({
    description: 'Invalid body, or DRAFT_EMPTY (the draft has no queries)',
  })
  @ApiConflictResponse({ description: 'SAVED_SEARCHES_LIMIT (max 20)' })
  save(
    @Req() req: AuthenticatedRequest,
    @Body() body: CreateSavedSearchRequestDto,
  ): Promise<SavedJobSearchDto> {
    return this.savedSearchesService.upsertByName(
      req.user.auth0_user_id,
      body.name,
    );
  }

  @Delete('saved-searches/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a saved search' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @ApiBadRequestResponse({ description: 'id is not a uuid' })
  @ApiNotFoundResponse({ description: 'SAVED_SEARCH_NOT_FOUND' })
  delete(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.savedSearchesService.delete(req.user.auth0_user_id, id);
  }

  @Post('saved-searches/:id/apply')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Copy a saved search into the search draft (does not run it)',
  })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: SearchDraftDto })
  @ApiBadRequestResponse({ description: 'id is not a uuid' })
  @ApiNotFoundResponse({ description: 'SAVED_SEARCH_NOT_FOUND' })
  apply(
    @Req() req: AuthenticatedRequest,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<SearchDraftDto> {
    return this.savedSearchesService.apply(req.user.auth0_user_id, id);
  }
}
