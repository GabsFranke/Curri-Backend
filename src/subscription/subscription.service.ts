import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { BillingService } from '../billing/billing.service';
import { IdempotencyHelper } from '../common/utils/idempotency.helper';
import { Subscription, SubscriptionTier } from '@prisma/client';
import {
  LemonSqueezyConfiguration,
  SubscriptionVariantConfig,
  normalizeTierName,
} from '../config/lemon-squeezy.config';

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly billingService: BillingService,
  ) {}

  /**
   * Get the active subscription for a user
   * @param auth0UserId The Auth0 user ID
   * @returns The active subscription or null if none exists
   */
  async getActiveSubscription(
    auth0UserId: string,
  ): Promise<Subscription | null> {
    try {
      const subscription = await this.prisma.subscription.findFirst({
        where: {
          auth0_user_id: auth0UserId,
          status: {
            in: ['ACTIVE', 'TRIALING', 'PASTDUE'],
          },
        },
        orderBy: {
          created_at: 'desc',
        },
      });

      return subscription;
    } catch (error) {
      this.logger.error(`Failed to fetch subscription:`, error);
      throw error;
    }
  }

  /**
   * Get all subscriptions for a user (including canceled)
   * @param auth0UserId The Auth0 user ID
   * @returns Array of subscriptions
   */
  async getUserSubscriptions(auth0UserId: string): Promise<Subscription[]> {
    try {
      return await this.prisma.subscription.findMany({
        where: {
          auth0_user_id: auth0UserId,
        },
        orderBy: {
          created_at: 'desc',
        },
      });
    } catch (error) {
      this.logger.error(`Failed to fetch subscriptions:`, error);
      throw error;
    }
  }

  /**
   * Get subscription tier configuration
   * @param tier The subscription tier
   * @returns Tier configuration
   */
  getSubscriptionTierConfig(tier: SubscriptionTier): {
    tier: SubscriptionTier;
    monthlyCreditsCents: number;
    pricePerMonth: number;
    description: string;
  } {
    const lemonSqueezyConfig =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');

    if (!lemonSqueezyConfig) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    // Find tier in Lemon Squeezy config
    const config = lemonSqueezyConfig.subscriptionVariants.find(
      (v) => v.tier.toUpperCase() === tier.toUpperCase(),
    );

    if (!config) {
      // Default to FREE tier if not found
      return {
        tier: 'FREE',
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description:
          'Buy credits when you need them, or subscribe for bonus credits',
      };
    }

    // Calculate monthly equivalent for backwards compatibility
    const monthlyCreditsCents = Math.round(
      config.creditsCents / config.billingIntervalMonths,
    );
    const pricePerMonth = config.price / config.billingIntervalMonths;

    return {
      tier: normalizeTierName(config.tier),
      monthlyCreditsCents,
      pricePerMonth,
      description: this.formatSubscriptionDescription(config),
    };
  }

  /**
   * Format subscription description based on billing interval
   */
  private formatSubscriptionDescription(
    config: SubscriptionVariantConfig,
  ): string {
    const creditsAmount = (config.creditsCents / 100).toFixed(2);
    const priceAmount = config.price.toFixed(2);

    if (config.billingIntervalMonths === 1) {
      return `${priceAmount}/month - Get ${creditsAmount} in credits monthly`;
    } else if (config.billingIntervalMonths === 3) {
      return `${priceAmount}/quarter - Get ${creditsAmount} in credits quarterly`;
    } else if (config.billingIntervalMonths === 12) {
      return `${priceAmount}/year - Get ${creditsAmount} in credits yearly`;
    } else {
      return `${priceAmount} every ${config.billingIntervalMonths} months - Get ${creditsAmount} in credits`;
    }
  }

  /**
   * Get all available subscription tiers with Lemon Squeezy variant IDs
   * @returns Array of subscription tier configurations with variant IDs
   */
  getAllSubscriptionTiers(): Array<{
    tier: SubscriptionTier;
    monthlyCreditsCents: number;
    pricePerMonth: number;
    description: string;
    variantId: string;
    totalCreditsCents: number; // Total credits per billing cycle
    billingIntervalMonths: number; // Billing interval
    totalPrice: number; // Total price per billing cycle
  }> {
    const lemonSqueezyConfig =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');

    if (!lemonSqueezyConfig) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    // Return subscription variants directly from Lemon Squeezy config
    return lemonSqueezyConfig.subscriptionVariants.map((variant) => {
      const monthlyCreditsCents = Math.round(
        variant.creditsCents / variant.billingIntervalMonths,
      );
      const pricePerMonth = variant.price / variant.billingIntervalMonths;

      return {
        tier: normalizeTierName(variant.tier),
        monthlyCreditsCents,
        pricePerMonth,
        description: this.formatSubscriptionDescription(variant),
        variantId: variant.variantId,
        totalCreditsCents: variant.creditsCents, // Total credits for the billing cycle
        billingIntervalMonths: variant.billingIntervalMonths,
        totalPrice: variant.price, // Total price for the billing cycle
      };
    });
  }

  /**
   * Update subscription fields
   * @param subscriptionId The Lemon Squeezy subscription ID
   * @param data Partial subscription data to update
   * @returns Updated subscription
   */
  async updateSubscription(
    subscriptionId: string,
    data: Partial<Subscription>,
  ): Promise<Subscription> {
    try {
      return await this.prisma.subscription.update({
        where: { subscription_id: subscriptionId },
        data,
      });
    } catch (error) {
      this.logger.error(
        `Failed to update subscription ${subscriptionId}:`,
        error,
      );
      throw error;
    }
  }

  /**
   * Handle a tier change (upgrade or downgrade). An upgrade grants the new
   * tier's credits once per billing period: the key names the subscription,
   * the two tiers and the period start, so the in-app plan change and the
   * Lemon Squeezy webhook for it cannot both grant, while a later period's
   * upgrade to the same tier does grant.
   */
  async handleTierChange(
    auth0UserId: string,
    subscriptionId: string,
    oldTier: SubscriptionTier,
    newTier: SubscriptionTier,
    newCreditsCents: number,
    periodStart: Date,
  ): Promise<void> {
    const tierOrder: SubscriptionTier[] = [
      SubscriptionTier.FREE,
      SubscriptionTier.BASIC,
      SubscriptionTier.STANDARD,
      SubscriptionTier.PREMIUM,
      SubscriptionTier.PRO,
    ];

    const oldTierIndex = tierOrder.indexOf(oldTier);
    const newTierIndex = tierOrder.indexOf(newTier);

    if (newTierIndex > oldTierIndex) {
      // Upgrade - add prorated credits immediately
      if (newCreditsCents > 0) {
        // Generate idempotency key for tier change
        const idempotencyKey = IdempotencyHelper.forTierChange(
          subscriptionId,
          oldTier,
          newTier,
          periodStart,
        );

        this.logger.log(
          `Adding ${newCreditsCents} cents for upgrade with idempotency key ${idempotencyKey}`,
        );

        // For simplicity, add full month's credits on upgrade
        // In production, you might want to calculate prorated amount
        const result = await this.billingService.addBalance(
          auth0UserId,
          newCreditsCents,
          {
            description: `Subscription upgrade to ${newTier} - Prorated credits - ${periodStart.toISOString()}`,
            lemonSqueezySubscriptionId: subscriptionId,
            idempotencyKey,
          },
        );

        if (result.created) {
          this.logger.log(
            `Added ${newCreditsCents} cents for upgrade to ${newTier}`,
          );
        } else {
          this.logger.log(
            `Upgrade credits for ${oldTier} to ${newTier} already granted (idempotent)`,
          );
        }
      }
    } else if (newTierIndex < oldTierIndex) {
      // Downgrade - don't remove existing balance
      this.logger.log(
        `Subscription downgraded to ${newTier}, user keeps existing balance`,
      );
    }
  }

  /**
   * Map Lemon Squeezy subscription status to our SubscriptionStatus enum
   * @param lemonSqueezyStatus The status string from Lemon Squeezy
   * @returns The corresponding SubscriptionStatus enum value
   */
  mapLemonSqueezyStatus(
    lemonSqueezyStatus: string,
  ): 'ACTIVE' | 'CANCELED' | 'TRIALING' | 'PASTDUE' | 'INCOMPLETE' {
    switch (lemonSqueezyStatus.toLowerCase()) {
      case 'active':
        return 'ACTIVE';
      case 'cancelled':
      case 'canceled':
        // Still running until ends_at; cancel_at_period_end tracks the cancellation
        return 'ACTIVE';
      case 'on_trial':
        return 'TRIALING';
      case 'past_due':
        return 'PASTDUE';
      case 'paused':
        return 'CANCELED';
      case 'expired':
        return 'CANCELED';
      default:
        this.logger.warn(
          `Unknown Lemon Squeezy status: ${lemonSqueezyStatus}, defaulting to INCOMPLETE`,
        );
        return 'INCOMPLETE';
    }
  }

  /**
   * Get subscription by provider-specific ID
   * @param subscriptionId The subscription ID
   * @param provider The payment provider
   * @returns The subscription or null if not found
   */
  async getSubscriptionByProviderId(
    subscriptionId: string,
  ): Promise<Subscription | null> {
    try {
      return await this.prisma.subscription.findUnique({
        where: { subscription_id: subscriptionId },
      });
    } catch (error) {
      this.logger.error(
        `Failed to fetch subscription ${subscriptionId}:`,
        error,
      );
      throw error;
    }
  }
}
