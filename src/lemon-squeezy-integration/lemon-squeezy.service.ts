import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  lemonSqueezySetup,
  createCheckout,
  listCustomers,
  createCustomer,
  getSubscription,
  updateSubscription,
  cancelSubscription as lsCancel,
} from '@lemonsqueezy/lemonsqueezy.js';
import { LemonSqueezyConfiguration } from '../config/lemon-squeezy.config';
import { LemonSqueezyWebhookEvent } from './types/webhook-events';
import * as crypto from 'crypto';

export interface CheckoutResult {
  checkoutId: string;
  checkoutUrl: string;
}

export interface SubscriptionSyncData {
  isCanceledAtPeriodEnd: boolean;
  status: string;
  variantId: string;
  currentPeriodStart: string;
  currentPeriodEnd: string;
}

/**
 * Service for interacting with Lemon Squeezy API
 * Handles customer management, checkout creation, subscription management, and webhook verification
 */
@Injectable()
export class LemonSqueezyService {
  private readonly logger = new Logger(LemonSqueezyService.name);
  private readonly customerCache: Map<string, string> = new Map();
  private readonly config: LemonSqueezyConfiguration;

  constructor(private readonly configService: ConfigService) {
    this.config = this.configService.get<LemonSqueezyConfiguration>(
      'lemonSqueezy',
    ) as LemonSqueezyConfiguration;

    // Initialize Lemon Squeezy SDK with API key
    if (this.config.apiKey) {
      lemonSqueezySetup({ apiKey: this.config.apiKey });
      this.logger.log('Lemon Squeezy SDK initialized successfully');
    } else {
      this.logger.error('Lemon Squeezy API key not configured');
      throw new Error('LEMON_SQUEEZY_API_KEY is required');
    }
  }

  /**
   * Get the Lemon Squeezy configuration
   */
  getConfig(): LemonSqueezyConfiguration {
    return this.config;
  }

