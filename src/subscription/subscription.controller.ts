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
import { IsString, IsNotEmpty } from 'class-validator';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

class CreateSubscriptionCheckoutDto {
  @IsString()
  @IsNotEmpty()
  priceId: string;
}

class UpdateSubscriptionPlanDto {
  @IsString()
  @IsNotEmpty()
  newPriceId: string;
}

@Controller('subscription')
@UseGuards(JwtAuthGuard)
export class SubscriptionController {
  private readonly logger = new Logger(SubscriptionController.name);

  constructor(
    private readonly subscriptionService: SubscriptionService,
    private readonly paddleService: PaddleService,
  ) {}

  @Get('current')
  async getCurrentSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Fetching current subscription for user: ${auth0UserId}`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      return {
        subscription: null,
        tierConfig: this.subscriptionService.getSubscriptionTierConfig('FREE'),
      };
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
    this.logger.log(`Fetching subscription history for user: ${auth0UserId}`);
    return await this.subscriptionService.getUserSubscriptions(auth0UserId);
  }

  @Post('checkout')
  async createSubscriptionCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateSubscriptionCheckoutDto,
  ) {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;
    this.logger.log(`Creating subscription checkout for user: ${auth0UserId}`);

    return await this.paddleService.createSubscriptionCheckout(
      auth0UserId,
      email,
      dto.priceId,
    );
  }

  @Post('cancel')
  async cancelSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Canceling subscription for user: ${auth0UserId}`);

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

    await this.paddleService.cancelSubscription(
      subscription.paddle_subscription_id,
    );

    return {
      message:
        'Subscription will be canceled at the end of the current billing period',
    };
  }

  @Post('reactivate')
  async reactivateSubscription(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Reactivating subscription for user: ${auth0UserId}`);

    const subscriptions =
      await this.subscriptionService.getUserSubscriptions(auth0UserId);
    const canceledSubscription = subscriptions.find(
      (sub) => sub.cancel_at_period_end && sub.status === 'ACTIVE',
    );

    if (!canceledSubscription) {
      throw new NotFoundException(
        'No subscription scheduled for cancellation found',
      );
    }

    await this.paddleService.reactivateSubscription(
      canceledSubscription.paddle_subscription_id,
    );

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
    this.logger.log(`Updating subscription plan for user: ${auth0UserId}`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException('No active subscription found');
    }

    await this.paddleService.updateSubscriptionPlan(
      subscription.paddle_subscription_id,
      dto.newPriceId,
    );

    return {
      message: 'Subscription plan has been updated',
    };
  }

  @Get('management-url')
  async getManagementUrl(@Req() req: AuthenticatedRequest) {
    const auth0UserId = req.user.auth0_user_id;
    this.logger.log(`Getting management URL for user: ${auth0UserId}`);

    const subscription =
      await this.subscriptionService.getActiveSubscription(auth0UserId);

    if (!subscription) {
      throw new NotFoundException('No active subscription found');
    }

    const managementUrl = await this.paddleService.getSubscriptionManagementUrl(
      subscription.paddle_subscription_id,
    );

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
