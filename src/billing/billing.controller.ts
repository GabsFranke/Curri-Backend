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
import { PaddleService } from '../paddle-integration/paddle.service';
import { Transaction } from '@prisma/client';
import { BillingConfigDto } from './dto/billing-config.dto';
import { GetTransactionsQueryDto } from './dto/get-transactions-query.dto';
import { BillingConfiguration } from '../config/billing.config';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { PaddleConfiguration } from 'src/config/paddle.config';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

class CreateOneTimePurchaseCheckoutDto {
  @IsString()
  @IsNotEmpty()
  priceId: string;
}

@Controller('billing')
@UseGuards(JwtAuthGuard)
export class BillingController {
  private readonly logger = new Logger(BillingController.name);

  constructor(
    private readonly billingService: BillingService,
    private readonly paddleService: PaddleService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Get the current balance for the authenticated user
   * @param req The authenticated request
   * @returns Object containing balance in cents
   */
  @Get('balance')
  async getBalance(
    @Req() req: AuthenticatedRequest,
  ): Promise<{ balanceCents: number }> {
    const auth0UserId = req.user.auth0_user_id;
    const balance = await this.billingService.getBalance(auth0UserId);
    // Convert Decimal to number for API response
    const balanceCents =
      typeof balance === 'number' ? balance : balance.toNumber();
    return { balanceCents };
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
   * @returns Billing configuration with funding options and price IDs
   */
  @Public()
  @Get('config')
  getBillingConfig(): BillingConfigDto {
    const billingConfig =
      this.configService.get<BillingConfiguration>('billing');
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!billingConfig || !paddleConfig) {
      throw new Error('Billing or Paddle configuration not found');
    }

    // Map funding options to include Paddle price IDs
    const fundingOptions = billingConfig.fundingOptions.map((option) => ({
      amountCents: option.amountCents,
      label: option.label,
      priceId: paddleConfig.priceIds[option.priceIdKey] || '',
    }));

    return {
      fundingOptions,
      lowBalanceThresholdCents: billingConfig.lowBalanceThresholdCents,
    };
  }

  /**
   * Create a one-time purchase checkout session
   * @param req The authenticated request
   * @param dto DTO containing the Paddle price ID
   * @returns Object containing transaction ID and checkout URL
   */
  @Post('checkout')
  async createOneTimePurchaseCheckout(
    @Req() req: AuthenticatedRequest,
    @Body() dto: CreateOneTimePurchaseCheckoutDto,
  ): Promise<{ transactionId: string; checkoutUrl: string }> {
    const auth0UserId = req.user.auth0_user_id;
    const email = req.user.email;
    this.logger.log(
      `Creating one-time purchase checkout for user: ${auth0UserId}`,
    );

    return await this.paddleService.createTransaction(
      auth0UserId,
      email,
      dto.priceId,
    );
  }
}
