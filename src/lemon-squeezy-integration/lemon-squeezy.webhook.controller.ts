import {
  Controller,
  Post,
  Req,
  Headers,
  HttpCode,
  HttpStatus,
  Logger,
  BadRequestException,
  UnauthorizedException,
  InternalServerErrorException,
  ConflictException,
} from '@nestjs/common';
import { createHash } from 'crypto';
import type { Request } from 'express';
import { LemonSqueezyService } from './lemon-squeezy.service';
import {
  BillingService,
  type CumulativeRefund,
} from '../billing/billing.service';
import { PrismaService } from '../database/prisma.service';
import type {
  LemonSqueezyWebhookEvent,
  OrderCreatedEvent,
  OrderRefundedEvent,
  SubscriptionCreatedEvent,
  SubscriptionUpdatedEvent,
  SubscriptionCancelledEvent,
  SubscriptionResumedEvent,
  SubscriptionPausedEvent,
  SubscriptionPaymentSuccessEvent,
  SubscriptionPaymentFailedEvent,
  SubscriptionPaymentRefundedEvent,
} from './types/webhook-events';
import { ConfigService } from '@nestjs/config';
import type { LemonSqueezyConfiguration } from '../config/lemon-squeezy.config';
import { normalizeTierName } from '../config/lemon-squeezy.config';
import { SubscriptionTier } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/client';
import { IdempotencyHelper } from '../common/utils/idempotency.helper';

// A PENDING event older than this is a run that crashed, and may be retried.
// Lemon Squeezy redelivers a non-200 answer up to three times, backing off
// exponentially (its docs give 5, 25 and 125 seconds), so the last retry comes
// about 155 seconds after the first delivery: a run that died at once is
// reclaimed by that retry, and a younger PENDING row is answered with a 409.
// Running an event twice is safe: its credits are keyed.
const PENDING_RECLAIM_MS = 60 * 1000;

@Controller('webhooks/lemon-squeezy')
export class LemonSqueezyWebhookController {
  private readonly logger = new Logger(LemonSqueezyWebhookController.name);

  constructor(
    private readonly lemonSqueezyService: LemonSqueezyService,
    private readonly billingService: BillingService,
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Main webhook handler endpoint
   * Receives webhook events from Lemon Squeezy
   */
  @Post()
  @HttpCode(HttpStatus.OK)
  async handleWebhook(
    @Req() req: Request & { rawBody?: string },
    @Headers('x-signature') signature: string,
  ): Promise<{ received: boolean }> {
    const startTime = Date.now();

    // Get raw body for signature verification
    const rawBody = req.rawBody ?? JSON.stringify(req.body);

    this.logger.log('Webhook received from Lemon Squeezy');

    // Verify webhook signature
    if (!signature) {
      this.logger.warn('Webhook received without signature header');
      throw new UnauthorizedException('Missing webhook signature');
    }

    let isValid: boolean;
    try {
      isValid = this.lemonSqueezyService.verifyWebhookSignature(
        rawBody,
        signature,
      );
    } catch (error) {
      this.logger.error(
        'Error verifying webhook signature',
        error instanceof Error ? error.stack : String(error),
      );
      throw new UnauthorizedException('Invalid webhook signature');
    }

    if (!isValid) {
      this.logger.warn('Webhook signature verification failed');
      throw new UnauthorizedException('Invalid webhook signature');
    }

    this.logger.log('Webhook signature verified successfully');

    // Parse webhook event
    let event: LemonSqueezyWebhookEvent;
    try {
      event = this.lemonSqueezyService.unmarshalWebhook(rawBody, signature);
    } catch (error) {
      this.logger.error(
        'Error parsing webhook event',
        error instanceof Error ? error.stack : String(error),
      );
      throw new BadRequestException('Invalid webhook payload');
    }

    const eventId = event.data.id;
    const eventType = event.meta.event_name;
    const eventKey = this.buildEventKey(event, rawBody);

    this.logger.log(`Processing webhook event: ${eventType} (ID: ${eventId})`);

    // Check idempotency
    const isNewEvent = await this.ensureIdempotency(eventKey);
    if (!isNewEvent) {
      this.logger.log(
        `Event ${eventKey} already processed, skipping (idempotent)`,
      );
      return { received: true };
    }

    // Route to appropriate handler with error recovery
    await this.handleWebhookWithErrorRecovery(eventKey, async () => {
      switch (eventType) {
        case 'order_created':
          await this.handleOrderCreated(event as OrderCreatedEvent);
          break;
        case 'order_refunded':
          await this.handleOrderRefunded(event as OrderRefundedEvent);
          break;
        case 'subscription_created':
          await this.handleSubscriptionCreated(
            event as SubscriptionCreatedEvent,
          );
          break;
        case 'subscription_updated':
          await this.handleSubscriptionUpdated(
            event as SubscriptionUpdatedEvent,
          );
          break;
        case 'subscription_cancelled':
          await this.handleSubscriptionCancelled(
            event as SubscriptionCancelledEvent,
          );
          break;
        case 'subscription_resumed':
          await this.handleSubscriptionResumed(
            event as SubscriptionResumedEvent,
          );
          break;
        case 'subscription_paused':
          await this.handleSubscriptionPaused(event as SubscriptionPausedEvent);
          break;
        case 'subscription_payment_success':
          await this.handleSubscriptionPaymentSuccess(
            event as SubscriptionPaymentSuccessEvent,
          );
          break;
        case 'subscription_payment_failed':
          await this.handleSubscriptionPaymentFailed(
            event as SubscriptionPaymentFailedEvent,
          );
          break;
        case 'subscription_expired':
          await this.handleSubscriptionExpired(event);
          break;
        case 'subscription_unpaused':
          await this.handleSubscriptionUnpaused(event);
          break;
        case 'subscription_payment_recovered':
          await this.handleSubscriptionPaymentRecovered(
            event as SubscriptionPaymentSuccessEvent,
          );
          break;
        case 'subscription_payment_refunded':
          await this.handleSubscriptionPaymentRefunded(
            event as SubscriptionPaymentRefundedEvent,
          );
          break;
        case 'subscription_plan_changed':
          await this.handleSubscriptionPlanChanged(event);
          break;
        case 'dispute_created':
          this.handleDisputeCreated(event);
          break;
        case 'dispute_resolved':
          this.handleDisputeResolved(event);
          break;
        case 'customer_updated':
          // Log but don't process - we don't sync customer data
          this.logger.log(`Customer updated event received: ${eventId}`);
          break;
        case 'affiliate_activated':
          // Log but don't process - affiliate system not implemented
          this.logger.log(`Affiliate activated event received: ${eventId}`);
          break;
        default:
          this.logger.warn(`Unhandled webhook event type: ${eventType}`);
      }
    });

    const processingTime = Date.now() - startTime;
    this.logger.log(
      `Webhook event ${eventId} processed successfully in ${processingTime}ms`,
    );

    return { received: true };
  }

  /**
   * Build the idempotency key for a webhook delivery.
   * `data.id` is the id of the resource (subscription, order, invoice), so it is
   * shared by every event about it and can't identify an event on its own. The
   * event name and the resource's `updated_at` tell one event from the next; a
   * redelivery carries the same values. Without `updated_at`, hash the body.
   */
  private buildEventKey(
    event: LemonSqueezyWebhookEvent,
    rawBody: string,
  ): string {
    const updatedAt = event.data.attributes?.updated_at;
    const version =
      typeof updatedAt === 'string' && updatedAt
        ? updatedAt
        : createHash('sha256').update(rawBody).digest('hex');

    return `${event.meta.event_name}:${event.data.id}:${version}`;
  }

  /**
   * Ensure webhook event is processed only once (idempotency)
   * Uses atomic database constraint to prevent race conditions
   * @param eventId The idempotency key built by buildEventKey
   * @returns true if event is new, false if already processed
   * @throws ConflictException if another run still holds the event
   */
  private async ensureIdempotency(eventId: string): Promise<boolean> {
    try {
      await this.prisma.processedLemonSqueezyEvent.create({
        data: {
          event_id: eventId,
          status: 'PENDING',
          received_at: new Date(),
        },
      });

      this.logger.log(`Event ${eventId} marked as PENDING`);
      return true;
    } catch (error) {
      // P2002 = Unique constraint violation
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code: string }).code === 'P2002'
      ) {
        // Reclaim atomically: a FAILED event, or a PENDING one old enough that
        // its run must have crashed. COMPLETED and in-progress events stay put.
        const staleBefore = new Date(Date.now() - PENDING_RECLAIM_MS);
        const reclaimed =
          await this.prisma.processedLemonSqueezyEvent.updateMany({
            where: {
              event_id: eventId,
              OR: [
                { status: 'FAILED' },
                { status: 'PENDING', received_at: { lt: staleBefore } },
              ],
            },
            data: {
              status: 'PENDING',
              error_message: null,
              received_at: new Date(),
              processed_at: null,
            },
          });

        if (reclaimed.count === 1) {
          this.logger.log(`Event ${eventId} is being retried`);
          return true;
        }

        const existing =
          await this.prisma.processedLemonSqueezyEvent.findUnique({
            where: { event_id: eventId },
            select: { status: true },
          });
        if (existing?.status === 'PENDING') {
          // Not a 200: that would end Lemon Squeezy's retries, and the run
          // that holds the row may have crashed
          this.logger.log(
            `Event ${eventId} is in progress, answering 409 so it is redelivered`,
          );
          throw new ConflictException('Webhook event is being processed');
        }

        this.logger.log(`Event ${eventId} already completed, skipping`);
        return false;
      }

