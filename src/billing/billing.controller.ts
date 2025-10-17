import {
  Controller,
  Get,
  Query,
  UseGuards,
  ParseIntPipe,
  DefaultValuePipe,
  Req,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillingService } from './billing.service';
import { Transaction, TransactionType } from '@prisma/client';
import { BillingConfigDto } from './dto/billing-config.dto';
import { BillingConfiguration } from '../config/billing.config';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { PaddleConfiguration } from 'src/config/paddle.config';
import { Public } from '../common/decorators/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';

@Controller('billing')
@UseGuards(JwtAuthGuard)
export class BillingController {
  constructor(
    private readonly billingService: BillingService,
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
   * @param limit Maximum number of transactions to return
   * @param offset Offset for pagination
   * @param type Optional filter by transaction type
   * @returns Array of transactions
   */
  @Get('transactions')
  async getTransactions(
    @Req() req: AuthenticatedRequest,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Query('offset', new DefaultValuePipe(0), ParseIntPipe) offset: number,
    @Query('type') type?: TransactionType,
  ): Promise<Transaction[]> {
    const auth0UserId = req.user.auth0_user_id;
    return this.billingService.getTransactionHistory(
      auth0UserId,
      limit,
      offset,
      type,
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
}
