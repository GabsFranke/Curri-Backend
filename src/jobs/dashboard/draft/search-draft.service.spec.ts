import { HttpException } from '@nestjs/common';
import { type JobsUserSettings, Prisma } from '@prisma/client';
import { InsufficientFundsException } from '../../../billing/billing.service';
import { PrismaService } from '../../../database/prisma.service';
import { LoggerService } from '../../../logger/logger.service';
import {
  MatchingService,
  type ModelProfile,
} from '../../shared/matching/matching.service';
import { JobSearchService } from '../../shared/services/job-search.service';
import {
  BUILD_CHARGE_DESCRIPTION,
  SUGGEST_CHARGE_DESCRIPTION,
} from '../core/jobs-dashboard.constants';
import { JobsBillingService } from '../jobs-billing.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import {
  QUERY_PROMPT_VERSION,
  QueryBuilderService,
} from '../query-builder.service';
import { SearchDraftService, toDraftFields } from './search-draft.service';

const USER = 'auth0|user-a';
const CREATED = new Date('2026-10-01T10:00:00.000Z');
const SAVED = new Date('2026-10-02T10:00:00.000Z');
/** The whole profile as the calls read it. */
const PROFILE: ModelProfile = {
  input: '<profile>\n## SKILLS\n{"skill_name":"React"}\n</profile>',
  fingerprint: 'fp-current',
  items: 1,
  hasSearchSignal: true,
};
const USAGE = { promptTokens: 300, completionTokens: 40, model: 'fast-model' };

function settings(overrides: Partial<JobsUserSettings> = {}): JobsUserSettings {
  return {
    auth0_user_id: USER,
    draft_queries: [],
    draft_filters: {},
    draft_sort: 'found',
    draft_locations: [],
    ai_query_keys: [],
    ai_query_reasons: {},
    suggest_started_at: null,
    auto_score: true,
    auto_score_limit_cents: 100,
    score_settings_updated_at: null,
    created_at: CREATED,
    updated_at: CREATED,
    ...overrides,
  };
}

function tenQueries(): string[] {
  return Array.from({ length: 10 }, (_, index) => `query number ${index}`);
}

/**
 * Prisma stand-in holding one `jobs_user_settings` row. The lock's
 * `INSERT ... ON CONFLICT DO NOTHING` creates it with
 * `updated_at = created_at`, and `update` sets `updated_at` to now unless
 * the write sets it, as Prisma's `@updatedAt` does.
 */
function createDb(initial: JobsUserSettings | null) {
  const db: { row: JobsUserSettings | null } = { row: initial };
  const copy = (): JobsUserSettings | null => (db.row ? { ...db.row } : null);
  const jobsUserSettings = {
    findUnique: jest.fn(() => Promise.resolve(copy())),
    findUniqueOrThrow: jest.fn(() => {
      const row = copy();
      return row ? Promise.resolve(row) : Promise.reject(new Error('no row'));
    }),
    update: jest.fn(({ data }: { data: Partial<JobsUserSettings> }) => {
      db.row = {
        ...(db.row as JobsUserSettings),
        updated_at: new Date(),
        ...data,
      };
      return Promise.resolve(copy());
    }),
  };
  const tx = {
    $executeRaw: jest.fn(() => {
      if (!db.row) {
        const now = new Date();
        db.row = settings({ created_at: now, updated_at: now });
      }
      return Promise.resolve(1);
    }),
    $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]),
    jobsUserSettings,
    jobMatchRun: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const prisma = {
    ...tx,
    jobsFreeMatchClaim: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  return { db, tx, prisma };
}

/** The status and body of a thrown HTTP error. */
async function httpError(promise: Promise<unknown>) {
  const error: unknown = await promise.then(
    () => undefined,
    (thrown: unknown) => thrown,
  );
  expect(error).toBeInstanceOf(HttpException);
  const http = error as HttpException;
  return { status: http.getStatus(), body: http.getResponse() };
}

