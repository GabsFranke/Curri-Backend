import { Injectable } from '@nestjs/common';
import type { AIMessage } from '@langchain/core/messages';
import { BillingService } from 'src/billing/billing.service';
import { InsufficientFundsException } from 'src/billing/billing.service';
import { TokenUsage } from 'src/billing/dto/token-usage.dto';
import { LoggerService } from 'src/logger/logger.service';
import { AgentBillingService } from '../../services/agent-billing.service';
import { TokenUsageExtractorService } from '../../agent-streaming/services/token-usage-extractor.service';

export interface BillMessageOptions {
  /** The finished AIMessage of one model call. */
  message: AIMessage;
  userId: string;
  sessionId: string;
  /** The task id of a chat turn, or the run id of a headless run. */
  runKey: string;
  /** Set only for chat turns: stored as the transaction's agent task. */
  taskId?: string;
  /** Names the agent in logs and transaction metadata. */
  agentType: string;
  /** Model name when the message does not carry one. */
  fallbackModelName?: string;
  /** Idempotency keys already billed in this run. */
  billed: Set<string>;
  /**
   * Called when the balance cannot cover the call. With it, billing returns 0
   * and the callback ends the run; without it the exception is thrown.
   */
  onInsufficientFunds?: (
    error: InsufficientFundsException,
    usage: TokenUsage,
  ) => void;
}

export interface BillUsageOptions extends Omit<
  BillMessageOptions,
  'message' | 'fallbackModelName'
> {
  usage: TokenUsage;
  /** Identifies the call within the run: the last part of the idempotency key. */
  callId: string;
}

/** Prisma `P2002`: a unique constraint rejected the write. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'P2002'
  );
}

/** Bills every finished model call of a Curri run once. */
@Injectable()
export class AgentUsageBillingService {
  constructor(
    private readonly billingService: BillingService,
    private readonly agentBillingService: AgentBillingService,
    private readonly tokenUsageExtractor: TokenUsageExtractorService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Usage of one finished call. Bedrock reports cache tokens in
   * `input_token_details`, and its `input_tokens` includes them. Every other
   * provider bills its whole input as prompt (see TokenUsageExtractorService).
   */
  extractUsage(
    message: AIMessage,
    fallbackModelName?: string,
  ): TokenUsage | null {
    const usage = this.tokenUsageExtractor.extractTokenUsageFromChunk(
      { messages: [message] },
      fallbackModelName,
    );
    if (!usage) {
      return null;
    }

    const provider = (
      message.response_metadata as { model_provider?: unknown } | undefined
    )?.model_provider;
    const isBedrock =
      typeof provider === 'string' && provider.startsWith('bedrock');
    const details = message.usage_metadata?.input_token_details;
    if (!isBedrock || !details) {
      return usage;
    }

    const cacheReadTokens = details.cache_read ?? 0;
    const cacheWriteTokens = details.cache_creation ?? 0;
    const inputTokens = message.usage_metadata?.input_tokens ?? 0;
    return {
      model: usage.model,
      promptTokens: Math.max(
        0,
        inputTokens - cacheReadTokens - cacheWriteTokens,
      ),
      completionTokens: message.usage_metadata?.output_tokens ?? 0,
      ...(cacheReadTokens > 0 && { cacheReadTokens }),
      ...(cacheWriteTokens > 0 && { cacheWriteTokens }),
    };
  }

  /** Bills one finished call; returns the cost in cents (0 when nothing was billed). */
  async billMessage(options: BillMessageOptions): Promise<number> {
    const usage = this.extractUsage(options.message, options.fallbackModelName);
    if (!usage) {
      return 0;
    }

    const callId =
      options.message.id ??
      `${usage.model}-${usage.promptTokens}-${usage.completionTokens}-${usage.cacheReadTokens ?? 0}-${usage.cacheWriteTokens ?? 0}`;
    return this.billUsage({ ...options, usage, callId });
  }

  /**
   * Bills usage already read off a call (an extraction that returns its own
   * usage, say). The key is `agent-call:<runKey>:<callId>`, so a caller that
   * has no message id passes a `callId` that cannot collide with one.
   */
  async billUsage(options: BillUsageOptions): Promise<number> {
    const { usage, userId, sessionId, runKey, billed } = options;
    const idempotencyKey = `agent-call:${runKey}:${options.callId}`;
    if (billed.has(idempotencyKey)) {
      this.logger.debug(`Skipping already-billed call ${idempotencyKey}`);
      return 0;
    }

    try {
      const cost = this.billingService.calculateCostInCents(usage);
      // Check before billing so the user can cover this very call
      await this.agentBillingService.checkBalanceBeforeInvocation(userId, cost);
      await this.agentBillingService.processUsageBilling(userId, usage, {
        sessionId,
        agentTaskId: options.taskId,
        agentType: options.agentType,
        idempotencyKey,
      });
      billed.add(idempotencyKey);
      return cost.toNumber();
    } catch (error) {
      // The key is unique on the deduction: P2002 means it is charged already
      if (isUniqueViolation(error)) {
        this.logger.warn(`Call ${idempotencyKey} was already billed`);
        billed.add(idempotencyKey);
        return 0;
      }
      if (
        error instanceof InsufficientFundsException &&
        options.onInsufficientFunds
      ) {
        this.logger.warn(
          `Insufficient funds for user ${userId} in ${runKey}. Ending the run.`,
        );
        options.onInsufficientFunds(error, usage);
        return 0;
      }
      throw error;
    }
  }
}
