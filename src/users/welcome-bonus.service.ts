import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { LoggerService } from '../logger/logger.service';

/**
 * Service responsible for granting the first-login welcome bonus to new users.
 *
 * CRITICAL: The welcome credit is added with a per-user idempotency key, so a
 * user gets one credit even when requests race:
 * the unique index on transactions.idempotency_key rejects the duplicate and
 * addBalance reports `created: false`. The welcome_bonus_granted flag is only
 * a fast-path check to skip the work on later logins.
 */
@Injectable()
export class WelcomeBonusService {
  private readonly firstLoginBonusEnabled: boolean;
  private readonly firstLoginBonusCents: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    // Load configuration
    this.firstLoginBonusEnabled =
      this.configService.get<string>('FIRST_LOGIN_BONUS_ENABLED', 'true') !==
      'false';
    this.firstLoginBonusCents = parseInt(
      this.configService.get<string>('FIRST_LOGIN_BONUS_CENTS', '500'),
      10,
    );

    this.logger.log(
      `WelcomeBonusService initialized - First Login: ${this.firstLoginBonusEnabled ? `enabled ($${this.firstLoginBonusCents / 100})` : 'disabled'}`,
    );
  }

  /**
   * Attempts to grant welcome bonus to a user.
   * This method is idempotent and safe to call multiple times.
   *
   * @param auth0UserId The Auth0 user ID
   * @returns true if bonus was granted, false if already granted or not applicable
   */
  async grantWelcomeBonusIfEligible(auth0UserId: string): Promise<boolean> {
    try {
      // Check if user already received welcome bonus
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
        select: { welcome_bonus_granted: true },
      });

      if (!user) {
        this.logger.warn(
          `User not found when checking welcome bonus eligibility: ${auth0UserId}`,
        );
        return false;
      }

      if (user.welcome_bonus_granted) {
        // Already granted, skip silently
        return false;
      }

      if (this.firstLoginBonusEnabled) {
        const firstLoginGranted = await this.grantFirstLoginBonus(auth0UserId);
        if (firstLoginGranted) {
          return true;
        }
      }

      return false;
    } catch (error) {
      // Log error but don't throw - we don't want to break user login
      this.logger.error(
        `Error in grantWelcomeBonusIfEligible for ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  /**
   * Grants the first login bonus.
   * Uses atomic database operations to prevent race conditions.
   *
   * @param auth0UserId The Auth0 user ID
   * @returns true if first login bonus was granted, false otherwise
   */
  private async grantFirstLoginBonus(auth0UserId: string): Promise<boolean> {
    try {
      this.logger.log(
        `Granting first login bonus of ${this.firstLoginBonusCents} cents to ${auth0UserId}`,
      );

      // Grant the credit
      const { created } = await this.billingService.addBalance(
        auth0UserId,
        this.firstLoginBonusCents,
        {
          description: `Welcome bonus - New user`,
          isPromotional: true,
          idempotencyKey: `welcome-bonus:${auth0UserId}`,
        },
      );

      await this.prisma.appUser.updateMany({
        where: {
          auth0_user_id: auth0UserId,
          welcome_bonus_granted: false,
        },
        data: { welcome_bonus_granted: true },
      });

      if (!created) {
        // The welcome credit already exists (another request)
        this.logger.debug(
          `First login bonus already granted to ${auth0UserId}, flag set without a new credit`,
        );
        return false;
      }

      this.logger.log(
        `Successfully granted first login bonus of ${this.firstLoginBonusCents} cents to ${auth0UserId}`,
      );

      return true;
    } catch (error) {
      this.logger.error(
        `Error granting first login bonus to ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return false;
    }
  }

  /**
   * Get welcome bonus configuration (for admin/debugging purposes)
   */
  getConfiguration() {
    return {
      firstLoginBonus: {
        enabled: this.firstLoginBonusEnabled,
        amountCents: this.firstLoginBonusCents,
      },
    };
  }
}
