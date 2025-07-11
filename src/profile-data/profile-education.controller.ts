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
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProfileEducationService } from './profile-education.service';
import {
  CreateEducationItemDto,
  EducationItemDto,
  UpdateEducationItemDto,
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

@ApiTags('User Profile - Education')
@ApiBearerAuth()
@Controller('users/me/profile/education')
@UseGuards(AuthGuard('jwt'))
export class ProfileEducationController {
  constructor(
    private readonly profileEducationService: ProfileEducationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/education');
  }

  @Post()
  @ApiOperation({ summary: "Add a new education item to the user's profile" })
  @ApiBody({ type: CreateEducationItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created education item.',
    type: EducationItemDto,
  })
  async addEducationItem(
    @Body() createEducationDto: CreateEducationItemDto,
    @Req() req: Request,
  ): Promise<EducationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/education called by user ${auth0UserId}`,
    );
    return this.profileEducationService.addEducationItem(
      auth0UserId,
      createEducationDto,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all education items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of education items.',
    type: [EducationItemDto],
  })
  async getEducationItems(@Req() req: Request): Promise<EducationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/education called by user ${auth0UserId}`,
    );
    return this.profileEducationService.getEducationItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific education item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the education item.' })
  @ApiResponse({
    status: 200,
    description: 'The education item.',
    type: EducationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Education item not found.' })
  async getEducationItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<EducationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/education/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileEducationService.getEducationItem(auth0UserId, itemId);
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing education item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the education item to update.',
  })
  @ApiBody({ type: UpdateEducationItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated education item.',
    type: EducationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Education item not found.' })
  async updateEducationItem(
    @Param('itemId') itemId: string,
    @Body() updateEducationDto: UpdateEducationItemDto,
    @Req() req: Request,
  ): Promise<EducationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/education/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileEducationService.updateEducationItem(
      auth0UserId,
      itemId,
      updateEducationDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an education item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the education item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Education item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Education item not found.' })
  async deleteEducationItem(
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
      `DELETE /users/me/profile/education/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileEducationService.deleteEducationItem(auth0UserId, itemId);
  }
}