      this.logger.error(
        `Error checking idempotency for event ${eventId}`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Mark webhook event as successfully processed
   * @param eventId The unique event ID
   */
  private async markEventProcessed(eventId: string): Promise<void> {
    try {
      await this.prisma.processedLemonSqueezyEvent.update({
        where: { event_id: eventId },
        data: {
          status: 'COMPLETED',
          processed_at: new Date(),
        },
      });

      this.logger.log(`Event ${eventId} marked as COMPLETED`);
    } catch (error) {
      this.logger.error(
        `Error marking event ${eventId} as processed`,
        error instanceof Error ? error.stack : String(error),
      );
      throw error;
    }
  }

  /**
   * Mark webhook event as failed with error details
   * @param eventId The unique event ID
   * @param error The error that occurred
   */
  private async markEventFailed(eventId: string, error: Error): Promise<void> {
    try {
      await this.prisma.processedLemonSqueezyEvent.update({
        where: { event_id: eventId },
        data: {
          status: 'FAILED',
          error_message: error.message,
          processed_at: new Date(),
        },
      });

      this.logger.error(`Event ${eventId} marked as FAILED: ${error.message}`);
    } catch (updateError) {
      this.logger.error(
        `Error marking event ${eventId} as failed`,
        updateError instanceof Error ? updateError.stack : String(updateError),
      );
    }
  }

  /**
   * Wrap event handler execution with error recovery
   * @param eventId The unique event ID
   * @param handler The event handler function
   */
  private async handleWebhookWithErrorRecovery(
    eventId: string,
    handler: () => Promise<void>,
  ): Promise<void> {
    try {
      await handler();
      await this.markEventProcessed(eventId);
    } catch (error) {
      this.logger.error(
        `Failed to process webhook event ${eventId}`,
        error instanceof Error ? error.stack : String(error),
      );

      await this.markEventFailed(eventId, error as Error);

      // A 5xx makes Lemon Squeezy redeliver; ensureIdempotency reclaims FAILED events
      throw new InternalServerErrorException('Webhook processing failed');
    }
  }

  /**
   * Handle order_created webhook event
   * Creates transaction and adds credits to user balance
   */
  private async handleOrderCreated(event: OrderCreatedEvent): Promise<void> {
    const auth0UserId = event.meta.custom_data?.auth0_user_id;
    const orderId = event.data.id;
    const variantId =
      event.data.attributes.first_order_item.variant_id.toString();

    this.logger.log(
      `Processing order_created: Order ${orderId}, Variant ${variantId}`,
    );

    if (!auth0UserId) {
      throw new Error('Missing auth0_user_id in order custom data');
    }

    // Look up credit amount from configuration
    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    // Check if this is a one-time purchase or subscription order
    const oneTimeVariant = config.oneTimeVariants.find(
      (v) => v.variantId === variantId,
    );

    if (oneTimeVariant) {
      // Handle one-time purchase
      const creditsCents = oneTimeVariant.amountCents;

      // Generate idempotency key
      const idempotencyKey = IdempotencyHelper.forOrder(orderId, 'credit');

      this.logger.log(
        `Adding ${creditsCents} cents for one-time purchase order ${orderId} with idempotency key ${idempotencyKey}`,
      );

      // Create transaction and add credits
      const result = await this.billingService.addBalance(
        auth0UserId,
        creditsCents,
        {
          description: `One-time purchase - Order ${orderId}`,
          lemonSqueezyOrderId: orderId,
          idempotencyKey,
        },
      );

      if (result.created) {
        this.logger.log(`Successfully processed order_created`);
      } else {
        this.logger.log(`Order ${orderId} already processed (idempotent)`);
      }
    } else {
      // Check if this is a subscription order
      const subscriptionVariant = config.subscriptionVariants.find(
        (v) => v.variantId === variantId,
      );

      if (subscriptionVariant) {
        // This is a subscription order - credits will be handled by subscription_created event
        this.logger.log(
          `Order ${orderId} is for subscription variant ${variantId} - credits will be handled by subscription_created event`,
        );
      } else {
        // Unknown variant
        throw new Error(`Unknown variant ID: ${variantId}`);
      }
    }
  }

  /**
   * Handle order_refunded webhook event
   * Creates refund transaction and deducts credits
   */
  private async handleOrderRefunded(event: OrderRefundedEvent): Promise<void> {
    const auth0UserId = event.meta.custom_data?.auth0_user_id;
    const orderId = event.data.id;
    const { refunded_amount: refundedAmount, total } = event.data.attributes;
    const variantId =
      event.data.attributes.first_order_item.variant_id.toString();

    this.logger.log(
      `Processing order_refunded: Order ${orderId}, Refunded ${refundedAmount} of ${total}`,
    );

    if (!auth0UserId) {
      throw new Error('Missing auth0_user_id in order custom data');
    }

    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    const oneTimeVariant = config.oneTimeVariants.find(
      (v) => v.variantId === variantId,
    );

    if (!oneTimeVariant) {
      if (!config.subscriptionVariants.some((v) => v.variantId === variantId)) {
        throw new Error(`Unknown variant ID: ${variantId}`);
      }

      // The order of a subscription is its first payment. Lemon Squeezy may
      // report that refund as this event or as subscription_payment_refunded
      // (the docs don't say which), so both take it under the same keys. The
      // order object names no subscription: the user's latest on the variant.
      // plan_id follows every plan change, so after one the variant of the
      // first order matches nothing: fall back to the user's latest.
      const subscriptionId = (
        (await this.prisma.subscription.findFirst({
          where: { auth0_user_id: auth0UserId, plan_id: variantId },
          orderBy: { created_at: 'desc' },
          select: { subscription_id: true },
        })) ??
        (await this.prisma.subscription.findFirst({
          where: { auth0_user_id: auth0UserId },
          orderBy: { created_at: 'desc' },
          select: { subscription_id: true },
        }))
      )?.subscription_id;
      if (!subscriptionId) {
        throw new Error(`No subscription found for refunded order ${orderId}`);
      }

      await this.refundSubscriptionPayment({
        subscriptionId,
        initialPayment: true,
        renewal: false,
        refundedAmount,
        total,
        description: `Refund for order ${orderId}`,
      });
      return;
    }

    const prefix = `order:${orderId}:refund:`;
    // What the purchase granted, not today's amount for the variant
    const purchase = await this.prisma.transaction.findFirst({
      where: { order_id: orderId },
      select: { amount_cents: true },
    });

    // No lemonSqueezyOrderId: transactions.order_id is unique and the
    // purchase transaction already holds it
    const result = await this.billingService.refundBalance(
      auth0UserId,
      this.refundTarget(
        purchase?.amount_cents ?? oneTimeVariant.amountCents,
        refundedAmount,
        total,
        prefix,
      ),
      {
        description: `Refund for order ${orderId}`,
        idempotencyKey: `${prefix}${refundedAmount}`,
      },
    );

    if (result.created) {
      this.logger.log(
        `Successfully processed order_refunded, took back ${result.refundedCents.toString()} cents`,
      );
    } else {
      this.logger.log(`Order ${orderId} refund already processed (idempotent)`);
    }
  }

  /**
   * Handle subscription_created webhook event
   * Creates subscription record in database and adds initial credits
   */
  private async handleSubscriptionCreated(
    event: SubscriptionCreatedEvent,
  ): Promise<void> {
    const auth0UserId = event.meta.custom_data?.auth0_user_id;
    const subscriptionId = event.data.id;
    const variantId = event.data.attributes.variant_id.toString();
    const status = event.data.attributes.status;
    const renewsAt = event.data.attributes.renews_at;
    const createdAt = event.data.attributes.created_at;

    this.logger.log(
      `Processing subscription_created: Subscription ${subscriptionId}, Variant ${variantId}`,
    );

    if (!auth0UserId) {
      throw new Error('Missing auth0_user_id in subscription custom data');
    }

    // Map variant ID to subscription tier
    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    const variantConfig = config.subscriptionVariants.find(
      (v) => v.variantId === variantId,
    );

    if (!variantConfig) {
      throw new Error(`Unknown subscription variant ID: ${variantId}`);
    }

    const tier = normalizeTierName(variantConfig.tier);
    const creditsCents = variantConfig.creditsCents;

    // Map Lemon Squeezy status to our status enum
    const mappedStatus = this.mapLemonSqueezyStatus(status);

    this.logger.log(
      `Creating subscription: Tier ${tier}, Status ${mappedStatus}, Credits ${creditsCents}`,
    );

    // Create subscription record
    // Upsert: a retried event may find the row already written by a run that
    // failed after this step
    await this.prisma.subscription.upsert({
      where: { subscription_id: subscriptionId },
      create: {
        auth0_user_id: auth0UserId,
        subscription_id: subscriptionId,
        plan_id: variantId,
        tier,
        status: mappedStatus,
        current_period_start: new Date(createdAt),
        current_period_end: renewsAt ? new Date(renewsAt) : new Date(),
        cancel_at_period_end: false,
        current_period_credits_cents: new Decimal(0),
      },
      update: {},
    });

    // Add initial monthly credits with idempotency
    if (creditsCents > 0) {
      // Generate idempotency key using subscription creation timestamp
      const idempotencyKey = IdempotencyHelper.forSubscription(
        subscriptionId,
        'initial',
        new Date(createdAt),
      );

      this.logger.log(
        `Adding ${creditsCents} cents initial credits with idempotency key ${idempotencyKey}`,
      );

      const result = await this.billingService.addBalance(
        auth0UserId,
        creditsCents,
        {
          description: `${tier} subscription - Initial monthly credits`,
          lemonSqueezySubscriptionId: subscriptionId,
          idempotencyKey,
        },
      );

      if (result.created) {
        this.logger.log(
          `Added ${creditsCents} cents initial credits for subscription ${subscriptionId}`,
        );
      } else {
        this.logger.log(
          `Initial credits already granted for subscription ${subscriptionId} (idempotent)`,
        );
      }
    } else {
      this.logger.warn(
        `Skipping credit addition for subscription ${subscriptionId} - creditsCents is ${creditsCents}`,
      );
    }

    this.logger.log(`Successfully created subscription`);
  }

  /**
   * Handle subscription_updated webhook event
   * Updates subscription record with new status, plan, or renewal dates.
   * A plan change grants no credits here: the payment of its invoice does.
   */
  private async handleSubscriptionUpdated(
    event: SubscriptionUpdatedEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;
    const variantId = event.data.attributes.variant_id.toString();
    const status = event.data.attributes.status;
    const renewsAt = event.data.attributes.renews_at;
    const endsAt = event.data.attributes.ends_at;
    const cancelled = event.data.attributes.cancelled;

    this.logger.log(
      `Processing subscription_updated: Subscription ${subscriptionId}, Status ${status}`,
    );

    // Get existing subscription
    const existingSubscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: subscriptionId },
    });

    if (!existingSubscription) {
      // Deleting an account cancels its subscription and removes the row, and
      // Lemon Squeezy then sends this update. A row for the gone user would
      // fail the foreign key and the event would be retried for good.
      const eventUserId = event.meta.custom_data?.auth0_user_id;
      if (eventUserId) {
        const user = await this.prisma.appUser.findUnique({
          where: { auth0_user_id: eventUserId },
          select: { auth0_user_id: true },
        });
        if (!user) {
          this.logger.warn(
            `Subscription ${subscriptionId} not found and its user no longer exists, ignoring`,
          );
          return;
        }
      }

      this.logger.warn(
        `Subscription ${subscriptionId} not found, creating new record`,
      );
      await this.handleSubscriptionCreated(
        event as unknown as SubscriptionCreatedEvent,
      );
      return;
    }

    // Map variant ID to subscription tier
    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    const variantConfig = config.subscriptionVariants.find(
      (v) => v.variantId === variantId,
    );

    if (!variantConfig) {
      throw new Error(`Unknown subscription variant ID: ${variantId}`);
    }

    const newTier = normalizeTierName(variantConfig.tier);
    const oldTier = existingSubscription.tier;
    const mappedStatus = this.mapLemonSqueezyStatus(status);

    // Check if subscription is scheduled for cancellation. An expired one has
    // already ended, so it is not "scheduled" any more.
    const isCanceledAtPeriodEnd =
      cancelled && endsAt !== null && mappedStatus !== 'CANCELED';

    // Prepare update data
    const updateData: {
      tier: SubscriptionTier;
      status: 'ACTIVE' | 'CANCELED' | 'TRIALING' | 'PASTDUE' | 'INCOMPLETE';
      plan_id: string;
      current_period_start?: Date;
      current_period_end?: Date;
      cancel_at_period_end: boolean;
      canceled_at?: Date | null;
    } = {
      tier: newTier,
      status: mappedStatus,
      plan_id: variantId,
      // A cancelled subscription has no renewal, it runs until ends_at
      current_period_end:
        isCanceledAtPeriodEnd && endsAt
          ? new Date(endsAt)
          : renewsAt
            ? new Date(renewsAt)
            : undefined,
      cancel_at_period_end: isCanceledAtPeriodEnd,
    };

    // The app's own plan change writes plan_id first, so a different plan_id
    // here is a change made in Lemon Squeezy's customer portal. A new billing
    // interval starts a new period.
    if (existingSubscription.plan_id !== variantId) {
      const oldInterval = config.subscriptionVariants.find(
        (v) => v.variantId === existingSubscription.plan_id,
      )?.billingIntervalMonths;
      if (
        oldInterval !== undefined &&
        oldInterval !== variantConfig.billingIntervalMonths
      ) {
        updateData.current_period_start = new Date(
          event.data.attributes.updated_at ?? Date.now(),
        );
      }
    }

    if (isCanceledAtPeriodEnd && !existingSubscription.canceled_at) {
      // A cancellation has been scheduled
      updateData.canceled_at = new Date();
    } else if (!cancelled && existingSubscription.cancel_at_period_end) {
      // A scheduled cancellation has been removed (reactivation)
      updateData.canceled_at = null;
    }

    // Update subscription record
    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: updateData,
    });

    this.logger.log(
      `Successfully updated subscription ${subscriptionId} from ${oldTier} to ${newTier}${isCanceledAtPeriodEnd ? ' (scheduled for cancellation)' : ''}`,
    );
  }

  /**
   * Handle subscription_cancelled webhook event
   * Marks the subscription to end at its period end; its credits stay until then
   */
  private async handleSubscriptionCancelled(
    event: SubscriptionCancelledEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;
    const endsAt = event.data.attributes.ends_at;

    this.logger.log(
      `Processing subscription_cancelled: Subscription ${subscriptionId}`,
    );

    // Get subscription to find user
    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: subscriptionId },
      select: { auth0_user_id: true },
    });

    if (!subscription) {
      this.logger.warn(
        `Subscription ${subscriptionId} not found during cancellation`,
      );
      return;
    }

    // Lemon Squeezy sends this when the user cancels, while the paid period is
    // still running (ends_at is in the future). The status stays as it is, so the
    // user keeps the plan and its credits until then; subscription_expired ends it.
    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        cancel_at_period_end: true,
        canceled_at: new Date(),
        current_period_end: endsAt ? new Date(endsAt) : undefined,
      },
    });

    this.logger.log(
      `Subscription ${subscriptionId} cancelled, ends ${endsAt ?? 'at period end'}. Credits stay until it expires.`,
    );
  }

  /**
   * Handle subscription_resumed webhook event
   * Reactivates a cancelled subscription
   */
  private async handleSubscriptionResumed(
    event: SubscriptionResumedEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;
    const status = event.data.attributes.status;
    const renewsAt = event.data.attributes.renews_at;

    this.logger.log(
      `Processing subscription_resumed: Subscription ${subscriptionId}`,
    );

    const mappedStatus = this.mapLemonSqueezyStatus(status);

    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        status: mappedStatus,
        cancel_at_period_end: false,
        canceled_at: null,
        current_period_end: renewsAt ? new Date(renewsAt) : undefined,
      },
    });

    this.logger.log(`Successfully resumed subscription ${subscriptionId}`);
  }

  /**
   * Handle subscription_paused webhook event
   * Pauses an active subscription
   */
  private async handleSubscriptionPaused(
    event: SubscriptionPausedEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;

    this.logger.log(
      `Processing subscription_paused: Subscription ${subscriptionId}`,
    );

    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        status: 'CANCELED', // Map paused to CANCELED in our system
      },
    });

    this.logger.log(`Successfully paused subscription ${subscriptionId}`);
  }

  /**
   * Handle subscription_payment_success webhook event
   * Starts a new billing period: the plan's credits replace what is left of the
   * previous period's subscription credits
   */
  private async handleSubscriptionPaymentSuccess(
    event: SubscriptionPaymentSuccessEvent,
  ): Promise<void> {
    const invoiceSubscriptionId =
      event.data.attributes.subscription_id.toString();
    const invoiceCreatedAt = event.data.attributes.created_at;
    const billingReason = event.data.attributes.billing_reason;

    this.logger.log(
      `Processing subscription_payment_success: Subscription ${invoiceSubscriptionId}`,
    );

    // The first invoice's credits are granted by subscription_created. A plan
    // change's invoice adds credits for what was paid; when it changes the
    // interval, the new period start is written with the plan change itself.
    if (billingReason === 'initial') {
      this.logger.log(
        `Invoice for subscription ${invoiceSubscriptionId} is the first one, its credits are granted by subscription_created`,
      );
      return;
    }
    if (billingReason === 'updated') {
      await this.grantPlanChangeCredits(event);
      return;
    }

    // Look up subscription to get auth0UserId and variant_id
    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: invoiceSubscriptionId },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${invoiceSubscriptionId} not found in database`,
      );
    }

    const auth0UserId = subscription.auth0_user_id;
    const variantId = subscription.plan_id;

    if (!variantId) {
      throw new Error(
        `Subscription ${invoiceSubscriptionId} has no variant ID`,
      );
    }

    // Look up monthly credits from configuration
    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    const variantConfig = config.subscriptionVariants.find(
      (v) => v.variantId === variantId,
    );

    if (!variantConfig) {
      throw new Error(`Unknown subscription variant ID: ${variantId}`);
    }

    const creditsCents = variantConfig.creditsCents;

    // Generate idempotency key using invoice creation date
    const periodStart = new Date(invoiceCreatedAt);
    const idempotencyKey = IdempotencyHelper.forSubscription(
      invoiceSubscriptionId,
      'monthly',
      periodStart,
    );

    this.logger.log(
      `Setting subscription credits to ${creditsCents} with idempotency key ${idempotencyKey}`,
    );

    // Unused subscription credits expire with the period, the plan's credits replace them
    const result = await this.billingService.renewSubscriptionCredits(
      auth0UserId,
      creditsCents,
      {
        description: `Monthly subscription credits - ${variantConfig.tier} - ${periodStart.toISOString()}`,
        lemonSqueezySubscriptionId: invoiceSubscriptionId,
        idempotencyKey,
      },
    );

    await this.recordPeriodStart(invoiceSubscriptionId, periodStart);

    if (result.created) {
      this.logger.log(
        `Successfully processed subscription_payment_success, ${result.expiredCents.toString()} cents of the previous period expired`,
      );
    } else {
      this.logger.log(
        `Monthly credits for period ${periodStart.toISOString()} already granted (idempotent)`,
      );
    }
  }

  /**
   * Credits for the invoice of a plan change (an upgrade charged at once): the
   * share of the plan's credits that the amount paid, tax excluded, buys. They
   * are added on top of the balance, a renewal's reset is not repeated. The
   * grant is keyed by the invoice the way a renewal's is, which is the key a
   * refund of this invoice reads to find what to take back.
   */
  private async grantPlanChangeCredits(
    event: SubscriptionPaymentSuccessEvent,
  ): Promise<void> {
    const { subscription_id, created_at, total_usd, tax_usd } =
      event.data.attributes;
    const subscriptionId = subscription_id.toString();

    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: subscriptionId },
    });
    if (!subscription) {
      throw new Error(`Subscription ${subscriptionId} not found in database`);
    }

    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }
    // The plan Lemon Squeezy reports: our row can still hold the old plan when
    // this payment is processed before the plan update (a change made in the
    // customer portal, say)
    const current =
      await this.lemonSqueezyService.getSubscription(subscriptionId);
    const variantId = current.attributes.variant_id.toString();
    const variantConfig = config.subscriptionVariants.find(
      (v) => v.variantId === variantId,
    );
    if (!variantConfig) {
      throw new Error(`Unknown subscription variant ID: ${variantId}`);
    }

    const credits = Math.round(
      ((total_usd - tax_usd) * variantConfig.creditsCents) /
        (variantConfig.price * 100),
    );
    if (!(credits > 0)) {
      this.logger.log(
        `Plan change invoice for subscription ${subscriptionId} grants no credits (paid ${total_usd - tax_usd} cents)`,
      );
      return;
    }

    const invoiceCreatedAt = new Date(created_at);
    const result = await this.billingService.addBalance(
      subscription.auth0_user_id,
      credits,
      {
        description: `Plan change payment - ${variantConfig.tier} - ${invoiceCreatedAt.toISOString()}`,
        lemonSqueezySubscriptionId: subscriptionId,
        idempotencyKey: IdempotencyHelper.forSubscription(
          subscriptionId,
          'monthly',
          invoiceCreatedAt,
        ),
      },
    );

    if (result.created) {
      this.logger.log(
        `Added ${credits} cents for the plan change payment of subscription ${subscriptionId}`,
      );
    } else {
      this.logger.log(
        `Plan change credits for ${invoiceCreatedAt.toISOString()} already granted (idempotent)`,
      );
    }
  }

  /**
   * A renewal opens a new billing period. An older invoice delivered late
   * does not move the period start back. A renewal is also a new paid period,
   * so a plan that a refund ended comes back (resumed in Lemon Squeezy's
   * portal and paid again).
   */
  private async recordPeriodStart(
    subscriptionId: string,
    periodStart: Date,
  ): Promise<void> {
    await this.prisma.subscription.updateMany({
      where: {
        subscription_id: subscriptionId,
        current_period_start: { lt: periodStart },
      },
      data: { current_period_start: periodStart, refunded_at: null },
    });
  }

  /**
   * Handle subscription_payment_failed webhook event
   * Updates status to past due and clears subscription credits
   */
  private async handleSubscriptionPaymentFailed(
    event: SubscriptionPaymentFailedEvent,
  ): Promise<void> {
    const invoiceSubscriptionId =
      event.data.attributes.subscription_id.toString();

    this.logger.error(
      `Processing subscription_payment_failed: Subscription ${invoiceSubscriptionId}`,
    );

    // A failed upgrade charge leaves the plan the user already paid for as it
    // was: their credits stay, and any status change comes from subscription_updated
    if (event.data.attributes.billing_reason === 'updated') {
      this.logger.log(
        `Plan change payment failed for subscription ${invoiceSubscriptionId}, keeping the subscription credits`,
      );
      return;
    }

    // Look up subscription to get auth0UserId
    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: invoiceSubscriptionId },
      select: { auth0_user_id: true },
    });

    if (!subscription) {
      this.logger.error(
        `Payment failed for unknown subscription ${invoiceSubscriptionId}`,
      );
      return;
    }

    // The subscription balance is one pool per user: another live
    // subscription's credits must not go with this one's.
    const otherSubscription = await this.prisma.subscription.findFirst({
      where: {
        auth0_user_id: subscription.auth0_user_id,
        subscription_id: { not: invoiceSubscriptionId },
        status: { in: ['ACTIVE', 'TRIALING', 'PASTDUE'] },
        refunded_at: null,
      },
      select: { subscription_id: true },
    });

    if (otherSubscription) {
      this.logger.log(
        `Payment failed for ${invoiceSubscriptionId} while ${otherSubscription.subscription_id} is in use, keeping the subscription credits`,
      );
    }

    // Clear subscription credits when payment fails
    const clearedAmount = otherSubscription
      ? new Decimal(0)
      : await this.billingService.clearSubscriptionCredits(
          subscription.auth0_user_id,
          invoiceSubscriptionId,
        );

    // Update subscription status to PASTDUE
    await this.prisma.subscription.updateMany({
      where: { subscription_id: invoiceSubscriptionId },
      data: {
        status: 'PASTDUE',
      },
    });

    this.logger.error(
      `Payment failed for subscription ${invoiceSubscriptionId}. Cleared ${clearedAmount.toString()} cents of subscription credits.`,
    );
  }

  /**
   * Map Lemon Squeezy subscription status to our SubscriptionStatus enum
   * @param lemonSqueezyStatus The status string from Lemon Squeezy
   * @returns The corresponding SubscriptionStatus enum value
   */
  private mapLemonSqueezyStatus(
    lemonSqueezyStatus: string,
  ): 'ACTIVE' | 'CANCELED' | 'TRIALING' | 'PASTDUE' | 'INCOMPLETE' {
    switch (lemonSqueezyStatus.toLowerCase()) {
      case 'active':
        return 'ACTIVE';
      case 'cancelled':
      case 'canceled':
        // Cancelled in Lemon Squeezy means it still runs until ends_at; the
        // cancellation itself is tracked by cancel_at_period_end
        return 'ACTIVE';
      case 'on_trial':
        return 'TRIALING';
      case 'past_due':
        return 'PASTDUE';
      case 'paused':
        return 'CANCELED'; // Map paused to CANCELED
      case 'unpaid':
        return 'PASTDUE';
      case 'expired':
        return 'CANCELED';
      default:
        this.logger.warn(
          `Unknown Lemon Squeezy status: ${lemonSqueezyStatus}, defaulting to INCOMPLETE`,
        );
        return 'INCOMPLETE';
    }
  }

  /**
   * Handle subscription_expired webhook event
   * Triggered when a subscription actually expires after cancellation
   */
  private async handleSubscriptionExpired(
    event: LemonSqueezyWebhookEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;

    this.logger.log(
      `Processing subscription_expired: Subscription ${subscriptionId}`,
    );

    // Get subscription to find user
    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: subscriptionId },
      select: { auth0_user_id: true },
    });

    if (!subscription) {
      this.logger.warn(
        `Subscription ${subscriptionId} not found during expiration`,
      );
      return;
    }

    // The subscription balance is one pool per user. If the user already has
    // another live subscription (say a new plan bought while this one ran out),
    // clearing it would wipe that plan's credits too.
    const otherSubscription = await this.prisma.subscription.findFirst({
      where: {
        auth0_user_id: subscription.auth0_user_id,
        subscription_id: { not: subscriptionId },
        status: { in: ['ACTIVE', 'TRIALING', 'PASTDUE'] },
        refunded_at: null,
      },
      select: { subscription_id: true },
    });

    if (otherSubscription) {
      this.logger.log(
        `Subscription ${subscriptionId} expired while ${otherSubscription.subscription_id} is in use, keeping the subscription credits`,
      );
    }

    // Clear subscription credits (keeps purchased credits)
    const clearedAmount = otherSubscription
      ? new Decimal(0)
      : await this.billingService.clearSubscriptionCredits(
          subscription.auth0_user_id,
          subscriptionId,
        );

    // Update subscription status to expired/canceled
    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        status: 'CANCELED',
        cancel_at_period_end: false,
      },
    });

    this.logger.log(
      `Subscription ${subscriptionId} expired. Cleared ${clearedAmount.toString()} cents of subscription credits.`,
    );
  }

  /**
   * Handle subscription_unpaused webhook event
   * Triggered when a paused subscription is unpaused
   */
  private async handleSubscriptionUnpaused(
    event: LemonSqueezyWebhookEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;
    const attributes = event.data.attributes as {
      status: string;
      renews_at: string;
    };

    this.logger.log(
      `Processing subscription_unpaused: Subscription ${subscriptionId}`,
    );

    const mappedStatus = this.mapLemonSqueezyStatus(attributes.status);

    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        status: mappedStatus,
        cancel_at_period_end: false,
        current_period_end: attributes.renews_at
          ? new Date(attributes.renews_at)
          : undefined,
      },
    });

    this.logger.log(`Successfully unpaused subscription ${subscriptionId}`);
  }

  /**
   * Handle subscription_payment_recovered webhook event
   * Triggered when a failed payment is successfully recovered
   */
  private async handleSubscriptionPaymentRecovered(
    event: SubscriptionPaymentSuccessEvent,
  ): Promise<void> {
    const invoiceSubscriptionId =
      event.data.attributes.subscription_id.toString();
    const invoiceCreatedAt = event.data.attributes.created_at;
    const billingReason = event.data.attributes.billing_reason;

    this.logger.log(
      `Processing subscription_payment_recovered: Subscription ${invoiceSubscriptionId}`,
    );

    // Look up subscription
    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: invoiceSubscriptionId },
    });

    if (!subscription) {
      throw new Error(
        `Subscription ${invoiceSubscriptionId} not found in database`,
      );
    }

    // Update subscription status back to ACTIVE
    await this.prisma.subscription.updateMany({
      where: { subscription_id: invoiceSubscriptionId },
      data: {
        status: 'ACTIVE',
      },
    });

    // Same as payment_success: only a renewal starts a new period, and a plan
    // change's invoice adds credits for what was paid
    if (billingReason === 'initial') {
      this.logger.log(
        `Recovered invoice for subscription ${invoiceSubscriptionId} is the first one, its credits are granted by subscription_created`,
      );
      return;
    }
    if (billingReason === 'updated') {
      await this.grantPlanChangeCredits(event);
      return;
    }

    // Start the period with the plan's credits (same logic as payment_success)
    const auth0UserId = subscription.auth0_user_id;
    const variantId = subscription.plan_id;

    if (!variantId) {
      throw new Error(
        `Subscription ${invoiceSubscriptionId} has no variant ID`,
      );
    }

    const config =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
    if (!config) {
      throw new Error('Lemon Squeezy configuration not found');
    }

    const variantConfig = config.subscriptionVariants.find(
      (v) => v.variantId === variantId,
    );

    if (!variantConfig) {
      throw new Error(`Unknown subscription variant ID: ${variantId}`);
    }

    const creditsCents = variantConfig.creditsCents;

    // Generate idempotency key using invoice creation date
    const periodStart = new Date(invoiceCreatedAt);
    const idempotencyKey = IdempotencyHelper.forSubscription(
      invoiceSubscriptionId,
      'monthly',
      periodStart,
    );

    this.logger.log(
      `Setting subscription credits to ${creditsCents} for recovered payment with idempotency key ${idempotencyKey}`,
    );

    const result = await this.billingService.renewSubscriptionCredits(
      auth0UserId,
      creditsCents,
      {
        description: `Recovered subscription payment - ${variantConfig.tier} - ${periodStart.toISOString()}`,
        lemonSqueezySubscriptionId: invoiceSubscriptionId,
        idempotencyKey,
      },
    );

    await this.recordPeriodStart(invoiceSubscriptionId, periodStart);

    if (result.created) {
      this.logger.log(
        `Successfully processed subscription_payment_recovered, ${result.expiredCents.toString()} cents of the previous period expired`,
      );
    } else {
      this.logger.log(`Recovered payment credits already granted (idempotent)`);
    }
  }

  /**
   * Handle subscription_payment_refunded webhook event
   * Triggered when a subscription payment is refunded
   */
  private async handleSubscriptionPaymentRefunded(
    event: SubscriptionPaymentRefundedEvent,
  ): Promise<void> {
    const invoiceSubscriptionId =
      event.data.attributes.subscription_id.toString();
    const { refunded_amount: refundedAmount, total } = event.data.attributes;
    const invoiceId = event.data.id;

    this.logger.log(
      `Processing subscription_payment_refunded: Subscription ${invoiceSubscriptionId}, Refunded ${refundedAmount} of ${total}`,
    );

    await this.refundSubscriptionPayment({
      subscriptionId: invoiceSubscriptionId,
      initialPayment: event.data.attributes.billing_reason === 'initial',
      renewal: event.data.attributes.billing_reason === 'renewal',
      invoiceId,
      invoiceCreatedAt: event.data.attributes.created_at,
      refundedAmount,
      total,
      description: `Subscription payment refund - invoice ${invoiceId}`,
    });
  }

  /**
   * Take back the credits of a refunded subscription payment. The first
   * payment is named the same way whether Lemon Squeezy reports its refund as
   * order_refunded or as subscription_payment_refunded, so the two events
   * share their idempotency keys: whichever arrives first takes the credits
   * and the other finds the key taken. Any other payment is named by its
   * invoice. A full refund of the payment that opened the current period
   * also ends the plan.
   */
  private async refundSubscriptionPayment(payment: {
    subscriptionId: string;
    initialPayment: boolean;
    renewal: boolean;
    invoiceId?: string;
    invoiceCreatedAt?: string;
    refundedAmount: number;
    total: number;
    description: string;
  }): Promise<void> {
    const { subscriptionId, initialPayment, refundedAmount, total } = payment;

    const subscription = await this.prisma.subscription.findFirst({
      where: { subscription_id: subscriptionId },
    });

    if (!subscription) {
      throw new Error(`Subscription ${subscriptionId} not found in database`);
    }

    // What the payment granted: the first period's credits by the key of
    // subscription_created, a renewal's by the key of its invoice. A payment
    // with no grant row (a plan change, say) falls back to the plan's credits.
    const granted = await this.prisma.transaction.findFirst({
      where: {
        type: 'SUBSCRIPTION_CREDIT',
        subscription_id: subscriptionId,
        idempotency_key:
          initialPayment || !payment.invoiceCreatedAt
            ? { startsWith: `subscription:${subscriptionId}:initial:` }
            : IdempotencyHelper.forSubscription(
                subscriptionId,
                'monthly',
                new Date(payment.invoiceCreatedAt),
              ),
      },
      select: { amount_cents: true },
    });
    let credits: Decimal | number | undefined = granted?.amount_cents;
    if (credits === undefined) {
      const config =
        this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');
      if (!config) {
        throw new Error('Lemon Squeezy configuration not found');
      }
      const variantConfig = config.subscriptionVariants.find(
        (v) => v.variantId === subscription.plan_id,
      );
      if (!variantConfig) {
        throw new Error(
          `Unknown subscription variant ID: ${subscription.plan_id}`,
        );
      }
      credits = variantConfig.creditsCents;
    }

    const prefix = initialPayment
      ? `subscription:${subscriptionId}:initial_payment:refund:`
      : `subscription_payment:${payment.invoiceId}:refund:`;

    const result = await this.billingService.refundBalance(
      subscription.auth0_user_id,
      this.refundTarget(credits, refundedAmount, total, prefix),
      {
        description: payment.description,
        lemonSqueezySubscriptionId: subscriptionId,
        idempotencyKey: `${prefix}${refundedAmount}`,
      },
    );

    if (result.created) {
      this.logger.log(
        `Successfully processed the refund of a subscription payment, took back ${result.refundedCents.toString()} cents`,
      );
    } else {
      this.logger.log(
        `Subscription payment refund already processed (idempotent)`,
      );
    }

    await this.endPlanOnFullRefund(subscription, payment);
  }

  /**
   * A full refund ends the plan at once when it refunds the payment that
   * opened the current billing period, or when it leaves no payment of the
   * subscription paid: the plan is cancelled in Lemon Squeezy so it never
   * renews, and refunded_at marks it ended (Lemon Squeezy keeps reporting it
   * as running until ends_at). A partial refund, or a refunded plan change
   * charge or older payment while other payments stay paid, leaves the plan
   * alone. Running twice changes nothing: the same first-payment refund can
   * arrive as order_refunded and as subscription_payment_refunded.
   */
  private async endPlanOnFullRefund(
    subscription: {
      current_period_start: Date;
      canceled_at: Date | null;
      refunded_at: Date | null;
    },
    payment: {
      subscriptionId: string;
      initialPayment: boolean;
      renewal: boolean;
      invoiceId?: string;
      invoiceCreatedAt?: string;
      refundedAmount: number;
      total: number;
    },
  ): Promise<void> {
    const { subscriptionId, refundedAmount, total } = payment;
    if (refundedAmount < total || subscription.refunded_at) {
      return;
    }

    const lsSubscription =
      await this.lemonSqueezyService.getSubscription(subscriptionId);
    // The first payment opened the current period while the period has not
    // moved since the subscription was created (a renewal or an interval
    // change moves it later). A renewal opened it when its invoice is the
    // current period's.
    const opensCurrentPeriod = payment.initialPayment
      ? subscription.current_period_start <=
        new Date(lsSubscription.attributes.created_at)
      : payment.renewal &&
        payment.invoiceCreatedAt !== undefined &&
        new Date(payment.invoiceCreatedAt) >= subscription.current_period_start;
    if (!opensCurrentPeriod && (await this.anyPaymentKept(payment))) {
      return;
    }

    if (!lsSubscription.attributes.cancelled) {
      await this.lemonSqueezyService.cancelSubscription(subscriptionId);
    }
    await this.prisma.subscription.updateMany({
      where: { subscription_id: subscriptionId },
      data: {
        refunded_at: new Date(),
        cancel_at_period_end: true,
        canceled_at: subscription.canceled_at ?? new Date(),
      },
    });
    this.logger.log(
      `Subscription ${subscriptionId} ended: ${opensCurrentPeriod ? 'the payment that opened its current period' : 'every payment'} was refunded in full`,
    );
  }

  /**
   * Whether any payment of the subscription still holds money. The invoice
   * being refunded counts as refunded even while Lemon Squeezy's list lags.
   */
  private async anyPaymentKept(payment: {
    subscriptionId: string;
    invoiceId?: string;
  }): Promise<boolean> {
    const invoices = await this.lemonSqueezyService.listSubscriptionInvoices(
      payment.subscriptionId,
    );
    return invoices.some(
      (invoice) =>
        invoice.id !== payment.invoiceId &&
        ['paid', 'partial_refund'].includes(invoice.attributes.status) &&
        invoice.attributes.total > invoice.attributes.refunded_amount,
    );
  }

  /**
   * The credits that all refunds of a payment add up to so far: the credits
   * the payment granted times the refunded share (refunded_amount is
   * cumulative). refundBalance works out what earlier refunds, found by the
   * key prefix, already settled.
   */
  private refundTarget(
    credits: Decimal | number,
    refundedAmount: number,
    total: number,
    keyPrefix: string,
  ): CumulativeRefund {
    const share =
      total > 0
        ? Decimal.min(1, new Decimal(refundedAmount).div(total))
        : new Decimal(1);
    return {
      targetCents: new Decimal(credits).mul(share).toDecimalPlaces(4),
      keyPrefix,
    };
  }

  /**
   * Handle subscription_plan_changed webhook event
   * Triggered when a subscription plan is changed (similar to subscription_updated)
   */
  private async handleSubscriptionPlanChanged(
    event: LemonSqueezyWebhookEvent,
  ): Promise<void> {
    const subscriptionId = event.data.id;

    this.logger.log(
      `Processing subscription_plan_changed: Subscription ${subscriptionId}`,
    );

    // Delegate to subscription_updated handler as the logic is the same
    await this.handleSubscriptionUpdated(
      event as unknown as SubscriptionUpdatedEvent,
    );

    this.logger.log(
      `Successfully processed subscription_plan_changed for subscription ${subscriptionId}`,
    );
  }

  /**
   * Handle dispute_created webhook event
   * Triggered when a payment dispute/chargeback is created
   */
  private handleDisputeCreated(event: LemonSqueezyWebhookEvent): void {
    const disputeId = event.data.id;
    const attributes = event.data.attributes as {
      order_id?: number;
      subscription_id?: number;
      amount: number;
      reason: string;
    };

    this.logger.error(
      `Processing dispute_created: Dispute ${disputeId}, Amount ${attributes.amount}, Reason: ${attributes.reason}`,
    );

    // Log dispute details for manual review
    this.logger.error(
      `DISPUTE ALERT: Order ${attributes.order_id ?? 'N/A'}, Subscription ${attributes.subscription_id ?? 'N/A'}`,
    );

    // TODO: Implement dispute handling logic
    // - Notify admin
    // - Flag user account
    // - Potentially freeze account or revoke access
    // - Track dispute in database

    this.logger.warn(
      `Dispute ${disputeId} logged but not automatically processed - manual review required`,
    );
  }

  /**
   * Handle dispute_resolved webhook event
   * Triggered when a payment dispute is resolved
   */
  private handleDisputeResolved(event: LemonSqueezyWebhookEvent): void {
    const disputeId = event.data.id;
    const attributes = event.data.attributes as {
      order_id?: number;
      subscription_id?: number;
      amount: number;
      reason: string;
      status: string;
    };

    this.logger.log(
      `Processing dispute_resolved: Dispute ${disputeId}, Status ${attributes.status}`,
    );

    // Log resolution details
    this.logger.log(
      `DISPUTE RESOLVED: Order ${attributes.order_id ?? 'N/A'}, Subscription ${attributes.subscription_id ?? 'N/A'}, Status: ${attributes.status}`,
    );

    // TODO: Implement dispute resolution logic
    // - Update dispute record in database
    // - Restore account access if dispute was won
    // - Process refund if dispute was lost

    this.logger.log(
      `Dispute ${disputeId} resolution logged but not automatically processed - manual review recommended`,
    );
  }
}