describe('SearchDraftService', () => {
  let db: ReturnType<typeof createDb>['db'];
  let tx: ReturnType<typeof createDb>['tx'];
  let prisma: ReturnType<typeof createDb>['prisma'];
  let billing: {
    estimateSuggestCostCents: jest.Mock;
    assertSufficientBalance: jest.Mock;
    chargeUsage: jest.Mock;
  };
  let queryBuilder: { suggestQueries: jest.Mock };
  let matching: { readProfile: jest.Mock };
  let getPreferences: jest.SpyInstance;
  let setPreference: jest.SpyInstance;
  let jobSearch: { countProviderMisses: jest.Mock };
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let service: SearchDraftService;

  function setUp(initial: JobsUserSettings | null) {
    ({ db, tx, prisma } = createDb(initial));
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    billing = {
      estimateSuggestCostCents: jest.fn().mockReturnValue(0.25),
      assertSufficientBalance: jest.fn().mockResolvedValue(undefined),
      chargeUsage: jest.fn().mockResolvedValue({
        free: false,
        costCents: 0.12,
        promptTokens: 300,
        completionTokens: 40,
      }),
    };
    queryBuilder = {
      suggestQueries: jest.fn().mockResolvedValue({
        suggestions: [
          { query: 'ui engineer typescript', reason: 'You typed React.' },
          { query: 'frontend architect', reason: null },
        ],
        usage: USAGE,
      }),
    };
    matching = { readProfile: jest.fn().mockResolvedValue(PROFILE) };
    jobSearch = { countProviderMisses: jest.fn().mockResolvedValue(0) };
    const userState = new JobsUserStateService(
      prisma as unknown as PrismaService,
      logger as unknown as LoggerService,
    );
    getPreferences = jest
      .spyOn(userState, 'getPreferences')
      .mockResolvedValue({});
    setPreference = jest
      .spyOn(userState, 'setPreference')
      .mockResolvedValue(undefined);
    service = new SearchDraftService(
      prisma as unknown as PrismaService,
      userState,
      billing as unknown as JobsBillingService,
      queryBuilder as unknown as QueryBuilderService,
      matching as unknown as MatchingService,
      jobSearch as unknown as JobSearchService,
      logger as unknown as LoggerService,
    );
  }

  describe('get', () => {
    it('returns the defaults without creating a row when the user has none', async () => {
      setUp(null);

      await expect(service.get(USER)).resolves.toEqual({
        queries: [],
        filters: {},
        sort: 'found',
        locations: [],
        aiQueryKeys: [],
        aiQueryReasons: {},
        updatedAt: null,
        providerRequests: 0,
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(db.row).toBeNull();
    });

    it('maps the stored draft and counts the provider misses of its queries, remote filter and Locations', async () => {
      setUp(
        settings({
          draft_queries: ['react developer', 'vue developer'],
          draft_filters: { remote: true, salaryMin: 90000 },
          draft_sort: 'posted',
          draft_locations: ['AR', 'BR'],
          ai_query_keys: ['vue developer'],
          ai_query_reasons: { 'vue developer': 'You built Vue interfaces.' },
          updated_at: SAVED,
        }),
      );
      jobSearch.countProviderMisses.mockResolvedValue(3);

      await expect(service.get(USER)).resolves.toEqual({
        queries: ['react developer', 'vue developer'],
        filters: { remote: true, salaryMin: 90000 },
        sort: 'posted',
        locations: ['AR', 'BR'],
        aiQueryKeys: ['vue developer'],
        aiQueryReasons: { 'vue developer': 'You built Vue interfaces.' },
        updatedAt: SAVED.toISOString(),
        providerRequests: 3,
      });
      expect(jobSearch.countProviderMisses).toHaveBeenCalledWith(
        ['react developer', 'vue developer'],
        { remote: true, salaryMin: 90000 },
        false,
        ['AR', 'BR'],
        // Runs start from the app, so they have an end user.
        { hasClient: true },
      );
    });

    it('reports updatedAt null for a row the billed-operation lock created', async () => {
      setUp(settings());

      expect((await service.get(USER)).updatedAt).toBeNull();
    });

    it('degrades malformed columns to the defaults', () => {
      expect(
        toDraftFields(
          settings({
            draft_queries: { not: 'an array' },
            draft_filters: ['x'],
            draft_sort: 'nonsense',
            draft_locations: 'AR',
            ai_query_keys: 'x',
            ai_query_reasons: ['x'],
          }),
        ),
      ).toEqual({
        queries: [],
        filters: {},
        sort: 'found',
        locations: [],
        aiQueryKeys: [],
        aiQueryReasons: {},
      });
      // Only non-empty string reasons are read.
      expect(
        toDraftFields(
          settings({
            ai_query_reasons: { a: 'Fits.', b: 42, c: '', d: null },
          }),
        ).aiQueryReasons,
      ).toEqual({ a: 'Fits.' });
    });

    it('reads stored Locations as valid uppercase codes, each once, at most 3', () => {
      expect(
        toDraftFields(
          settings({
            draft_locations: ['ar', 'AR', 'ZZ', 42, 'BR', 'CL', 'PE'],
          }),
        ).locations,
      ).toEqual(['AR', 'BR', 'CL']);
    });
  });

  describe('put', () => {
    it('writes collapsed, deduped queries, the filters and the sort under the row lock', async () => {
      setUp(null);

      const draft = await service.put(USER, {
        queries: ['React   Developer', 'react developer', 'go developer'],
        filters: { remote: true, sources: ['fixture'] },
        sort: 'match',
      });

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(db.row).toEqual(
        expect.objectContaining({
          draft_queries: ['React Developer', 'go developer'],
          draft_filters: { remote: true, sources: ['fixture'] },
          draft_sort: 'match',
          ai_query_keys: [],
        }),
      );
      expect(draft).toEqual(
        expect.objectContaining({
          queries: ['React Developer', 'go developer'],
          filters: { remote: true, sources: ['fixture'] },
          sort: 'match',
          aiQueryKeys: [],
        }),
      );
      expect(draft.updatedAt).not.toBeNull();
    });

    it('stores every filter of the model, without empty lists', async () => {
      setUp(null);

      const draft = await service.put(USER, {
        queries: ['react developer'],
        filters: {
          seniorities: ['entry', 'mid'],
          maxYearsExperience: 3,
          datePosted: 'week',
          hideViewed: true,
          matchTiers: ['strong', 'unscored'],
          titleExcludes: ['Senior', 'Lead'],
          companies: ['Acme, Inc.'],
          locations: [],
          employmentTypes: [],
        },
      });

      const stored = {
        seniorities: ['entry', 'mid'],
        maxYearsExperience: 3,
        datePosted: 'week',
        hideViewed: true,
        matchTiers: ['strong', 'unscored'],
        titleExcludes: ['Senior', 'Lead'],
        companies: ['Acme, Inc.'],
      };
      expect(db.row?.draft_filters).toEqual(stored);
      expect(draft.filters).toEqual(stored);
    });

    it('reads a legacy stored matchTier as matchTiers', async () => {
      setUp(settings({ draft_filters: { remote: true, matchTier: 'strong' } }));

      expect((await service.get(USER)).filters).toEqual({
        remote: true,
        matchTiers: ['strong'],
      });
    });

    it('drops the AI keys of removed queries and never adds one', async () => {
      setUp(
        settings({
          draft_queries: ['react developer', 'ui engineer typescript'],
          ai_query_keys: ['ui engineer typescript'],
        }),
      );

      const kept = await service.put(USER, {
        queries: ['UI Engineer  TypeScript', 'frontend architect'],
      });
      expect(kept.aiQueryKeys).toEqual(['ui engineer typescript']);

      const dropped = await service.put(USER, {
        queries: ['frontend architect', 'react developer'],
      });
      expect(dropped.aiQueryKeys).toEqual([]);
      expect(db.row?.ai_query_keys).toEqual([]);
    });

    it('keeps the reasons of AI queries still in the draft and drops the others', async () => {
      setUp(
        settings({
          draft_queries: [
            'react developer',
            'ui engineer typescript',
            'frontend architect',
          ],
          ai_query_keys: ['ui engineer typescript', 'frontend architect'],
          ai_query_reasons: {
            'ui engineer typescript': 'You typed React interfaces.',
            'frontend architect': 'You led the frontend design.',
          },
        }),
      );

      const draft = await service.put(USER, {
        queries: ['UI Engineer TypeScript', 'react developer'],
      });

      expect(draft.aiQueryReasons).toEqual({
        'ui engineer typescript': 'You typed React interfaces.',
      });
      expect(db.row?.ai_query_reasons).toEqual({
        'ui engineer typescript': 'You typed React interfaces.',
      });

      // A query the user typed again is no longer an AI query: no reason.
      const typed = await service.put(USER, { queries: ['react developer'] });
      await service.put(USER, {
        queries: ['react developer', 'ui engineer typescript'],
      });
      expect(typed.aiQueryReasons).toEqual({});
      expect(db.row?.ai_query_reasons).toEqual({});
    });

    it('resets absent filters, keeps the current sort when none is sent, and the last write wins', async () => {
      setUp(
        settings({
          draft_queries: ['react developer'],
          draft_filters: { remote: true },
          draft_sort: 'posted',
        }),
      );

      await service.put(USER, { queries: ['first write'] });
      const draft = await service.put(USER, { queries: ['second write'] });

      expect(draft).toEqual(
        expect.objectContaining({
          queries: ['second write'],
          filters: {},
          sort: 'posted',
        }),
      );
    });

    it('stores the Locations sent and keeps the stored ones when locations is absent', async () => {
      setUp(settings({ draft_locations: ['AR'] }));

      const kept = await service.put(USER, { queries: ['react developer'] });
      expect(kept.locations).toEqual(['AR']);
      expect(db.row?.draft_locations).toEqual(['AR']);

      const replaced = await service.put(USER, {
        queries: ['react developer'],
        locations: ['BR', 'CL'],
      });
      expect(replaced.locations).toEqual(['BR', 'CL']);
      expect(db.row?.draft_locations).toEqual(['BR', 'CL']);

      const cleared = await service.put(USER, {
        queries: ['react developer'],
        locations: [],
      });
      expect(cleared.locations).toEqual([]);
      expect(db.row?.draft_locations).toEqual([]);
    });

    it('reports updatedAt after a write even when the clock is not past created_at', async () => {
      const future = new Date(Date.now() + 60_000);
      setUp(settings({ created_at: future, updated_at: future }));

      const draft = await service.put(USER, { queries: ['react developer'] });

      expect(draft.updatedAt).toBe(
        new Date(future.getTime() + 1).toISOString(),
      );
    });
  });

  describe('suggest', () => {
    it('appends the suggestions, marks them as AI and persists the draft before charging once', async () => {
      setUp(
        settings({ draft_queries: ['react developer'], updated_at: SAVED }),
      );
      let storedAtCharge: unknown;
      billing.chargeUsage.mockImplementation(() => {
        storedAtCharge = {
          queries: db.row?.draft_queries,
          aiQueryKeys: db.row?.ai_query_keys,
        };
        return Promise.resolve({
          free: false,
          costCents: 0.12,
          promptTokens: 300,
          completionTokens: 40,
        });
      });

      const result = await service.suggest(USER);

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        3,
        [],
        expect.any(Date),
        '',
      );
      expect(storedAtCharge).toEqual({
        queries: [
          'react developer',
          'ui engineer typescript',
          'frontend architect',
        ],
        aiQueryKeys: ['ui engineer typescript', 'frontend architect'],
      });
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        [USAGE],
        SUGGEST_CHARGE_DESCRIPTION,
        { suggestions: 2 },
      );
      expect(result).toEqual({
        suggestions: ['ui engineer typescript', 'frontend architect'],
        charge: {
          free: false,
          costCents: 0.12,
          promptTokens: 300,
          completionTokens: 40,
        },
        draft: expect.objectContaining({
          queries: [
            'react developer',
            'ui engineer typescript',
            'frontend architect',
          ],
          aiQueryKeys: ['ui engineer typescript', 'frontend architect'],
          // A suggestion with no reason has none in the draft.
          aiQueryReasons: { 'ui engineer typescript': 'You typed React.' },
        }),
      });
      expect(db.row?.ai_query_reasons).toEqual({
        'ui engineer typescript': 'You typed React.',
      });
      expect(db.row?.suggest_started_at).toBeNull();

      const reloaded = await service.get(USER);
      expect(reloaded.queries).toContain('frontend architect');
      expect(reloaded.updatedAt).not.toBe(SAVED.toISOString());
    });

    it('asks for min(3, 10 - queries) suggestions and pre-checks the estimate first', async () => {
      const queries = tenQueries().slice(0, 8);
      setUp(settings({ draft_queries: queries }));

      await service.suggest(USER);

      expect(billing.estimateSuggestCostCents).toHaveBeenCalledWith(
        PROFILE.input,
        queries,
        [],
        2,
        '',
      );
      expect(billing.assertSufficientBalance).toHaveBeenCalledWith(USER, 0.25);
      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        queries,
        2,
        [],
        expect.any(Date),
        '',
      );
      expect(
        billing.assertSufficientBalance.mock.invocationCallOrder[0],
      ).toBeLessThan(queryBuilder.suggestQueries.mock.invocationCallOrder[0]);
    });

    it('asks for local-language queries too for a non-English Location, within the draft cap', async () => {
      setUp(
        settings({
          draft_queries: ['react developer'],
          draft_locations: ['DE'],
        }),
      );

      await service.suggest(USER);

      // 3 English plus 1 German.
      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        4,
        ['DE'],
        expect.any(Date),
        '',
      );
      expect(billing.estimateSuggestCostCents).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        ['DE'],
        4,
        '',
      );

      const queries = tenQueries().slice(0, 7);
      setUp(settings({ draft_queries: queries, draft_locations: ['DE'] }));
      await service.suggest(USER);
      expect(queryBuilder.suggestQueries).toHaveBeenLastCalledWith(
        PROFILE.input,
        queries,
        3,
        ['DE'],
        expect.any(Date),
        '',
      );
    });

    it('asks for English only with English Locations', async () => {
      setUp(
        settings({
          draft_queries: ['react developer'],
          draft_locations: ['US', 'IN'],
        }),
      );

      await service.suggest(USER);

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        3,
        ['US', 'IN'],
        expect.any(Date),
        '',
      );
    });

    it('sends what the user is looking for, cleaned, to the estimate and the model', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));

      await service.suggest(USER, '  remote fintech\u0000 roles  ');

      expect(billing.estimateSuggestCostCents).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        [],
        3,
        'remote fintech roles',
      );
      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        3,
        [],
        expect.any(Date),
        'remote fintech roles',
      );
    });

    it('suggests from the request alone when the profile has nothing to suggest from', async () => {
      setUp(settings({ draft_queries: [] }));
      matching.readProfile.mockResolvedValue({
        ...PROFILE,
        hasSearchSignal: false,
      });

      await service.suggest(USER, 'junior data analyst');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        [],
        3,
        [],
        expect.any(Date),
        'junior data analyst',
      );
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
    });

    it('suggests from the draft searches when nothing is described and the profile is empty', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      matching.readProfile.mockResolvedValue({
        ...PROFILE,
        hasSearchSignal: false,
      });

      await service.suggest(USER);

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        ['react developer'],
        3,
        [],
        expect.any(Date),
        '',
      );
    });

    it.each([
      ['no request', undefined],
      ['a blank request', ' \u0000 '],
    ])(
      'returns 422 PROFILE_EMPTY for %s, no searches and an empty profile, with no call, no charge and the lock released',
      async (_case, request) => {
        setUp(settings({ draft_queries: [] }));
        matching.readProfile.mockResolvedValue({
          ...PROFILE,
          hasSearchSignal: false,
        });

        const { status, body } = await httpError(
          service.suggest(USER, request),
        );

        expect(status).toBe(422);
        expect(body).toEqual(
          expect.objectContaining({ code: 'PROFILE_EMPTY' }),
        );
        expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
        expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
        expect(billing.chargeUsage).not.toHaveBeenCalled();
        expect(db.row?.suggest_started_at).toBeNull();
      },
    );

    it('makes no LLM call and charges nothing for a full draft', async () => {
      setUp(settings({ draft_queries: tenQueries() }));

      const result = await service.suggest(USER);

      expect(result.suggestions).toEqual([]);
      expect(result.charge).toEqual({
        free: false,
        costCents: 0,
        promptTokens: 0,
        completionTokens: 0,
      });
      expect(result.draft.queries).toHaveLength(10);
      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(tx.jobsUserSettings.update).not.toHaveBeenCalled();
    });

    it('returns 402 before the LLM call, charges nothing and releases the lock', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      billing.assertSufficientBalance.mockRejectedValue(
        new InsufficientFundsException(0.25, 0.1),
      );

      const { status } = await httpError(service.suggest(USER));

      expect(status).toBe(402);
      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it('returns 503 on a model failure with no charge, an unchanged draft and the lock released', async () => {
      setUp(
        settings({ draft_queries: ['react developer'], updated_at: SAVED }),
      );
      queryBuilder.suggestQueries.mockRejectedValue(new Error('model down'));

      const { status } = await httpError(service.suggest(USER));

      expect(status).toBe(503);
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(db.row).toEqual(
        expect.objectContaining({
          draft_queries: ['react developer'],
          suggest_started_at: null,
          updated_at: SAVED,
        }),
      );
    });

    it('holds suggest_started_at during the model call without touching updated_at', async () => {
      setUp(
        settings({ draft_queries: ['react developer'], updated_at: SAVED }),
      );
      let duringCall: Partial<JobsUserSettings> = {};
      queryBuilder.suggestQueries.mockImplementation(() => {
        duringCall = { ...db.row };
        return Promise.resolve({ suggestions: [], usage: null });
      });

      await service.suggest(USER);

      expect(duringCall.suggest_started_at).toBeInstanceOf(Date);
      expect(duringCall.updated_at).toEqual(SAVED);
    });

    it('is not blocked by queued or running match runs, and pre-checks what they and uncharged ended runs hold', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      const active = [
        {
          status: 'running',
          free: false,
          estimated_cost_cents: new Prisma.Decimal('12.5'),
          posting_ids: [],
          skipped: [],
        },
        {
          status: 'queued',
          free: true,
          estimated_cost_cents: null,
          posting_ids: [],
          skipped: [],
        },
      ];
      const endedUncharged = [
        { free: false, estimated_cost_cents: new Prisma.Decimal(2) },
      ];
      prisma.jobMatchRun.findMany.mockImplementation(
        ({ where }: { where: { charged_at?: null } }) =>
          Promise.resolve('charged_at' in where ? endedUncharged : active),
      );

      await service.suggest(USER);

      expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
      // 0.25 for the suggestion, 12.5 for the running run, 2 for the ended
      // run whose charge has not gone through.
      expect(billing.assertSufficientBalance).toHaveBeenCalledWith(USER, 14.75);
      expect(prisma.jobMatchRun.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            status: { in: ['queued', 'running'] },
          },
        }),
      );
    });

    it('returns 409 MATCH_IN_PROGRESS while another suggestion holds the lease, and keeps it', async () => {
      const otherStart = new Date(Date.now() - 30_000);
      setUp(
        settings({
          draft_queries: ['react developer'],
          suggest_started_at: otherStart,
        }),
      );

      const { status, body } = await httpError(service.suggest(USER));

      expect(status).toBe(409);
      expect(body).toEqual(
        expect.objectContaining({
          code: 'MATCH_IN_PROGRESS',
          message:
            'A query suggestion is already running for this account. Wait for it to finish.',
          params: { variant: 'suggest' },
        }),
      );
      expect(body).not.toHaveProperty('details');
      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(db.row?.suggest_started_at).toEqual(otherStart);
    });

    it('ignores a suggestion lease older than two minutes', async () => {
      setUp(
        settings({
          draft_queries: ['react developer'],
          suggest_started_at: new Date(Date.now() - 3 * 60_000),
        }),
      );

      await service.suggest(USER);

      expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it('appends to the draft as it is after the model call, skipping queries it already has', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      queryBuilder.suggestQueries.mockImplementation(() => {
        // An autosave lands while the model runs.
        db.row = {
          ...(db.row as JobsUserSettings),
          draft_queries: ['go developer', 'Frontend Architect'],
        };
        return Promise.resolve({
          suggestions: [
            { query: 'ui engineer typescript', reason: 'You typed React.' },
            { query: 'frontend architect', reason: 'You led the frontend.' },
          ],
          usage: USAGE,
        });
      });

      const result = await service.suggest(USER);

      expect(result.suggestions).toEqual(['ui engineer typescript']);
      // The query the user typed meanwhile is theirs: no reason for it.
      expect(result.draft.aiQueryReasons).toEqual({
        'ui engineer typescript': 'You typed React.',
      });
      expect(result.draft.queries).toEqual([
        'go developer',
        'Frontend Architect',
        'ui engineer typescript',
      ]);
      expect(result.draft.aiQueryKeys).toEqual(['ui engineer typescript']);
      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        [USAGE],
        SUGGEST_CHARGE_DESCRIPTION,
        { suggestions: 1 },
      );
    });

    it('keeps the suggestions in the draft and releases the lock when the charge fails', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      billing.chargeUsage.mockRejectedValue(new Error('billing down'));

      await expect(service.suggest(USER)).rejects.toThrow('billing down');

      expect(db.row?.draft_queries).toEqual([
        'react developer',
        'ui engineer typescript',
        'frontend architect',
      ]);
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it('charges the usage of an unusable reply that yields no suggestions', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: [],
        usage: USAGE,
      });

      const result = await service.suggest(USER);

      expect(result.suggestions).toEqual([]);
      expect(result.draft.queries).toEqual(['react developer']);
      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        [USAGE],
        SUGGEST_CHARGE_DESCRIPTION,
        { suggestions: 0 },
      );
    });

    it('leaves a lease another suggestion took over after this one expired', async () => {
      setUp(settings({ draft_queries: ['react developer'] }));
      const takeover = new Date(Date.now() + 1_000);
      queryBuilder.suggestQueries.mockImplementation(() => {
        db.row = {
          ...(db.row as JobsUserSettings),
          suggest_started_at: takeover,
        };
        return Promise.resolve({ suggestions: [], usage: null });
      });

      await service.suggest(USER);

      expect(db.row?.suggest_started_at).toEqual(takeover);
    });
  });

  describe('build', () => {
    const BUILT = [
      { query: 'frontend engineer react', reason: 'You built React UIs.' },
      { query: 'ui engineer typescript', reason: null },
    ];
    const CACHE = {
      queries: ['frontend engineer react', 'web developer'],
      reasons: { 'frontend engineer react': 'You built React UIs.' },
      promptVersion: QUERY_PROMPT_VERSION,
      fingerprint: 'fp-current',
      languages: [] as string[],
      builtAt: '2026-10-13T10:00:00.000Z',
    };

    beforeEach(() => {
      setUp(
        settings({ draft_filters: { remote: true }, draft_sort: 'posted' }),
      );
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: BUILT,
        usage: USAGE,
      });
    });

    it('builds a free list from the whole profile before the free match, seeds the draft with its reasons and caches it', async () => {
      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        [],
        7,
        [],
      );
      expect(result).toEqual({
        built: {
          queries: ['frontend engineer react', 'ui engineer typescript'],
          aiQueries: ['frontend engineer react', 'ui engineer typescript'],
        },
        charge: null,
        draft: expect.objectContaining({
          queries: ['frontend engineer react', 'ui engineer typescript'],
          filters: { remote: true },
          sort: 'posted',
          aiQueryKeys: ['frontend engineer react', 'ui engineer typescript'],
          aiQueryReasons: { 'frontend engineer react': 'You built React UIs.' },
        }),
      });
      expect(setPreference).toHaveBeenCalledWith(USER, 'jobs_initial_queries', {
        queries: ['frontend engineer react', 'ui engineer typescript'],
        reasons: { 'frontend engineer react': 'You built React UIs.' },
        promptVersion: QUERY_PROMPT_VERSION,
        fingerprint: 'fp-current',
        languages: [],
        builtAt: expect.any(String),
      });
      expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(logger.log).toHaveBeenCalledWith(
        `Free query build for user ${USER}: 300 prompt + 40 completion tokens (fast-model), not billed`,
      );
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it('holds the suggest lock during the call', async () => {
      let duringCall: Partial<JobsUserSettings> = {};
      queryBuilder.suggestQueries.mockImplementation(() => {
        duringCall = { ...db.row };
        return Promise.resolve({ suggestions: BUILT, usage: USAGE });
      });

      await service.build(USER, 'seed');

      expect(duringCall.suggest_started_at).toBeInstanceOf(Date);
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it('returns the cached list of the current profile with no call and no charge', async () => {
      getPreferences.mockResolvedValue({ jobs_initial_queries: CACHE });

      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(setPreference).not.toHaveBeenCalled();
      expect(result.charge).toBeNull();
      expect(result.built.queries).toEqual(CACHE.queries);
      expect(result.draft).toEqual(
        expect.objectContaining({
          queries: CACHE.queries,
          aiQueryKeys: ['frontend engineer react', 'web developer'],
          aiQueryReasons: CACHE.reasons,
        }),
      );
    });

    it('builds again once the profile changed, or from a cache of an earlier format', async () => {
      const { languages, ...withoutLanguages } = CACHE;
      for (const cached of [
        { ...CACHE, fingerprint: 'fp-before-the-edit' },
        { profileQueries: ['react'], aiQueries: ['vue developer'] },
        withoutLanguages,
      ]) {
        setUp(settings());
        queryBuilder.suggestQueries.mockResolvedValue({
          suggestions: BUILT,
          usage: USAGE,
        });
        getPreferences.mockResolvedValue({ jobs_initial_queries: cached });

        const result = await service.build(USER, 'seed');

        expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
        expect(result.built.queries).toEqual([
          'frontend engineer react',
          'ui engineer typescript',
        ]);
      }
    });

    it('builds again from a cached list of another prompt version or of none, an empty free one too', async () => {
      const { promptVersion, ...withoutVersion } = CACHE;
      for (const cached of [
        { ...CACHE, promptVersion: promptVersion - 1 },
        withoutVersion,
        { ...withoutVersion, queries: [], reasons: {} },
      ]) {
        setUp(settings());
        queryBuilder.suggestQueries.mockResolvedValue({
          suggestions: BUILT,
          usage: USAGE,
        });
        getPreferences.mockResolvedValue({ jobs_initial_queries: cached });

        const result = await service.build(USER, 'seed');

        expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
        expect(result.built.queries).toEqual([
          'frontend engineer react',
          'ui engineer typescript',
        ]);
        // Cached again under the current version.
        expect(setPreference).toHaveBeenCalledWith(
          USER,
          'jobs_initial_queries',
          expect.objectContaining({ promptVersion: QUERY_PROMPT_VERSION }),
        );
      }
    });

    it('drops a cached query over 5 words with its reason, and serves the rest with no call', async () => {
      getPreferences.mockResolvedValue({
        jobs_initial_queries: {
          ...CACHE,
          queries: [
            'frontend developer react typescript nextjs jest',
            ...CACHE.queries,
          ],
          reasons: {
            ...CACHE.reasons,
            'frontend developer react typescript nextjs jest':
              'You know these tools.',
          },
        },
      });

      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(result.built.queries).toEqual(CACHE.queries);
      expect(result.draft).toEqual(
        expect.objectContaining({
          queries: CACHE.queries,
          aiQueryReasons: CACHE.reasons,
        }),
      );
    });

    it('builds fresh, with the new languages, once a Location adds a language since the cached list', async () => {
      setUp(settings({ draft_locations: ['DE', 'AT', 'US'] }));
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: BUILT,
        usage: USAGE,
      });
      getPreferences.mockResolvedValue({ jobs_initial_queries: CACHE });

      await service.build(USER, 'replace');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        [],
        7,
        ['DE', 'AT', 'US'],
      );
      // German once, for Germany and Austria; English is not a key.
      expect(setPreference).toHaveBeenCalledWith(
        USER,
        'jobs_initial_queries',
        expect.objectContaining({
          fingerprint: 'fp-current',
          languages: ['de'],
        }),
      );
    });

    it('serves the cached list when its languages are the draft ones, in any Location order', async () => {
      setUp(settings({ draft_locations: ['BE', 'AR'] }));
      getPreferences.mockResolvedValue({
        jobs_initial_queries: { ...CACHE, languages: ['es', 'fr', 'nl'] },
      });

      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(result.built.queries).toEqual(CACHE.queries);
    });

    it('caches an empty free build and serves it to the next free build with no call', async () => {
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: [],
        usage: USAGE,
      });

      const first = await service.build(USER, 'seed');

      expect(first.built).toEqual({ queries: [], aiQueries: [] });
      expect(setPreference).toHaveBeenCalledWith(
        USER,
        'jobs_initial_queries',
        expect.objectContaining({
          queries: [],
          reasons: {},
          fingerprint: 'fp-current',
          languages: [],
        }),
      );

      getPreferences.mockResolvedValue({
        jobs_initial_queries: { ...CACHE, queries: [], reasons: {} },
      });
      const second = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
      expect(second).toEqual(
        expect.objectContaining({
          built: { queries: [], aiQueries: [] },
          charge: null,
        }),
      );
    });

    it('is still free while some free scores are left', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        jobs_used: 24,
      });

      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
      expect(billing.assertSufficientBalance).not.toHaveBeenCalled();
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(result.charge).toBeNull();
    });

    it('ignores a cached empty list once the free scores are used: a paid build calls the model again', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        jobs_used: 25,
      });
      getPreferences.mockResolvedValue({
        jobs_initial_queries: { ...CACHE, queries: [], reasons: {} },
      });

      const result = await service.build(USER, 'seed');

      expect(queryBuilder.suggestQueries).toHaveBeenCalledTimes(1);
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
      expect(result.built.queries).toEqual([
        'frontend engineer react',
        'ui engineer typescript',
      ]);
    });

    it('once the free scores are used, pre-checks the balance and charges the actual usage once, after the draft is written', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        jobs_used: 25,
      });
      let draftAtCharge: unknown;
      billing.chargeUsage.mockImplementation(() => {
        draftAtCharge = db.row?.draft_queries;
        return Promise.resolve({
          free: false,
          costCents: 0.31,
          promptTokens: 300,
          completionTokens: 40,
        });
      });

      const result = await service.build(USER, 'seed');

      expect(billing.estimateSuggestCostCents).toHaveBeenCalledWith(
        PROFILE.input,
        [],
        [],
        7,
      );
      expect(billing.assertSufficientBalance).toHaveBeenCalledWith(USER, 0.25);
      expect(
        billing.assertSufficientBalance.mock.invocationCallOrder[0],
      ).toBeLessThan(queryBuilder.suggestQueries.mock.invocationCallOrder[0]);
      expect(billing.chargeUsage).toHaveBeenCalledTimes(1);
      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        [USAGE],
        BUILD_CHARGE_DESCRIPTION,
        { queries: 2 },
      );
      expect(draftAtCharge).toEqual([
        'frontend engineer react',
        'ui engineer typescript',
      ]);
      expect(result.charge).toEqual({
        free: false,
        costCents: 0.31,
        promptTokens: 300,
        completionTokens: 40,
      });
      // A paid list is cached too: building again is free.
      expect(setPreference).toHaveBeenCalledTimes(1);
    });

    it('returns 402 for a paid build the balance does not cover, before the call, and releases the lock', async () => {
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        jobs_used: 25,
      });
      billing.assertSufficientBalance.mockRejectedValue(
        new InsufficientFundsException(0.25, 0.1),
      );

      const { status } = await httpError(service.build(USER, 'replace'));

      expect(status).toBe(402);
      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(billing.chargeUsage).not.toHaveBeenCalled();
      expect(db.row?.suggest_started_at).toBeNull();
    });

    it.each(['seed', 'replace'] as const)(
      'returns 503 on a failed %s call: nothing charged, cached or written, and the lock released',
      async (mode) => {
        setUp(
          settings({ draft_queries: mode === 'seed' ? [] : ['go developer'] }),
        );
        prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
          jobs_used: 25,
        });
        queryBuilder.suggestQueries.mockRejectedValue(new Error('model down'));

        const { status, body } = await httpError(service.build(USER, mode));

        expect(status).toBe(503);
        expect(body).toEqual(
          expect.objectContaining({
            message:
              'Could not build searches from your profile. Try again later.',
          }),
        );
        expect(billing.chargeUsage).not.toHaveBeenCalled();
        expect(setPreference).not.toHaveBeenCalled();
        expect(db.row?.draft_queries).toEqual(
          mode === 'seed' ? [] : ['go developer'],
        );
        expect(db.row?.suggest_started_at).toBeNull();
      },
    );

    it('makes no call and returns an empty list without anything to build from', async () => {
      matching.readProfile.mockResolvedValue({
        ...PROFILE,
        hasSearchSignal: false,
      });

      const result = await service.build(USER, 'replace');

      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(result.built).toEqual({ queries: [], aiQueries: [] });
      expect(result.charge).toBeNull();
      expect(tx.jobsUserSettings.update).not.toHaveBeenCalled();
    });

    it('seed makes no call and leaves a draft that has queries unchanged', async () => {
      setUp(settings({ draft_queries: ['go developer'], updated_at: SAVED }));

      const result = await service.build(USER);

      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(tx.jobsUserSettings.update).not.toHaveBeenCalled();
      expect(result.draft.queries).toEqual(['go developer']);
    });

    it('replace overwrites the queries, keeps filters, sort and Locations, and keeps only the reasons of queries still there', async () => {
      setUp(
        settings({
          draft_queries: ['frontend architect', 'ui engineer typescript'],
          draft_filters: { salaryMin: 100000 },
          draft_sort: 'match',
          draft_locations: ['DE', 'AR'],
          ai_query_keys: ['frontend architect', 'ui engineer typescript'],
          ai_query_reasons: {
            'frontend architect': 'You led the frontend.',
            'ui engineer typescript': 'An older reason.',
          },
        }),
      );
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: BUILT,
        usage: USAGE,
      });

      const result = await service.build(USER, 'replace');

      // The draft Locations decide the languages of the queries.
      expect(queryBuilder.suggestQueries).toHaveBeenCalledWith(
        PROFILE.input,
        [],
        7,
        ['DE', 'AR'],
      );
      expect(result.draft).toEqual(
        expect.objectContaining({
          queries: ['frontend engineer react', 'ui engineer typescript'],
          filters: { salaryMin: 100000 },
          sort: 'match',
          locations: ['DE', 'AR'],
          aiQueryKeys: ['ui engineer typescript', 'frontend engineer react'],
          // A rebuilt query gets its new reason, or none.
          aiQueryReasons: { 'frontend engineer react': 'You built React UIs.' },
        }),
      );
    });

    it('writes and caches nothing for an unusable reply, and still charges a paid build its tokens', async () => {
      setUp(settings({ draft_queries: ['go developer'] }));
      prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
        jobs_used: 25,
      });
      queryBuilder.suggestQueries.mockResolvedValue({
        suggestions: [],
        usage: USAGE,
      });

      const result = await service.build(USER, 'replace');

      expect(result.built.queries).toEqual([]);
      expect(db.row?.draft_queries).toEqual(['go developer']);
      expect(setPreference).not.toHaveBeenCalled();
      expect(billing.chargeUsage).toHaveBeenCalledWith(
        USER,
        [USAGE],
        BUILD_CHARGE_DESCRIPTION,
        { queries: 0 },
      );
    });

    it('returns 409 MATCH_IN_PROGRESS while a suggestion or another build holds the lock', async () => {
      const otherStart = new Date(Date.now() - 30_000);
      setUp(settings({ suggest_started_at: otherStart }));

      const { status, body } = await httpError(service.build(USER, 'seed'));

      expect(status).toBe(409);
      expect(body).toEqual(
        expect.objectContaining({
          code: 'MATCH_IN_PROGRESS',
          message:
            'A query suggestion or build is already running for this account. Wait for it to finish.',
        }),
      );
      expect(queryBuilder.suggestQueries).not.toHaveBeenCalled();
      expect(db.row?.suggest_started_at).toEqual(otherStart);
    });
  });

  describe('applySearch', () => {
    it('copies the queries, filters, sort and AI keys into the draft', async () => {
      setUp(
        settings({ draft_queries: ['go developer'], draft_sort: 'posted' }),
      );

      const draft = await service.applySearch(USER, {
        queries: ['react developer', 'ui engineer typescript'],
        filters: { remote: true },
        sort: 'match',
        locations: ['BR'],
        aiQueryKeys: ['ui engineer typescript', 'not in the queries'],
      });

      expect(draft).toEqual(
        expect.objectContaining({
          queries: ['react developer', 'ui engineer typescript'],
          filters: { remote: true },
          sort: 'match',
          locations: ['BR'],
          aiQueryKeys: ['ui engineer typescript'],
        }),
      );
      expect(db.row?.ai_query_keys).toEqual(['ui engineer typescript']);
      expect(db.row?.draft_locations).toEqual(['BR']);
    });

    it('drops every reason: saved searches store none', async () => {
      setUp(
        settings({
          draft_queries: ['ui engineer typescript'],
          ai_query_keys: ['ui engineer typescript'],
          ai_query_reasons: { 'ui engineer typescript': 'You typed React.' },
        }),
      );

      const draft = await service.applySearch(USER, {
        queries: ['ui engineer typescript'],
        filters: null,
        sort: null,
        locations: [],
        aiQueryKeys: ['ui engineer typescript'],
      });

      expect(draft.aiQueryKeys).toEqual(['ui engineer typescript']);
      expect(draft.aiQueryReasons).toEqual({});
      expect(db.row?.ai_query_reasons).toEqual({});
    });

    it('keeps the current Locations for a search saved without any', async () => {
      setUp(settings({ draft_locations: ['AR'] }));

      const draft = await service.applySearch(USER, {
        queries: ['react developer'],
        filters: null,
        sort: null,
        locations: [],
        aiQueryKeys: [],
      });

      expect(draft.locations).toEqual(['AR']);
    });

    it('uses no filters for null and keeps the current sort for a search without one', async () => {
      setUp(
        settings({ draft_filters: { remote: true }, draft_sort: 'posted' }),
      );

      const draft = await service.applySearch(USER, {
        queries: ['react developer'],
        filters: null,
        sort: null,
        locations: [],
        aiQueryKeys: [],
      });

      expect(draft.filters).toEqual({});
      expect(draft.sort).toBe('posted');
    });
  });
});
