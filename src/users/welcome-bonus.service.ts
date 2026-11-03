import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { LoggerService } from '../logger/logger.service';
import { Prisma, WaitlistStatus } from '@prisma/client';

/**
 * Service responsible for granting welcome bonuses to new users.
 * Handles both waitlist promotional credits and general first-login bonuses.
 *
 * CRITICAL: Every welcome credit (waitlist or first login) is added with the
 * same idempotency key, so a user gets one credit even when requests race:
 * the unique index on transactions.idempotency_key rejects the duplicate and
 * addBalance reports `created: false`. The welcome_bonus_granted flag is only
 * a fast-path check to skip the work on later logins.
 */
@Injectable()
export class WelcomeBonusService {
  private readonly waitlistBonusEnabled: boolean;
  private readonly waitlistBonusCents: number;
  private readonly firstLoginBonusEnabled: boolean;
  private readonly firstLoginBonusCents: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    // Load configuration
    this.waitlistBonusEnabled =
      this.configService.get<string>('WAITLIST_BONUS_ENABLED', 'true') !==
      'false';
    this.waitlistBonusCents = parseInt(
      this.configService.get<string>('WAITLIST_BONUS_CENTS', '500'),
      10,
    );
    this.firstLoginBonusEnabled =
      this.configService.get<string>('FIRST_LOGIN_BONUS_ENABLED', 'true') !==
      'false';
    this.firstLoginBonusCents = parseInt(
      this.configService.get<string>('FIRST_LOGIN_BONUS_CENTS', '500'),
      10,
    );

    this.logger.log(
      `WelcomeBonusService initialized - Waitlist: ${this.waitlistBonusEnabled ? `enabled ($${this.waitlistBonusCents / 100})` : 'disabled'}, ` +
        `First Login: ${this.firstLoginBonusEnabled ? `enabled ($${this.firstLoginBonusCents / 100})` : 'disabled'}`,
    );
  }

  /**
   * Attempts to grant welcome bonus to a user.
   * This method is idempotent and safe to call multiple times.
   *
   * Priority:
   * 1. Waitlist bonus (if user came from waitlist and it's enabled)
   * 2. First login bonus (if no waitlist bonus and it's enabled)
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

      // Priority 1: Check for waitlist bonus
      if (this.waitlistBonusEnabled) {
        const waitlist = await this.grantWaitlistBonus(auth0UserId);
        if (waitlist === 'granted') {
          return true;
        }
        if (waitlist === 'already-granted') {
          // The waitlist credit came with the activation, so the first-login
          // bonus would be a second welcome credit
          return false;
        }
      }

      // Priority 2: Grant first login bonus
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
   * Grants waitlist promotional credit if user came from waitlist.
   * Uses atomic database operations to prevent race conditions.
   *
   * @param auth0UserId The Auth0 user ID
   * @returns 'granted' if the bonus was granted now, 'already-granted' if the
   *   waitlist flow granted it earlier (the first-login bonus must not follow),
   *   'none' otherwise
   */
  private async grantWaitlistBonus(
    auth0UserId: string,
  ): Promise<'granted' | 'already-granted' | 'none'> {
    try {
      // Check if user came from waitlist
      const waitlistEntry = await this.prisma.waitlistEntry.findUnique({
        where: { auth0_user_id: auth0UserId },
        select: {
          id: true,
          email: true,
          status: true,
          promotional_credit_cents: true,
          promotional_credit_granted: true,
        },
      });

      if (!waitlistEntry) {
        // User didn't come from waitlist
        return 'none';
      }

      if (waitlistEntry.promotional_credit_granted) {
        // Already granted via waitlist flow
        this.logger.debug(
          `Waitlist bonus already granted for ${auth0UserId}, marking welcome_bonus_granted`,
        );

        // Mark welcome_bonus_granted to prevent first-login bonus
        await this.prisma.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: { welcome_bonus_granted: true },
        });

        return 'already-granted';
      }

      if (
        waitlistEntry.status !== WaitlistStatus.SIGNED_UP ||
        waitlistEntry.promotional_credit_cents <= 0
      ) {
        // Not eligible for waitlist bonus
        return 'none';
      }

      // Use the amount from waitlist entry (may be customized per user)
      const bonusAmount = waitlistEntry.promotional_credit_cents;

      this.logger.log(
        `Granting waitlist bonus of ${bonusAmount} cents to ${auth0UserId}`,
      );

      // Grant the credit
      const { created } = await this.billingService.addBalance(
        auth0UserId,
        bonusAmount,
        {
          description: `Welcome bonus - Early waitlist user`,
          isPromotional: true,
          idempotencyKey: `welcome-bonus:${auth0UserId}`,
        },
      );

      // Atomically mark both flags as granted
      // Use a transaction to ensure both updates succeed or fail together
      await this.prisma.$transaction([
        this.prisma.waitlistEntry.update({
          where: { id: waitlistEntry.id },
          data: { promotional_credit_granted: true },
        }),
        this.prisma.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: { welcome_bonus_granted: true },
        }),
      ]);

      if (!created) {
        // The welcome credit already exists (another request or the waitlist activation)
        return 'already-granted';
      }

      this.logger.log(
        `Successfully granted waitlist bonus of ${bonusAmount} cents to ${auth0UserId}`,
      );

      return 'granted';
    } catch (error) {
      // Check if this is a race condition (another request already granted it)
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2034' // Transaction conflict
      ) {
        this.logger.debug(
          `Race condition detected when granting waitlist bonus to ${auth0UserId}, another request likely succeeded`,
        );
        return 'already-granted';
      }

      this.logger.error(
        `Error granting waitlist bonus to ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      return 'none';
    }
  }

  /**
   * Grants first login bonus to users who didn't come from waitlist.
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
        // The welcome credit already exists (another request or the waitlist activation)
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
      waitlistBonus: {
        enabled: this.waitlistBonusEnabled,
        amountCents: this.waitlistBonusCents,
      },
      firstLoginBonus: {
        enabled: this.firstLoginBonusEnabled,
        amountCents: this.firstLoginBonusCents,
      },
    };
  }
}
