/**
 * Real-database checks of the run lifecycle: the concurrency and
 * compare-and-set cases mocks cannot prove (unique indexes, row locks,
 * the unique transaction idempotency key).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_RUNS_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/dashboard/runs --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users and its own provider
 * source, and is deleted afterwards. No LLM or job provider is called.
 */
import { randomUUID } from 'crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  CreatorType,
  Prisma,
  PrismaClient,
  ProfileItemStatus,
  SectionType,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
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
import { MatchingService } from '../../shared/matching/matching.service';
import { SkillMatcherService } from '../../shared/matching/skill-matcher.service';
import { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { ProviderQueryLogService } from '../../shared/postings/provider-query-log.service';
import { DeduplicationService } from '../../shared/providers/deduplication.service';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import { JobSearchService } from '../../shared/services/job-search.service';
import type { JobListing, SearchQuery } from '../../types/job.types';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import { FEED_MAX_POSTINGS } from '../core/jobs-dashboard.constants';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { JobFeedService } from '../feed/job-feed.service';
import { JobsStatusService } from '../feed/jobs-status.service';
import { JobsBillingService } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import type { JobRunScheduler } from './job-run.scheduler';
import {
  MatchRunSettlementService,
  matchRunChargeKey,
} from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import { MatchRunsService } from './match-runs.service';
import { RunResultsWriter } from './run-results.writer';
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
const INSIGHT_USAGE = { input_tokens: 400, output_tokens: 60 };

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
    datasources: { db: { url: DB_URL } },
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

  const insightInvoke = jest.fn((messages: Array<{ content: unknown }>) => {
    const block = /<jobs>\n([\s\S]*)\n<\/jobs>/.exec(
      String(messages[1].content),
    );
    const ids = (JSON.parse(block?.[1] ?? '[]') as Array<{ id: string }>).map(
      (job) => job.id,
    );
    return Promise.resolve({
      content: JSON.stringify({
        insights: ids.map((id) => ({ id, sentence: 'A final model insight.' })),
      }),
      usage_metadata: INSIGHT_USAGE,
    });
  });
  const llmProxy = {
    getChatModel: jest.fn(() => ({
      invoke: insightInvoke,
      modelName: 'fast-model',
    })),
  } as unknown as LlmProxyService;
  const extractor = {
    extractRequirementsWithUsage: jest.fn(
      (): Promise<RequirementExtraction> =>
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
    {
      getActiveProfile: jest.fn(() => Promise.resolve([])),
    } as unknown as ProfileVersionService,
    extractor as unknown as RequirementExtractorService,
    new SkillMatcherService(),
    llmProxy,
    logger,
  );

  const billingService = new BillingService(
    prisma,
    { get: () => undefined } as unknown as ConfigService,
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
  const matchWorker = new MatchRunWorker(
    prisma,
    matching,
    postings,
    new ProfileFingerprintService(prisma),
    writer,
    settlement,
    logger,
  );
  const matchRuns = new MatchRunsService(
    prisma,
    userState,
    billing,
    new JobCacheService(prisma, logger),
    settlement,
    matchWorker,
    scheduler as unknown as JobRunScheduler,
  );
  const searchRuns = new SearchRunsService(
    prisma,
    jobSearch,
    new SearchRunWorker(prisma, jobSearch, writer, matchRuns, logger),
    scheduler as unknown as JobRunScheduler,
    logger,
  );
  const feed = new JobFeedService(
    prisma,
    new ProfileFingerprintService(prisma),
    new JobsStatusService(prisma, userState, jobSearch),
    registry,
    new FeedWhereResolver(prisma, new ExchangeRatesService(prisma, logger)),
  );

  return {
    prisma,
    provider,
    jobSearch,
    postings,
    insightInvoke,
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
  async function createUser(
    options: { balanceCents?: number; freeEligible?: boolean } = {},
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
    if (options.freeEligible) {
      await h.prisma.profileItemVersion.createMany({
        data: [
          SectionType.SKILLS,
          SectionType.EXPERIENCE,
          SectionType.EDUCATION,
        ].map((section) => ({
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
    return userId;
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

    it('autoFreeMatch starts the free match on the run postings', async () => {
      const userId = await createUser({ freeEligible: true });
      await setDraft(userId, ['free chain']);

      const queued = await h.searchRuns.start(userId, { autoFreeMatch: true });
      expect(queued.freeMatch?.status).toBe('requested');
      await h.scheduler.take()();

      const done = await h.searchRuns.get(userId, queued.id);
      expect(done.freeMatch).toMatchObject({ status: 'started', reason: null });
      expect(done.freeMatch?.postingIds).toHaveLength(3);
      const matchRun = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: done.freeMatch?.matchRunId as string },
      });
      expect(matchRun.free).toBe(true);
      expect(await h.userState.isFreeMatchUsed(userId)).toBe(true);

      await h.scheduler.drain();
      expect(await chargesOf(userId)).toHaveLength(0);
      const scored = await h.matchRuns.get(userId, matchRun.id);
      expect(scored).toMatchObject({ status: 'completed', scored: 3 });
      expect(scored.charge).toMatchObject({
        free: true,
        costCents: 0,
        freeMatchUsed: true,
      });
    });

    it('keeps the started free match of a run recovered right after it started', async () => {
      const userId = await createUser({ freeEligible: true });
      await setDraft(userId, [`recovered chain ${randomUUID().slice(0, 8)}`]);
      const queued = await h.searchRuns.start(userId, { autoFreeMatch: true });
      // The search worker's lease lapses as the free match starts, and a
      // poll recovers the run before the worker has stored the outcome.
      const start = h.matchRuns.start.bind(
        h.matchRuns,
      ) as MatchRunsService['start'];
      const spy = jest
        .spyOn(h.matchRuns, 'start')
        .mockImplementation(async (...args) => {
          const matchRun = await start(...args);
          await h.prisma.jobSearchRun.update({
            where: { id: queued.id },
            data: { lease_expires_at: new Date(Date.now() - 1000) },
          });
          await h.searchRuns.recoverExpired(userId);
          return matchRun;
        });
      try {
        await h.scheduler.take()();
      } finally {
        spy.mockRestore();
      }

      const recovered = await h.searchRuns.get(userId, queued.id);
      const matchRun = await h.prisma.jobMatchRun.findFirstOrThrow({
        where: { auth0_user_id: userId },
      });
      expect(recovered).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: { status: 'started', matchRunId: matchRun.id, reason: null },
      });
      expect(recovered.freeMatch?.postingIds).toHaveLength(3);
      await h.scheduler.drain();
    });

    it('recovers a run whose free match is already claimed as unavailable, not as still available', async () => {
      const userId = await createUser({ freeEligible: true });
      await h.userState.claimFreeMatch(userId);
      const search = await h.prisma.jobSearchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'running',
          queries: ['claimed'],
          auto_free_match: true,
          lease_expires_at: new Date(Date.now() - 1000),
        },
      });

      expect(await h.searchRuns.get(userId, search.id)).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: {
          status: 'unavailable',
          matchRunId: null,
          postingIds: [],
          reason: null,
        },
      });
    });

    it('autoFreeMatch never starts a paid match when the free match is used', async () => {
      const userId = await createUser({
        balanceCents: 1000,
        freeEligible: true,
      });
      await h.userState.claimFreeMatch(userId);
      await setDraft(userId, ['used free match']);

      const queued = await h.searchRuns.start(userId, { autoFreeMatch: true });
      await h.scheduler.drain();

      const done = await h.searchRuns.get(userId, queued.id);
      expect(done.freeMatch).toMatchObject({
        status: 'unavailable',
        matchRunId: null,
        reason: 'FREE_MATCH_UNAVAILABLE',
      });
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
  });

  describe('match runs', () => {
    it('answers a second tab with 409 MATCH_IN_PROGRESS and the first run id', async () => {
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
      expect(body.code).toBe('MATCH_IN_PROGRESS');
      expect(body.details?.runId).toBe(
        (started[0] as PromiseFulfilledResult<{ id: string }>).value.id,
      );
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

    it('bills every LLM call including the insight call, exactly once', async () => {
      const userId = await createUser({ balanceCents: 1000 });
      const postingIds = await seedFeed(userId, 2);

      const queued = await h.matchRuns.start(userId, { postingIds });
      expect(queued).toMatchObject({
        status: 'queued',
        free: false,
        charge: null,
      });
      await h.scheduler.drain();

      const run = await h.prisma.jobMatchRun.findUniqueOrThrow({
        where: { id: queued.id },
      });
      const usage = run.usage as unknown as TokenUsage[];
      expect(usage).toHaveLength(3);
      expect(usage).toContainEqual({
        model: 'fast-model',
        promptTokens: INSIGHT_USAGE.input_tokens,
        completionTokens: INSIGHT_USAGE.output_tokens,
      });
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
        promptTokens: 2000 + INSIGHT_USAGE.input_tokens,
        completionTokens: 200 + INSIGHT_USAGE.output_tokens,
      });

      const states = await h.prisma.userJobState.findMany({
        where: { auth0_user_id: userId, posting_id: { in: postingIds } },
      });
      for (const state of states) {
        expect((state.match_score as { fitInsight?: string }).fitInsight).toBe(
          'A final model insight.',
        );
      }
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
      const insightCalls = h.insightInvoke.mock.calls.length;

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
        expect(h.insightInvoke.mock.calls.length).toBe(insightCalls);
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
        // Recovery charged the one recorded extraction, once.
        expect(await chargesOf(userId)).toHaveLength(1);
        expect(await balanceOf(userId)).toBeCloseTo(
          1000 - costOf([EXTRACTION_USAGE]),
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
      await h.userState.claimFreeMatch(userId);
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

      await expect(h.userState.claimFreeMatch(userId)).rejects.toBeInstanceOf(
        Prisma.PrismaClientKnownRequestError,
      );
      expect(await jobsRowsOf(userId)).toEqual([0, 0, 0, 0, 0, 0]);
    });
  });

  describe('recovery', () => {
    it('keeps a started free match the worker stores between the reads and the update of a recovery', async () => {
      const userId = await createUser({ freeEligible: true });
      const run = await h.prisma.jobSearchRun.create({
        data: {
          auth0_user_id: userId,
          status: 'running',
          queries: ['race'],
          auto_free_match: true,
          lease_expires_at: new Date(Date.now() - 1000),
        },
      });
      const started = {
        status: 'started',
        matchRunId: randomUUID(),
        postingIds: [randomUUID()],
        reason: null,
      };
      // Right after the recovery reads the claim, the (throttled) worker
      // claims the free match and stores the started outcome by id.
      const { prisma } = h;
      const racing = new Proxy(prisma, {
        get(target, property) {
          if (property !== 'jobsFreeMatchClaim') {
            return Reflect.get(target, property) as unknown;
          }
          return {
            findUnique: async (
              args: Prisma.JobsFreeMatchClaimFindUniqueArgs,
            ) => {
              const read = await target.jobsFreeMatchClaim.findUnique(args);
              await h.userState.claimFreeMatch(userId);
              await target.jobSearchRun.updateMany({
                where: { id: run.id },
                data: { free_match_outcome: started },
              });
              return read;
            },
          };
        },
      });
      const recovery = new SearchRunsService(
        racing,
        h.jobSearch,
        undefined as unknown as SearchRunWorker,
        h.scheduler as unknown as JobRunScheduler,
        { warn: jest.fn() } as unknown as LoggerService,
      );

      await recovery.recoverExpired(userId);

      expect(await h.searchRuns.get(userId, run.id)).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: started,
      });
      expect(await h.userState.isFreeMatchUsed(userId)).toBe(true);
    });

    it('only the compare-and-set winner releases the free claim of a run that used nothing', async () => {
      const userId = await createUser();
      await h.userState.claimFreeMatch(userId);
      await insertMatchRun(userId, {
        status: 'running',
        free: true,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      const release = jest.spyOn(h.userState, 'releaseFreeMatch');

      try {
        await Promise.all([
          h.settlement.recoverExpired(userId),
          h.settlement.recoverExpired(userId),
          h.settlement.recoverExpired(userId),
        ]);
        expect(release.mock.calls.filter(([id]) => id === userId)).toHaveLength(
          1,
        );
      } finally {
        release.mockRestore();
      }
      expect(await h.userState.isFreeMatchUsed(userId)).toBe(false);
      const [run] = await h.prisma.jobMatchRun.findMany({
        where: { auth0_user_id: userId },
      });
      expect((await h.matchRuns.get(userId, run.id)).charge).toMatchObject({
        free: true,
        freeMatchUsed: false,
      });
    });

    it('a free run that scored cached postings keeps the claim', async () => {
      const userId = await createUser();
      await h.userState.claimFreeMatch(userId);
      const run = await insertMatchRun(userId, {
        status: 'running',
        free: true,
        scored: 1,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });

      await h.settlement.recoverExpired(userId);

      expect(await h.userState.isFreeMatchUsed(userId)).toBe(true);
      expect((await h.matchRuns.get(userId, run.id)).charge).toMatchObject({
        free: true,
        freeMatchUsed: true,
      });
    });

    it('a free run that scored nothing but used tokens keeps the claim and says so', async () => {
      const userId = await createUser();
      await h.userState.claimFreeMatch(userId);
      const run = await insertMatchRun(userId, {
        status: 'running',
        free: true,
        usage: [EXTRACTION_USAGE],
        leaseExpiresAt: new Date(Date.now() - 1000),
      });

      const dto = await h.matchRuns.get(userId, run.id);

      expect(await h.userState.isFreeMatchUsed(userId)).toBe(true);
      expect(dto).toMatchObject({ status: 'failed', scored: 0 });
      expect(dto.charge).toMatchObject({
        free: true,
        costCents: 0,
        freeMatchUsed: true,
      });
    });

    it('recovers queued runs whose lease is NULL', async () => {
      const userId = await createUser();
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

      const searchDto = await h.searchRuns.get(userId, search.id);
      const active = await h.matchRuns.getActive(userId);

      expect(searchDto).toMatchObject({
        status: 'failed',
        error: 'INTERRUPTED',
        freeMatch: { status: 'no_results' },
      });
      expect(active).toBeNull();
      expect(
        await h.prisma.jobMatchRun.findUniqueOrThrow({
          where: { id: match.id },
        }),
      ).toMatchObject({ status: 'failed', error: 'INTERRUPTED' });
    });
  });
});
