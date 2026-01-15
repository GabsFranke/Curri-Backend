import {
  Controller,
  Post,
  Get,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  ConflictException,
  NotFoundException,
  BadRequestException,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiResponse,
  ApiParam,
  ApiBody,
  ApiBearerAuth,
  ApiQuery,
} from '@nestjs/swagger';
import { WaitlistService } from './waitlist.service';
import { LoggerService } from '../logger/logger.service';
import { CreateWaitlistEntryDto } from './dto/create-waitlist-entry.dto';
import { ApproveWaitlistEntriesDto } from './dto/approve-waitlist-entries.dto';
import { Public } from '../common/decorators/public.decorator';
import { ApiKeyAuth } from '../common/decorators/api-key-auth.decorator';
import { AuthGuard } from '@nestjs/passport';
import { WaitlistStatus } from '@prisma/client';
import { Auth0ManagementService } from '../auth/auth0-management.service';

@ApiTags('Waitlist')
@Controller('waitlist')
export class WaitlistController {
  constructor(
    private readonly waitlistService: WaitlistService,
    private readonly logger: LoggerService,
    private readonly auth0Management: Auth0ManagementService,
  ) {}

  // ==================== PUBLIC ENDPOINTS ====================

  /**
   * Check if waitlist is enabled
   * GET /api/v1/waitlist/enabled
   */
  @Public()
  @Get('enabled')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Check if waitlist is enabled',
    description: 'Returns whether the waitlist feature is currently enabled',
  })
  @ApiResponse({
    status: 200,
    description: 'Waitlist enabled status',
    schema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
      },
    },
  })
  isWaitlistEnabled(): { enabled: boolean } {
    const enabled = this.waitlistService.isWaitlistEnabled();
    this.logger.debug(`Waitlist enabled check: ${enabled}`);
    return { enabled };
  }

  /**
   * Submit to waitlist
   * POST /api/v1/waitlist
   */
  @Public()
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Submit to waitlist',
    description: 'Create a new waitlist entry with email and optional name',
  })
  @ApiBody({ type: CreateWaitlistEntryDto })
  @ApiResponse({
    status: 201,
    description: 'Successfully added to waitlist',
    schema: {
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        message: { type: 'string' },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid email format or missing required fields',
  })
  @ApiResponse({
    status: 409,
    description: 'Email already exists in waitlist',
  })
  async submitToWaitlist(
    @Body() createDto: CreateWaitlistEntryDto,
  ): Promise<{ id: string; message: string }> {
    this.logger.log(
      `Received waitlist submission request for email: ${createDto.email}`,
    );

    try {
      const entry = await this.waitlistService.create(createDto);

      this.logger.log(
        `Successfully processed waitlist submission for email: ${createDto.email}`,
      );

      return {
        id: entry.id,
        message:
          'Successfully added to waitlist. Check your email for confirmation.',
      };
    } catch (error) {
      if (error instanceof ConflictException) {
        this.logger.warn(
          `Duplicate waitlist submission attempt for email: ${createDto.email}`,
        );
        throw error;
      }

      this.logger.error(
        `Error processing waitlist submission for ${createDto.email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Validate invite token
   * GET /api/v1/waitlist/validate/:token
   */
  @Public()
  @Get('validate/:token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Validate invite token',
    description: 'Check if an invite token is valid and has not been used',
  })
  @ApiParam({
    name: 'token',
    description: 'Invite token to validate',
    type: 'string',
  })
  @ApiResponse({
    status: 200,
    description: 'Token validation result',
    schema: {
      type: 'object',
      properties: {
        valid: { type: 'boolean' },
        email: { type: 'string', format: 'email' },
      },
    },
  })
  async validateToken(
    @Param('token') token: string,
  ): Promise<{ valid: boolean; email?: string }> {
    this.logger.log(`Received token validation request`);

    if (!token || token.trim().length === 0) {
      this.logger.warn(`Token validation failed: empty token provided`);
      throw new BadRequestException('Token is required');
    }

    try {
      const result = await this.waitlistService.validateToken(token);

      this.logger.log(
        `Token validation result: ${result.valid ? 'valid' : 'invalid'}`,
      );

      return result;
    } catch (error) {
      this.logger.error(
        `Error validating token: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Activate invite - creates Auth0 user and sends password setup email
   * POST /api/v1/waitlist/activate/:token
   */
  @Public()
  @Post('activate/:token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Activate invite',
    description:
      'Activate an invite token by creating an Auth0 user and sending password setup email',
  })
  @ApiParam({
    name: 'token',
    description: 'Invite token to activate',
    type: 'string',
  })
  @ApiResponse({
    status: 200,
    description: 'Invite successfully activated',
    schema: {
      type: 'object',
      properties: {
        message: { type: 'string' },
        email: { type: 'string', format: 'email' },
        passwordSetupUrl: { type: 'string', format: 'uri' },
      },
    },
  })
  @ApiResponse({
    status: 404,
    description: 'Invalid or expired token',
  })
  @ApiResponse({
    status: 409,
    description: 'Token has already been used',
  })
  async activateInvite(
    @Param('token') token: string,
  ): Promise<{ message: string; email: string; passwordSetupUrl: string }> {
    this.logger.log(`Received invite activation request`);

    if (!token || token.trim().length === 0) {
      this.logger.warn(`Activation failed: empty token provided`);
      throw new BadRequestException('Token is required');
    }

    try {
      const result = await this.waitlistService.activateInvite(
        token,
        this.auth0Management,
      );

      this.logger.log(`Successfully activated invite for ${result.email}`);

      return {
        message:
          'Account created! Check your email for instructions to set your password.',
        email: result.email,
        passwordSetupUrl: result.passwordSetupUrl,
      };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        this.logger.warn(`Activation failed: ${error.message}`);
        throw error;
      }

      this.logger.error(
        `Error activating invite: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Mark token as used (complete signup)
   * POST /api/v1/waitlist/complete/:token
   * Requires API key authentication (called by Auth0 Action)
   */
  @ApiKeyAuth()
  @Post('complete/:token')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Mark token as used',
    description:
      'Mark an invite token as used after successful signup (called by Auth0 Action). Requires API key authentication.',
  })
  @ApiParam({
    name: 'token',
    description: 'Invite token to mark as used',
    type: 'string',
  })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        auth0_user_id: { type: 'string' },
        email: { type: 'string', format: 'email' },
      },
      required: ['auth0_user_id'],
    },
  })
  @ApiResponse({
    status: 200,
    description: 'Token successfully marked as used',
    schema: {
      type: 'object',
      properties: {
        success: { type: 'boolean' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - Invalid or missing API key',
  })
  @ApiResponse({
    status: 404,
    description: 'Invalid or expired token',
  })
  @ApiResponse({
    status: 409,
    description: 'Token has already been used',
  })
  async completeSignup(
    @Param('token') token: string,
    @Body('auth0_user_id') auth0UserId: string,
  ): Promise<{ success: boolean }> {
    this.logger.log(
      `Received signup completion request for Auth0 user: ${auth0UserId}`,
    );

    if (!token || token.trim().length === 0) {
      this.logger.warn(`Signup completion failed: empty token provided`);
      throw new BadRequestException('Token is required');
    }

    if (!auth0UserId || auth0UserId.trim().length === 0) {
      this.logger.warn(
        `Signup completion failed: empty auth0_user_id provided`,
      );
      throw new BadRequestException('auth0_user_id is required');
    }

    try {
      await this.waitlistService.markAsSignedUp(token, auth0UserId);

      this.logger.log(
        `Successfully marked token as used for Auth0 user: ${auth0UserId}`,
      );

      return { success: true };
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException
      ) {
        this.logger.warn(
          `Signup completion failed for Auth0 user ${auth0UserId}: ${error.message}`,
        );
        throw error;
      }

      this.logger.error(
        `Error completing signup for Auth0 user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  // ==================== ADMIN ENDPOINTS ====================

  /**
   * List waitlist entries (admin only)
   * GET /api/v1/waitlist/admin/list
   */
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @Get('admin/list')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'List waitlist entries',
    description:
      'Get a paginated list of waitlist entries with optional status filter (admin only)',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: WaitlistStatus,
    description: 'Filter by status',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: 'Maximum number of entries to return (default: 50)',
  })
  @ApiQuery({
    name: 'offset',
    required: false,
    type: Number,
    description: 'Number of entries to skip (default: 0)',
  })
  @ApiResponse({
    status: 200,
    description: 'List of waitlist entries',
    schema: {
      type: 'object',
      properties: {
        entries: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', format: 'uuid' },
              email: { type: 'string', format: 'email' },
              name: { type: 'string', nullable: true },
              status: {
                type: 'string',
                enum: ['PENDING', 'APPROVED', 'SIGNED_UP', 'REJECTED'],
              },
              invite_token: { type: 'string', nullable: true },
              invited_at: {
                type: 'string',
                format: 'date-time',
                nullable: true,
              },
              signed_up_at: {
                type: 'string',
                format: 'date-time',
                nullable: true,
              },
              auth0_user_id: { type: 'string', nullable: true },
              created_at: { type: 'string', format: 'date-time' },
              updated_at: { type: 'string', format: 'date-time' },
            },
          },
        },
        total: { type: 'number' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - JWT token required',
  })
  async listEntries(
    @Query('status') status?: WaitlistStatus,
    @Query('limit') limit?: number,
    @Query('offset') offset?: number,
  ) {
    this.logger.log(
      `Admin list request - status: ${status || 'all'}, limit: ${limit || 50}, offset: ${offset || 0}`,
    );

    try {
      const result = await this.waitlistService.list(
        status,
        limit ? Number(limit) : 50,
        offset ? Number(offset) : 0,
      );

      this.logger.log(
        `Successfully retrieved ${result.entries.length} entries (total: ${result.total})`,
      );

      return result;
    } catch (error) {
      this.logger.error(
        `Error listing waitlist entries: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Approve waitlist entries (admin only)
   * POST /api/v1/waitlist/admin/approve
   */
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @Post('admin/approve')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Approve waitlist entries',
    description:
      'Approve one or more waitlist entries and send invitation emails (admin only)',
  })
  @ApiBody({ type: ApproveWaitlistEntriesDto })
  @ApiResponse({
    status: 200,
    description: 'Approval results',
    schema: {
      type: 'object',
      properties: {
        approved: { type: 'number' },
        invited: { type: 'number' },
        errors: { type: 'array', items: { type: 'string' } },
      },
    },
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid request - must provide ids, emails, or first parameter',
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - JWT token required',
  })
  async approveEntries(
    @Body() approveDto: ApproveWaitlistEntriesDto,
  ): Promise<{ approved: number; invited: number; errors: string[] }> {
    this.logger.log(
      `Admin approve request - ids: ${approveDto.ids?.length || 0}, emails: ${approveDto.emails?.length || 0}, first: ${approveDto.first || 0}`,
    );

    // Validate that at least one parameter is provided
    if (!approveDto.ids && !approveDto.emails && !approveDto.first) {
      this.logger.warn(
        `Approve request failed: no ids, emails, or first parameter provided`,
      );
      throw new BadRequestException(
        'Must provide at least one of: ids, emails, or first',
      );
    }

    try {
      const result = await this.waitlistService.approve(
        approveDto.ids,
        approveDto.emails,
        approveDto.first,
      );

      this.logger.log(
        `Approval complete - approved: ${result.approved}, errors: ${result.errors.length}`,
      );

      return {
        approved: result.approved,
        invited: result.approved, // Same as approved since we send emails immediately
        errors: result.errors,
      };
    } catch (error) {
      this.logger.error(
        `Error approving waitlist entries: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get waitlist statistics (admin only)
   * GET /api/v1/waitlist/admin/stats
   */
  @UseGuards(AuthGuard('jwt'))
  @ApiBearerAuth()
  @Get('admin/stats')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Get waitlist statistics',
    description: 'Get counts of waitlist entries by status (admin only)',
  })
  @ApiResponse({
    status: 200,
    description: 'Waitlist statistics',
    schema: {
      type: 'object',
      properties: {
        pending: { type: 'number' },
        approved: { type: 'number' },
        signed_up: { type: 'number' },
        total: { type: 'number' },
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: 'Unauthorized - JWT token required',
  })
  async getStats() {
    this.logger.log(`Admin stats request`);

    try {
      const stats = await this.waitlistService.getStats();

      this.logger.log(`Successfully retrieved waitlist stats`);

      return stats;
    } catch (error) {
      this.logger.error(
        `Error getting waitlist stats: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
