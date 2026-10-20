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
import { judgePromptChars } from '../shared/matching/match-judge.prompt';
import { buildProfileInput } from '../shared/matching/profile-input';
import type { JobListing } from '../types/job.types';
import { JobsBillingService, type PricedJob } from './jobs-billing.service';
import { maxSuggestionsFor, suggestPromptChars } from './query-builder.service';

const USER = 'auth0|user-1';

/** A small profile block, as the judge reads it. */
const PROFILE_CHARS = 2_000;
const OPTIONS = { profileChars: PROFILE_CHARS };
/** A judge call's completion: 1500 tokens plus 25%. */
const JUDGE_COMPLETION = Math.ceil(1_500 * 1.25);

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

      service.estimateMatchCostCents(
        {
          cached: [],
          uncached: [job],
          unresolved: 0,
        },
        OPTIONS,
      );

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
      service.estimateMatchCostCents(
        {
          cached: [],
          uncached: [posting(800), posting(6000)],
          unresolved: 0,
        },
        OPTIONS,
      );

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
      service.estimateMatchCostCents(
        {
          cached: [],
          uncached: [
            posting(20000, {
              title: 'T'.repeat(500),
              company: 'C'.repeat(500),
            }),
            posting(6000),
          ],
          unresolved: 1,
        },
        OPTIONS,
      );

      const [overCap, sixThousand, unresolved] = pricedOn('quality-model');
      expect(unresolved).toEqual(overCap);
      expect(unresolved.promptTokens).toBeGreaterThan(sixThousand.promptTokens);
    });

    it('covers the smoke-test extraction of an 800-char posting (1050 prompt, 160 completion tokens) within 2x', () => {
      service.estimateMatchCostCents(
        {
          cached: [],
          uncached: [posting(800)],
          unresolved: 0,
        },
        OPTIONS,
      );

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

    it('prices one fast-model judge call per cached job, sized from the rubric, the profile and the job', () => {
      const job = posting(800);

      const cents = service.estimateMatchCostCents(
        { cached: [job], uncached: [], unresolved: 0 },
        OPTIONS,
      );

      expect(pricedOn('quality-model')).toEqual([]);
      expect(pricedOn('fast-model')).toEqual([
        {
          model: 'fast-model',
          promptTokens: tokensOf(judgePromptChars(job, PROFILE_CHARS)),
          completionTokens: JUDGE_COMPLETION,
        },
      ]);
      expect(cents).toBeGreaterThan(0);
    });

    it('prices a bigger profile higher by its extra characters', () => {
      for (const profileChars of [2_000, 10_000]) {
        service.estimateMatchCostCents(
          { cached: [posting(800)], uncached: [], unresolved: 0 },
          { profileChars },
        );
      }

      const [small, big] = pricedOn('fast-model');
      // 8000 more characters: 2000 tokens, 2500 with headroom, give or take
      // one token of rounding.
      expect(big.promptTokens - small.promptTokens).toBeGreaterThanOrEqual(
        2499,
      );
      expect(big.promptTokens - small.promptTokens).toBeLessThanOrEqual(2501);
      expect(big.completionTokens).toBe(small.completionTokens);
    });

    it('prices the judge call of a job not at hand at its field caps', () => {
      service.estimateMatchCostCents(
        { cached: [posting(800)], uncached: [], unresolved: 1 },
        OPTIONS,
      );

      const [known, unresolved] = pricedOn('fast-model');
      expect(unresolved.promptTokens).toBe(
        tokensOf(judgePromptChars(null, PROFILE_CHARS)),
      );
      expect(unresolved.promptTokens).toBeGreaterThan(known.promptTokens);
    });

    it('sums one extraction per uncached job and unresolved ref, and one judge call per job', () => {
      const cents = service.estimateMatchCostCents(
        {
          cached: [posting(800)],
          uncached: [posting(800), posting(6000)],
          unresolved: 2,
        },
        OPTIONS,
      );

      expect(pricedOn('quality-model')).toHaveLength(4);
      expect(pricedOn('fast-model')).toHaveLength(5);
      const costs = billing.calculateCostInCents.mock.results.map(
        (result) => result.value as Decimal,
      );
      expect(cents).toBe(
        costs
          .reduce((sum, cost) => sum.plus(cost), new Decimal(0))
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
        service.estimateMatchCostCents(
          { cached: [posting(79)], uncached: [placeholder], unresolved: 0 },
          OPTIONS,
        ),
      ).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
    });

    it('leaves skipped postings out of the extractions and the judge calls', () => {
      const extracted = posting(80);

      service.estimateMatchCostCents(
        {
          cached: [posting(79)],
          uncached: [extracted, posting(40)],
          unresolved: 0,
        },
        OPTIONS,
      );

      expect(pricedOn('quality-model')).toEqual([
        expect.objectContaining({
          promptTokens: tokensOf(extractionPromptChars(extracted)),
        }),
      ]);
      expect(pricedOn('fast-model')).toEqual([
        expect.objectContaining({
          promptTokens: tokensOf(judgePromptChars(extracted, PROFILE_CHARS)),
        }),
      ]);
    });

    it('is 0 for no jobs', () => {
      expect(
        service.estimateMatchCostCents(
          { cached: [], uncached: [], unresolved: 0 },
          OPTIONS,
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

      it('prices one extraction and one judge call per uncached job, however many chunks', () => {
        service.estimateRunCostCents(run(120), OPTIONS);

        expect(pricedOn('quality-model')).toHaveLength(120);
        expect(pricedOn('fast-model')).toHaveLength(120);
      });

      it('matches the unordered estimate for one chunk', () => {
        const cached = posting(900);
        const uncached = posting(1200);

        expect(
          service.estimateRunCostCents(
            [
              { listing: cached, cached: true },
              { listing: uncached, cached: false },
              { listing: null, cached: false },
            ],
            OPTIONS,
          ),
        ).toBe(
          service.estimateMatchCostCents(
            { cached: [cached], uncached: [uncached], unresolved: 1 },
            OPTIONS,
          ),
        );
      });

      it.each([{ profileChars: 0 }, OPTIONS])(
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

      it.each([{ profileChars: 0 }, OPTIONS])(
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

      it('answers a prefix whose cost is the estimate of that prefix, on a mixed cached, uncached and unresolved list', () => {
        const jobs: PricedJob[] = [
          ...run(4, true),
          { listing: null, cached: false },
          ...run(5),
          // Too short to extract: never scored, costs nothing.
          { listing: posting(40), cached: false },
          { listing: null, cached: false },
          ...run(3, true),
        ];
        const full = service.estimateRunCostCents(jobs, OPTIONS);

        for (const budget of [0, 1, full / 3, full / 2, full - 0.0001, full]) {
          for (const max of [jobs.length, 7]) {
            const prefix = service.largestAffordablePrefix(
              jobs,
              budget,
              max,
              OPTIONS,
            );
            expect(prefix.costCents).toBe(
              service.estimateRunCostCents(jobs.slice(0, prefix.jobs), OPTIONS),
            );
            expect(prefix.costCents).toBeLessThanOrEqual(budget);
            if (prefix.jobs < Math.min(jobs.length, max)) {
              expect(
                service.estimateRunCostCents(
                  jobs.slice(0, prefix.jobs + 1),
                  OPTIONS,
                ),
              ).toBeGreaterThan(budget);
            }
            expect(
              service.estimateWithPrefix(jobs, budget, max, OPTIONS),
            ).toEqual({ costCents: full, prefix });
          }
        }
      });

      it('prices each call once and quietly, however many prefixes it compares', () => {
        // 57 jobs: 40 cached (a judge call each) and 17 uncached (an
        // extraction and a judge call each): 74 priced calls.
        const jobs = [...run(40, true), ...run(17)];

        for (const estimate of [
          () => service.estimateRunCostCents(jobs, OPTIONS),
          () =>
            service.largestAffordablePrefix(jobs, 1e9, jobs.length, OPTIONS),
          () => service.estimateWithPrefix(jobs, 1e9, jobs.length, OPTIONS),
        ]) {
          billing.calculateCostInCents.mockClear();
          estimate();
          expect(billing.calculateCostInCents).toHaveBeenCalledTimes(74);
          for (const [, options] of billing.calculateCostInCents.mock.calls) {
            expect(options).toEqual({ quiet: true });
          }
        }
        expect(pricedOn('fast-model')).toHaveLength(57);
        expect(pricedOn('quality-model')).toHaveLength(17);

        // A walk that stops early prices no job past the first over.
        const tenJobs = service.estimateRunCostCents(
          jobs.slice(0, 10),
          OPTIONS,
        );
        billing.calculateCostInCents.mockClear();
        expect(
          service.largestAffordablePrefix(jobs, tenJobs, jobs.length, OPTIONS),
        ).toEqual({ jobs: 10, costCents: tenJobs });
        expect(billing.calculateCostInCents).toHaveBeenCalledTimes(11);
      });

      it('logs one line per estimate, none per priced call', () => {
        const jobs = [...run(3, true), ...run(2)];
        const cost = service.estimateRunCostCents(jobs, OPTIONS);
        service.largestAffordablePrefix(jobs, 1e9, jobs.length, OPTIONS);
        service.estimateWithPrefix(jobs, 1e9, jobs.length, OPTIONS);

        expect((logger.debug as jest.Mock).mock.calls).toEqual([
          [`Estimated 5 job(s) (2 uncached): ${cost} cents`],
          [`Affordable: 5 of 5 job(s) within 1000000000 cents (${cost} cents)`],
          [
            `Estimated 5 job(s) (2 uncached): ${cost} cents; affordable: 5 within 1000000000 cents (${cost} cents)`,
          ],
        ]);
      });

      it('fits nothing when the first job is over the budget, and everything within it', () => {
        const jobs = run(3);
        const first = service.estimateRunCostCents(jobs.slice(0, 1), OPTIONS);

        expect(
          service.largestAffordablePrefix(jobs, first - 0.0001, 200, OPTIONS),
        ).toEqual({ jobs: 0, costCents: 0 });
        expect(
          service.largestAffordablePrefix(jobs, 10_000, 200, OPTIONS),
        ).toEqual({
          jobs: 3,
          costCents: service.estimateRunCostCents(jobs, OPTIONS),
        });
        expect(service.largestAffordablePrefix([], 10, 200, OPTIONS)).toEqual({
          jobs: 0,
          costCents: 0,
        });
      });
    });

    describe('suggestions', () => {
      /** A small whole profile, as the suggest and build calls read it. */
      const profileInput = buildProfileInput([
        {
          section_type: 'EXPERIENCE',
          data: {
            job_title: 'Frontend Engineer',
            company_name: 'Acme Payments',
            description: 'Built the checkout in React and TypeScript.',
          },
        },
        { section_type: 'SKILLS', data: { skill_name: 'React' } },
        { section_type: 'SKILLS', data: { skill_name: 'TypeScript' } },
      ]);
      const existing = ['frontend engineer react', 'react developer remote'];

      it('sizes a suggest call from its prompt plus 60 completion tokens per query, each plus 25%', () => {
        service.estimateSuggestCostCents(profileInput, existing, [], 3);

        expect(pricedOn('fast-model')).toEqual([
          {
            model: 'fast-model',
            promptTokens: tokensOf(
              suggestPromptChars(profileInput, existing, [], 3),
            ),
            completionTokens: Math.ceil(3 * 60 * 1.25),
          },
        ]);
      });

      it('grows with the profile and the existing queries', () => {
        service.estimateSuggestCostCents(profileInput, [], [], 3);
        service.estimateSuggestCostCents(profileInput, existing, [], 3);
        service.estimateSuggestCostCents(
          `${profileInput}${'x'.repeat(4000)}`,
          existing,
          [],
          3,
        );

        const [none, two, bigger] = pricedOn('fast-model');
        expect(two.promptTokens).toBeGreaterThan(none.promptTokens);
        expect(bigger.promptTokens - two.promptTokens).toBeGreaterThanOrEqual(
          1249,
        );
      });

      it('counts what the user is looking for in the prompt', () => {
        const request = 'remote fintech backend roles, no agencies';
        service.estimateSuggestCostCents(profileInput, existing, [], 3);
        service.estimateSuggestCostCents(
          profileInput,
          existing,
          [],
          3,
          request,
        );

        const [without, withRequest] = pricedOn('fast-model');
        expect(withRequest.promptTokens).toBe(
          tokensOf(suggestPromptChars(profileInput, existing, [], 3, request)),
        );
        expect(withRequest.promptTokens).toBeGreaterThan(without.promptTokens);
      });

      it('covers a live suggest call within 2x (a 750-char profile, 5 queries, Argentina: 619 prompt and 228 completion tokens)', () => {
        const live = `<profile>\n${'x'.repeat(729)}\n</profile>`;
        const queries = [
          'desarrollador frontend React',
          'frontend developer React TypeScript',
          'checkout flow React',
          'frontend developer JavaScript CSS',
          'React developer testing Jest',
        ];

        service.estimateSuggestCostCents(live, queries, ['AR'], 5);

        const [estimate] = pricedOn('fast-model');
        expect(live).toHaveLength(750);
        expect(estimate.promptTokens).toBeGreaterThanOrEqual(619);
        expect(estimate.promptTokens).toBeLessThanOrEqual(2 * 619);
        expect(estimate.completionTokens).toBeGreaterThanOrEqual(228);
        expect(estimate.completionTokens).toBeLessThanOrEqual(2 * 228);
      });

      it('scales the completion estimate with the count (never under 3 queries), and doubles it for CJK languages', () => {
        // 3 English titles plus 1 per non-English Location language.
        expect(maxSuggestionsFor(['DE'])).toBe(4);
        service.estimateSuggestCostCents(profileInput, existing, [], 1);
        service.estimateSuggestCostCents(
          profileInput,
          existing,
          ['DE'],
          maxSuggestionsFor(['DE']),
        );
        service.estimateSuggestCostCents(
          profileInput,
          existing,
          ['JP'],
          maxSuggestionsFor(['JP']),
        );
        service.estimateSuggestCostCents(profileInput, [], [], 7);

        const [one, german, japanese, build] = pricedOn('fast-model');
        expect(one.completionTokens).toBe(225);
        expect(german.completionTokens).toBe(300);
        expect(japanese.completionTokens).toBe(600);
        expect(build.completionTokens).toBe(525);
        expect(german.promptTokens).toBeGreaterThan(one.promptTokens);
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

    it('deducts the full cost when it is within the cap agreed to', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'matching',
        {},
        {
          idempotencyKey: 'key-1',
          maxCostCents: 6,
        },
      );

      const [, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(new Decimal(amount).toNumber()).toBe(5.1);
      expect(metadata.extra).not.toHaveProperty('uncappedCostCents');
      expect(summary.costCents).toBe(5.1);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('deducts the cap agreed to when the cost is above it, logging and storing the actual cost', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'matching',
        {},
        {
          idempotencyKey: 'key-1',
          maxCostCents: 4.25,
        },
      );

      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      const [, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(new Decimal(amount).toNumber()).toBe(4.25);
      expect(metadata).toMatchObject({
        promptTokens: 3500,
        completionTokens: 250,
        idempotencyKey: 'key-1',
        extra: { uncappedCostCents: 5.1 },
      });
      // The tokens stay the actual ones.
      expect(summary).toEqual({
        free: false,
        costCents: 4.25,
        promptTokens: 3500,
        completionTokens: 250,
      });
      expect(logger.warn).toHaveBeenCalledWith(
        'Actual cost 5.1 cents of key-1 for user auth0|user-1 is above the 4.25 cents agreed to; deducting 4.25 cents',
      );
    });

    it('deducts nothing under a cap of 0', async () => {
      const summary = await service.chargeUsage(
        USER,
        usages,
        'matching',
        {},
        {
          maxCostCents: 0,
        },
      );

      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(summary).toMatchObject({ costCents: 0, promptTokens: 3500 });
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

  describe('usageCostCents', () => {
    const usages: TokenUsage[] = [
      { model: 'quality-model', promptTokens: 2000, completionTokens: 100 },
      { model: 'quality-model', promptTokens: 1000, completionTokens: 100 },
      { model: 'fast-model', promptTokens: 500, completionTokens: 50 },
    ];

    it('is the cost a charge of the same usage deducts, priced quietly, with no deduction', async () => {
      // quality: (2 + 1) + (1 + 1) = 5; fast: (0.5 + 0.5) / 10 = 0.1
      expect(service.usageCostCents(usages)).toBe(5.1);
      for (const call of billing.calculateCostInCents.mock.calls) {
        expect(call[1]).toEqual({ quiet: true });
      }
      expect(billing.deductBalance).not.toHaveBeenCalled();

      const summary = await service.chargeUsage(USER, usages, 'matching');
      expect(summary.costCents).toBe(service.usageCostCents(usages));
    });

    it('is 0 for no usage', () => {
      expect(service.usageCostCents([])).toBe(0);
      expect(billing.calculateCostInCents).not.toHaveBeenCalled();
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
