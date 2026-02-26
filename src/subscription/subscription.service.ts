import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { Subscription, SubscriptionTier } from '@prisma/client';
import {
  PaddleConfiguration,
  SubscriptionPriceConfig,
} from '../config/paddle.config';
import {
  LemonSqueezyConfiguration,
  SubscriptionVariantConfig,
} from '../config/lemon-squeezy.config';

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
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
      this.logger.error(
        `Failed to fetch subscription for user ${auth0UserId}:`,
        error,
      );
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
      this.logger.error(
        `Failed to fetch subscriptions for user ${auth0UserId}:`,
        error,
      );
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
      (v) => v.tier === tier,
    );

    if (!config) {
      // Default to FREE tier if not found
      return {
        tier: 'FREE' as SubscriptionTier,
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description: 'Subscribe or Purchase credits to unlock all the features',
      };
    }

    // Calculate monthly equivalent for backwards compatibility
    const monthlyCreditsCents = Math.round(
      config.creditsCents / config.billingIntervalMonths,
    );
    const pricePerMonth = config.price / config.billingIntervalMonths;

    return {
      tier: config.tier as SubscriptionTier,
      monthlyCreditsCents,
      pricePerMonth,
      description: this.formatSubscriptionDescription(config),
    };
  }

  /**
   * Format subscription description based on billing interval
   */
  private formatSubscriptionDescription(
    config: SubscriptionPriceConfig | SubscriptionVariantConfig,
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
        tier: variant.tier as SubscriptionTier,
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
   * Supports both Paddle and Lemon Squeezy subscriptions
   * @param subscriptionId The subscription ID (Paddle or Lemon Squeezy)
   * @param data Partial subscription data to update
   * @param provider The payment provider ('paddle' or 'lemon_squeezy')
   * @returns Updated subscription
   */
  async updateSubscription(
    subscriptionId: string,
    data: Partial<Subscription>,
    provider: 'paddle' | 'lemon_squeezy' = 'paddle',
  ): Promise<Subscription> {
    try {
      // Determine which field to use for lookup based on provider
      const whereClause =
        provider === 'lemon_squeezy'
          ? { lemon_squeezy_subscription_id: subscriptionId }
          : { paddle_subscription_id: subscriptionId };

      return await this.prisma.subscription.update({
        where: whereClause,
        data,
      });
    } catch (error) {
      this.logger.error(
        `Failed to update subscription ${subscriptionId} (${provider}):`,
        error,
      );
      throw error;
    }
  }

  /**
   * Map Paddle subscription status to our SubscriptionStatus enum
   * @param paddleStatus The status string from Paddle
   * @returns The corresponding SubscriptionStatus enum value
   */
  mapPaddleStatus(
    paddleStatus: string,
  ): 'ACTIVE' | 'CANCELED' | 'TRIALING' | 'PASTDUE' | 'INCOMPLETE' {
    switch (paddleStatus.toLowerCase()) {
      case 'active':
        return 'ACTIVE';
      case 'canceled':
        return 'CANCELED';
      case 'trialing':
        return 'TRIALING';
      case 'past_due':
        return 'PASTDUE';
      case 'paused':
        // Paddle has a paused status, but we map it to CANCELED
        return 'CANCELED';
      default:
        this.logger.warn(
          `Unknown Paddle status: ${paddleStatus}, defaulting to INCOMPLETE`,
        );
        return 'INCOMPLETE';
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
        return 'CANCELED';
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
    provider: 'paddle' | 'lemon_squeezy',
  ): Promise<Subscription | null> {
    try {
      const whereClause =
        provider === 'lemon_squeezy'
          ? { lemon_squeezy_subscription_id: subscriptionId }
          : { paddle_subscription_id: subscriptionId };

      return await this.prisma.subscription.findUnique({
        where: whereClause,
      });
    } catch (error) {
      this.logger.error(
        `Failed to fetch subscription ${subscriptionId} (${provider}):`,
        error,
      );
      throw error;
    }
  }
}
