import { registerAs } from '@nestjs/config';

export interface OneTimePriceConfig {
  priceId: string;
  amountCents: number;
  displayOrder: number;
}

export interface SubscriptionPriceConfig {
  priceId: string;
  tier: string;
  creditsCents: number; // Total credits per billing cycle
  price: number; // Price per billing cycle
  billingIntervalMonths: number; // 1 = monthly, 3 = quarterly, 12 = yearly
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
 * Format: PADDLE_SUBSCRIPTION_PRICES=priceId:tierName:creditsCents:price:billingIntervalMonths:displayOrder
 * Example: pri_01abc:Monthly:1100:10:1:1,pri_01def:Quarterly:3450:30:3:2,pri_01ghi:Yearly:14400:120:12:3
 */
function parseSubscriptionPrices(envValue?: string): SubscriptionPriceConfig[] {
  if (!envValue) return [];

  return envValue
    .split(',')
    .map((entry) => {
      const [
        priceId,
        tier,
        creditsCents,
        price,
        billingIntervalMonths,
        displayOrder,
      ] = entry.trim().split(':');
      if (
        !priceId ||
        !tier ||
        !creditsCents ||
        !price ||
        !billingIntervalMonths ||
        !displayOrder
      )
        return null;

      return {
        priceId: priceId.trim(),
        tier: tier.trim(),
        creditsCents: parseInt(creditsCents, 10),
        price: parseFloat(price),
        billingIntervalMonths: parseInt(billingIntervalMonths, 10),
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
