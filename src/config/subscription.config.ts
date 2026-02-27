import { registerAs } from '@nestjs/config';
import { SubscriptionTier } from '@prisma/client';

/**
 * DEPRECATED: This config is kept for backwards compatibility and FREE tier definition.
 *
 * Paid tiers are now managed through Lemon Squeezy variants.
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
        description: 'Purchase credits or subscribe to get started',
      },
      // Paid tiers are now managed through Lemon Squeezy variants
    ],
  }),
);
