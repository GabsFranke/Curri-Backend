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
import { ProfileSkillService } from './profile-skill.service';
import { CreateSkillItemDto, SkillItemDto, UpdateSkillItemDto } from './dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';
import { LoggerService } from 'src/logger/logger.service';

@ApiTags('User Profile - Skills')
@ApiBearerAuth()
@Controller('users/me/profile/skills')
@UseGuards(AuthGuard('jwt'))
export class ProfileSkillController {
  constructor(
    private readonly profileSkillService: ProfileSkillService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data/skill');
  }

  @Post()
  @ApiOperation({ summary: "Add a new skill item to the user's profile" })
  @ApiBody({ type: CreateSkillItemDto })
  @ApiResponse({
    status: 201,
    description: 'The newly created skill item.',
    type: SkillItemDto,
  })
  async addSkillItem(
    @Body() createSkillDto: CreateSkillItemDto,
    @Req() req: Request,
  ): Promise<SkillItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/skills called by user ${auth0UserId}`,
    );
    return this.profileSkillService.addSkillItem(auth0UserId, createSkillDto);
  }

  @Get()
  @ApiOperation({ summary: 'Get all skill items for the user' })
  @ApiResponse({
    status: 200,
    description: 'A list of skill items.',
    type: [SkillItemDto],
  })
  async getSkillItems(@Req() req: Request): Promise<SkillItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/skills called by user ${auth0UserId}`,
    );
    return this.profileSkillService.getSkillItems(auth0UserId);
  }

  @Get(':itemId')
  @ApiOperation({ summary: 'Get a specific skill item by ID' })
  @ApiParam({ name: 'itemId', description: 'The ID of the skill item.' })
  @ApiResponse({
    status: 200,
    description: 'The skill item.',
    type: SkillItemDto,
  })
  @ApiResponse({ status: 404, description: 'Skill item not found.' })
  async getSkillItem(
    @Param('itemId') itemId: string,
    @Req() req: Request,
  ): Promise<SkillItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/skills/${itemId} called by user ${auth0UserId}`,
    );
    const skillItem = await this.profileSkillService.getSkillItem(
      auth0UserId,
      itemId,
    );
    if (!skillItem) {
      this.logger.warn(
        `Skill item with ID ${itemId} not found for user ${auth0UserId}`,
      );
      throw new NotFoundException(`Skill item with ID ${itemId} not found`);
    }
    return skillItem;
  }

  @Put(':itemId')
  @ApiOperation({ summary: 'Update an existing skill item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the skill item to update.',
  })
  @ApiBody({ type: UpdateSkillItemDto })
  @ApiResponse({
    status: 200,
    description: 'The updated skill item.',
    type: SkillItemDto,
  })
  @ApiResponse({ status: 404, description: 'Skill item not found.' })
  async updateSkillItem(
    @Param('itemId') itemId: string,
    @Body() updateSkillDto: UpdateSkillItemDto,
    @Req() req: Request,
  ): Promise<SkillItemDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PUT /users/me/profile/skills/${itemId} called by user ${auth0UserId}`,
    );
    return this.profileSkillService.updateSkillItem(
      auth0UserId,
      itemId,
      updateSkillDto,
    );
  }

  @Delete(':itemId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Delete a skill item' })
  @ApiParam({
    name: 'itemId',
    description: 'The ID of the skill item to delete.',
  })
  @ApiResponse({
    status: 204,
    description: 'Skill item successfully deleted.',
  })
  @ApiResponse({ status: 404, description: 'Skill item not found.' })
  async deleteSkillItem(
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
      `DELETE /users/me/profile/skills/${itemId} called by user ${auth0UserId}`,
    );
    await this.profileSkillService.deleteSkillItem(auth0UserId, itemId);
  }
}
