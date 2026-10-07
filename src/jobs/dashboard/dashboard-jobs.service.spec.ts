import { HttpException, HttpStatus } from '@nestjs/common';
import { Prisma, SectionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BillingService,
  InsufficientFundsException,
} from '../../billing/billing.service';
import { TokenUsage } from '../../billing/dto/token-usage.dto';
import { CvService } from '../../cv/cv.service';
import { PrismaService } from '../../database/prisma.service';
import { LlmProxyService } from '../../llm-proxy/llm-proxy.service';
import { LoggerService } from '../../logger/logger.service';
import { JobProvider } from '../interfaces/job-provider.interface';
import { JobCacheService } from '../shared/cache/job-cache.service';
import { JobListingCacheService } from '../shared/cache/job-listing-cache.service';
import {
  extractionPromptChars,
  MAX_EXTRACTION_PROMPT_CHARS,
  RequirementExtractorService,
} from '../shared/extraction/requirement-extractor.service';
import {
  insightPromptChars,
  MatchingService,
} from '../shared/matching/matching.service';
import {
  JobMatchScore,
  MatchJobsResult,
  UserMatchProfile,
} from '../shared/matching/matching.types';
import { DeduplicationService } from '../shared/providers/deduplication.service';
import { ProviderRegistry } from '../shared/providers/provider-registry';
import {
  JobSearchService,
  PROVIDER_BUDGET_MAX_CALLS,
} from '../shared/services/job-search.service';
import { JobListing } from '../types/job.types';
import {
  DashboardJobsService,
  FREE_MATCH_JOB_LIMIT,
  MATCH_CHARGE_DESCRIPTION,
  SUGGEST_CHARGE_DESCRIPTION,
} from './dashboard-jobs.service';
import { HiddenJobsService } from './hidden-jobs.service';
import { JobMatchResultsService } from './job-match-results.service';
import { JobsBillingService } from './jobs-billing.service';
import {
  JobsUserStateService,
  LAST_SEARCH_PREFERENCE,
} from './jobs-user-state.service';
import {
  QueryBuilderService,
  suggestPromptChars,
} from './query-builder.service';

const USER = 'auth0|user-1';
const PUBLIC_TEMPLATE = '6f1c2f4e-8d2b-4c55-9a51-1d3c5b7e9f01';
const OWN_TEMPLATE = '7a2d3e4f-5b6c-4d7e-8f90-a1b2c3d4e5f6';
const FOREIGN_TEMPLATE = '8b3e4f50-6c7d-4e8f-9a01-b2c3d4e5f6a7';

function listing(id: string, overrides: Partial<JobListing> = {}): JobListing {
  return {
    id,
    source: 'fixture',
    title: `Engineer ${id}`,
    company: `Company ${id}`,
    description: `Build and ship product features at ${id} with a small team. Requires TypeScript and React.`,
    url: `https://jobs.example.com/${id}`,
    location: 'Remote',
    postedDate: new Date('2026-10-01T00:00:00.000Z'),
    ...overrides,
  };
}

function score(job: JobListing, overall: number): JobMatchScore {
  return {
    jobId: job.id,
    source: job.source,
    jobTitle: job.title,
    company: job.company,
    overall,
    mustHaveSkills: overall,
    niceToHaveSkills: overall,
    experience: overall,
    domain: overall,
    roleFit: overall,
    matchedMustHaveSkills: ['TypeScript'],
    missingMustHaveSkills: [],
    matchedNiceToHaveSkills: [],
    missingNiceToHaveSkills: [],
    fitInsight: `You fit ${job.id}.`,
  };
}

const EXTRACTION_USAGE: TokenUsage = {
  promptTokens: 2000,
  completionTokens: 200,
  model: 'quality-model',
};
const INSIGHT_USAGE: TokenUsage = {
  promptTokens: 1000,
  completionTokens: 100,
  model: 'fast-model',
};

/** Every job scored, one extraction usage per job plus one insight usage. */
function matchResult(jobs: JobListing[]): MatchJobsResult {
  return {
    matches: jobs
      .map((job, index) => score(job, 90 - index * 10))
      .sort((a, b) => b.overall - a.overall),
    failed: [],
    usage: [...jobs.map(() => EXTRACTION_USAGE), INSIGHT_USAGE],
    cachedJobs: 0,
    extractedJobs: jobs.length,
  };
}

function uniqueViolation(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });
}

type Row = Record<string, any>;

