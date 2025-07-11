import { Request } from 'express';
import { AppUser } from '@prisma/client';
import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards,
  Post,
  Put,
  Delete,
  Body,
  HttpCode,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProfileProjectService } from './profile-project.service';
import {
  CreateProjectItemDto,
  ProjectItemDto,
  UpdateProjectItemDto,
} from './dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('User Profile - Projects')
@ApiBearerAuth()
@Controller('users/me/profile/projects')
@UseGuards(AuthGuard('jwt'))
export class ProfileProjectController {
  constructor(
    private readonly profileProjectService: ProfileProjectService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/project');
  }

  @Post()
  @ApiOperation({ summary: "Add a new project item to the user's profile" })
  @ApiBody({ type: CreateProjectItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created project item.',
    type: ProjectItemDto,
  })
  async addProjectItem(
    @Body() createProjectDto: CreateProjectItemDto,
    @Req() req: Request,
  ): Promise<ProjectItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/projects called by user ${auth0UserId}`,
    );
    return this.profileProjectService.addProjectItem(
      auth0UserId,
      createProjectDto,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all project items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of project items.',
    type: [ProjectItemDto],
  })
  async getProjectItems(@Req() req: Request): Promise<ProjectItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/projects called by user ${auth0UserId}`,
    );
    return this.profileProjectService.getProjectItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific project item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the project item.' })
  @ApiResponse({
    status: 200,
    description: 'The project item.',
    type: ProjectItemDto,
  })
  @ApiResponse({ status: 404, description: 'Project item not found.' })
  async getProjectItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<ProjectItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/projects/${itemId} called by user ${auth0UserId}`,
    );
    const projectItem = await this.profileProjectService.getProjectItem(
      auth0UserId,
      itemId,
    );
    if (!projectItem) {
      this.logger.warn(
        `Project item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(`Project item with ID ${itemId} not found`);
    }
    return projectItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing project item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the project item to update.',
  })
  @ApiBody({ type: UpdateProjectItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated project item.',
    type: ProjectItemDto,
  })
  @ApiResponse({ status: 404, description: 'Project item not found.' })
  async updateProjectItem(
    @Param('itemId') itemId: string,
    @Body() updateProjectDto: UpdateProjectItemDto,
    @Req() req: Request,
  ): Promise<ProjectItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/projects/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileProjectService.updateProjectItem(
      auth0UserId,
      itemId,
      updateProjectDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a project item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the project item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Project item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Project item not found.' })
  async deleteProjectItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<void> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `DELETE /users/me/profile/projects/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileProjectService.deleteProjectItem(auth0UserId, itemId);
  }
}
