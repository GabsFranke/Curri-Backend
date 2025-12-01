import {
  Controller,
  Post,
  Req,
  Headers,
  HttpCode,
  HttpStatus,
  BadRequestException,
} from '@nestjs/common';
import { Request } from 'express';
import { PaddleService } from './paddle.service';
import { BillingService } from '../billing/billing.service';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { ConfigService } from '@nestjs/config';
import { SubscriptionService } from '../subscription/subscription.service';
import {
  ProcessedEventStatus,
  SubscriptionStatus,
  SubscriptionTier,
} from '@prisma/client';
import { PaddleConfiguration } from '../config/paddle.config';
import { SubscriptionConfiguration } from '../config/subscription.config';
import {
  PaddleWebhookEvent,
  PaddleTransactionCompletedData,
  PaddleTransactionRefundedData,
  PaddleSubscriptionData,
} from './paddle-webhook.types';

@Controller('paddle/webhook')
export class PaddleWebhookController {
  private readonly priceIdToAmountMap: Map<string, number>;

  constructor(
    private readonly paddleService: PaddleService,
    private readonly billingService: BillingService,
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly subscriptionService: SubscriptionService,
  ) {
    // Initialize price ID to amount mapping
    this.priceIdToAmountMap = new Map();
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    // One-time purchase price IDs
    if (paddleConfig?.priceIds.usd3) {
      this.priceIdToAmountMap.set(paddleConfig.priceIds.usd3, 300);
    }
    if (paddleConfig?.priceIds.usd6) {
      this.priceIdToAmountMap.set(paddleConfig.priceIds.usd6, 600);
    }
    if (paddleConfig?.priceIds.usd10) {
      this.priceIdToAmountMap.set(paddleConfig.priceIds.usd10, 1000);
    }
    if (paddleConfig?.priceIds.usd25) {
      this.priceIdToAmountMap.set(paddleConfig.priceIds.usd25, 2500);
    }

    // Subscription price IDs (monthly credit amounts)
    if (paddleConfig?.subscriptionPriceIds.basic) {
      this.priceIdToAmountMap.set(paddleConfig.subscriptionPriceIds.basic, 300);
    }
    if (paddleConfig?.subscriptionPriceIds.standard) {
      this.priceIdToAmountMap.set(
        paddleConfig.subscriptionPriceIds.standard,
        600,
      );
    }
    if (paddleConfig?.subscriptionPriceIds.premium) {
      this.priceIdToAmountMap.set(
        paddleConfig.subscriptionPriceIds.premium,
        1000,
      );
    }
    if (paddleConfig?.subscriptionPriceIds.pro) {
      this.priceIdToAmountMap.set(paddleConfig.subscriptionPriceIds.pro, 2500);
    }

    this.logger.log(
      `PaddleWebhookController initialized with ${this.priceIdToAmountMap.size} price mappings`,
    );
    this.logger.debug(
      `Price ID mappings: ${JSON.stringify(Array.from(this.priceIdToAmountMap.entries()))}`,
    );
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: Request & { rawBody?: string },
    @Headers('paddle-signature') signature: string,
  ): Promise<{ received: boolean }> {
    this.logger.log('Received Paddle webhook');

    // Get raw body
    const rawBody = req.rawBody || JSON.stringify(req.body);

    // Verify signature
    const isValid = await this.paddleService.verifyWebhookSignature(
      rawBody,
      signature,
    );

    if (!isValid) {
      this.logger.error('Invalid webhook signature');
      throw new BadRequestException('Invalid webhook signature');
    }

    // Unmarshal webhook event
    const event = (await this.paddleService.unmarshalWebhook(
      rawBody,
      signature,
    )) as PaddleWebhookEvent;

    this.logger.log(
      `Processing webhook event: ${event.eventType} (${event.eventId})`,
    );

    // Check idempotency
    const isProcessed = await this.checkAndMarkEventProcessing(event.eventId);
    if (isProcessed) {
      this.logger.log(`Event ${event.eventId} already processed, skipping`);
      return { received: true };
    }

    try {
      // Route to appropriate handler
      await this.routeWebhookEvent(event);

      // Mark event as completed
      await this.markEventCompleted(event.eventId);

      this.logger.log(`Successfully processed webhook event: ${event.eventId}`);
      return { received: true };
    } catch (error) {
      this.logger.error(
        `Error processing webhook event ${event.eventId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );

      // Mark event as failed
      await this.markEventFailed(event.eventId);

      // Return 500 so Paddle retries
      throw error;
    }
  }

  /**
   * Check if event has been processed and mark as processing
   * @param eventId Paddle event ID
   * @returns true if already processed, false otherwise
   */
  private async checkAndMarkEventProcessing(eventId: string): Promise<boolean> {
    try {
      const existingEvent = await this.prisma.processedPaddleEvent.findUnique({
        where: { event_id: eventId },
      });

      if (existingEvent) {
        // If already completed, return true to skip processing
        if (existingEvent.status === ProcessedEventStatus.COMPLETED) {
          return true;
        }
        // If processing or failed, we'll reprocess
        this.logger.warn(
          `Event ${eventId} has status ${existingEvent.status}, reprocessing`,
        );
      }

      // Create or update to PROCESSING status
      await this.prisma.processedPaddleEvent.upsert({
        where: { event_id: eventId },
        create: {
          event_id: eventId,
          status: ProcessedEventStatus.PROCESSING,
        },
        update: {
          status: ProcessedEventStatus.PROCESSING,
        },
      });

      return false;
    } catch (error) {
      this.logger.error(
        `Error checking event idempotency: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }

  /**
   * Mark event as completed
   */
  private async markEventCompleted(eventId: string): Promise<void> {
    await this.prisma.processedPaddleEvent.update({
      where: { event_id: eventId },
      data: {
        status: ProcessedEventStatus.COMPLETED,
        processed_at: new Date(),
      },
    });
  }

  /**
   * Mark event as failed
   */
  private async markEventFailed(eventId: string): Promise<void> {
    await this.prisma.processedPaddleEvent.update({
      where: { event_id: eventId },
      data: {
        status: ProcessedEventStatus.FAILED,
        processed_at: new Date(),
      },
    });
  }

  /**
   * Route webhook event to appropriate handler
   */
  private async routeWebhookEvent(event: PaddleWebhookEvent): Promise<void> {
    switch (event.eventType) {
      case 'transaction.completed':
        await this.handleTransactionCompleted(event);
        break;
      case 'transaction.refunded':
        await this.handleTransactionRefunded(event);
        break;
      case 'subscription.created':
        await this.handleSubscriptionCreated(event);
        break;
      case 'subscription.activated':
        await this.handleSubscriptionActivated(event);
        break;
      case 'subscription.updated':
        await this.handleSubscriptionUpdated(event);
        break;
      case 'subscription.canceled':
        await this.handleSubscriptionCanceled(event);
        break;
      case 'subscription.paused':
        await this.handleSubscriptionPaused(event);
        break;
      case 'subscription.resumed':
        await this.handleSubscriptionResumed(event);
        break;
      case 'subscription.past_due':
        await this.handleSubscriptionPastDue(event);
        break;
      default:
        this.logger.debug(`Unhandled webhook event type: ${event.eventType}`);
    }
  }

  /**
   * Handle transaction.completed event (one-time purchase)
   */
  private async handleTransactionCompleted(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleTransactionCompletedData;

    this.logger.log(`Processing transaction.completed: ${data.id}`);

    // Extract auth0_user_id from custom data
    const auth0UserId = data.customData?.auth0_user_id;
    if (!auth0UserId) {
      throw new Error('No auth0_user_id in transaction custom data');
    }

    // Get price ID from first item (can be at items[0].priceId or items[0].price.id)
    const priceId = data.items[0]?.priceId || data.items[0]?.price?.id;
    if (!priceId) {
      this.logger.error(
        `No price ID found in transaction items: ${JSON.stringify(data.items)}`,
      );
      throw new Error('No price ID in transaction items');
    }

    // Check if this is a subscription price ID
    // Subscription transactions are handled by subscription.created event
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');
    const subscriptionPriceIds = Object.values(
      paddleConfig?.subscriptionPriceIds || {},
    ).filter(Boolean);

    if (subscriptionPriceIds.includes(priceId)) {
      this.logger.log(
        `Skipping transaction.completed for subscription price ID ${priceId} (transaction ${data.id})`,
      );
      return;
    }

    // Get amount from the transaction details, which is the source of truth
    const creditAmount = parseInt(data.details.totals.total, 10);
    if (isNaN(creditAmount)) {
      throw new Error(
        `Invalid transaction total amount: ${data.details.totals.total}`,
      );
    }

    // Add balance
    await this.billingService.addBalance(auth0UserId, creditAmount, {
      description: `One-time purchase: $${(creditAmount / 100).toFixed(2)}`,
      paddleTransactionId: data.id,
    });

    this.logger.log(
      `Added ${creditAmount} cents to user ${auth0UserId} from transaction ${data.id}`,
    );
  }

  /**
   * Handle transaction.refunded event
   */
  private async handleTransactionRefunded(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleTransactionRefundedData;

    this.logger.log(`Processing transaction.refunded: ${data.id}`);

    // Extract auth0_user_id
    const auth0UserId = data.customData?.auth0_user_id;
    if (!auth0UserId) {
      throw new Error('No auth0_user_id in refund custom data');
    }

    // Parse refund amount (Paddle sends as string in cents format like "1000")
    const refundAmountCents = parseInt(data.details.totals.total, 10);
    if (isNaN(refundAmountCents)) {
      throw new Error('Invalid refund amount');
    }

    // Process refund (deduct amount with REFUND transaction type)
    await this.billingService.refundBalance(auth0UserId, refundAmountCents, {
      description: `Refund for transaction ${data.id}`,
      paddleTransactionId: data.id,
    });

    this.logger.log(
      `Processed refund of ${refundAmountCents} cents for user ${auth0UserId} (transaction ${data.id})`,
    );
  }

  /**
   * Handle subscription.created event
   */
  private async handleSubscriptionCreated(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.created: ${data.id}`);

    // Extract auth0_user_id
    const auth0UserId = data.customData?.auth0_user_id;
    if (!auth0UserId) {
      throw new Error('No auth0_user_id in subscription custom data');
    }

    // Get price ID and determine tier
    const priceId = data.items[0]?.price.id;
    const tier = this.getTierFromPriceId(priceId);
    const creditsCents = this.priceIdToAmountMap.get(priceId) || 0;

    this.logger.log(
      `Subscription details - Price ID: ${priceId}, Tier: ${tier}, Credits: ${creditsCents} cents`,
    );

    // Create subscription record
    await this.prisma.subscription.upsert({
      where: { paddle_subscription_id: data.id },
      create: {
        paddle_subscription_id: data.id,
        auth0_user_id: auth0UserId,
        paddle_plan_id: priceId,
        status: this.subscriptionService.mapPaddleStatus(data.status),
        tier,
        current_period_start: new Date(data.currentBillingPeriod.startsAt),
        current_period_end: new Date(data.currentBillingPeriod.endsAt),
      },
      update: {
        paddle_plan_id: priceId,
        status: this.subscriptionService.mapPaddleStatus(data.status),
        tier,
        current_period_start: new Date(data.currentBillingPeriod.startsAt),
        current_period_end: new Date(data.currentBillingPeriod.endsAt),
      },
    });

    // Check if initial credits have already been granted (idempotency check)
    const existingInitialCredit = await this.prisma.transaction.findFirst({
      where: {
        paddle_subscription_id: data.id,
        type: 'SUBSCRIPTION_CREDIT',
        description: {
          contains: 'Initial monthly credits',
        },
      },
    });

    if (existingInitialCredit) {
      this.logger.log(
        `Initial credits already granted for subscription ${data.id}, skipping`,
      );
      return;
    }

    // Add initial monthly credits
    if (creditsCents > 0) {
      await this.billingService.addBalance(auth0UserId, creditsCents, {
        description: `${tier} subscription - Initial monthly credits`,
        paddleSubscriptionId: data.id,
      });

      this.logger.log(
        `Added ${creditsCents} cents initial credits for subscription ${data.id}`,
      );
    } else {
      this.logger.warn(
        `Skipping credit addition for subscription ${data.id} - creditsCents is ${creditsCents}`,
      );
    }
  }

  /**
   * Handle subscription.activated event (renewal or initial activation)
   */
  private async handleSubscriptionActivated(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.activated: ${data.id}`);

    // Check if subscription exists, if not create it (handles race condition with subscription.created)
    const existingSubscription = await this.prisma.subscription.findUnique({
      where: { paddle_subscription_id: data.id },
    });

    if (!existingSubscription) {
      this.logger.warn(
        `Subscription ${data.id} not found during activation, creating it first. This can happen if 'activated' webhook arrives before 'created'.`,
      );
      await this.handleSubscriptionCreated(event);
      return;
    }

    const eventPeriodStart = new Date(data.currentBillingPeriod.startsAt);

    // This is a renewal if the new billing period starts after the one we have on record
    if (eventPeriodStart > existingSubscription.current_period_start) {
      this.logger.log(`Processing renewal for subscription ${data.id}`);

      const priceId = data.items[0]?.price.id;
      const creditsCents = this.priceIdToAmountMap.get(priceId) || 0;

      if (creditsCents > 0) {
        await this.billingService.addBalance(
          existingSubscription.auth0_user_id,
          creditsCents,
          {
            description: `${existingSubscription.tier} subscription - Monthly credits for ${new Date().toLocaleDateString()}`,
            paddleSubscriptionId: data.id,
          },
        );

        this.logger.log(
          `Added ${creditsCents} cents monthly credits for subscription ${data.id}`,
        );
      }
    } else {
      this.logger.log(
        `Skipping credit addition for initial activation of subscription ${data.id}.`,
      );
    }

    // Always update the subscription's period and status to keep it current
    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: {
        current_period_start: new Date(data.currentBillingPeriod.startsAt),
        current_period_end: new Date(data.currentBillingPeriod.endsAt),
        status: SubscriptionStatus.ACTIVE,
      },
    });
  }

  /**
   * Handle subscription.updated event (tier changes and cancellation scheduling)
   */
  private async handleSubscriptionUpdated(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.updated: ${data.id}`);

    // Get existing subscription
    const existingSubscription = await this.prisma.subscription.findUnique({
      where: { paddle_subscription_id: data.id },
    });

    if (!existingSubscription) {
      this.logger.warn(
        `Subscription ${data.id} not found, creating new record`,
      );
      await this.handleSubscriptionCreated(event);
      return;
    }

    // Get new price ID and tier
    const newPriceId = data.items[0]?.price.id;
    const newTier = this.getTierFromPriceId(newPriceId);
    const oldTier = existingSubscription.tier;

    // Check if subscription is scheduled for cancellation
    const isCanceledAtPeriodEnd = data.scheduledChange?.action === 'cancel';

    // Check if local data is newer (from immediate API updates)
    // If webhook occurred before the last local update, skip to avoid overwriting
    const webhookTime = new Date(event.occurredAt);
    if (existingSubscription.updated_at > webhookTime) {
      this.logger.log(
        `Skipping webhook update for ${data.id} - local data is newer (local: ${existingSubscription.updated_at.toISOString()}, webhook: ${webhookTime.toISOString()})`,
      );
      return;
    }

    // Update subscription record
    const updateData: {
      paddle_plan_id: string;
      tier: SubscriptionTier;
      status: SubscriptionStatus;
      cancel_at_period_end: boolean;
      canceled_at?: Date | null;
    } = {
      paddle_plan_id: newPriceId,
      tier: newTier,
      status: this.subscriptionService.mapPaddleStatus(data.status),
      cancel_at_period_end: isCanceledAtPeriodEnd,
    };

    if (isCanceledAtPeriodEnd) {
      // A cancellation has been scheduled
      updateData.canceled_at = new Date();
    } else if (
      data.scheduledChange === null &&
      existingSubscription.cancel_at_period_end
    ) {
      // A scheduled cancellation has been removed (reactivation)
      updateData.canceled_at = null;
    }
    // For other updates (e.g., plan changes), we don't touch `canceled_at`

    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: updateData,
    });

    // Handle tier change
    if (newTier !== oldTier) {
      await this.handleTierChange(
        existingSubscription.auth0_user_id,
        data.id,
        oldTier,
        newTier,
        newPriceId,
      );
    }

    this.logger.log(
      `Updated subscription ${data.id} from ${oldTier} to ${newTier}${isCanceledAtPeriodEnd ? ' (scheduled for cancellation)' : ''}`,
    );
  }

  /**
   * Handle tier change (upgrade or downgrade)
   */
  private async handleTierChange(
    auth0UserId: string,
    subscriptionId: string,
    oldTier: SubscriptionTier,
    newTier: SubscriptionTier,
    newPriceId: string,
  ): Promise<void> {
    const tierOrder = [
      SubscriptionTier.FREE,
      SubscriptionTier.BASIC,
      SubscriptionTier.STANDARD,
      SubscriptionTier.PREMIUM,
      SubscriptionTier.PRO,
    ];

    const oldTierIndex = tierOrder.indexOf(oldTier);
    const newTierIndex = tierOrder.indexOf(newTier);

    if (newTierIndex > oldTierIndex) {
      // Upgrade - add prorated credits immediately
      const newCreditsCents = this.priceIdToAmountMap.get(newPriceId) || 0;

      if (newCreditsCents > 0) {
        // For simplicity, add full month's credits on upgrade
        // In production, you might want to calculate prorated amount
        await this.billingService.addBalance(auth0UserId, newCreditsCents, {
          description: `Subscription upgrade to ${newTier} - Prorated credits`,
          paddleSubscriptionId: subscriptionId,
        });

        this.logger.log(
          `Added ${newCreditsCents} cents for upgrade to ${newTier}`,
        );
      }
    } else if (newTierIndex < oldTierIndex) {
      // Downgrade - don't remove existing balance
      this.logger.log(
        `Subscription downgraded to ${newTier}, user keeps existing balance`,
      );
    }
  }

  /**
   * Handle subscription.canceled event (final cancellation at period end)
   */
  private async handleSubscriptionCanceled(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.canceled: ${data.id}`);

    // Get subscription to find user
    const subscription = await this.prisma.subscription.findUnique({
      where: { paddle_subscription_id: data.id },
      select: { auth0_user_id: true },
    });

    if (!subscription) {
      this.logger.warn(
        `Subscription ${data.id} not found during cancellation`,
      );
      return;
    }

    // Clear subscription credits (keeps purchased credits)
    const clearedAmount = await this.billingService.clearSubscriptionCredits(
      subscription.auth0_user_id,
      data.id,
    );

    // Update subscription status to fully canceled
    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: {
        status: SubscriptionStatus.CANCELED,
        cancel_at_period_end: false, // No longer pending, it's actually canceled now
        canceled_at: new Date(),
      },
    });

    this.logger.log(
      `Subscription ${data.id} fully canceled. Cleared ${clearedAmount.toString()} cents of subscription credits. User keeps purchased credits.`,
    );
  }

  /**
   * Handle subscription.paused event
   */
  private async handleSubscriptionPaused(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.paused: ${data.id}`);

    // Update subscription status
    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: {
        status: SubscriptionStatus.CANCELED, // Using CANCELED for paused state
      },
    });

    this.logger.log(`Subscription ${data.id} paused`);
  }

  /**
   * Handle subscription.resumed event
   */
  private async handleSubscriptionResumed(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.resumed: ${data.id}`);

    // Update subscription status
    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: {
        status: SubscriptionStatus.ACTIVE,
      },
    });

    this.logger.log(`Subscription ${data.id} resumed`);
  }

  /**
   * Handle subscription.past_due event
   */
  private async handleSubscriptionPastDue(
    event: PaddleWebhookEvent,
  ): Promise<void> {
    const data = event.data as PaddleSubscriptionData;

    this.logger.log(`Processing subscription.past_due: ${data.id}`);

    // Get subscription to find user
    const subscription = await this.prisma.subscription.findUnique({
      where: { paddle_subscription_id: data.id },
      select: { auth0_user_id: true },
    });

    if (!subscription) {
      this.logger.warn(`Subscription ${data.id} not found during past_due`);
      return;
    }

    // Clear subscription credits when payment fails
    const clearedAmount = await this.billingService.clearSubscriptionCredits(
      subscription.auth0_user_id,
      data.id,
    );

    // Update subscription status
    await this.prisma.subscription.update({
      where: { paddle_subscription_id: data.id },
      data: {
        status: SubscriptionStatus.PASTDUE,
      },
    });

    this.logger.log(
      `Subscription ${data.id} is past due. Cleared ${clearedAmount.toString()} cents of subscription credits. User keeps purchased credits.`,
    );
  }

  /**
   * Determine subscription tier from price ID
   */
  private getTierFromPriceId(priceId: string): SubscriptionTier {
    const subscriptionConfig =
      this.configService.get<SubscriptionConfiguration>('subscription');
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!subscriptionConfig || !paddleConfig) {
      this.logger.error('Subscription or Paddle configuration not found');
      return SubscriptionTier.FREE;
    }

    // Find the tier that matches this price ID
    for (const tierConfig of subscriptionConfig.tiers) {
      if (tierConfig.priceIdKey) {
        const tierPriceId =
          paddleConfig.subscriptionPriceIds[tierConfig.priceIdKey];
        if (tierPriceId === priceId) {
          return tierConfig.tier;
        }
      }
    }

    // Default to FREE if no match found
    this.logger.warn(`No tier found for price ID: ${priceId}`);
    return SubscriptionTier.FREE;
  }
}
