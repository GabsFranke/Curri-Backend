import { registerAs } from '@nestjs/config';
import { SubscriptionTier } from '@prisma/client';

export interface OneTimeVariantConfig {
  variantId: string;
  amountCents: number;
  displayOrder: number;
}

export interface SubscriptionVariantConfig {
  variantId: string;
  tier: string;
  creditsCents: number; // Total credits per billing cycle
  price: number; // Price per billing cycle
  billingIntervalMonths: number; // 1 = monthly, 3 = quarterly, 12 = yearly
  displayOrder: number;
}

export interface LemonSqueezyConfiguration {
  apiKey?: string;
  signingSecret?: string;
  storeId: string;
  oneTimeVariants: OneTimeVariantConfig[];
  subscriptionVariants: SubscriptionVariantConfig[];
}

/**
 * Normalize tier name from configuration to match Prisma SubscriptionTier enum
 * @param tierName The tier name from configuration (e.g., "Basic", "basic", "BASIC")
 * @returns The normalized SubscriptionTier enum value
 * @throws Error if tier name is invalid
 */
export function normalizeTierName(tierName: string): SubscriptionTier {
  const normalized = tierName.toUpperCase();

  // Validate against SubscriptionTier enum
  if (
    Object.values(SubscriptionTier).includes(normalized as SubscriptionTier)
  ) {
    return normalized as SubscriptionTier;
  }

  throw new Error(
    `Invalid subscription tier: ${tierName}. Must be one of: ${Object.values(SubscriptionTier).join(', ')}`,
  );
}

/**
 * Parse one-time variant configuration from environment variables
 * Format: LEMON_SQUEEZY_ONETIME_VARIANTS=variantId1:1000:1,variantId2:2500:2
 * (variantId:amountCents:displayOrder)
 */
export function parseOneTimeVariants(
  envValue?: string,
): OneTimeVariantConfig[] {
  if (!envValue) return [];

  return envValue
    .split(',')
    .map((entry) => {
      const [variantId, amountCents, displayOrder] = entry.trim().split(':');
      if (!variantId || !amountCents || !displayOrder) return null;

      return {
        variantId: variantId.trim(),
        amountCents: parseInt(amountCents, 10),
        displayOrder: parseInt(displayOrder, 10),
      };
    })
    .filter((item): item is OneTimeVariantConfig => item !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Parse subscription variant configuration from environment variables
 * Format: LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS=variantId:tierName:creditsCents:price:billingIntervalMonths:displayOrder
 * Example: var_01abc:Monthly:1100:10:1:1,var_01def:Quarterly:3450:30:3:2,var_01ghi:Yearly:14400:120:12:3
 */
export function parseSubscriptionVariants(
  envValue?: string,
): SubscriptionVariantConfig[] {
  if (!envValue) return [];

  return envValue
    .split(',')
    .map((entry) => {
      const [
        variantId,
        tier,
        creditsCents,
        price,
        billingIntervalMonths,
        displayOrder,
      ] = entry.trim().split(':');
      if (
        !variantId ||
        !tier ||
        !creditsCents ||
        !price ||
        !billingIntervalMonths ||
        !displayOrder
      )
        return null;

      return {
        variantId: variantId.trim(),
        tier: tier.trim(),
        creditsCents: parseInt(creditsCents, 10),
        price: parseFloat(price),
        billingIntervalMonths: parseInt(billingIntervalMonths, 10),
        displayOrder: parseInt(displayOrder, 10),
      };
    })
    .filter((item): item is SubscriptionVariantConfig => item !== null)
    .sort((a, b) => a.displayOrder - b.displayOrder);
}

/**
 * Validate that all required configuration fields are present
 */
function validateConfiguration(config: LemonSqueezyConfiguration): void {
  const errors: string[] = [];

  if (!config.apiKey) {
    errors.push('LEMON_SQUEEZY_API_KEY is required');
  }

  if (!config.signingSecret) {
    errors.push('LEMON_SQUEEZY_SIGNING_SECRET is required');
  }

  if (!config.storeId) {
    errors.push('LEMON_SQUEEZY_STORE_ID is required');
  }

  if (config.oneTimeVariants.length === 0) {
    errors.push(
      'LEMON_SQUEEZY_ONETIME_VARIANTS must contain at least one variant',
    );
  }

  if (config.subscriptionVariants.length === 0) {
    errors.push(
      'LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS must contain at least one variant',
    );
  }

  if (errors.length > 0) {
    throw new Error(
      `Lemon Squeezy configuration validation failed:\n${errors.join('\n')}`,
    );
  }
}

export default registerAs('lemonSqueezy', (): LemonSqueezyConfiguration => {
  const config: LemonSqueezyConfiguration = {
    apiKey: process.env.LEMON_SQUEEZY_API_KEY,
    signingSecret: process.env.LEMON_SQUEEZY_SIGNING_SECRET,
    storeId: process.env.LEMON_SQUEEZY_STORE_ID || '',
    oneTimeVariants: parseOneTimeVariants(
      process.env.LEMON_SQUEEZY_ONETIME_VARIANTS,
    ),
    subscriptionVariants: parseSubscriptionVariants(
      process.env.LEMON_SQUEEZY_SUBSCRIPTION_VARIANTS,
    ),
  };

  // Validate configuration on load
  validateConfiguration(config);

  return config;
});
