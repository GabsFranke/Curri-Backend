import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { resolveModelName } from '../shared/llm/llm-usage.util';

/*
 * Match estimates come from the real prompt sizes at 4 chars per token plus
 * 25% headroom (measured 2026-10-07):
 * - Extraction prompt: EXTRACTION_SYSTEM_PROMPT (3108 chars) + user prompt
 *   framing with title and company (about 200 chars) + a 1500-char
 *   description (the bound the fixture postings are held to; they measure
 *   600 to 793 chars) = 4808 chars, 1202 tokens, 1500 with headroom.
 *   JSearch postings can be longer, and one near the extractor's 8000-char
 *   description cap costs more; the actual usage is what gets deducted.
 * - Extraction reply: the JSON object at the prompt's caps (10 must-have,
 *   8 nice-to-have skills), about 490 chars, 122 tokens, 155 with headroom.
 * - Insight call: INSIGHT_SYSTEM_PROMPT plus the candidate and jobs fences,
 *   about 1170 chars (370 tokens with headroom); per job a JSON entry with
 *   title, company and 10 skills, about 285 chars (90), and one sentence of
 *   at most 30 words in the reply, about 175 chars (55).
 */

/** Estimated tokens of one requirement extraction (quality model). */
export const EXTRACTION_ESTIMATE = {
  promptTokens: 1500,
  completionTokens: 155,
};

/**
 * Estimated tokens of the batched fit-insight call (fast model): a fixed
 * prompt plus a per-job share of prompt and completion.
 */
export const INSIGHT_ESTIMATE = {
  basePromptTokens: 370,
  promptTokensPerJob: 90,
  completionTokensPerJob: 55,
};

/** Estimated tokens of one query-suggestion call (fast model). */
export const SUGGEST_ESTIMATE = { promptTokens: 800, completionTokens: 150 };

/** What a request cost (contract 3.1 `ChargeSummary`). */
export interface ChargeSummary {
  free: boolean;
  costCents: number;
  promptTokens: number;
  completionTokens: number;
}

/**
 * Tokens and cost of one model within a charge. A type alias (not an
 * interface) so it is assignable to a Prisma JSON object.
 */
type ModelUsage = {
  promptTokens: number;
  completionTokens: number;
  costCents: number;
};

/**
 * Jobs For You billing, mirroring the agent billing flow: estimate, pre-check
 * the balance (402 on shortfall), call the model, then deduct the actual
 * usage through `BillingService.deductBalance` (a `DEDUCTION` transaction).
 */
