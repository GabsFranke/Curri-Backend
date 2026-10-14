import { HttpException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import {
  EXTRACTION_SYSTEM_PROMPT,
  extractionPromptChars,
} from '../shared/extraction/requirement-extractor.service';
import type { UserMatchProfile } from '../shared/matching/matching.types';
import type { JobListing } from '../types/job.types';
import type { ReadingEstimate } from '../shared/profile-reading/profile-reading.service';
import { JobsBillingService, type PricedJob } from './jobs-billing.service';
import {
  buildQueriesFromProfile,
  suggestPromptChars,
} from './query-builder.service';

const USER = 'auth0|user-1';

/** A 30-item profile whose reading prompt has 8000 characters. */
const READING: ReadingEstimate = {
  promptChars: 8_000,
  items: 30,
  underWay: false,
};
/** Its prompt: ceil(8000 / 4) tokens plus 25%. */
const READING_PROMPT = Math.ceil(2_000 * 1.25);
/** Its completion: 300 + 100 per item, plus 25%. */
const READING_COMPLETION = Math.ceil(3_300 * 1.25);

describe('JobsBillingService', () => {
  let billing: {
    calculateCostInCents: jest.Mock;
    checkSufficientBalance: jest.Mock;
    getBalance: jest.Mock;
    deductBalance: jest.Mock;
  };
  let llm: { getChatModel: jest.Mock };
  let balance: Decimal;
  let service: JobsBillingService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    balance = new Decimal(100);
    billing = {
      // quality: 1 cent / 1000 prompt + 1 cent / 100 completion; fast: a tenth of that.
      calculateCostInCents: jest.fn((usage: TokenUsage) => {
        const divisor = usage.model === 'fast-model' ? 10 : 1;
        return new Decimal(usage.promptTokens)
          .dividedBy(1000)
          .plus(new Decimal(usage.completionTokens).dividedBy(100))
          .dividedBy(divisor);
      }),
      checkSufficientBalance: jest.fn(async (_user: string, cents: number) =>
        balance.greaterThanOrEqualTo(cents),
      ),
      getBalance: jest.fn(async () => balance),
      deductBalance: jest.fn(async () => undefined),
    };
    llm = {
      getChatModel: jest.fn((group: string) => ({
        modelName: group === 'fast' ? 'fast-model' : 'quality-model',
      })),
    };
    service = new JobsBillingService(
      billing as unknown as BillingService,
      llm as unknown as LlmProxyService,
      logger,
    );
  });

  describe('estimates', () => {
    /** A JSearch-like listing whose description has `chars` characters. */
    const posting = (
      chars: number,
      overrides: Partial<JobListing> = {},
    ): JobListing => ({
      id: `job-${chars}`,
      source: 'jsearch',
      title: 'Senior Frontend Engineer',
      company: 'Acme Payments',
      description: 'x'.repeat(chars),
      url: 'https://jobs.example.com/1',
      location: 'Remote',
      postedDate: new Date('2026-10-01T00:00:00.000Z'),
      ...overrides,
    });

    /** ceil(chars / 4) tokens plus 25% headroom. */
    const tokensOf = (chars: number) => Math.ceil(Math.ceil(chars / 4) * 1.25);

    /** The usages priced on `model`, in call order. */
    const pricedOn = (model: string): TokenUsage[] =>
      billing.calculateCostInCents.mock.calls
        .map(([usage]) => usage as TokenUsage)
        .filter((usage) => usage.model === model);

    it('sizes an extraction at ceil(chars / 4) of its system prompt and user message, plus 25%', () => {
      const job = posting(800);
      const userMessage = [
        'Extract the structured job requirements from the following job posting:',
        '',
        '<job_posting>',
        'Job Title: Senior Frontend Engineer',
        'Company: Acme Payments',
        '',
        'Description:',
        job.description,
        '</job_posting>',
      ].join('\n');

      service.estimateMatchCostCents({
        cached: [],
        uncached: [job],
        unresolved: 0,
      });

      expect(pricedOn('quality-model')).toEqual([
        {
          model: 'quality-model',
          promptTokens: tokensOf(
            EXTRACTION_SYSTEM_PROMPT.length + userMessage.length,
          ),
          // 160 expected completion tokens plus 25%.
          completionTokens: 200,
        },
      ]);
    });

    it('prices a long description above a short one by its extra characters', () => {
      service.estimateMatchCostCents({
        cached: [],
        uncached: [posting(800), posting(6000)],
        unresolved: 0,
      });

      const [short, long] = pricedOn('quality-model');
      // 5200 more characters: 1300 tokens, 1625 with headroom, give or take
      // one token of rounding.
      expect(long.promptTokens - short.promptTokens).toBeGreaterThanOrEqual(
        1624,
      );
      expect(long.promptTokens - short.promptTokens).toBeLessThanOrEqual(1626);
      expect(long.completionTokens).toBe(short.completionTokens);
    });

    it('prices an unresolved ref like a posting with every field over its cap', () => {
      service.estimateMatchCostCents({
        cached: [],
        uncached: [
          posting(20000, { title: 'T'.repeat(500), company: 'C'.repeat(500) }),
          posting(6000),
        ],
        unresolved: 1,
      });

      const [overCap, sixThousand, unresolved] = pricedOn('quality-model');
      expect(unresolved).toEqual(overCap);
      expect(unresolved.promptTokens).toBeGreaterThan(sixThousand.promptTokens);
    });

    it('covers the smoke-test extraction of an 800-char posting (1050 prompt, 160 completion tokens) within 2x', () => {
      service.estimateMatchCostCents({
        cached: [],
        uncached: [posting(800)],
        unresolved: 0,
      });

      const [estimate] = pricedOn('quality-model');
      const observed: TokenUsage = {
        model: 'quality-model',
        promptTokens: 1050,
        completionTokens: 160,
      };
      const price = (usage: TokenUsage) =>
        billing.calculateCostInCents(usage) as Decimal;
      expect(price(estimate).greaterThanOrEqualTo(price(observed))).toBe(true);
      expect(price(estimate).lessThanOrEqualTo(price(observed).times(2))).toBe(
        true,
      );
      // Each count on its own is within 1x to 2x, so the bound holds at any
      // per-token prices.
      expect(estimate.promptTokens).toBeGreaterThanOrEqual(1050);
      expect(estimate.promptTokens).toBeLessThanOrEqual(2100);
      expect(estimate.completionTokens).toBeGreaterThanOrEqual(160);
      expect(estimate.completionTokens).toBeLessThanOrEqual(320);
    });

    it('prices cached jobs at nothing: scoring makes no LLM call', () => {
      expect(
        service.estimateMatchCostCents({
          cached: [posting(800), posting(6000)],
          uncached: [],
          unresolved: 0,
        }),
      ).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
    });

    it('adds one profile reading on the quality model, sized from the profile, when the run needs one', () => {
      const cents = service.estimateMatchCostCents(
        { cached: [posting(800), posting(900)], uncached: [], unresolved: 0 },
        { reading: READING },
      );

      expect(pricedOn('quality-model')).toEqual([
        {
          model: 'quality-model',
          promptTokens: READING_PROMPT,
          completionTokens: READING_COMPLETION,
        },
      ]);
      expect(cents).toBe(
        new Decimal(READING_PROMPT)
          .dividedBy(1000)
          .plus(new Decimal(READING_COMPLETION).dividedBy(100))
          .toNumber(),
      );
    });

    it('prices a bigger profile higher, its completion capped at the call limit', () => {
      for (const reading of [
        { promptChars: 22_000, items: 50, underWay: false },
        { promptChars: 22_000, items: 500, underWay: false },
      ]) {
        service.estimateMatchCostCents(
          { cached: [posting(800)], uncached: [], unresolved: 0 },
          { reading },
        );
      }

      expect(pricedOn('quality-model')).toEqual([
        {
          model: 'quality-model',
          // A live 5.5k-token prompt fits its 6875 estimate.
          promptTokens: Math.ceil(5_500 * 1.25),
          completionTokens: Math.ceil(5_300 * 1.25),
        },
        {
          model: 'quality-model',
          promptTokens: Math.ceil(5_500 * 1.25),
          completionTokens: Math.ceil(12_000 * 1.25),
        },
      ]);
    });

    it('prices no reading for a null estimate', () => {
      expect(
        service.estimateMatchCostCents(
          { cached: [posting(800)], uncached: [], unresolved: 0 },
          { reading: null },
        ),
      ).toBe(0);
    });

    it('sums one extraction per uncached job and unresolved ref, and the reading', () => {
      const cents = service.estimateMatchCostCents(
        {
          cached: [posting(800)],
          uncached: [posting(800), posting(6000)],
          unresolved: 2,
        },
        { reading: READING },
      );

      const costs = billing.calculateCostInCents.mock.results.map(
        (result) => result.value as Decimal,
      );
      // Two sized extractions, the unresolved default (priced once, counted
      // twice), then the reading.
      expect(costs).toHaveLength(4);
      const [short, long, unresolved, reading] = costs;
      expect(cents).toBe(
        short
          .plus(long)
          .plus(unresolved.times(2))
          .plus(reading)
          .toDecimalPlaces(4)
          .toNumber(),
      );
    });

    it('prices postings the extractor skips for a short description at nothing', () => {
      // A placeholder padded with whitespace is still short once the
      // whitespace is collapsed.
      const placeholder = posting(0, {
        description: `${' '.repeat(100)}No description available.${'\n'.repeat(20)}`,
      });

      expect(
        service.estimateMatchCostCents({
          cached: [posting(79)],
          uncached: [placeholder],
          unresolved: 0,
        }),
      ).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
    });

    it('leaves skipped postings out of the extractions, and reads no profile for them alone', () => {
      const extracted = posting(80);

      service.estimateMatchCostCents({
        cached: [posting(79)],
        uncached: [extracted, posting(40)],
        unresolved: 0,
      });

      expect(pricedOn('quality-model')).toEqual([
        expect.objectContaining({
          promptTokens: tokensOf(extractionPromptChars(extracted)),
        }),
      ]);
      expect(
        service.estimateMatchCostCents(
          { cached: [posting(79)], uncached: [posting(40)], unresolved: 0 },
          { reading: READING },
        ),
      ).toBe(0);
    });

    it('is 0 for no jobs, with or without a reading', () => {
      expect(
        service.estimateMatchCostCents(
          { cached: [], uncached: [], unresolved: 0 },
          { reading: READING },
        ),
      ).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
    });

    describe('runs', () => {
      /** `count` uncached listings, each a little different. */
      const run = (count: number, cached = false): PricedJob[] =>
        Array.from({ length: count }, (_, index) => ({
          listing: posting(800 + index, { id: `job-${index}` }),
          cached,
        }));

      it('prices one extraction per uncached job and at most one reading, however many chunks', () => {
        service.estimateRunCostCents(run(120), { reading: READING });

        const quality = pricedOn('quality-model');
        expect(quality).toHaveLength(121);
        expect(
          quality.filter((usage) => usage.promptTokens === READING_PROMPT),
        ).toHaveLength(1);
        expect(pricedOn('fast-model')).toEqual([]);
      });

      it('prices free jobs at nothing, and their reading too when every job is free', () => {
        const free = run(3).map((job) => ({ ...job, free: true }));

        expect(service.estimateRunCostCents(free, { reading: READING })).toBe(
          0,
        );
        expect(billing.calculateCostInCents).not.toHaveBeenCalled();

        const paid = { listing: posting(700), cached: true };
        const withPaid = service.estimateRunCostCents([...free, paid], {
          reading: READING,
        });
        // Only the reading: the paid job is cached.
        expect(pricedOn('quality-model')).toEqual([
          expect.objectContaining({
            promptTokens: READING_PROMPT,
          }),
        ]);
        expect(withPaid).toBeGreaterThan(0);
      });

      it('matches the unordered estimate for one chunk', () => {
        const cached = posting(900);
        const uncached = posting(1200);

        expect(
          service.estimateRunCostCents([
            { listing: cached, cached: true },
            { listing: uncached, cached: false },
            { listing: null, cached: false },
          ]),
        ).toBe(
          service.estimateMatchCostCents({
            cached: [cached],
            uncached: [uncached],
            unresolved: 1,
          }),
        );
      });

      it.each([{}, { reading: READING }])(
        'never decreases as jobs are added (%p)',
        (options) => {
          const jobs = [...run(5, true), ...run(105)];
          let previous = 0;
          for (let count = 0; count <= jobs.length; count += 1) {
            const cost = service.estimateRunCostCents(
              jobs.slice(0, count),
              options,
            );
            expect(cost).toBeGreaterThanOrEqual(previous);
            previous = cost;
          }
        },
      );

      it.each([{}, { reading: READING }])(
        'finds the largest affordable prefix, the same as a linear scan (%p)',
        (options) => {
          const jobs = [...run(30), ...run(40, true), ...run(60)];
          const linear = (budget: number, max: number) => {
            let fits = 0;
            for (let count = 1; count <= Math.min(max, jobs.length); count++) {
              if (
                service.estimateRunCostCents(jobs.slice(0, count), options) <=
                budget
              ) {
                fits = count;
              }
            }
            return fits;
          };
          const full = service.estimateRunCostCents(jobs, options);

          for (const budget of [
            0,
            0.5,
            3,
            full / 2,
            full - 0.0001,
            full,
            999,
          ]) {
            for (const max of [200, 75]) {
              const prefix = service.largestAffordablePrefix(
                jobs,
                budget,
                max,
                options,
              );
              expect(prefix.jobs).toBe(linear(budget, max));
              expect(prefix.costCents).toBe(
                service.estimateRunCostCents(
                  jobs.slice(0, prefix.jobs),
                  options,
                ),
              );
              expect(prefix.costCents).toBeLessThanOrEqual(budget);
            }
          }
        },
      );

      it('fits nothing when the first job is over the budget, and everything within it', () => {
        const jobs = run(3);
        const first = service.estimateRunCostCents(jobs.slice(0, 1));

        expect(
          service.largestAffordablePrefix(jobs, first - 0.0001, 200),
        ).toEqual({ jobs: 0, costCents: 0 });
        expect(service.largestAffordablePrefix(jobs, 10_000, 200)).toEqual({
          jobs: 3,
          costCents: service.estimateRunCostCents(jobs),
        });
        expect(service.largestAffordablePrefix([], 10, 200)).toEqual({
          jobs: 0,
          costCents: 0,
        });
      });
    });

    describe('suggestions', () => {
      /** A profile at the suggest prompt's title and skill limits. */
      const fullProfile: UserMatchProfile = {
        skills: [
          'TypeScript',
          'React',
          'Next.js',
          'Node.js',
          'GraphQL',
          'PostgreSQL',
          'Jest',
          'Docker',
          'AWS',
          'Tailwind CSS',
        ],
        yearsOfExperience: 6,
        currentRoleTitle: 'Senior Frontend Engineer',
        roleTitles: [
          'Senior Frontend Engineer',
          'Frontend Engineer',
          'Web Developer',
        ],
        employers: ['Acme Payments', 'Shopwise'],
        domainKeywords: ['payments', 'banking'],
      };
      /** The five profile queries the user starts from. */
      const existing = buildQueriesFromProfile(fullProfile);

      it('sizes a suggestion call from its prompt plus 80 completion tokens, each plus 25%', () => {
        service.estimateSuggestCostCents(fullProfile, existing);

        expect(pricedOn('fast-model')).toEqual([
          {
            model: 'fast-model',
            promptTokens: tokensOf(suggestPromptChars(fullProfile, existing)),
            completionTokens: 100,
          },
        ]);
      });

      it('grows with the existing queries', () => {
        service.estimateSuggestCostCents(fullProfile, []);
        service.estimateSuggestCostCents(fullProfile, existing);

        const [none, five] = pricedOn('fast-model');
        expect(five.promptTokens).toBeGreaterThan(none.promptTokens);
      });

      it('scales the completion estimate with the requested count, and doubles it for CJK languages', () => {
        service.estimateSuggestCostCents(fullProfile, existing, [], 1);
        service.estimateSuggestCostCents(fullProfile, existing, ['DE'], 6);
        service.estimateSuggestCostCents(fullProfile, existing, ['JP'], 6);

        const [one, german, japanese] = pricedOn('fast-model');
        // Never below the estimate of a three-query reply.
        expect(one.completionTokens).toBe(100);
        expect(german.completionTokens).toBe(200);
        expect(japanese.completionTokens).toBe(400);
        expect(german.promptTokens).toBeGreaterThan(one.promptTokens);
      });

      it('keeps a full profile within 2x of the observed call (279 prompt, 64 completion tokens)', () => {
        service.estimateSuggestCostCents(fullProfile, existing);

        const [estimate] = pricedOn('fast-model');
        expect(existing).toHaveLength(5);
        expect(estimate.promptTokens).toBeGreaterThanOrEqual(279);
        expect(estimate.promptTokens).toBeLessThanOrEqual(2 * 279);
        expect(estimate.completionTokens).toBeGreaterThanOrEqual(64);
        expect(estimate.completionTokens).toBeLessThanOrEqual(2 * 64);
      });
    });
  });

  describe('assertSufficientBalance', () => {
    it('passes when the balance covers the amount', async () => {
      await expect(
        service.assertSufficientBalance(USER, 100),
      ).resolves.toBeUndefined();
    });

    it('throws a 402 with required, available and shortfall cents', async () => {
      balance = new Decimal(2);

      const error: unknown = await service
        .assertSufficientBalance(USER, 5.5)
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(InsufficientFundsException);
      expect((error as InsufficientFundsException).getStatus()).toBe(402);
      expect((error as InsufficientFundsException).getResponse()).toMatchObject(
        {
          details: {
            requiredCents: 5.5,
            availableCents: 2,
            shortfallCents: 3.5,
          },
        },
      );
    });
  });

  describe('chargeUsage', () => {
    const usages: TokenUsage[] = [
      { model: 'quality-model', promptTokens: 2000, completionTokens: 100 },
      { model: 'quality-model', promptTokens: 1000, completionTokens: 100 },
      { model: 'fast-model', promptTokens: 500, completionTokens: 50 },
    ];

    it('deducts the summed cost of every usage entry in one call', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'Jobs For You: job matching',
        { jobsMatched: 2, cachedJobs: 1 },
      );

      // quality: (2 + 1) + (1 + 1) = 5; fast: (0.5 + 0.5) / 10 = 0.1
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      const [user, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(user).toBe(USER);
      expect(new Decimal(amount).toNumber()).toBe(5.1);
      expect(metadata).toEqual({
        description: 'Jobs For You: job matching',
        modelName: 'quality-model,fast-model',
        promptTokens: 3500,
        completionTokens: 250,
        extra: {
          jobsMatched: 2,
          cachedJobs: 1,
          model: 'quality-model,fast-model',
          usageByModel: {
            'quality-model': {
              promptTokens: 3000,
              completionTokens: 200,
              costCents: 5,
            },
            'fast-model': {
              promptTokens: 500,
              completionTokens: 50,
              costCents: 0.1,
            },
          },
        },
      });
      expect(summary).toEqual({
        free: false,
        costCents: 5.1,
        promptTokens: 3500,
        completionTokens: 250,
      });
    });

    it('deducts nothing when no tokens were consumed', async () => {
      const summary = await service.chargeUsage(USER, [], 'nothing');

      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(summary).toEqual({
        free: false,
        costCents: 0,
        promptTokens: 0,
        completionTokens: 0,
      });
    });

    it('deducts the remaining balance when the actual cost exceeds it', async () => {
      balance = new Decimal(4);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 4),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(2);
      const [, amount, metadata] = billing.deductBalance.mock.calls[1];
      expect(new Decimal(amount).toNumber()).toBe(4);
      expect(metadata.extra).toMatchObject({ actualCostCents: 5.1 });
      expect(summary.costCents).toBe(4);
      expect(logger.warn).toHaveBeenCalled();
    });

    it('never deducts more than the actual cost when the retry finds a larger balance', async () => {
      // The first deduction failed (for example a concurrent top-up raced
      // it), and by the time the balance is read again it exceeds the cost.
      balance = new Decimal(50);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 4),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(2);
      const [, amount] = billing.deductBalance.mock.calls[1];
      expect(new Decimal(amount).toNumber()).toBe(5.1);
      expect(summary.costCents).toBe(5.1);
    });

    it('charges nothing more when the balance is already empty', async () => {
      balance = new Decimal(0);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 0),
      );

      const summary = await service.chargeUsage(USER, usages, 'matching');

      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      expect(summary.costCents).toBe(0);
    });

    it('passes no idempotency key when none is given', async () => {
      await service.chargeUsage(USER, usages, 'matching');

      const [, , metadata] = billing.deductBalance.mock.calls[0];
      expect(metadata.idempotencyKey).toBeUndefined();
    });

    it('forwards the idempotency key to the deduction', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'matching',
        {},
        {
          idempotencyKey: 'jobs-match-run:run-1',
        },
      );

      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      const [, , metadata] = billing.deductBalance.mock.calls[0];
      expect(metadata.idempotencyKey).toBe('jobs-match-run:run-1');
      expect(summary.costCents).toBe(5.1);
    });

    it('reuses the idempotency key on the shortfall deduction', async () => {
      // The first attempt rolled back, so its key was never stored.
      balance = new Decimal(4);
      billing.deductBalance.mockRejectedValueOnce(
        new InsufficientFundsException(5.1, 4),
      );

      const summary = await service.chargeUsage(
        USER,
        usages,
        'matching',
        {},
        {
          idempotencyKey: 'jobs-match-run:run-1',
        },
      );

      expect(billing.deductBalance).toHaveBeenCalledTimes(2);
      for (const [, , metadata] of billing.deductBalance.mock.calls) {
        expect(metadata.idempotencyKey).toBe('jobs-match-run:run-1');
      }
      expect(summary.costCents).toBe(4);
    });

    it('propagates billing errors other than insufficient funds', async () => {
      const failure = new Error('billing down');
      billing.deductBalance.mockRejectedValueOnce(failure);

      await expect(service.chargeUsage(USER, usages, 'matching')).rejects.toBe(
        failure,
      );
    });
  });

  describe('getBalanceCents', () => {
    it('reads through the transaction client it is given, never another connection', async () => {
      const tx = {
        appUser: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ balance_usd_cents: new Decimal('12.5') }),
        },
      };

      expect(
        await service.getBalanceCents(
          USER,
          tx as unknown as Prisma.TransactionClient,
        ),
      ).toBe(12.5);
      expect(tx.appUser.findUnique).toHaveBeenCalledWith({
        where: { auth0_user_id: USER },
        select: { balance_usd_cents: true },
      });
      expect(billing.getBalance).not.toHaveBeenCalled();
      expect(await service.getBalanceCents(USER)).toBe(100);
    });
  });

  describe('a user without an account row', () => {
    const missing = () =>
      Promise.reject(
        new NotFoundException(`User with Auth0 ID ${USER} not found`),
      );

    /** The rejection of `promise`, checked to be ACCOUNT_NOT_FOUND without the user id. */
    async function expectAccountNotFound(promise: Promise<unknown>) {
      const error: unknown = await promise.catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(404);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Your account could not be found. Sign in again.',
      });
      expect(
        JSON.stringify((error as HttpException).getResponse()),
      ).not.toContain(USER);
    }

    it('answers the balance read with 404 ACCOUNT_NOT_FOUND', async () => {
      billing.getBalance.mockImplementation(missing);

      await expectAccountNotFound(service.getBalanceCents(USER));
    });

    it('answers a balance read through a transaction with 404 ACCOUNT_NOT_FOUND', async () => {
      const tx = { appUser: { findUnique: jest.fn().mockResolvedValue(null) } };

      await expectAccountNotFound(
        service.getBalanceCents(
          USER,
          tx as unknown as Prisma.TransactionClient,
        ),
      );
    });

    it('answers the balance pre-check with 404 ACCOUNT_NOT_FOUND', async () => {
      billing.checkSufficientBalance.mockImplementation(missing);

      await expectAccountNotFound(service.assertSufficientBalance(USER, 5));
    });

    it('answers the charge with 404 ACCOUNT_NOT_FOUND', async () => {
      billing.deductBalance.mockImplementation(missing);

      await expectAccountNotFound(
        service.chargeUsage(
          USER,
          [{ model: 'quality-model', promptTokens: 10, completionTokens: 1 }],
          'matching',
        ),
      );
    });
  });
});
