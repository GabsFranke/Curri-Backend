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
import { CreateCvApplicationDto, UpdateCvApplicationDto } from './dto/cv.dto';
import type { ApplicationWithCv } from './dto/applications.dto';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';

/**
 * Deprecated per-CV application routes, kept for one release for clients
 * that predate `/applications`. They act only on the given CV's
 * applications (another one is 404) through {@link ApplicationsService}.
 */
@ApiTags('CV Applications')
@Controller('cvs/:cvId/applications')
@UseGuards(AuthGuard('jwt'))
@ApiBearerAuth()
export class CvApplicationController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a new job application (use POST /applications)',
    deprecated: true,
  })
  @ApiParam({
    name: 'cvId',
    description: 'UUID of the CV to add application to',
    type: String,
  })
  @ApiBody({ type: CreateCvApplicationDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'The application has been successfully created.',
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid input data.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found or unauthorized.',
  })
  async create(
    @Param('cvId', ParseUUIDPipe) cvId: string,
    @Body() dto: CreateCvApplicationDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationWithCv> {
    const auth0UserId = req.user.auth0_user_id;
    const { application } = await this.applicationsService.createApplication(
      auth0UserId,
      { ...dto, cv_id: cvId },
    );
    return application;
  }

  @Get()
  @ApiOperation({
    summary: 'List all applications for a CV (use GET /applications)',
    deprecated: true,
  })
  @ApiParam({
    name: 'cvId',
    description: 'UUID of the CV to list applications for',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'List of applications for the CV.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV not found or unauthorized.',
  })
  async findAll(
    @Param('cvId', ParseUUIDPipe) cvId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationWithCv[]> {
    const auth0UserId = req.user.auth0_user_id;
    return this.applicationsService.listApplications(auth0UserId, cvId);
  }

  @Patch(':applicationId')
  @ApiOperation({
    summary: 'Update an application (use PATCH /applications/:id)',
    deprecated: true,
  })
  @ApiParam({
    name: 'cvId',
    description: 'UUID of the CV',
    type: String,
  })
  @ApiParam({
    name: 'applicationId',
    description: 'UUID of the application to update',
    type: String,
  })
  @ApiBody({ type: UpdateCvApplicationDto })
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
    description: 'CV or application not found.',
  })
  async update(
    @Param('cvId', ParseUUIDPipe) cvId: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() dto: UpdateCvApplicationDto,
    @Req() req: AuthenticatedRequest,
  ): Promise<ApplicationWithCv> {
    const auth0UserId = req.user.auth0_user_id;
    return this.applicationsService.updateApplication(
      auth0UserId,
      applicationId,
      dto,
      cvId,
    );
  }

  @Delete(':applicationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an application (use DELETE /applications/:id)',
    deprecated: true,
  })
  @ApiParam({
    name: 'cvId',
    description: 'UUID of the CV',
    type: String,
  })
  @ApiParam({
    name: 'applicationId',
    description: 'UUID of the application to delete',
    type: String,
  })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'The application has been successfully deleted.',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'CV or application not found.',
  })
  async remove(
    @Param('cvId', ParseUUIDPipe) cvId: string,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Req() req: AuthenticatedRequest,
  ): Promise<void> {
    const auth0UserId = req.user.auth0_user_id;
    await this.applicationsService.deleteApplication(
      auth0UserId,
      applicationId,
      cvId,
    );
  }
}