  /**
   * Create or retrieve a customer ID for a given user
   * Uses in-memory cache to avoid redundant API calls
   */
  async createOrGetCustomer(
    auth0UserId: string,
    email: string,
  ): Promise<string> {
    // Check cache first
    const cachedCustomerId = this.customerCache.get(auth0UserId);
    if (cachedCustomerId) {
      this.logger.debug(
        `Customer ID retrieved from cache for user ${auth0UserId}`,
      );
      return cachedCustomerId;
    }

    try {
      // Search for existing customer by email
      const response = await this.retryWithBackoff(async () => {
        return await listCustomers({
          filter: { email, storeId: this.config.storeId },
        });
      });

      if (response.error) {
        throw response.error;
      }

      const customers = response.data?.data;
      if (customers && customers.length > 0) {
        const customerId = customers[0].id;
        this.customerCache.set(auth0UserId, customerId);
        this.logger.log(
          `Existing customer found for user ${auth0UserId}: ${customerId}`,
        );
        return customerId;
      }

      // Create new customer if not found
      const createResponse = await this.retryWithBackoff(async () => {
        return await createCustomer(this.config.storeId, {
          email,
          name: auth0UserId, // Use auth0UserId as name for now
        });
      });

      if (createResponse.error || !createResponse.data) {
        throw createResponse.error || new Error('Failed to create customer');
      }

      const customerId = createResponse.data.data.id;
      this.customerCache.set(auth0UserId, customerId);
      this.logger.log(
        `New customer created for user ${auth0UserId}: ${customerId}`,
      );
      return customerId;
    } catch (error) {
      this.logger.error(
        `Failed to create or get customer for user ${auth0UserId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Create a checkout session for a one-time purchase
   */
  async createTransaction(
    auth0UserId: string,
    email: string,
    variantId: string,
  ): Promise<CheckoutResult> {
    try {
      this.logger.log(
        `Creating transaction checkout for user ${auth0UserId}, variant ${variantId}`,
      );

      const response = await this.retryWithBackoff(async () => {
        return await createCheckout(this.config.storeId, variantId, {
          checkoutData: {
            email,
            custom: {
              auth0_user_id: auth0UserId,
            },
          },
        });
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to create checkout session');
      }

      const checkout = response.data.data;
      const result: CheckoutResult = {
        checkoutId: checkout.id,
        checkoutUrl: checkout.attributes.url,
      };

      this.logger.log(
        `Transaction checkout created successfully: ${result.checkoutId}`,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `Failed to create transaction checkout for user ${auth0UserId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Create a checkout session for a subscription
   */
  async createSubscriptionCheckout(
    auth0UserId: string,
    email: string,
    variantId: string,
  ): Promise<CheckoutResult> {
    try {
      this.logger.log(
        `Creating subscription checkout for user ${auth0UserId}, variant ${variantId}`,
      );

      const response = await this.retryWithBackoff(async () => {
        return await createCheckout(this.config.storeId, variantId, {
          checkoutData: {
            email,
            custom: {
              auth0_user_id: auth0UserId,
            },
          },
        });
      });

      if (response.error || !response.data) {
        throw (
          response.error ||
          new Error('Failed to create subscription checkout session')
        );
      }

      const checkout = response.data.data;
      const result: CheckoutResult = {
        checkoutId: checkout.id,
        checkoutUrl: checkout.attributes.url,
      };

      this.logger.log(
        `Subscription checkout created successfully: ${result.checkoutId}`,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `Failed to create subscription checkout for user ${auth0UserId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Cancel a subscription
   */
  async cancelSubscription(subscriptionId: string): Promise<unknown> {
    try {
      this.logger.log(`Cancelling subscription ${subscriptionId}`);

      const response = await this.retryWithBackoff(async () => {
        return await lsCancel(subscriptionId);
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to cancel subscription');
      }

      this.logger.log(`Subscription ${subscriptionId} cancelled successfully`);
      return response.data.data;
    } catch (error) {
      this.logger.error(
        `Failed to cancel subscription ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Reactivate a cancelled subscription
   */
  async reactivateSubscription(subscriptionId: string): Promise<unknown> {
    try {
      this.logger.log(`Reactivating subscription ${subscriptionId}`);

      const response = await this.retryWithBackoff(async () => {
        return await updateSubscription(subscriptionId, {
          cancelled: false,
        });
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to reactivate subscription');
      }

      this.logger.log(
        `Subscription ${subscriptionId} reactivated successfully`,
      );
      return response.data.data;
    } catch (error) {
      this.logger.error(
        `Failed to reactivate subscription ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Update subscription plan (upgrade/downgrade)
   */
  async updateSubscriptionPlan(
    subscriptionId: string,
    newVariantId: string,
  ): Promise<unknown> {
    try {
      this.logger.log(
        `Updating subscription ${subscriptionId} to variant ${newVariantId}`,
      );

      const response = await this.retryWithBackoff(async () => {
        return await updateSubscription(subscriptionId, {
          variantId: parseInt(newVariantId, 10),
        });
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to update subscription plan');
      }

      this.logger.log(
        `Subscription ${subscriptionId} plan updated successfully`,
      );
      return response.data.data;
    } catch (error) {
      this.logger.error(
        `Failed to update subscription ${subscriptionId} plan`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Get subscription management URL (customer portal)
   */
  async getSubscriptionManagementUrl(subscriptionId: string): Promise<string> {
    try {
      this.logger.log(
        `Getting management URL for subscription ${subscriptionId}`,
      );

      const response = await this.retryWithBackoff(async () => {
        return await getSubscription(subscriptionId);
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to get subscription details');
      }

      const subscription = response.data.data;
      const managementUrl = subscription.attributes.urls.customer_portal;
      this.logger.log(
        `Management URL retrieved for subscription ${subscriptionId}`,
      );
      return managementUrl;
    } catch (error) {
      this.logger.error(
        `Failed to get management URL for subscription ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Get subscription details
   */
  async getSubscriptionDetails(subscriptionId: string): Promise<unknown> {
    try {
      this.logger.log(`Getting details for subscription ${subscriptionId}`);

      const response = await this.retryWithBackoff(async () => {
        return await getSubscription(subscriptionId);
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to get subscription details');
      }

      this.logger.log(`Subscription details retrieved for ${subscriptionId}`);
      return response.data.data;
    } catch (error) {
      this.logger.error(
        `Failed to get subscription details for ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Get subscription sync data for database synchronization
   */
  async getSubscriptionSyncData(
    subscriptionId: string,
  ): Promise<SubscriptionSyncData> {
    try {
      this.logger.log(`Getting sync data for subscription ${subscriptionId}`);

      const subscription = (await this.getSubscriptionDetails(
        subscriptionId,
      )) as {
        attributes: {
          cancelled: boolean;
          ends_at: string | null;
          status: string;
          variant_id: number;
          created_at: string;
          renews_at: string;
        };
      };
      const attrs = subscription.attributes;

      const syncData: SubscriptionSyncData = {
        isCanceledAtPeriodEnd: attrs.cancelled && !!attrs.ends_at,
        status: this.mapLemonSqueezyStatus(attrs.status),
        variantId: String(attrs.variant_id),
        currentPeriodStart: attrs.created_at,
        currentPeriodEnd: attrs.renews_at,
      };

      this.logger.log(`Sync data retrieved for subscription ${subscriptionId}`);
      return syncData;
    } catch (error) {
      this.logger.error(
        `Failed to get sync data for subscription ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Clear scheduled changes on a subscription
   */
  async clearScheduledChanges(subscriptionId: string): Promise<unknown> {
    try {
      this.logger.log(
        `Clearing scheduled changes for subscription ${subscriptionId}`,
      );

      // Get current subscription to check for scheduled changes
      await this.getSubscriptionDetails(subscriptionId);

      // If subscription has scheduled changes, update to clear them
      // This is typically done by updating the subscription without changes
      const response = await this.retryWithBackoff(async () => {
        return await updateSubscription(subscriptionId, {
          // Reset any pending changes
          pause: null,
        });
      });

      if (response.error || !response.data) {
        throw response.error || new Error('Failed to clear scheduled changes');
      }

      this.logger.log(
        `Scheduled changes cleared for subscription ${subscriptionId}`,
      );
      return response.data.data;
    } catch (error) {
      this.logger.error(
        `Failed to clear scheduled changes for subscription ${subscriptionId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Verify webhook signature
   */
  verifyWebhookSignature(rawBody: string, signature: string): boolean {
    try {
      if (!this.config.signingSecret) {
        this.logger.error('Webhook signing secret not configured');
        return false;
      }

      // Lemon Squeezy uses HMAC SHA256 for webhook signatures
      const hmac = crypto.createHmac('sha256', this.config.signingSecret);
      hmac.update(rawBody);
      const digest = hmac.digest('hex');

      const isValid = crypto.timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(digest),
      );

      if (!isValid) {
        this.logger.warn('Invalid webhook signature detected');
      }

      return isValid;
    } catch (error) {
      this.logger.error(
        'Error verifying webhook signature',
        error instanceof Error ? error.stack : String(error),
      );
      return false;
    }
  }

  /**
   * Unmarshal webhook payload into typed event object
   */
  unmarshalWebhook(
    rawBody: string,
    signature: string,
  ): LemonSqueezyWebhookEvent {
    try {
      // Verify signature first
      const isValid = this.verifyWebhookSignature(rawBody, signature);
      if (!isValid) {
        throw new Error('Invalid webhook signature');
      }

      // Parse JSON payload
      const event = JSON.parse(rawBody) as LemonSqueezyWebhookEvent;

      this.logger.log(`Webhook event unmarshalled: ${event.meta.event_name}`);
      return event;
    } catch (error) {
      this.logger.error(
        'Failed to unmarshal webhook',
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Map Lemon Squeezy subscription status to internal format
   */
  private mapLemonSqueezyStatus(lsStatus: string): string {
    const statusMap: Record<string, string> = {
      on_trial: 'TRIALING',
      active: 'ACTIVE',
      paused: 'PAUSED',
      past_due: 'PAST_DUE',
      unpaid: 'UNPAID',
      cancelled: 'CANCELLED',
      expired: 'EXPIRED',
    };

    return statusMap[lsStatus] || lsStatus.toUpperCase();
  }

  /**
   * Retry an operation with exponential backoff
   */
  private async retryWithBackoff<T>(
    operation: () => Promise<T>,
    maxRetries: number = 3,
  ): Promise<T> {
    let lastError: Error | undefined;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await operation();
      } catch (error) {
        lastError = error as Error;

        // Only retry on transient errors
        if (this.isTransientError(error)) {
          const delay = Math.pow(2, attempt) * 1000; // Exponential backoff
          this.logger.warn(
            `Transient error detected, retrying in ${delay}ms (attempt ${attempt + 1}/${maxRetries})`,
          );
          await this.sleep(delay);
          continue;
        }

        // Non-transient error, throw immediately
        throw error;
      }
    }

    throw lastError!;
  }

  /**
   * Check if an error is transient (network, timeout, rate limit)
   */
  private isTransientError(error: unknown): boolean {
    if (error instanceof Error) {
      const message = error.message.toLowerCase();
      return (
        message.includes('network') ||
        message.includes('timeout') ||
        message.includes('rate limit') ||
        message.includes('econnreset') ||
        message.includes('enotfound') ||
        message.includes('etimedout')
      );
    }
    return false;
  }

  /**
   * Sleep for a given number of milliseconds
   */
  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
