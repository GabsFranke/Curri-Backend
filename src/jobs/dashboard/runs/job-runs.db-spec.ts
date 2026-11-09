/**
 * Real-database checks of the run lifecycle: the concurrency and
 * compare-and-set cases mocks cannot prove (unique indexes, row locks,
 * the unique transaction idempotency key), and the selections resolved
 * through the real feed query (company stacks among them).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_RUNS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/dashboard/runs --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users and its own provider
 * source, and is deleted afterwards. No LLM or job provider is called: the
 * match judge runs for real over a stubbed chat model.
 */
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  CreatorType,
  type JobSearchRun,
  Prisma,
  PrismaClient,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import { Decimal } from '@prisma/client/runtime/client';
import {
  BillingService,
  InsufficientFundsException,
} from '../../../billing/billing.service';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import type { PrismaService } from '../../../database/prisma.service';
import type { LlmProxyService } from '../../../llm-proxy/llm-proxy.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { ProfileVersionService } from '../../../profile-data/profile-version.service';
import type { JobProvider } from '../../interfaces/job-provider.interface';
import { JobCacheService } from '../../shared/cache/job-cache.service';
import { JobProviderError } from '../../shared/errors/job-errors';
import { JobsMaintenanceService } from '../../shared/cache/jobs-maintenance.service';
import type {
  RequirementExtraction,
  RequirementExtractorService,
} from '../../shared/extraction/requirement-extractor.service';
import { OLD_SCORE_SUMMARY } from '../../dto/job.mappers';
import type { JobSearchFiltersDto } from '../../dto/job-search-filters.dto';
import { MatchingService } from '../../shared/matching/matching.service';
import type { JobMatchScore } from '../../shared/matching/matching.types';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import { MatchJudgeService } from '../../shared/matching/match-judge.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { ProviderQueryLogService } from '../../shared/postings/provider-query-log.service';
import { DeduplicationService } from '../../shared/providers/deduplication.service';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import { JobSearchService } from '../../shared/services/job-search.service';
import type { JobListing, SearchQuery } from '../../types/job.types';
import { contentHashForUser } from '../core/custom-description.util';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  FEED_MAX_POSTINGS,
  FREE_SCORES,
} from '../core/jobs-dashboard.constants';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { newCountWhere } from '../feed/feed-query.builder';
import { JobFeedService } from '../feed/job-feed.service';
import { JobsStatusService } from '../feed/jobs-status.service';
import { JobsBillingService } from '../jobs-billing.service';
import { ScoreSettingsService } from '../settings/score-settings.service';
import { SearchDraftService } from '../draft/search-draft.service';
import { QueryBuilderService } from '../query-builder.service';
import {
  JobsUserStateService,
  pendingPostingIds,
} from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import {
  MatchRunSettlementService,
  matchRunChargeKey,
} from './match-run-settlement.service';
import {
  AutoScoreService,
  type StoredAutoScoreOutcome,
} from './auto-score.service';
import {
  MatchPricingService,
  type PricedPosting,
} from './match-pricing.service';
import {
  type AutoEnqueueInput,
  MatchQueueService,
} from './match-queue.service';
import { MatchQueueSweeper } from './match-queue.sweeper';
import { MatchRunWorker } from './match-run.worker';
import { MatchRunsService } from './match-runs.service';
import { ScoreSelectionResolver } from './score-selection.resolver';
import { RunResultsWriter } from './run-results.writer';
import { leaseLapsed } from './run-lease';
import { SearchRunWorker } from './search-run.worker';
import { SearchRunsService } from './search-runs.service';

const DB_URL = process.env.JOBS_RUNS_TEST_DATABASE_URL ?? '';
if (!/^postgresql:\/\/[^@\s]+@localhost:5899\/curri_jobs_test$/.test(DB_URL)) {
  throw new Error(
    'Set JOBS_RUNS_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const SOURCE = `runs-test-${randomUUID().slice(0, 8)}`;
const LONG_TEXT =
  'Build and ship product features with React and TypeScript, review code, ' +
  'mentor engineers and own services end to end in a small team.';
const EXTRACTION_USAGE: TokenUsage = {
  model: 'quality-model',
  promptTokens: 1000,
  completionTokens: 100,
};
/** The tokens of one judge call, as the stubbed model reports them. */
const JUDGE_USAGE: TokenUsage = {
  model: 'fast-model',
  promptTokens: 1500,
  completionTokens: 500,
};

/**
 * The stubbed judge's reply: the first requirement met, the candidate's
 * experience and role a match, a moderate score.
 */
const JUDGE_REPLY = JSON.stringify({
  requirements: [{ id: 'r1', met: true, evidence: 'Built React dashboards' }],
  experience: {
    verdict: 'meets',
    candidateYears: 4,
    candidateLevel: 'mid',
    note: 'Four years of frontend work.',
  },
  role: { verdict: 'match', note: 'Frontend product work, as before.' },
  overall: 72,
  reason: 'A plausible frontend fit.',
});

/** The tokens of one suggest or build call, as the stubbed model reports them. */
const SUGGEST_USAGE: TokenUsage = {
  model: 'fast-model',
  promptTokens: 900,
  completionTokens: 160,
};

/** The stubbed model's searches for a suggest or build call. */
const SUGGEST_REPLY = JSON.stringify([
  {
    query: 'frontend developer react',
    reason: 'You built React interfaces.',
  },
  { query: 'web developer typescript', reason: 'You built the checkout.' },
  { query: 'ui developer', reason: null },
]);

jest.setTimeout(60_000);

/** Collects scheduled worker runs; tests run them explicitly. */
class TestScheduler {
  private readonly queue: Array<() => Promise<void>> = [];

  schedule(_label: string, work: () => Promise<void>): void {
    this.queue.push(work);
  }

  /** The next scheduled work item. */
  take(): () => Promise<void> {
    const work = this.queue.shift();
    if (!work) {
      throw new Error('Nothing was scheduled');
    }
    return work;
  }

  /** Runs every scheduled item, including items scheduled meanwhile. */
  async drain(): Promise<void> {
    while (this.queue.length > 0) {
      await this.take()();
    }
  }

  /** Drops every scheduled item without running it. */
  clear(): void {
    this.queue.length = 0;
  }

  /** How many items wait. */
  get size(): number {
    return this.queue.length;
  }
}

const slug = (text: string): string =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, '-');

/** Three distinct listings per query. */
const listingsFor = (query: string): JobListing[] =>
  [0, 1, 2].map((index) => ({
    id: `${slug(query)}-${index}`,
    source: SOURCE,
    title: `${query} ${index}`,
    company: `Company ${slug(query)} ${index}`,
    description: `${LONG_TEXT} (${query} ${index})`,
    url: `https://example.com/${slug(query)}/${index}`,
    location: 'Berlin',
    // Recent, so the default feed (posted in the last 60 days) shows it.
    postedDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
  }));

function buildHarness() {
  const prisma = new PrismaClient({
    adapter: prismaAdapter(DB_URL),
  }) as unknown as PrismaService;
  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  } as unknown as LoggerService;

  const provider = {
    source: SOURCE,
    search: jest.fn((query: SearchQuery) =>
      Promise.resolve(listingsFor(query.query)),
    ),
    getJob: jest.fn(() => Promise.resolve(null)),
  } satisfies JobProvider;
  const registry = new ProviderRegistry();
  registry.register(provider);
  const postings = new JobPostingsService(
    prisma,
    logger,
    new ExchangeRatesService(prisma, logger),
  );
  const jobSearch = new JobSearchService(
    registry,
    new DeduplicationService(),
    postings,
    new ProviderQueryLogService(prisma),
    logger,
  );

  // The fast model (the judge, which answers JUDGE_REPLY) at a Haiku-like
  // price; the quality model (extraction) at the fallback price.
  // A suggest or build call (by its system prompt) gets SUGGEST_REPLY.
  const judgeModel = {
    modelName: 'fast-model',
    invoke: jest.fn((messages: Array<{ content: unknown }>) => {
      const suggest = String(messages[0]?.content).startsWith(
        'You suggest job board',
      );
      const usage = suggest ? SUGGEST_USAGE : JUDGE_USAGE;
      return Promise.resolve({
        content: suggest ? SUGGEST_REPLY : JUDGE_REPLY,
        usage_metadata: {
          input_tokens: usage.promptTokens,
          output_tokens: usage.completionTokens,
        },
      });
    }),
  };
  const llmProxy = {
    getChatModel: jest.fn((group: string) =>
      group === 'fast' ? judgeModel : { modelName: 'quality-model' },
    ),
  } as unknown as LlmProxyService;
  // The user's ACTIVE profile items, read from the database.
  const profiles = {
    getActiveProfile: jest.fn((userId: string) =>
      prisma.profileItemVersion.findMany({
        where: { auth0_user_id: userId, status: ProfileItemStatus.ACTIVE },
      }),
    ),
  };
  const extractor = {
    extractRequirementsWithUsage: jest.fn((): Promise<RequirementExtraction> =>
      Promise.resolve({
        requirements: {
          id: '',
          jobHash: 'hash',
          requirements: {
            mustHaveSkills: ['React'],
            niceToHaveSkills: [],
            minYearsExperience: 0,
            seniorityLevel: 'mid',
            domain: '',
            roleCategory: '',
            confidence: 0.9,
            extractedAt: new Date(),
            modelUsed: 'quality-model',
          },
          createdAt: new Date(),
          updatedAt: new Date(),
        },
        usage: { ...EXTRACTION_USAGE },
        fallback: false,
        fromCache: false,
      }),
    ),
  };
  const matching = new MatchingService(
    profiles as unknown as ProfileVersionService,
    extractor as unknown as RequirementExtractorService,
    logger,
    // The real judge, over the stubbed chat model.
    new MatchJudgeService(llmProxy, logger),
  );

  const billingService = new BillingService(
    prisma,
    {
      get: (key: string) =>
        key === 'llm'
          ? {
              costs: {
                test: {
                  'fast-model': {
                    promptTokensPerDollar: 1_000_000,
                    completionTokensPerDollar: 200_000,
                  },
                },
              },
            }
          : undefined,
    } as unknown as ConfigService,
    logger,
  );
  const billing = new JobsBillingService(billingService, llmProxy, logger);
  const userState = new JobsUserStateService(prisma, logger);
  const writer = new RunResultsWriter();
  const settlement = new MatchRunSettlementService(
    prisma,
    billing,
    userState,
    logger,
  );
  const scheduler = new TestScheduler();
  const pricing = new MatchPricingService(
    new JobCacheService(prisma, logger),
    matching,
  );
  const feedWhere = new FeedWhereResolver(
    prisma,
    new ExchangeRatesService(prisma, logger),
  );
  const matchWorker = new MatchRunWorker(
    prisma,
    matching,
    postings,
    writer,
    settlement,
    pricing,
    billing,
    userState,
    logger,
  );
  const queue = new MatchQueueService(
    prisma,
    userState,
    billing,
    pricing,
    settlement,
    matchWorker,
    scheduler as unknown as JobRunScheduler,
    logger,
  );
  const selections = new ScoreSelectionResolver(
    prisma,
    feedWhere,
    new ProfileFingerprintService(prisma),
  );
  const matchRuns = new MatchRunsService(
    prisma,
    userState,
    billing,
    pricing,
    selections,
    queue,
  );
  const autoScore = new AutoScoreService(
    prisma,
    userState,
    feedWhere,
    pricing,
    queue,
    logger,
  );
  const searchRuns = new SearchRunsService(
    prisma,
    jobSearch,
    new SearchRunWorker(prisma, jobSearch, writer, autoScore, logger),
    scheduler as unknown as JobRunScheduler,
    logger,
  );
  const feed = new JobFeedService(
    prisma,
    new ProfileFingerprintService(prisma),
    registry,
    feedWhere,
    new JobCacheService(prisma, logger),
    userState,
  );

  const searchDraft = new SearchDraftService(
    prisma,
    userState,
    billing,
    new QueryBuilderService(llmProxy, logger),
    matching,
    jobSearch,
    logger,
  );

  return {
    prisma,
    provider,
    jobSearch,
    searchDraft,
    postings,
    judgeModel,
    extractor,
    billingService,
    billing,
    userState,
    settlement,
    scheduler,
    matchRuns,
    searchRuns,
    feed,
    writer,
    queue,
    matchWorker,
    logger,
    matching,
    pricing,
    selections,
    sweeper: new MatchQueueSweeper(prisma, queue, logger),
    autoScore,
    llmProxy,
  };
}

type Harness = ReturnType<typeof buildHarness>;

/** The error body of a jobs domain error (`code`, `details`). */
function errorBody(error: unknown): {
  code?: string;
  details?: Record<string, unknown>;
} {
  expect(error).toBeInstanceOf(HttpException);
  return (error as HttpException).getResponse() as {
    code?: string;
    details?: Record<string, unknown>;
  };
}

async function waitFor(condition: () => Promise<boolean> | boolean) {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Condition not met in time');
}

