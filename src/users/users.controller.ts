import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  UseGuards,
  Query,
  HttpCode,
  HttpStatus,
  Request,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  ApiTags,
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiQuery,
} from '@nestjs/swagger';
import { UsersService } from './users.service';
import { UpdatePreferencesDto } from './dto/update-preferences.dto';
import {
  CreateTutorialEventDto,
  TutorialEventType,
} from './dto/tutorial-event.dto';
import { LoggerService } from '../logger/logger.service';

interface AuthenticatedRequest {
  user: {
    auth0_user_id: string;
  };
}

@ApiTags('Users')
@ApiBearerAuth()
@Controller('users/me')
@UseGuards(AuthGuard('jwt'))
export class UsersController {
  constructor(
    private readonly usersService: UsersService,
    private readonly logger: LoggerService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Get current user information' })
  @ApiResponse({
    status: 200,
    description: 'Returns the current user information with credit balance',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getCurrentUser(@Request() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.debug(`Getting user info for Auth0 ID: ${auth0UserId}`);

    const user = await this.usersService.getCurrentUserWithBalance(auth0UserId);
    return user;
  }

  @Patch('preferences')
  @ApiOperation({ summary: 'Update user preferences' })
  @ApiResponse({
    status: 200,
    description: 'Preferences updated successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid preferences data' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async updatePreferences(
    @Request() req: AuthenticatedRequest,
    @Body() updatePreferencesDto: UpdatePreferencesDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.debug(`Updating preferences for Auth0 ID: ${auth0UserId}`);

    const updatedUser = await this.usersService.updatePreferences(
      auth0UserId,
      updatePreferencesDto,
    );

    return updatedUser;
  }

  @Post('tutorial-events')
  @ApiOperation({ summary: 'Track a tutorial event' })
  @ApiResponse({
    status: 201,
    description: 'Tutorial event tracked successfully',
  })
  @ApiResponse({ status: 400, description: 'Invalid event data' })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async trackTutorialEvent(
    @Request() req: AuthenticatedRequest,
    @Body() createTutorialEventDto: CreateTutorialEventDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.debug(`Tracking tutorial event for Auth0 ID: ${auth0UserId}`);

    const event = await this.usersService.createTutorialEvent(
      auth0UserId,
      createTutorialEventDto,
    );

    return event;
  }

  @Get('tutorial-events')
  @ApiOperation({ summary: 'Get tutorial events for current user' })
  @ApiQuery({
    name: 'eventType',
    required: false,
    enum: TutorialEventType,
    description: 'Filter by event type',
  })
  @ApiResponse({
    status: 200,
    description: 'Returns tutorial events',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getTutorialEvents(
    @Request() req: AuthenticatedRequest,
    @Query('eventType') eventType?: TutorialEventType,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.debug(`Getting tutorial events for Auth0 ID: ${auth0UserId}`);

    const events = await this.usersService.getTutorialEvents(
      auth0UserId,
      eventType,
    );

    return events;
  }

  @Post('accept-consent')
  @ApiOperation({ summary: 'Record user consent to Terms and Privacy Policy' })
  @ApiResponse({
    status: 200,
    description: 'Consent recorded successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async acceptConsent(@Request() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Recording consent for Auth0 ID: ${auth0UserId}`);

    await this.usersService.recordConsent(auth0UserId);

    // No `success` key: the global ResultInterceptor would unwrap it to nothing
    return { message: 'Consent recorded successfully' };
  }

  @Get('consent-status')
  @ApiOperation({ summary: 'Check if user has accepted consent' })
  @ApiResponse({
    status: 200,
    description: 'Returns consent status',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async getConsentStatus(@Request() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;

    const hasAcceptedConsent =
      await this.usersService.hasAcceptedConsent(auth0UserId);

    return { hasAcceptedConsent };
  }

  @Get('export-data')
  @ApiOperation({ summary: 'Export all user data (GDPR compliance)' })
  @ApiResponse({
    status: 200,
    description: 'Returns all user data as JSON',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async exportData(@Request() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Exporting data for Auth0 ID: ${auth0UserId}`);

    const data = await this.usersService.exportUserData(auth0UserId);

    return data;
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete user account permanently (GDPR compliance)',
  })
  @ApiResponse({
    status: 204,
    description: 'Account deleted successfully',
  })
  @ApiResponse({ status: 401, description: 'Unauthorized' })
  async deleteAccount(@Request() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Deleting account for Auth0 ID: ${auth0UserId}`);

    await this.usersService.deleteUser(auth0UserId);
  }
}
