import { Injectable } from '@nestjs/common';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { LoggerService } from '../../logger/logger.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { Decimal } from '@prisma/client/runtime/client';

/**
 * Metadata for agent invocations used in billing
 */
export interface AgentMetadata {
  sessionId: string;
  agentTaskId?: string;
  agentType: string;
  /** Makes the deduction idempotent: a second call with the key adds nothing. */
  idempotencyKey?: string;
  /**
   * Deduct what is left when the balance can't cover the cost, for a call the
   * user already received. The balance never goes negative.
   */
  capAtBalance?: boolean;
}

/**
 * Service responsible for handling billing operations related to agent execution
 */
@Injectable()
export class AgentBillingService {
  constructor(
    private readonly billingService: BillingService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Check if user has sufficient balance before agent invocation
   * @param auth0UserId The Auth0 user ID
   * @param estimatedCostCents Estimated cost in cents (accepts Decimal or number)
   * @throws InsufficientFundsException if user doesn't have enough balance
   */
  async checkBalanceBeforeInvocation(
    auth0UserId: string,
    estimatedCostCents: Decimal | number,
  ): Promise<void> {
    const estimatedCost = new Decimal(estimatedCostCents);

    this.logger.debug(
      `Checking balance for user ${auth0UserId} before invocation. Estimated cost: ${estimatedCost.toString()} cents`,
    );

    const hasSufficientBalance =
      await this.billingService.checkSufficientBalance(
        auth0UserId,
        estimatedCost,
      );

    if (!hasSufficientBalance) {
      const currentBalance = await this.billingService.getBalance(auth0UserId);
      this.logger.warn(
        `User ${auth0UserId} has insufficient funds. Required: ${estimatedCost.toString()} cents, Available: ${currentBalance.toString()} cents`,
      );
      throw new InsufficientFundsException(
        estimatedCost.toNumber(),
        currentBalance.toNumber(),
      );
    }

    this.logger.debug(
      `User ${auth0UserId} has sufficient balance for invocation`,
    );
  }

  /**
   * Process usage billing after agent execution completes
   * @param auth0UserId The Auth0 user ID
   * @param usage Token usage information
   * @param metadata Agent metadata for transaction logging
   * @returns The amount deducted, in cents
   */
  async processUsageBilling(
    auth0UserId: string,
    usage: TokenUsage,
    metadata: AgentMetadata,
  ): Promise<Decimal> {
    this.logger.debug(
      `Processing usage billing for user ${auth0UserId}. Model: ${usage.model}, Prompt tokens: ${usage.promptTokens}, Completion tokens: ${usage.completionTokens}, Cache read tokens: ${usage.cacheReadTokens ?? 0}, Cache write tokens: ${usage.cacheWriteTokens ?? 0}`,
    );

    try {
      // Calculate cost based on token usage (returns Decimal)
      const costCents = this.billingService.calculateCostInCents(usage);

      this.logger.log(
        `Calculated cost for user ${auth0UserId}: ${costCents.toString()} cents`,
      );

      // Deduct cost from user balance
      const details = {
        description: `AI agent usage`,
        sessionId: metadata.sessionId,
        agentTaskId: metadata.agentTaskId,
        idempotencyKey: metadata.idempotencyKey,
        modelName: usage.model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        // The transaction metadata JSON has no fixed keys for cache tokens
        ...(usage.cacheReadTokens || usage.cacheWriteTokens
          ? {
              extra: {
                cacheReadTokens: usage.cacheReadTokens ?? 0,
                cacheWriteTokens: usage.cacheWriteTokens ?? 0,
              },
            }
          : {}),
      };

      // A call the user already received is charged what is left
      let deducted = costCents;
      if (metadata.capAtBalance) {
        deducted = await this.billingService.deductUpToBalance(
          auth0UserId,
          costCents,
          details,
        );
      } else {
        await this.billingService.deductBalance(
          auth0UserId,
          costCents,
          details,
        );
      }

      this.logger.log(
        `Successfully billed user ${auth0UserId} ${deducted.toString()} cents for agent usage`,
      );
      return deducted;
    } catch (error) {
      this.logger.error(
        `Error processing usage billing for user ${auth0UserId}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }

  /**
   * Estimate the cost of an agent invocation
   * @param model The LLM model name
   * @param estimatedTokens Estimated total tokens (prompt + completion)
   * @returns Estimated cost in cents as Decimal
   */
  estimateInvocationCost(model: string, estimatedTokens: number): Decimal {
    this.logger.debug(
      `Estimating invocation cost for model ${model} with ${estimatedTokens} tokens`,
    );

    try {
      // Use a conservative estimate: assume 60% prompt, 40% completion
      const estimatedPromptTokens = Math.ceil(estimatedTokens * 0.6);
      const estimatedCompletionTokens = Math.ceil(estimatedTokens * 0.4);

      const usage: TokenUsage = {
        model,
        promptTokens: estimatedPromptTokens,
        completionTokens: estimatedCompletionTokens,
      };

      const estimatedCost = this.billingService.calculateCostInCents(usage);

      this.logger.debug(
        `Estimated cost for model ${model}: ${estimatedCost.toString()} cents`,
      );

      return estimatedCost;
    } catch (error) {
      this.logger.error(
        `Error estimating invocation cost for model ${model}: ${error instanceof Error ? error.message : String(error)}`,
        error instanceof Error ? error.stack : undefined,
      );
      throw error;
    }
  }
}
