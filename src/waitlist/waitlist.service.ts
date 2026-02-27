import {
  Injectable,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { EmailService } from '../email/email.service';
import { Auth0ManagementService } from '../auth/auth0-management.service';
import { BillingService } from '../billing/billing.service';
import { WaitlistEntry, WaitlistStatus, Prisma } from '@prisma/client';
import { CreateWaitlistEntryDto } from './dto/create-waitlist-entry.dto';
import * as crypto from 'crypto';

@Injectable()
export class WaitlistService {
  constructor(
    private prisma: PrismaService,
    private readonly logger: LoggerService,
    private emailService: EmailService,
    private configService: ConfigService,
    private auth0ManagementService: Auth0ManagementService,
    private billingService: BillingService,
  ) {}

  /**
   * Check if waitlist is enabled
   * @returns true if waitlist is enabled, false otherwise
   */
  isWaitlistEnabled(): boolean {
    const enabled = this.configService.get<string>('WAITLIST_ENABLED', 'true');
    // Treat empty/whitespace strings as default (true)
    const trimmed = enabled.trim();
    if (trimmed === '') {
      return true;
    }
    return trimmed.toLowerCase() !== 'false';
  }

  /**
   * Create a new waitlist entry
   * @param createDto - Data for creating the waitlist entry
   * @returns The created WaitlistEntry
   * @throws ConflictException if email already exists
   */
  async create(createDto: CreateWaitlistEntryDto): Promise<WaitlistEntry> {
    this.logger.debug(
      `Attempting to create waitlist entry for email: ${createDto.email}`,
    );

    try {
      const entry = await this.prisma.waitlistEntry.create({
        data: {
          email: createDto.email,
          name: createDto.name,
          status: WaitlistStatus.PENDING,
          metadata: createDto.metadata as Prisma.InputJsonValue,
        },
      });

      this.logger.log(
        `Successfully created waitlist entry for email: ${createDto.email} (ID: ${entry.id})`,
      );

      // Send confirmation email (non-blocking)
      void this.emailService
        .sendConfirmationEmail(entry.email, entry.name || undefined)
        .catch((error: unknown) => {
          this.logger.error(
            `Failed to send confirmation email to ${entry.email}: ${error instanceof Error ? error.message : String(error)}`,
          );
        });

      return entry;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' // Unique constraint violation
      ) {
        this.logger.warn(
          `Duplicate email attempted for waitlist: ${createDto.email}`,
        );
        throw new ConflictException('This email is already on the waitlist');
      }

      this.logger.error(
        `Error creating waitlist entry for ${createDto.email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Find a waitlist entry by email
   * @param email - Email address to search for
   * @returns The WaitlistEntry if found, otherwise null
   */
  async findByEmail(email: string): Promise<WaitlistEntry | null> {
    this.logger.debug(`Attempting to find waitlist entry by email: ${email}`);

    try {
      const entry = await this.prisma.waitlistEntry.findUnique({
        where: { email },
      });

      if (entry) {
        this.logger.debug(`Found waitlist entry for email: ${email}`);
      } else {
        this.logger.debug(`No waitlist entry found for email: ${email}`);
      }

      return entry;
    } catch (error) {
      this.logger.error(
        `Error finding waitlist entry by email ${email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Find a waitlist entry by invite token
   * @param token - Invite token to search for
   * @returns The WaitlistEntry if found, otherwise null
   */
  async findByToken(token: string): Promise<WaitlistEntry | null> {
    this.logger.debug(`Attempting to find waitlist entry by token`);

    try {
      const entry = await this.prisma.waitlistEntry.findUnique({
        where: { invite_token: token },
      });

      if (entry) {
        this.logger.debug(
          `Found waitlist entry for token (email: ${entry.email})`,
        );
      } else {
        this.logger.debug(`No waitlist entry found for token`);
      }

      return entry;
    } catch (error) {
      this.logger.error(
        `Error finding waitlist entry by token: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Approve waitlist entries and generate invite tokens
   * @param ids - Optional array of entry IDs to approve
   * @param emails - Optional array of emails to approve
   * @param first - Optional number of first N pending entries to approve
   * @returns Object with count of approved entries and any errors
   */
  async approve(
    ids?: string[],
    emails?: string[],
    first?: number,
  ): Promise<{ approved: number; errors: string[] }> {
    this.logger.debug(
      `Approving waitlist entries - ids: ${ids?.length || 0}, emails: ${emails?.length || 0}, first: ${first || 0}`,
    );

    const errors: string[] = [];
    let approved = 0;

    try {
      let entriesToApprove: WaitlistEntry[] = [];

      // Determine which entries to approve
      if (ids && ids.length > 0) {
        entriesToApprove = await this.prisma.waitlistEntry.findMany({
          where: {
            id: { in: ids },
            status: WaitlistStatus.PENDING,
          },
        });
      } else if (emails && emails.length > 0) {
        entriesToApprove = await this.prisma.waitlistEntry.findMany({
          where: {
            email: { in: emails },
            status: WaitlistStatus.PENDING,
          },
        });
      } else if (first && first > 0) {
        entriesToApprove = await this.prisma.waitlistEntry.findMany({
          where: {
            status: WaitlistStatus.PENDING,
          },
          orderBy: {
            created_at: 'asc',
          },
          take: first,
        });
      }

      this.logger.debug(`Found ${entriesToApprove.length} entries to approve`);

      // Approve each entry
      for (const entry of entriesToApprove) {
        try {
          const token = this.generateToken();
          await this.prisma.waitlistEntry.update({
            where: { id: entry.id },
            data: {
              status: WaitlistStatus.APPROVED,
              invite_token: token,
              invited_at: new Date(),
            },
          });

          // Send invitation email
          await this.emailService.sendInvitationEmail(
            entry.email,
            token,
            entry.name || undefined,
          );

          approved++;
          this.logger.log(`Approved waitlist entry for email: ${entry.email}`);
        } catch (error) {
          const errorMsg = `Failed to approve ${entry.email}: ${error instanceof Error ? error.message : String(error)}`;
          errors.push(errorMsg);
          this.logger.error(errorMsg);
        }
      }

      this.logger.log(
        `Approval complete - approved: ${approved}, errors: ${errors.length}`,
      );

      return { approved, errors };
    } catch (error) {
      this.logger.error(
        `Error in approve operation: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Validate an invite token
   * @param token - Invite token to validate
   * @returns Object with validation result and email if valid
   */
  async validateToken(
    token: string,
  ): Promise<{ valid: boolean; email?: string }> {
    this.logger.debug(`Validating invite token`);

    try {
      const entry = await this.findByToken(token);

      // Token doesn't exist
      if (!entry) {
        this.logger.debug(`Token validation failed: token not found`);
        return { valid: false };
      }

      // Token must be in APPROVED status
      if (entry.status !== WaitlistStatus.APPROVED) {
        this.logger.debug(
          `Token validation failed: status is ${entry.status}, expected APPROVED`,
        );
        return { valid: false };
      }

      // Token must not have been used (signed_up_at should be null)
      if (entry.signed_up_at !== null) {
        this.logger.debug(
          `Token validation failed: token already used at ${entry.signed_up_at.toISOString()}`,
        );
        return { valid: false };
      }

      this.logger.log(`Token validation successful for email: ${entry.email}`);
      return { valid: true, email: entry.email };
    } catch (error) {
      this.logger.error(
        `Error validating token: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Mark a waitlist entry as signed up
   * @param token - Invite token
   * @param auth0UserId - Auth0 user ID of the signed up user
   * @throws NotFoundException if token not found or already used
   */
  async markAsSignedUp(token: string, auth0UserId: string): Promise<void> {
    this.logger.debug(
      `Marking waitlist entry as signed up for Auth0 ID: ${auth0UserId}`,
    );

    try {
      const entry = await this.findByToken(token);

      if (!entry) {
        throw new NotFoundException('Invalid invite token');
      }

      if (entry.signed_up_at) {
        throw new ConflictException('This invite has already been used');
      }

      // Update waitlist entry status
      await this.prisma.waitlistEntry.update({
        where: { id: entry.id },
        data: {
          status: WaitlistStatus.SIGNED_UP,
          auth0_user_id: auth0UserId,
          signed_up_at: new Date(),
        },
      });

      this.logger.log(
        `Successfully marked waitlist entry as signed up for email: ${entry.email}`,
      );
    } catch (error) {
      this.logger.error(
        `Error marking entry as signed up: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Generate a cryptographically secure invite token
   * @returns A URL-safe base64 encoded token
   */
  private generateToken(): string {
    // Generate 32 bytes (256 bits) of random data
    const buffer = crypto.randomBytes(32);
    // Convert to URL-safe base64 (minimum 43 characters)
    return buffer.toString('base64url');
  }

  /**
   * List waitlist entries with optional filtering
   * @param status - Optional status filter
   * @param limit - Maximum number of entries to return
   * @param offset - Number of entries to skip
   * @returns Array of waitlist entries and total count
   */
  async list(
    status?: WaitlistStatus,
    limit = 50,
    offset = 0,
  ): Promise<{ entries: WaitlistEntry[]; total: number }> {
    this.logger.debug(
      `Listing waitlist entries - status: ${status || 'all'}, limit: ${limit}, offset: ${offset}`,
    );

    try {
      const where = status ? { status } : {};

      const [entries, total] = await Promise.all([
        this.prisma.waitlistEntry.findMany({
          where,
          orderBy: { created_at: 'desc' },
          take: limit,
          skip: offset,
        }),
        this.prisma.waitlistEntry.count({ where }),
      ]);

      this.logger.debug(`Found ${entries.length} entries (total: ${total})`);

      return { entries, total };
    } catch (error) {
      this.logger.error(
        `Error listing waitlist entries: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get waitlist statistics
   * @returns Object with counts by status
   */
  async getStats(): Promise<{
    pending: number;
    approved: number;
    signed_up: number;
    total: number;
  }> {
    this.logger.debug(`Getting waitlist statistics`);

    try {
      // Use groupBy for efficiency (single query instead of 4)
      const [statusCounts, total] = await Promise.all([
        this.prisma.waitlistEntry.groupBy({
          by: ['status'],
          _count: { status: true },
        }),
        this.prisma.waitlistEntry.count(),
      ]);

      // Extract counts from groupBy result
      const pending =
        statusCounts.find((s) => s.status === WaitlistStatus.PENDING)?._count
          .status ?? 0;
      const approved =
        statusCounts.find((s) => s.status === WaitlistStatus.APPROVED)?._count
          .status ?? 0;
      const signedUp =
        statusCounts.find((s) => s.status === WaitlistStatus.SIGNED_UP)?._count
          .status ?? 0;

      const stats = {
        pending,
        approved,
        signed_up: signedUp,
        total,
      };

      this.logger.debug(`Waitlist stats: ${JSON.stringify(stats)}`);

      return stats;
    } catch (error) {
      this.logger.error(
        `Error getting waitlist stats: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Activate an invite - creates Auth0 user and marks entry as signed up
   * @param token - Invite token
   * @returns Object with success status and auth0_user_id
   */
  async activateInvite(token: string): Promise<{
    success: boolean;
    auth0_user_id: string;
    email: string;
    passwordSetupUrl: string;
  }> {
    this.logger.log(`Activating invite with token: ${token}`);

    // Find and validate the entry
    const entry = await this.prisma.waitlistEntry.findUnique({
      where: { invite_token: token },
    });

    if (!entry) {
      this.logger.warn(`Invalid invite token attempted: ${token}`);
      throw new NotFoundException('Invalid or expired invite token');
    }

    if (entry.status !== WaitlistStatus.APPROVED) {
      this.logger.warn(
        `Invite token used with wrong status: ${entry.status} for ${entry.email}`,
      );
      throw new ConflictException('This invite has already been used');
    }

    if (entry.signed_up_at) {
      this.logger.warn(`Invite token already used for ${entry.email}`);
      throw new ConflictException('This invite has already been used');
    }

    try {
      // Check if user already exists in Auth0
      const userExists = await this.auth0ManagementService.userExists(
        entry.email,
      );

      if (userExists) {
        this.logger.warn(
          `User already exists in Auth0 for ${entry.email}. This may be from a previous Google login.`,
        );
        throw new ConflictException(
          'An account with this email already exists. Please use the login page instead.',
        );
      }

      // Create Auth0 user
      const auth0UserId = await this.auth0ManagementService.createUser(
        entry.email,
        entry.name || undefined,
      );

      // Create AppUser record in database
      await this.prisma.appUser.create({
        data: {
          auth0_user_id: auth0UserId,
          email: entry.email,
        },
      });

      // Update waitlist entry
      await this.prisma.waitlistEntry.update({
        where: { id: entry.id },
        data: {
          status: WaitlistStatus.SIGNED_UP,
          auth0_user_id: auth0UserId,
          signed_up_at: new Date(),
        },
      });

      // Grant promotional credit if applicable and not already granted
      if (
        !entry.promotional_credit_granted &&
        entry.promotional_credit_cents > 0
      ) {
        this.logger.log(
          `Granting ${entry.promotional_credit_cents} cents promotional credit to ${auth0UserId}`,
        );

        try {
          await this.billingService.addBalance(
            auth0UserId,
            entry.promotional_credit_cents,
            {
              description: `Welcome bonus - Early waitlist user`,
              isPromotional: true,
            },
          );

          // Mark as granted to prevent double-crediting
          await this.prisma.waitlistEntry.update({
            where: { id: entry.id },
            data: { promotional_credit_granted: true },
          });

          this.logger.log(
            `Successfully granted ${entry.promotional_credit_cents} cents promotional credit to ${auth0UserId}`,
          );
        } catch (error) {
          // Log error but don't fail the activation
          this.logger.error(
            `Failed to grant promotional credit to ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
            error instanceof Error ? error.stack : undefined,
          );
        }
      }

      // Get password setup ticket URL from Auth0
      const ticketUrl =
        await this.auth0ManagementService.sendPasswordResetEmail(entry.email);

      // Send our own password setup email with the ticket URL
      await this.emailService.sendPasswordSetupEmail(
        entry.email,
        ticketUrl,
        entry.name || undefined,
      );

      this.logger.log(
        `Successfully activated invite for ${entry.email} (Auth0 ID: ${auth0UserId})`,
      );

      return {
        success: true,
        auth0_user_id: auth0UserId,
        email: entry.email,
        passwordSetupUrl: ticketUrl,
      };
    } catch (error) {
      this.logger.error(
        `Failed to activate invite for ${entry.email}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
