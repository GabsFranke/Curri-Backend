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
import { CvApplicationService } from './cv-application.service';
import { CreateCvApplicationDto, UpdateCvApplicationDto } from './dto/cv.dto';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';;
import { CvApplication } from '@prisma/client';

@ApiTags('CV Applications')
@Controller('cvs/:cvId/applications')
@UseGuards(AuthGuard('jwt'))
@ApiBearerAuth()
export class CvApplicationController {
  constructor(private readonly cvApplicationService: CvApplicationService) {}

  @Post()
  @ApiOperation({ summary: 'Create a new job application' })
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
  ): Promise<CvApplication> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvApplicationService.createApplication(auth0UserId, cvId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'List all applications for a CV' })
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
  ): Promise<CvApplication[]> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvApplicationService.listApplications(auth0UserId, cvId);
  }

  @Patch(':applicationId')
  @ApiOperation({ summary: 'Update an application' })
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
  ): Promise<CvApplication> {
    const auth0UserId = req.user.auth0_user_id;
    return this.cvApplicationService.updateApplication(
      auth0UserId,
      cvId,
      applicationId,
      dto,
    );
  }

  @Delete(':applicationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an application' })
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
    await this.cvApplicationService.deleteApplication(
      auth0UserId,
      cvId,
      applicationId,
    );
  }
}