@Injectable()
export class JobsBillingService {
  constructor(
    private readonly billingService: BillingService,
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * Estimated cost of a paid match: one quality-model extraction per uncached
   * job plus one batched fast-model insight call over every job.
   */
  estimateMatchCostCents(uncachedJobs: number, totalJobs: number): number {
    let cost = new Decimal(0);

    if (uncachedJobs > 0) {
      const perJob = this.billingService.calculateCostInCents({
        model: this.modelName('quality'),
        ...EXTRACTION_ESTIMATE,
      });
      cost = cost.plus(perJob.times(uncachedJobs));
    }

    if (totalJobs > 0) {
      cost = cost.plus(
        this.billingService.calculateCostInCents({
          model: this.modelName('fast'),
          promptTokens:
            INSIGHT_ESTIMATE.basePromptTokens +
            INSIGHT_ESTIMATE.promptTokensPerJob * totalJobs,
          completionTokens: INSIGHT_ESTIMATE.completionTokensPerJob * totalJobs,
        }),
      );
    }

    return cost.toDecimalPlaces(4).toNumber();
  }

  /** Estimated cost of one query-suggestion call. */
  estimateSuggestCostCents(): number {
    return this.billingService
      .calculateCostInCents({
        model: this.modelName('fast'),
        ...SUGGEST_ESTIMATE,
      })
      .toDecimalPlaces(4)
      .toNumber();
  }

  /** The user's balance in cents. */
  async getBalanceCents(userId: string): Promise<number> {
    return (await this.billingService.getBalance(userId)).toNumber();
  }

  /**
   * Throws a 402 `InsufficientFundsException` (with required, available and
   * shortfall cents) when the balance is below `requiredCents`.
   */
  async assertSufficientBalance(
    userId: string,
    requiredCents: number,
  ): Promise<void> {
    if (
      await this.billingService.checkSufficientBalance(userId, requiredCents)
    ) {
      return;
    }
    const available = await this.billingService.getBalance(userId);
    this.logger.warn(
      `Insufficient funds for user ${userId}: required ${requiredCents} cents, available ${available.toString()} cents`,
    );
    throw new InsufficientFundsException(requiredCents, available.toNumber());
  }

  /**
   * Charges the summed cost of every usage entry in ONE `deductBalance` call.
   *
   * The work is already done when this runs, so a balance that dropped below
   * the actual cost since the pre-check does not discard it: the remaining
   * balance is deducted instead and a warning is logged. Other billing errors
   * propagate. No usage at all means nothing was consumed and nothing is
   * deducted.
   *
   * @param extra - feature fields merged into the transaction metadata
   */
  async chargeUsage(
    userId: string,
    usages: TokenUsage[],
    description: string,
    extra: Prisma.InputJsonObject = {},
  ): Promise<ChargeSummary> {
    const byModel = new Map<string, ModelUsage>();
    let promptTokens = 0;
    let completionTokens = 0;
    let cost = new Decimal(0);

    for (const usage of usages) {
      const usageCost = this.billingService.calculateCostInCents(usage);
      cost = cost.plus(usageCost);
      promptTokens += usage.promptTokens;
      completionTokens += usage.completionTokens;

      const entry = byModel.get(usage.model) ?? {
        promptTokens: 0,
        completionTokens: 0,
        costCents: 0,
      };
      entry.promptTokens += usage.promptTokens;
      entry.completionTokens += usage.completionTokens;
      entry.costCents = new Decimal(entry.costCents)
        .plus(usageCost)
        .toDecimalPlaces(4)
        .toNumber();
      byModel.set(usage.model, entry);
    }

    const summary: ChargeSummary = {
      free: false,
      costCents: 0,
      promptTokens,
      completionTokens,
    };
    if (usages.length === 0) {
      return summary;
    }

    const amount = cost.toDecimalPlaces(4);
    const modelName = [...byModel.keys()].join(',');
    const metadata = {
      description,
      modelName,
      promptTokens,
      completionTokens,
      extra: {
        ...extra,
        model: modelName,
        usageByModel: Object.fromEntries(byModel),
      },
    };

    try {
      await this.billingService.deductBalance(userId, amount, metadata);
      summary.costCents = amount.toNumber();
      return summary;
    } catch (error) {
      if (!(error instanceof InsufficientFundsException)) {
        throw error;
      }
    }

    // The balance fell below the actual cost after the pre-check. Charge
    // what is left, never more than the actual cost, rather than giving the
    // completed work away.
    const available = await this.billingService.getBalance(userId);
    const charge = Decimal.min(available, amount);
    this.logger.warn(
      `Actual cost ${amount.toString()} cents exceeds the balance ${available.toString()} cents of user ${userId}; deducting ${charge.toString()} cents`,
    );
    if (charge.lessThanOrEqualTo(0)) {
      return summary;
    }

    try {
      await this.billingService.deductBalance(userId, charge, {
        ...metadata,
        extra: { ...metadata.extra, actualCostCents: amount.toNumber() },
      });
      summary.costCents = charge.toNumber();
    } catch (error) {
      if (!(error instanceof InsufficientFundsException)) {
        throw error;
      }
      this.logger.error(
        `Could not charge user ${userId} for ${description}: balance changed again during deduction`,
      );
    }
    return summary;
  }

  /** Billed model name of a model group; unknown names use fallback pricing. */
  private modelName(group: 'fast' | 'quality'): string {
    return resolveModelName(this.llmProxyService.getChatModel(group));
  }
}