describe('job runs on a real database (5899)', () => {
  let h: Harness;
  const users: string[] = [];

  beforeAll(() => {
    h = buildHarness();
  });

  afterAll(async () => {
    const { prisma } = h;
    const where = { auth0_user_id: { in: users } };
    await prisma.userJobState.deleteMany({ where });
    await prisma.jobSearchRun.deleteMany({ where });
    await prisma.jobMatchRun.deleteMany({ where });
    await prisma.jobsUserSettings.deleteMany({ where });
    await prisma.jobsFreeMatchClaim.deleteMany({ where });
    await prisma.savedJobSearch.deleteMany({ where });
    // Cascades to transactions, profile item versions and the jobs rows.
    await prisma.appUser.deleteMany({ where });
    await prisma.providerQueryFetch.deleteMany({ where: { source: SOURCE } });
    await prisma.jobPosting.deleteMany({ where: { source: SOURCE } });
    await prisma.$disconnect();
  });

  /** A new user with `balanceCents` and, when `freeEligible`, 3 filled sections. */
  /**
   * A user with a balance and a profile to score against: one filled
   * section, three with `freeEligible`, none with `profile: false`. Only a
   * `freeEligible` user, or one created with `freeScores`, keeps the 25 free
   * scores; every other user has used them all, so its scores are paid.
   */
  async function createUser(
    options: {
      balanceCents?: number;
      freeEligible?: boolean;
      profile?: boolean;
      freeScores?: boolean;
    } = {},
  ): Promise<string> {
    const userId = `auth0|runs-test-${randomUUID()}`;
    users.push(userId);
    const balance = options.balanceCents ?? 0;
    await h.prisma.appUser.create({
      data: {
        auth0_user_id: userId,
        email: `${randomUUID()}@runs-test.local`,
        balance_usd_cents: balance,
        purchased_balance_usd_cents: balance,
      },
    });
    const sections = options.freeEligible
      ? [SectionType.SKILLS, SectionType.EXPERIENCE, SectionType.EDUCATION]
      : options.profile === false
        ? []
        : [SectionType.SKILLS];
    if (sections.length > 0) {
      await h.prisma.profileItemVersion.createMany({
        data: sections.map((section) => ({
          auth0_user_id: userId,
          canonical_id: randomUUID(),
          section_type: section,
          version: 1,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          data: { name: 'filled' },
        })),
      });
    }
    if (!options.freeEligible && !options.freeScores) {
      await setFreeScoresUsed(userId, FREE_SCORES);
    }
    return userId;
  }

  /** Sets how many of the user's free scores are used. */
  async function setFreeScoresUsed(userId: string, used: number) {
    await h.prisma.jobsFreeMatchClaim.upsert({
      where: { auth0_user_id: userId },
      create: { auth0_user_id: userId, jobs_used: used },
      update: { jobs_used: used },
    });
  }

  async function setDraft(
    userId: string,
    queries: string[],
    locations: string[] = ['AR'],
  ): Promise<void> {
    await h.prisma.jobsUserSettings.upsert({
      where: { auth0_user_id: userId },
      create: {
        auth0_user_id: userId,
        draft_queries: queries,
        draft_locations: locations,
      },
      update: { draft_queries: queries, draft_locations: locations },
    });
  }

  /** `count` postings in the user's feed. */
  async function seedFeed(userId: string, count: number): Promise<string[]> {
    const rows = await h.postings.upsertListings(
      listingsFor(`seed ${randomUUID().slice(0, 8)}`).slice(0, count),
    );
    await h.prisma.userJobState.createMany({
      data: rows.map((row, rank) => ({
        auth0_user_id: userId,
        posting_id: row.id,
        relevance_rank: rank,
      })),
    });
    return rows.map((row) => row.id);
  }

  const balanceOf = async (userId: string): Promise<number> =>
    (await h.billingService.getBalance(userId)).toNumber();

  const chargesOf = (userId: string) =>
    h.prisma.transaction.findMany({ where: { auth0_user_id: userId } });

  const costOf = (usages: TokenUsage[]): number =>
    usages
      .reduce(
        (total, usage) =>
          total.plus(h.billingService.calculateCostInCents(usage)),
        new Decimal(0),
      )
      .toDecimalPlaces(4)
      .toNumber();

  /** A paid match run row in `status`, with `usage` recorded. */
  async function insertMatchRun(
    userId: string,
    data: {
      status: string;
      usage?: TokenUsage[];
      free?: boolean;
      scored?: number;
      leaseExpiresAt?: Date | null;
    },
  ) {
    const [postingId] = await seedFeed(userId, 1);
    return h.prisma.jobMatchRun.create({
      data: {
        auth0_user_id: userId,
        status: data.status,
        posting_ids: [postingId],
        total: 1,
        scored: data.scored ?? 0,
        free: data.free ?? false,
        usage: (data.usage ?? []).map((usage) => ({ ...usage })),
        lease_expires_at:
          data.leaseExpiresAt === undefined ? null : data.leaseExpiresAt,
      },
    });
  }

  describe('search runs', () => {
    it('records new postings, reuses the query log, keeps user state and flags only the latest run as new', async () => {
      const userId = await createUser();
      await setDraft(userId, ['react developer', 'node engineer']);
      const callsBefore = h.provider.search.mock.calls.length;

      const queued = await h.searchRuns.start(userId, {});
      expect(queued).toMatchObject({ status: 'queued', providerCalls: 0 });
      await h.scheduler.drain();

      const first = await h.searchRuns.get(userId, queued.id);
      expect(first).toMatchObject({
        status: 'completed',
        providerCalls: 2,
        postingsFound: 6,
        newPostings: 6,
        failures: [],
        error: null,
      });
      expect(h.provider.search.mock.calls.length - callsBefore).toBe(2);

      const firstStarted = new Date(first.startedAt as string);
      /** The feed's `isNew` postings and `counts.new`, as the dashboard reads them. */
      const newInFeed = async () => {
        const page = await h.feed.getFeed(userId, {});
        return {
          ids: page.items
            .filter((item) => item.isNew)
            .map((item) => item.postingId)
            .sort(),
          count: page.counts.new,
        };
      };
      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId },
      });
      expect(states).toHaveLength(6);
      for (const state of states) {
        // V11: the same Date as the run's started_at.
        expect(state.first_found_at.getTime()).toBe(firstStarted.getTime());
        expect(state.last_run_id).toBe(queued.id);
      }
      expect(await newInFeed()).toEqual({
        ids: states.map((state) => state.posting_id).sort(),
        count: 6,
      });

      // The user hides one posting; a later run must not unhide it.
      const hidden = states[0].posting_id;
      await h.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId, posting_id: hidden },
        data: { hidden_at: new Date() },
      });

      // Same draft within the TTL: no provider call, nothing new.
      const second = await h.searchRuns.start(userId, {});
      await h.scheduler.drain();
      const secondDone = await h.searchRuns.get(userId, second.id);
      expect(secondDone).toMatchObject({
        status: 'completed',
        providerCalls: 0,
        postingsFound: 6,
        newPostings: 0,
      });
      expect(h.provider.search.mock.calls.length - callsBefore).toBe(2);
      expect(await newInFeed()).toEqual({ ids: [], count: 0 });

      // One more query: only its postings are new.
      await setDraft(userId, ['react developer', 'node engineer', 'go dev']);
      const third = await h.searchRuns.start(userId, {});
      await h.scheduler.drain();
      const thirdDone = await h.searchRuns.get(userId, third.id);
      expect(thirdDone).toMatchObject({
        status: 'completed',
        providerCalls: 1,
        postingsFound: 9,
        newPostings: 3,
      });
      const goPostings = await h.prisma.jobPosting.findMany({
        where: { source: SOURCE, external_id: { startsWith: 'go-dev-' } },
        select: { id: true },
      });
      expect(await newInFeed()).toEqual({
        ids: goPostings.map((row) => row.id).sort(),
        count: 3,
      });

      const after = await h.prisma.userJobState.findMany({
        where: {
          auth0_user_id: userId,
          posting_id: { in: states.map((s) => s.posting_id) },
        },
      });
      for (const state of after) {
        expect(state.first_found_at.getTime()).toBe(firstStarted.getTime());
        expect(state.last_run_id).toBe(third.id);
      }
      expect(
        after.find((s) => s.posting_id === hidden)?.hidden_at,
      ).not.toBeNull();
    });

    it('runs every query once per Location and keys the query log by country', async () => {
      const userId = await createUser();
      const query = `location ${randomUUID().slice(0, 8)}`;
      await setDraft(userId, [query], ['AR', 'BR']);
      const callsBefore = h.provider.search.mock.calls.length;

      const queued = await h.searchRuns.start(userId, {});
      expect(queued.locations).toEqual(['AR', 'BR']);
      await h.scheduler.drain();

      // The stub provider returns the same three postings for any country.
      expect(await h.searchRuns.get(userId, queued.id)).toMatchObject({
        status: 'completed',
        locations: ['AR', 'BR'],
        providerCalls: 2,
        postingsFound: 3,
      });
      const calls = h.provider.search.mock.calls.slice(callsBefore);
      expect(calls.map(([search]) => search)).toEqual([
        { query, filters: { country: 'AR' } },
        { query, filters: { country: 'BR' } },
      ]);
      const logged = await h.prisma.providerQueryFetch.findMany({
        where: { source: SOURCE, query_key: query },
        orderBy: { filter_key: 'asc' },
      });
      expect(logged.map((row) => row.filter_key)).toEqual([
        'country=AR',
        'country=BR',
      ]);
      expect(
        (
          await h.prisma.jobSearchRun.findUniqueOrThrow({
            where: { id: queued.id },
          })
        ).locations,
      ).toEqual(['AR', 'BR']);

      // A third Location is the only miss.
      await setDraft(userId, [query], ['AR', 'BR', 'CL']);
      const second = await h.searchRuns.start(userId, {});
      await h.scheduler.drain();
      expect(await h.searchRuns.get(userId, second.id)).toMatchObject({
        status: 'completed',
        providerCalls: 1,
      });
    });

    describe('status from the provider answers', () => {
      afterEach(() => {
        h.provider.search.mockImplementation((query: SearchQuery) =>
          Promise.resolve(listingsFor(query.query)),
        );
      });

      /**
       * Runs a search of one query per key of `answers` (made unique, so the
       * query log never answers), the provider answering each with its
       * value, and returns the finished run.
       */
      async function searchWith(
        answers: Record<string, () => Promise<JobListing[]>>,
      ) {
        const userId = await createUser();
        const suffix = ` ${randomUUID().slice(0, 8)}`;
        h.provider.search.mockImplementation((query: SearchQuery) =>
          answers[query.query.replace(suffix, '')](),
        );
        await setDraft(
          userId,
          Object.keys(answers).map((name) => `${name}${suffix}`),
        );
        const queued = await h.searchRuns.start(userId, {});
        await h.scheduler.drain();
        return h.searchRuns.get(userId, queued.id);
      }

      const fails = (kind: 'timeout' | 'not_configured') => () =>
        Promise.reject(new JobProviderError(SOURCE, kind, `${kind} upstream`));

      it('completes when the only failures are not_configured and another task found jobs', async () => {
        const run = await searchWith({
          found: () => Promise.resolve(listingsFor(`found ${randomUUID()}`)),
          unconfigured: fails('not_configured'),
        });

        expect(run).toMatchObject({
          status: 'completed',
          postingsFound: 3,
          failures: [],
          error: null,
        });
      });

      it('fails when the only failures are not_configured and nothing else succeeded', async () => {
        const run = await searchWith({ unconfigured: fails('not_configured') });

        expect(run).toMatchObject({
          status: 'failed',
          postingsFound: 0,
          failures: [],
          error: null,
        });
      });

      it('is partial with 0 postings when one task timed out and another answered with no job', async () => {
        const run = await searchWith({
          empty: () => Promise.resolve([]),
          slow: fails('timeout'),
        });

        expect(run).toMatchObject({
          status: 'partial',
          postingsFound: 0,
          failures: [{ provider: SOURCE, reason: 'timeout' }],
          error: null,
        });
      });

      it('fails when every task failed', async () => {
        const run = await searchWith({
          slow: fails('timeout'),
          unconfigured: fails('not_configured'),
        });

        expect(run).toMatchObject({
          status: 'failed',
          postingsFound: 0,
          failures: [{ provider: SOURCE, reason: 'timeout' }],
          error: null,
        });
      });
    });

    it('answers 400 LOCATION_REQUIRED for a draft without a Location and inserts nothing', async () => {
      const userId = await createUser();
      await setDraft(userId, ['no location'], []);

      const error: unknown = await h.searchRuns
        .start(userId, {})
        .catch((e: unknown) => e);

      expect((error as HttpException).getStatus()).toBe(400);
      expect(errorBody(error)).toMatchObject({
        code: 'LOCATION_REQUIRED',
        message: 'Add a location to search.',
      });
      expect(
        await h.prisma.jobSearchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(0);
    });

    it('answers a second tab with 409 SEARCH_IN_PROGRESS and the first run id', async () => {
      const userId = await createUser();
      await setDraft(userId, ['double click']);

      const results = await Promise.allSettled([
        h.searchRuns.start(userId, {}),
        h.searchRuns.start(userId, {}),
      ]);

      const started = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r) => r.status === 'rejected');
      expect(started).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const body = errorBody(refused[0].reason);
      expect(body.code).toBe('SEARCH_IN_PROGRESS');
      expect(body.details?.runId).toBe(
        (started[0] as PromiseFulfilledResult<{ id: string }>).value.id,
      );
      expect(
        await h.prisma.jobSearchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(1);
      await h.scheduler.drain();
    });

    it('deletes the run when the provider budget is spent (429)', async () => {
      const userId = await createUser();
      await setDraft(userId, [`budget ${randomUUID()}`]);
      h.jobSearch.reserveProviderCalls(userId, { [SOURCE]: 60 });

      const error: unknown = await h.searchRuns
        .start(userId, {})
        .catch((e: unknown) => e);

      expect(errorBody(error).code).toBe('PROVIDER_BUDGET_EXCEEDED');
      expect((error as HttpException).getStatus()).toBe(429);
      expect(
        await h.prisma.jobSearchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(0);
    });

    it('autoFreeMatch starts no free match: auto-score scores the run postings on the free scores', async () => {
      const userId = await createUser({ freeEligible: true });
      await setDraft(userId, ['free chain']);

      const queued = await h.searchRuns.start(userId, { autoFreeMatch: true });
      expect(queued.freeMatch).toBeNull();
      await h.scheduler.take()();

      const done = await h.searchRuns.get(userId, queued.id);
      expect(done.freeMatch).toBeNull();
      expect(done.autoScore).toMatchObject({ status: 'queued', queued: 3 });
      const matchRun = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: done.autoScore?.matchRunId as string },
      });
      expect(matchRun).toMatchObject({ free: true, origin: 'auto', total: 3 });
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 3);

      await h.scheduler.drain();
      expect(await chargesOf(userId)).toHaveLength(0);
      const scored = await h.matchRuns.get(userId, matchRun.id);
      expect(scored).toMatchObject({ status: 'completed', scored: 3 });
      expect(scored.charge).toMatchObject({
        free: true,
        costCents: 0,
        freeMatchUsed: true,
        freeScoresUsed: 3,
      });
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 3);
    });

    it('recovers a run of an older release that asked for the free match with no free match outcome', async () => {
      const userId = await createUser({ freeEligible: true });
      const search = await h.prisma.jobSearchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'running',
          queries: ['older release'],
          auto_free_match: true,
          lease_expires_at: new Date(Date.now() - 1000),
        },
      });

      expect(await h.searchRuns.get(userId, search.id)).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: null,
      });
    });

    it('autoFreeMatch never starts a run once every free score is used and auto-score is off', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      await setDraft(userId, ['used free scores']);
      await h.prisma.jobsUserSettings.update({
        where: { auth0_user_id: userId },
        data: { auto_score: false },
      });

      const queued = await h.searchRuns.start(userId, { autoFreeMatch: true });
      await h.scheduler.drain();

      const done = await h.searchRuns.get(userId, queued.id);
      expect(done.freeMatch).toBeNull();
      expect(
        await h.prisma.jobMatchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(0);
      expect(await chargesOf(userId)).toHaveLength(0);
      expect(await balanceOf(userId)).toBe(1000);
    });

    it('moves re-found postings to the run in one update, keeping first_found_at and user state, in any session time zone', async () => {
      const userId = await createUser();
      const [a, b, c] = await seedFeed(userId, 3);
      const earlier = new Date('2026-09-01T08:00:00.000Z');
      const marked = new Date('2026-09-02T09:30:00.000Z');
      await h.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId },
        data: {
          first_found_at: earlier,
          last_found_at: earlier,
          seen_at: marked,
          saved_at: marked,
          hidden_at: marked,
          applied_at: marked,
        },
      });
      const run = await h.prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'running', queries: ['x'] },
      });
      const foundAt = new Date('2026-10-08T10:00:00.123Z');

      const added = await h.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SET LOCAL TIME ZONE 'America/New_York'`;
        return h.writer.recordSearchResults(
          tx,
          userId,
          run.id,
          [c, a, b],
          foundAt,
        );
      });

      expect(added).toBe(0);
      const rows = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId },
      });
      const byId = new Map(rows.map((row) => [row.posting_id, row]));
      for (const [rank, postingId] of [c, a, b].entries()) {
        const row = byId.get(postingId);
        expect(row).toMatchObject({
          first_found_at: earlier,
          last_found_at: foundAt,
          last_run_id: run.id,
          relevance_rank: rank,
          seen_at: marked,
          saved_at: marked,
          hidden_at: marked,
          applied_at: marked,
        });
      }
    });

    it('skips a posting deleted after the search read it, and records the others', async () => {
      const userId = await createUser();
      const rows = await h.postings.upsertListings(
        listingsFor(`gone ${randomUUID().slice(0, 8)}`).slice(0, 3),
      );
      const [kept, gone, other] = rows.map((row) => row.id);
      // A closed board posting the board index pruned meanwhile.
      await h.prisma.jobPosting.delete({ where: { id: gone } });
      const run = await h.prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'running', queries: ['x'] },
      });

      const added = await h.prisma.$transaction((tx) =>
        h.writer.recordSearchResults(
          tx,
          userId,
          run.id,
          [kept, gone, other],
          new Date('2026-10-08T10:00:00.000Z'),
        ),
      );

      expect(added).toBe(2);
      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId },
        orderBy: { relevance_rank: 'asc' },
      });
      expect(states.map((row) => row.posting_id)).toEqual([kept, other]);
    });

    it('keeps its postings from being deleted from its first read of them until it ends', async () => {
      const userId = await createUser();
      const [posting] = await h.postings.upsertListings(
        listingsFor(`held ${randomUUID().slice(0, 8)}`).slice(0, 1),
      );
      const run = await h.prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'running', queries: ['x'] },
      });
      // The writer pauses right after its read of the postings, before it
      // writes any row that would lock them by itself.
      let paused!: () => void;
      const atPause = new Promise<void>((resolve) => (paused = resolve));
      let resume!: () => void;
      const resumed = new Promise<void>((resolve) => (resume = resolve));
      const writing = h.prisma.$transaction(
        (tx) => {
          let first = true;
          const pausing = new Proxy(tx, {
            get(target, key, receiver) {
              if (key !== '$queryRaw') {
                return Reflect.get(target, key, receiver) as unknown;
              }
              return async (
                ...args: Parameters<Prisma.TransactionClient['$queryRaw']>
              ) => {
                const rows = await target.$queryRaw(...args);
                if (
                  first &&
                  (args[0] as TemplateStringsArray)
                    .join('')
                    .includes('"job_postings"')
                ) {
                  first = false;
                  paused();
                  await resumed;
                }
                return rows;
              };
            },
          });
          return h.writer.recordSearchResults(
            pausing,
            userId,
            run.id,
            [posting.id],
            new Date('2026-10-08T10:00:00.000Z'),
          );
        },
        { timeout: 20_000 },
      );

      try {
        await atPause;
        // A prune deleting the posting meanwhile waits for the writer
        // (here: gives up after 500 ms, and rolls back).
        const deleting = h.prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
          await tx.$executeRaw`
            DELETE FROM "user_content"."job_postings" WHERE id = ${posting.id}
          `;
          throw new Error('rolled back');
        });
        await expect(deleting).rejects.toThrow(
          /lock timeout|canceling statement due to lock timeout/,
        );
      } finally {
        resume();
      }

      await expect(writing).resolves.toBe(1);
      expect(
        await h.prisma.userJobState.count({
          where: { auth0_user_id: userId, posting_id: posting.id },
        }),
      ).toBe(1);
    });
  });

  describe('merged copies', () => {
    it('records a merged job under its most valuable copy and skips one with a hidden copy', async () => {
      const userId = await createUser();
      const [kept, plainCopy, savedCopy] = await seedFeed(userId, 3);
      const [other, hiddenCopy] = await seedFeed(userId, 2);
      // The user has a plain row for one copy, saved another, hid a third;
      // the kept postings have no row yet.
      await h.prisma.userJobState.deleteMany({
        where: { auth0_user_id: userId, posting_id: { in: [kept, other] } },
      });
      await h.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId, posting_id: savedCopy },
        data: { saved_at: new Date('2026-09-02T09:30:00.000Z') },
      });
      await h.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId, posting_id: hiddenCopy },
        data: { hidden_at: new Date('2026-09-02T09:30:00.000Z') },
      });
      const run = await h.prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'running', queries: ['x'] },
      });

      const added = await h.prisma.$transaction((tx) =>
        h.writer.recordSearchResults(
          tx,
          userId,
          run.id,
          [kept, other],
          new Date('2026-10-08T10:00:00.000Z'),
          { [kept]: [plainCopy, savedCopy], [other]: [hiddenCopy] },
        ),
      );

      expect(added).toBe(0);
      const rows = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId },
      });
      expect(rows.map((row) => row.posting_id).sort()).toEqual(
        [plainCopy, savedCopy, hiddenCopy].sort(),
      );
      const byId = new Map(rows.map((row) => [row.posting_id, row]));
      expect(byId.get(savedCopy)?.last_run_id).toBe(run.id);
      expect(byId.get(plainCopy)?.last_run_id).toBeNull();
      expect(byId.get(hiddenCopy)?.last_run_id).toBeNull();
    });

    describe('a better copy arriving after an earlier write of the same run', () => {
      const foundAt = new Date('2026-11-08T10:00:00.123Z');

      /** Two stored postings of one job, a run, and a user without rows. */
      async function setUp() {
        const userId = await createUser();
        const [employer, aggregator] = (
          await h.postings.upsertListings(
            listingsFor(`partial ${randomUUID().slice(0, 8)}`).slice(0, 2),
          )
        ).map((row) => row.id);
        const run = await h.prisma.jobSearchRun.create({
          data: { auth0_user_id: userId, status: 'running', queries: ['x'] },
        });
        const record = (ids: string[], copies: Record<string, string[]> = {}) =>
          h.prisma.$transaction((tx) =>
            h.writer.recordSearchResults(
              tx,
              userId,
              run.id,
              ids,
              foundAt,
              copies,
            ),
          );
        const rowsOf = () =>
          h.prisma.userJobState.findMany({ where: { auth0_user_id: userId } });
        const inRun = () =>
          h.prisma.userJobState.count({
            where: {
              auth0_user_id: userId,
              last_run_id: run.id,
              first_found_at: foundAt,
            },
          });
        return {
          userId,
          employer,
          aggregator,
          record,
          rowsOf,
          inRun,
          runId: run.id,
        };
      }

      it('keeps the copy the run recorded first when a better one arrives, in every later write', async () => {
        const { userId, employer, aggregator, record, rowsOf, inRun, runId } =
          await setUp();
        const newBadge = () =>
          h.prisma.userJobState.count({
            where: newCountWhere(userId, foundAt, runId),
          });

        // The aggregator answers first: its posting is a new row of the run.
        await expect(record([aggregator])).resolves.toBe(1);

        // The employer's own posting arrives with the aggregator's merged in,
        // in two writes: the run keeps the copy it has, both times.
        for (let write = 0; write < 2; write++) {
          await expect(
            record([employer], { [employer]: [aggregator] }),
          ).resolves.toBe(0);

          const rows = await rowsOf();
          expect(rows.map((row) => row.posting_id)).toEqual([aggregator]);
          expect(rows[0].last_run_id).toBe(runId);
          await expect(inRun()).resolves.toBe(1);
          await expect(newBadge()).resolves.toBe(1);
        }
      });

      it('takes a row out of the run when a later copy merges two jobs recorded separately', async () => {
        const {
          userId,
          employer: x,
          aggregator: y,
          record,
          rowsOf,
          inRun,
          runId,
        } = await setUp();

        await expect(record([x, y])).resolves.toBe(2);
        await expect(inRun()).resolves.toBe(2);

        // The two turn out to be one job, kept as X with Y merged in.
        await expect(record([x], { [x]: [y] })).resolves.toBe(0);

        const rows = await rowsOf();
        const byId = new Map(rows.map((row) => [row.posting_id, row]));
        expect(rows).toHaveLength(2);
        expect(byId.get(x)?.last_run_id).toBe(runId);
        expect(byId.get(y)?.last_run_id).toBeNull();
        await expect(inRun()).resolves.toBe(1);
        await expect(
          h.prisma.userJobState.count({
            where: newCountWhere(userId, foundAt, runId),
          }),
        ).resolves.toBe(1);
      });

      it("keeps the aggregator's row when an earlier search created it", async () => {
        const { userId, employer, aggregator, record, rowsOf, inRun } =
          await setUp();
        // An earlier search found the aggregator's posting.
        await h.prisma.userJobState.create({
          data: {
            auth0_user_id: userId,
            posting_id: aggregator,
            first_found_at: new Date('2026-09-01T08:00:00.000Z'),
          },
        });

        await expect(record([aggregator])).resolves.toBe(0);
        await expect(
          record([employer], { [employer]: [aggregator] }),
        ).resolves.toBe(0);

        const rows = await rowsOf();
        expect(rows.map((row) => row.posting_id)).toEqual([aggregator]);
        expect(rows[0].last_run_id).not.toBeNull();
        // It was not created by this run, so it is not counted as new.
        await expect(inRun()).resolves.toBe(0);
      });
    });
  });

  describe('match runs', () => {
    it('queues the same postings once: a second tab gets 409 NOTHING_TO_SCORE with the first run id', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const postingIds = await seedFeed(userId, 2);

      const results = await Promise.allSettled([
        h.matchRuns.start(userId, { postingIds }),
        h.matchRuns.start(userId, { postingIds }),
      ]);

      const started = results.filter((r) => r.status === 'fulfilled');
      const refused = results.filter((r) => r.status === 'rejected');
      expect(started).toHaveLength(1);
      expect(refused).toHaveLength(1);
      const body = errorBody(refused[0].reason);
      expect(body.code).toBe('NOTHING_TO_SCORE');
      expect(body.details).toEqual({
        alreadyQueued: 2,
        runId: (started[0] as PromiseFulfilledResult<{ id: string }>).value.id,
      });
      await h.scheduler.drain();
    });

    it('a paid start with zero balance returns 402 and inserts nothing', async () => {
      const userId = await createUser({ balanceCents: 0 });
      const postingIds = await seedFeed(userId, 2);

      await expect(
        h.matchRuns.start(userId, { postingIds }),
      ).rejects.toBeInstanceOf(InsufficientFundsException);

      expect(
        await h.prisma.jobMatchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(0);
    });

    it('judges each job against the whole profile, stores the judged score (version 3) and bills every LLM call exactly once', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const postingIds = await seedFeed(userId, 2);
      await h.prisma.profileItemVersion.create({
        data: {
          auth0_user_id: userId,
          canonical_id: randomUUID(),
          section_type: SectionType.SKILLS,
          version: 1,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          data: { skill_name: 'React', email: 'someone@example.com' },
        },
      });
      const judgeCalls = h.judgeModel.invoke.mock.calls.length;

      const queued = await h.matchRuns.start(userId, { postingIds });
      expect(queued).toMatchObject({
        status: 'queued',
        free: false,
        charge: null,
      });
      await h.scheduler.drain();

      // One judge call per job, each with today's date and the whole
      // profile, PII stripped.
      const calls = h.judgeModel.invoke.mock.calls.slice(
        judgeCalls,
      ) as unknown as Array<[Array<{ content: unknown }>]>;
      expect(calls).toHaveLength(2);
      for (const [messages] of calls) {
        const message = String(messages[1].content);
        expect(message).toMatch(/^Today is \d{4}-\d{2}-\d{2}\.\n\n<profile>\n/);
        expect(message).toContain('## SKILLS');
        expect(message).toContain('"skill_name":"React"');
        expect(message).not.toContain('example.com');
        expect(message).toContain('r1 [must have] React');
      }

      const run = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: queued.id },
      });
      const usage = run.usage as unknown as TokenUsage[];
      // Per job: its extraction and its judge call.
      expect(usage).toHaveLength(4);
      expect(usage.filter((entry) => entry.model === 'fast-model')).toEqual([
        JUDGE_USAGE,
        JUDGE_USAGE,
      ]);
      const expected = costOf(usage);
      expect(expected).toBeGreaterThan(0);

      // Late duplicate finishers and recoveries charge nothing more.
      await Promise.all([
        h.settlement.chargeOnce(run.id),
        h.settlement.chargeOnce(run.id),
        h.settlement.recoverExpired(userId),
      ]);

      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(charges[0].idempotency_key).toBe(matchRunChargeKey(run.id));
      expect(charges[0].amount_cents.toNumber()).toBe(-expected);
      expect(await balanceOf(userId)).toBeCloseTo(1000 - expected, 4);

      const dto = await h.matchRuns.get(userId, run.id);
      expect(dto).toMatchObject({ status: 'completed', scored: 2 });
      expect(dto.charge).toMatchObject({
        free: false,
        freeMatchUsed: false,
        costCents: expected,
        jobsMatched: 2,
        promptTokens: 2 * (1000 + JUDGE_USAGE.promptTokens),
        completionTokens: 2 * (100 + JUDGE_USAGE.completionTokens),
      });

      const fingerprint = await new ProfileFingerprintService(h.prisma).compute(
        userId,
      );
      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, posting_id: { in: postingIds } },
      });
      expect(states).toHaveLength(2);
      for (const state of states) {
        expect(state).toMatchObject({
          match_overall: 72,
          match_tier: 'moderate',
          match_scorer_version: MATCH_SCORER_VERSION,
          match_profile_fingerprint: fingerprint,
        });
        expect(state.match_score).toEqual({
          version: MATCH_SCORE_VERSION,
          model: 'fast-model',
          overall: 72,
          requirements: [
            {
              text: 'React',
              kind: 'must',
              met: true,
              evidence: 'Built React dashboards',
            },
          ],
          experience: {
            verdict: 'meets',
            note: 'Four years of frontend work.',
            candidateYears: 4,
            candidateLevel: 'mid',
            requiredYears: null,
            requiredLevel: 'mid',
          },
          role: {
            verdict: 'match',
            note: 'Frontend product work, as before.',
            category: null,
          },
          summary: 'A plausible frontend fit.',
        });
      }

      // The feed shows it in the wire format, current.
      const items = (await h.feed.getFeed(userId, {})).items;
      expect(items).toHaveLength(2);
      for (const item of items) {
        expect(item.outdatedReason).toBeNull();
        expect(item.match).toMatchObject({
          overall: 72,
          tier: 'moderate',
          requirements: [
            {
              text: 'React',
              kind: 'must',
              met: true,
              evidence: 'Built React dashboards',
            },
          ],
          experience: { verdict: 'meets', candidateYears: 4 },
          role: { verdict: 'match', category: null },
          summary: 'A plausible frontend fit.',
        });
      }
    });

    it('never charges a run more than its estimate: usage that cost more drops the balance by the estimate only', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const [postingId] = await seedFeed(userId, 1);
      // A judge retry: an extraction and two judge calls.
      const usage = [EXTRACTION_USAGE, JUDGE_USAGE, JUDGE_USAGE];
      const actual = costOf(usage);
      const estimate = new Decimal(actual).dividedBy(2).toDecimalPlaces(4);
      const run = await h.prisma.jobMatchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'completed',
          posting_ids: [postingId],
          total: 1,
          scored: 1,
          free: false,
          usage: usage.map((entry) => ({ ...entry })),
          estimated_cost_cents: estimate,
        },
      });

      await Promise.all([
        h.settlement.chargeOnce(run.id),
        h.settlement.chargeOnce(run.id),
      ]);

      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(charges[0].amount_cents.toNumber()).toBe(-estimate.toNumber());
      expect(JSON.stringify(charges[0].metadata)).toContain(
        `"uncappedCostCents":${actual}`,
      );
      expect(await balanceOf(userId)).toBeCloseTo(
        1000 - estimate.toNumber(),
        4,
      );
      const settled = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(settled.cost_cents?.toNumber()).toBe(estimate.toNumber());
      // The tokens and the usage stay the actual ones.
      expect(settled).toMatchObject({
        prompt_tokens: 1000 + 2 * JUDGE_USAGE.promptTokens,
        completion_tokens: 100 + 2 * JUDGE_USAGE.completionTokens,
      });
      expect(settled.usage).toEqual(usage);
      expect(actual).toBeGreaterThan(estimate.toNumber());
    });

    it('charges once when several finishers race on a finished run', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const usage = [EXTRACTION_USAGE, EXTRACTION_USAGE];
      const run = await insertMatchRun(userId, { status: 'completed', usage });

      await Promise.all([
        h.settlement.chargeOnce(run.id),
        h.settlement.chargeOnce(run.id),
        h.settlement.recoverExpired(userId),
        h.settlement.recoverExpired(userId),
      ]);

      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(await balanceOf(userId)).toBeCloseTo(1000 - costOf(usage), 4);
      const settled = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(settled.charged_at).not.toBeNull();
      expect(settled.cost_cents?.toNumber()).toBe(costOf(usage));
    });

    it('a crash between the charge and charged_at charges nothing more on recovery', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const usage = [EXTRACTION_USAGE];
      const run = await insertMatchRun(userId, {
        status: 'running',
        usage,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      // The worker deducted, then died before writing charged_at.
      await h.billing.chargeUsage(
        userId,
        usage,
        'Jobs For You: job matching',
        {},
        {
          idempotencyKey: matchRunChargeKey(run.id),
        },
      );

      await h.settlement.recoverExpired(userId);

      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(await balanceOf(userId)).toBeCloseTo(1000 - costOf(usage), 4);
      const recovered = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(recovered).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
      });
      expect(recovered.charged_at).not.toBeNull();
      expect(recovered.cost_cents?.toNumber()).toBe(costOf(usage));
    });

    it('a crash after a charge that emptied the balance records that charge on recovery', async () => {
      const usage = [EXTRACTION_USAGE];
      const userId = await createUser({ balanceCents: costOf(usage) });
      const run = await insertMatchRun(userId, {
        status: 'running',
        usage,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      // The worker's deduction took the whole balance, then it died.
      await h.billing.chargeUsage(
        userId,
        usage,
        'Jobs For You: job matching',
        {},
        { idempotencyKey: matchRunChargeKey(run.id) },
      );
      expect(await balanceOf(userId)).toBe(0);

      await h.settlement.recoverExpired(userId);

      expect(await chargesOf(userId)).toHaveLength(1);
      expect(await balanceOf(userId)).toBe(0);
      const recovered = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(recovered.charged_at).not.toBeNull();
      expect(recovered.cost_cents?.toNumber()).toBe(costOf(usage));
    });

    it('a failed charge is retried by the next recovery', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const usage = [EXTRACTION_USAGE];
      const run = await insertMatchRun(userId, { status: 'completed', usage });
      const deduct = jest
        .spyOn(h.billingService, 'deductBalance')
        .mockRejectedValueOnce(new Error('billing database unavailable'));

      try {
        await h.settlement.chargeOnce(run.id);
        const failed = await h.prisma.jobMatchRun.findUniqueOrThrow({
          where: { id: run.id },
        });
        expect(failed.charged_at).toBeNull();
        expect(failed.charge_error).toBe('billing database unavailable');
        expect(await chargesOf(userId)).toHaveLength(0);

        await h.settlement.recoverExpired(userId);
      } finally {
        deduct.mockRestore();
      }

      const charged = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: run.id },
      });
      expect(charged.charged_at).not.toBeNull();
      expect(charged.charge_error).toBeNull();
      expect(await chargesOf(userId)).toHaveLength(1);
      expect(await balanceOf(userId)).toBeCloseTo(1000 - costOf(usage), 4);
    });

    it('a zombie worker stops extracting and writes nothing after its run was recovered', async () => {
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = '1';
      const userId = await createUser({ balanceCents: 1000 });
      const postingIds = await seedFeed(userId, 3);
      const extract = h.extractor.extractRequirementsWithUsage;
      const original = extract.getMockImplementation();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let calls = 0;
      extract.mockImplementation(async () => {
        calls += 1;
        if (calls === 2) await gate;
        return original!();
      });

      try {
        const queued = await h.matchRuns.start(userId, { postingIds });
        const worker = h.scheduler.take()();

        // Job 1 recorded, job 2 in flight.
        await waitFor(async () => {
          const run = await h.prisma.jobMatchRun.findUniqueOrThrow({
            where: { id: queued.id },
          });
          return run.scored === 1 && calls === 2;
        });

        // The lease runs out and another request recovers the run.
        await h.prisma.jobMatchRun.update({
          where: { id: queued.id },
          data: { lease_expires_at: new Date(Date.now() - 1000) },
        });
        await h.settlement.recoverExpired(userId);
        const recovered = await h.prisma.jobMatchRun.findUniqueOrThrow({
          where: { id: queued.id },
        });
        const statesBefore = await h.prisma.userJobState.findMany({
          where: { auth0_user_id: userId },
          orderBy: { posting_id: 'asc' },
        });

        release();
        await worker;

        expect(calls).toBe(2);
        const after = await h.prisma.jobMatchRun.findUniqueOrThrow({
          where: { id: queued.id },
        });
        expect(after).toMatchObject({
          status: 'failed',
          error: 'INTERRUPTED',
          scored: 1,
        });
        expect(after.usage).toEqual(recovered.usage);
        expect(after.updated_at.getTime()).toBe(recovered.updated_at.getTime());
        expect(
          await h.prisma.userJobState.findMany({
            where: { auth0_user_id: userId },
            orderBy: { posting_id: 'asc' },
          }),
        ).toEqual(statesBefore);
        expect(
          statesBefore.filter((state) => state.match_score !== null),
        ).toHaveLength(1);
        // Recovery charged the recorded calls of job 1 (its extraction
        // and its judge call), once.
        expect(await chargesOf(userId)).toHaveLength(1);
        expect(await balanceOf(userId)).toBeCloseTo(
          1000 - costOf([EXTRACTION_USAGE, JUDGE_USAGE]),
          4,
        );
      } finally {
        release();
        extract.mockImplementation(original);
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    });
  });

  describe('match queue', () => {
    const HOUR = 60 * 60 * 1000;

    /** `count` fresh postings in the user's feed, in relevance order. */
    async function seedMany(userId: string, count: number): Promise<string[]> {
      const tag = randomUUID().slice(0, 8);
      const rows = await h.postings.upsertListings(
        Array.from({ length: count }, (_, index) => ({
          id: `many-${tag}-${index}`,
          source: SOURCE,
          title: `Engineer ${tag} ${index}`,
          company: `Company ${tag}`,
          description: `${LONG_TEXT} (${tag} ${index})`,
          url: '',
          location: 'Berlin',
          postedDate: new Date(Date.now() - 24 * HOUR),
        })),
      );
      await h.prisma.userJobState.createMany({
        data: rows.map((row, rank) => ({
          auth0_user_id: userId,
          posting_id: row.id,
          relevance_rank: rank,
        })),
      });
      return rows.map((row) => row.id);
    }

    /** The estimate of a run over `postingIds` (in that order) now. */
    async function estimateOf(
      userId: string,
      postingIds: string[],
    ): Promise<number> {
      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, posting_id: { in: postingIds } },
        select: { posting_id: true, custom_description: true, posting: true },
      });
      const byId = new Map(states.map((state) => [state.posting_id, state]));
      return h.billing.estimateRunCostCents(
        await h.pricing.price(postingIds.map((id) => byId.get(id)!)),
        { profileChars: await h.pricing.profileChars(userId) },
      );
    }

    /** Sets the user's balance (both balance columns). */
    async function setBalance(userId: string, cents: number): Promise<void> {
      await h.prisma.appUser.update({
        where: { auth0_user_id: userId },
        data: { balance_usd_cents: cents, purchased_balance_usd_cents: cents },
      });
    }

    /** `readCandidates` answering `jobs` as every candidate, none pending. */
    const candidatesOf =
      (jobs: PricedPosting[]): AutoEnqueueInput['readCandidates'] =>
      (_tx, _pending, take) =>
        Promise.resolve({
          candidates: jobs.length,
          inOtherRuns: 0,
          unscorable: 0,
          jobs: jobs.slice(0, take),
        });

    /** Claims a queued run as the pump does, without executing it. */
    const claim = (runId: string) =>
      h.prisma.jobMatchRun.updateMany({
        where: { id: runId, status: 'queued' },
        data: {
          status: 'running',
          started_at: new Date(),
          lease_expires_at: new Date(Date.now() + 60_000),
        },
      });

    const runOf = (runId: string) =>
      h.prisma.jobMatchRun.findUniqueOrThrow({ where: { id: runId } });

    /** The pending sets of the user's active runs, checked disjoint. */
    async function expectDisjointPending(userId: string): Promise<void> {
      const active = await h.userState.activeRuns(h.prisma, userId);
      const seen = new Map<string, string>();
      for (const run of active) {
        for (const postingId of pendingPostingIds(run)) {
          expect(seen.get(postingId) ?? run.id).toBe(run.id);
          seen.set(postingId, run.id);
        }
      }
    }

    describe('billing', () => {
      /** Caches the requirements of the postings' current content. */
      async function cacheRequirements(
        postingIds: string[],
      ): Promise<string[]> {
        const hashes = (
          await h.prisma.jobPosting.findMany({
            where: { id: { in: postingIds } },
            select: { content_hash: true },
          })
        ).map((row) => row.content_hash);
        await h.prisma.jobRequirementsCache.createMany({
          data: hashes.map((jobHash) => ({
            job_hash: jobHash,
            must_have_skills: ['React'],
            nice_to_have_skills: [],
            seniority_level: 'mid',
            model_used: 'quality-model',
          })),
        });
        return hashes;
      }

      /** The extractor serves the next `count` jobs from the cache. */
      function cacheHits(count: number): void {
        for (let i = 0; i < count; i++) {
          h.extractor.extractRequirementsWithUsage.mockImplementationOnce(
            (): Promise<RequirementExtraction> =>
              Promise.resolve({
                requirements: {
                  id: 'cache',
                  jobHash: 'hash',
                  requirements: {
                    mustHaveSkills: ['React'],
                    niceToHaveSkills: [],
                    minYearsExperience: 0,
                    seniorityLevel: 'mid',
                    domain: '',
                    roleCategory: '',
                    confidence: 0.9,
                    extractedAt: new Date(),
                    modelUsed: 'quality-model',
                  },
                  createdAt: new Date(),
                  updatedAt: new Date(),
                },
                usage: null,
                fallback: false,
                fromCache: true,
              }),
          );
        }
      }

      it('a run of cached jobs is estimated at its judge calls alone, and charged the judge tokens it used', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 2);
        const hashes = await cacheRequirements(postingIds);
        try {
          const estimate = await h.matchRuns.estimate(userId, { postingIds });
          expect(estimate).toMatchObject({
            free: false,
            cachedJobs: 2,
            uncachedJobs: 0,
            sufficientBalance: true,
            affordableJobs: 2,
          });
          expect(estimate.estimatedCostCents).toBeGreaterThan(0);
          expect(estimate.estimatedCostCents).toBe(
            await estimateOf(userId, postingIds),
          );

          cacheHits(2);
          const queued = await h.matchRuns.start(userId, {
            postingIds,
            maxCostCents: estimate.estimatedCostCents,
          });
          await h.scheduler.drain();

          const run = await runOf(queued.id);
          expect(run).toMatchObject({
            status: 'completed',
            scored: 2,
            prompt_tokens: 2 * JUDGE_USAGE.promptTokens,
            completion_tokens: 2 * JUDGE_USAGE.completionTokens,
          });
          expect(run.usage).toEqual([JUDGE_USAGE, JUDGE_USAGE]);
          const charges = await chargesOf(userId);
          expect(charges).toHaveLength(1);
          expect(charges[0].amount_cents.toNumber()).toBe(
            -costOf([JUDGE_USAGE, JUDGE_USAGE]),
          );
        } finally {
          await h.prisma.jobRequirementsCache.deleteMany({
            where: { job_hash: { in: hashes } },
          });
        }
      });

      it('sizes the judge calls of an estimate from the profile: a bigger profile costs more', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 2);
        const hashes = await cacheRequirements(postingIds);
        try {
          const before = await h.matchRuns.estimate(userId, { postingIds });
          await h.prisma.profileItemVersion.create({
            data: {
              auth0_user_id: userId,
              canonical_id: randomUUID(),
              section_type: SectionType.EXPERIENCE,
              version: 1,
              status: ProfileItemStatus.ACTIVE,
              created_by: CreatorType.USER,
              data: { description: 'Built and ran services. '.repeat(200) },
            },
          });
          const after = await h.matchRuns.estimate(userId, { postingIds });

          expect(before.estimatedCostCents).toBeGreaterThan(0);
          expect(after.estimatedCostCents).toBeGreaterThan(
            before.estimatedCostCents,
          );
          expect(after.estimatedCostCents).toBe(
            await estimateOf(userId, postingIds),
          );
        } finally {
          await h.prisma.jobRequirementsCache.deleteMany({
            where: { job_hash: { in: hashes } },
          });
        }
      });

      describe('outdated scores', () => {
        /** Writes `score` on the postings, on their current content. */
        async function storeScores(
          userId: string,
          postingIds: string[],
          score: Prisma.UserJobStateUpdateInput,
        ): Promise<void> {
          for (const postingId of postingIds) {
            const { content_hash } =
              await h.prisma.jobPosting.findUniqueOrThrow({
                where: { id: postingId },
                select: { content_hash: true },
              });
            await h.prisma.userJobState.update({
              where: {
                auth0_user_id_posting_id: {
                  auth0_user_id: userId,
                  posting_id: postingId,
                },
              },
              data: { ...score, match_content_hash: content_hash },
            });
          }
        }

        /** The outdated reason of each item of the feed, by posting id. */
        const reasonsOf = async (userId: string) =>
          Object.fromEntries(
            (await h.feed.getFeed(userId, {})).items.map((item) => [
              item.postingId,
              item.outdatedReason,
            ]),
          );

        const addSkill = (userId: string, name: string) =>
          h.prisma.profileItemVersion.create({
            data: {
              auth0_user_id: userId,
              canonical_id: randomUUID(),
              section_type: SectionType.SKILLS,
              version: 1,
              status: ProfileItemStatus.ACTIVE,
              created_by: CreatorType.USER,
              data: { skill_name: name },
            },
          });

        /** A score of the old scorer (no version). */
        const oldFormat = {
          match_overall: 64,
          match_tier: 'moderate',
          match_score: { overall: 64, fitInsight: 'An old sentence.' },
          match_scored_at: new Date(Date.now() - 40 * 24 * HOUR),
          match_profile_fingerprint: 'old-fingerprint',
          match_scorer_version: null,
        };

        /** A score of the code scorer (format version 2, rules version 1). */
        const codeScore = (fingerprint: string) => ({
          match_overall: 75,
          match_tier: 'moderate',
          match_score: {
            version: 2,
            readingId: null,
            overall: 75,
            parts: { must: 75, nice: null, experience: null, role: null },
            requirements: [],
            summary: 'You meet 1 of 1 must-have requirements.',
            basedOnSkillsOnly: true,
          },
          match_scored_at: new Date(Date.now() - 24 * HOUR),
          match_profile_fingerprint: fingerprint,
          match_scorer_version: 1,
        });

        /** A judged score of the profile of `fingerprint`. */
        const judged = (fingerprint: string, scoredAt: Date) => ({
          match_overall: 81,
          match_tier: 'strong',
          match_score: {
            version: MATCH_SCORE_VERSION,
            model: 'fast-model',
            overall: 81,
            requirements: [],
            experience: null,
            role: null,
            summary: 'A strong fit.',
          },
          match_scored_at: scoredAt,
          match_profile_fingerprint: fingerprint,
          match_scorer_version: MATCH_SCORER_VERSION,
        });

        it('a profile edit marks the judged scores outdated for the profile, and nothing starts by itself', async () => {
          const userId = await createUser({ balanceCents: 1000 });
          await addSkill(userId, 'React');
          const postingIds = await seedMany(userId, 2);
          await h.matchRuns.start(userId, { postingIds });
          await h.scheduler.drain();
          expect(Object.values(await reasonsOf(userId))).toEqual([null, null]);
          const scoredBefore = await h.prisma.userJobState.findMany({
            where: { auth0_user_id: userId },
            select: { posting_id: true, match_scored_at: true },
          });
          const runsBefore = await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          });
          const judgeCalls = h.judgeModel.invoke.mock.calls.length;

          await addSkill(userId, 'TypeScript');

          expect(Object.values(await reasonsOf(userId))).toEqual([
            'profile',
            'profile',
          ]);
          // Reading the feed, an estimate, the runs and a sweep start nothing.
          await h.matchRuns.estimate(userId, {
            selection: { kind: 'outdated' },
          });
          await h.matchRuns.getActive(userId);
          await h.sweeper.sweep();
          await h.scheduler.drain();
          expect(
            await h.prisma.jobMatchRun.count({
              where: { auth0_user_id: userId },
            }),
          ).toBe(runsBefore);
          expect(h.judgeModel.invoke.mock.calls.length).toBe(judgeCalls);
          expect(
            await h.prisma.userJobState.findMany({
              where: { auth0_user_id: userId },
              select: { posting_id: true, match_scored_at: true },
            }),
          ).toEqual(expect.arrayContaining(scoredBefore));
        });

        it('an outdated run is a paid run the user starts: it re-judges the outdated scores, extracting as needed, and charges the calls it made', async () => {
          const userId = await createUser({ balanceCents: 1000 });
          await addSkill(userId, 'React');
          const fingerprint = await new ProfileFingerprintService(
            h.prisma,
          ).compute(userId);
          const [oldId, codeId, judgedId, editedId] = await seedMany(userId, 4);
          const judgedAt = new Date(Date.now() - 2 * HOUR);
          await storeScores(userId, [oldId], oldFormat);
          await storeScores(userId, [codeId], codeScore(fingerprint));
          await storeScores(userId, [judgedId], judged(fingerprint, judgedAt));
          await storeScores(userId, [editedId], judged(fingerprint, judgedAt));
          // The description scored changed: the user re-scores it from its card.
          await h.prisma.userJobState.update({
            where: {
              auth0_user_id_posting_id: {
                auth0_user_id: userId,
                posting_id: editedId,
              },
            },
            data: { match_content_hash: 'an-earlier-description' },
          });
          expect(await reasonsOf(userId)).toEqual({
            [oldId]: 'scorer',
            [codeId]: 'scorer',
            [judgedId]: null,
            [editedId]: 'description',
          });
          const feed = await h.feed.getFeed(userId, {});
          expect(
            feed.items.find((item) => item.postingId === codeId)?.match,
          ).toMatchObject({
            overall: 75,
            tier: 'moderate',
            requirements: [],
            experience: null,
            role: null,
            summary: OLD_SCORE_SUMMARY,
          });

          const estimate = await h.matchRuns.estimate(userId, {
            selection: { kind: 'outdated' },
          });
          expect(estimate).toMatchObject({
            selectionKind: 'outdated',
            selectedJobs: 2,
            uncachedJobs: 2,
            free: false,
          });
          expect(estimate.estimatedCostCents).toBe(
            await estimateOf(userId, [oldId, codeId]),
          );
          expect(estimate.estimatedCostCents).toBeGreaterThan(0);

          const judgeCalls = h.judgeModel.invoke.mock.calls.length;
          const queued = await h.matchRuns.start(userId, {
            selection: { kind: 'outdated' },
            maxCostCents: estimate.estimatedCostCents,
          });
          expect(queued).toMatchObject({
            origin: 'manual',
            free: false,
            estimatedCostCents: estimate.estimatedCostCents,
          });
          await h.scheduler.drain();

          const run = await runOf(queued.id);
          expect(run).toMatchObject({
            status: 'completed',
            scored: 2,
            origin: 'manual',
          });
          expect(h.judgeModel.invoke.mock.calls.length - judgeCalls).toBe(2);
          // An extraction and a judge call per job, charged once.
          const usage = run.usage as unknown as TokenUsage[];
          expect(usage).toHaveLength(4);
          const charges = await chargesOf(userId);
          expect(charges).toHaveLength(1);
          expect(charges[0].amount_cents.toNumber()).toBe(-costOf(usage));
          // Paid: every free score was used already, and none was given back.
          expect(await h.userState.freeScoresLeft(userId)).toBe(0);

          const states = await h.prisma.userJobState.findMany({
            where: { auth0_user_id: userId },
          });
          const stateOf = (postingId: string) =>
            states.find((state) => state.posting_id === postingId)!;
          for (const postingId of [oldId, codeId]) {
            expect(stateOf(postingId)).toMatchObject({
              match_overall: 72,
              match_scorer_version: MATCH_SCORER_VERSION,
              match_profile_fingerprint: fingerprint,
            });
            expect(
              (stateOf(postingId).match_score as Record<string, unknown>)
                .version,
            ).toBe(MATCH_SCORE_VERSION);
          }
          // The current score and the changed description are left alone.
          expect(stateOf(judgedId).match_scored_at).toEqual(judgedAt);
          expect(stateOf(editedId).match_scored_at).toEqual(judgedAt);
          expect(await reasonsOf(userId)).toEqual({
            [oldId]: null,
            [codeId]: null,
            [judgedId]: null,
            [editedId]: 'description',
          });
        });

        it('follows the view and its posted window: a saved job posted 70 days ago is in the saved view only', async () => {
          const userId = await createUser({ balanceCents: 1000 });
          const [postingId] = await seedMany(userId, 1);
          const old = new Date(Date.now() - 70 * 24 * HOUR);
          await h.prisma.jobPosting.update({
            where: { id: postingId },
            data: { posted_at: old, last_seen_at: old },
          });
          await h.prisma.userJobState.update({
            where: {
              auth0_user_id_posting_id: {
                auth0_user_id: userId,
                posting_id: postingId,
              },
            },
            data: { first_found_at: old, last_found_at: old, saved_at: old },
          });
          await storeScores(userId, [postingId], oldFormat);
          // The default view leaves it out by its posted date.
          expect(await reasonsOf(userId)).toEqual({});
          expect(
            await h.matchRuns.estimate(userId, {
              selection: { kind: 'outdated', reasons: ['scorer'] },
            }),
          ).toMatchObject({ selectedJobs: 0, matchingJobs: 0 });
          const selection = {
            kind: 'outdated' as const,
            reasons: ['scorer' as const],
            filters: {},
            view: 'saved' as const,
          };
          expect(
            await h.matchRuns.estimate(userId, { selection }),
          ).toMatchObject({ selectedJobs: 1, matchingJobs: 1 });

          const queued = await h.matchRuns.start(userId, { selection });
          await h.scheduler.drain();

          expect(await runOf(queued.id)).toMatchObject({
            status: 'completed',
            scored: 1,
            origin: 'manual',
          });
          const state = await h.prisma.userJobState.findFirstOrThrow({
            where: { auth0_user_id: userId, posting_id: postingId },
          });
          expect(state.match_scorer_version).toBe(MATCH_SCORER_VERSION);
        });

        it('selects only the outdated rows passing the filters, the tier filter included, and the estimate counts them', async () => {
          const userId = await createUser({ balanceCents: 1000 });
          const [strong, moderate, weak] = await seedMany(userId, 3);
          await h.prisma.jobPosting.update({
            where: { id: moderate },
            data: { title: 'Senior Platform Engineer' },
          });
          for (const [postingId, overall, tier] of [
            [strong, 85, 'strong'],
            [moderate, 65, 'moderate'],
            [weak, 30, 'weak'],
          ] as const) {
            await storeScores(userId, [postingId], {
              ...oldFormat,
              match_overall: overall,
              match_tier: tier,
            });
          }

          // The old shape: every outdated row of view all.
          const all = await h.matchRuns.estimate(userId, {
            selection: { kind: 'outdated' },
          });
          expect(all).toMatchObject({ selectedJobs: 3, matchingJobs: 3 });

          const filtered = await h.matchRuns.estimate(userId, {
            selection: {
              kind: 'outdated',
              filters: {
                matchTiers: ['strong', 'moderate'],
                titleExcludes: ['Senior'],
              },
              view: 'all',
            },
          });
          // The weak one fails the tier filter; the moderate one the title.
          expect(filtered).toMatchObject({
            selectionKind: 'outdated',
            selectedJobs: 1,
            matchingJobs: 1,
          });

          const queued = await h.matchRuns.start(userId, {
            selection: {
              kind: 'outdated',
              filters: {
                matchTiers: ['strong', 'moderate'],
                titleExcludes: ['Senior'],
              },
              view: 'all',
            },
          });
          expect(queued.postingIds).toEqual([strong]);
          await h.scheduler.drain();
          expect(await runOf(queued.id)).toMatchObject({
            status: 'completed',
            scored: 1,
          });
          expect(await reasonsOf(userId)).toEqual({
            [strong]: null,
            [moderate]: 'scorer',
            [weak]: 'scorer',
          });
        });

        it('uses the free scores like any other run while some are left', async () => {
          const userId = await createUser({
            balanceCents: 0,
            freeEligible: true,
          });
          const postingIds = await seedMany(userId, 2);
          await storeScores(userId, postingIds, oldFormat);

          const estimate = await h.matchRuns.estimate(userId, {
            selection: { kind: 'outdated' },
          });
          expect(estimate).toMatchObject({
            selectedJobs: 2,
            free: true,
            estimatedCostCents: 0,
          });
          const queued = await h.matchRuns.start(userId, {
            selection: { kind: 'outdated' },
          });
          expect(queued).toMatchObject({ free: true, origin: 'manual' });
          await h.scheduler.drain();

          expect(await runOf(queued.id)).toMatchObject({
            status: 'completed',
            scored: 2,
          });
          expect(await chargesOf(userId)).toHaveLength(0);
          expect(await h.userState.freeScoresLeft(userId)).toBe(
            FREE_SCORES - 2,
          );
        });
      });

      it('a run of 120 postings makes 3 chunked matchJobs calls and one deduction of the sum', async () => {
        const userId = await createUser({ balanceCents: 100_000 });
        await seedMany(userId, 120);
        const matchJobs = jest.spyOn(h.matching, 'matchJobs');
        const judgeCalls = h.judgeModel.invoke.mock.calls.length;
        try {
          const queued = await h.matchRuns.start(userId, {
            selection: { kind: 'top', n: 120 },
          });
          expect(queued).toMatchObject({
            status: 'queued',
            total: 120,
            origin: 'manual',
            lane: 'bulk',
            queuePosition: 1,
          });
          await h.scheduler.drain();

          expect(matchJobs).toHaveBeenCalledTimes(3);
          expect(matchJobs.mock.calls.map(([, jobs]) => jobs.length)).toEqual([
            50, 50, 20,
          ]);
          const run = await runOf(queued.id);
          const usage = run.usage as unknown as TokenUsage[];
          // One extraction and one judge call each.
          expect(usage).toHaveLength(240);
          expect(h.judgeModel.invoke).toHaveBeenCalledTimes(judgeCalls + 120);
          const charges = await chargesOf(userId);
          expect(charges).toHaveLength(1);
          expect(charges[0].idempotency_key).toBe(matchRunChargeKey(run.id));
          expect(charges[0].amount_cents.toNumber()).toBe(-costOf(usage));
          expect(run).toMatchObject({ status: 'completed', scored: 120 });
          expect(run.cost_cents?.toNumber()).toBe(costOf(usage));
          expect(run.charged_at).not.toBeNull();
        } finally {
          matchJobs.mockRestore();
        }
      });

      it('two tabs racing for a balance that covers one run: exactly one 202 and one 402', async () => {
        const userId = await createUser();
        const [a1, a2, b1, b2] = await seedMany(userId, 4);
        const estimate = await estimateOf(userId, [a1, a2]);
        // 2E > B >= E.
        await setBalance(userId, estimate * 1.5);

        const results = await Promise.allSettled([
          h.matchRuns.start(userId, { postingIds: [a1, a2] }),
          h.matchRuns.start(userId, { postingIds: [b1, b2] }),
        ]);

        const refused = results.filter((r) => r.status === 'rejected');
        expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
        expect(refused).toHaveLength(1);
        expect(refused[0].reason).toBeInstanceOf(InsufficientFundsException);
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(1);
        h.scheduler.clear();
      });

      it("reserves a running run's full estimate until it is charged", async () => {
        const userId = await createUser();
        const [a, b] = await seedMany(userId, 2);
        const estimate = await estimateOf(userId, [b]);
        await setBalance(userId, estimate * 1.5);
        await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'running',
            posting_ids: [a],
            total: 1,
            estimated_cost_cents: estimate,
            lease_expires_at: new Date(Date.now() + 60_000),
            started_at: new Date(),
          },
        });

        await expect(
          h.matchRuns.start(userId, { postingIds: [b] }),
        ).rejects.toBeInstanceOf(InsufficientFundsException);
        const estimateDto = await h.matchRuns.estimate(userId, {
          postingIds: [b],
        });
        expect(estimateDto).toMatchObject({
          reservedCents: estimate,
          sufficientBalance: false,
          affordableJobs: 0,
        });
        // The balance is stored to 4 decimals: half the estimate, give or
        // take that rounding.
        expect(estimateDto.availableCents).toBeCloseTo(
          (await balanceOf(userId)) - estimate,
          4,
        );
        expect(estimateDto.availableCents).toBeCloseTo(estimate * 0.5, 3);
      });

      it('keeps holding the estimate of a paid run that ended but is not charged yet', async () => {
        const userId = await createUser();
        const [a] = await seedMany(userId, 1);
        const estimate = await estimateOf(userId, [a]);
        await setBalance(userId, estimate + 4);
        // Interrupted, and its charge failed: recovery retries it later.
        await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'failed',
            error: 'INTERRUPTED',
            posting_ids: [randomUUID()],
            total: 1,
            usage: [{ ...EXTRACTION_USAGE }],
            estimated_cost_cents: 5,
            charge_error: 'billing database unavailable',
          },
        });

        // The billing database is still down: recovery cannot charge it yet.
        const deduct = jest
          .spyOn(h.billingService, 'deductBalance')
          .mockRejectedValue(new Error('billing database unavailable'));
        try {
          await expect(
            h.matchRuns.start(userId, { postingIds: [a] }),
          ).rejects.toBeInstanceOf(InsufficientFundsException);
          const dto = await h.matchRuns.estimate(userId, { postingIds: [a] });
          expect(dto.reservedCents).toBe(5);
          expect(dto.sufficientBalance).toBe(false);
        } finally {
          deduct.mockRestore();
        }
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId, status: 'queued' },
          }),
        ).toBe(0);
      });

      /**
       * Queues a run over `count` new postings whose requirements are cached
       * (cheap) at the estimate shown, then lets the cache expire before it
       * starts (each posting now needs an extraction).
       */
      async function priceRiseAfterQueueing(count: number) {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, count);
        // The first half is uncached when the user agrees to the estimate
        // (scoring a cached job costs nothing), the rest is cached until the
        // cache expires after queueing.
        const uncachedAtEstimate = Math.floor(count / 2);
        const hashes = (
          await h.prisma.jobPosting.findMany({
            where: { id: { in: postingIds.slice(uncachedAtEstimate) } },
            select: { content_hash: true },
          })
        ).map((row) => row.content_hash);
        await h.prisma.jobRequirementsCache.createMany({
          data: hashes.map((jobHash) => ({
            job_hash: jobHash,
            must_have_skills: ['React'],
            nice_to_have_skills: [],
            seniority_level: 'mid',
            model_used: 'quality-model',
          })),
        });
        try {
          const estimate = await h.matchRuns.estimate(userId, { postingIds });
          expect(estimate.cachedJobs).toBe(count - uncachedAtEstimate);
          const queued = await h.matchRuns.start(userId, {
            postingIds,
            maxCostCents: estimate.estimatedCostCents,
          });
          await h.prisma.jobRequirementsCache.updateMany({
            where: { job_hash: { in: hashes } },
            data: { extracted_at: new Date(Date.now() - 31 * 24 * HOUR) },
          });
          const calls =
            h.extractor.extractRequirementsWithUsage.mock.calls.length;
          await h.scheduler.drain();
          return {
            userId,
            agreed: estimate.estimatedCostCents,
            run: await runOf(queued.id),
            extractions:
              h.extractor.extractRequirementsWithUsage.mock.calls.length -
              calls,
          };
        } finally {
          await h.prisma.jobRequirementsCache.deleteMany({
            where: { job_hash: { in: hashes } },
          });
        }
      }

      it('scores only what fits the estimate the user agreed to when prices rose since, the rest COST_LIMIT', async () => {
        const { userId, agreed, run, extractions } =
          await priceRiseAfterQueueing(6);

        expect(run.status).toBe('completed');
        expect(run.scored).toBeGreaterThan(0);
        expect(run.scored).toBeLessThan(6);
        expect(extractions).toBe(run.scored);
        expect(
          (run.skipped as Array<{ reason: string }>).map((s) => s.reason),
        ).toEqual(Array(6 - run.scored).fill('COST_LIMIT'));
        expect(run.estimated_cost_cents!.toNumber()).toBeLessThanOrEqual(
          agreed,
        );
        const [charge] = await chargesOf(userId);
        expect(-charge.amount_cents.toNumber()).toBeLessThanOrEqual(agreed);
      });

      it('fails a run with COST_LIMIT, no LLM call and charged 0 when nothing fits the agreed estimate any more', async () => {
        const { userId, run, extractions } = await priceRiseAfterQueueing(1);

        expect(run).toMatchObject({
          status: 'failed',
          error: 'COST_LIMIT',
          scored: 0,
        });
        expect(run.skipped).toEqual([
          { postingId: run.posting_ids[0], reason: 'COST_LIMIT' },
        ]);
        expect(extractions).toBe(0);
        expect(run.charged_at).not.toBeNull();
        expect(await chargesOf(userId)).toHaveLength(0);
      });

      it('bounds a queued auto run by an auto-score limit lowered after it queued', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        await seedMany(userId, 12);
        const states = await h.prisma.userJobState.findMany({
          where: { auth0_user_id: userId },
          orderBy: { relevance_rank: 'asc' },
          select: {
            posting_id: true,
            custom_description: true,
            match_scored_at: true,
            posting: true,
          },
        });
        const decision = await h.queue.enqueueAuto(userId, {
          searchRunId: randomUUID(),
          limitAtStartCents: 100,
          readCandidates: candidatesOf(await h.pricing.price(states)),
          selection: { kind: 'auto' },
        });
        expect(decision.queued).toBe(12);
        expect(decision.estimatedCostCents).toBeGreaterThan(10);
        await new ScoreSettingsService(h.prisma, h.userState, h.settlement).put(
          userId,
          { limitCents: 10 },
        );

        await h.scheduler.drain();

        const run = await runOf(decision.run!.id);
        expect(run.status).toBe('completed');
        expect(run.scored).toBeGreaterThan(0);
        expect(run.scored).toBeLessThan(12);
        expect(run.estimated_cost_cents!.toNumber()).toBeLessThanOrEqual(10);
        const reasons = (run.skipped as Array<{ reason: string }>).map(
          (s) => s.reason,
        );
        expect(reasons).toEqual(Array(12 - run.scored).fill('COST_LIMIT'));
      });

      it('at its start, holds back only what the running run of the other lane reserves, not queued runs', async () => {
        const userId = await createUser();
        const [a, b, c] = await seedMany(userId, 3);
        const one = await estimateOf(userId, [a]);
        await setBalance(userId, one + 1);
        const head = await h.matchRuns.start(userId, { postingIds: [a] });
        h.scheduler.clear();
        // Queued behind it in the same lane, and queued in the other lane.
        await h.prisma.jobMatchRun.createMany({
          data: [
            { lane: 'bulk', posting: b },
            { lane: 'single', posting: c },
          ].map(({ lane, posting }) => ({
            auth0_user_id: userId,
            status: 'queued',
            lane,
            origin: lane === 'bulk' ? 'manual' : 'card',
            posting_ids: [posting],
            total: 1,
            estimated_cost_cents: 50,
          })),
        });

        await h.queue.pump(userId, 'bulk');

        expect(await runOf(head.id)).toMatchObject({
          status: 'completed',
          scored: 1,
          skipped: [],
        });
        h.scheduler.clear();
      });

      it('a deduction waits for one under way on the same user, then sees the reduced balance; inserts referencing the user never wait', async () => {
        const userId = await createUser({ balanceCents: 10 });
        let release!: () => void;
        const held = new Promise<void>((resolve) => {
          release = resolve;
        });
        let locked!: () => void;
        const lockTaken = new Promise<void>((resolve) => {
          locked = resolve;
        });
        // A deduction under way: the lock deductBalance takes, and its update.
        const first = h.prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`
              SELECT 1 FROM "identity_billing"."app_users"
              WHERE auth0_user_id = ${userId}
              FOR NO KEY UPDATE
            `;
            await tx.appUser.update({
              where: { auth0_user_id: userId },
              data: {
                balance_usd_cents: { decrement: 8 },
                purchased_balance_usd_cents: { decrement: 8 },
              },
            });
            locked();
            await held;
          },
          { timeout: 30_000 },
        );
        await lockTaken;

        // An insert into a table referencing app_users does not wait.
        await h.prisma.jobsUserSettings.create({
          data: { auth0_user_id: userId },
        });

        let settled = false;
        const second = h.billingService
          .deductBalance(userId, 5, { description: 'second deduction' })
          .then(
            () => {
              settled = true;
              return null;
            },
            (error: unknown) => {
              settled = true;
              return error;
            },
          );
        // It blocks on the row lock until the first commits.
        await waitFor(async () => {
          const [{ waiting }] = await h.prisma.$queryRaw<
            Array<{ waiting: number }>
          >`
            SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
          `;
          return waiting > 0;
        });
        expect(settled).toBe(false);

        release();
        await first;
        // It read the balance after the first: 2 cents left, not 10.
        expect(await second).toBeInstanceOf(InsufficientFundsException);
        expect(await balanceOf(userId)).toBe(2);
        expect(await chargesOf(userId)).toHaveLength(0);
      });

      it('a run whose balance dropped after it queued scores the affordable prefix and skips the rest', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 3);
        const queued = await h.matchRuns.start(userId, { postingIds });
        const one = await estimateOf(userId, postingIds.slice(0, 1));
        await setBalance(userId, one);
        const calls =
          h.extractor.extractRequirementsWithUsage.mock.calls.length;

        await h.scheduler.drain();

        const run = await runOf(queued.id);
        expect(
          h.extractor.extractRequirementsWithUsage.mock.calls.length - calls,
        ).toBe(1);
        expect(run).toMatchObject({ status: 'completed', scored: 1 });
        expect(run.skipped).toEqual([
          { postingId: postingIds[1], reason: 'INSUFFICIENT_BALANCE' },
          { postingId: postingIds[2], reason: 'INSUFFICIENT_BALANCE' },
        ]);
        expect(run.estimated_cost_cents?.toNumber()).toBe(one);
        expect(run.charged_at).not.toBeNull();
        expect(await balanceOf(userId)).toBeGreaterThanOrEqual(0);
      });

      it('a run with nothing affordable when it starts fails INSUFFICIENT_BALANCE with no LLM call and cost 0', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 2);
        const queued = await h.matchRuns.start(userId, { postingIds });
        await setBalance(userId, 0);
        const calls =
          h.extractor.extractRequirementsWithUsage.mock.calls.length;
        const judgeCalls = h.judgeModel.invoke.mock.calls.length;

        await h.scheduler.drain();

        expect(h.extractor.extractRequirementsWithUsage.mock.calls.length).toBe(
          calls,
        );
        expect(h.judgeModel.invoke.mock.calls.length).toBe(judgeCalls);
        const dto = await h.matchRuns.get(userId, queued.id);
        expect(dto).toMatchObject({
          status: 'failed',
          error: 'INSUFFICIENT_BALANCE',
          scored: 0,
          charge: { costCents: 0, free: false },
        });
        expect(dto.skipped.map((skip) => skip.reason)).toEqual([
          'INSUFFICIENT_BALANCE',
          'INSUFFICIENT_BALANCE',
        ]);
        expect((await runOf(queued.id)).charged_at).not.toBeNull();
        expect(await chargesOf(userId)).toHaveLength(0);
      });

      it('every terminal paid run ends charged: completed, failed and cancelled', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b, c] = await seedMany(userId, 3);
        const completed = await h.matchRuns.start(userId, { postingIds: [a] });
        await h.scheduler.drain();
        const cancelled = await h.matchRuns.start(userId, { postingIds: [b] });
        h.scheduler.clear();
        expect(await h.matchRuns.cancel(userId, cancelled.id)).toMatchObject({
          status: 'cancelled',
          error: 'CANCELLED',
          charge: { costCents: 0 },
        });
        const failed = await insertMatchRun(userId, {
          status: 'running',
          usage: [EXTRACTION_USAGE],
          leaseExpiresAt: new Date(Date.now() - 1000),
        });
        await h.settlement.recoverExpired(userId);
        await h.matchRuns.start(userId, { postingIds: [c] });
        await h.scheduler.drain();

        const runs = await h.prisma.jobMatchRun.findMany({
          where: { auth0_user_id: userId },
        });
        expect(runs.map((run) => run.status).sort()).toEqual([
          'cancelled',
          'completed',
          'completed',
          'failed',
        ]);
        for (const run of runs) {
          expect(run.charged_at).not.toBeNull();
        }
        expect(runs.find((run) => run.id === completed.id)?.status).toBe(
          'completed',
        );
        expect(
          runs.find((run) => run.id === cancelled.id)?.cost_cents?.toNumber(),
        ).toBe(0);
        expect(
          runs.find((run) => run.id === failed.id)?.cost_cents?.toNumber(),
        ).toBe(costOf([EXTRACTION_USAGE]));
        expect(
          (await chargesOf(userId)).map((charge) => charge.idempotency_key),
        ).not.toContain(matchRunChargeKey(cancelled.id));
      });

      it('answers 409 ESTIMATE_CHANGED when the estimate is above maxCostCents, and queues at it', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 2);
        const estimate = (
          await h.matchRuns.estimate(userId, {
            selection: { kind: 'ids', postingIds },
          })
        ).estimatedCostCents;

        const error: unknown = await h.matchRuns
          .start(userId, {
            selection: { kind: 'ids', postingIds },
            maxCostCents: estimate - 0.0001,
          })
          .catch((e: unknown) => e);
        expect(errorBody(error)).toMatchObject({
          code: 'ESTIMATE_CHANGED',
          details: { estimatedCostCents: estimate },
        });
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(0);

        const queued = await h.matchRuns.start(userId, {
          selection: { kind: 'ids', postingIds },
          maxCostCents: estimate,
        });
        expect(queued.estimatedCostCents).toBe(estimate);
        h.scheduler.clear();
      });
    });

    describe('duplicates', () => {
      it('keeps the pending sets of the active runs disjoint through enqueues, card clicks, claims, finishes and cancels', async () => {
        const userId = await createUser({ balanceCents: 100_000 });
        const postingIds = await seedMany(userId, 12);
        const expectQueueRefusal = (error: unknown) => {
          expect(['NOTHING_TO_SCORE', 'MATCH_QUEUE_FULL']).toContain(
            errorBody(error).code,
          );
        };
        let seed = 7;
        const random = (max: number) => {
          seed = (seed * 1103515245 + 12345) % 2 ** 31;
          return seed % max;
        };
        const pick = () => postingIds[random(postingIds.length)];

        for (let step = 0; step < 60; step++) {
          const op = random(5);
          if (op === 0) {
            const ids = [...new Set([pick(), pick(), pick()])];
            await h.matchRuns
              .start(userId, { postingIds: ids })
              .catch(expectQueueRefusal);
          } else if (op === 1) {
            await h.matchRuns
              .scoreCard(userId, pick())
              .catch(expectQueueRefusal);
          } else if (op === 2) {
            const heads = await h.prisma.jobMatchRun.findMany({
              where: { auth0_user_id: userId, status: 'queued' },
              orderBy: { queue_seq: 'asc' },
            });
            const head = heads[random(Math.max(1, heads.length))];
            if (head) {
              await claim(head.id).catch(() => undefined);
            }
          } else if (op === 3) {
            await h.prisma.jobMatchRun.updateMany({
              where: { auth0_user_id: userId, status: 'running' },
              data: { status: 'completed', finished_at: new Date() },
            });
          } else {
            const queued = await h.prisma.jobMatchRun.findFirst({
              where: { auth0_user_id: userId, status: 'queued' },
            });
            if (queued) {
              await h.matchRuns.cancel(userId, queued.id);
            }
          }
          await expectDisjointPending(userId);
        }
        h.scheduler.clear();
      });

      it('a card click racing the claim of the bulk run holding its posting leaves it in exactly one run', async () => {
        for (let attempt = 0; attempt < 6; attempt++) {
          const userId = await createUser({ balanceCents: 1000 });
          const [p, q] = await seedMany(userId, 2);
          const bulk = await h.matchRuns.start(userId, { postingIds: [p, q] });
          h.scheduler.clear();

          const [card] = await Promise.all([
            h.matchRuns.scoreCard(userId, p),
            attempt % 2 === 0
              ? claim(bulk.id)
              : new Promise((resolve) => setImmediate(resolve)).then(() =>
                  claim(bulk.id),
                ),
          ]);
          h.scheduler.clear();

          const holders = (
            await h.prisma.jobMatchRun.findMany({
              where: { auth0_user_id: userId },
            })
          ).filter(
            (run) => run.status !== 'cancelled' && run.posting_ids.includes(p),
          );
          expect(holders).toHaveLength(1);
          expect(card.run.id).toBe(holders[0].id);
          expect(card.scoring).toBe(
            holders[0].id === bulk.id ? 'scoring' : 'queued',
          );
          await expectDisjointPending(userId);
        }
      });

      it('a card click on a posting being scored creates nothing, and never takes one from a free run', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a] = await seedMany(userId, 1);
        const running = await h.matchRuns.start(userId, { postingIds: [a] });
        h.scheduler.clear();
        await claim(running.id);

        const onRunning = await h.matchRuns.scoreCard(userId, a);

        expect(onRunning).toMatchObject({
          scoring: 'scoring',
          run: { id: running.id, status: 'running' },
        });
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(1);

        const freeUser = await createUser({ freeEligible: true });
        const [f] = await seedMany(freeUser, 1);
        const free = await h.matchRuns.start(freeUser, { postingIds: [f] });
        h.scheduler.clear();
        expect(free.free).toBe(true);

        const onFree = await h.matchRuns.scoreCard(freeUser, f);

        expect(onFree).toMatchObject({
          scoring: 'queued',
          run: { id: free.id, free: true, postingIds: [f], queuePosition: 1 },
        });
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: freeUser },
          }),
        ).toBe(1);
      });

      it('moves a card out of a queued paid bulk run, cancels a run it empties, and collects up to 10 cards per run', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 13);
        const [p] = postingIds;
        const bulk = await h.matchRuns.start(userId, { postingIds: [p] });
        h.scheduler.clear();

        const moved = await h.matchRuns.scoreCard(userId, p);

        expect(moved).toMatchObject({
          scoring: 'queued',
          run: { lane: 'single', postingIds: [p] },
        });
        expect(await h.matchRuns.get(userId, bulk.id)).toMatchObject({
          status: 'cancelled',
          error: 'CANCELLED',
          postingIds: [],
          total: 0,
          charge: { costCents: 0 },
        });

        for (const postingId of postingIds.slice(1)) {
          await h.matchRuns.scoreCard(userId, postingId);
        }
        h.scheduler.clear();
        const cards = await h.prisma.jobMatchRun.findMany({
          where: { auth0_user_id: userId, lane: 'single' },
          orderBy: { queue_seq: 'asc' },
        });
        expect(cards.map((run) => run.total)).toEqual([10, 3]);
        const one = await estimateOf(userId, [p]);
        expect(cards[0].estimated_cost_cents?.toNumber()).toBeCloseTo(
          one * 10,
          2,
        );
        await expectDisjointPending(userId);
      });

      it('moves a card out of a queued paid bulk run that holds the balance, which gives up the posting share of its reservation', async () => {
        const userId = await createUser();
        const postingIds = await seedMany(userId, 3);
        const [p] = postingIds;
        const all = await estimateOf(userId, postingIds);
        const rest = await estimateOf(userId, postingIds.slice(1));
        const one = await estimateOf(userId, [p]);
        // Scoring makes no call per run: the two estimates add up.
        expect(rest + one).toBeCloseTo(all, 4);
        await setBalance(userId, rest + one);
        const bulk = await h.matchRuns.start(userId, {
          postingIds,
          maxCostCents: all,
        });
        h.scheduler.clear();

        const moved = await h.matchRuns.scoreCard(userId, p);
        h.scheduler.clear();

        expect(moved).toMatchObject({
          scoring: 'queued',
          run: { lane: 'single', postingIds: [p] },
        });
        const after = await runOf(bulk.id);
        expect(after).toMatchObject({
          status: 'queued',
          posting_ids: postingIds.slice(1),
          total: 2,
        });
        expect(after.estimated_cost_cents!.toNumber()).toBeCloseTo(rest, 4);
        await expectDisjointPending(userId);
      });

      it('answers 409 MATCH_QUEUE_FULL above 20 active runs', async () => {
        const userId = await createUser({ balanceCents: 100_000 });
        const postingIds = await seedMany(userId, 21);
        for (const postingId of postingIds.slice(0, 20)) {
          await h.matchRuns.start(userId, { postingIds: [postingId] });
        }
        h.scheduler.clear();

        const error: unknown = await h.matchRuns
          .start(userId, { postingIds: [postingIds[20]] })
          .catch((e: unknown) => e);

        expect(errorBody(error)).toMatchObject({
          code: 'MATCH_QUEUE_FULL',
          details: { maxRuns: 20, maxJobs: 500 },
        });
      });
    });

    describe('lanes and leases', () => {
      it('gives queued runs the end of their queue TTL as a lease, so the previous release recovery leaves them alone', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b, c] = await seedMany(userId, 3);
        await h.matchRuns.start(userId, { postingIds: [a] });
        await h.matchRuns.scoreCard(userId, b);
        const [state] = await h.prisma.userJobState.findMany({
          where: { auth0_user_id: userId, posting_id: c },
          select: {
            posting_id: true,
            custom_description: true,
            match_scored_at: true,
            posting: true,
          },
        });
        await h.queue.enqueueAuto(userId, {
          searchRunId: randomUUID(),
          limitAtStartCents: 100,
          readCandidates: candidatesOf(await h.pricing.price([state])),
          selection: { kind: 'auto' },
        });
        h.scheduler.clear();

        const queued = await h.prisma.jobMatchRun.findMany({
          where: { auth0_user_id: userId, status: 'queued' },
        });
        expect(queued.map((run) => run.origin).sort()).toEqual([
          'auto',
          'card',
          'manual',
        ]);
        for (const run of queued) {
          const lease =
            run.lease_expires_at!.getTime() - run.created_at.getTime();
          expect(Math.abs(lease - 2 * HOUR)).toBeLessThan(5000);
        }
        // The previous release fails the active match runs this matches.
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId, ...leaseLapsed(new Date()) },
          }),
        ).toBe(0);
      });

      it('runs one run per lane at a time, the bulk and single lanes at once, each in FIFO order', async () => {
        const previous = process.env.JOBS_MATCH_CONCURRENCY;
        process.env.JOBS_MATCH_CONCURRENCY = '1';
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b, c] = await seedMany(userId, 3);
        const first = await h.matchRuns.start(userId, { postingIds: [a] });
        const second = await h.matchRuns.start(userId, { postingIds: [b] });
        const card = await h.matchRuns.scoreCard(userId, c);
        h.scheduler.clear();
        const extract = h.extractor.extractRequirementsWithUsage;
        const original = extract.getMockImplementation()!;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let started = 0;
        extract.mockImplementation(async () => {
          started += 1;
          await gate;
          return original();
        });

        try {
          // Two pumps race for the bulk lane; the single lane runs beside.
          const pumps = [
            h.queue.pump(userId, 'bulk'),
            h.queue.pump(userId, 'bulk'),
            h.queue.pump(userId, 'single'),
          ];
          await waitFor(() => started === 2);
          const running = await h.prisma.jobMatchRun.findMany({
            where: { auth0_user_id: userId, status: 'running' },
          });
          expect(running.map((run) => run.lane).sort()).toEqual([
            'bulk',
            'single',
          ]);
          expect(running.find((run) => run.lane === 'bulk')?.id).toBe(first.id);
          release();
          await Promise.all(pumps);
          await h.scheduler.drain();
        } finally {
          release();
          extract.mockImplementation(original);
          if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
          else process.env.JOBS_MATCH_CONCURRENCY = previous;
        }

        const [one, two, three] = await Promise.all(
          [first.id, second.id, card.run.id].map(runOf),
        );
        expect([one.status, two.status, three.status]).toEqual([
          'completed',
          'completed',
          'completed',
        ]);
        expect(one.finished_at!.getTime()).toBeLessThanOrEqual(
          two.started_at!.getTime(),
        );
      });

      it('an old instance claiming into a busy lane hits the per-lane index; the run stays queued for the pump', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b] = await seedMany(userId, 2);
        const first = await h.matchRuns.start(userId, { postingIds: [a] });
        const second = await h.matchRuns.start(userId, { postingIds: [b] });
        h.scheduler.clear();
        await claim(first.id);
        const indexes = await h.prisma.$queryRaw<Array<{ indexname: string }>>`
          SELECT indexname FROM pg_indexes
          WHERE schemaname = 'user_content' AND tablename = 'job_match_runs'
        `;
        expect(indexes.map((row) => row.indexname)).not.toContain(
          'job_match_runs_one_active_per_user',
        );

        // The old code's claim: a compare-and-set to running with a lease.
        await expect(claim(second.id)).rejects.toMatchObject({ code: 'P2002' });
        expect((await runOf(second.id)).status).toBe('queued');

        await h.prisma.jobMatchRun.update({
          where: { id: first.id },
          data: { status: 'completed', finished_at: new Date() },
        });
        await h.matchRuns.getActive(userId);
        await h.scheduler.drain();
        expect(await runOf(second.id)).toMatchObject({
          status: 'completed',
          scored: 1,
        });
      });

      it('a dead worker: its run is INTERRUPTED and charged once, queued runs wait, and the next read starts the next run', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b] = await seedMany(userId, 2);
        const dead = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'running',
            posting_ids: [a],
            total: 1,
            usage: [{ ...EXTRACTION_USAGE }],
            estimated_cost_cents: 5,
            started_at: new Date(Date.now() - 120_000),
            lease_expires_at: new Date(Date.now() - 1000),
          },
        });
        const waiting = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            posting_ids: [b],
            total: 1,
            estimated_cost_cents: 5,
            created_at: new Date(Date.now() - HOUR),
          },
        });
        h.scheduler.clear();

        await h.settlement.recoverExpired(userId);
        await h.settlement.recoverExpired(userId);
        expect(await runOf(dead.id)).toMatchObject({
          status: 'failed',
          error: 'INTERRUPTED',
        });
        expect(await runOf(waiting.id)).toMatchObject({ status: 'queued' });
        expect(await chargesOf(userId)).toHaveLength(1);

        await h.matchRuns.getActive(userId);
        await h.scheduler.drain();
        expect(await runOf(waiting.id)).toMatchObject({
          status: 'completed',
          scored: 1,
        });
      });

      it('the sweeper recovers lapsed runs and pumps idle lanes without a read', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a] = await seedMany(userId, 1);
        const waiting = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            posting_ids: [a],
            total: 1,
            estimated_cost_cents: 5,
            created_at: new Date(Date.now() - 60_000),
          },
        });
        h.scheduler.clear();

        expect(await h.sweeper.sweep()).toBeGreaterThanOrEqual(1);
        await h.scheduler.drain();

        expect(await runOf(waiting.id)).toMatchObject({ status: 'completed' });
      });

      it('cancels a run queued for over 2 hours (EXPIRED), never charges it, and gives a free one its free scores back', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const [a, b] = await seedMany(userId, 2);
        const old = new Date(Date.now() - 3 * HOUR);
        const paid = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            posting_ids: [a],
            total: 1,
            estimated_cost_cents: 5,
            created_at: old,
          },
        });
        // The free run took its one free score when it was queued.
        await setFreeScoresUsed(userId, FREE_SCORES - 4);
        const free = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'queued',
            posting_ids: [b],
            total: 1,
            free: true,
            created_at: old,
          },
        });
        const calls =
          h.extractor.extractRequirementsWithUsage.mock.calls.length;

        await h.queue.pump(userId, 'bulk');

        expect(await runOf(paid.id)).toMatchObject({
          status: 'cancelled',
          error: 'EXPIRED',
          scored: 0,
        });
        expect((await runOf(paid.id)).charged_at).not.toBeNull();
        expect(await runOf(free.id)).toMatchObject({
          status: 'cancelled',
          error: 'EXPIRED',
        });
        expect(await h.userState.freeScoresLeft(userId)).toBe(5);
        expect(await chargesOf(userId)).toHaveLength(0);
        expect(h.extractor.extractRequirementsWithUsage.mock.calls.length).toBe(
          calls,
        );
      });

      it('a zombie that loses its lease mid-chunk starts no next chunk and writes nothing more', async () => {
        const previous = process.env.JOBS_MATCH_CONCURRENCY;
        process.env.JOBS_MATCH_CONCURRENCY = '1';
        const userId = await createUser({ balanceCents: 100_000 });
        await seedMany(userId, 60);
        const extract = h.extractor.extractRequirementsWithUsage;
        const original = extract.getMockImplementation()!;
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        let calls = 0;
        extract.mockImplementation(async () => {
          calls += 1;
          if (calls === 2) await gate;
          return original();
        });
        const matchJobs = jest.spyOn(h.matching, 'matchJobs');

        try {
          const queued = await h.matchRuns.start(userId, {
            selection: { kind: 'top', n: 60 },
          });
          h.scheduler.clear();
          const pump = h.queue.pump(userId, 'bulk');
          await waitFor(async () => (await runOf(queued.id)).scored === 1);
          await h.prisma.jobMatchRun.update({
            where: { id: queued.id },
            data: { lease_expires_at: new Date(Date.now() - 1000) },
          });
          await h.settlement.recoverExpired(userId);
          const recovered = await runOf(queued.id);

          release();
          await pump;

          expect(calls).toBe(2);
          expect(matchJobs).toHaveBeenCalledTimes(1);
          const after = await runOf(queued.id);
          expect(after).toMatchObject({
            status: 'failed',
            error: 'INTERRUPTED',
            scored: 1,
          });
          expect(after.updated_at.getTime()).toBe(
            recovered.updated_at.getTime(),
          );
          expect(await chargesOf(userId)).toHaveLength(1);
        } finally {
          release();
          extract.mockImplementation(original);
          matchJobs.mockRestore();
          h.scheduler.clear();
          if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
          else process.env.JOBS_MATCH_CONCURRENCY = previous;
        }
      });

      it('a queued run is never claimable before its free scores and reservation commit', async () => {
        const userId = await createUser({ freeEligible: true });
        const [a] = await seedMany(userId, 1);
        let inserted!: () => void;
        const insertedSignal = new Promise<void>((resolve) => {
          inserted = resolve;
        });
        let commit!: () => void;
        const commitGate = new Promise<void>((resolve) => {
          commit = resolve;
        });
        // The enqueue's transaction pauses right after its insert.
        const held = new Proxy(h.prisma, {
          get(target, property) {
            if (property !== '$transaction') {
              return Reflect.get(target, property) as unknown;
            }
            return (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
              target.$transaction(async (tx) => {
                const result = await fn(tx);
                inserted();
                await commitGate;
                return result;
              });
          },
        });
        const queue = new MatchQueueService(
          h.prisma,
          new JobsUserStateService(held, h.logger),
          h.billing,
          h.pricing,
          h.settlement,
          h.matchWorker,
          h.scheduler as unknown as JobRunScheduler,
          h.logger,
        );

        const enqueue = queue.enqueue(userId, {
          origin: 'manual',
          states: await h.prisma.userJobState.findMany({
            where: { auth0_user_id: userId },
            select: {
              posting_id: true,
              custom_description: true,
              match_scored_at: true,
              posting: true,
            },
          }),
          notFound: [],
          queuedIds: [],
          alreadyQueued: 0,
          selection: { kind: 'ids', postingIds: [a] },
          freeLeft: FREE_SCORES,
        });
        await insertedSignal;

        await h.queue.pump(userId, 'bulk');
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(0);
        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);

        commit();
        const { run } = await enqueue;
        expect(run.free).toBe(true);
        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 1);
        await h.scheduler.drain();
        expect(await runOf(run.id)).toMatchObject({ status: 'completed' });
      });
    });

    describe('the billed-operation lock', () => {
      it('never needs a second connection while it holds the lock (a pool of 2 serves concurrent billed operations)', async () => {
        const small = new PrismaClient({
          adapter: prismaAdapter(DB_URL, {
            max: 2,
            connectionTimeoutMillis: 10_000,
          }),
        }) as unknown as PrismaService;
        const userState = new JobsUserStateService(small, h.logger);
        const billing = new JobsBillingService(
          new BillingService(
            small,
            { get: () => undefined } as unknown as ConfigService,
            h.logger,
          ),
          h.llmProxy,
          h.logger,
        );
        const pricing = new MatchPricingService(
          new JobCacheService(small, h.logger),
          h.matching,
        );
        const queue = new MatchQueueService(
          small,
          userState,
          billing,
          pricing,
          new MatchRunSettlementService(small, billing, userState, h.logger),
          h.matchWorker,
          new TestScheduler() as unknown as JobRunScheduler,
          h.logger,
        );
        try {
          const one = await createUser({ balanceCents: 1000 });
          const other = await createUser({ balanceCents: 1000 });
          const [a, b] = await seedMany(one, 2);
          const [c] = await seedMany(other, 1);
          const started = Date.now();

          const results = await Promise.allSettled([
            queue.scoreCard(one, a),
            queue.scoreCard(one, b),
            queue.scoreCard(other, c),
            queue.enqueue(other, {
              origin: 'manual',
              states: [],
              notFound: [],
              queuedIds: [],
              alreadyQueued: 0,
              selection: { kind: 'ids', postingIds: [] },
              freeLeft: 0,
            }),
          ]);

          expect(results.slice(0, 3).map((result) => result.status)).toEqual([
            'fulfilled',
            'fulfilled',
            'fulfilled',
          ]);
          // The empty enqueue is refused by its own rule, not by the pool.
          expect(
            errorBody((results[3] as PromiseRejectedResult).reason).code,
          ).toBe('NOTHING_TO_SCORE');
          expect(Date.now() - started).toBeLessThan(4000);
          expect(
            await h.prisma.jobMatchRun.count({
              where: { auth0_user_id: { in: [one, other] } },
            }),
          ).toBe(2);
        } finally {
          await small.$disconnect();
        }
      });
    });

    describe('free scores', () => {
      const claimOf = async (userId: string) =>
        (
          await h.prisma.jobsFreeMatchClaim.findUnique({
            where: { auth0_user_id: userId },
          })
        )?.jobs_used ?? 0;

      it('two requests racing for the last free scores never take more than are left: each is free, capped at what is left', async () => {
        const userId = await createUser({
          balanceCents: 1000,
          freeScores: true,
        });
        await setFreeScoresUsed(userId, FREE_SCORES - 3);
        const a = await seedMany(userId, 2);
        const b = await seedMany(userId, 2);

        const runs = await Promise.all([
          h.matchRuns.start(userId, { postingIds: a }),
          h.matchRuns.start(userId, { postingIds: b }),
        ]);

        expect(runs.map((run) => run.free)).toEqual([true, true]);
        expect(runs.map((run) => run.total).sort()).toEqual([1, 2]);
        expect(await claimOf(userId)).toBe(FREE_SCORES);
        expect(await h.userState.freeScoresLeft(userId)).toBe(0);

        await h.scheduler.drain();
        expect(await chargesOf(userId)).toHaveLength(0);
        expect(await claimOf(userId)).toBe(FREE_SCORES);
      });

      it('a request after the last free score is paid; one that expects free gets 409 FREE_MATCH_UNAVAILABLE and takes nothing', async () => {
        const userId = await createUser({
          balanceCents: 1000,
          freeScores: true,
        });
        await setFreeScoresUsed(userId, FREE_SCORES - 1);
        const [a, b, c] = await seedMany(userId, 3);

        const free = await h.matchRuns.start(userId, { postingIds: [a] });
        const paid = await h.matchRuns.start(userId, { postingIds: [b] });
        const refused = await h.matchRuns
          .start(userId, { postingIds: [c], expectFree: true })
          .catch((error: unknown) => error);

        expect(free).toMatchObject({ free: true, total: 1 });
        expect(paid).toMatchObject({ free: false, total: 1 });
        expect(errorBody(refused).code).toBe('FREE_MATCH_UNAVAILABLE');
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(2);
        expect(await claimOf(userId)).toBe(FREE_SCORES);
        await h.scheduler.drain();
      });

      it('the bounded take holds without the lock too: concurrent takes past the free scores left take nothing', async () => {
        const userId = await createUser({ freeScores: true });
        const take = (count: number) =>
          h.prisma.$transaction((tx) =>
            h.userState.takeFreeScoresTx(tx, userId, count),
          );

        // No claim row yet: the first take inserts it.
        expect(await take(FREE_SCORES + 1)).toBe(false);
        expect(await take(FREE_SCORES - 3)).toBe(true);
        expect((await Promise.all([take(2), take(2)])).sort()).toEqual([
          false,
          true,
        ]);
        expect(await claimOf(userId)).toBe(FREE_SCORES - 1);
        expect(await take(1)).toBe(true);
        expect(await take(1)).toBe(false);
        expect(await claimOf(userId)).toBe(FREE_SCORES);
      });

      it('the estimate says how many free scores are left and caps the selection at them, at no cost', async () => {
        const userId = await createUser({ balanceCents: 0, freeScores: true });
        await setFreeScoresUsed(userId, FREE_SCORES - 2);
        const postingIds = await seedMany(userId, 3);

        const estimate = await h.matchRuns.estimate(userId, { postingIds });

        expect(estimate).toMatchObject({
          free: true,
          freeScoresLeft: 2,
          freeMatchUsed: false,
          cap: 2,
          capped: true,
          selectedJobs: 2,
          estimatedCostCents: 0,
          sufficientBalance: true,
        });
        // An estimate takes nothing.
        expect(await h.userState.freeScoresLeft(userId)).toBe(2);
      });

      it('a card Score takes one free score while some are left, then the next card is paid in a run of its own', async () => {
        const userId = await createUser({
          balanceCents: 1000,
          freeScores: true,
        });
        await setFreeScoresUsed(userId, FREE_SCORES - 1);
        const [a, b] = await seedMany(userId, 2);

        const first = await h.matchRuns.scoreCard(userId, a);
        const second = await h.matchRuns.scoreCard(userId, b);

        expect(first.run).toMatchObject({ free: true, total: 1 });
        expect(second.run).toMatchObject({ free: false, total: 1 });
        expect(second.run.id).not.toBe(first.run.id);
        expect(await claimOf(userId)).toBe(FREE_SCORES);
        await h.scheduler.drain();
        expect((await runOf(first.run.id)).cost_cents?.toNumber()).toBe(0);
      });

      it('422 PROFILE_EMPTY for an estimate, a run and a card Score against a profile with no filled section, taking nothing', async () => {
        const userId = await createUser({
          balanceCents: 1000,
          profile: false,
          freeScores: true,
        });
        const [postingId] = await seedMany(userId, 1);

        const refusals = await Promise.all([
          h.matchRuns
            .estimate(userId, { postingIds: [postingId] })
            .catch((error: unknown) => error),
          h.matchRuns
            .start(userId, { postingIds: [postingId] })
            .catch((error: unknown) => error),
          h.matchRuns
            .scoreCard(userId, postingId)
            .catch((error: unknown) => error),
        ]);

        for (const refusal of refusals) {
          expect(errorBody(refusal).code).toBe('PROFILE_EMPTY');
          expect((refusal as HttpException).getStatus()).toBe(422);
        }
        expect(
          await h.prisma.jobMatchRun.count({
            where: { auth0_user_id: userId },
          }),
        ).toBe(0);
        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);
      });

      it('an interrupted free run keeps the free scores of the jobs it scored and gives the rest back, once', async () => {
        const userId = await createUser({ freeScores: true });
        await setFreeScoresUsed(userId, 3);
        const postingIds = await seedMany(userId, 3);
        const run = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'running',
            posting_ids: postingIds,
            total: 3,
            scored: 1,
            free: true,
            lease_expires_at: new Date(Date.now() - 1000),
          },
        });

        await h.settlement.recoverExpired(userId);
        await h.settlement.recoverExpired(userId);

        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 1);
        expect(await h.settlement.settleFree(run.id)).toBe(0);
        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 1);
        expect((await h.matchRuns.get(userId, run.id)).charge).toMatchObject({
          free: true,
          costCents: 0,
          freeScoresUsed: 1,
        });
      });

      it('status reports the free scores left of 25, available only with a filled profile section', async () => {
        const status = new JobsStatusService(
          h.prisma,
          h.userState,
          h.jobSearch,
        );
        const fresh = await createUser({ freeScores: true });
        const empty = await createUser({ profile: false, freeScores: true });

        expect(await status.getStatus(fresh)).toMatchObject({
          freeScoresLeft: FREE_SCORES,
          freeScoresTotal: FREE_SCORES,
          freeMatchAvailable: true,
          freeMatchUsed: false,
          profileSectionsFilled: 1,
          profileSectionsRequired: 1,
        });
        expect(await status.getStatus(empty)).toMatchObject({
          freeScoresLeft: FREE_SCORES,
          freeMatchAvailable: false,
          profileSectionsFilled: 0,
        });

        await setFreeScoresUsed(fresh, FREE_SCORES - 4);
        expect(await status.getStatus(fresh)).toMatchObject({
          freeScoresLeft: 4,
          freeMatchAvailable: true,
          freeMatchUsed: false,
        });
        await setFreeScoresUsed(fresh, FREE_SCORES);
        expect(await status.getStatus(fresh)).toMatchObject({
          freeScoresLeft: 0,
          freeMatchAvailable: false,
          freeMatchUsed: true,
        });
      });

      it('a claim row written without a count (the previous revision, during a deploy) reads as every free score used', async () => {
        const column = await h.prisma.$queryRaw<
          Array<{ is_nullable: string; column_default: string | null }>
        >`
          SELECT is_nullable, column_default
          FROM information_schema.columns
          WHERE table_schema = 'user_content'
            AND table_name = 'jobs_free_match_claims'
            AND column_name = 'jobs_used'
        `;
        expect(column).toEqual([{ is_nullable: 'NO', column_default: '25' }]);

        const userId = await createUser({ freeScores: true });
        // The insert of the previous revision's free match claim.
        await h.prisma.$executeRaw`
          INSERT INTO "user_content"."jobs_free_match_claims"
            (auth0_user_id, claimed_at)
          VALUES (${userId}, CURRENT_TIMESTAMP)
        `;

        expect(await claimOf(userId)).toBe(FREE_SCORES);
        expect(await h.userState.freeScoresLeft(userId)).toBe(0);
        const status = new JobsStatusService(
          h.prisma,
          h.userState,
          h.jobSearch,
        );
        expect(await status.getStatus(userId)).toMatchObject({
          freeScoresLeft: 0,
          freeMatchAvailable: false,
          freeMatchUsed: true,
        });
      });

      it('the jobs_free_scores migration marks every ended free run settled, and only those', async () => {
        const userId = await createUser();
        const [a, b, c, d] = await seedMany(userId, 4);
        const finished = new Date(Date.now() - 3 * HOUR);
        const run = (data: Partial<Prisma.JobMatchRunUncheckedCreateInput>) =>
          h.prisma.jobMatchRun.create({
            data: {
              auth0_user_id: userId,
              status: 'completed',
              posting_ids: [],
              total: 1,
              ...data,
            },
          });
        // Free match runs of the previous revision: never settled.
        const ended = await run({
          free: true,
          posting_ids: [a],
          finished_at: finished,
        });
        const undated = await run({
          free: true,
          status: 'cancelled',
          posting_ids: [b],
        });
        const queued = await run({
          free: true,
          status: 'queued',
          posting_ids: [c],
        });
        const unpaid = await run({ posting_ids: [d], finished_at: finished });
        const sql = readFileSync(
          join(
            __dirname,
            '../../../../prisma/migrations/20261025100000_jobs_free_scores/migration.sql',
          ),
          'utf8',
        );
        // The column is in place: only the runs update runs again, rolled
        // back so no other row of this database changes.
        const update = sql.slice(sql.indexOf('UPDATE'));
        expect(update).toContain('"job_match_runs"');
        const rollback = new Error('rollback');

        let after: Array<{
          id: string;
          charged_at: Date | null;
          cost_cents: Prisma.Decimal | null;
        }> = [];
        await expect(
          h.prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(update);
            after = await tx.jobMatchRun.findMany({
              where: { auth0_user_id: userId },
              select: { id: true, charged_at: true, cost_cents: true },
            });
            throw rollback;
          }),
        ).rejects.toBe(rollback);

        const byId = new Map(after.map((row) => [row.id, row]));
        expect(byId.get(ended.id)?.charged_at).toEqual(finished);
        expect(byId.get(ended.id)?.cost_cents?.toNumber()).toBe(0);
        expect(byId.get(undated.id)?.charged_at).not.toBeNull();
        expect(byId.get(undated.id)?.cost_cents?.toNumber()).toBe(0);
        expect(byId.get(queued.id)?.charged_at).toBeNull();
        expect(byId.get(unpaid.id)).toMatchObject({
          charged_at: null,
          cost_cents: null,
        });
      });

      it('the recovery settles a free run that ended without its settlement, giving its unused free scores back once', async () => {
        const userId = await createUser({ freeScores: true });
        await setFreeScoresUsed(userId, 3);
        const postingIds = await seedMany(userId, 3);
        // Its worker died between the terminal compare-and-set and the
        // settlement (or the settlement failed).
        const run = await h.prisma.jobMatchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'completed',
            posting_ids: postingIds,
            total: 3,
            scored: 1,
            free: true,
            finished_at: new Date(),
          },
        });

        await Promise.all([
          h.settlement.recoverExpired(userId),
          h.settlement.recoverExpired(userId),
        ]);
        await h.matchRuns.get(userId, run.id);

        expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 1);
        const settled = await runOf(run.id);
        expect(settled.charged_at).not.toBeNull();
        expect(settled.cost_cents?.toNumber()).toBe(0);
        expect(await chargesOf(userId)).toHaveLength(0);
      });

      it('a second auto-score call for a search run (a zombie worker) gets its free auto run back, with no paid run after it', async () => {
        const userId = await createUser({
          balanceCents: 1000,
          freeScores: true,
        });
        await setFreeScoresUsed(userId, FREE_SCORES - 2);
        const postingIds = await seedMany(userId, 4);
        const search = await h.prisma.jobSearchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'completed',
            queries: ['zombie'],
          },
        });
        const states = await h.prisma.userJobState.findMany({
          where: { auth0_user_id: userId, posting_id: { in: postingIds } },
          select: { posting_id: true, custom_description: true, posting: true },
        });
        const byId = new Map(states.map((row) => [row.posting_id, row]));
        const jobs = await h.pricing.price(
          postingIds.map((id) => byId.get(id)!),
        );
        const input = (): AutoEnqueueInput => ({
          searchRunId: search.id,
          limitAtStartCents: 500,
          readCandidates: candidatesOf(jobs),
          selection: { kind: 'auto', searchRunId: search.id, filters: {} },
        });

        const first = await h.queue.enqueueAuto(userId, input());
        expect(first.run).toMatchObject({ free: true, total: 2 });
        expect(await h.userState.freeScoresLeft(userId)).toBe(0);

        const second = await h.queue.enqueueAuto(userId, input());

        expect(second.run?.id).toBe(first.run?.id);
        expect(second).toMatchObject({ queued: 2, candidates: 2 });
        expect(
          await h.prisma.jobMatchRun.count({
            where: { search_run_id: search.id },
          }),
        ).toBe(1);
        h.scheduler.clear();
      });
    });

    describe('selections', () => {
      it('a filters selection is the unscored feed rows of the same filters and view, by relevance, ignoring matchTiers', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 8);
        // Scored, hidden and on-site rows fall out.
        await h.prisma.userJobState.updateMany({
          where: { auth0_user_id: userId, posting_id: postingIds[1] },
          data: {
            match_scored_at: new Date(),
            match_score: { overall: 70 },
            match_overall: 70,
            match_tier: 'moderate',
          },
        });
        await h.prisma.userJobState.updateMany({
          where: { auth0_user_id: userId, posting_id: postingIds[2] },
          data: { hidden_at: new Date() },
        });
        await h.prisma.jobPosting.updateMany({
          where: { id: { in: postingIds.slice(0, 6) } },
          data: { is_remote: true },
        });
        const filters = { remote: true };

        const feed = await h.feed.getFeed(userId, {
          ...filters,
          view: 'all',
          sort: 'relevance',
          limit: 50,
        });
        const unscored = feed.items
          .filter((item) => item.match === null)
          .map((item) => item.postingId);
        const resolved = await h.selections.resolve(
          userId,
          { kind: 'filters', filters, view: 'all' },
          { pending: new Set(), freeLeft: 0 },
        );
        const withTiers = await h.selections.resolve(
          userId,
          {
            kind: 'filters',
            filters: { ...filters, matchTiers: ['strong'] },
            view: 'all',
          },
          { pending: new Set(), freeLeft: 0 },
        );

        expect(unscored).toEqual([
          postingIds[0],
          postingIds[3],
          postingIds[4],
          postingIds[5],
        ]);
        expect(resolved.states.map((state) => state.posting_id)).toEqual(
          unscored,
        );
        expect(withTiers.states.map((state) => state.posting_id)).toEqual(
          unscored,
        );
        expect(resolved).toMatchObject({ matchingJobs: 4, capped: false });

        const top = await h.matchRuns.estimate(userId, {
          selection: { kind: 'top', n: 2, filters, view: 'all' },
        });
        expect(top).toMatchObject({
          selectionKind: 'top',
          selectedJobs: 2,
          matchingJobs: 4,
          capped: true,
          cap: 200,
        });
      });

      it('caps a filters selection at 200 jobs, and at 25 when free', async () => {
        const userId = await createUser({ balanceCents: 100_000 });
        await seedMany(userId, 205);

        const paid = await h.matchRuns.estimate(userId, {
          selection: { kind: 'filters', filters: {}, view: 'all' },
        });
        expect(paid).toMatchObject({
          selectedJobs: 200,
          matchingJobs: 205,
          cap: 200,
          maxJobs: 200,
          capped: true,
          free: false,
        });

        const freeUser = await createUser({ freeEligible: true });
        await seedMany(freeUser, 30);
        const free = await h.matchRuns.estimate(freeUser, {
          selection: { kind: 'top', n: 200 },
        });
        expect(free).toMatchObject({
          free: true,
          selectedJobs: 25,
          cap: 25,
          capped: true,
          estimatedCostCents: 0,
        });
      });

      it('leaves postings already queued out of a selection and counts them', async () => {
        const userId = await createUser({ balanceCents: 1000 });
        const postingIds = await seedMany(userId, 5);
        const first = await h.matchRuns.start(userId, {
          selection: { kind: 'top', n: 2 },
        });
        h.scheduler.clear();
        expect(first.postingIds).toEqual(postingIds.slice(0, 2));

        const estimate = await h.matchRuns.estimate(userId, {
          selection: { kind: 'filters', filters: {}, view: 'all' },
        });
        expect(estimate).toMatchObject({
          matchingJobs: 5,
          alreadyQueuedJobs: 2,
          selectedJobs: 3,
          queueAhead: { runs: 1, jobs: 2 },
        });
        expect(estimate.reservedCents).toBe(first.estimatedCostCents);

        const second = await h.matchRuns.start(userId, {
          selection: { kind: 'filters', filters: {}, view: 'all' },
        });
        expect(second.postingIds).toEqual(postingIds.slice(2));
        expect(second.queuePosition).toBe(2);
        const nothing: unknown = await h.matchRuns
          .start(userId, { selection: { kind: 'top', n: 10 } })
          .catch((e: unknown) => e);
        expect(errorBody(nothing)).toMatchObject({
          code: 'NOTHING_TO_SCORE',
          details: { alreadyQueued: 5 },
        });
        h.scheduler.clear();
      });

      describe('stacks', () => {
        /** `count` postings of `company` in the user's feed, in relevance order. */
        async function seedCompany(
          userId: string,
          company: (index: number) => string,
          count: number,
        ): Promise<string[]> {
          const tag = randomUUID().slice(0, 8);
          const rows = await h.postings.upsertListings(
            Array.from({ length: count }, (_, index) => ({
              id: `stack-${tag}-${index}`,
              source: SOURCE,
              title: `Engineer ${tag} ${index}`,
              company: company(index),
              description: `${LONG_TEXT} (${tag} ${index})`,
              url: '',
              location: 'Berlin',
              postedDate: new Date(Date.now() - 24 * HOUR),
            })),
          );
          await h.prisma.userJobState.createMany({
            data: rows.map((row, rank) => ({
              auth0_user_id: userId,
              posting_id: row.id,
              relevance_rank: rank,
            })),
          });
          return rows.map((row) => row.id);
        }

        /** Stores a score on the user's row of the posting. */
        const markScored = (userId: string, postingId: string) =>
          h.prisma.userJobState.updateMany({
            where: { auth0_user_id: userId, posting_id: postingId },
            data: {
              match_scored_at: new Date(),
              match_score: { overall: 70 },
              match_overall: 70,
              match_tier: 'moderate',
            },
          });

        const stacksOf = (
          stackKeys: string[],
          filters: JobSearchFiltersDto = {},
        ) => ({
          kind: 'stacks' as const,
          stackKeys,
          filters,
          view: 'all' as const,
          sort: 'found' as const,
        });

        it("the user's example: of a company's 15 postings, 4 in the feed and 2 passing the filters set afterwards, it scores only the unscored of the 2", async () => {
          const userId = await createUser({ balanceCents: 1000 });
          const other = await createUser();
          const tag = randomUUID().slice(0, 8);
          const company = `Example ${tag}`;
          // 15 postings of the company, 7 of them remote: 2 of the 4 the
          // user's searches found, and 5 only in another user's feed.
          const postings = await h.postings.upsertListings(
            Array.from({ length: 15 }, (_, index) => ({
              id: `example-${tag}-${index}`,
              source: SOURCE,
              title: `Engineer ${index}`,
              company: index % 2 === 0 ? company : `${company}, Inc.`,
              description: `${LONG_TEXT} (${tag} ${index})`,
              url: '',
              location: 'Berlin',
              isRemote: index < 2 || index >= 10,
              postedDate: new Date(Date.now() - 24 * HOUR),
            })),
          );
          const ids = postings.map((posting) => posting.id);
          await h.prisma.userJobState.createMany({
            data: [
              ...ids.slice(0, 4).map((postingId, rank) => ({
                auth0_user_id: userId,
                posting_id: postingId,
                relevance_rank: rank,
              })),
              ...ids.slice(4).map((postingId, rank) => ({
                auth0_user_id: other,
                posting_id: postingId,
                relevance_rank: rank,
              })),
            ],
          });
          const key = `example ${tag}`;
          const filters = { remote: true };

          const whole = await h.feed.getFeed(userId, { stack: true });
          const filtered = await h.feed.getFeed(userId, {
            ...filters,
            stack: true,
          });
          expect(whole.stacks).toEqual([
            { key, company, total: 4, postingIds: ids.slice(0, 4) },
          ]);
          expect(filtered.stacks).toEqual([
            { key, company, total: 2, postingIds: ids.slice(0, 2) },
          ]);

          const selection = stacksOf([key], filters);
          const both = await h.selections.resolve(userId, selection, {
            pending: new Set(),
            freeLeft: 0,
          });
          expect(both.states.map((state) => state.posting_id)).toEqual(
            ids.slice(0, 2),
          );
          expect(
            await h.matchRuns.estimate(userId, { selection }),
          ).toMatchObject({
            selectionKind: 'stacks',
            matchingJobs: 2,
            selectedJobs: 2,
            capped: false,
          });

          await markScored(userId, ids[0]);
          const one = await h.selections.resolve(userId, selection, {
            pending: new Set(),
            freeLeft: 0,
          });
          expect(one.states.map((state) => state.posting_id)).toEqual([ids[1]]);

          await markScored(userId, ids[1]);
          expect(
            await h.matchRuns.estimate(userId, { selection }),
          ).toMatchObject({ matchingJobs: 0, selectedJobs: 0 });
          const nothing: unknown = await h.matchRuns
            .start(userId, { selection })
            .catch((e: unknown) => e);
          expect(errorBody(nothing)).toMatchObject({
            code: 'NOTHING_TO_SCORE',
          });
        });

        it('takes every job of the listed stacks under the filters, by key then sort, leaving scored, queued, hidden and too-short ones out', async () => {
          const userId = await createUser({ balanceCents: 1000 });
          const other = await createUser();
          const acme = await seedCompany(userId, () => `Acme ${userId}`, 8);
          const unknown = await seedCompany(userId, () => 'Unknown Company', 2);
          const beta = await seedCompany(
            userId,
            (index) => (index === 0 ? `Beta ${userId} S.A.` : `beta ${userId}`),
            2,
          );
          // A job of the same company only in another user's feed.
          const [elsewhere] = await seedCompany(
            other,
            () => `Acme ${userId}`,
            1,
          );
          await markScored(userId, acme[1]);
          await h.matchRuns.start(userId, {
            selection: { kind: 'ids', postingIds: [acme[2]] },
          });
          h.scheduler.clear();
          await h.prisma.jobPosting.update({
            where: { id: acme[3] },
            data: { description: 'Too short.' },
          });
          await h.prisma.userJobState.updateMany({
            where: { auth0_user_id: userId, posting_id: acme[4] },
            data: { hidden_at: new Date() },
          });

          const feed = await h.feed.getFeed(userId, {
            stack: true,
            sort: 'found',
          });
          // Found later first: Beta, the two placeholders apart, then Acme.
          const [betaKey, , unknownLast, acmeKey] = (feed.stacks ?? []).map(
            (stack) => stack.key,
          );
          expect(unknownLast).toBe(`posting:${unknown[1]}`);
          // The feed holds 5 Acme jobs; the selection reaches the others.
          expect(
            feed.stacks?.find((stack) => stack.key === acmeKey),
          ).toMatchObject({
            total: 7,
            postingIds: [acme[0], acme[1], acme[2], acme[3], acme[5]],
          });

          const selection = stacksOf([acmeKey, unknownLast, betaKey]);
          const estimate = await h.matchRuns.estimate(userId, { selection });
          expect(estimate).toMatchObject({
            selectionKind: 'stacks',
            // Acme 0, 2, 3, 5, 6, 7, the second placeholder and Beta.
            matchingJobs: 9,
            alreadyQueuedJobs: 1,
            unscorableJobs: 1,
            selectedJobs: 7,
            cap: 200,
            capped: false,
          });

          const run = await h.matchRuns.start(userId, { selection });
          h.scheduler.clear();
          expect(run.postingIds).toEqual([
            acme[0],
            acme[5],
            acme[6],
            acme[7],
            unknown[1],
            beta[0],
            beta[1],
          ]);
          expect(run.postingIds).not.toContain(elsewhere);
          const stored = await h.prisma.jobMatchRun.findUniqueOrThrow({
            where: { id: run.id },
          });
          expect(stored.selection).toEqual({
            kind: 'stacks',
            stackKeys: [acmeKey, unknownLast, betaKey],
            view: 'all',
            sort: 'found',
            filters: {},
          });
        });

        it('caps a stacks selection at 200 jobs, and at 25 when free', async () => {
          const userId = await createUser({ balanceCents: 100_000 });
          await seedMany(userId, 205);
          const [key] = (
            (await h.feed.getFeed(userId, { stack: true })).stacks ?? []
          ).map((stack) => stack.key);

          expect(
            await h.matchRuns.estimate(userId, { selection: stacksOf([key]) }),
          ).toMatchObject({
            selectedJobs: 200,
            matchingJobs: 205,
            cap: 200,
            maxJobs: 200,
            capped: true,
            free: false,
          });

          const freeUser = await createUser({ freeEligible: true });
          await seedMany(freeUser, 30);
          const [freeKey] = (
            (await h.feed.getFeed(freeUser, { stack: true })).stacks ?? []
          ).map((stack) => stack.key);
          expect(
            await h.matchRuns.estimate(freeUser, {
              selection: stacksOf([freeKey]),
            }),
          ).toMatchObject({
            free: true,
            selectedJobs: 25,
            cap: 25,
            capped: true,
            estimatedCostCents: 0,
          });
        });
      });
    });
  });

  describe('auto-score', () => {
    const settings = () =>
      new ScoreSettingsService(h.prisma, h.userState, h.settlement);

    /** A user with a filled profile who already used every free score. */
    async function scorer(balanceCents = 1000): Promise<string> {
      const userId = await createUser({ balanceCents, freeEligible: true });
      await setFreeScoresUsed(userId, FREE_SCORES);
      return userId;
    }

    const queries = (tag: string, count: number) =>
      Array.from({ length: count }, (_, index) => `${tag} ${index}`);

    const autoRunOf = (searchRunId: string) =>
      h.prisma.jobMatchRun.findFirst({
        where: { search_run_id: searchRunId, free: false },
      });

    const runOfId = (id: string) =>
      h.prisma.jobMatchRun.findUniqueOrThrow({ where: { id } });

    it('queues the new jobs passing the run filters within min(snapshot, current) limit, best first, the counts adding up', async () => {
      const userId = await scorer();
      const tag = `auto ${randomUUID().slice(0, 8)}`;
      await setDraft(userId, queries(tag, 4));
      const queued = await h.searchRuns.start(userId, {});
      expect(queued.autoScore).toMatchObject({
        status: 'requested',
        limitCents: 100,
      });
      // Lowered after the search started: the lower limit applies.
      await h.prisma.jobsUserSettings.update({
        where: { auth0_user_id: userId },
        data: { auto_score_limit_cents: 10 },
      });
      await h.scheduler.take()();

      const run = await h.searchRuns.get(userId, queued.id);
      const outcome = run.autoScore!;
      expect(outcome).toMatchObject({
        status: 'queued',
        skipReason: null,
        limitCents: 10,
        candidates: 12,
        inOtherRuns: 0,
        unscorable: 0,
        stoppedBy: 'cost_limit',
        requiredCents: null,
      });
      expect(outcome.queued).toBeGreaterThan(0);
      expect(outcome.leftUnscored).toBeGreaterThan(0);
      expect(outcome.inOtherRuns + outcome.queued + outcome.leftUnscored).toBe(
        outcome.candidates,
      );
      expect(outcome.estimatedCostCents).toBeLessThanOrEqual(10);
      expect(outcome.estimatedCostCents).toBeLessThanOrEqual(
        outcome.availableCents!,
      );
      expect(outcome.remainingSelection).toEqual({
        kind: 'top',
        n: outcome.leftUnscored,
        filters: {},
        view: 'all',
      });
      const autoRun = (await autoRunOf(queued.id))!;
      expect(autoRun).toMatchObject({
        id: outcome.matchRunId,
        status: 'queued',
        origin: 'auto',
        lane: 'bulk',
        free: false,
        total: outcome.queued,
      });
      expect(autoRun.estimated_cost_cents?.toNumber()).toBe(
        outcome.estimatedCostCents,
      );
      // Every queued job ranks before every job left unscored.
      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, last_run_id: queued.id },
      });
      const queuedIds = new Set(autoRun.posting_ids);
      const ranks = (keep: boolean) =>
        states
          .filter((state) => queuedIds.has(state.posting_id) === keep)
          .map((state) => state.relevance_rank!);
      expect(Math.max(...ranks(true))).toBeLessThan(Math.min(...ranks(false)));

      await h.scheduler.drain();
      const done = await h.searchRuns.get(userId, queued.id);
      expect(done.autoScore?.run).toMatchObject({
        status: 'completed',
        scored: outcome.queued,
        skipped: 0,
      });
      expect(done.autoScore?.run?.costCents).toBeGreaterThan(0);
      expect(
        (await chargesOf(userId)).map((charge) => charge.idempotency_key),
      ).toEqual([matchRunChargeKey(autoRun.id)]);
    });

    /**
     * `descriptions.length` unscored postings found by one search run (seeded
     * with its id; the run row is not needed), in relevance order, and that
     * run as auto-score reads it.
     */
    async function foundByRun(
      userId: string,
      descriptions: string[],
    ): Promise<{ run: JobSearchRun; postingIds: string[] }> {
      const tag = randomUUID().slice(0, 8);
      const rows = await h.postings.upsertListings(
        descriptions.map((description, index) => ({
          id: `found-${tag}-${index}`,
          source: SOURCE,
          title: `Engineer ${tag} ${index}`,
          company: `Company ${tag}`,
          description,
          url: '',
          location: 'Berlin',
          postedDate: new Date(Date.now() - 24 * 60 * 60 * 1000),
        })),
      );
      const run = {
        id: randomUUID(),
        auth0_user_id: userId,
        filters: {},
        auto_score_limit_cents: 500,
      } as unknown as JobSearchRun;
      const foundAt = new Date();
      await h.prisma.userJobState.createMany({
        data: rows.map((row, rank) => ({
          auth0_user_id: userId,
          posting_id: row.id,
          relevance_rank: rank,
          last_run_id: run.id,
          last_found_at: foundAt,
        })),
      });
      return { run, postingIds: rows.map((row) => row.id) };
    }

    const scorable = (count: number) =>
      Array.from({ length: count }, (_, index) => `${LONG_TEXT} (${index})`);

    /** The estimate of a run over the first `count` of `postingIds`. */
    async function estimateOfFirst(
      userId: string,
      postingIds: string[],
      count: number,
    ): Promise<number> {
      const states = await h.prisma.userJobState.findMany({
        where: {
          auth0_user_id: userId,
          posting_id: { in: postingIds.slice(0, count) },
        },
        orderBy: { relevance_rank: 'asc' },
        select: { posting_id: true, custom_description: true, posting: true },
      });
      return h.billing.estimateRunCostCents(await h.pricing.price(states), {
        profileChars: await h.pricing.profileChars(userId),
      });
    }

    /** The counts of `outcome` add up, and what stopped it is said. */
    function expectAddsUp(outcome: StoredAutoScoreOutcome): void {
      expect(outcome.inOtherRuns + outcome.queued + outcome.leftUnscored).toBe(
        outcome.candidates,
      );
      expect(outcome.leftUnscored > 0).toBe(outcome.stoppedBy !== null);
      expect(outcome.remainingSelection?.n ?? 0).toBe(
        Math.min(outcome.leftUnscored, 200),
      );
    }

    it('offers the rest as a selection that resolves to exactly the jobs left, never rows of older searches', async () => {
      const userId = await scorer(10_000);
      const older = await seedFeed(userId, 3);
      await h.prisma.userJobState.updateMany({
        where: { auth0_user_id: userId, posting_id: { in: older } },
        data: { last_found_at: new Date(Date.now() - 60 * 60 * 1000) },
      });
      await setDraft(userId, queries(`rest ${randomUUID().slice(0, 8)}`, 6));
      await settings().put(userId, { limitCents: 10 });
      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.take()();
      h.scheduler.clear();

      const outcome = (await h.searchRuns.get(userId, queued.id)).autoScore!;
      expect(outcome.leftUnscored).toBeGreaterThan(0);
      expectAddsUp(outcome);
      const autoRun = (await autoRunOf(queued.id))!;
      const leftovers = (
        await h.prisma.userJobState.findMany({
          where: {
            auth0_user_id: userId,
            last_run_id: queued.id,
            posting_id: { notIn: autoRun.posting_ids },
          },
          orderBy: { relevance_rank: 'asc' },
        })
      ).map((state) => state.posting_id);
      const resolved = await h.selections.resolve(
        userId,
        outcome.remainingSelection!,
        { pending: new Set(autoRun.posting_ids), freeLeft: 0 },
      );
      expect(resolved.states.map((state) => state.posting_id)).toEqual(
        leftovers,
      );
    });

    it('counts the candidates under the lock, so jobs scored meanwhile are counted nowhere and the counts add up', async () => {
      const userId = await scorer(10_000);
      await setDraft(userId, queries(`race ${randomUUID().slice(0, 8)}`, 10));
      const queued = await h.searchRuns.start(userId, {});
      const spy = jest
        .spyOn(h.queue, 'enqueueAuto')
        .mockImplementationOnce(async (user, input) => {
          // Another run scores 3 of the candidates as auto-score starts.
          const scoredMeanwhile = await h.prisma.userJobState.findMany({
            where: { auth0_user_id: user, last_run_id: queued.id },
            orderBy: { relevance_rank: 'asc' },
            take: 3,
            select: { posting_id: true },
          });
          await h.prisma.userJobState.updateMany({
            where: {
              auth0_user_id: user,
              posting_id: {
                in: scoredMeanwhile.map((row) => row.posting_id),
              },
            },
            data: { match_scored_at: new Date(), match_overall: 70 },
          });
          spy.mockRestore();
          return h.queue.enqueueAuto(user, input);
        });
      try {
        await h.scheduler.take()();
      } finally {
        spy.mockRestore();
      }
      h.scheduler.clear();

      const outcome = (await h.searchRuns.get(userId, queued.id)).autoScore!;
      expect(outcome).toMatchObject({ candidates: 27, inOtherRuns: 0 });
      expect(outcome.queued + outcome.leftUnscored).toBe(27);
    });

    it('counts every unscorable row, past the first 210 too, so nothing is left with nothing said', async () => {
      const userId = await scorer(10_000);
      const { run } = await foundByRun(userId, [
        ...scorable(5),
        ...Array<string>(205).fill('Too short.'),
        ...scorable(5),
      ]);
      await settings().put(userId, { limitCents: 500 });

      const outcome = await h.autoScore.enqueueFor(run);
      h.scheduler.clear();

      expect(outcome).toMatchObject({
        status: 'queued',
        candidates: 10,
        unscorable: 205,
        queued: 10,
        leftUnscored: 0,
        stoppedBy: null,
        remainingSelection: null,
      });
    });

    it('stops at the balance with stoppedBy balance', async () => {
      const userId = await scorer();
      const { run, postingIds } = await foundByRun(userId, scorable(6));
      const three = await estimateOfFirst(userId, postingIds, 3);
      await h.prisma.appUser.update({
        where: { auth0_user_id: userId },
        data: { balance_usd_cents: three, purchased_balance_usd_cents: three },
      });

      const outcome = await h.autoScore.enqueueFor(run);
      h.scheduler.clear();

      expect(outcome).toMatchObject({
        status: 'queued',
        candidates: 6,
        queued: 3,
        leftUnscored: 3,
        stoppedBy: 'balance',
      });
      expectAddsUp(outcome);
    });

    it('stops at 200 jobs with stoppedBy job_cap when the next one still fits', async () => {
      const userId = await scorer(100_000);
      const { run, postingIds } = await foundByRun(userId, scorable(205));
      await settings().put(userId, { limitCents: 500 });
      expect(
        await estimateOfFirst(userId, postingIds, 201),
      ).toBeLessThanOrEqual(500);

      const outcome = await h.autoScore.enqueueFor(run);
      h.scheduler.clear();

      expect(outcome).toMatchObject({
        status: 'queued',
        candidates: 205,
        queued: 200,
        leftUnscored: 5,
        stoppedBy: 'job_cap',
      });
      expectAddsUp(outcome);
    });

    it('stops at the room left under the 500 pending postings with stoppedBy queue_cap', async () => {
      const userId = await scorer(100_000);
      const { run, postingIds } = await foundByRun(userId, scorable(150));
      await settings().put(userId, { limitCents: 500 });
      // 400 postings already wait in a free run (which holds no balance).
      const waiting = await h.prisma.jobMatchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'queued',
          posting_ids: Array.from({ length: 400 }, () => randomUUID()),
          total: 400,
          free: true,
        },
      });
      expect(
        await estimateOfFirst(userId, postingIds, 101),
      ).toBeLessThanOrEqual(500);

      const outcome = await h.autoScore.enqueueFor(run);
      h.scheduler.clear();
      await h.prisma.jobMatchRun.update({
        where: { id: waiting.id },
        data: { status: 'cancelled', error: 'CANCELLED' },
      });

      expect(outcome).toMatchObject({
        status: 'queued',
        candidates: 150,
        queued: 100,
        leftUnscored: 50,
        stoppedBy: 'queue_cap',
      });
      expectAddsUp(outcome);
    });

    it('classifies every row once when a row leaves the candidates between two pages', async () => {
      const userId = await scorer(100_000);
      const { run, postingIds } = await foundByRun(userId, scorable(210));
      await settings().put(userId, { limitCents: 500 });
      // A running card run of the user holds the first 5.
      const held = postingIds.slice(0, 5);
      const running = await h.prisma.jobMatchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'running',
          lane: 'single',
          origin: 'card',
          posting_ids: held,
          total: held.length,
          estimated_cost_cents: 1,
          started_at: new Date(),
          lease_expires_at: new Date(Date.now() + 60_000),
        },
      });
      // It scores them after the first page of 200 is read.
      const spy = jest
        .spyOn(h.queue, 'enqueueAuto')
        .mockImplementationOnce((user, input) => {
          spy.mockRestore();
          return h.queue.enqueueAuto(user, {
            ...input,
            readCandidates: (tx, pendingIds, take) => {
              let pages = 0;
              const reading = {
                userJobState: {
                  findMany: async (args: Prisma.UserJobStateFindManyArgs) => {
                    const rows = await tx.userJobState.findMany(args);
                    pages += 1;
                    if (pages === 1) {
                      await h.prisma.userJobState.updateMany({
                        where: {
                          auth0_user_id: user,
                          posting_id: { in: held },
                        },
                        data: {
                          match_scored_at: new Date(),
                          match_overall: 70,
                        },
                      });
                    }
                    return rows;
                  },
                },
                jobRequirementsCache: tx.jobRequirementsCache,
              };
              return input.readCandidates(
                reading as unknown as Prisma.TransactionClient,
                pendingIds,
                take,
              );
            },
          });
        });
      let outcome: StoredAutoScoreOutcome;
      try {
        outcome = await h.autoScore.enqueueFor(run);
      } finally {
        spy.mockRestore();
        h.scheduler.clear();
        await h.prisma.jobMatchRun.update({
          where: { id: running.id },
          data: { status: 'completed', lease_expires_at: null },
        });
      }

      expect(outcome).toMatchObject({
        status: 'queued',
        candidates: 210,
        inOtherRuns: 5,
        queued: 200,
        leftUnscored: 5,
        stoppedBy: 'job_cap',
      });
      expectAddsUp(outcome);
      const autoRun = (await autoRunOf(run.id))!;
      expect(
        await h.prisma.userJobState.count({
          where: {
            auth0_user_id: userId,
            last_run_id: run.id,
            match_scored_at: null,
            posting_id: { notIn: autoRun.posting_ids },
          },
        }),
      ).toBe(outcome.leftUnscored);
    });

    it('selects with the filters snapshotted at the start, not the draft edited since', async () => {
      const userId = await scorer();
      const tag = `snap ${randomUUID().slice(0, 8)}`;
      await setDraft(userId, queries(tag, 3));
      await h.prisma.jobsUserSettings.update({
        where: { auth0_user_id: userId },
        data: { draft_filters: { titleExcludes: [`${tag} 1`] } },
      });
      const queued = await h.searchRuns.start(userId, {});
      await h.prisma.jobsUserSettings.update({
        where: { auth0_user_id: userId },
        data: { draft_filters: {} },
      });
      await h.scheduler.take()();

      const outcome = (await h.searchRuns.get(userId, queued.id)).autoScore!;
      expect(outcome).toMatchObject({ candidates: 6, queued: 6 });
      const autoRun = (await autoRunOf(queued.id))!;
      const titles = await h.prisma.jobPosting.findMany({
        where: { id: { in: autoRun.posting_ids } },
        select: { title: true },
      });
      expect(titles.some((row) => row.title.startsWith(`${tag} 1`))).toBe(
        false,
      );
      h.scheduler.clear();
    });

    it('never queues when auto-score was off at the start, or turned off before the run decides', async () => {
      const off = await scorer();
      await setDraft(off, queries(`off ${randomUUID().slice(0, 8)}`, 1));
      await settings().put(off, { autoScore: false });
      const offRun = await h.searchRuns.start(off, {});
      expect(offRun.autoScore).toBeNull();
      await h.scheduler.take()();
      expect(await autoRunOf(offRun.id)).toBeNull();
      expect((await h.searchRuns.get(off, offRun.id)).autoScore).toBeNull();

      const turned = await scorer();
      await setDraft(turned, queries(`turned ${randomUUID().slice(0, 8)}`, 1));
      const turnedRun = await h.searchRuns.start(turned, {});
      await settings().put(turned, { autoScore: false });
      await h.scheduler.take()();
      expect(await autoRunOf(turnedRun.id)).toBeNull();
      expect(
        (await h.searchRuns.get(turned, turnedRun.id)).autoScore,
      ).toMatchObject({
        status: 'skipped',
        skipReason: 'disabled',
        queued: 0,
        remainingSelection: null,
      });
      h.scheduler.clear();
    });

    it('turning auto-score off cancels the queued paid auto run, charged 0', async () => {
      const userId = await scorer();
      const tag = `cancel ${randomUUID().slice(0, 8)}`;
      await setDraft(userId, queries(tag, 10));
      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.take()();
      const autoRun = (await autoRunOf(queued.id))!;
      expect(autoRun.status).toBe('queued');

      const saved = await settings().put(userId, { autoScore: false });

      expect(saved).toMatchObject({
        autoScore: false,
        cancelledRunIds: [autoRun.id],
      });
      const cancelled = await runOfId(autoRun.id);
      expect(cancelled).toMatchObject({
        status: 'cancelled',
        error: 'AUTO_SCORE_OFF',
        scored: 0,
      });
      expect(cancelled.charged_at).not.toBeNull();
      expect(cancelled.cost_cents?.toNumber()).toBe(0);
      await h.scheduler.drain();
      expect(await chargesOf(userId)).toHaveLength(0);
    });

    it('turning auto-score off cancels a queued free auto run, which gives its free scores back', async () => {
      const userId = await createUser({
        balanceCents: 1000,
        freeEligible: true,
      });
      await setDraft(
        userId,
        queries(`free off ${randomUUID().slice(0, 8)}`, 2),
      );
      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.take()();
      const autoRun = (await h.prisma.jobMatchRun.findFirst({
        where: { search_run_id: queued.id, free: true },
      }))!;
      expect(autoRun).toMatchObject({ status: 'queued', total: 6 });
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 6);

      const saved = await settings().put(userId, { autoScore: false });

      expect(saved.cancelledRunIds).toEqual([autoRun.id]);
      expect(await runOfId(autoRun.id)).toMatchObject({
        status: 'cancelled',
        error: 'AUTO_SCORE_OFF',
      });
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);
      await h.scheduler.drain();
      expect(await chargesOf(userId)).toHaveLength(0);
    });

    it('scores the first candidates free while free scores are left, offering the rest, and never starts a free match', async () => {
      const userId = await createUser({
        balanceCents: 1000,
        freeEligible: true,
      });
      await setDraft(userId, queries(`free ${randomUUID().slice(0, 8)}`, 10));

      const queued = await h.searchRuns.start(userId, {});
      expect(queued.freeMatch).toBeNull();
      await h.scheduler.take()();

      const run = await h.searchRuns.get(userId, queued.id);
      expect(run.freeMatch).toBeNull();
      expect(run.autoScore).toMatchObject({
        status: 'queued',
        candidates: 30,
        inOtherRuns: 0,
        queued: 25,
        leftUnscored: 5,
        stoppedBy: null,
        estimatedCostCents: 0,
        remainingSelection: { kind: 'top', n: 5 },
      });
      const free = await runOfId(run.autoScore!.matchRunId!);
      expect(free).toMatchObject({
        free: true,
        origin: 'auto',
        total: 25,
        estimated_cost_cents: null,
      });
      expect(await h.userState.freeScoresLeft(userId)).toBe(0);

      await h.scheduler.drain();
      expect((await runOfId(free.id)).status).toBe('completed');
      expect(await chargesOf(userId)).toHaveLength(0);
      expect(await h.userState.freeScoresLeft(userId)).toBe(0);
    });

    it('covers every candidate with a paid run once the free scores are all used before the worker gets there', async () => {
      const userId = await createUser({
        balanceCents: 1000,
        freeEligible: true,
      });
      await setDraft(userId, queries(`lost ${randomUUID().slice(0, 8)}`, 4));
      const queued = await h.searchRuns.start(userId, {});
      // Another tab used the free scores before the worker got to them.
      await setFreeScoresUsed(userId, FREE_SCORES);
      await h.scheduler.take()();

      const run = await h.searchRuns.get(userId, queued.id);
      expect(run.freeMatch).toBeNull();
      expect(run.autoScore).toMatchObject({
        status: 'queued',
        candidates: 12,
        inOtherRuns: 0,
        queued: 12,
      });
      expect((await autoRunOf(queued.id))!.free).toBe(false);
      h.scheduler.clear();
    });

    it('skips with insufficient_balance and the estimate of one job when the balance covers none', async () => {
      const userId = await scorer(1);
      await setDraft(userId, queries(`poor ${randomUUID().slice(0, 8)}`, 1));
      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.take()();

      const outcome = (await h.searchRuns.get(userId, queued.id)).autoScore!;
      expect(outcome).toMatchObject({
        status: 'skipped',
        skipReason: 'insufficient_balance',
        matchRunId: null,
        queued: 0,
        candidates: 3,
        leftUnscored: 3,
        balanceCents: 1,
        availableCents: 1,
      });
      expect(outcome.requiredCents).toBeGreaterThan(1);
      expect(outcome.requiredCents).toBeLessThanOrEqual(outcome.limitCents);
      expect(await autoRunOf(queued.id)).toBeNull();
    });

    it('skips a user with no filled profile section', async () => {
      const userId = await createUser({ balanceCents: 1000, profile: false });
      await setDraft(userId, queries(`thin ${randomUUID().slice(0, 8)}`, 1));
      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.take()();

      expect(
        (await h.searchRuns.get(userId, queued.id)).autoScore,
      ).toMatchObject({ status: 'skipped', skipReason: 'profile_incomplete' });
      expect(await autoRunOf(queued.id)).toBeNull();
    });

    it('recovery records the auto run a lapsed search run queued, counted as all there is, else not_started', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const lapsed = () =>
        h.prisma.jobSearchRun.create({
          data: {
            auth0_user_id: userId,
            status: 'running',
            queries: ['x'],
            filters: { remote: true },
            auto_score: true,
            auto_score_limit_cents: 100,
            lease_expires_at: new Date(Date.now() - 1000),
          },
        });
      const withRun = await lapsed();
      const [postingId] = await seedFeed(userId, 1);
      const autoRun = await h.prisma.jobMatchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'queued',
          origin: 'auto',
          posting_ids: [postingId],
          total: 1,
          estimated_cost_cents: 2,
          search_run_id: withRun.id,
        },
      });
      h.scheduler.clear();
      await h.searchRuns.recoverExpired(userId);
      const without = await lapsed();
      h.scheduler.clear();

      expect(await h.searchRuns.get(userId, withRun.id)).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        autoScore: {
          status: 'queued',
          matchRunId: autoRun.id,
          candidates: 1,
          inOtherRuns: 0,
          queued: 1,
          leftUnscored: 0,
          estimatedCostCents: 2,
          remainingSelection: {
            kind: 'top',
            n: 200,
            filters: { remote: true },
          },
          run: { status: 'queued', scored: 0 },
        },
      });
      expect(
        (await h.searchRuns.get(userId, without.id)).autoScore,
      ).toMatchObject({
        status: 'not_started',
        remainingSelection: {
          kind: 'top',
          n: 200,
          filters: { remote: true },
        },
      });
      h.scheduler.clear();
    });

    it('a settings write never marks a never-saved draft as saved', async () => {
      const fresh = await createUser();
      await settings().put(fresh, { limitCents: 250 });
      const created = await h.prisma.jobsUserSettings.findUniqueOrThrow({
        where: { auth0_user_id: fresh },
      });
      expect(created.updated_at.getTime()).toBe(created.created_at.getTime());
      expect(created).toMatchObject({
        auto_score: true,
        auto_score_limit_cents: 250,
      });
      expect(created.score_settings_updated_at).not.toBeNull();
      expect(await settings().get(fresh)).toMatchObject({
        autoScore: true,
        limitCents: 250,
        updatedAt: created.score_settings_updated_at!.toISOString(),
      });

      const saved = await createUser();
      await setDraft(saved, ['a saved draft']);
      const before = await h.prisma.jobsUserSettings.findUniqueOrThrow({
        where: { auth0_user_id: saved },
      });
      await settings().put(saved, { autoScore: false });
      const after = await h.prisma.jobsUserSettings.findUniqueOrThrow({
        where: { auth0_user_id: saved },
      });
      expect(after.updated_at.getTime()).toBe(before.updated_at.getTime());
      expect(after.auto_score).toBe(false);
    });
  });

  describe('short descriptions (only the source excerpt)', () => {
    const key = (userId: string, postingId: string) => ({
      auth0_user_id_posting_id: {
        auth0_user_id: userId,
        posting_id: postingId,
      },
    });
    const SCORE = {
      match_overall: 90,
      match_tier: 'strong',
      match_score: { overall: 90 },
      match_scored_at: new Date(),
      match_profile_fingerprint: 'fingerprint',
      match_content_hash: 'hash',
    };
    const pasted = {
      custom_description: LONG_TEXT,
      custom_description_updated_at: new Date(),
    };
    const excerpts = (postingIds: string[]) =>
      h.prisma.jobPosting.updateMany({
        where: { id: { in: postingIds } },
        data: { description_complete: false },
      });

    it('leaves excerpts out of every selection kind and counts them; ids that are all excerpts are nothing to score', async () => {
      const userId = await createUser({ balanceCents: 10_000 });
      const ids = await seedFeed(userId, 3);
      await excerpts([ids[0], ids[2]]);
      // The pasted full description makes this one scorable again.
      await h.prisma.userJobState.update({
        where: key(userId, ids[2]),
        data: pasted,
      });

      for (const selection of [
        { kind: 'ids' as const, postingIds: ids },
        { kind: 'top' as const, n: 10 },
        { kind: 'filters' as const, filters: {}, view: 'all' as const },
      ]) {
        expect(await h.matchRuns.estimate(userId, { selection })).toMatchObject(
          { selectedJobs: 2, unscorableJobs: 1 },
        );
      }

      const error = await h.matchRuns
        .start(userId, { postingIds: [ids[0]] })
        .catch((caught: unknown) => caught);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'NOTHING_TO_SCORE',
        details: { alreadyQueued: 0, unscorable: 1 },
      });
      expect(
        await h.prisma.jobMatchRun.count({ where: { auth0_user_id: userId } }),
      ).toBe(0);
    });

    it('writes no score onto an excerpt whose pasted description is gone, and scores the others', async () => {
      const userId = await createUser();
      const [excerpt, withPaste, complete] = await seedFeed(userId, 3);
      await excerpts([excerpt, withPaste]);
      await h.prisma.userJobState.update({
        where: key(userId, withPaste),
        data: pasted,
      });
      const score: JobMatchScore = {
        jobId: 'ext',
        source: SOURCE,
        jobTitle: 'Engineer',
        company: 'Acme',
        profileFingerprint: 'fingerprint',
        version: MATCH_SCORE_VERSION,
        model: 'fast-model',
        overall: 70,
        requirements: [],
        experience: null,
        role: null,
        summary: 'A plausible fit.',
      };
      const context = { contentHash: 'hash', scoredAt: new Date() };

      for (const postingId of [excerpt, withPaste, complete]) {
        await h.prisma.$transaction((tx) =>
          h.writer.writeScore(tx, userId, postingId, score, context),
        );
      }

      const overall = async (postingId: string) =>
        (
          await h.prisma.userJobState.findUniqueOrThrow({
            where: key(userId, postingId),
          })
        ).match_overall;
      expect(await overall(excerpt)).toBeNull();
      expect(await overall(withPaste)).toBe(70);
      expect(await overall(complete)).toBe(70);
    });

    it('the jobs_scoring_live migration re-tiers stored scores at 80 and 70, leaving unscored rows alone', async () => {
      const userId = await createUser();
      // seedFeed adds at most 3 postings per call.
      const postingIds = [
        ...(await seedFeed(userId, 3)),
        ...(await seedFeed(userId, 2)),
      ];
      const seeded: Array<[number | null, string | null]> = [
        [85, 'strong'],
        [79, 'strong'],
        [70, 'moderate'],
        [65, 'moderate'],
        [null, null],
      ];
      for (const [index, [overall, tier]] of seeded.entries()) {
        await h.prisma.userJobState.update({
          where: key(userId, postingIds[index]),
          data: { match_overall: overall, match_tier: tier },
        });
      }
      const sql = readFileSync(
        join(
          __dirname,
          '../../../../prisma/migrations/20261017100000_jobs_scoring_live/migration.sql',
        ),
        'utf8',
      );
      // The columns are already in place: only the tier recompute runs again.
      const update = sql.slice(sql.indexOf('UPDATE'));
      expect(update).toContain('"match_tier"');

      await h.prisma.$executeRawUnsafe(update);

      const tiers = await Promise.all(
        postingIds.map(
          async (postingId) =>
            (
              await h.prisma.userJobState.findUniqueOrThrow({
                where: key(userId, postingId),
              })
            ).match_tier,
        ),
      );
      expect(tiers).toEqual(['strong', 'moderate', 'moderate', 'weak', null]);
    });

    it('the jobs_scoring_judge migration dropped the reading tables and column, and re-tiers stored scores at 80 and 60', async () => {
      const exists = await h.prisma.$queryRaw<
        Array<{
          readings: string | null;
          items: string | null;
          phrases: string | null;
        }>
      >`
        SELECT to_regclass('user_content.profile_readings')::text AS readings,
               to_regclass('user_content.profile_reading_items')::text AS items,
               to_regclass('user_content.phrase_embeddings')::text AS phrases
      `;
      expect(exists).toEqual([{ readings: null, items: null, phrases: null }]);
      const columns = await h.prisma.$queryRaw<Array<{ column_name: string }>>`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'user_content'
          AND table_name = 'user_job_states'
          AND column_name LIKE 'match_%'
        ORDER BY column_name
      `;
      expect(columns.map((row) => row.column_name)).toEqual([
        'match_content_hash',
        'match_overall',
        'match_profile_fingerprint',
        'match_score',
        'match_scored_at',
        'match_scorer_version',
        'match_tier',
      ]);

      const userId = await createUser();
      // seedFeed adds at most 3 postings per call.
      const postingIds = [
        ...(await seedFeed(userId, 3)),
        ...(await seedFeed(userId, 3)),
      ];
      // Tiers as an earlier cut stored them (80 and 70).
      const seeded: Array<[number | null, string | null]> = [
        [85, 'strong'],
        [80, 'strong'],
        [79, 'moderate'],
        [65, 'weak'],
        [59, 'weak'],
        [null, null],
      ];
      for (const [index, [overall, tier]] of seeded.entries()) {
        await h.prisma.userJobState.update({
          where: key(userId, postingIds[index]),
          data: { match_overall: overall, match_tier: tier },
        });
      }
      const sql = readFileSync(
        join(
          __dirname,
          '../../../../prisma/migrations/20261018100000_jobs_scoring_judge/migration.sql',
        ),
        'utf8',
      );
      // The drops already ran: only the tier recompute runs again.
      const update = sql.slice(sql.indexOf('UPDATE'));
      expect(update).toContain('"match_tier"');
      expect(sql).toContain('DROP TABLE "user_content"."profile_readings"');

      await h.prisma.$executeRawUnsafe(update);

      const tiers = await Promise.all(
        postingIds.map(
          async (postingId) =>
            (
              await h.prisma.userJobState.findUniqueOrThrow({
                where: key(userId, postingId),
              })
            ).match_tier,
        ),
      );
      expect(tiers).toEqual([
        'strong',
        'strong',
        'moderate',
        'moderate',
        'weak',
        null,
      ]);
    });

    it('the clear_excerpt_scores migration clears the scores of excerpts and the scores made from an excerpt before a paste, and touches no other row', async () => {
      const userId = await createUser();
      const [excerpt, withPaste, flaggedPaste] = await seedFeed(userId, 3);
      const [complete, unscored] = await seedFeed(userId, 2);
      await excerpts([excerpt, withPaste, flaggedPaste, unscored]);
      for (const postingId of [excerpt, withPaste, flaggedPaste, complete]) {
        await h.prisma.userJobState.update({
          where: key(userId, postingId),
          data: { ...SCORE, saved_at: new Date() },
        });
      }
      for (const postingId of [withPaste, flaggedPaste]) {
        await h.prisma.userJobState.update({
          where: key(userId, postingId),
          data: pasted,
        });
      }
      // Scored from the excerpt before the paste: the old matcher flagged it.
      await h.prisma.userJobState.update({
        where: key(userId, flaggedPaste),
        data: { match_score: { overall: 90, limitedDescription: true } },
      });
      await h.prisma.userJobState.update({
        where: key(userId, complete),
        data: { match_score: { overall: 90, limitedDescription: false } },
      });
      // A row's xmin changes whenever an UPDATE rewrites it.
      const versions = async () =>
        new Map(
          (
            await h.prisma.$queryRaw<
              Array<{ posting_id: string; version: string }>
            >`SELECT posting_id, xmin::text AS version FROM "user_content"."user_job_states" WHERE auth0_user_id = ${userId}`
          ).map((row) => [row.posting_id, row.version]),
        );
      const before = await versions();
      const sql = readFileSync(
        join(
          __dirname,
          '../../../../prisma/migrations/20261015100000_clear_excerpt_scores/migration.sql',
        ),
        'utf8',
      );

      await h.prisma.$executeRawUnsafe(sql);

      const row = (postingId: string) =>
        h.prisma.userJobState.findUniqueOrThrow({
          where: key(userId, postingId),
        });
      for (const postingId of [excerpt, flaggedPaste]) {
        const cleared = await row(postingId);
        expect(cleared).toMatchObject({
          match_overall: null,
          match_tier: null,
          match_score: null,
          match_scored_at: null,
          match_profile_fingerprint: null,
          match_content_hash: null,
        });
        // Nothing else changes.
        expect(cleared.saved_at).not.toBeNull();
      }
      expect((await row(flaggedPaste)).custom_description).toBe(LONG_TEXT);
      for (const postingId of [withPaste, complete]) {
        expect(await row(postingId)).toMatchObject({
          match_overall: 90,
          match_tier: 'strong',
          match_content_hash: 'hash',
        });
      }
      expect((await row(unscored)).match_score).toBeNull();
      // The rows it keeps are not even rewritten.
      const after = await versions();
      expect(after.get(excerpt)).not.toBe(before.get(excerpt));
      for (const postingId of [withPaste, complete, unscored]) {
        expect(after.get(postingId)).toBe(before.get(postingId));
      }
    });
  });

  describe('feed scoring state and skill chips', () => {
    const itemsOf = async (userId: string) =>
      new Map(
        (await h.feed.getFeed(userId, { limit: 50 })).items.map((item) => [
          item.postingId,
          item,
        ]),
      );

    it('moves a posting from queued to scoring to none as its run claims and scores it', async () => {
      const previous = process.env.JOBS_MATCH_CONCURRENCY;
      process.env.JOBS_MATCH_CONCURRENCY = '1';
      const userId = await createUser({ balanceCents: 1000 });
      const [a, b] = await seedFeed(userId, 2);
      const extract = h.extractor.extractRequirementsWithUsage;
      const original = extract.getMockImplementation()!;
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let calls = 0;
      extract.mockImplementation(async () => {
        calls += 1;
        if (calls === 2) await gate;
        return original();
      });

      try {
        const run = await h.matchRuns.start(userId, { postingIds: [a, b] });
        h.scheduler.clear();
        let items = await itemsOf(userId);
        expect([items.get(a)?.scoring, items.get(b)?.scoring]).toEqual([
          'queued',
          'queued',
        ]);
        expect(items.get(a)?.scoringRunId).toBe(run.id);

        const pump = h.queue.pump(userId, 'bulk');
        await waitFor(async () => {
          const row = await h.prisma.jobMatchRun.findUniqueOrThrow({
            where: { id: run.id },
          });
          return row.scored === 1 && calls === 2;
        });
        items = await itemsOf(userId);
        // a is scored by this run; b is in flight.
        expect(items.get(a)).toMatchObject({
          scoring: null,
          scoringRunId: null,
        });
        expect(items.get(a)?.match).not.toBeNull();
        expect(items.get(b)).toMatchObject({
          scoring: 'scoring',
          scoringRunId: run.id,
          match: null,
        });
        expect((await h.feed.getDetail(userId, b)).item.scoring).toBe(
          'scoring',
        );

        release();
        await pump;
        items = await itemsOf(userId);
        expect([items.get(a)?.scoring, items.get(b)?.scoring]).toEqual([
          null,
          null,
        ]);
      } finally {
        release();
        extract.mockImplementation(original);
        if (previous === undefined) delete process.env.JOBS_MATCH_CONCURRENCY;
        else process.env.JOBS_MATCH_CONCURRENCY = previous;
      }
    });

    it('shows skill chips exactly when a fresh model extraction of the text to score is cached', async () => {
      const userId = await createUser();
      const [fresh, fallback, expired, pasted] = await seedFeed(userId, 3).then(
        async (ids) => [...ids, ...(await seedFeed(userId, 1))],
      );
      const postings = await h.prisma.jobPosting.findMany({
        where: { id: { in: [fresh, fallback, expired, pasted] } },
      });
      const hashOf = new Map(postings.map((p) => [p.id, p.content_hash]));
      const requirements = (jobHash: string, modelUsed: string, days = 0) => ({
        job_hash: jobHash,
        must_have_skills: ['React', 'TypeScript'],
        nice_to_have_skills: ['GraphQL'],
        min_years_experience: 4,
        seniority_level: 'senior',
        extracted_at: new Date(Date.now() - days * 24 * 60 * 60 * 1000),
        model_used: modelUsed,
      });
      const hashes = [
        hashOf.get(fresh)!,
        hashOf.get(fallback)!,
        hashOf.get(expired)!,
        hashOf.get(pasted)!,
      ];
      await h.prisma.jobRequirementsCache.createMany({
        data: [
          requirements(hashes[0], 'quality-model'),
          requirements(hashes[1], 'keyword-fallback'),
          requirements(hashes[2], 'quality-model', 400),
          requirements(hashes[3], 'quality-model'),
        ],
      });

      try {
        let items = await itemsOf(userId);
        expect(items.get(fresh)?.requirements).toEqual({
          mustHaveSkills: ['React', 'TypeScript'],
          niceToHaveSkills: ['GraphQL'],
          minYearsExperience: 4,
          seniority: 'senior',
        });
        expect(items.get(fallback)?.requirements).toBeNull();
        expect(items.get(expired)?.requirements).toBeNull();
        expect(items.get(pasted)?.requirements).not.toBeNull();

        // A pasted description is scored instead: its own hash decides.
        const text = 'The full description. '.repeat(20);
        await h.prisma.userJobState.updateMany({
          where: { auth0_user_id: userId, posting_id: pasted },
          data: {
            custom_description: text,
            custom_description_updated_at: new Date(),
          },
        });
        items = await itemsOf(userId);
        expect(items.get(pasted)?.requirements).toBeNull();

        // Its chips once an extraction of the pasted text is cached.
        const pastedHash = contentHashForUser(
          postings.find((p) => p.id === pasted)!,
          text,
        );
        hashes.push(pastedHash);
        await h.prisma.jobRequirementsCache.create({
          data: {
            ...requirements(pastedHash, 'quality-model'),
            must_have_skills: ['Go'],
            nice_to_have_skills: [],
            min_years_experience: 0,
            seniority_level: 'mid',
          },
        });
        items = await itemsOf(userId);
        expect(items.get(pasted)?.requirements).toEqual({
          mustHaveSkills: ['Go'],
          niceToHaveSkills: [],
          minYearsExperience: 0,
          seniority: 'mid',
        });
      } finally {
        await h.prisma.jobRequirementsCache.deleteMany({
          where: { job_hash: { in: hashes } },
        });
      }
    });
  });

  describe('search draft: AI queries and their reasons', () => {
    const fingerprints = () => new ProfileFingerprintService(h.prisma);

    /** A user with a small profile: one experience and one skill. */
    async function withProfile(balanceCents: number): Promise<string> {
      const userId = await createUser({
        balanceCents,
        profile: false,
        freeScores: true,
      });
      for (const [section, data] of [
        [
          SectionType.EXPERIENCE,
          {
            job_title: 'Frontend Developer',
            company_name: 'Synthetic Shop',
            description: 'Built the checkout in React.',
          },
        ],
        [SectionType.SKILLS, { skill_name: 'React' }],
      ] as const) {
        await h.prisma.profileItemVersion.create({
          data: {
            auth0_user_id: userId,
            canonical_id: randomUUID(),
            section_type: section,
            version: 1,
            status: ProfileItemStatus.ACTIVE,
            created_by: CreatorType.USER,
            data,
          },
        });
      }
      return userId;
    }

    const settingsOf = (userId: string) =>
      h.prisma.jobsUserSettings.findUniqueOrThrow({
        where: { auth0_user_id: userId },
      });

    const suggestCalls = () =>
      h.judgeModel.invoke.mock.calls.filter(([messages]) =>
        String((messages as Array<{ content: unknown }>)[0].content).startsWith(
          'You suggest job board',
        ),
      ).length;

    it('stores the reasons of a free build and of a suggestion, keeps them through PUT, and drops a reason with its query', async () => {
      const userId = await withProfile(1000);

      const built = await h.searchDraft.build(userId, 'seed');

      expect(built.charge).toBeNull();
      expect(built.built.queries).toEqual([
        'frontend developer react',
        'web developer typescript',
        'ui developer',
      ]);
      let row = await settingsOf(userId);
      expect(row.draft_queries).toEqual(built.built.queries);
      expect(row.ai_query_keys).toEqual(built.built.queries);
      expect(row.ai_query_reasons).toEqual({
        'frontend developer react': 'You built React interfaces.',
        'web developer typescript': 'You built the checkout.',
      });
      // Cached under the fingerprint the scores use.
      const user = await h.prisma.appUser.findUniqueOrThrow({
        where: { auth0_user_id: userId },
        select: { preferences: true },
      });
      expect(
        (user.preferences as Record<string, { fingerprint: string }>)
          .jobs_initial_queries.fingerprint,
      ).toBe(await fingerprints().compute(userId));
      expect(await chargesOf(userId)).toHaveLength(0);

      // The user removes one AI query and types one: its reason goes.
      const put = await h.searchDraft.put(userId, {
        queries: ['frontend developer react', 'ui developer', 'react jobs'],
      });
      expect(put.aiQueryReasons).toEqual({
        'frontend developer react': 'You built React interfaces.',
      });

      // Suggest appends the new ones with their reasons, paid once.
      const suggested = await h.searchDraft.suggest(userId);
      expect(suggested.suggestions).toEqual(['web developer typescript']);
      row = await settingsOf(userId);
      expect(row.ai_query_reasons).toEqual({
        'frontend developer react': 'You built React interfaces.',
        'web developer typescript': 'You built the checkout.',
      });
      expect(row.suggest_started_at).toBeNull();
      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(charges[0].amount_cents.toNumber()).toBe(-costOf([SUGGEST_USAGE]));
      expect(suggested.charge.costCents).toBe(costOf([SUGGEST_USAGE]));
    });

    it('builds again for free while free scores are left, then charges a build once they are all used, and serves the cached list of the current profile with no call', async () => {
      const userId = await withProfile(1000);
      await h.searchDraft.build(userId, 'seed');
      const before = suggestCalls();

      // The same profile: the cached list, no call, no charge.
      const cached = await h.searchDraft.build(userId, 'replace');
      expect(suggestCalls()).toBe(before);
      expect(cached.charge).toBeNull();

      // A profile edit once every free score is used: a paid rebuild.
      await setFreeScoresUsed(userId, FREE_SCORES);
      await h.prisma.profileItemVersion.create({
        data: {
          auth0_user_id: userId,
          canonical_id: randomUUID(),
          section_type: SectionType.SKILLS,
          version: 1,
          status: ProfileItemStatus.ACTIVE,
          created_by: CreatorType.USER,
          data: { skill_name: 'TypeScript' },
        },
      });
      const paid = await h.searchDraft.build(userId, 'replace');

      expect(suggestCalls()).toBe(before + 1);
      expect(paid.charge).toMatchObject({
        free: false,
        costCents: costOf([SUGGEST_USAGE]),
      });
      const charges = await chargesOf(userId);
      expect(charges).toHaveLength(1);
      expect(charges[0].description).toBe(
        'Jobs For You: searches built from the profile',
      );
      expect(await balanceOf(userId)).toBeCloseTo(
        1000 - costOf([SUGGEST_USAGE]),
        4,
      );
      expect((await settingsOf(userId)).suggest_started_at).toBeNull();

      // Built again for the same profile: cached, no call, no charge.
      const again = await h.searchDraft.build(userId, 'replace');
      expect(suggestCalls()).toBe(before + 1);
      expect(again.charge).toBeNull();
      expect(await chargesOf(userId)).toHaveLength(1);
    });

    it('refuses a paid build the balance does not cover with 402, and writes nothing', async () => {
      const userId = await withProfile(0);
      await setFreeScoresUsed(userId, FREE_SCORES);
      const before = suggestCalls();

      await expect(h.searchDraft.build(userId, 'seed')).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );

      expect(suggestCalls()).toBe(before);
      const row = await settingsOf(userId);
      expect(row.draft_queries).toEqual([]);
      expect(row.suggest_started_at).toBeNull();
    });
  });

  describe('growth limits', () => {
    const DAY = 24 * 60 * 60 * 1000;

    it('a search run prunes the oldest feed rows beyond FEED_MAX_POSTINGS that hold no user action or score', async () => {
      const userId = await createUser();
      const tag = randomUUID().slice(0, 8);
      const key = (index: number) => `capped-${tag}-${index}`;
      await h.prisma.jobPosting.createMany({
        data: Array.from({ length: FEED_MAX_POSTINGS + 6 }, (_, index) => ({
          source: SOURCE,
          external_id: key(index),
          title: 'Capped',
          company: 'Cap Co',
          description: 'Capped posting',
          content_hash: key(index),
        })),
      });
      const idOf = new Map(
        (
          await h.prisma.jobPosting.findMany({
            where: {
              source: SOURCE,
              external_id: { startsWith: `capped-${tag}-` },
            },
            select: { id: true, external_id: true },
          })
        ).map((row) => [row.external_id, row.id]),
      );
      const dayAgo = new Date(Date.now() - DAY);
      const tenDaysAgo = new Date(Date.now() - 10 * DAY);
      // The six oldest rows: five that hold a user action or a score, one plain.
      const kept = [
        { saved_at: tenDaysAgo },
        { applied_at: tenDaysAgo },
        { tailored_cv_id: 'cv-kept' },
        { hidden_at: tenDaysAgo },
        { match_overall: 50, match_score: { overall: 50 } },
      ];
      await h.prisma.userJobState.createMany({
        data: [
          ...Array.from({ length: FEED_MAX_POSTINGS }, (_, index) => ({
            auth0_user_id: userId,
            posting_id: idOf.get(key(index)) as string,
            first_found_at: dayAgo,
            last_found_at: dayAgo,
            relevance_rank: index,
          })),
          ...[...kept, {}].map((marks, index) => ({
            auth0_user_id: userId,
            posting_id: idOf.get(key(FEED_MAX_POSTINGS + index)) as string,
            first_found_at: tenDaysAgo,
            last_found_at: tenDaysAgo,
            relevance_rank: index,
            ...marks,
          })),
        ],
      });
      await setDraft(userId, [`cap ${tag}`]);

      const queued = await h.searchRuns.start(userId, {});
      await h.scheduler.drain();

      expect(await h.searchRuns.get(userId, queued.id)).toMatchObject({
        status: 'completed',
        newPostings: 3,
      });
      const left = new Set(
        (
          await h.prisma.userJobState.findMany({
            where: { auth0_user_id: userId },
            select: { posting_id: true },
          })
        ).map((row) => row.posting_id),
      );
      // 2000 + 6 + 3 rows; beyond the newest 2000 are the last 3 fillers
      // and the 6 old rows, of which only the plain old row can go.
      const pruned = [
        key(FEED_MAX_POSTINGS - 3),
        key(FEED_MAX_POSTINGS - 2),
        key(FEED_MAX_POSTINGS - 1),
        key(FEED_MAX_POSTINGS + kept.length),
      ].map((externalId) => idOf.get(externalId) as string);
      expect(left.size).toBe(FEED_MAX_POSTINGS + 6 + 3 - pruned.length);
      for (const postingId of pruned) {
        expect(left.has(postingId)).toBe(false);
      }
      for (let index = 0; index < kept.length; index++) {
        expect(
          left.has(idOf.get(key(FEED_MAX_POSTINGS + index)) as string),
        ).toBe(true);
      }
      expect(left.has(idOf.get(key(FEED_MAX_POSTINGS - 4)) as string)).toBe(
        true,
      );
    });

    it('the daily maintenance deletes postings unseen for 90 days that no feed holds', async () => {
      const userId = await createUser();
      const tag = randomUUID().slice(0, 8);
      const posting = (name: string, daysUnseen: number) =>
        h.prisma.jobPosting.create({
          data: {
            source: SOURCE,
            external_id: `ret-${tag}-${name}`,
            title: 'Retention',
            company: 'Old Co',
            description: 'Old posting',
            content_hash: `ret-${tag}-${name}`,
            last_seen_at: new Date(Date.now() - daysUnseen * DAY),
          },
        });
      const unusedOld = await posting('unused-old', 91);
      const heldOld = await posting('held-old', 91);
      const unusedRecent = await posting('unused-recent', 89);
      await h.prisma.userJobState.create({
        data: { auth0_user_id: userId, posting_id: heldOld.id },
      });
      const logger = {
        log: jest.fn(),
        error: jest.fn(),
      } as unknown as LoggerService;
      const maintenance = new JobsMaintenanceService(
        new JobCacheService(h.prisma, logger),
        new ProviderQueryLogService(h.prisma),
        h.postings,
        logger,
      );

      expect(await maintenance.cleanUnusedPostings()).toBeGreaterThanOrEqual(1);

      const left = await h.prisma.jobPosting.findMany({
        where: { id: { in: [unusedOld.id, heldOld.id, unusedRecent.id] } },
        select: { id: true },
      });
      expect(left.map((row) => row.id).sort()).toEqual(
        [heldOld.id, unusedRecent.id].sort(),
      );
    });

    it('the cleanup deletes every cached requirements row past the TTL, one a stored score was made from too, and keeps fresh rows', async () => {
      const userId = await createUser();
      const [postingId] = await seedFeed(userId, 1);
      const tag = randomUUID().slice(0, 8);
      const referenced = `scored-${tag}`;
      const unreferenced = `unscored-${tag}`;
      const fresh = `fresh-${tag}`;
      const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
      await h.prisma.jobRequirementsCache.createMany({
        data: [
          [referenced, 40],
          [unreferenced, 40],
          [fresh, 2],
        ].map(([job_hash, age]) => ({
          job_hash: job_hash as string,
          must_have_skills: ['React'],
          nice_to_have_skills: [],
          seniority_level: 'mid',
          model_used: 'quality-model',
          extracted_at: daysAgo(age as number),
        })),
      });
      // A stored score of content with the first hash (a pasted description).
      await h.prisma.userJobState.update({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: userId,
            posting_id: postingId,
          },
        },
        data: {
          match_overall: 70,
          match_score: { overall: 70 },
          match_scored_at: daysAgo(40),
          match_content_hash: referenced,
        },
      });
      const logger = {
        log: jest.fn(),
        error: jest.fn(),
      } as unknown as LoggerService;
      try {
        expect(
          await new JobCacheService(h.prisma, logger).cleanExpired(),
        ).toBeGreaterThanOrEqual(2);

        const left = await h.prisma.jobRequirementsCache.findMany({
          where: { job_hash: { in: [referenced, unreferenced, fresh] } },
          select: { job_hash: true },
        });
        // Reads ignore an expired row: nothing needs it any more.
        expect(left.map((row) => row.job_hash)).toEqual([fresh]);
      } finally {
        await h.prisma.jobRequirementsCache.deleteMany({
          where: { job_hash: { in: [referenced, unreferenced, fresh] } },
        });
      }
    });
  });

  describe('account deletion', () => {
    /** The user's rows in every per-user jobs table. */
    const jobsRowsOf = async (userId: string): Promise<number[]> => {
      const where = { auth0_user_id: userId };
      return Promise.all([
        h.prisma.jobsUserSettings.count({ where }),
        h.prisma.savedJobSearch.count({ where }),
        h.prisma.jobsFreeMatchClaim.count({ where }),
        h.prisma.userJobState.count({ where }),
        h.prisma.jobSearchRun.count({ where }),
        h.prisma.jobMatchRun.count({ where }),
      ]);
    };

    it('deleting the app user deletes the jobs rows of every per-user table', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      await setDraft(userId, ['gdpr check']);
      await h.prisma.savedJobSearch.create({
        data: { auth0_user_id: userId, name: 'kept search', queries: ['x'] },
      });
      await insertMatchRun(userId, { status: 'completed' });
      await h.prisma.jobSearchRun.create({
        data: { auth0_user_id: userId, status: 'completed', queries: ['x'] },
      });
      expect(await jobsRowsOf(userId)).toEqual([1, 1, 1, 1, 1, 1]);

      await h.prisma.appUser.delete({ where: { auth0_user_id: userId } });

      expect(await jobsRowsOf(userId)).toEqual([0, 0, 0, 0, 0, 0]);
    });

    it('rejects the inserts of requests still in flight after the deletion', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      await seedFeed(userId, 2);
      await setDraft(userId, ['in flight']);
      const search = await h.searchRuns.start(userId, {});

      await h.prisma.appUser.delete({ where: { auth0_user_id: userId } });

      // The queued search run is gone with the user: its worker records nothing.
      await h.scheduler.drain();
      expect(
        await h.prisma.jobSearchRun.count({ where: { id: search.id } }),
      ).toBe(0);

      // The billed-operation lock cannot recreate the settings row: 404
      // ACCOUNT_NOT_FOUND, and so does billing, neither naming the user.
      const fn = jest.fn(() => Promise.resolve('ran'));
      const error: unknown = await h.userState
        .withBilledOperationLock(userId, fn)
        .catch((e: unknown) => e);
      expect(errorBody(error).code).toBe('ACCOUNT_NOT_FOUND');
      expect((error as HttpException).getStatus()).toBe(404);
      expect(fn).not.toHaveBeenCalled();
      const billingError: unknown = await h.billing
        .getBalanceCents(userId)
        .catch((e: unknown) => e);
      expect(errorBody(billingError).code).toBe('ACCOUNT_NOT_FOUND');
      for (const thrown of [error, billingError]) {
        expect(
          JSON.stringify((thrown as HttpException).getResponse()),
        ).not.toContain(userId);
      }

      await expect(
        h.prisma.$transaction((tx) =>
          h.userState.takeFreeScoresTx(tx, userId, 1),
        ),
      ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect(await jobsRowsOf(userId)).toEqual([0, 0, 0, 0, 0, 0]);
    });
  });

  describe('recovery', () => {
    it('only the compare-and-set winner gives back the free scores of a run that scored nothing', async () => {
      const userId = await createUser();
      // The free run took its one free score when it was queued.
      await setFreeScoresUsed(userId, 1);
      await insertMatchRun(userId, {
        status: 'running',
        free: true,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      const giveBack = jest.spyOn(h.userState, 'giveBackFreeScores');

      try {
        await Promise.all([
          h.settlement.recoverExpired(userId),
          h.settlement.recoverExpired(userId),
          h.settlement.recoverExpired(userId),
        ]);
        expect(
          giveBack.mock.calls.filter(([, id]) => id === userId),
        ).toHaveLength(1);
      } finally {
        giveBack.mockRestore();
      }
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);
      const [run] = await h.prisma.jobMatchRun.findMany({
        where: { auth0_user_id: userId },
      });
      expect((await h.matchRuns.get(userId, run.id)).charge).toMatchObject({
        free: true,
        freeMatchUsed: false,
        freeScoresUsed: 0,
      });
      // Settled once: a later settle gives nothing back again.
      expect(await h.settlement.settleFree(run.id)).toBe(0);
      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);
    });

    it('a free run keeps the free score of every job it scored, cached or not', async () => {
      const userId = await createUser();
      await setFreeScoresUsed(userId, 1);
      const run = await insertMatchRun(userId, {
        status: 'running',
        free: true,
        scored: 1,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });

      await h.settlement.recoverExpired(userId);

      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES - 1);
      expect((await h.matchRuns.get(userId, run.id)).charge).toMatchObject({
        free: true,
        freeMatchUsed: true,
        freeScoresUsed: 1,
      });
    });

    it('a free run that scored nothing but used tokens gives its free scores back and says so', async () => {
      const userId = await createUser();
      await setFreeScoresUsed(userId, 1);
      const run = await insertMatchRun(userId, {
        status: 'running',
        free: true,
        usage: [EXTRACTION_USAGE],
        leaseExpiresAt: new Date(Date.now() - 1000),
      });

      const dto = await h.matchRuns.get(userId, run.id);

      expect(await h.userState.freeScoresLeft(userId)).toBe(FREE_SCORES);
      expect(dto).toMatchObject({ status: 'failed', scored: 0 });
      expect(dto.charge).toMatchObject({
        free: true,
        costCents: 0,
        freeMatchUsed: false,
        freeScoresUsed: 0,
      });
    });

    it('recovers queued search runs whose lease is NULL, and claims queued match runs (they have no lease)', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const search = await h.prisma.jobSearchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'queued',
          queries: ['stuck'],
          auto_free_match: true,
        },
      });
      const match = await insertMatchRun(userId, {
        status: 'queued',
        leaseExpiresAt: null,
      });
      h.scheduler.clear();

      const searchDto = await h.searchRuns.get(userId, search.id);
      const active = await h.matchRuns.getActive(userId);

      expect(searchDto).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: null,
      });
      // Waiting is not a failure: the read pumps its idle lane.
      expect(active.runs).toEqual([
        expect.objectContaining({
          id: match.id,
          status: 'queued',
          queuePosition: 1,
        }),
      ]);
      expect(active.run?.id).toBe(match.id);
      await h.scheduler.drain();
      expect(
        await h.prisma.jobMatchRun.findUniqueOrThrow({
          where: { id: match.id },
        }),
      ).toMatchObject({ status: 'completed', error: null, scored: 1 });
    });
  });
});
