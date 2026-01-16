import { registerAs } from '@nestjs/config';
import { SubscriptionTier } from '@prisma/client';

/**
 * DEPRECATED: This config is kept for backwards compatibility and FREE tier definition.
 *
 * For paid tiers, use PADDLE_SUBSCRIPTION_PRICES environment variable instead.
 * See PRICING_QUICK_START.md for details.
 */

export interface SubscriptionTierConfig {
  tier: SubscriptionTier;
  monthlyCreditsCents: number;
  pricePerMonth: number;
  description: string;
}

export interface SubscriptionConfiguration {
  tiers: SubscriptionTierConfig[];
}

export default registerAs(
  'subscription',
  (): SubscriptionConfiguration => ({
    tiers: [
      {
        tier: 'FREE',
        monthlyCreditsCents: 0,
        pricePerMonth: 0,
        description: 'Pay as you go - Purchase credits when needed',
      },
      // Paid tiers are now configured via PADDLE_SUBSCRIPTION_PRICES env variable
      // This provides better flexibility and consistency with one-time purchases
    ],
  }),
);
