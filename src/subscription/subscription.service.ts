import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { Subscription, SubscriptionTier } from '@prisma/client';
import { PaddleConfiguration } from '../config/paddle.config';
import { SubscriptionConfiguration } from '../config/subscription.config';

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
    const subscriptionConfig =
      this.configService.get<SubscriptionConfiguration>('subscription');

    if (!subscriptionConfig) {
      throw new Error('Subscription configuration not found');
    }

    const config = subscriptionConfig.tiers.find((t) => t.tier === tier);

    if (!config) {
      // Default to FREE tier if not found
      return (
        subscriptionConfig.tiers.find((t) => t.tier === 'FREE') || {
          tier: 'FREE' as SubscriptionTier,
          monthlyCreditsCents: 0,
          pricePerMonth: 0,
          description: 'Pay as you go - Purchase credits when needed',
        }
      );
    }

    return {
      tier: config.tier,
      monthlyCreditsCents: config.monthlyCreditsCents,
      pricePerMonth: config.pricePerMonth,
      description: config.description,
    };
  }

  /**
   * Get all available subscription tiers with Paddle price IDs
   * @returns Array of subscription tier configurations with price IDs
   */
  getAllSubscriptionTiers(): Array<{
    tier: SubscriptionTier;
    monthlyCreditsCents: number;
    pricePerMonth: number;
    description: string;
    priceId: string;
  }> {
    const subscriptionConfig =
      this.configService.get<SubscriptionConfiguration>('subscription');
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!subscriptionConfig || !paddleConfig) {
      throw new Error('Subscription or Paddle configuration not found');
    }

    // Filter out FREE tier and map to include Paddle price IDs
    return subscriptionConfig.tiers
      .filter((tier) => tier.tier !== 'FREE')
      .map((tier) => ({
        tier: tier.tier,
        monthlyCreditsCents: tier.monthlyCreditsCents,
        pricePerMonth: tier.pricePerMonth,
        description: tier.description,
        priceId: tier.priceIdKey
          ? paddleConfig.subscriptionPriceIds[tier.priceIdKey] || ''
          : '',
      }));
  }

  /**
   * Update subscription fields
   * @param paddleSubscriptionId The Paddle subscription ID
   * @param data Partial subscription data to update
   * @returns Updated subscription
   */
  async updateSubscription(
    paddleSubscriptionId: string,
    data: Partial<Subscription>,
  ): Promise<Subscription> {
    try {
      return await this.prisma.subscription.update({
        where: { paddle_subscription_id: paddleSubscriptionId },
        data,
      });
    } catch (error) {
      this.logger.error(
        `Failed to update subscription ${paddleSubscriptionId}:`,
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
}
