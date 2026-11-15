import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Logger,
  NotFoundException,
  BadRequestException,
  ConflictException,
  Req,
} from '@nestjs/common';
import { SubscriptionService, TIER_ORDER } from './subscription.service';
import { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { IsString, IsNotEmpty } from 'class-validator';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

class CreateSubscriptionCheckoutDto {
  @IsString()
  @IsNotEmpty()
  variantId: string;
}

class UpdateSubscriptionPlanDto {
  @IsString()
  @IsNotEmpty()
  newVariantId: string;
}

@Controller('subscription')
@UseGuards(JwtAuthGuard)
export class SubscriptionController {
  private readonly logger = new Logger(SubscriptionController.name);

  constructor(
    private readonly subscriptionService: SubscriptionService,
    private readonly lemonSqueezyService: LemonSqueezyService,
  ) {}

  /**
   * Log critical sync failures for monitoring/alerting
   * In production, this should trigger alerts (e.g., Sentry, CloudWatch)
   */
  private logCriticalSyncFailure(
    operation: string,
    subscriptionId: string,
    error: unknown,
  ): void {
    const errorMessage = error instanceof Error ? error.message : String(error);

    this.logger.error(
      `🚨 CRITICAL SYNC FAILURE 🚨
Operation: ${operation}
Subscription: ${subscriptionId}
Error: ${errorMessage}
Impact: Lemon Squeezy succeeded but local DB is out of sync
Resolution: Webhook will reconcile, or sync-on-read will fix on next fetch
Action Required: Monitor for repeated failures`,
      error instanceof Error ? error.stack : undefined,
    );

    // TODO: In production, send to monitoring service
    // Example: Sentry.captureException(error, { tags: { critical: true, operation } });
  }

  @Get('current')
  async getCurrentSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Fetching current subscription`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      return {
        subscription: null,
        tierConfig: this.subscriptionService.getSubscriptionTierConfig('FREE'),
      };
    }

    // All subscriptions are now Lemon Squeezy
    const tierConfig = this.subscriptionService.getSubscriptionTierConfig(
      subscription.tier,
    );

    return {
      subscription,
      tierConfig,
    };
  }

  @Post('checkout')
  async createSubscriptionCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionCheckoutDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;
    this.logger.log(`Creating subscription checkout with Lemon Squeezy`);

    if (await this.subscriptionService.getActiveSubscription(auth0UserId)) {
      throw new ConflictException({
        message: 'You already have a subscription. Change your plan instead.',
        code: 'SUBSCRIPTION_EXISTS',
      });
    }

    return await this.lemonSqueezyService.createSubscriptionCheckout(
      auth0UserId,
      email,
      dto.variantId,
    );
  }

  @Post('cancel')
  async cancelSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Canceling subscription`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException({
        message: 'No active subscription found',
        code: 'NO_ACTIVE_SUBSCRIPTION',
      });
    }

    if (subscription.cancel_at_period_end) {
      throw new BadRequestException({
        message: 'Subscription is already scheduled for cancellation',
        code: 'ALREADY_CANCELLING',
      });
    }

    // Handle Lemon Squeezy subscriptions
    if (subscription.subscription_id) {
      // Cancel in Lemon Squeezy (source of truth)
      await this.lemonSqueezyService.cancelSubscription(
        subscription.subscription_id,
      );

      // Update local DB immediately (don't wait for webhook)
      try {
        await this.subscriptionService.updateSubscription(
          subscription.subscription_id,
          {
            cancel_at_period_end: true,
            canceled_at: new Date(),
          },
        );
      } catch (dbError) {
        this.logCriticalSyncFailure(
          'cancel_subscription',
          subscription.subscription_id,
          dbError,
        );

        return {
          message:
            'Subscription will be canceled at the end of the current billing period',
          warning: 'Update processing - please refresh in a moment',
        };
      }

      return {
        message:
          'Subscription will be canceled at the end of the current billing period',
      };
    }

    throw new BadRequestException({
      message: 'No valid subscription found for cancellation',
      code: 'NO_SUBSCRIPTION_TO_CANCEL',
    });
  }

  @Post('reactivate')
  async reactivateSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Reactivating subscription`);

    const subscriptions =
      await this.subscriptionService.getUserSubscriptions(auth0UserId);

    // Find canceled subscription (Lemon Squeezy only)
    const canceledSubscription = subscriptions.find(
      (sub) =>
        sub.cancel_at_period_end &&
        sub.status === 'ACTIVE' &&
        sub.refunded_at === null &&
        sub.subscription_id !== null,
    );

    if (!canceledSubscription) {
      throw new NotFoundException({
        message: 'No subscription scheduled for cancellation found',
        code: 'NO_CANCELLING_SUBSCRIPTION',
      });
    }

    // Handle Lemon Squeezy subscriptions
    if (canceledSubscription.subscription_id) {
      // Update Lemon Squeezy (source of truth)
      await this.lemonSqueezyService.reactivateSubscription(
        canceledSubscription.subscription_id,
      );

      // Update local DB immediately (don't wait for webhook)
      try {
        await this.subscriptionService.updateSubscription(
          canceledSubscription.subscription_id,
          {
            cancel_at_period_end: false,
            canceled_at: null,
          },
        );
      } catch (dbError) {
        this.logCriticalSyncFailure(
          'reactivate_subscription',
          canceledSubscription.subscription_id,
          dbError,
        );

        return {
          message: 'Subscription has been reactivated',
          warning: 'Update processing - please refresh in a moment',
        };
      }

      return {
        message: 'Subscription has been reactivated',
      };
    }

    throw new BadRequestException({
      message: 'No valid subscription found for reactivation',
      code: 'NO_SUBSCRIPTION_TO_REACTIVATE',
    });
  }

  @Post('update-plan')
  async updateSubscriptionPlan(
    @Req() req: AuthenticatedRequest,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Updating subscription plan`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException({
        message: 'No active subscription found',
        code: 'NO_ACTIVE_SUBSCRIPTION',
      });
    }

    if (!subscription.subscription_id) {
      throw new BadRequestException({
        message:
          'This subscription type does not support plan updates through this endpoint',
        code: 'PLAN_UPDATE_UNSUPPORTED',
      });
    }

    // Get the tier for the new variant ID
    const allTiers = this.subscriptionService.getAllSubscriptionTiers();
    const newTierConfig = allTiers.find(
      (t) => t.variantId === dto.newVariantId,
    );

    if (!newTierConfig) {
      throw new BadRequestException({
        message: 'Invalid variant ID',
        code: 'INVALID_VARIANT',
      });
    }

    // Only a higher plan is accepted: a lower one is reached by cancelling and
    // subscribing again once the period ends.
    const targetRank = TIER_ORDER.indexOf(newTierConfig.tier);
    const currentRank = TIER_ORDER.indexOf(subscription.tier);

    if (targetRank === currentRank) {
      throw new BadRequestException({
        message: 'You are already on this plan',
        code: 'ALREADY_ON_PLAN',
      });
    }
    if (targetRank < currentRank) {
      throw new BadRequestException({
        message:
          'To move to a lower plan, cancel your current plan. It stays active until the end of the period; then subscribe to the new plan.',
        code: 'LOWER_PLAN_NEEDS_CANCEL',
      });
    }

    // A change of billing interval starts a new period now; the webhook then
    // writes the renewal date Lemon Squeezy sets a few seconds later.
    const currentInterval = allTiers.find(
      (t) => t.variantId === subscription.plan_id,
    )?.billingIntervalMonths;
    const intervalChanged =
      currentInterval !== undefined &&
      currentInterval !== newTierConfig.billingIntervalMonths;

    // Update Lemon Squeezy (source of truth)
    const updated = await this.lemonSqueezyService.updateSubscriptionPlan(
      subscription.subscription_id,
      dto.newVariantId,
    );
    if (updated.attributes.variant_id.toString() !== dto.newVariantId) {
      throw new ConflictException({
        message: 'Lemon Squeezy did not change the plan. Please try again.',
        code: 'PLAN_NOT_CHANGED',
      });
    }

    // Update local DB immediately (don't wait for webhook). The credits arrive
    // with the payment webhook. The plan change also resumes a cancelled plan.
    try {
      await this.subscriptionService.updateSubscription(
        subscription.subscription_id,
        {
          tier: newTierConfig.tier,
          plan_id: dto.newVariantId,
          cancel_at_period_end: false,
          canceled_at: null,
          ...(intervalChanged ? { current_period_start: new Date() } : {}),
        },
      );
    } catch (dbError) {
      // Critical: Lemon Squeezy succeeded but the DB update failed
      this.logCriticalSyncFailure(
        'update_plan',
        subscription.subscription_id,
        dbError,
      );

      // Still return success since Lemon Squeezy succeeded
      return {
        message: 'Subscription plan has been updated',
        newTier: newTierConfig.tier,
        warning: 'Update processing - please refresh in a moment',
      };
    }

    return {
      message: 'Subscription plan has been updated',
      newTier: newTierConfig.tier,
    };
  }

  @Get('management-url')
  async getManagementUrl(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Getting management URL`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException({
        message: 'No active subscription found',
        code: 'NO_ACTIVE_SUBSCRIPTION',
      });
    }

    let managementUrl: string;

    // Handle Lemon Squeezy subscriptions
    if (subscription.subscription_id) {
      managementUrl =
        await this.lemonSqueezyService.getSubscriptionManagementUrl(
          subscription.subscription_id,
        );
    } else {
      throw new BadRequestException({
        message: 'Management URL not available for this subscription type',
        code: 'MANAGEMENT_URL_UNAVAILABLE',
      });
    }

    return {
      managementUrl,
    };
  }

  @Public()
  @Get('tiers')
  getSubscriptionTiers() {
    this.logger.log('Fetching available subscription tiers');
    return this.subscriptionService.getAllSubscriptionTiers();
  }
}
