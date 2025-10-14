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
import { AuthGuard } from '@nestjs/passport';
import { BillingService } from './billing.service';
import { Transaction, TransactionType } from '@prisma/client';
import { BillingConfigDto } from './dto/billing-config.dto';
import { BillingConfiguration } from '../config/billing.config';
import { AuthenticatedRequest } from '../auth/authenticated-request.interface';
import { PaddleConfiguration } from 'src/config/paddle.config';

@Controller('billing')
@UseGuards(AuthGuard('jwt'))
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
    const balanceCents = await this.billingService.getBalance(auth0UserId);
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
  @Get('config')
  async getBillingConfig(): Promise<BillingConfigDto> {
    const billingConfig =
      this.configService.get<BillingConfiguration>('billing');
    const paddleConfig = this.configService.get<PaddleConfiguration>('paddle');

    if (!billingConfig || !paddleConfig) {
      throw new Error('Billing or Paddle configuration not found');
    }

    // Map funding options to include Paddle price IDs
    const fundingOptions = billingConfig.fundingOptions.map((option) => {
      let priceId = '';

      // Map amount to corresponding Paddle price ID
      switch (option.amountCents) {
        case 300:
          priceId = paddleConfig.priceIds.usd3 || '';
          break;
        case 600:
          priceId = paddleConfig.priceIds.usd6 || '';
          break;
        case 1000:
          priceId = paddleConfig.priceIds.usd10 || '';
          break;
        case 2500:
          priceId = paddleConfig.priceIds.usd25 || '';
          break;
        default:
          priceId = '';
      }

      return {
        amountCents: option.amountCents,
        label: option.label,
        priceId,
      };
    });

    return {
      fundingOptions,
      lowBalanceThresholdCents: billingConfig.lowBalanceThresholdCents,
    };
  }
}
