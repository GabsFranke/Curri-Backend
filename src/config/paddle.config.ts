import { registerAs } from '@nestjs/config';

export interface OneTimePriceConfig {
  priceId: string;
  amountCents: number;
  displayOrder: number;
}

export interface SubscriptionPriceConfig {
  priceId: string;
  tier: string;
  monthlyCreditsCents: number;
  pricePerMonth: number;
  displayOrder: number;
}

export interface PaddleConfiguration {
  apiKey?: string;
  webhookSecret?: string;
  environment: string;
  oneTimePrices: OneTimePriceConfig[];
  subscriptionPrices: SubscriptionPriceConfig[];
}

/**
 * Parse one-time price configuration from environment variables
 * Format: PADDLE_ONETIME_PRICES=priceId1:1000:1,priceId2:2500:2
 * (priceId:amountCents:displayOrder)
 */
function parseOneTimePrices(envValue?: string): OneTimePriceConfig[] {
  if (!envValue) return [];

  return envValue
    .split(',')
    .map((entry) => {
      const [priceId, amountCents, displayOrder] = entry.trim().split(':');
      if (!priceId || !amountCents || !displayOrder) return null;

      return {
        priceId: priceId.trim(),
        amountCents: parseInt(amountCents, 10),
        displayOrder: parseInt(displayOrder, 10),
      };
    })
    .filter((item): item is OneTimePriceConfig => item !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Parse subscription price configuration from environment variables
 * Format: PADDLE_SUBSCRIPTION_PRICES=priceId:tierName:monthlyCreditsCents:pricePerMonth:displayOrder
 * Example: pri_01abc:Premium:1000:10:1,pri_01def:Pro:2500:25:2
 */
function parseSubscriptionPrices(envValue?: string): SubscriptionPriceConfig[] {
  if (!envValue) return [];

  return envValue
    .split(',')
    .map((entry) => {
      const [priceId, tier, monthlyCreditsCents, pricePerMonth, displayOrder] =
        entry.trim().split(':');
      if (
        !priceId ||
        !tier ||
        !monthlyCreditsCents ||
        !pricePerMonth ||
        !displayOrder
      )
        return null;

      return {
        priceId: priceId.trim(),
        tier: tier.trim().toUpperCase(),
        monthlyCreditsCents: parseInt(monthlyCreditsCents, 10),
        pricePerMonth: parseFloat(pricePerMonth),
        displayOrder: parseInt(displayOrder, 10),
      };
    })
    .filter((item): item is SubscriptionPriceConfig => item !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

export default registerAs(
  'paddle',
  (): PaddleConfiguration => ({
    apiKey: process.env.PADDLE_API_KEY,
    webhookSecret: process.env.PADDLE_WEBHOOK_SECRET,
    environment: process.env.PADDLE_ENVIRONMENT || 'sandbox',
    oneTimePrices: parseOneTimePrices(process.env.PADDLE_ONETIME_PRICES),
    subscriptionPrices: parseSubscriptionPrices(
      process.env.PADDLE_SUBSCRIPTION_PRICES,
    ),
  }),
);
