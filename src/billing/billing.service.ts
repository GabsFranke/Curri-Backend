import {
  Injectable,
  NotFoundException,
  BadRequestException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../database/prisma.service';
import { LoggerService } from '../logger/logger.service';
import { Transaction, TransactionType, Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { TokenUsage } from './dto/token-usage.dto';
import { TransactionMetadata } from './dto/transaction-metadata.dto';
import {
  LlmConfiguration,
  LlmSimpleCost,
  LlmCost,
  AllLlmProviderCosts,
  isTieredCost,
} from '../models-config/llm.config';
import { BillingConfiguration } from '../config/billing.config';

/**
 * Custom exception for insufficient funds scenarios
 */
export class InsufficientFundsException extends HttpException {
  constructor(requiredCents: number, availableCents: number) {
    super(
      {
        statusCode: HttpStatus.PAYMENT_REQUIRED,
        message: 'Insufficient funds',
        error: 'InsufficientFunds',
        details: {
          requiredCents,
          availableCents,
          shortfallCents: requiredCents - availableCents,
        },
      },
      HttpStatus.PAYMENT_REQUIRED,
    );
  }
}

@Injectable()
export class BillingService {
  private readonly llmCosts: AllLlmProviderCosts;
  private readonly markupPercentage: number;
  private readonly fallbackModelName: string;
  private readonly fallbackPromptTPD: number;
  private readonly fallbackCompletionTPD: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    // Load LLM costs from configuration
    const llmConfig = this.configService.get<LlmConfiguration>('llm');
    this.llmCosts = llmConfig?.costs || {};

    // Load fallback pricing from configuration
    const fallbackPricing = llmConfig?.fallbackPricing;
    this.fallbackModelName = fallbackPricing?.modelName || 'gpt-4o';
    this.fallbackPromptTPD = fallbackPricing?.promptTokensPerDollar || 200000;
    this.fallbackCompletionTPD =
      fallbackPricing?.completionTokensPerDollar || 66666;

    // Load billing configuration
    const billingConfig =
      this.configService.get<BillingConfiguration>('billing');
    this.markupPercentage = billingConfig?.markupPercentage || 20;

    this.logger.log(
      `BillingService initialized with markup: ${this.markupPercentage}%, fallback model: ${this.fallbackModelName}`,
    );
  }

  /**
   * Get the current balance for a user
   * @param auth0UserId The Auth0 user ID
   * @returns The balance in cents (as Decimal for precision)
   */
  async getBalance(auth0UserId: string): Promise<Decimal> {
    this.logger.debug(`Getting balance for user: ${auth0UserId}`);

    try {
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
        select: { balance_usd_cents: true },
      });

      if (!user) {
        throw new NotFoundException(
          `User with Auth0 ID ${auth0UserId} not found`,
        );
      }

      this.logger.debug(
        `Balance for user ${auth0UserId}: ${user.balance_usd_cents.toString()} cents`,
      );
      return user.balance_usd_cents;
    } catch (error) {
      this.logger.error(
        `Error getting balance for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Add balance to a user's account with transaction logging
   * @param auth0UserId The Auth0 user ID
   * @param amountCents The amount to add in cents (must be positive, accepts Decimal or number)
   * @param metadata Optional transaction metadata
   */
  async addBalance(
    auth0UserId: string,
    amountCents: Decimal | number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    const amount = new Decimal(amountCents);

    if (amount.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount transactions for auditing purposes
    if (amount.isZero()) {
      this.logger.debug(
        `Zero-amount transaction for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Adding ${amount.toString()} cents to user ${auth0UserId} balance`,
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Update user balance
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              increment: amount,
            },
          },
        });

        // Create transaction record
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: this.determineTransactionType(metadata),
            amount_cents: amount,
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata?.description || 'Balance added',
            paddle_transaction_id: metadata?.paddleTransactionId,
            paddle_subscription_id: metadata?.paddleSubscriptionId,
            agent_task_id: metadata?.agentTaskId,
            session_id: metadata?.sessionId,
            metadata: metadata
              ? {
                  modelName: metadata.modelName,
                  promptTokens: metadata.promptTokens,
                  completionTokens: metadata.completionTokens,
                }
              : undefined,
          },
        });

        this.logger.log(
          `Successfully added ${amount.toString()} cents to user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });
    } catch (error) {
      this.logger.error(
        `Error adding balance for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Deduct balance from a user's account with atomic operations
   * @param auth0UserId The Auth0 user ID
   * @param amountCents The amount to deduct in cents (must be positive, accepts Decimal or number)
   * @param metadata Optional transaction metadata
   * @throws InsufficientFundsException if user doesn't have enough balance
   */
  async deductBalance(
    auth0UserId: string,
    amountCents: Decimal | number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    const amount = new Decimal(amountCents);

    if (amount.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-cost transactions for auditing purposes
    if (amount.isZero()) {
      this.logger.debug(
        `Zero-cost transaction for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Deducting ${amount.toString()} cents from user ${auth0UserId} balance`,
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Get current balance with row lock
        const user = await tx.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
          select: { balance_usd_cents: true },
        });

        if (!user) {
          throw new NotFoundException(
            `User with Auth0 ID ${auth0UserId} not found`,
          );
        }

        // Check sufficient balance using Decimal comparison
        if (user.balance_usd_cents.lessThan(amount)) {
          throw new InsufficientFundsException(
            amount.toNumber(),
            user.balance_usd_cents.toNumber(),
          );
        }

        // Update user balance
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              decrement: amount,
            },
          },
        });

        // Create transaction record (negative amount for deduction)
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.DEDUCTION,
            amount_cents: amount.negated(), // Negative for deductions
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata?.description || 'Balance deducted for usage',
            paddle_transaction_id: metadata?.paddleTransactionId,
            paddle_subscription_id: metadata?.paddleSubscriptionId,
            agent_task_id: metadata?.agentTaskId,
            session_id: metadata?.sessionId,
            metadata: metadata
              ? {
                  modelName: metadata.modelName,
                  promptTokens: metadata.promptTokens,
                  completionTokens: metadata.completionTokens,
                }
              : undefined,
          },
        });

        this.logger.log(
          `Successfully deducted ${amount.toString()} cents from user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });
    } catch (error) {
      this.logger.error(
        `Error deducting balance for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Process a refund by deducting balance from a user's account
   * @param auth0UserId The Auth0 user ID
   * @param amountCents The amount to refund in cents (must be positive, accepts Decimal or number)
   * @param metadata Optional transaction metadata
   */
  async refundBalance(
    auth0UserId: string,
    amountCents: Decimal | number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    const amount = new Decimal(amountCents);

    if (amount.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount refunds for auditing purposes
    if (amount.isZero()) {
      this.logger.debug(
        `Zero-amount refund for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Processing refund of ${amount.toString()} cents for user ${auth0UserId}`,
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Get current balance
        const user = await tx.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
          select: { balance_usd_cents: true },
        });

        if (!user) {
          throw new NotFoundException(
            `User with Auth0 ID ${auth0UserId} not found`,
          );
        }

        // Update user balance (deduct refunded amount)
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              decrement: amount,
            },
          },
        });

        // Create transaction record with REFUND type (negative amount)
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.REFUND,
            amount_cents: amount.negated(), // Negative for refunds
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata?.description || 'Refund processed',
            paddle_transaction_id: metadata?.paddleTransactionId,
            paddle_subscription_id: metadata?.paddleSubscriptionId,
            agent_task_id: metadata?.agentTaskId,
            session_id: metadata?.sessionId,
            metadata: metadata
              ? {
                  modelName: metadata.modelName,
                  promptTokens: metadata.promptTokens,
                  completionTokens: metadata.completionTokens,
                }
              : undefined,
          },
        });

        this.logger.log(
          `Successfully processed refund of ${amount.toString()} cents for user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });
    } catch (error) {
      this.logger.error(
        `Error processing refund for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Check if a user has sufficient balance
   * @param auth0UserId The Auth0 user ID
   * @param amountCents The amount to check in cents (accepts Decimal or number)
   * @returns True if user has sufficient balance, false otherwise
   */
  async checkSufficientBalance(
    auth0UserId: string,
    amountCents: Decimal | number,
  ): Promise<boolean> {
    const amount = new Decimal(amountCents);

    this.logger.debug(
      `Checking if user ${auth0UserId} has sufficient balance for ${amount.toString()} cents`,
    );

    try {
      const balance = await this.getBalance(auth0UserId);
      const hasSufficientBalance = balance.greaterThanOrEqualTo(amount);

      this.logger.debug(
        `User ${auth0UserId} has ${balance.toString()} cents, needs ${amount.toString()} cents: ${hasSufficientBalance ? 'sufficient' : 'insufficient'}`,
      );

      return hasSufficientBalance;
    } catch (error) {
      this.logger.error(
        `Error checking sufficient balance for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Calculate the cost in cents for LLM token usage
   * @param usage Token usage information including model name
   * @returns The cost in cents as Decimal for precision
   */
  calculateCostInCents(usage: TokenUsage): Decimal {
    this.logger.debug(
      `Calculating cost for model ${usage.model}: ${usage.promptTokens} prompt tokens, ${usage.completionTokens} completion tokens`,
    );

    try {
      // Find the model costs
      const modelCosts = this.findModelCosts(usage.model);

      if (!modelCosts) {
        this.logger.warn(
          `No cost information found for model: ${usage.model}. Using fallback estimation.`,
        );
        // Fallback: use a conservative estimate (e.g., GPT-4 pricing)
        return this.calculateFallbackCost(usage);
      }

      let costTier: LlmSimpleCost;

      if (isTieredCost(modelCosts)) {
        // Tiered pricing logic
        const tier = modelCosts.find((t) => usage.promptTokens <= t.upTo);
        if (!tier) {
          this.logger.warn(
            `No suitable pricing tier found for model ${usage.model} with ${usage.promptTokens} prompt tokens. Using fallback.`,
          );
          return this.calculateFallbackCost(usage);
        }
        costTier = tier;
      } else {
        // Simple pricing logic
        costTier = modelCosts;
      }

      // Calculate base cost in dollars using Decimal for precision
      const promptCostDollars = new Decimal(usage.promptTokens).dividedBy(
        costTier.promptTokensPerDollar,
      );
      const completionCostDollars = new Decimal(
        usage.completionTokens,
      ).dividedBy(costTier.completionTokensPerDollar);
      const baseCostDollars = promptCostDollars.plus(completionCostDollars);

      // Apply markup
      const markupMultiplier = new Decimal(1).plus(
        new Decimal(this.markupPercentage).dividedBy(100),
      );
      const totalCostDollars = baseCostDollars.times(markupMultiplier);

      // Convert to cents (multiply by 100) and round to 4 decimal places
      const costCents = totalCostDollars.times(100).toDecimalPlaces(4);

      this.logger.debug(
        `Cost calculation: base=$${baseCostDollars.toFixed(6)}, with ${this.markupPercentage}% markup=$${totalCostDollars.toFixed(6)}, final=${costCents.toString()} cents`,
      );

      return costCents;
    } catch (error) {
      this.logger.error(
        `Error calculating cost for model ${usage.model}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get transaction history for a user with pagination
   * @param auth0UserId The Auth0 user ID
   * @param limit Maximum number of transactions to return (default: 50)
   * @param offset Offset for pagination (default: 0)
   * @param category Optional filter by transaction category ('ALL', 'CREDIT', 'DEDUCTION')
   * @param startDate Optional filter by start date
   * @param endDate Optional filter by end date
   * @returns Array of transactions with an added 'category' field
   */
  async getTransactionHistory(
    auth0UserId: string,
    limit: number = 50,
    offset: number = 0,
    category: 'ALL' | 'CREDIT' | 'DEDUCTION' = 'ALL',
    startDate?: Date,
    endDate?: Date,
  ): Promise<(Transaction & { category: 'CREDIT' | 'DEDUCTION' })[]> {
    this.logger.debug(
      `Getting transaction history for user ${auth0UserId} (limit: ${limit}, offset: ${offset}, category: ${category})`,
    );

    try {
      const where: Prisma.TransactionWhereInput = {
        auth0_user_id: auth0UserId,
      };

      // Add category filter if provided
      if (category === 'CREDIT') {
        where.amount_cents = { gt: 0 };
      } else if (category === 'DEDUCTION') {
        where.amount_cents = { lt: 0 };
      }

      // Add date range filter if provided
      if (startDate || endDate) {
        where.created_at = {};
        if (startDate) {
          where.created_at.gte = startDate;
        }
        if (endDate) {
          where.created_at.lte = endDate;
        }
      }

      const transactions = await this.prisma.transaction.findMany({
        where,
        orderBy: {
          created_at: 'desc',
        },
        take: limit,
        skip: offset,
      });

      this.logger.debug(
        `Found ${transactions.length} transactions for user ${auth0UserId}`,
      );

      // Add category to each transaction before returning
      const transactionsWithCategory = transactions.map((t) => ({
        ...t,
        category:
          t.amount_cents.isPositive() || t.amount_cents.isZero()
            ? ('CREDIT' as const)
            : ('DEDUCTION' as const),
      }));

      return transactionsWithCategory;
    } catch (error) {
      this.logger.error(
        `Error getting transaction history for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Find model costs from the LLM configuration
   * @param modelName The model name to search for
   * @returns The cost information or null if not found
   */
  private findModelCosts(modelName: string): LlmCost | null {
    // Search through all providers
    for (const provider of Object.keys(this.llmCosts)) {
      const providerCosts =
        this.llmCosts[provider as keyof AllLlmProviderCosts];
      if (providerCosts && providerCosts[modelName]) {
        return providerCosts[modelName];
      }
    }
    return null;
  }

  /**
   * Calculate fallback cost when model pricing is not found
   * Uses configured fallback pricing from llm.config.ts
   * @param usage Token usage information
   * @returns The cost in fractional cents as Decimal
   */
  private calculateFallbackCost(usage: TokenUsage): Decimal {
    this.logger.warn(
      `Using fallback pricing (${this.fallbackModelName}) for model: ${usage.model}`,
    );

    const promptCostDollars = new Decimal(usage.promptTokens).dividedBy(
      this.fallbackPromptTPD,
    );
    const completionCostDollars = new Decimal(usage.completionTokens).dividedBy(
      this.fallbackCompletionTPD,
    );
    const baseCostDollars = promptCostDollars.plus(completionCostDollars);

    const markupMultiplier = new Decimal(1).plus(
      new Decimal(this.markupPercentage).dividedBy(100),
    );
    const totalCostDollars = baseCostDollars.times(markupMultiplier);

    // Convert to cents with 4 decimal places precision
    return totalCostDollars.times(100).toDecimalPlaces(4);
  }

  /**
   * Determine transaction type from metadata
   * @param metadata Transaction metadata
   * @returns The appropriate transaction type
   */
  private determineTransactionType(
    metadata?: TransactionMetadata,
  ): TransactionType {
    if (metadata?.paddleSubscriptionId) {
      return TransactionType.SUBSCRIPTION_CREDIT;
    }
    if (metadata?.paddleTransactionId) {
      return TransactionType.PURCHASE;
    }
    return TransactionType.ADJUSTMENT;
  }
}
