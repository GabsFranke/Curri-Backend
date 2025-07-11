import { AppUser } from '@prisma/client';
import { Request } from 'express';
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
import { ProfileAwardService } from './profile-award.service';
import { CreateAwardItemDto, AwardItemDto, UpdateAwardItemDto } from './dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('User Profile - Awards')
@ApiBearerAuth()
@Controller('users/me/profile/awards')
@UseGuards(AuthGuard('jwt'))
export class ProfileAwardController {
  constructor(
    private readonly profileAwardService: ProfileAwardService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/award');
  }

  @Post()
  @ApiOperation({ summary: "Add a new award item to the user's profile" })
  @ApiBody({ type: CreateAwardItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created award item.',
    type: AwardItemDto,
  })
  async addAwardItem(
    @Body() createAwardDto: CreateAwardItemDto,
    @Req() req: Request,
  ): Promise<AwardItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/awards called by user ${auth0UserId}`,
    );
    return this.profileAwardService.addAwardItem(auth0UserId, createAwardDto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all award items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of award items.',
    type: [AwardItemDto],
  })
  async getAwardItems(@Req() req: Request): Promise<AwardItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/awards called by user ${auth0UserId}`,
    );
    return this.profileAwardService.getAwardItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific award item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the award item.' })
  @ApiResponse({
    status: 200,
    description: 'The award item.',
    type: AwardItemDto,
  })
  @ApiResponse({ status: 404, description: 'Award item not found.' })
  async getAwardItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<AwardItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/awards/${itemId} called by user ${auth0UserId}`,
    );
    const awardItem = await this.profileAwardService.getAwardItem(
      auth0UserId,
      itemId,
    );
    if (!awardItem) {
      this.logger.warn(
        `Award item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(`Award item with ID ${itemId} not found`);
    }
    return awardItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing award item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the award item to update.',
  })
  @ApiBody({ type: UpdateAwardItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated award item.',
    type: AwardItemDto,
  })
  @ApiResponse({ status: 404, description: 'Award item not found.' })
  async updateAwardItem(
    @Param('itemId') itemId: string,
    @Body() updateAwardDto: UpdateAwardItemDto,
    @Req() req: Request,
  ): Promise<AwardItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/awards/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileAwardService.updateAwardItem(
      auth0UserId,
      itemId,
      updateAwardDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete an award item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the award item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Award item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Award item not found.' })
  async deleteAwardItem(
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
      `DELETE /users/me/profile/awards/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileAwardService.deleteAwardItem(auth0UserId, itemId);
  }
}
