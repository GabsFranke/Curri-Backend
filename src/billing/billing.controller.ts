import {
  Controller,
  Get,
  Post,
  Body,
  Query,
  UseGuards,
  Req,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsString, IsNotEmpty } from 'class-validator';
import { BillingService } from './billing.service';
import { LemonSqueezyService } from '../lemon-squeezy-integration/lemon-squeezy.service';
import { Transaction } from '@prisma/client';
import type { BillingConfigDto } from './dto/billing-config.dto';
import { GetTransactionsQueryDto } from './dto/get-transactions-query.dto';
import { BillingConfiguration } from '../config/billing.config';
import type { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { LemonSqueezyConfiguration } from 'src/config/lemon-squeezy.config';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

class CreateOneTimePurchaseCheckoutDto {
  @IsString()
  @IsNotEmpty()
  variantId: string;
}

@Controller('billing')
@UseGuards(JwtAuthGuard)
export class BillingController {
  private readonly logger = new Logger(BillingController.name);

  constructor(
    private readonly billingService: BillingService,
    private readonly lemonSqueezyService: LemonSqueezyService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Get the current balance for the authenticated user
   * @param req The authenticated request
   * @returns Object containing balance breakdown in cents
   */
  @Get('balance')
  async getBalance(@Req() req: AuthenticatedRequest): Promise<{
    balanceCents: number;
    subscriptionBalanceCents: number;
    purchasedBalanceCents: number;
  }> {
    const auth0UserId = req.user.auth0_user_id;
    const balanceData =
      await this.billingService.getBalanceBreakdown(auth0UserId);

    // Convert Decimal to number for API response
    return {
      balanceCents:
        typeof balanceData.total === 'number'
          ? balanceData.total
          : balanceData.total.toNumber(),
      subscriptionBalanceCents:
        typeof balanceData.subscription === 'number'
          ? balanceData.subscription
          : balanceData.subscription.toNumber(),
      purchasedBalanceCents:
        typeof balanceData.purchased === 'number'
          ? balanceData.purchased
          : balanceData.purchased.toNumber(),
    };
  }

  /**
   * Get transaction history for the authenticated user
   * @param req The authenticated request
   * @param req The authenticated request
   * @param query DTO for pagination and filtering
   * @returns Array of transactions with category
   */
  @Get('transactions')
  async getTransactions(
    @Req() req: AuthenticatedRequest,
    @Query() query: GetTransactionsQueryDto,
  ): Promise<(Transaction & { category: 'CREDIT' | 'DEDUCTION' })[]> {
    const auth0UserId = req.user.auth0_user_id;
    const { limit = 50, offset = 0, category = 'ALL' } = query;
    return this.billingService.getTransactionHistory(
      auth0UserId,
      Number(limit),
      Number(offset),
      category,
    );
  }

  /**
   * Get billing configuration including funding options
   * @returns Billing configuration with funding options and variant IDs
   */
  @Public()
  @Get('config')
  getBillingConfig(): BillingConfigDto {
    const billingConfig =
      this.configService.get<BillingConfiguration>('billing');
    const lemonSqueezyConfig =
      this.configService.get<LemonSqueezyConfiguration>('lemonSqueezy');

    if (!billingConfig || !lemonSqueezyConfig) {
      throw new Error('Billing or Lemon Squeezy configuration not found');
    }

    // Map one-time variants from Lemon Squeezy config
    const fundingOptions = lemonSqueezyConfig.oneTimeVariants.map(
      (variant) => ({
        amountCents: variant.amountCents,
        label: `${(variant.amountCents / 100).toFixed(0)}`,
        variantId: variant.variantId,
      }),
    );

    return {
      fundingOptions,
      lowBalanceThresholdCents: billingConfig.lowBalanceThresholdCents,
    };
  }

  /**
   * Create a one-time purchase checkout session
   * @param req The authenticated request
   * @param dto DTO containing the Lemon Squeezy variant ID
   * @returns Object containing checkout ID and checkout URL
   */
  @Post('checkout')
  async createOneTimePurchaseCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateOneTimePurchaseCheckoutDto,
  ): Promise<{ checkoutId: string; checkoutUrl: string }> {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;
    this.logger.log(`Creating one-time purchase checkout with Lemon Squeezy`);

    return await this.lemonSqueezyService.createTransaction(
      auth0UserId,
      email,
      dto.variantId,
    );
  }

  /**
   * Calculate refundable amount for an order (Admin only)
   * This helps determine how much can be refunded based on unused credits
   *
   * @param userId User's Auth0 ID
   * @param orderId Lemon Squeezy order ID
   * @returns Refund calculation details
   */
  @Get('admin/refund-calculation')
  async calculateRefund(
    @Query('userId') userId: string,
    @Query('orderId') orderId: string,
  ): Promise<{
    originalAmountCents: number;
    currentBalanceCents: number;
    refundableAmountCents: number;
    alreadyRefundedCents: number;
    message: string;
  }> {
    // TODO: Add admin guard when implemented
    // @UseGuards(AdminGuard)

    if (!userId || !orderId) {
      throw new Error('userId and orderId query parameters are required');
    }

    return this.billingService.calculateRefundableAmount(userId, orderId);
  }
}