/** In-memory Prisma covering the tables these services touch. */
function createPrisma() {
  const claims = new Set<string>();
  const hidden: Row[] = [];
  const results = new Map<string, Row>();
  const state = {
    preferences: {} as unknown,
    sections: [
      SectionType.EXPERIENCE,
      SectionType.SKILLS,
      SectionType.EDUCATION,
    ] as SectionType[],
    templates: [
      { id: PUBLIC_TEMPLATE, is_public: true, auth0_user_id: null },
      { id: OWN_TEMPLATE, is_public: false, auth0_user_id: USER },
      { id: FOREIGN_TEMPLATE, is_public: false, auth0_user_id: 'auth0|other' },
    ] as Row[],
  };

  const prisma = {
    claims,
    hidden,
    results,
    state,
    appUser: {
      findUnique: jest.fn(async () => ({ preferences: state.preferences })),
    },
    profileItemVersion: {
      findMany: jest.fn(async () =>
        state.sections.map((section_type) => ({ section_type, data: {} })),
      ),
    },
    jobsFreeMatchClaim: {
      findUnique: jest.fn(async ({ where }: any) =>
        claims.has(where.auth0_user_id)
          ? { auth0_user_id: where.auth0_user_id }
          : null,
      ),
      create: jest.fn(async ({ data }: any) => {
        if (claims.has(data.auth0_user_id)) throw uniqueViolation();
        claims.add(data.auth0_user_id);
        return data;
      }),
      deleteMany: jest.fn(async ({ where }: any) => ({
        count: claims.delete(where.auth0_user_id) ? 1 : 0,
      })),
    },
    hiddenJob: {
      findUnique: jest.fn(async ({ where }: any) => {
        const id = where.auth0_user_id_source_external_job_id;
        return (
          hidden.find(
            (row) =>
              row.auth0_user_id === id.auth0_user_id &&
              row.source === id.source &&
              row.external_job_id === id.external_job_id,
          ) ?? null
        );
      }),
      count: jest.fn(
        async ({ where }: any) =>
          hidden.filter((row) => row.auth0_user_id === where.auth0_user_id)
            .length,
      ),
      findMany: jest.fn(async ({ where }: any) =>
        hidden.filter(
          (row) =>
            row.auth0_user_id === where.auth0_user_id &&
            where.external_job_id.in.includes(row.external_job_id),
        ),
      ),
      upsert: jest.fn(async ({ create }: any) => {
        const exists = hidden.some(
          (row) =>
            row.auth0_user_id === create.auth0_user_id &&
            row.source === create.source &&
            row.external_job_id === create.external_job_id,
        );
        if (!exists) hidden.push(create);
        return create;
      }),
      deleteMany: jest.fn(async ({ where }: any) => {
        const before = hidden.length;
        for (let i = hidden.length - 1; i >= 0; i--) {
          const row = hidden[i];
          if (
            row.auth0_user_id === where.auth0_user_id &&
            row.source === where.source &&
            row.external_job_id === where.external_job_id
          ) {
            hidden.splice(i, 1);
          }
        }
        return { count: before - hidden.length };
      }),
    },
    jobMatchResult: {
      upsert: jest.fn(async ({ where, create, update }: any) => {
        const id = where.auth0_user_id_source_external_job_id;
        const key = `${id.auth0_user_id}|${id.source}|${id.external_job_id}`;
        const row = results.has(key)
          ? { ...results.get(key), ...update }
          : create;
        results.set(key, row);
        return row;
      }),
      findMany: jest.fn(async ({ where }: any) =>
        [...results.values()].filter(
          (row) =>
            row.auth0_user_id === where.auth0_user_id &&
            where.external_job_id.in.includes(row.external_job_id),
        ),
      ),
    },
    template: {
      findFirst: jest.fn(async ({ where }: any) => {
        const row = state.templates.find(
          (template) =>
            template.id === where.id &&
            where.OR.some(
              (condition: Row) =>
                (condition.is_public === true && template.is_public) ||
                (condition.auth0_user_id !== undefined &&
                  condition.auth0_user_id === template.auth0_user_id),
            ),
        );
        return row ? { id: row.id } : null;
      }),
    },
    savedJobSearch: { count: jest.fn().mockResolvedValue(2) },
    savedJob: { count: jest.fn().mockResolvedValue(4) },
    cvApplication: { create: jest.fn() },
    $executeRaw: jest.fn().mockResolvedValue(1),
    $transaction: jest.fn(async (operations: Promise<unknown>[]) =>
      Promise.all(operations),
    ),
  };
  return prisma;
}

type FakePrisma = ReturnType<typeof createPrisma>;

/** A stored match row as `JobMatchResultsService.upsertMany` writes it. */
function storeResult(prisma: FakePrisma, job: JobListing, overall: number) {
  prisma.results.set(`${USER}|${job.source}|${job.id}`, {
    auth0_user_id: USER,
    source: job.source,
    external_job_id: job.id,
    job_hash: `hash-${job.id}`,
    overall,
    score: score(job, overall),
    fit_insight: `You fit ${job.id}.`,
    scored_at: new Date('2026-10-02T00:00:00.000Z'),
  });
}

/** Last `$executeRaw` write of a preference key: the parsed JSON value. */
function lastPreferenceWrite(prisma: FakePrisma, key: string): unknown {
  const call = [...prisma.$executeRaw.mock.calls]
    .reverse()
    .find((args: unknown[]) => args[1] === key);
  return call ? JSON.parse(call[2] as string) : undefined;
}

