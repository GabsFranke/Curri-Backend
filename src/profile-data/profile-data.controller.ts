import { Request } from 'express';
import { AppUser } from '@prisma/client';
import {
  Controller,
  Get,
  Param,
  Req,
  UseGuards,
  Post,
  Patch,
  Body,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProfileDataService } from './profile-data.service';
import {
  UpdateAboutMeDto,
  UserProfileResponseDto,
  AgentResponseDto,
  UpdateSkillsSummaryDto,
} from './dto';
import {
  ApiTags,
  ApiOperation,
  ApiBearerAuth,
  ApiParam,
  ApiBody,
  ApiResponse,
} from '@nestjs/swagger';

@ApiTags('User Profile')
@ApiBearerAuth()
@Controller('users/me/profile')
@UseGuards(AuthGuard('jwt'))
export class ProfileDataController {
  private readonly logger = new Logger(ProfileDataController.name);

  constructor(private readonly profileDataService: ProfileDataService) {}

  @Get()
  @ApiOperation({ summary: 'Get the full user profile' })
  @ApiResponse({
    status: 200,
    description: 'The full user profile.',
    type: UserProfileResponseDto,
  })
  async getFullUserProfile(
    @Req() req: Request,
  ): Promise<UserProfileResponseDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(`GET /users/me/profile called by user ${auth0UserId}`);
    return this.profileDataService.getFullUserProfile(auth0UserId);
  }

  @Patch(':sectionName')
  @ApiOperation({ summary: "Update a specific section of the user's profile" })
  @ApiParam({
    name: 'sectionName',
    description:
      "The name of the profile section to update (e.g., 'aboutMe', 'skillsSummary')",
    example: 'aboutMe',
  })
  @ApiBody({
    schema: {
      oneOf: [
        { $ref: '#/components/schemas/UpdateAboutMeDto' },
        { $ref: '#/components/schemas/UpdateSkillsSummaryDto' },
      ],
    },
  })
  @ApiResponse({ status: 200, description: 'The updated profile section.' })
  async updateProfileSection(
    @Param('sectionName') sectionName: string,
    @Body() data: UpdateAboutMeDto | UpdateSkillsSummaryDto,
    @Req() req: Request,
  ): Promise<any> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/${sectionName} called by user ${auth0UserId}`,
    );
    return this.profileDataService.updateProfileSection(
      auth0UserId,
      sectionName,
      data,
    );
  }

  // --- AI Sync Suggestions Endpoint ---

  @Post(':sectionName/sync-suggestions')
  @ApiOperation({
    summary: 'Get AI-powered suggestions for a specific profile section',
  })
  @ApiParam({
    name: 'sectionName',
    description:
      "The name of the profile section for which to get suggestions (e.g., 'aboutMe', 'experience')",
    example: 'aboutMe',
  })
  @ApiResponse({
    status: 200,
    description: 'AI-powered suggestions for the profile section.',
    type: AgentResponseDto,
  })
  @ApiResponse({ status: 400, description: 'Invalid section name.' })
  @ApiResponse({ status: 404, description: 'Profile section not found.' })
  async getAiSyncSuggestions(
    @Param('sectionName') sectionName: string,
    @Req() req: Request,
  ): Promise<AgentResponseDto> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/${sectionName}/sync-suggestions called by user ${auth0UserId}`,
    );
    return this.profileDataService.getAiSyncSuggestions(
      auth0UserId,
      sectionName,
    );
  }

  // Removed old placeholder /:sectionName/latest as it's covered by getFullUserProfile or specific section GETs
  // Removed old generic CRUD placeholders for /:sectionName as they are replaced by specific implementations
}
