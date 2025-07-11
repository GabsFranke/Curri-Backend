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
import { ProfileExperienceService } from './profile-experience.service';
import {
  CreateExperienceItemDto,
  ExperienceItemDto,
  UpdateExperienceItemDto,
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

@ApiTags('User Profile - Experience')
@ApiBearerAuth()
@Controller('users/me/profile/experience') // Specific route for experience
@UseGuards(AuthGuard('jwt'))
export class ProfileExperienceController {
  constructor(
    private readonly profileExperienceService: ProfileExperienceService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/experience');
  }

  @Post()
  @ApiOperation({ summary: "Add a new experience item to the user's profile" })
  @ApiBody({ type: CreateExperienceItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created experience item.',
    type: ExperienceItemDto,
  })
  async addExperienceItem(
    @Body() createExperienceDto: CreateExperienceItemDto,
    @Req() req: Request,
  ): Promise<ExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/experience called by user ${auth0UserId}`,
    );
    return this.profileExperienceService.addExperienceItem(
      auth0UserId,
      createExperienceDto,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all experience items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of experience items.',
    type: [ExperienceItemDto],
  })
  async getExperienceItems(@Req() req: Request): Promise<ExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/experience called by user ${auth0UserId}`,
    );
    return this.profileExperienceService.getExperienceItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific experience item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the experience item.' })
  @ApiResponse({
    status: 200,
    description: 'The experience item.',
    type: ExperienceItemDto,
  })
  @ApiResponse({ status: 404, description: 'Experience item not found.' })
  async getExperienceItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<ExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/experience/${itemId} called by user ${auth0UserId}`,
    );
    const experienceItem =
      await this.profileExperienceService.getExperienceItem(
        auth0UserId,
        itemId,
      );
    if (!experienceItem) {
      this.logger.warn(
        `Experience item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(
        `Experience item with ID ${itemId} not found`,
      );
    }
    return experienceItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing experience item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the experience item to update.',
  })
  @ApiBody({ type: UpdateExperienceItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated experience item.',
    type: ExperienceItemDto,
  })
  @ApiResponse({ status: 404, description: 'Experience item not found.' })
  async updateExperienceItem(
    @Param('itemId') itemId: string,
    @Body() updateExperienceDto: UpdateExperienceItemDto,
    @Req() req: Request,
  ): Promise<ExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/experience/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileExperienceService.updateExperienceItem(
      auth0UserId,
      itemId,
      updateExperienceDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an experience item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the experience item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Experience item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Experience item not found.' })
  async deleteExperienceItem(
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
      `DELETE /users/me/profile/experience/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileExperienceService.deleteExperienceItem(
      auth0UserId,
      itemId,
    );
  }
}