async function expectHttpError(
  promise: Promise<unknown>,
  status: number,
  code?: string,
): Promise<Record<string, any>> {
  const error: unknown = await promise.then(
    () => {
      throw new Error('expected the call to fail');
    },
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(HttpException);
  const httpError = error as HttpException;
  expect(httpError.getStatus()).toBe(status);
  const body = httpError.getResponse() as Record<string, any>;
  if (code) {
    expect(body.code).toBe(code);
  }
  return body;
}

describe('DashboardJobsService', () => {
  let prisma: FakePrisma;
  let catalog: JobListing[];
  let provider: { source: string; search: jest.Mock; getJob: jest.Mock };
  let matching: { matchJobs: jest.Mock; buildUserProfile: jest.Mock };
  let llmInvoke: jest.Mock;
  let llm: { getChatModel: jest.Mock };
  let billing: {
    calculateCostInCents: jest.Mock;
    checkSufficientBalance: jest.Mock;
    getBalance: jest.Mock;
    deductBalance: jest.Mock;
  };
  let balance: Decimal;
  let cachedHashes: Set<string>;
  let cv: { createCvDraft: jest.Mock; patchCvMetadata: jest.Mock };
  let service: DashboardJobsService;

  const logger = {
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  } as unknown as LoggerService;

  beforeEach(() => {
    prisma = createPrisma();
    catalog = ['fx-1', 'fx-2', 'fx-3', 'fx-4'].map((id) => listing(id));
    provider = {
      source: 'fixture',
      search: jest.fn(async () => [...catalog]),
      getJob: jest.fn(
        async (id: string) => catalog.find((job) => job.id === id) ?? null,
      ),
    };
    const registry = new ProviderRegistry();
    registry.register(provider as JobProvider);

    matching = {
      matchJobs: jest.fn(async (_user: string, jobs: JobListing[]) =>
        matchResult(jobs),
      ),
      buildUserProfile: jest.fn(async () => ({
        skills: ['TypeScript', 'React'],
        yearsOfExperience: 6,
        currentRoleTitle: 'Frontend Engineer',
        roleTitles: ['Frontend Engineer'],
        employers: ['Acme Payments'],
        domainKeywords: ['payments'],
      })),
    };
    llmInvoke = jest.fn(async () => ({
      content: '["ui engineer react","web developer typescript"]',
      usage_metadata: { input_tokens: 700, output_tokens: 40 },
    }));
    llm = {
      getChatModel: jest.fn((group: string) => ({
        modelName: group === 'fast' ? 'fast-model' : 'quality-model',
        invoke: llmInvoke,
      })),
    };

    balance = new Decimal(1000);
    billing = {
      // 1 cent per 1000 prompt tokens, 1 cent per 500 completion tokens.
      calculateCostInCents: jest.fn((usage: TokenUsage) =>
        new Decimal(usage.promptTokens)
          .dividedBy(1000)
          .plus(new Decimal(usage.completionTokens).dividedBy(500)),
      ),
      checkSufficientBalance: jest.fn(async (_user: string, cents: number) =>
        balance.greaterThanOrEqualTo(cents),
      ),
      getBalance: jest.fn(async () => balance),
      deductBalance: jest.fn(async () => undefined),
    };
    cachedHashes = new Set();
    const jobCache = {
      getByHashes: jest.fn(
        async (hashes: string[]) =>
          new Map(
            hashes
              .filter((hash) => cachedHashes.has(hash))
              .map((hash) => [
                hash,
                { requirements: { modelUsed: 'quality-model' } },
              ]),
          ),
      ),
    };
    const extractor = {
      hashFor: jest.fn((job: JobListing) => `hash-${job.id}`),
    };
    cv = {
      createCvDraft: jest.fn(
        async (_user: string, _template: string, name: string) => ({
          success: true,
          data: { id: 'cv-new', cv_name: name },
        }),
      ),
      patchCvMetadata: jest.fn(async () => ({
        success: true,
        data: { id: 'cv-existing', cv_name: 'My CV' },
      })),
    };

    const db = prisma as unknown as PrismaService;
    const userState = new JobsUserStateService(db, logger);
    const jobSearch = new JobSearchService(
      registry,
      new DeduplicationService(),
      db,
      logger,
      new JobListingCacheService(),
    );
    service = new DashboardJobsService(
      db,
      jobSearch,
      matching as unknown as MatchingService,
      extractor as unknown as RequirementExtractorService,
      jobCache as unknown as JobCacheService,
      cv as unknown as CvService,
      userState,
      new JobsBillingService(
        billing as unknown as BillingService,
        llm as unknown as LlmProxyService,
        logger,
      ),
      new JobMatchResultsService(db),
      new HiddenJobsService(db),
      new QueryBuilderService(
        matching as unknown as MatchingService,
        llm as unknown as LlmProxyService,
        userState,
        logger,
      ),
      logger,
    );
  });

  /** Puts the catalog into the listing cache, as a search does. */
  async function searchOnce(): Promise<void> {
    await service.search(USER, { queries: ['engineer'] });
  }

  const refs = (...ids: string[]) =>
    ids.map((jobId) => ({ source: 'fixture', jobId }));

  describe('getStatus', () => {
    it('reports free-match eligibility, counts and providers', async () => {
      await expect(service.getStatus(USER)).resolves.toEqual({
        freeMatchAvailable: true,
        freeMatchUsed: false,
        profileSectionsFilled: 3,
        profileSectionsRequired: 3,
        freeMatchJobLimit: 25,
        paidMatchJobLimit: 50,
        savedSearchesCount: 2,
        savedJobsCount: 4,
        hasPreviousSearch: false,
        lastSearch: null,
        providers: ['fixture'],
      });
      expect(llmInvoke).not.toHaveBeenCalled();
    });

    it('reports a used free match from the claim table', async () => {
      prisma.claims.add(USER);

      const status = await service.getStatus(USER);

      expect(status.freeMatchUsed).toBe(true);
      expect(status.freeMatchAvailable).toBe(false);
    });

    it('is not free with fewer than 3 filled sections', async () => {
      prisma.state.sections = [SectionType.SKILLS, SectionType.EXPERIENCE];

      const status = await service.getStatus(USER);

      expect(status.freeMatchAvailable).toBe(false);
      expect(status.profileSectionsFilled).toBe(2);
    });

    it('defaults lastSearch.filters to {} when none were stored (C7)', async () => {
      prisma.state.preferences = {
        [LAST_SEARCH_PREFERENCE]: {
          queries: ['react developer'],
          searchedAt: '2026-10-05T10:00:00.000Z',
        },
      };

      const status = await service.getStatus(USER);

      expect(status.hasPreviousSearch).toBe(true);
      expect(status.lastSearch).toEqual({
        queries: ['react developer'],
        filters: {},
        searchedAt: '2026-10-05T10:00:00.000Z',
      });
    });
  });

  describe('search', () => {
    it('collapses duplicate queries and records page 1 with filters {} (C7)', async () => {
      const response = await service.search(USER, {
        queries: ['React Dev', 'react   dev', 'vue dev'],
      });

      expect(provider.search).toHaveBeenCalledTimes(2);
      expect(response).toMatchObject({
        total: 4,
        page: 1,
        limit: 20,
        hasMore: false,
        degraded: false,
        failures: [],
        matches: {},
      });
      expect(response.jobs.map((job) => job.id)).toEqual([
        'fx-1',
        'fx-2',
        'fx-3',
        'fx-4',
      ]);
      expect(lastPreferenceWrite(prisma, LAST_SEARCH_PREFERENCE)).toEqual({
        queries: ['React Dev', 'vue dev'],
        filters: {},
        searchedAt: response.searchedAt,
      });
    });

    it('does not record pages after the first', async () => {
      const response = await service.search(USER, {
        queries: ['engineer'],
        page: 2,
        limit: 3,
      });

      expect(response.jobs.map((job) => job.id)).toEqual(['fx-4']);
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('fills matches from stored results for the returned page only', async () => {
      storeResult(prisma, catalog[0], 85);
      storeResult(prisma, catalog[3], 40);

      const response = await service.search(USER, {
        queries: ['engineer'],
        limit: 2,
      });

      expect(Object.keys(response.matches)).toEqual(['fixture:fx-1']);
      expect(response.matches['fixture:fx-1']).toMatchObject({
        overall: 85,
        tier: 'strong',
      });
    });

    it('sorts by stored score with unscored jobs last', async () => {
      storeResult(prisma, catalog[1], 50);
      storeResult(prisma, catalog[2], 95);

      const response = await service.search(USER, {
        queries: ['engineer'],
        sort: 'match',
      });

      expect(response.jobs.map((job) => job.id)).toEqual([
        'fx-3',
        'fx-2',
        'fx-1',
        'fx-4',
      ]);
    });

    it('filters by stored match tier and excludes unscored jobs', async () => {
      storeResult(prisma, catalog[0], 82);
      storeResult(prisma, catalog[1], 65);

      const response = await service.search(USER, {
        queries: ['engineer'],
        filters: { matchTier: 'strong' },
      });

      expect(response.jobs.map((job) => job.id)).toEqual(['fx-1']);
      expect(response.total).toBe(1);
      expect(lastPreferenceWrite(prisma, LAST_SEARCH_PREFERENCE)).toMatchObject(
        { filters: { matchTier: 'strong' } },
      );
    });

    it('reports a failed provider call as a reason code, never the upstream message', async () => {
      provider.search.mockRejectedValueOnce(
        new Error('ECONNREFUSED 10.0.0.12:443 api-key=secret'),
      );

      const response = await service.search(USER, { queries: ['engineer'] });

      expect(response.degraded).toBe(true);
      expect(response.failures).toEqual([
        { provider: 'fixture', query: 'engineer', reason: 'unavailable' },
      ]);
      expect(JSON.stringify(response)).not.toContain('secret');
    });

    it('answers 429 PROVIDER_BUDGET_EXCEEDED once the provider budget is spent', async () => {
      await service.search(USER, {
        queries: Array.from(
          { length: PROVIDER_BUDGET_MAX_CALLS },
          (_, i) => `query ${i}`,
        ),
      });

      await expectHttpError(
        service.search(USER, { queries: ['engineer'], refresh: true }),
        HttpStatus.TOO_MANY_REQUESTS,
        'PROVIDER_BUDGET_EXCEEDED',
      );
      expect(provider.search).toHaveBeenCalledTimes(PROVIDER_BUDGET_MAX_CALLS);
      // Cached pages stay free.
      await expect(
        service.search(USER, { queries: ['query 0'], page: 2 }),
      ).resolves.toBeDefined();
    });

    it('rejects an unregistered source filter with 400 UNKNOWN_SOURCE', async () => {
      await expectHttpError(
        service.search(USER, {
          queries: ['engineer'],
          filters: { sources: ['jsearch'] },
        }),
        HttpStatus.BAD_REQUEST,
        'UNKNOWN_SOURCE',
      );
      expect(provider.search).not.toHaveBeenCalled();
    });

    it('excludes a hidden job from later searches, and unhide restores it', async () => {
      await service.hide(USER, { source: 'fixture', jobId: 'fx-2' });
      await service.hide(USER, { source: 'fixture', jobId: 'fx-2' });
      expect(prisma.hidden).toHaveLength(1);

      const hidden = await service.search(USER, { queries: ['engineer'] });
      expect(hidden.jobs.map((job) => job.id)).toEqual([
        'fx-1',
        'fx-3',
        'fx-4',
      ]);

      await service.unhide(USER, { source: 'fixture', jobId: 'fx-2' });
      await service.unhide(USER, { source: 'fixture', jobId: 'fx-2' });

      const restored = await service.search(USER, { queries: ['engineer'] });
      expect(restored.jobs.map((job) => job.id)).toContain('fx-2');
    });

    it('rejects hiding a job from an unregistered source', async () => {
      await expectHttpError(
        service.hide(USER, { source: 'jsearch', jobId: 'x' }),
        HttpStatus.BAD_REQUEST,
        'UNKNOWN_SOURCE',
      );
    });
  });

  describe('estimate', () => {
    it('counts cached, uncached and scored jobs for the free match without any LLM or provider call', async () => {
      await searchOnce();
      cachedHashes.add('hash-fx-1');
      storeResult(prisma, catalog[1], 70);

      const estimate = await service.estimate(
        USER,
        refs('fx-1', 'fx-2', 'fx-2', 'unknown'),
      );

      expect(estimate).toEqual({
        totalJobs: 3,
        cachedJobs: 1,
        uncachedJobs: 2,
        alreadyScoredJobs: 1,
        free: true,
        freeMatchUsed: false,
        freeMatchEligible: true,
        profileSectionsFilled: 3,
        maxJobs: FREE_MATCH_JOB_LIMIT,
        estimatedCostCents: 0,
        balanceCents: 1000,
        sufficientBalance: true,
      });
      expect(provider.getJob).not.toHaveBeenCalled();
      expect(llmInvoke).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('prices a paid match: an extraction sized per uncached job, the cap default per unresolved ref, one insight call', async () => {
      await searchOnce();
      prisma.claims.add(USER);
      cachedHashes.add('hash-fx-1');
      balance = new Decimal(2.5);

      const estimate = await service.estimate(
        USER,
        refs('fx-1', 'fx-2', 'unknown'),
      );

      const priced = billing.calculateCostInCents.mock.calls.map(
        ([usage]) => usage as TokenUsage,
      );
      const tokensOf = (chars: number) =>
        Math.ceil(Math.ceil(chars / 4) * 1.25);
      expect(priced).toEqual([
        // fx-1 is cached: no extraction.
        expect.objectContaining({
          model: 'quality-model',
          promptTokens: tokensOf(extractionPromptChars(catalog[1])),
        }),
        expect.objectContaining({
          model: 'quality-model',
          promptTokens: tokensOf(MAX_EXTRACTION_PROMPT_CHARS),
        }),
        expect.objectContaining({
          model: 'fast-model',
          promptTokens: tokensOf(
            insightPromptChars([catalog[0], catalog[1], null]),
          ),
        }),
      ]);
      const total = billing.calculateCostInCents.mock.results.reduce(
        (sum, result) => sum.plus(result.value as Decimal),
        new Decimal(0),
      );
      expect(estimate).toMatchObject({
        totalJobs: 3,
        cachedJobs: 1,
        uncachedJobs: 2,
        free: false,
        maxJobs: 50,
        estimatedCostCents: total.toNumber(),
        balanceCents: 2.5,
        sufficientBalance: false,
      });
    });
  });

  describe('match', () => {
    it('runs the first match free: claims once and creates no transaction', async () => {
      await searchOnce();

      const response = await service.match(USER, refs('fx-1', 'fx-2'));

      expect(prisma.jobsFreeMatchClaim.create).toHaveBeenCalledTimes(1);
      expect(prisma.claims.has(USER)).toBe(true);
      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(response.charge).toEqual({
        free: true,
        costCents: 0,
        promptTokens: 5000,
        completionTokens: 500,
        jobsMatched: 2,
        cachedJobs: 0,
      });
      expect(response.matches.map((match) => match.jobId)).toEqual([
        'fx-1',
        'fx-2',
      ]);
      expect(response.matches[0]).toMatchObject({
        overall: 90,
        tier: 'strong',
      });
      expect(prisma.results.size).toBe(2);
    });

    it('bills the second match once, with every usage entry and the extra metadata', async () => {
      await searchOnce();
      await service.match(USER, refs('fx-1'));
      matching.matchJobs.mockImplementationOnce(async () => ({
        ...matchResult([catalog[1], catalog[2]]),
        cachedJobs: 1,
        extractedJobs: 1,
      }));

      const response = await service.match(USER, refs('fx-2', 'fx-3'));

      expect(prisma.jobsFreeMatchClaim.create).toHaveBeenCalledTimes(1);
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      // 2 x (2000/1000 + 200/500) + (1000/1000 + 100/500) = 6
      const [user, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(user).toBe(USER);
      expect(new Decimal(amount).toNumber()).toBe(6);
      expect(metadata).toEqual({
        description: MATCH_CHARGE_DESCRIPTION,
        modelName: 'quality-model,fast-model',
        promptTokens: 5000,
        completionTokens: 500,
        extra: {
          jobsMatched: 2,
          cachedJobs: 1,
          extractedJobs: 1,
          failedJobs: 0,
          model: 'quality-model,fast-model',
          usageByModel: {
            'quality-model': {
              promptTokens: 4000,
              completionTokens: 400,
              costCents: 4.8,
            },
            'fast-model': {
              promptTokens: 1000,
              completionTokens: 100,
              costCents: 1.2,
            },
          },
        },
      });
      expect(response.charge).toEqual({
        free: false,
        costCents: 6,
        promptTokens: 5000,
        completionTokens: 500,
        jobsMatched: 2,
        cachedJobs: 1,
      });
    });

    it('uses the paid path when fewer than 3 sections are filled', async () => {
      await searchOnce();
      prisma.state.sections = [SectionType.SKILLS];

      const response = await service.match(USER, refs('fx-1'));

      expect(prisma.jobsFreeMatchClaim.create).not.toHaveBeenCalled();
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      expect(response.charge.free).toBe(false);
    });

    it('rejects expectFree with 409 FREE_MATCH_UNAVAILABLE before any LLM call once the free match is used', async () => {
      await searchOnce();
      prisma.claims.add(USER);

      await expectHttpError(
        service.match(USER, refs('fx-1'), true),
        HttpStatus.CONFLICT,
        'FREE_MATCH_UNAVAILABLE',
      );
      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(llmInvoke).not.toHaveBeenCalled();
      expect(billing.deductBalance).not.toHaveBeenCalled();
    });

    it('rejects expectFree when the profile is not eligible', async () => {
      prisma.state.sections = [];

      await expectHttpError(
        service.match(USER, refs('fx-1'), true),
        HttpStatus.CONFLICT,
        'FREE_MATCH_UNAVAILABLE',
      );
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('rejects expectFree when the claim is lost to a concurrent request', async () => {
      await searchOnce();
      prisma.jobsFreeMatchClaim.create.mockRejectedValueOnce(uniqueViolation());

      await expectHttpError(
        service.match(USER, refs('fx-1'), true),
        HttpStatus.CONFLICT,
        'FREE_MATCH_UNAVAILABLE',
      );
      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(billing.deductBalance).not.toHaveBeenCalled();
    });

    it('falls back to the paid path when the claim is lost without expectFree', async () => {
      await searchOnce();
      prisma.jobsFreeMatchClaim.create.mockRejectedValueOnce(uniqueViolation());

      const response = await service.match(USER, refs('fx-1'));

      expect(response.charge.free).toBe(false);
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
    });

    it('caps the free match at 25 jobs', async () => {
      const many = Array.from({ length: FREE_MATCH_JOB_LIMIT + 1 }, (_, i) => ({
        source: 'fixture',
        jobId: `fx-${i}`,
      }));

      const body = await expectHttpError(
        service.match(USER, many),
        HttpStatus.BAD_REQUEST,
        'MATCH_LIMIT_EXCEEDED',
      );
      expect(body.details).toEqual({ maxJobs: 25 });

      await expectHttpError(
        service.match(USER, many, true),
        HttpStatus.CONFLICT,
        'FREE_MATCH_UNAVAILABLE',
      );
      expect(prisma.jobsFreeMatchClaim.create).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('fails with 402 and the shortfall before any LLM call when the balance is too low', async () => {
      await searchOnce();
      prisma.claims.add(USER);
      balance = new Decimal(1);
      const { estimatedCostCents } = await service.estimate(
        USER,
        refs('fx-1', 'fx-2'),
      );

      const error: unknown = await service
        .match(USER, refs('fx-1', 'fx-2'))
        .catch((reason: unknown) => reason);

      expect(error).toBeInstanceOf(InsufficientFundsException);
      const body = (error as HttpException).getResponse() as Record<
        string,
        any
      >;
      expect((error as HttpException).getStatus()).toBe(402);
      // The pre-check requires what match/estimate quotes.
      expect(estimatedCostCents).toBeGreaterThan(1);
      expect(body.details).toEqual({
        requiredCents: estimatedCostCents,
        availableCents: 1,
        // InsufficientFundsException subtracts in floating point.
        shortfallCents: expect.closeTo(estimatedCostCents - 1, 6),
      });
      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(billing.deductBalance).not.toHaveBeenCalled();
    });

    it('checks the balance before looking uncached refs up at the provider', async () => {
      prisma.claims.add(USER);
      balance = new Decimal(0.5);

      await expect(
        service.match(USER, refs('fx-1', 'fx-2')),
      ).rejects.toBeInstanceOf(InsufficientFundsException);
      expect(provider.getJob).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('fetches only the refs missing from the listing cache', async () => {
      await searchOnce();
      catalog.push(listing('fx-9'));

      const response = await service.match(USER, refs('fx-1', 'fx-9'));

      expect(provider.getJob).toHaveBeenCalledTimes(1);
      expect(provider.getJob.mock.calls[0][0]).toBe('fx-9');
      expect(response.matches.map((match) => match.jobId).sort()).toEqual([
        'fx-1',
        'fx-9',
      ]);
    });

    it('answers 429 PROVIDER_BUDGET_EXCEEDED before claiming when the lookups exceed the budget', async () => {
      await service.search(USER, {
        queries: Array.from(
          { length: PROVIDER_BUDGET_MAX_CALLS },
          (_, i) => `query ${i}`,
        ),
      });

      await expectHttpError(
        service.match(USER, refs('not-cached')),
        HttpStatus.TOO_MANY_REQUESTS,
        'PROVIDER_BUDGET_EXCEEDED',
      );
      expect(provider.getJob).not.toHaveBeenCalled();
      expect(prisma.jobsFreeMatchClaim.create).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('rejects a concurrent match for the same user with 409 MATCH_IN_PROGRESS', async () => {
      await searchOnce();
      let finish: (value: MatchJobsResult) => void = () => undefined;
      matching.matchJobs.mockImplementationOnce(
        () =>
          new Promise<MatchJobsResult>((resolve) => {
            finish = resolve;
          }),
      );

      const first = service.match(USER, refs('fx-1'));
      await expectHttpError(
        service.match(USER, refs('fx-2')),
        HttpStatus.CONFLICT,
        'MATCH_IN_PROGRESS',
      );

      while (matching.matchJobs.mock.calls.length === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      finish(matchResult([catalog[0]]));
      await expect(first).resolves.toMatchObject({
        charge: { jobsMatched: 1 },
      });
      await expect(service.match(USER, refs('fx-2'))).resolves.toBeDefined();
    });

    it('reports fallback extractions as EXTRACTION_FAILED, does not store them, and still bills their tokens', async () => {
      await searchOnce();
      prisma.claims.add(USER);
      matching.matchJobs.mockImplementationOnce(async () => ({
        matches: [score(catalog[0], 75)],
        failed: [catalog[1]],
        usage: [EXTRACTION_USAGE, EXTRACTION_USAGE, INSIGHT_USAGE],
        cachedJobs: 0,
        extractedJobs: 1,
      }));

      const response = await service.match(
        USER,
        refs('fx-1', 'fx-2', 'missing'),
      );

      expect(response.skipped).toEqual([
        { source: 'fixture', jobId: 'missing', reason: 'NOT_FOUND' },
        { source: 'fixture', jobId: 'fx-2', reason: 'EXTRACTION_FAILED' },
      ]);
      expect(response.matches.map((match) => match.jobId)).toEqual(['fx-1']);
      expect([...prisma.results.keys()]).toEqual([`${USER}|fixture|fx-1`]);
      const [, amount, metadata] = billing.deductBalance.mock.calls[0];
      expect(new Decimal(amount).toNumber()).toBe(6);
      expect(metadata.extra).toMatchObject({ jobsMatched: 1, failedJobs: 1 });
    });

    it('releases the free match when nothing was scored and no tokens were spent', async () => {
      await searchOnce();
      matching.matchJobs.mockImplementationOnce(async () => ({
        matches: [],
        failed: [catalog[0]],
        usage: [],
        cachedJobs: 0,
        extractedJobs: 0,
      }));

      const response = await service.match(USER, refs('fx-1'));

      expect(prisma.jobsFreeMatchClaim.create).toHaveBeenCalledTimes(1);
      expect(prisma.claims.has(USER)).toBe(false);
      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(response.charge.free).toBe(true);
    });

    it('keeps the free match used when tokens were spent even though nothing was scored', async () => {
      await searchOnce();
      matching.matchJobs.mockImplementationOnce(async () => ({
        matches: [],
        failed: [catalog[0]],
        usage: [EXTRACTION_USAGE],
        cachedJobs: 0,
        extractedJobs: 0,
      }));

      const response = await service.match(USER, refs('fx-1'));

      expect(prisma.claims.has(USER)).toBe(true);
      expect(prisma.jobsFreeMatchClaim.deleteMany).not.toHaveBeenCalled();
      expect(billing.deductBalance).not.toHaveBeenCalled();
      expect(response.charge).toMatchObject({
        free: true,
        costCents: 0,
        promptTokens: EXTRACTION_USAGE.promptTokens,
      });
    });

    it('stores no scores when the paid charge fails', async () => {
      await searchOnce();
      prisma.claims.add(USER);
      const billingDown = new Error('billing store down');
      billing.deductBalance.mockRejectedValueOnce(billingDown);

      await expect(service.match(USER, refs('fx-1', 'fx-2'))).rejects.toBe(
        billingDown,
      );
      expect(prisma.jobMatchResult.upsert).not.toHaveBeenCalled();
      expect(prisma.results.size).toBe(0);
    });

    it('releases the free match and rethrows when matching fails', async () => {
      await searchOnce();
      matching.matchJobs.mockRejectedValueOnce(new Error('profile store down'));

      await expect(service.match(USER, refs('fx-1'))).rejects.toThrow(
        'profile store down',
      );
      expect(prisma.claims.has(USER)).toBe(false);
    });

    it('skips unresolvable refs without claiming or charging anything', async () => {
      provider.getJob.mockResolvedValue(null);

      const response = await service.match(USER, refs('gone-1', 'gone-2'));

      expect(response.matches).toEqual([]);
      expect(response.skipped.map((job) => job.reason)).toEqual([
        'NOT_FOUND',
        'NOT_FOUND',
      ]);
      expect(prisma.jobsFreeMatchClaim.create).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
      // No claim was made, so the request was not "the free match".
      expect(response.charge).toEqual({
        free: false,
        costCents: 0,
        promptTokens: 0,
        completionTokens: 0,
        jobsMatched: 0,
        cachedJobs: 0,
      });
    });
  });

  describe('suggestQueries', () => {
    it('bills the actual usage of the fast model', async () => {
      const response = await service.suggestQueries(USER, [
        'UI Engineer React',
      ]);

      expect(response.suggestions).toEqual(['web developer typescript']);
      expect(llmInvoke).toHaveBeenCalledTimes(1);
      expect(billing.deductBalance).toHaveBeenCalledTimes(1);
      const [, amount, metadata] = billing.deductBalance.mock.calls[0];
      // 700/1000 + 40/500
      expect(new Decimal(amount).toNumber()).toBe(0.78);
      expect(metadata).toMatchObject({
        description: SUGGEST_CHARGE_DESCRIPTION,
        modelName: 'fast-model',
        promptTokens: 700,
        completionTokens: 40,
      });
      expect(response.charge).toEqual({
        free: false,
        costCents: 0.78,
        promptTokens: 700,
        completionTokens: 40,
      });
    });

    it('pre-checks an estimate sized from the profile and existing queries, reading the profile once', async () => {
      const existing = ['UI Engineer React', 'frontend engineer remote'];

      await service.suggestQueries(USER, existing);

      expect(matching.buildUserProfile).toHaveBeenCalledTimes(1);
      const profile = (await matching.buildUserProfile.mock.results[0]
        .value) as UserMatchProfile;
      const [estimate] = billing.calculateCostInCents.mock.calls.map(
        ([usage]) => usage as TokenUsage,
      );
      expect(estimate).toEqual({
        model: 'fast-model',
        promptTokens: Math.ceil(
          Math.ceil(suggestPromptChars(profile, existing) / 4) * 1.25,
        ),
        // 80 expected completion tokens plus 25%.
        completionTokens: 100,
      });
      expect(billing.checkSufficientBalance).toHaveBeenCalledWith(
        USER,
        (billing.calculateCostInCents.mock.results[0].value as Decimal)
          .toDecimalPlaces(4)
          .toNumber(),
      );
    });

    it('fails with 402 before calling the model when the balance is too low', async () => {
      balance = new Decimal(0);

      await expect(service.suggestQueries(USER, [])).rejects.toBeInstanceOf(
        InsufficientFundsException,
      );
      expect(llmInvoke).not.toHaveBeenCalled();
    });

    it('answers 503 without charging when the model call fails', async () => {
      llmInvoke.mockRejectedValueOnce(new Error('upstream down'));

      await expectHttpError(
        service.suggestQueries(USER, []),
        HttpStatus.SERVICE_UNAVAILABLE,
      );
      expect(billing.deductBalance).not.toHaveBeenCalled();

      // The lock was released despite the failure.
      await expect(service.suggestQueries(USER, [])).resolves.toBeDefined();
    });

    it('rejects suggestions with 409 MATCH_IN_PROGRESS while a match runs for the user', async () => {
      await searchOnce();
      let finish: (value: MatchJobsResult) => void = () => undefined;
      matching.matchJobs.mockImplementationOnce(
        () =>
          new Promise<MatchJobsResult>((resolve) => {
            finish = resolve;
          }),
      );

      const running = service.match(USER, refs('fx-1'));
      await expectHttpError(
        service.suggestQueries(USER, []),
        HttpStatus.CONFLICT,
        'MATCH_IN_PROGRESS',
      );
      expect(llmInvoke).not.toHaveBeenCalled();

      while (matching.matchJobs.mock.calls.length === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      finish(matchResult([catalog[0]]));
      await running;
      // Another user is never blocked, and the lock is released afterwards.
      await expect(
        service.suggestQueries('auth0|user-2', []),
      ).resolves.toBeDefined();
      await expect(service.suggestQueries(USER, [])).resolves.toBeDefined();
    });

    it('rejects a match with 409 MATCH_IN_PROGRESS while suggestions run for the user', async () => {
      let finish: (value: unknown) => void = () => undefined;
      llmInvoke.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );

      const running = service.suggestQueries(USER, []);
      await expectHttpError(
        service.match(USER, refs('fx-1')),
        HttpStatus.CONFLICT,
        'MATCH_IN_PROGRESS',
      );
      expect(matching.matchJobs).not.toHaveBeenCalled();

      while (llmInvoke.mock.calls.length === 0) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      finish({
        content: '["ui engineer react"]',
        usage_metadata: { input_tokens: 700, output_tokens: 40 },
      });
      await expect(running).resolves.toMatchObject({
        suggestions: ['ui engineer react'],
      });
    });
  });

  describe('buildQueries', () => {
    it('is free: no transaction even when AI queries are generated', async () => {
      const built = await service.buildQueries(USER);

      expect(built.aiQueries).toHaveLength(2);
      expect(billing.deductBalance).not.toHaveBeenCalled();
    });
  });

  describe('tailor', () => {
    const longDescription = `${'Own the design system. '.repeat(60)}\u0007Ship it.`;

    beforeEach(() => {
      catalog[0] = listing('fx-1', {
        title: 'Senior Frontend Engineer',
        company: 'Quillberry',
        description: longDescription,
      });
    });

    it('creates a new CV from a template with the full description and no application', async () => {
      const response = await service.tailor(
        USER,
        { source: 'fixture', jobId: 'fx-1' },
        { templateId: PUBLIC_TEMPLATE },
      );

      const expectedDescription = longDescription.replace('\u0007', '');
      expect(cv.createCvDraft).toHaveBeenCalledWith(
        USER,
        PUBLIC_TEMPLATE,
        'Senior Frontend Engineer at Quillberry',
        expectedDescription,
        'Senior Frontend Engineer',
        'Quillberry',
        'https://jobs.example.com/fx-1',
      );
      expect(expectedDescription.length).toBeGreaterThan(500);
      expect(response).toEqual({
        cvId: 'cv-new',
        cvName: 'Senior Frontend Engineer at Quillberry',
        created: true,
        job: {
          jobTitle: 'Senior Frontend Engineer',
          companyName: 'Quillberry',
          jobDescription: expectedDescription,
          jobPostUrl: 'https://jobs.example.com/fx-1',
        },
      });
      expect(cv.patchCvMetadata).not.toHaveBeenCalled();
      expect(prisma.cvApplication.create).not.toHaveBeenCalled();
    });

    it('creates a CV from a template the user owns', async () => {
      await service.tailor(
        USER,
        { source: 'fixture', jobId: 'fx-1' },
        { templateId: OWN_TEMPLATE },
      );

      expect(cv.createCvDraft.mock.calls[0][1]).toBe(OWN_TEMPLATE);
    });

    it.each([
      ['a private template of another user', FOREIGN_TEMPLATE],
      ['an unknown template', '9c4f5061-7d8e-4f90-a012-c3d4e5f6a7b8'],
    ])(
      'answers 404 TEMPLATE_NOT_FOUND for %s before any lookup',
      async (_label, templateId) => {
        await expectHttpError(
          service.tailor(
            USER,
            { source: 'fixture', jobId: 'fx-1' },
            { templateId },
          ),
          HttpStatus.NOT_FOUND,
          'TEMPLATE_NOT_FOUND',
        );
        expect(prisma.template.findFirst).toHaveBeenCalledWith({
          where: {
            id: templateId,
            OR: [{ is_public: true }, { auth0_user_id: USER }],
          },
          select: { id: true },
        });
        expect(cv.createCvDraft).not.toHaveBeenCalled();
        expect(provider.getJob).not.toHaveBeenCalled();
      },
    );

    it('uses the given cvName for a new CV', async () => {
      await service.tailor(
        USER,
        { source: 'fixture', jobId: 'fx-1' },
        {
          templateId: PUBLIC_TEMPLATE,
          cvName: 'Quillberry CV',
        },
      );

      expect(cv.createCvDraft.mock.calls[0][2]).toBe('Quillberry CV');
    });

    it('writes the job fields onto an existing CV and creates no application', async () => {
      const response = await service.tailor(
        USER,
        { source: 'fixture', jobId: 'fx-1' },
        { cvId: '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b' },
      );

      expect(cv.patchCvMetadata).toHaveBeenCalledWith(
        USER,
        '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b',
        {
          job_title: 'Senior Frontend Engineer',
          company_name: 'Quillberry',
          job_description: longDescription.replace('\u0007', ''),
          job_post_url: 'https://jobs.example.com/fx-1',
        },
      );
      expect(response).toMatchObject({
        cvId: 'cv-existing',
        cvName: 'My CV',
        created: false,
      });
      expect(cv.createCvDraft).not.toHaveBeenCalled();
      expect(prisma.cvApplication.create).not.toHaveBeenCalled();
    });

    it.each([
      [{}],
      [
        {
          templateId: PUBLIC_TEMPLATE,
          cvId: '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b',
        },
      ],
    ])('rejects %p with 400 TAILOR_TARGET_INVALID', async (body) => {
      await expectHttpError(
        service.tailor(USER, { source: 'fixture', jobId: 'fx-1' }, body),
        HttpStatus.BAD_REQUEST,
        'TAILOR_TARGET_INVALID',
      );
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('counts the job lookup against the provider budget', async () => {
      await service.search(USER, {
        queries: Array.from(
          { length: PROVIDER_BUDGET_MAX_CALLS },
          (_, i) => `query ${i}`,
        ),
      });

      await expectHttpError(
        service.tailor(
          USER,
          { source: 'fixture', jobId: 'not-cached' },
          { cvId: '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b' },
        ),
        HttpStatus.TOO_MANY_REQUESTS,
        'PROVIDER_BUDGET_EXCEEDED',
      );
      expect(provider.getJob).not.toHaveBeenCalled();
    });

    it('answers 404 JOB_NOT_FOUND for an unknown job', async () => {
      await expectHttpError(
        service.tailor(
          USER,
          { source: 'fixture', jobId: 'nope' },
          { cvId: '0b4f7c1e-2a3d-4e5f-8a9b-0c1d2e3f4a5b' },
        ),
        HttpStatus.NOT_FOUND,
        'JOB_NOT_FOUND',
      );
    });

    it('passes CV service errors through unchanged', async () => {
      const notFound = new HttpException('Template not found', 404);
      cv.createCvDraft.mockResolvedValueOnce({
        success: false,
        error: notFound,
      });

      await expect(
        service.tailor(
          USER,
          { source: 'fixture', jobId: 'fx-1' },
          { templateId: PUBLIC_TEMPLATE },
        ),
      ).rejects.toBe(notFound);
    });
  });
});
