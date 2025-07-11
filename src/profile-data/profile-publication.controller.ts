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
import { ProfilePublicationService } from './profile-publication.service';
import {
  CreatePublicationItemDto,
  PublicationItemDto,
  UpdatePublicationItemDto,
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

@ApiTags('User Profile - Publications')
@ApiBearerAuth()
@Controller('users/me/profile/publications')
@UseGuards(AuthGuard('jwt'))
export class ProfilePublicationController {
  constructor(
    private readonly profilePublicationService: ProfilePublicationService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/publication');
  }

  @Post()
  @ApiOperation({ summary: "Add a new publication item to the user's profile" })
  @ApiBody({ type: CreatePublicationItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created publication item.',
    type: PublicationItemDto,
  })
  async addPublicationItem(
    @Body() createPublicationDto: CreatePublicationItemDto,
    @Req() req: Request,
  ): Promise<PublicationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/publications called by user ${auth0UserId}`,
    );
    return this.profilePublicationService.addPublicationItem(
      auth0UserId,
      createPublicationDto,
    );
  }

  @Get()
  @ApiOperation({ summary: 'Get all publication items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of publication items.',
    type: [PublicationItemDto],
  })
  async getPublicationItems(
    @Req() req: Request,
  ): Promise<PublicationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/publications called by user ${auth0UserId}`,
    );
    return this.profilePublicationService.getPublicationItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific publication item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the publication item.' })
  @ApiResponse({
    status: 200,
    description: 'The publication item.',
    type: PublicationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Publication item not found.' })
  async getPublicationItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<PublicationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/publications/${itemId} called by user ${auth0UserId}`,
    );
    const publicationItem =
      await this.profilePublicationService.getPublicationItem(
        auth0UserId,
        itemId,
      );
    if (!publicationItem) {
      this.logger.warn(
        `Publication item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(
        `Publication item with ID ${itemId} not found`,
      );
    }
    return publicationItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing publication item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the publication item to update.',
  })
  @ApiBody({ type: UpdatePublicationItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated publication item.',
    type: PublicationItemDto,
  })
  @ApiResponse({ status: 404, description: 'Publication item not found.' })
  async updatePublicationItem(
    @Param('itemId') itemId: string,
    @Body() updatePublicationDto: UpdatePublicationItemDto,
    @Req() req: Request,
  ): Promise<PublicationItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/publications/${itemId} called by user ${auth0UserId}`,
    );
    return this.profilePublicationService.updatePublicationItem(
      auth0UserId,
      itemId,
      updatePublicationDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a publication item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the publication item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Publication item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Publication item not found.' })
  async deletePublicationItem(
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
      `DELETE /users/me/profile/publications/${itemId} called by user ${auth0UserId}`,
    );
    await this.profilePublicationService.deletePublicationItem(
      auth0UserId,
      itemId,
    );
  }
}
