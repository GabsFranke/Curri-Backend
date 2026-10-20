import { Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { accountNotFoundError } from '../dto/jobs-http-errors';
import {
  extractionPromptChars,
  hasExtractableDescription,
  MAX_EXTRACTION_PROMPT_CHARS,
} from '../shared/extraction/requirement-extractor.service';
import {
  CHARS_PER_TOKEN,
  resolveModelName,
} from '../shared/llm/llm-usage.util';
import { judgePromptChars } from '../shared/matching/match-judge.prompt';
import type { JobListing } from '../types/job.types';
import {
  MAX_SUGGESTIONS,
  localLanguages,
  suggestPromptChars,
} from './query-builder.service';

/*
 * Estimates are sized from the prompts the calls will send (per job for a
 * match): ceil(chars / 4) tokens of the system prompt plus the user
 * message, built by the same sanitize and cap path as the calls, plus the
 * expected completion, each with 25% headroom. The actual usage is what
 * gets deducted.
 */

/** Margin on every estimated token count. */
const ESTIMATE_HEADROOM = 1.25;

/**
 * Expected completion tokens of one extraction: the smoke test measured 160
 * for an 800-char posting (with 1050 prompt tokens).
 */
const EXTRACTION_COMPLETION_TOKENS = 160;

/**
 * Expected completion tokens of one judge call: a verdict and evidence per
 * requirement, the experience and role verdicts, the score and a reason.
 */
const JUDGE_COMPLETION_TOKENS = 1500;

/** The sum of `costs` as an estimate reports it: rounded to 4 places. */
function roundedSum(costs: Iterable<Decimal>): number {
  let total = new Decimal(0);
  for (const cost of costs) {
    total = total.plus(cost);
  }
  return total.toDecimalPlaces(4).toNumber();
}

/**
 * The largest `k` whose first `k` costs sum, rounded as
 * {@link roundedSum} rounds, to at most `budgetCents`, with that sum. The
 * costs are never negative, so the walk stops (and reads no more costs) at
 * the first prefix over.
 */
function affordablePrefix(
  costs: Iterable<Decimal>,
  budgetCents: number,
): AffordablePrefix {
  let running = new Decimal(0);
  let jobs = 0;
  let costCents = 0;
  for (const cost of costs) {
    running = running.plus(cost);
    const rounded = running.toDecimalPlaces(4).toNumber();
    if (!(rounded <= budgetCents)) {
      break;
    }
    jobs += 1;
    costCents = rounded;
  }
  return { jobs, costCents };
}

/** How many of `jobs` have no cached requirements. */
function uncachedCount(jobs: readonly PricedJob[]): number {
  return jobs.filter((job) => !job.cached).length;
}

/** `tokens` with {@link ESTIMATE_HEADROOM}. */
function withHeadroom(tokens: number): number {
  return Math.ceil(tokens * ESTIMATE_HEADROOM);
}

/** Estimated tokens of `chars` characters, with headroom. */
function tokensOf(chars: number): number {
  return withHeadroom(Math.ceil(chars / CHARS_PER_TOKEN));
}

/**
 * Expected completion tokens per query of a suggest or build call: the
 * query (a few keywords), its reason (one sentence, at most 140 characters)
 * and the JSON around them.
 */
const SUGGEST_COMPLETION_TOKENS_PER_QUERY = 60;

/** Languages whose queries take about twice the tokens of English ones. */
const UNSPACED_SCRIPT_LANGUAGES = new Set(['ja', 'ko', 'zh']);

/** Completion token factor of {@link UNSPACED_SCRIPT_LANGUAGES}. */
const UNSPACED_SCRIPT_TOKEN_FACTOR = 2;

/** The jobs of a match as known before it runs. */
export interface MatchJobsToPrice {
  /** Listings whose requirements are cached: no extraction call. */
  cached: JobListing[];
  /** Listings whose requirements will be extracted. */
  uncached: JobListing[];
  /** Refs whose listing is not at hand; each needs an extraction. */
  unresolved: number;
}

/** One job of a match run, in run order, as the estimate prices it. */
export interface PricedJob {
  /** The listing as it will be scored; null when it is not at hand. */
  listing: JobListing | null;
  /** Its requirements are cached (fresh, not a keyword fallback). */
  cached: boolean;
}

/** Options of {@link JobsBillingService.estimateRunCostCents}. */
export interface RunPricingOptions {
  /**
   * Characters of the profile block every judge call of the run reads
   * (`MatchPricingService.profileChars`).
   */
  profileChars: number;
}

/** {@link JobsBillingService.largestAffordablePrefix}'s answer. */
export interface AffordablePrefix {
  /** How many of the first jobs fit. */
  jobs: number;
  /** The estimate of those jobs; 0 when none fit. */
  costCents: number;
}

/** {@link JobsBillingService.estimateWithPrefix}'s answer. */
export interface EstimateWithPrefix {
  /** {@link JobsBillingService.estimateRunCostCents} of every job. */
  costCents: number;
  /** {@link JobsBillingService.largestAffordablePrefix} of the jobs. */
  prefix: AffordablePrefix;
}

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
 * `BillingService` answers a user without an account row with a
 * `NotFoundException` whose message names the user id: the jobs 404
 * `ACCOUNT_NOT_FOUND` instead. Any other error is returned unchanged.
 */
function accountErrorOf(error: unknown): unknown {
  return error instanceof NotFoundException ? accountNotFoundError() : error;
}

/**
 * Jobs For You billing, mirroring the agent billing flow: estimate, pre-check
 * the balance (402 on shortfall), call the model, then deduct the actual
 * usage through `BillingService.deductBalance` (a `DEDUCTION` transaction).
 * A user without an account row gets the 404 `ACCOUNT_NOT_FOUND`.
 */
@Injectable()
export class JobsBillingService {
  constructor(
    private readonly billingService: BillingService,
    private readonly llmProxyService: LlmProxyService,
    private readonly logger: LoggerService,
  ) {}

  /**
   * {@link estimateRunCostCents} of the cached listings, then the uncached
   * ones, then the unresolved refs, in that order. Makes no LLM call.
   */
  estimateMatchCostCents(
    jobs: MatchJobsToPrice,
    options: RunPricingOptions,
  ): number {
    return this.estimateRunCostCents(
      [
        ...jobs.cached.map((listing) => ({ listing, cached: true })),
        ...jobs.uncached.map((listing) => ({ listing, cached: false })),
        ...Array.from({ length: jobs.unresolved }, () => ({
          listing: null,
          cached: false,
        })),
      ],
      options,
    );
  }

  /**
   * Estimated cost of a paid match run over `jobs` in run order, as the
   * worker runs it. Every job that will be scored makes one fast-model
   * judge call, sized from the rubric, the profile
   * (`options.profileChars`), its job block and an allowance for its
   * requirement list (`judgePromptChars`; a job not at hand at the field
   * caps), with {@link JUDGE_COMPLETION_TOKENS}. An uncached job also makes
   * one quality-model extraction, sized from its listing (an unresolved ref
   * at the extractor's field caps). Every token count gets the headroom. A
   * listing the extractor skips for a short description costs nothing: it
   * makes no call and is never scored. Never decreases as jobs are added.
   * Makes no LLM call; prices each call once, logging one line.
   */
  estimateRunCostCents(
    jobs: readonly PricedJob[],
    options: RunPricingOptions,
  ): number {
    const costCents = roundedSum(this.jobCosts(jobs, options));
    this.logger.debug(
      `Estimated ${jobs.length} job(s) (${uncachedCount(jobs)} uncached): ${costCents} cents`,
    );
    return costCents;
  }

  /**
   * The largest `k <= min(jobs.length, maxJobs)` whose first `k` jobs have
   * an {@link estimateRunCostCents} within `budgetCents`, with that estimate.
   * Each job of the walk is priced once; the running sum is rounded as the
   * estimate rounds it, and the estimate never decreases as jobs are added.
   */
  largestAffordablePrefix(
    jobs: readonly PricedJob[],
    budgetCents: number,
    maxJobs: number,
    options: RunPricingOptions,
  ): AffordablePrefix {
    const prefix = affordablePrefix(
      this.jobCosts(jobs.slice(0, Math.max(0, maxJobs)), options),
      budgetCents,
    );
    this.logger.debug(
      `Affordable: ${prefix.jobs} of ${jobs.length} job(s) within ${budgetCents} cents (${prefix.costCents} cents)`,
    );
    return prefix;
  }

  /**
   * {@link estimateRunCostCents} of `jobs` and their
   * {@link largestAffordablePrefix}, pricing each job once for both: the
   * estimate of a selection and how much of it the balance covers.
   */
  estimateWithPrefix(
    jobs: readonly PricedJob[],
    budgetCents: number,
    maxJobs: number,
    options: RunPricingOptions,
  ): EstimateWithPrefix {
    const costs = [...this.jobCosts(jobs, options)];
    const costCents = roundedSum(costs);
    const prefix = affordablePrefix(
      costs.slice(0, Math.max(0, maxJobs)),
      budgetCents,
    );
    this.logger.debug(
      `Estimated ${jobs.length} job(s) (${uncachedCount(jobs)} uncached): ${costCents} cents; affordable: ${prefix.jobs} within ${budgetCents} cents (${prefix.costCents} cents)`,
    );
    return { costCents, prefix };
  }

  /**
   * The estimated cost of each job of `jobs`, in order, unrounded (see
   * {@link estimateRunCostCents}): its extraction when uncached, then its
   * judge call; 0 for a listing the extractor skips. Each job is priced as
   * it is read, so a walk that stops early prices no more; every call is
   * priced quietly (`calculateCostInCents` logs no debug line).
   */
  private *jobCosts(
    jobs: readonly PricedJob[],
    options: RunPricingOptions,
  ): Generator<Decimal> {
    const quality = this.modelName('quality');
    const fast = this.modelName('fast');
    // Priced call by call: a tiered price depends on one call's prompt size.
    const extractionCost = (promptChars: number): Decimal =>
      this.billingService.calculateCostInCents(
        {
          model: quality,
          promptTokens: tokensOf(promptChars),
          completionTokens: withHeadroom(EXTRACTION_COMPLETION_TOKENS),
        },
        { quiet: true },
      );
    const judgeCost = (job: PricedJob): Decimal =>
      this.billingService.calculateCostInCents(
        {
          model: fast,
          promptTokens: tokensOf(
            judgePromptChars(job.listing, options.profileChars),
          ),
          completionTokens: withHeadroom(JUDGE_COMPLETION_TOKENS),
        },
        { quiet: true },
      );

    for (const job of jobs) {
      if (job.listing === null) {
        yield extractionCost(MAX_EXTRACTION_PROMPT_CHARS).plus(judgeCost(job));
      } else if (!hasExtractableDescription(job.listing)) {
        yield new Decimal(0);
      } else {
        const extraction = job.cached
          ? new Decimal(0)
          : extractionCost(extractionPromptChars(job.listing));
        yield extraction.plus(judgeCost(job));
      }
    }
  }

  /**
   * Estimated cost of one fast-model suggest or build call for the
   * profile block `profileInput` (`buildProfileInput`), the user's
   * `existing` queries, the draft `locations` and the suggest `request`,
   * asking for `count` queries: the prompt the call will send
   * ({@link suggestPromptChars}), and
   * {@link SUGGEST_COMPLETION_TOKENS_PER_QUERY} per query (never fewer than
   * {@link MAX_SUGGESTIONS}), twice that with a Chinese, Japanese or Korean
   * Location language. Makes no LLM call.
   */
  estimateSuggestCostCents(
    profileInput: string,
    existing: string[],
    locations: readonly string[],
    count: number,
    request = '',
  ): number {
    const scriptFactor = localLanguages(locations).some((language) =>
      UNSPACED_SCRIPT_LANGUAGES.has(language),
    )
      ? UNSPACED_SCRIPT_TOKEN_FACTOR
      : 1;
    const completion =
      SUGGEST_COMPLETION_TOKENS_PER_QUERY *
      Math.max(count, MAX_SUGGESTIONS) *
      scriptFactor;
    return this.billingService
      .calculateCostInCents({
        model: this.modelName('fast'),
        promptTokens: tokensOf(
          suggestPromptChars(profileInput, existing, locations, count, request),
        ),
        completionTokens: withHeadroom(completion),
      })
      .toDecimalPlaces(4)
      .toNumber();
  }

  /**
   * The user's balance in cents. Pass the transaction client when holding
   * the billed-operation lock: the lock's transaction already holds a
   * connection, and a read through another one would leave every lock
   * holder waiting for a second connection of a small pool.
   *
   * @throws 404 `ACCOUNT_NOT_FOUND` when the user has no account row
   */
  async getBalanceCents(
    userId: string,
    client?: Prisma.TransactionClient,
  ): Promise<number> {
    if (!client) {
      return (await this.balanceOf(userId)).toNumber();
    }
    const user = await client.appUser.findUnique({
      where: { auth0_user_id: userId },
      select: { balance_usd_cents: true },
    });
    if (!user) {
      throw accountNotFoundError();
    }
    return user.balance_usd_cents.toNumber();
  }

  /**
   * Throws a 402 `InsufficientFundsException` (with required, available and
   * shortfall cents) when the balance is below `requiredCents`.
   */
  async assertSufficientBalance(
    userId: string,
    requiredCents: number,
  ): Promise<void> {
    let sufficient: boolean;
    try {
      sufficient = await this.billingService.checkSufficientBalance(
        userId,
        requiredCents,
      );
    } catch (error) {
      throw accountErrorOf(error);
    }
    if (sufficient) {
      return;
    }
    const available = await this.balanceOf(userId);
    this.logger.warn(
      `Insufficient funds for user ${userId}: required ${requiredCents} cents, available ${available.toString()} cents`,
    );
    throw new InsufficientFundsException(requiredCents, available.toNumber());
  }

  /**
   * The cost of `usages` as {@link chargeUsage} sums it before its cap: each
   * entry priced by `BillingService.calculateCostInCents` (quietly), added,
   * rounded to 4 places. What a running match run has used so far, which
   * its next chunk's balance check counts. 0 for no usage.
   */
  usageCostCents(usages: readonly TokenUsage[]): number {
    return roundedSum(
      usages.map((usage) =>
        this.billingService.calculateCostInCents(usage, { quiet: true }),
      ),
    );
  }

  /**
   * Charges the summed cost of every usage entry in ONE `deductBalance` call.
   *
   * The work is already done when this runs, so a balance that dropped below
   * the actual cost since the pre-check does not discard it: the remaining
   * balance is deducted instead and a warning is logged. Other billing errors
   * propagate (a missing account as `ACCOUNT_NOT_FOUND`). No usage at all
   * means nothing was consumed and nothing is deducted.
   *
   * @param extra - feature fields merged into the transaction metadata
   * @param options.idempotencyKey - stored on the DEDUCTION transaction,
   *   whose key is unique: a repeated charge with the same key fails with
   *   Prisma `P2002` (propagated) instead of deducting twice, unless the
   *   balance is already too low, in which case it deducts nothing and
   *   reports 0. The shortfall retry reuses it, since the failed first
   *   attempt rolled back.
   * @param options.maxCostCents - the most the user agreed to pay: a cost
   *   above it is deducted at this cap instead (logged, and stored as
   *   `uncappedCostCents` in the metadata); the token counts stay the
   *   actual ones.
   */
  async chargeUsage(
    userId: string,
    usages: TokenUsage[],
    description: string,
    extra: Prisma.InputJsonObject = {},
    options: { idempotencyKey?: string; maxCostCents?: number } = {},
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

    const actual = cost.toDecimalPlaces(4);
    const cap =
      options.maxCostCents === undefined
        ? null
        : Decimal.max(0, new Decimal(options.maxCostCents).toDecimalPlaces(4));
    const capped = cap !== null && actual.greaterThan(cap);
    const amount = capped ? cap : actual;
    if (capped) {
      this.logger.warn(
        `Actual cost ${actual.toString()} cents of ${options.idempotencyKey ?? description} for user ${userId} is above the ${cap.toString()} cents agreed to; deducting ${cap.toString()} cents`,
      );
    }
    const modelName = [...byModel.keys()].join(',');
    const metadata = {
      description,
      modelName,
      promptTokens,
      completionTokens,
      idempotencyKey: options.idempotencyKey,
      extra: {
        ...extra,
        model: modelName,
        usageByModel: Object.fromEntries(byModel),
        ...(capped ? { uncappedCostCents: actual.toNumber() } : {}),
      },
    };
    if (capped && amount.lessThanOrEqualTo(0)) {
      return summary;
    }

    try {
      await this.billingService.deductBalance(userId, amount, metadata);
      summary.costCents = amount.toNumber();
      return summary;
    } catch (error) {
      if (!(error instanceof InsufficientFundsException)) {
        throw accountErrorOf(error);
      }
    }

    // The balance fell below the actual cost after the pre-check. Charge
    // what is left, never more than the actual cost, rather than giving the
    // completed work away.
    const available = await this.balanceOf(userId);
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
        throw accountErrorOf(error);
      }
      this.logger.error(
        `Could not charge user ${userId} for ${description}: balance changed again during deduction`,
      );
    }
    return summary;
  }

  /** `BillingService.getBalance`, with {@link accountErrorOf}. */
  private async balanceOf(userId: string): Promise<Decimal> {
    try {
      return await this.billingService.getBalance(userId);
    } catch (error) {
      throw accountErrorOf(error);
    }
  }

  /** Billed model name of a model group; unknown names use fallback pricing. */
  private modelName(group: 'fast' | 'quality'): string {
    return resolveModelName(this.llmProxyService.getChatModel(group));
  }
}
