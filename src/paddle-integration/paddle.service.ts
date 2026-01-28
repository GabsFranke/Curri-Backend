import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Paddle, Environment } from '@paddle/paddle-node-sdk';
import { PaddleConfiguration } from '../config/paddle.config';

@Injectable()
export class PaddleService {
  private readonly logger = new Logger(PaddleService.name);
  private readonly paddle: Paddle;
  private readonly customerCache = new Map<string, string>(); // auth0UserId -> paddleCustomerId

  constructor(private readonly configService: ConfigService) {
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!paddleConfig?.apiKey) {
      throw new Error('PADDLE_API_KEY is required but not configured');
    }

    // Initialize Paddle SDK
    const environment =
      paddleConfig.environment === 'production'
        ? Environment.production
        : Environment.sandbox;

    this.paddle = new Paddle(paddleConfig.apiKey, {
      environment,
    });

    this.logger.log(
      `Paddle SDK initialized in ${paddleConfig.environment} mode`,
    );
  }

  /**
   * Create or retrieve a Paddle customer for a user
   * @param auth0UserId - The Auth0 user ID
   * @param email - User's email address
   * @returns Paddle customer ID
   */
  async createOrGetCustomer(
    auth0UserId: string,
    email: string,
  ): Promise<string> {
    // Check cache first
    if (this.customerCache.has(auth0UserId)) {
      return this.customerCache.get(auth0UserId)!;
    }

    try {
      // Search for existing customer by email
      const customersCollection = this.paddle.customers.list({
        email: [email],
      });

      // Iterate through the collection to find existing customer
      for await (const customer of customersCollection) {
        this.customerCache.set(auth0UserId, customer.id);
        this.logger.log(
          `Found existing Paddle customer: ${customer.id} for user: ${auth0UserId}`,
        );
        return customer.id;
      }

      // Create new customer if not found
      const newCustomer = await this.paddle.customers.create({
        email,
        customData: {
          auth0_user_id: auth0UserId,
        },
      });

      this.customerCache.set(auth0UserId, newCustomer.id);
      this.logger.log(
        `Created new Paddle customer: ${newCustomer.id} for user: ${auth0UserId}`,
      );
      return newCustomer.id;
    } catch (error) {
      this.logger.error(
        `Failed to create/get Paddle customer for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Create a Paddle transaction for checkout
   * @param auth0UserId - The Auth0 user ID
   * @param email - User's email address
   * @param priceId - Paddle price ID for the purchase
   * @returns Checkout URL for frontend redirect
   */
  async createTransaction(
    auth0UserId: string,
    email: string,
    priceId: string,
  ): Promise<{ transactionId: string; checkoutUrl: string }> {
    try {
      // Get or create customer
      const customerId = await this.createOrGetCustomer(auth0UserId, email);

      // Create transaction
      const transaction = await this.paddle.transactions.create({
        items: [
          {
            priceId,
            quantity: 1,
          },
        ],
        customerId,
        customData: {
          auth0_user_id: auth0UserId,
        },
      });

      // Log the full transaction object for debugging
      this.logger.debug(
        `Transaction object: ${JSON.stringify(transaction, null, 2)}`,
      );

      // Access checkout URL from the checkout object
      const checkoutUrl = transaction.checkout?.url;

      if (!checkoutUrl) {
        this.logger.error(
          `No checkout URL in transaction: ${JSON.stringify(transaction.checkout)}`,
        );
        throw new Error(
          'Paddle transaction created but no checkout URL returned',
        );
      }

      this.logger.log(
        `Created Paddle transaction ${transaction.id} for user ${auth0UserId} with price ${priceId}`,
      );
      this.logger.log(`Checkout URL: ${checkoutUrl}`);

      return {
        transactionId: transaction.id,
        checkoutUrl,
      };
    } catch (error) {
      this.logger.error(
        `Failed to create Paddle transaction for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Verify webhook signature from Paddle
   * @param rawBody - Raw request body as string
   * @param signature - Paddle-Signature header value
   * @returns true if signature is valid, false otherwise
   */
  async verifyWebhookSignature(
    rawBody: string,
    signature: string,
  ): Promise<boolean> {
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!paddleConfig?.webhookSecret) {
      this.logger.error('PADDLE_WEBHOOK_SECRET is not configured');
      return false;
    }

    try {
      // Use Paddle SDK to verify and unmarshal the webhook
      const secretKey = paddleConfig.webhookSecret;
      const event = await this.paddle.webhooks.unmarshal(
        rawBody,
        secretKey,
        signature,
      );

      // If unmarshal succeeds without throwing, signature is valid
      this.logger.log(
        `Webhook signature verified for event: ${event.eventType}`,
      );
      return true;
    } catch (error) {
      this.logger.error(
        `Webhook signature verification failed: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      this.logger.warn(
        'Potential security issue: Invalid webhook signature received',
      );
      return false;
    }
  }

  /**
   * Unmarshal and return the webhook event data
   * @param rawBody - Raw request body as string
   * @param signature - Paddle-Signature header value
   * @returns Parsed webhook event
   */
  async unmarshalWebhook(rawBody: string, signature: string): Promise<unknown> {
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!paddleConfig?.webhookSecret) {
      throw new Error('PADDLE_WEBHOOK_SECRET is not configured');
    }

    try {
      const secretKey = paddleConfig.webhookSecret;
      const event = await this.paddle.webhooks.unmarshal(
        rawBody,
        secretKey,
        signature,
      );
      return event;
    } catch (error) {
      this.logger.error(
        `Failed to unmarshal webhook: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Create a subscription checkout for a user
   * @param auth0UserId - The Auth0 user ID
   * @param email - User's email address
   * @param priceId - Paddle price ID for the subscription plan
   * @returns Transaction ID and checkout URL
   */
  async createSubscriptionCheckout(
    auth0UserId: string,
    email: string,
    priceId: string,
  ): Promise<{ transactionId: string; checkoutUrl: string }> {
    try {
      // Get or create customer
      const customerId = await this.createOrGetCustomer(auth0UserId, email);

      // Create transaction for subscription
      const transaction = await this.paddle.transactions.create({
        items: [
          {
            priceId,
            quantity: 1,
          },
        ],
        customerId,
        customData: {
          auth0_user_id: auth0UserId,
        },
      });

      const checkoutUrl = transaction.checkout?.url;

      if (!checkoutUrl) {
        throw new Error(
          'Paddle subscription checkout created but no checkout URL returned',
        );
      }

      this.logger.log(
        `Created Paddle subscription checkout ${transaction.id} for user ${auth0UserId} with price ${priceId}`,
      );

      return {
        transactionId: transaction.id,
        checkoutUrl,
      };
    } catch (error) {
      this.logger.error(
        `Failed to create subscription checkout for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Cancel a subscription
   * Automatically clears any scheduled changes before canceling
   * @param subscriptionId - Paddle subscription ID
   * @returns Updated subscription object
   */
  async cancelSubscription(subscriptionId: string): Promise<unknown> {
    try {
      // Per Paddle's API, scheduled changes must be cleared before cancellation
      await this.clearScheduledChanges(subscriptionId);

      // Now cancel the subscription
      const updatedSubscription = await this.paddle.subscriptions.cancel(
        subscriptionId,
        {
          effectiveFrom: 'next_billing_period',
        },
      );

      this.logger.log(`Canceled subscription ${subscriptionId}`);
      return updatedSubscription;
    } catch (error) {
      this.logger.error(
        `Failed to cancel subscription ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Reactivate a subscription scheduled for cancellation
   * This removes the scheduled cancellation, not resume a paused subscription
   * @param subscriptionId - Paddle subscription ID
   * @returns Updated subscription object
   */
  async reactivateSubscription(subscriptionId: string): Promise<unknown> {
    try {
      // To reactivate a subscription scheduled for cancellation,
      // we need to update it and set scheduledChange to null
      const updatedSubscription = await this.paddle.subscriptions.update(
        subscriptionId,
        {
          scheduledChange: null,
        },
      );

      this.logger.log(
        `Removed scheduled cancellation for subscription ${subscriptionId}`,
      );
      return updatedSubscription;
    } catch (error) {
      this.logger.error(
        `Failed to reactivate subscription ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Update subscription to a different plan (upgrade/downgrade)
   * @param subscriptionId - Paddle subscription ID
   * @param newPriceId - New Paddle price ID
   * @returns Updated subscription object
   */
  async updateSubscriptionPlan(
    subscriptionId: string,
    newPriceId: string,
  ): Promise<unknown> {
    try {
      const updatedSubscription = await this.paddle.subscriptions.update(
        subscriptionId,
        {
          items: [
            {
              priceId: newPriceId,
              quantity: 1,
            },
          ],
          prorationBillingMode: 'prorated_immediately',
        },
      );

      this.logger.log(
        `Updated subscription ${subscriptionId} to price ${newPriceId}`,
      );
      return updatedSubscription;
    } catch (error) {
      this.logger.error(
        `Failed to update subscription ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get subscription management URL from Paddle
   * @param subscriptionId - Paddle subscription ID
   * @returns URL for customer to manage their subscription
   */
  async getSubscriptionManagementUrl(subscriptionId: string): Promise<string> {
    try {
      const subscription = await this.paddle.subscriptions.get(subscriptionId);

      // Paddle provides a management URL in the subscription object
      const managementUrl = subscription.managementUrls?.updatePaymentMethod;

      if (!managementUrl) {
        throw new Error('No management URL available for this subscription');
      }

      this.logger.log(
        `Retrieved management URL for subscription ${subscriptionId}`,
      );
      return managementUrl;
    } catch (error) {
      this.logger.error(
        `Failed to get management URL for subscription ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get full subscription details from Paddle (for debugging)
   * @param subscriptionId - Paddle subscription ID
   * @returns Full subscription object from Paddle
   */
  async getSubscriptionDetails(subscriptionId: string): Promise<unknown> {
    try {
      const subscription = await this.paddle.subscriptions.get(subscriptionId);
      this.logger.log(
        `Retrieved subscription details for ${subscriptionId}: ${JSON.stringify(subscription, null, 2)}`,
      );
      return subscription;
    } catch (error) {
      this.logger.error(
        `Failed to get subscription details for ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get subscription sync data from Paddle
   * Returns key fields that should be synced with local DB
   * @param subscriptionId - Paddle subscription ID
   * @returns Object with sync-relevant fields
   */
  async getSubscriptionSyncData(subscriptionId: string): Promise<{
    isCanceledAtPeriodEnd: boolean;
    status: string;
    priceId: string;
    currentPeriodStart: string;
    currentPeriodEnd: string;
  }> {
    try {
      const subscription = await this.paddle.subscriptions.get(subscriptionId);

      // Check if subscription is scheduled for cancellation
      const isCanceledAtPeriodEnd =
        subscription.scheduledChange?.action === 'cancel';

      const priceId = subscription.items[0]?.price?.id || '';

      const { currentBillingPeriod } = subscription;
      if (!currentBillingPeriod?.startsAt || !currentBillingPeriod?.endsAt) {
        throw new Error(
          `Subscription ${subscriptionId} is missing currentBillingPeriod and cannot be synced.`,
        );
      }

      this.logger.log(
        `Syncing subscription ${subscriptionId}: status=${subscription.status}, canceled=${isCanceledAtPeriodEnd}`,
      );

      return {
        isCanceledAtPeriodEnd,
        status: subscription.status,
        priceId,
        currentPeriodStart: currentBillingPeriod.startsAt,
        currentPeriodEnd: currentBillingPeriod.endsAt,
      };
    } catch (error) {
      this.logger.error(
        `Failed to get sync data for ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Clear scheduled changes on a subscription
   * This allows cancellation to proceed if there are pending changes
   * @param subscriptionId - Paddle subscription ID
   * @returns Updated subscription object
   */
  async clearScheduledChanges(subscriptionId: string): Promise<unknown> {
    try {
      // Get current subscription to check for scheduled changes
      const subscription = await this.paddle.subscriptions.get(subscriptionId);

      if (!subscription.scheduledChange) {
        this.logger.log(
          `No scheduled changes to clear for subscription ${subscriptionId}`,
        );
        return subscription;
      }

      this.logger.log(
        `Clearing scheduled changes for subscription ${subscriptionId}: ${JSON.stringify(subscription.scheduledChange)}`,
      );

      // Update subscription to remove scheduled changes by setting scheduledChange to null
      const updatedSubscription = await this.paddle.subscriptions.update(
        subscriptionId,
        {
          scheduledChange: null,
        },
      );

      this.logger.log(
        `Cleared scheduled changes for subscription ${subscriptionId}`,
      );
      return updatedSubscription;
    } catch (error) {
      this.logger.error(
        `Failed to clear scheduled changes for subscription ${subscriptionId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
