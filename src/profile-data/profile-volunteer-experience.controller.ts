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
import { ProfileVolunteerExperienceService } from './profile-volunteer-experience.service';
import {
  CreateVolunteerExperienceItemDto,
  VolunteerExperienceItemDto,
  UpdateVolunteerExperienceItemDto,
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

@ApiTags('User Profile - Volunteer Experience')
@ApiBearerAuth()
@Controller('users/me/profile/volunteer-experience')
@UseGuards(AuthGuard('jwt'))
export class ProfileVolunteerExperienceController {
  constructor(
    private readonly profileVolunteerExperienceService: ProfileVolunteerExperienceService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/volunteer');
  }

  @Post()
  @ApiOperation({
    summary: "Add a new volunteer experience item to the user's profile",
  })
  @ApiBody({ type: CreateVolunteerExperienceItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created volunteer experience item.',
    type: VolunteerExperienceItemDto,
  })
  async addVolunteerExperienceItem(
    @Body() createDto: CreateVolunteerExperienceItemDto,
    @Req() req: Request,
  ): Promise<VolunteerExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/volunteer-experience called by user ${auth0UserId}`,
    );
    return this.profileVolunteerExperienceService.addVolunteerExperienceItem(
      auth0UserId,
      createDto,
    );
  }

  @Get()
  @ApiOperation({
    summary: 'Get all volunteer experience items for the user',
  })
  @ApiResponse({
    status: 200,
    description: 'A list of volunteer experience items.',
    type: [VolunteerExperienceItemDto],
  })
  async getVolunteerExperienceItems(
    @Req() req: Request,
  ): Promise<VolunteerExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/volunteer-experience called by user ${auth0UserId}`,
    );
    return this.profileVolunteerExperienceService.getVolunteerExperienceItems(
      auth0UserId,
    );
  }

  @Get(':itemId')
  @ApiOperation({
    summary: 'Get a specific volunteer experience item by ID',
  })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the volunteer experience item.',
  })
  @ApiResponse({
    status: 200,
    description: 'The volunteer experience item.',
    type: VolunteerExperienceItemDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Volunteer experience item not found.',
  })
  async getVolunteerExperienceItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<VolunteerExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/volunteer-experience/${itemId} called by user ${auth0UserId}`,
    );
    const volunteerExperienceItem =
      await this.profileVolunteerExperienceService.getVolunteerExperienceItem(
        auth0UserId,
        itemId,
      );
    if (!volunteerExperienceItem) {
      this.logger.warn(
        `Volunteer experience item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(
        `Volunteer experience item with ID ${itemId} not found`,
      );
    }
    return volunteerExperienceItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing volunteer experience item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the volunteer experience item to update.',
  })
  @ApiBody({ type: UpdateVolunteerExperienceItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated volunteer experience item.',
    type: VolunteerExperienceItemDto,
  })
  @ApiResponse({
    status: 404,
    description: 'Volunteer experience item not found.',
  })
  async updateVolunteerExperienceItem(
    @Param('itemId') itemId: string,
    @Body() updateDto: UpdateVolunteerExperienceItemDto,
    @Req() req: Request,
  ): Promise<VolunteerExperienceItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/volunteer-experience/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileVolunteerExperienceService.updateVolunteerExperienceItem(
      auth0UserId,
      itemId,
      updateDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a volunteer experience item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the volunteer experience item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Volunteer experience item successfully deleted.',
  })
  @ApiResponse({
    status: 404,
    description: 'Volunteer experience item not found.',
  })
  async deleteVolunteerExperienceItem(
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
      `DELETE /users/me/profile/volunteer-experience/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileVolunteerExperienceService.deleteVolunteerExperienceItem(
      auth0UserId,
      itemId,
    );
  }
}
