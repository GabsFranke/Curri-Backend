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
import { TokenUsage } from './dto/token-usage.dto';
import { TransactionMetadata } from './dto/transaction-metadata.dto';
import {
  LlmConfiguration,
  LlmCost,
  AllLlmProviderCosts,
} from '../config/llm.config';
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {
    // Load LLM costs from configuration
    const llmConfig = this.configService.get<LlmConfiguration>('llm');
    this.llmCosts = llmConfig?.costs || {};

    // Load billing configuration
    const billingConfig =
      this.configService.get<BillingConfiguration>('billing');
    this.markupPercentage = billingConfig?.markupPercentage || 20;

    this.logger.log('BillingService initialized with markup percentage: ' + this.markupPercentage);
  }

  /**
   * Get the current balance for a user
   * @param auth0UserId The Auth0 user ID
   * @returns The balance in cents (as number)
   */
  async getBalance(auth0UserId: string): Promise<number> {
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

      // Convert Decimal to number
      const balance = Number(user.balance_usd_cents);

      this.logger.debug(
        `Balance for user ${auth0UserId}: ${balance} cents`,
      );
      return balance;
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
   * @param amountCents The amount to add in cents (must be positive)
   * @param metadata Optional transaction metadata
   */
  async addBalance(
    auth0UserId: string,
    amountCents: number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    if (amountCents < 0) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount transactions for auditing purposes
    if (amountCents === 0) {
      this.logger.debug(
        `Zero-amount transaction for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Adding ${amountCents} cents to user ${auth0UserId} balance`,
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Update user balance
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              increment: amountCents,
            },
          },
        });

        // Create transaction record
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: this.determineTransactionType(metadata),
            amount_cents: amountCents,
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
          `Successfully added ${amountCents} cents to user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents} cents`,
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
   * @param amountCents The amount to deduct in cents (must be positive)
   * @param metadata Optional transaction metadata
   * @throws InsufficientFundsException if user doesn't have enough balance
   */
  async deductBalance(
    auth0UserId: string,
    amountCents: number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    if (amountCents < 0) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-cost transactions for auditing purposes
    if (amountCents === 0) {
      this.logger.debug(
        `Zero-cost transaction for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Deducting ${amountCents} cents from user ${auth0UserId} balance`,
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

        // Check sufficient balance (convert Decimal to number for comparison)
        const currentBalance = Number(user.balance_usd_cents);
        if (currentBalance < amountCents) {
          throw new InsufficientFundsException(
            amountCents,
            currentBalance,
          );
        }

        // Update user balance
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              decrement: amountCents,
            },
          },
        });

        // Create transaction record (negative amount for deduction)
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.DEDUCTION,
            amount_cents: -amountCents, // Negative for deductions
            balance_after_cents: updatedUser.balance_usd_cents,
            description:
              metadata?.description || 'Balance deducted for usage',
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
          `Successfully deducted ${amountCents} cents from user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents} cents`,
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
   * @param amountCents The amount to refund in cents (must be positive)
   * @param metadata Optional transaction metadata
   */
  async refundBalance(
    auth0UserId: string,
    amountCents: number,
    metadata?: TransactionMetadata,
  ): Promise<void> {
    if (amountCents < 0) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount refunds for auditing purposes
    if (amountCents === 0) {
      this.logger.debug(
        `Zero-amount refund for user ${auth0UserId}, recording for audit purposes`,
      );
    } else {
      this.logger.debug(
        `Processing refund of ${amountCents} cents for user ${auth0UserId}`,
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
              decrement: amountCents,
            },
          },
        });

        // Create transaction record with REFUND type (negative amount)
        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.REFUND,
            amount_cents: -amountCents, // Negative for refunds
            balance_after_cents: updatedUser.balance_usd_cents,
            description:
              metadata?.description || 'Refund processed',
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
          `Successfully processed refund of ${amountCents} cents for user ${auth0UserId}. New balance: ${updatedUser.balance_usd_cents} cents`,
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
   * @param amountCents The amount to check in cents
   * @returns True if user has sufficient balance, false otherwise
   */
  async checkSufficientBalance(
    auth0UserId: string,
    amountCents: number,
  ): Promise<boolean> {
    this.logger.debug(
      `Checking if user ${auth0UserId} has sufficient balance for ${amountCents} cents`,
    );

    try {
      const balance = await this.getBalance(auth0UserId);
      const hasSufficientBalance = balance >= amountCents;

      this.logger.debug(
        `User ${auth0UserId} has ${balance} cents, needs ${amountCents} cents: ${hasSufficientBalance ? 'sufficient' : 'insufficient'}`,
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
   * @returns The cost in cents (rounded up)
   */
  async calculateCostInCents(usage: TokenUsage): Promise<number> {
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

      // Calculate base cost in dollars
      const promptCostDollars =
        usage.promptTokens / modelCosts.promptTokensPerDollar;
      const completionCostDollars =
        usage.completionTokens / modelCosts.completionTokensPerDollar;
      const baseCostDollars = promptCostDollars + completionCostDollars;

      // Apply markup
      const totalCostDollars =
        baseCostDollars * (1 + this.markupPercentage / 100);

      // Convert to cents with 4 decimal places precision
      const costCents = Math.round(totalCostDollars * 100 * 10000) / 10000;

      this.logger.debug(
        `Cost calculation: base=$${baseCostDollars.toFixed(6)}, with ${this.markupPercentage}% markup=$${totalCostDollars.toFixed(6)}, final=${costCents} cents`,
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
   * @param type Optional filter by transaction type
   * @param startDate Optional filter by start date
   * @param endDate Optional filter by end date
   * @returns Array of transactions
   */
  async getTransactionHistory(
    auth0UserId: string,
    limit: number = 50,
    offset: number = 0,
    type?: TransactionType,
    startDate?: Date,
    endDate?: Date,
  ): Promise<Transaction[]> {
    this.logger.debug(
      `Getting transaction history for user ${auth0UserId} (limit: ${limit}, offset: ${offset})`,
    );

    try {
      const where: Prisma.TransactionWhereInput = {
        auth0_user_id: auth0UserId,
      };

      // Add type filter if provided
      if (type) {
        where.type = type;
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

      return transactions;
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
      const providerCosts = this.llmCosts[provider as keyof AllLlmProviderCosts];
      if (providerCosts && providerCosts[modelName]) {
        return providerCosts[modelName];
      }
    }
    return null;
  }

  /**
   * Calculate fallback cost when model pricing is not found
   * Uses conservative GPT-4 pricing as fallback
   * @param usage Token usage information
   * @returns The cost in fractional cents
   */
  private calculateFallbackCost(usage: TokenUsage): number {
    // Use GPT-4 pricing as conservative fallback
    const fallbackPromptTPD = 200000; // $5 per 1M tokens
    const fallbackCompletionTPD = 66666; // $15 per 1M tokens

    const promptCostDollars = usage.promptTokens / fallbackPromptTPD;
    const completionCostDollars = usage.completionTokens / fallbackCompletionTPD;
    const baseCostDollars = promptCostDollars + completionCostDollars;

    const totalCostDollars = baseCostDollars * (1 + this.markupPercentage / 100);
    // Convert to cents with 4 decimal places precision
    return Math.round(totalCostDollars * 100 * 10000) / 10000;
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
