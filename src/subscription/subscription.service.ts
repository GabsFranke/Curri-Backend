import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { Subscription, SubscriptionStatus, SubscriptionTier } from '@prisma/client';

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Get the active subscription for a user
   * @param auth0UserId The Auth0 user ID
   * @returns The active subscription or null if none exists
   */
  async getActiveSubscription(auth0UserId: string): Promise<Subscription | null> {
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
      this.logger.error(`Failed to fetch subscription for user ${auth0UserId}:`, error);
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
      this.logger.error(`Failed to fetch subscriptions for user ${auth0UserId}:`, error);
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
    const configs = {
      FREE: {
        tier: 'FREE' as SubscriptionTier,
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description: 'Pay as you go - Purchase credits when needed',
      },
      BASIC: {
        tier: 'BASIC' as SubscriptionTier,
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '$3/month - Get $3 in credits monthly',
      },
      STANDARD: {
        tier: 'STANDARD' as SubscriptionTier,
        monthlyCreditsCents: 600,
        pricePerMonth: 6,
        description: '$6/month - Get $6 in credits monthly',
      },
      PREMIUM: {
        tier: 'PREMIUM' as SubscriptionTier,
        monthlyCreditsCents: 1000,
        pricePerMonth: 10,
        description: '$10/month - Get $10 in credits monthly',
      },
      PRO: {
        tier: 'PRO' as SubscriptionTier,
        monthlyCreditsCents: 2500,
        pricePerMonth: 25,
        description: '$25/month - Get $25 in credits monthly',
      },
    };

    return configs[tier] || configs.FREE;
  }
}
