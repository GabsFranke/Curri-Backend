import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  ParseUUIDPipe,
  UseGuards,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiBearerAuth,
} from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { ApplicationsService } from './applications.service';
import {
  ApplicationDetail,
  ApplicationWithCv,
  BulkApplicationActionDto,
  BulkApplicationActionResultDto,
  CreateApplicationDto,
  SAVED_JOBS_MAX,
  SavedJob,
  UpdateApplicationDto,
} from './dto/applications.dto';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import type { Response } from 'express';

@ApiTags('Applications')
@Controller('applications')
@UseGuards(AuthGuard('jwt'))
@ApiBearerAuth()
export class ApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get()
  @ApiOperation({
    summary: 'List your job applications',
    description:
      'Every application of the caller, each with the CV it was sent with (or null), newest application_date first, then newest created. Not paginated.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Your applications.',
  })
  async findAll(
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationWithCv[]> {
    return this.applicationsService.listApplications(req.user.auth0_user_id);
  }

  // Declared before the `:id` routes, so `bulk` is never read as an id.
  @Post('bulk')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Move or delete several applications',
    description:
      'move (with status) or delete on 1 to 100 of your applications, each on its own as PATCH and DELETE do, answered per id. Ids that are not your applications fail as not_found; one failure never undoes another.',
  })
  @ApiBody({ type: BulkApplicationActionDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description:
      'The ids the action succeeded and failed for, and the moved applications.',
    type: BulkApplicationActionResultDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  async bulk(
    @Body() dto: BulkApplicationActionDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<BulkApplicationActionResultDto> {
    return this.applicationsService.applyBulkAction(
      req.user.auth0_user_id,
      dto,
    );
  }

  // Declared before the `:id` routes, so `saved-jobs` is never read as an id.
  @Get('saved-jobs')
  @ApiOperation({
    summary: 'List the jobs you saved in Jobs For You and have not applied to',
    description: `Saved, not marked applied, not hidden, and with no application of yours for the posting. Newest saved first, at most ${SAVED_JOBS_MAX}. tailored_cv_id is null when that CV no longer exists.`,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Your saved jobs.',
  })
  async findSavedJobs(@Req() req: AuthenticatedRequest): Promise<SavedJob[]> {
    return this.applicationsService.listSavedJobs(req.user.auth0_user_id);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get an application with its status history',
    description:
      'The application, its CV (or null) and its events (from_status null = added), oldest first.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the application',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The application and its events.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Application not found or unauthorized.',
  })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationDetail> {
    return this.applicationsService.getApplication(req.user.auth0_user_id, id);
  }

  @Post()
  @ApiOperation({
    summary: 'Add a job application',
    description:
      "With cv_id (one of your CVs), the application names that CV and counts in its application_count. With posting_id (a Jobs For You posting), company_name, job_title and application_url default to the posting's, source to jobs-for-you, and your job state for the posting is marked applied; when you already have an application for that posting, it is returned unchanged with 200. Its history starts with one event, from_status null.",
  })
  @ApiBody({ type: CreateApplicationDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'The application has been successfully created.',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Your application for that posting, unchanged.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV or posting not found, or the CV is not yours.',
  })
  async create(
    @Body() dto: CreateApplicationDto,
    @Req() req: AuthenticatedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApplicationWithCv> {
    const { application, created } =
      await this.applicationsService.createApplication(
        req.user.auth0_user_id,
        dto,
      );
    if (!created) {
      res.status(HttpStatus.OK);
    }
    return application;
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update an application',
    description:
      'A new status writes one event and the new stage. cv_id moves the application to another of your CVs; null removes its CV.',
  })
  @ApiParam({
    name: 'id',
    description: 'UUID of the application',
    type: String,
  })
  @ApiBody({ type: UpdateApplicationDto })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'The application has been successfully updated.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Application or CV not found or unauthorized.',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApplicationDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationWithCv> {
    return this.applicationsService.updateApplication(
      req.user.auth0_user_id,
      id,
      dto,
    );
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an application and its history' })
  @ApiParam({
    name: 'id',
    description: 'UUID of the application',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'The application has been successfully deleted.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Application not found or unauthorized.',
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    await this.applicationsService.deleteApplication(
      req.user.auth0_user_id,
      id,
    );
  }
}
