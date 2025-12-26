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
  UnauthorizedException,
  Delete,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ProfileDataService } from './profile-data.service';
import {
  UpdateAboutMeDto,
  UserProfileResponseDto,
  AgentResponseDto,
  UpdateSkillsSummaryDto,
  BulkUpdateExperienceDto,
  ExperienceItemDto,
  BulkUpdateEducationDto,
  EducationItemDto,
  BulkUpdateSkillsDto,
  SkillItemDto,
  BulkUpdateCertificationsDto,
  CertificationItemDto,
  BulkUpdateProjectsDto,
  ProjectItemDto,
  BulkUpdatePublicationsDto,
  PublicationItemDto,
  BulkUpdateAwardsDto,
  AwardItemDto,
  BulkUpdateVolunteerExperienceDto,
  VolunteerExperienceItemDto,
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

@ApiTags('User Profile')
@ApiBearerAuth()
@Controller('users/me/profile')
@UseGuards(AuthGuard('jwt'))
export class ProfileDataController {
  constructor(
    private readonly profileDataService: ProfileDataService,
    private readonly logger: LoggerService,
  ) {
    this.logger.setPath('profile-data');
  }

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

  @Get('sections')
  @ApiOperation({ summary: 'Get a summary of profile sections' })
  @ApiResponse({
    status: 200,
    description: 'List of profile sections with basic info.',
    schema: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          sectionType: { type: 'string' },
        },
      },
    },
  })
  async getProfileSections(
    @Req() req: Request,
  ): Promise<Array<{ id: string; sectionType: string }>> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `GET /users/me/profile/sections called by user ${auth0UserId}`,
    );
    return this.profileDataService.getProfileSections(auth0UserId);
  }

  @Patch('experience')
  @ApiOperation({ summary: "Bulk update the user's work experience" })
  @ApiBody({ type: BulkUpdateExperienceDto })
  @ApiResponse({
    status: 200,
    description: 'The updated experience section.',
    type: [ExperienceItemDto],
  })
  async bulkUpdateExperience(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateExperienceDto,
  ): Promise<ExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/experience called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateExperience(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Patch('education')
  @ApiOperation({ summary: "Bulk update the user's education" })
  @ApiBody({ type: BulkUpdateEducationDto })
  @ApiResponse({
    status: 200,
    description: 'The updated education section.',
    type: [EducationItemDto],
  })
  async bulkUpdateEducation(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateEducationDto,
  ): Promise<EducationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/education called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateEducation(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Patch('skills')
  @ApiOperation({ summary: "Bulk update the user's skills" })
  @ApiBody({ type: BulkUpdateSkillsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated skills section.',
    type: [SkillItemDto],
  })
  async bulkUpdateSkills(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateSkillsDto,
  ): Promise<SkillItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/skills called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateSkills(auth0UserId, bulkUpdateDto);
  }

  @Patch('certifications')
  @ApiOperation({ summary: "Bulk update the user's certifications" })
  @ApiBody({ type: BulkUpdateCertificationsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated certifications section.',
    type: [CertificationItemDto],
  })
  async bulkUpdateCertifications(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateCertificationsDto,
  ): Promise<CertificationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/certifications called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateCertifications(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Patch('projects')
  @ApiOperation({ summary: "Bulk update the user's projects" })
  @ApiBody({ type: BulkUpdateProjectsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated projects section.',
    type: [ProjectItemDto],
  })
  async bulkUpdateProjects(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateProjectsDto,
  ): Promise<ProjectItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/projects called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateProjects(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Patch('publications')
  @ApiOperation({ summary: "Bulk update the user's publications" })
  @ApiBody({ type: BulkUpdatePublicationsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated publications section.',
    type: [PublicationItemDto],
  })
  async bulkUpdatePublications(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdatePublicationsDto,
  ): Promise<PublicationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/publications called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdatePublications(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Patch('awards')
  @ApiOperation({ summary: "Bulk update the user's awards" })
  @ApiBody({ type: BulkUpdateAwardsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated awards section.',
    type: [AwardItemDto],
  })
  async bulkUpdateAwards(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateAwardsDto,
  ): Promise<AwardItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/awards called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateAwards(auth0UserId, bulkUpdateDto);
  }

  @Patch('volunteer-experience')
  @ApiOperation({ summary: "Bulk update the user's volunteer experience" })
  @ApiBody({ type: BulkUpdateVolunteerExperienceDto })
  @ApiResponse({
    status: 200,
    description: 'The updated volunteer experience section.',
    type: [VolunteerExperienceItemDto],
  })
  async bulkUpdateVolunteerExperience(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateVolunteerExperienceDto,
  ): Promise<VolunteerExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `PATCH /users/me/profile/volunteer-experience called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateVolunteerExperience(
      auth0UserId,
      bulkUpdateDto,
    );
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
  ): Promise<UpdateAboutMeDto | UpdateSkillsSummaryDto> {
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

  @Delete(':sectionName')
  @ApiOperation({ summary: "Delete a specific section of the user's profile" })
  @ApiParam({
    name: 'sectionName',
    description:
      "The name of the profile section to delete (e.g., 'aboutMe', 'skillsSummary')",
    example: 'aboutMe',
  })
  @ApiResponse({
    status: 200,
    description: 'The profile section was deleted successfully.',
  })
  @ApiResponse({ status: 404, description: 'Profile section not found.' })
  async deleteProfileSection(
    @Param('sectionName') sectionName: string,
    @Req() req: Request,
  ): Promise<{ message: string }> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `DELETE /users/me/profile/${sectionName} called by user ${auth0UserId}`,
    );
    return this.profileDataService.deleteProfileSection(
      auth0UserId,
      sectionName,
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

  // --- Batch Endpoints ---

  @Post('experience/batch')
  @ApiOperation({ summary: "Batch upsert the user's work experience" })
  @ApiBody({ type: BulkUpdateExperienceDto })
  @ApiResponse({
    status: 200,
    description: 'The updated experience section.',
    type: [ExperienceItemDto],
  })
  async batchUpdateExperience(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateExperienceDto,
  ): Promise<ExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/experience/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateExperience(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Post('education/batch')
  @ApiOperation({ summary: "Batch upsert the user's education" })
  @ApiBody({ type: BulkUpdateEducationDto })
  @ApiResponse({
    status: 200,
    description: 'The updated education section.',
    type: [EducationItemDto],
  })
  async batchUpdateEducation(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateEducationDto,
  ): Promise<EducationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/education/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateEducation(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Post('skills/batch')
  @ApiOperation({ summary: "Batch upsert the user's skills" })
  @ApiBody({ type: BulkUpdateSkillsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated skills section.',
    type: [SkillItemDto],
  })
  async batchUpdateSkills(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateSkillsDto,
  ): Promise<SkillItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/skills/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateSkills(auth0UserId, bulkUpdateDto);
  }

  @Post('certifications/batch')
  @ApiOperation({ summary: "Batch upsert the user's certifications" })
  @ApiBody({ type: BulkUpdateCertificationsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated certifications section.',
    type: [CertificationItemDto],
  })
  async batchUpdateCertifications(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateCertificationsDto,
  ): Promise<CertificationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/certifications/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateCertifications(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Post('projects/batch')
  @ApiOperation({ summary: "Batch upsert the user's projects" })
  @ApiBody({ type: BulkUpdateProjectsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated projects section.',
    type: [ProjectItemDto],
  })
  async batchUpdateProjects(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateProjectsDto,
  ): Promise<ProjectItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/projects/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateProjects(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Post('publications/batch')
  @ApiOperation({ summary: "Batch upsert the user's publications" })
  @ApiBody({ type: BulkUpdatePublicationsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated publications section.',
    type: [PublicationItemDto],
  })
  async batchUpdatePublications(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdatePublicationsDto,
  ): Promise<PublicationItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/publications/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdatePublications(
      auth0UserId,
      bulkUpdateDto,
    );
  }

  @Post('awards/batch')
  @ApiOperation({ summary: "Batch upsert the user's awards" })
  @ApiBody({ type: BulkUpdateAwardsDto })
  @ApiResponse({
    status: 200,
    description: 'The updated awards section.',
    type: [AwardItemDto],
  })
  async batchUpdateAwards(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateAwardsDto,
  ): Promise<AwardItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/awards/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateAwards(auth0UserId, bulkUpdateDto);
  }

  @Post('volunteer-experience/batch')
  @ApiOperation({ summary: "Batch upsert the user's volunteer experience" })
  @ApiBody({ type: BulkUpdateVolunteerExperienceDto })
  @ApiResponse({
    status: 200,
    description: 'The updated volunteer experience section.',
    type: [VolunteerExperienceItemDto],
  })
  async batchUpdateVolunteerExperience(
    @Req() req: Request,
    @Body() bulkUpdateDto: BulkUpdateVolunteerExperienceDto,
  ): Promise<VolunteerExperienceItemDto[]> {
    const auth0UserId = (req.user as AppUser)?.auth0_user_id;
    if (!auth0UserId) {
      throw new UnauthorizedException(
        'User not authenticated or auth0_user_id not found.',
      );
    }
    this.logger.log(
      `POST /users/me/profile/volunteer-experience/batch called by user ${auth0UserId}`,
    );
    return this.profileDataService.bulkUpdateVolunteerExperience(
      auth0UserId,
      bulkUpdateDto,
    );
  }
}
