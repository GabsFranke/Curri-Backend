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

// Anthropic's 5-minute cache write premium, for a model with no write price
export const DEFAULT_CACHE_WRITE_PRICE_RATIO = 1.25;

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
    this.logger.debug(`Getting balance`);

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

      this.logger.debug(`Balance: ${user.balance_usd_cents.toString()} cents`);
      return user.balance_usd_cents;
    } catch (error) {
      this.logger.error(
        `Error getting balance: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Get detailed balance breakdown for a user
   * @param auth0UserId The Auth0 user ID
   * @returns Object with total, purchased, and subscription balances
   */
  async getBalanceBreakdown(auth0UserId: string): Promise<{
    total: Decimal;
    purchased: Decimal;
    subscription: Decimal;
  }> {
    this.logger.debug(`Getting balance breakdown`);

    try {
      const user = await this.prisma.appUser.findUnique({
        where: { auth0_user_id: auth0UserId },
        select: {
          balance_usd_cents: true,
          purchased_balance_usd_cents: true,
          subscription_balance_usd_cents: true,
        },
      });

      if (!user) {
        throw new NotFoundException(
          `User with Auth0 ID ${auth0UserId} not found`,
        );
      }

      return {
        total: user.balance_usd_cents,
        purchased: user.purchased_balance_usd_cents,
        subscription: user.subscription_balance_usd_cents,
      };
    } catch (error) {
      this.logger.error(
        `Error getting balance breakdown: ${error instanceof Error ? error.message : String(error)}`,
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
  ): Promise<{ created: boolean; transaction?: Transaction }> {
    const amount = new Decimal(amountCents);

    if (amount.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount transactions for auditing purposes
    if (amount.isZero()) {
      this.logger.debug(
        `Zero-amount transaction, recording for audit purposes`,
      );
    } else {
      this.logger.debug(`Adding ${amount.toString()} cents to balance`);
    }

    // Determine if this is subscription or purchased credit
    const isSubscriptionCredit =
      metadata?.lemonSqueezySubscriptionId &&
      this.determineTransactionType(metadata) ===
        TransactionType.SUBSCRIPTION_CREDIT;

    try {
      let created = false;
      let transaction: Transaction | undefined;

      await this.prisma.$transaction(async (tx) => {
        // Check idempotency - multiple strategies

        // Strategy 1: Explicit idempotency key (highest priority)
        if (metadata?.idempotencyKey) {
          const existing = await tx.transaction.findUnique({
            where: { idempotency_key: metadata.idempotencyKey },
          });
          if (existing) {
            this.logger.log(
              `Transaction with idempotency key ${metadata.idempotencyKey} already exists, skipping`,
            );
            transaction = existing;
            return;
          }
        }

        // Strategy 2: Order ID (for one-time purchases)
        if (metadata?.lemonSqueezyOrderId) {
          const existing = await tx.transaction.findUnique({
            where: { order_id: metadata.lemonSqueezyOrderId },
          });
          if (existing) {
            this.logger.log(
              `Transaction for order ${metadata.lemonSqueezyOrderId} already exists, skipping`,
            );
            transaction = existing;
            return;
          }
        }

        // Strategy 3: Subscription ID + description pattern (for recurring)
        if (metadata?.lemonSqueezySubscriptionId && metadata?.description) {
          const existing = await tx.transaction.findFirst({
            where: {
              subscription_id: metadata.lemonSqueezySubscriptionId,
              description: metadata.description,
              type: this.determineTransactionType(metadata),
            },
          });
          if (existing) {
            this.logger.log(
              `Transaction for subscription ${metadata.lemonSqueezySubscriptionId} with description "${metadata.description}" already exists, skipping`,
            );
            transaction = existing;
            return;
          }
        }

        // No existing transaction found - proceed with creation

        // Update user balance - increment both total and the appropriate sub-balance
        const updateData: {
          balance_usd_cents: { increment: number | Prisma.Decimal };
          subscription_balance_usd_cents?: {
            increment: number | Prisma.Decimal;
          };
          purchased_balance_usd_cents?: { increment: number | Prisma.Decimal };
        } = {
          balance_usd_cents: {
            increment: amount,
          },
        };

        if (isSubscriptionCredit) {
          updateData.subscription_balance_usd_cents = {
            increment: amount,
          };
        } else {
          updateData.purchased_balance_usd_cents = {
            increment: amount,
          };
        }

        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: updateData,
        });

        // If subscription credit, also update the subscription record
        if (isSubscriptionCredit && metadata?.lemonSqueezySubscriptionId) {
          await tx.subscription.update({
            where: {
              subscription_id: metadata.lemonSqueezySubscriptionId,
            },
            data: {
              current_period_credits_cents: {
                increment: amount,
              },
            },
          });
        }

        // Create transaction record
        transaction = await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: this.determineTransactionType(metadata),
            amount_cents: amount,
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata?.description || 'Balance added',
            order_id: metadata?.lemonSqueezyOrderId,
            subscription_id: metadata?.lemonSqueezySubscriptionId,
            idempotency_key: metadata?.idempotencyKey,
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

        created = true;

        this.logger.log(
          `Successfully added ${amount.toString()} cents (${isSubscriptionCredit ? 'subscription' : 'purchased'}). New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });

      return { created, transaction };
    } catch (error) {
      // Handle unique constraint violations gracefully
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code: string }).code === 'P2002'
      ) {
        this.logger.log('Transaction already exists (caught unique violation)');
        return { created: false };
      }

      this.logger.error(
        `Error adding balance: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Deduct balance from a user's account with atomic operations
   * Deducts from subscription credits first, then purchased credits
   * @param auth0UserId The Auth0 user ID
   * @param amountCents The amount to deduct in cents (must be positive, accepts Decimal or number)
   * @param metadata Optional transaction metadata. Its `idempotencyKey` is
   *   stored on the DEDUCTION row, which is unique: a second deduction with
   *   the same key fails with Prisma `P2002` and rolls back, so the caller
   *   can treat it as already charged.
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
      this.logger.debug(`Zero-cost transaction, recording for audit purposes`);
    } else {
      this.logger.debug(`Deducting ${amount.toString()} cents from balance`);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Lock the user's row first: two deductions at once (two match run
        // lanes charging together) would otherwise both pass the balance
        // check on the same read and overdraw it. NO KEY UPDATE serializes
        // deductions without blocking the key-share locks that inserts into
        // the tables referencing app_users take.
        await tx.$queryRaw`
          SELECT 1 FROM "identity_billing"."app_users"
          WHERE auth0_user_id = ${auth0UserId}
          FOR NO KEY UPDATE
        `;
        // Get current balance, under that lock
        const user = await tx.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
          select: {
            balance_usd_cents: true,
            subscription_balance_usd_cents: true,
            purchased_balance_usd_cents: true,
          },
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

        // Deduct from subscription credits first, then purchased
        let remainingToDeduct = amount;
        let subscriptionDeduction = new Decimal(0);
        let purchasedDeduction = new Decimal(0);

        if (user.subscription_balance_usd_cents.greaterThan(0)) {
          subscriptionDeduction = Decimal.min(
            user.subscription_balance_usd_cents,
            remainingToDeduct,
          );
          remainingToDeduct = remainingToDeduct.minus(subscriptionDeduction);
        }

        if (remainingToDeduct.greaterThan(0)) {
          purchasedDeduction = remainingToDeduct;
        }

        // Update user balance
        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: {
              decrement: amount,
            },
            subscription_balance_usd_cents: {
              decrement: subscriptionDeduction,
            },
            purchased_balance_usd_cents: {
              decrement: purchasedDeduction,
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
            order_id: metadata?.lemonSqueezyOrderId,
            subscription_id: metadata?.lemonSqueezySubscriptionId,
            idempotency_key: metadata?.idempotencyKey,
            agent_task_id: metadata?.agentTaskId,
            session_id: metadata?.sessionId,
            metadata: metadata
              ? {
                  // Spread first so the fixed billing keys always win.
                  ...(metadata.extra ?? {}),
                  modelName: metadata.modelName,
                  promptTokens: metadata.promptTokens,
                  completionTokens: metadata.completionTokens,
                  subscriptionDeduction: subscriptionDeduction.toNumber(),
                  purchasedDeduction: purchasedDeduction.toNumber(),
                }
              : undefined,
          },
        });

        this.logger.log(
          `Successfully deducted ${amount.toString()} cents (${subscriptionDeduction.toString()} from subscription, ${purchasedDeduction.toString()} from purchased). New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });
    } catch (error) {
      this.logger.error(
        `Error deducting balance: ${error instanceof Error ? error.message : String(error)}`,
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
  ): Promise<{ created: boolean; transaction?: Transaction }> {
    const amount = new Decimal(amountCents);

    if (amount.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    // Allow zero-amount refunds for auditing purposes
    if (amount.isZero()) {
      this.logger.debug(`Zero-amount refund, recording for audit purposes`);
    } else {
      this.logger.debug(`Processing refund of ${amount.toString()} cents`);
    }

    try {
      let created = false;
      let transaction: Transaction | undefined;

      await this.prisma.$transaction(async (tx) => {
        // Check idempotency - multiple strategies

        // Strategy 1: Explicit idempotency key (highest priority)
        if (metadata?.idempotencyKey) {
          const existing = await tx.transaction.findUnique({
            where: { idempotency_key: metadata.idempotencyKey },
          });
          if (existing) {
            this.logger.log(
              `Refund transaction with idempotency key ${metadata.idempotencyKey} already exists, skipping`,
            );
            transaction = existing;
            return;
          }
        }

        // Strategy 2: Order ID (for order refunds)
        // Note: We can't use order_id directly as it's used for the original purchase
        // Instead, we rely on idempotency key or description pattern

        // Strategy 3: Subscription ID + description pattern
        if (metadata?.lemonSqueezySubscriptionId && metadata?.description) {
          const existing = await tx.transaction.findFirst({
            where: {
              subscription_id: metadata.lemonSqueezySubscriptionId,
              description: metadata.description,
              type: TransactionType.REFUND,
            },
          });
          if (existing) {
            this.logger.log(
              `Refund transaction for subscription ${metadata.lemonSqueezySubscriptionId} with description "${metadata.description}" already exists, skipping`,
            );
            transaction = existing;
            return;
          }
        }

        // No existing refund found - proceed with creation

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

        // Check if refund would result in negative balance
        if (user.balance_usd_cents.lessThan(amount)) {
          this.logger.warn(
            `Refund amount (${amount.toString()}) exceeds current balance (${user.balance_usd_cents.toString()}). ` +
              `This may indicate credits were already used. Capping refund to current balance.`,
          );
          // Note: In production, you should only issue partial refunds through Lemon Squeezy
          // for the unused portion. This prevents negative balances.
          throw new BadRequestException(
            `Cannot refund ${amount.toString()} cents. User only has ${user.balance_usd_cents.toString()} cents remaining. ` +
              `Please issue a partial refund for the unused portion only.`,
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
        transaction = await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.REFUND,
            amount_cents: amount.negated(), // Negative for refunds
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata?.description || 'Refund processed',
            order_id: metadata?.lemonSqueezyOrderId,
            subscription_id: metadata?.lemonSqueezySubscriptionId,
            idempotency_key: metadata?.idempotencyKey,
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

        created = true;

        this.logger.log(
          `Successfully processed refund of ${amount.toString()} cents. New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });

      return { created, transaction };
    } catch (error) {
      // Handle unique constraint violations gracefully
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code: string }).code === 'P2002'
      ) {
        this.logger.log(
          'Refund transaction already exists (caught unique violation)',
        );
        return { created: false };
      }

      this.logger.error(
        `Error processing refund: ${error instanceof Error ? error.message : String(error)}`,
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
      `Checking if sufficient balance for ${amount.toString()} cents`,
    );

    try {
      const balance = await this.getBalance(auth0UserId);
      const hasSufficientBalance = balance.greaterThanOrEqualTo(amount);

      this.logger.debug(
        `Has ${balance.toString()} cents, needs ${amount.toString()} cents: ${hasSufficientBalance ? 'sufficient' : 'insufficient'}`,
      );

      return hasSufficientBalance;
    } catch (error) {
      this.logger.error(
        `Error checking sufficient balance: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Calculate the cost in cents for LLM token usage
   * @param usage Token usage information including model name
   * @param options.quiet Skip the two debug lines of the calculation (an
   *   estimate that prices many calls logs once itself); warnings and
   *   errors are always logged
   * @returns The cost in cents as Decimal for precision
   */
  calculateCostInCents(
    usage: TokenUsage,
    options: { quiet?: boolean } = {},
  ): Decimal {
    if (!options.quiet) {
      this.logger.debug(
        `Calculating cost for model ${usage.model}: ${usage.promptTokens} prompt tokens, ${usage.completionTokens} completion tokens, ${usage.cacheReadTokens ?? 0} cache read tokens, ${usage.cacheWriteTokens ?? 0} cache write tokens`,
      );
    }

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
        // Tiered pricing logic: the tier follows the whole input, cached
        // tokens included
        const inputTokens =
          usage.promptTokens +
          (usage.cacheReadTokens ?? 0) +
          (usage.cacheWriteTokens ?? 0);
        const tier = modelCosts.find((t) => inputTokens <= t.upTo);
        if (!tier) {
          this.logger.warn(
            `No suitable pricing tier found for model ${usage.model} with ${inputTokens} input tokens. Using fallback.`,
          );
          return this.calculateFallbackCost(usage);
        }
        costTier = tier;
      } else {
        // Simple pricing logic
        costTier = modelCosts;
      }

      // Calculate base cost in dollars using Decimal for precision
      const promptCostDollars = this.promptCostDollars(usage, costTier);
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

      if (!options.quiet) {
        this.logger.debug(
          `Cost calculation: base=$${baseCostDollars.toFixed(6)}, with ${this.markupPercentage}% markup=$${totalCostDollars.toFixed(6)}, final=${costCents.toString()} cents`,
        );
      }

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
      `Getting transaction history (limit: ${limit}, offset: ${offset}, category: ${category})`,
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

      this.logger.debug(`Found ${transactions.length} transactions`);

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
        `Error getting transaction history: ${error instanceof Error ? error.message : String(error)}`,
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

    // The fallback has no cache prices: the default rule prices cache tokens
    const promptCostDollars = this.promptCostDollars(usage, {
      promptTokensPerDollar: this.fallbackPromptTPD,
      completionTokensPerDollar: this.fallbackCompletionTPD,
    });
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
   * Dollar cost of the input: prompt tokens at the prompt rate, cache reads
   * and cache writes at the tier's cache prices. Without them, reads bill at
   * the full prompt rate (never under a model's real price) and writes at
   * DEFAULT_CACHE_WRITE_PRICE_RATIO times it.
   */
  private promptCostDollars(usage: TokenUsage, cost: LlmSimpleCost): Decimal {
    const cacheReadTokensPerDollar =
      cost.cacheReadTokensPerDollar ?? cost.promptTokensPerDollar;
    const cacheWriteTokensPerDollar =
      cost.cacheWriteTokensPerDollar ??
      new Decimal(cost.promptTokensPerDollar).dividedBy(
        DEFAULT_CACHE_WRITE_PRICE_RATIO,
      );

    return new Decimal(usage.promptTokens)
      .dividedBy(cost.promptTokensPerDollar)
      .plus(
        new Decimal(usage.cacheReadTokens ?? 0).dividedBy(
          cacheReadTokensPerDollar,
        ),
      )
      .plus(
        new Decimal(usage.cacheWriteTokens ?? 0).dividedBy(
          cacheWriteTokensPerDollar,
        ),
      );
  }

  /**
   * Clear subscription credits when subscription ends/cancels
   * This removes only subscription credits, preserving purchased credits.
   * Repeatable: with nothing left to clear it changes nothing. Callers are
   * deduplicated per webhook event.
   * @param auth0UserId The Auth0 user ID
   * @param subscriptionId The Lemon Squeezy subscription ID
   * @returns Amount of credits cleared
   */
  async clearSubscriptionCredits(
    auth0UserId: string,
    subscriptionId: string,
  ): Promise<Decimal> {
    this.logger.log(
      `Clearing subscription credits for subscription ${subscriptionId}`,
    );

    try {
      let clearedAmount = new Decimal(0);

      await this.prisma.$transaction(async (tx) => {
        // Get current subscription balance
        const user = await tx.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
          select: {
            subscription_balance_usd_cents: true,
            balance_usd_cents: true,
          },
        });

        if (!user) {
          throw new NotFoundException(
            `User with Auth0 ID ${auth0UserId} not found`,
          );
        }

        clearedAmount = user.subscription_balance_usd_cents;

        // Only proceed if there are subscription credits to clear
        if (clearedAmount.greaterThan(0)) {
          // Update user balance - remove subscription credits
          const updatedUser = await tx.appUser.update({
            where: { auth0_user_id: auth0UserId },
            data: {
              balance_usd_cents: {
                decrement: clearedAmount,
              },
              subscription_balance_usd_cents: 0,
            },
          });

          // Reset subscription period credits
          await tx.subscription.update({
            where: { subscription_id: subscriptionId },
            data: {
              current_period_credits_cents: 0,
            },
          });

          // Create transaction record for audit trail
          await tx.transaction.create({
            data: {
              auth0_user_id: auth0UserId,
              type: TransactionType.ADJUSTMENT,
              amount_cents: clearedAmount.negated(),
              balance_after_cents: updatedUser.balance_usd_cents,
              description: `Subscription credits cleared - subscription ended`,
              subscription_id: subscriptionId,
            },
          });

          this.logger.log(
            `Cleared ${clearedAmount.toString()} cents of subscription credits. Remaining balance: ${updatedUser.balance_usd_cents.toString()} cents (all purchased)`,
          );
        } else {
          this.logger.log(`No subscription credits to clear`);
        }
      });

      return clearedAmount;
    } catch (error) {
      this.logger.error(
        `Error clearing subscription credits: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Start a new billing period for a subscription: its credits replace whatever
   * subscription credits are left from the previous period (those expire).
   * Purchased credits are untouched.
   * @param auth0UserId The Auth0 user ID
   * @param creditsCents The credits of the plan for the new period
   * @param metadata Needs `lemonSqueezySubscriptionId` and `idempotencyKey`
   * @returns created=false if this period was already granted
   */
  async renewSubscriptionCredits(
    auth0UserId: string,
    creditsCents: Decimal | number,
    metadata: TransactionMetadata & {
      lemonSqueezySubscriptionId: string;
      idempotencyKey: string;
    },
  ): Promise<{ created: boolean; expiredCents: Decimal }> {
    const credits = new Decimal(creditsCents);

    if (credits.isNegative()) {
      throw new BadRequestException('Amount must be non-negative');
    }

    const subscriptionId = metadata.lemonSqueezySubscriptionId;

    try {
      let created = false;
      let expiredCents = new Decimal(0);

      await this.prisma.$transaction(async (tx) => {
        const existing = await tx.transaction.findUnique({
          where: { idempotency_key: metadata.idempotencyKey },
        });
        if (existing) {
          this.logger.log(
            `Transaction with idempotency key ${metadata.idempotencyKey} already exists, skipping`,
          );
          return;
        }

        // Lock the user's row so a deduction can't read the balance mid-reset
        await tx.$queryRaw`
          SELECT 1 FROM "identity_billing"."app_users"
          WHERE auth0_user_id = ${auth0UserId}
          FOR NO KEY UPDATE
        `;
        const user = await tx.appUser.findUnique({
          where: { auth0_user_id: auth0UserId },
          select: {
            balance_usd_cents: true,
            subscription_balance_usd_cents: true,
          },
        });

        if (!user) {
          throw new NotFoundException(
            `User with Auth0 ID ${auth0UserId} not found`,
          );
        }

        expiredCents = user.subscription_balance_usd_cents;
        const balanceAfterExpiry = user.balance_usd_cents.minus(expiredCents);

        const updatedUser = await tx.appUser.update({
          where: { auth0_user_id: auth0UserId },
          data: {
            balance_usd_cents: balanceAfterExpiry.plus(credits),
            subscription_balance_usd_cents: credits,
          },
        });

        await tx.subscription.update({
          where: { subscription_id: subscriptionId },
          data: { current_period_credits_cents: credits },
        });

        // Audit trail for the credits that expired, like clearSubscriptionCredits
        if (expiredCents.greaterThan(0)) {
          await tx.transaction.create({
            data: {
              auth0_user_id: auth0UserId,
              type: TransactionType.ADJUSTMENT,
              amount_cents: expiredCents.negated(),
              balance_after_cents: balanceAfterExpiry,
              description: `Subscription credits expired - billing period ended`,
              subscription_id: subscriptionId,
            },
          });
        }

        await tx.transaction.create({
          data: {
            auth0_user_id: auth0UserId,
            type: TransactionType.SUBSCRIPTION_CREDIT,
            amount_cents: credits,
            balance_after_cents: updatedUser.balance_usd_cents,
            description: metadata.description || 'Subscription credits',
            subscription_id: subscriptionId,
            idempotency_key: metadata.idempotencyKey,
          },
        });

        created = true;

        this.logger.log(
          `Renewed subscription credits to ${credits.toString()} cents, ${expiredCents.toString()} cents expired. New balance: ${updatedUser.balance_usd_cents.toString()} cents`,
        );
      });

      return { created, expiredCents };
    } catch (error) {
      // Handle unique constraint violations gracefully
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        (error as { code: string }).code === 'P2002'
      ) {
        this.logger.log('Transaction already exists (caught unique violation)');
        return { created: false, expiredCents: new Decimal(0) };
      }

      this.logger.error(
        `Error renewing subscription credits: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Determine transaction type from metadata
   * @param metadata Transaction metadata
   * @returns The appropriate transaction type
   */
  private determineTransactionType(
    metadata?: TransactionMetadata,
  ): TransactionType {
    if (metadata?.isPromotional) {
      return TransactionType.PROMOTIONAL_CREDIT;
    }
    if (metadata?.lemonSqueezySubscriptionId) {
      return TransactionType.SUBSCRIPTION_CREDIT;
    }
    if (metadata?.lemonSqueezyOrderId) {
      return TransactionType.PURCHASE;
    }
    return TransactionType.ADJUSTMENT;
  }

  /**
   * Calculate refundable amount for an order
   * Used by admins to determine how much can be refunded based on unused credits
   *
   * @param auth0UserId User's Auth0 ID
   * @param orderId Lemon Squeezy order ID
   * @returns Refund calculation details
   */
  async calculateRefundableAmount(
    auth0UserId: string,
    orderId: string,
  ): Promise<{
    originalAmountCents: number;
    currentBalanceCents: number;
    refundableAmountCents: number;
    alreadyRefundedCents: number;
    message: string;
  }> {
    // Find the original purchase transaction
    const purchaseTransaction = await this.prisma.transaction.findFirst({
      where: {
        auth0_user_id: auth0UserId,
        order_id: orderId,
        type: TransactionType.PURCHASE,
      },
      orderBy: {
        created_at: 'desc',
      },
    });

    if (!purchaseTransaction) {
      throw new NotFoundException(
        `No purchase transaction found for order ${orderId}`,
      );
    }

    // Check if already refunded
    const refundTransactions = await this.prisma.transaction.findMany({
      where: {
        auth0_user_id: auth0UserId,
        order_id: orderId,
        type: TransactionType.REFUND,
      },
    });

    const alreadyRefunded = refundTransactions.reduce(
      (sum, tx) => sum.plus(tx.amount_cents.abs()),
      new Decimal(0),
    );

    // Get current balance
    const user = await this.prisma.appUser.findUnique({
      where: { auth0_user_id: auth0UserId },
      select: { balance_usd_cents: true },
    });

    if (!user) {
      throw new NotFoundException(
        `User with Auth0 ID ${auth0UserId} not found`,
      );
    }

    const originalAmount = purchaseTransaction.amount_cents;
    const currentBalance = user.balance_usd_cents;

    // Refundable amount is the minimum of:
    // 1. Original purchase amount minus already refunded
    // 2. Current user balance (can't refund more than they have)
    const maxRefundable = Decimal.min(
      originalAmount.minus(alreadyRefunded),
      currentBalance,
    );

    let message = '';
    if (alreadyRefunded.greaterThan(0)) {
      message = `Order already partially refunded (${alreadyRefunded.toString()} cents). `;
    }
    if (maxRefundable.lessThan(originalAmount.minus(alreadyRefunded))) {
      message += `User has consumed ${originalAmount.minus(alreadyRefunded).minus(maxRefundable).toString()} cents worth of credits. `;
    }
    if (maxRefundable.equals(0)) {
      message += 'No refund possible - all credits have been used.';
    } else {
      message += `Maximum refundable: ${maxRefundable.toString()} cents.`;
    }

    return {
      originalAmountCents: originalAmount.toNumber(),
      currentBalanceCents: currentBalance.toNumber(),
      refundableAmountCents: maxRefundable.toNumber(),
      alreadyRefundedCents: alreadyRefunded.toNumber(),
      message,
    };
  }
}
