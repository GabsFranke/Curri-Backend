import {
  Controller,
  Get,
  Post,
  Body,
  UseGuards,
  Logger,
  NotFoundException,
  BadRequestException,
  Req,
} from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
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

  @Get('history')
  async getSubscriptionHistory(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Fetching subscription history`);
    return await this.subscriptionService.getUserSubscriptions(auth0UserId);
  }

  @Post('checkout')
  async createSubscriptionCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionCheckoutDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;
    this.logger.log(`Creating subscription checkout with Lemon Squeezy`);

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
      throw new NotFoundException('No active subscription found');
    }

    if (subscription.cancel_at_period_end) {
      throw new BadRequestException(
        'Subscription is already scheduled for cancellation',
      );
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

    throw new BadRequestException(
      'No valid subscription found for cancellation',
    );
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
        sub.subscription_id !== null,
    );

    if (!canceledSubscription) {
      throw new NotFoundException(
        'No subscription scheduled for cancellation found',
      );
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

    throw new BadRequestException(
      'No valid subscription found for reactivation',
    );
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
      throw new NotFoundException('No active subscription found');
    }

    if (!subscription.subscription_id) {
      throw new BadRequestException(
        'This subscription type does not support plan updates through this endpoint',
      );
    }

    // Get the tier for the new variant ID
    const allTiers = this.subscriptionService.getAllSubscriptionTiers();
    const newTierConfig = allTiers.find(
      (t) => t.variantId === dto.newVariantId,
    );

    if (!newTierConfig) {
      throw new BadRequestException('Invalid variant ID');
    }

    // Update Lemon Squeezy (source of truth)
    await this.lemonSqueezyService.updateSubscriptionPlan(
      subscription.subscription_id,
      dto.newVariantId,
    );

    // Update local DB immediately (don't wait for webhook). The upgrade credits
    // are granted first and the tier is written only after the grant succeeded.
    // If the grant fails the stored tier stays, so the webhook still sees the
    // change and grants it then; the key stops a double grant.
    try {
      await this.subscriptionService.handleTierChange(
        auth0UserId,
        subscription.subscription_id,
        subscription.tier,
        newTierConfig.tier,
        newTierConfig.totalCreditsCents,
      );
      await this.subscriptionService.updateSubscription(
        subscription.subscription_id,
        {
          tier: newTierConfig.tier,
          plan_id: dto.newVariantId,
        },
      );
    } catch (dbError) {
      // Critical: Lemon Squeezy succeeded but the grant or the DB update failed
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
      throw new NotFoundException('No active subscription found');
    }

    let managementUrl: string;

    // Handle Lemon Squeezy subscriptions
    if (subscription.subscription_id) {
      managementUrl =
        await this.lemonSqueezyService.getSubscriptionManagementUrl(
          subscription.subscription_id,
        );
    } else {
      throw new BadRequestException(
        'Management URL not available for this subscription type',
      );
    }

    return {
      managementUrl,
    };
  }

  @Get('debug-details')
  async getSubscriptionDebugDetails(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(
      `Getting subscription debug details for user: ${auth0UserId}`,
    );

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException('No active subscription found');
    }

    // Handle Lemon Squeezy subscriptions
    if (subscription.subscription_id) {
      const lemonSqueezyDetails =
        await this.lemonSqueezyService.getSubscriptionDetails(
          subscription.subscription_id,
        );

      return {
        localSubscription: subscription,
        lemonSqueezySubscription: lemonSqueezyDetails,
        provider: 'lemon_squeezy',
      };
    }

    return {
      localSubscription: subscription,
      provider: 'unknown',
      note: 'No external subscription ID found',
    };
  }

  @Post('clear-scheduled-changes')
  async clearScheduledChanges(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Clearing scheduled changes`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException('No active subscription found');
    }

    // Handle Lemon Squeezy subscriptions
    if (subscription.subscription_id) {
      await this.lemonSqueezyService.clearScheduledChanges(
        subscription.subscription_id,
      );

      return {
        message: 'Scheduled changes cleared successfully',
      };
    }

    throw new BadRequestException(
      'This operation is not supported for this subscription type',
    );
  }

  @Public()
  @Get('tiers')
  getSubscriptionTiers() {
    this.logger.log('Fetching available subscription tiers');
    return this.subscriptionService.getAllSubscriptionTiers();
  }
}
