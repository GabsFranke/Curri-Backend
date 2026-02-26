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
import { PaddleService } from '../paddle-integration/paddle.service';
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
    private readonly paddleService: PaddleService,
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
Impact: Paddle succeeded but local DB is out of sync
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

    let subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      return {
        subscription: null,
        tierConfig: this.subscriptionService.getSubscriptionTierConfig('FREE'),
      };
    }

    // Sync with Paddle to ensure we have the latest data (only for Paddle subscriptions)
    if (!subscription.paddle_subscription_id) {
      // This is a Lemon Squeezy subscription, skip Paddle sync
      const tierConfig = this.subscriptionService.getSubscriptionTierConfig(
        subscription.tier,
      );
      return { subscription, tierConfig };
    }

    try {
      const paddleData = await this.paddleService.getSubscriptionSyncData(
        subscription.paddle_subscription_id,
      );

      // Check what needs updating
      const needsUpdate =
        paddleData.isCanceledAtPeriodEnd !==
          subscription.cancel_at_period_end ||
        paddleData.status !== subscription.status ||
        paddleData.priceId !== subscription.paddle_plan_id ||
        new Date(paddleData.currentPeriodEnd).getTime() !==
          subscription.current_period_end.getTime();

      if (needsUpdate) {
        this.logger.log(
          `Syncing subscription ${subscription.paddle_subscription_id} with Paddle`,
        );

        // Get tier from price ID (for Paddle subscriptions)
        const allTiers = this.subscriptionService.getAllSubscriptionTiers();
        const tierConfig = allTiers.find(
          (t) => t.variantId === paddleData.priceId,
        );

        const updateData: {
          cancel_at_period_end: boolean;
          canceled_at: Date | null;
          status: 'ACTIVE' | 'CANCELED' | 'TRIALING' | 'PASTDUE' | 'INCOMPLETE';
          current_period_start: Date;
          current_period_end: Date;
          tier?: 'FREE' | 'BASIC' | 'STANDARD' | 'PREMIUM' | 'PRO';
          paddle_plan_id?: string;
        } = {
          cancel_at_period_end: paddleData.isCanceledAtPeriodEnd,
          canceled_at: paddleData.isCanceledAtPeriodEnd ? new Date() : null,
          status: this.subscriptionService.mapPaddleStatus(paddleData.status),
          current_period_start: new Date(paddleData.currentPeriodStart),
          current_period_end: new Date(paddleData.currentPeriodEnd),
        };

        // Only update tier/price if we found a matching tier
        if (tierConfig) {
          updateData.tier = tierConfig.tier as
            | 'FREE'
            | 'BASIC'
            | 'STANDARD'
            | 'PREMIUM'
            | 'PRO';
          updateData.paddle_plan_id = paddleData.priceId;
        }

        subscription = await this.subscriptionService.updateSubscription(
          subscription.paddle_subscription_id,
          updateData,
        );
      }
    } catch (error) {
      this.logger.error(
        `Failed to sync subscription with Paddle, using local data:`,
        error,
      );
      // Continue with local data if Paddle sync fails
    }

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

    if (!subscription.paddle_subscription_id) {
      throw new BadRequestException(
        'This subscription type does not support cancellation through this endpoint',
      );
    }

    if (subscription.cancel_at_period_end) {
      throw new BadRequestException(
        'Subscription is already scheduled for cancellation',
      );
    }

    // Cancel in Paddle (source of truth)
    // This will automatically clear any scheduled changes first
    await this.paddleService.cancelSubscription(
      subscription.paddle_subscription_id,
    );

    // Update local DB immediately (don't wait for webhook)
    try {
      await this.subscriptionService.updateSubscription(
        subscription.paddle_subscription_id,
        {
          cancel_at_period_end: true,
          canceled_at: new Date(),
        },
      );
    } catch (dbError) {
      // Critical: Paddle succeeded but DB update failed
      this.logCriticalSyncFailure(
        'cancel_subscription',
        subscription.paddle_subscription_id,
        dbError,
      );

      // Still return success to user since Paddle (source of truth) succeeded
      // The sync-on-read will fix this on next page load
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

  @Post('reactivate')
  async reactivateSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Reactivating subscription`);

    const subscriptions =
      await this.subscriptionService.getUserSubscriptions(auth0UserId);
    const canceledSubscription = subscriptions.find(
      (sub) =>
        sub.cancel_at_period_end &&
        sub.status === 'ACTIVE' &&
        sub.paddle_subscription_id !== null,
    );

    if (!canceledSubscription || !canceledSubscription.paddle_subscription_id) {
      throw new NotFoundException(
        'No subscription scheduled for cancellation found',
      );
    }

    // Update Paddle (source of truth)
    await this.paddleService.reactivateSubscription(
      canceledSubscription.paddle_subscription_id,
    );

    // Update local DB immediately (don't wait for webhook)
    try {
      await this.subscriptionService.updateSubscription(
        canceledSubscription.paddle_subscription_id,
        {
          cancel_at_period_end: false,
          canceled_at: null,
        },
      );
    } catch (dbError) {
      // Critical: Paddle succeeded but DB update failed
      this.logCriticalSyncFailure(
        'reactivate_subscription',
        canceledSubscription.paddle_subscription_id,
        dbError,
      );

      // Still return success since Paddle succeeded
      return {
        message: 'Subscription has been reactivated',
        warning: 'Update processing - please refresh in a moment',
      };
    }

    return {
      message: 'Subscription has been reactivated',
    };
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

    if (!subscription.lemon_squeezy_subscription_id) {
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
      subscription.lemon_squeezy_subscription_id,
      dto.newVariantId,
    );

    // Update local DB immediately (don't wait for webhook)
    try {
      await this.subscriptionService.updateSubscription(
        subscription.lemon_squeezy_subscription_id,
        {
          tier: newTierConfig.tier,
          lemon_squeezy_plan_id: dto.newVariantId,
        },
        'lemon_squeezy',
      );
    } catch (dbError) {
      // Critical: Lemon Squeezy succeeded but DB update failed
      this.logCriticalSyncFailure(
        'update_plan',
        subscription.lemon_squeezy_subscription_id,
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

    if (!subscription.paddle_subscription_id) {
      throw new BadRequestException(
        'Management URL not available for this subscription type',
      );
    }

    const managementUrl = await this.paddleService.getSubscriptionManagementUrl(
      subscription.paddle_subscription_id,
    );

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

    if (!subscription.paddle_subscription_id) {
      return {
        localSubscription: subscription,
        paddleSubscription: null,
        note: 'This is not a Paddle subscription',
      };
    }

    const paddleDetails = await this.paddleService.getSubscriptionDetails(
      subscription.paddle_subscription_id,
    );

    return {
      localSubscription: subscription,
      paddleSubscription: paddleDetails,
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

    if (!subscription.paddle_subscription_id) {
      throw new BadRequestException(
        'This operation is not supported for this subscription type',
      );
    }

    await this.paddleService.clearScheduledChanges(
      subscription.paddle_subscription_id,
    );

    return {
      message: 'Scheduled changes cleared successfully',
    };
  }

  @Public()
  @Get('tiers')
  getSubscriptionTiers() {
    this.logger.log('Fetching available subscription tiers');
    return this.subscriptionService.getAllSubscriptionTiers();
  }
}
