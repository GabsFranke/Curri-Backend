import { registerAs } from '@nestjs/config';
import { SubscriptionTier } from '@prisma/client';

export interface SubscriptionTierConfig {
  tier: SubscriptionTier;
  monthlyCreditsCents: number;
  pricePerMonth: number;
  description: string;
  priceIdKey?: 'basic' | 'standard' | 'premium' | 'pro';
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
        // No priceIdKey for FREE tier
      },
      {
        tier: 'BASIC',
        monthlyCreditsCents: 300,
        pricePerMonth: 3,
        description: '$3/month - Get $3 in credits monthly',
        priceIdKey: 'basic',
      },
      {
        tier: 'STANDARD',
        monthlyCreditsCents: 600,
        pricePerMonth: 6,
        description: '$6/month - Get $6 in credits monthly',
        priceIdKey: 'standard',
      },
      {
        tier: 'PREMIUM',
        monthlyCreditsCents: 1000,
        pricePerMonth: 10,
        description: '$10/month - Get $10 in credits monthly',
        priceIdKey: 'premium',
      },
      {
        tier: 'PRO',
        monthlyCreditsCents: 2500,
        pricePerMonth: 25,
        description: '$25/month - Get $25 in credits monthly',
        priceIdKey: 'pro',
      },
    ],
  }),
);
