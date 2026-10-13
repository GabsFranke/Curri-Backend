import type { ExchangeRatesService } from '../../shared/currency/exchange-rates.service';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { JobSearchRun, Prisma } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service';
import type { JobCacheService } from '../../shared/cache/job-cache.service';
import { KEYWORD_FALLBACK_MODEL } from '../../shared/cache/job-cache.service';
import { OLD_SCORE_SUMMARY } from '../../dto/job.mappers';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/score-v3.util';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import type { JobsUserStateService } from '../jobs-user-state.service';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { buildFeedQuery, buildTermMatchQuery } from './feed-query.builder';
import {
  FacetRow,
  feedScoring,
  FeedRow,
  JobFeedService,
  toFeedFacets,
  toJobRequirementsDto,
} from './job-feed.service';
import { JobsStatusService } from './jobs-status.service';

const USER = 'auth0|user-1';
const POSTING_A = '11111111-1111-4111-8111-111111111111';
const POSTING_B = '22222222-2222-4222-8222-222222222222';
const DAY = 24 * 60 * 60 * 1000;
const LONG_DESCRIPTION = `${'Build accessible interfaces. '.repeat(40)}End.`;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY);
}

function stateRow(overrides: Partial<FeedRow> = {}): FeedRow {
  const postingId = overrides.posting_id ?? POSTING_A;
  return {
    id: `state-${postingId}`,
    auth0_user_id: USER,
    posting_id: postingId,
    first_found_at: daysAgo(0.5),
    last_found_at: daysAgo(0.5),
    last_run_id: 'run-1',
    relevance_rank: 0,
    seen_at: null,
    saved_at: null,
    hidden_at: null,
    applied_at: null,
    tailored_cv_id: null,
    tailor_started_at: null,
    match_overall: null,
    match_tier: null,
    match_score: null,
    match_scored_at: null,
    match_profile_fingerprint: null,
    match_content_hash: null,
    custom_description: null,
    custom_description_updated_at: null,
    match_reading_id: null,
    match_scorer_version: null,
    created_at: daysAgo(0.5),
    updated_at: daysAgo(0.5),
    ...overrides,
    posting: {
      id: postingId,
      source: 'fixture',
      external_id: `fx-${postingId.slice(0, 4)}`,
      title: 'Frontend Engineer',
      company: 'Quillberry',
      description: LONG_DESCRIPTION,
      description_complete: true,
      url: 'https://jobs.example.com/fx-1',
      location: 'Remote',
      is_remote: true,
      employment_type: null,
      salary_min: 90000,
      salary_max: null,
      salary_currency: 'USD',
      salary_min_usd: 90000,
      salary_max_usd: null,
      salary_period: null,
      posted_at: daysAgo(3),
      seniority: 'mid',
      min_years_experience: 3,
      country: null,
      location_restrictions: [],
      timezone_restrictions: [],
      remote_scope: 'unknown',
      expires_at: null,
      content_hash: 'hash-1',
      first_seen_at: daysAgo(3),
      last_seen_at: daysAgo(0.5),
      created_at: daysAgo(3),
      updated_at: daysAgo(0.5),
      ...overrides.posting,
    },
  };
}

const SUMMARY = 'You meet 2 of 2 must-have requirements; experience fits.';

/** A score of the current scorer, made with the reading of `fingerprint`. */
function scoredOverrides(
  fingerprint: string,
  basedOnSkillsOnly = false,
): Partial<FeedRow> {
  return {
    match_overall: 82,
    match_tier: 'strong',
    match_score: {
      version: MATCH_SCORE_VERSION,
      readingId: basedOnSkillsOnly ? null : 'reading-1',
      threshold: 0.4,
      overall: 82,
      parts: { must: 100, nice: 0, experience: 100, role: null },
      requirements: [
        {
          text: 'React',
          kind: 'must',
          core: true,
          verdict: 'met',
          via: 'exact',
          similarity: null,
          evidence: 'Built the dashboard in React.',
        },
        {
          text: 'TypeScript',
          kind: 'must',
          core: false,
          verdict: 'met',
          via: 'exact',
          similarity: null,
          evidence: null,
        },
        {
          text: 'GraphQL',
          kind: 'nice',
          core: false,
          verdict: 'missing',
          via: null,
          similarity: 0.21,
          evidence: null,
        },
      ],
      experience: {
        years: 4,
        statedYears: null,
        datedYears: 4,
        level: 'mid',
        minYears: 3,
        jobLevel: 'mid',
      },
      role: { category: null, strength: null, levelFit: 100 },
      summary: SUMMARY,
      basedOnSkillsOnly,
    },
    match_scored_at: daysAgo(0.2),
    match_profile_fingerprint: fingerprint,
    match_content_hash: 'hash-1',
    match_reading_id: basedOnSkillsOnly ? null : 'reading-1',
    match_scorer_version: MATCH_SCORER_VERSION,
  };
}

function run(startedAt: Date): JobSearchRun {
  return {
    id: 'run-1',
    status: 'completed',
    started_at: startedAt,
    finished_at: startedAt,
    created_at: startedAt,
  } as JobSearchRun;
}

type CountArgs = { where: Prisma.UserJobStateWhereInput };

/** USD per unit: USD, ARS (1500 per USD) and PLN (4 per USD) only. */
const RATES = {
  rateFor: (currency: string): Promise<number | null> =>
    Promise.resolve({ USD: 1, ARS: 1 / 1500, PLN: 0.25 }[currency] ?? null),
};

describe('JobFeedService', () => {
  let prisma: {
    userJobState: {
      findMany: jest.Mock;
      count: jest.Mock;
      findUnique: jest.Mock;
    };
    cvMetadata: { findMany: jest.Mock };
    profileReading: { findFirst: jest.Mock };
    $queryRaw: jest.Mock;
  };
  let fingerprints: { compute: jest.Mock };
  let status: { latestCompletedRun: jest.Mock };
  let jobCache: { getByHashes: jest.Mock };
  let userState: { activeRuns: jest.Mock };
  let registry: ProviderRegistry;
  let service: JobFeedService;
  let total: number;

  beforeEach(() => {
    total = 1;
    prisma = {
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn((args: CountArgs) => {
          const where = args.where;
          if ('saved_at' in where) return Promise.resolve(2);
          if ('applied_at' in where) return Promise.resolve(1);
          if ('first_found_at' in where) return Promise.resolve(4);
          if ('hidden_at' in where) return Promise.resolve(3);
          return Promise.resolve(total);
        }),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      cvMetadata: { findMany: jest.fn().mockResolvedValue([]) },
      // The user has a done profile reading.
      profileReading: {
        findFirst: jest.fn().mockResolvedValue({ id: 'reading-1' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([]),
    };
    fingerprints = { compute: jest.fn().mockResolvedValue('fp-current') };
    status = { latestCompletedRun: jest.fn().mockResolvedValue(null) };
    jobCache = { getByHashes: jest.fn().mockResolvedValue(new Map()) };
    userState = { activeRuns: jest.fn().mockResolvedValue([]) };
    registry = new ProviderRegistry();
    registry.describe({
      source: 'himalayas',
      attributionName: 'Himalayas',
      syndicationAllowed: false,
      search: jest.fn(),
      getJob: jest.fn(),
    });
    service = new JobFeedService(
      prisma as unknown as PrismaService,
      fingerprints as unknown as ProfileFingerprintService,
      status as unknown as JobsStatusService,
      registry,
      new FeedWhereResolver(
        prisma as unknown as PrismaService,
        RATES as unknown as ExchangeRatesService,
      ),
      jobCache as unknown as JobCacheService,
      userState as unknown as JobsUserStateService,
    );
  });

  describe('getFeed', () => {
    it('reads one page with the builder where/orderBy and counts the same where', async () => {
      const query = { view: 'saved' as const, sort: 'match' as const };

      await service.getFeed(USER, { ...query, page: 2, limit: 5 });

      const args = prisma.userJobState.findMany.mock.calls[0][0];
      const expected = buildFeedQuery(
        { ...query, page: 2, limit: 5 },
        { userId: USER, now: new Date() },
      );
      expect(args).toMatchObject({
        orderBy: expected.orderBy,
        skip: 5,
        take: 5,
        include: { posting: true },
      });
      expect(args.where.auth0_user_id).toBe(USER);
      expect(args.where.AND).toEqual(expected.where.AND);
      expect(prisma.userJobState.count).toHaveBeenCalledWith({
        where: args.where,
      });
    });

    it('converts a salary filter with the rate of the loaded rates', async () => {
      const rateFor = jest.spyOn(RATES, 'rateFor');

      await service.getFeed(USER, {
        salaryMin: 2_000_000,
        salaryCurrency: 'ARS',
        salaryPeriod: 'month',
      });

      expect(rateFor).toHaveBeenCalledWith('ARS');
      const args = prisma.userJobState.findMany.mock.calls[0][0];
      expect(JSON.stringify(args.where)).toContain(
        '{"salary_max_usd":{"gte":16000}}',
      );
      rateFor.mockRestore();
    });

    it('answers 400 UNKNOWN_CURRENCY when the loaded rates lack the currency', async () => {
      await expect(
        service.getFeed(USER, { salaryCurrency: 'ZZZ' }),
      ).rejects.toMatchObject({
        response: { code: 'UNKNOWN_CURRENCY', details: { currency: 'ZZZ' } },
      });
      expect(prisma.userJobState.findMany).not.toHaveBeenCalled();
    });

    it('maps rows to feed items with a snippet, state, flags and the stored match', async () => {
      const startedAt = daysAgo(1);
      status.latestCompletedRun.mockResolvedValue(run(startedAt));
      const row = stateRow({ ...scoredOverrides('fp-current') });
      prisma.userJobState.findMany.mockResolvedValue([row]);

      const response = await service.getFeed(USER, {});

      expect(response.items).toHaveLength(1);
      const [item] = response.items;
      expect(item.postingId).toBe(POSTING_A);
      expect(item.job).toMatchObject({
        id: 'fx-1111',
        source: 'fixture',
        title: 'Frontend Engineer',
        isRemote: true,
        salaryMin: 90000,
      });
      expect(item.job.description.length).toBeLessThanOrEqual(500);
      expect(item.job.description.endsWith('…')).toBe(true);
      expect(item.state).toMatchObject({
        seenAt: null,
        savedAt: null,
        tailoredCvId: null,
      });
      expect(item.isNew).toBe(true);
      expect(item.isStale).toBe(false);
      expect(item.match).toMatchObject({
        jobId: 'fx-1111',
        overall: 82,
        tier: 'strong',
        summary: SUMMARY,
        notStated: ['roleFit'],
        basedOnSkillsOnly: false,
      });
      expect(item.match?.requirements.map((r) => [r.text, r.met])).toEqual([
        ['React', true],
        ['TypeScript', true],
        ['GraphQL', false],
      ]);
      expect(item.scoreOutdated).toBe(false);
      expect(item.outdatedReason).toBeNull();
      expect(item.scorable).toBe(true);
      expect(item.providerLastSeenAt).toBe(
        row.posting.last_seen_at.toISOString(),
      );
    });

    it('adds the skill chips of the text to score and the scoring state of each item', async () => {
      const pasted = 'The full description the user pasted. '.repeat(8);
      const pastedHash = jobContentHash({
        title: 'Frontend Engineer',
        company: 'Quillberry',
        description: pasted,
      });
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow(),
        stateRow({ posting_id: POSTING_B, custom_description: pasted }),
      ]);
      jobCache.getByHashes.mockResolvedValue(
        new Map([
          [
            'hash-1',
            {
              requirements: {
                mustHaveSkills: ['React', 'TypeScript'],
                niceToHaveSkills: ['GraphQL'],
                minYearsExperience: 3,
                seniorityLevel: 'mid',
                modelUsed: 'quality-model',
              },
            },
          ],
        ]),
      );
      userState.activeRuns.mockResolvedValue([
        {
          id: 'run-q',
          status: 'queued',
          posting_ids: [POSTING_B],
          skipped: [],
          started_at: null,
        },
      ]);

      const [plain, custom] = (await service.getFeed(USER, {})).items;

      expect(jobCache.getByHashes).toHaveBeenCalledWith(['hash-1', pastedHash]);
      expect(userState.activeRuns).toHaveBeenCalledWith(prisma, USER);
      expect(plain).toMatchObject({
        requirements: {
          mustHaveSkills: ['React', 'TypeScript'],
          niceToHaveSkills: ['GraphQL'],
          minYearsExperience: 3,
          seniority: 'mid',
        },
        scoring: null,
        scoringRunId: null,
      });
      // The pasted text has no cached extraction yet.
      expect(custom).toMatchObject({
        requirements: null,
        scoring: 'queued',
        scoringRunId: 'run-q',
      });
    });

    it('reads no runs or cache for an empty page', async () => {
      await service.getFeed(USER, {});

      expect(userState.activeRuns).not.toHaveBeenCalled();
    });

    it('flags an outdated score, a stale posting and a seen posting', async () => {
      status.latestCompletedRun.mockResolvedValue(run(daysAgo(1)));
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({
          ...scoredOverrides('fp-old'),
          seen_at: daysAgo(0.1),
          posting: { posted_at: daysAgo(45) } as FeedRow['posting'],
        }),
      ]);

      const [item] = (await service.getFeed(USER, {})).items;

      expect(item.scoreOutdated).toBe(true);
      expect(item.outdatedReason).toBe('profile');
      expect(item.isStale).toBe(true);
      expect(item.isNew).toBe(false);
    });

    it('maps a score of the old scorer to its overall and tier, outdated for the scorer', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({
          match_overall: 74,
          match_tier: 'moderate',
          match_score: {
            overall: 74,
            mustHaveSkills: 90,
            domain: 70,
            matchedMustHaveSkills: ['react'],
            fitInsight: 'Strong React match.',
          },
          match_scored_at: daysAgo(3),
          match_profile_fingerprint: 'fp-old-format',
          match_content_hash: 'hash-1',
        }),
      ]);

      const [item] = (await service.getFeed(USER, {})).items;

      expect(item.match).toMatchObject({
        overall: 74,
        tier: 'moderate',
        parts: [],
        requirements: [],
        experience: null,
        summary: OLD_SCORE_SUMMARY,
      });
      expect(item.scoreOutdated).toBe(true);
      expect(item.outdatedReason).toBe('scorer');
    });

    it('marks a score from the Skills section only outdated once a reading exists', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({ ...scoredOverrides('fp-current', true) }),
      ]);

      const [withReading] = (await service.getFeed(USER, {})).items;
      prisma.profileReading.findFirst.mockResolvedValue(null);
      const [withoutReading] = (await service.getFeed(USER, {})).items;

      expect(withReading.match?.basedOnSkillsOnly).toBe(true);
      expect(withReading.outdatedReason).toBe('profile');
      expect(withoutReading.outdatedReason).toBeNull();
      expect(prisma.profileReading.findFirst).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, status: 'done' },
        select: { id: true },
      });
    });

    it('flags a posting past its expiry date as stale', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({
          posting: { expires_at: daysAgo(1) } as FeedRow['posting'],
        }),
      ]);

      const [item] = (await service.getFeed(USER, {})).items;

      expect(item.isStale).toBe(true);
      expect(item.job.expiresAt).toEqual(expect.any(String));
    });

    it('maps the reach and the listing terms of the posting source', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow(),
        stateRow({
          posting_id: POSTING_B,
          posting: {
            source: 'himalayas',
            url: 'https://himalayas.app/companies/acme/jobs/dev',
            location_restrictions: ['AR', 'BR'],
            timezone_restrictions: [-3],
            remote_scope: 'restricted',
            expires_at: new Date('2026-12-01T00:00:00.000Z'),
          } as FeedRow['posting'],
        }),
      ]);

      const [fixture, himalayas] = (await service.getFeed(USER, {})).items;

      expect(fixture.job).toMatchObject({
        locationRestrictions: [],
        timezoneRestrictions: [],
        remoteScope: 'unknown',
        expiresAt: null,
        attribution: null,
        syndicationAllowed: true,
      });
      expect(himalayas.job).toMatchObject({
        locationRestrictions: ['AR', 'BR'],
        timezoneRestrictions: [-3],
        remoteScope: 'restricted',
        expiresAt: '2026-12-01T00:00:00.000Z',
        attribution: {
          name: 'Himalayas',
          url: 'https://himalayas.app/companies/acme/jobs/dev',
        },
        syndicationAllowed: false,
      });
    });

    it('an unscored posting has no match and is never outdated', async () => {
      prisma.userJobState.findMany.mockResolvedValue([stateRow()]);

      const [item] = (await service.getFeed(USER, {})).items;

      expect(item.match).toBeNull();
      expect(item.scoreOutdated).toBe(false);
      expect(item.outdatedReason).toBeNull();
    });

    it('counts saved, applied, hidden and new independently of the view and filters', async () => {
      const startedAt = daysAgo(1);
      status.latestCompletedRun.mockResolvedValue(run(startedAt));

      const response = await service.getFeed(USER, {
        view: 'hidden',
        remote: true,
        matchTiers: ['weak'],
        titleIncludes: ['react'],
      });

      expect(response.counts).toEqual({
        new: 4,
        saved: 2,
        applied: 1,
        hidden: 3,
      });
      const wheres = prisma.userJobState.count.mock.calls.map(
        ([args]: [CountArgs]) => args.where,
      );
      expect(wheres).toEqual(
        expect.arrayContaining([
          { auth0_user_id: USER, saved_at: { not: null } },
          { auth0_user_id: USER, applied_at: { not: null } },
          { auth0_user_id: USER, hidden_at: { not: null } },
          {
            auth0_user_id: USER,
            first_found_at: { gte: startedAt },
            seen_at: null,
            hidden_at: null,
          },
        ]),
      );
    });

    it('makes no raw query without a free-text filter', async () => {
      await service.getFeed(USER, {
        remote: true,
        seniorities: ['senior'],
        titleIncludes: [],
      });

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(JSON.stringify(where)).not.toContain('posting_id');
    });

    it('resolves the free-text filters with one raw query and keeps only its ids', async () => {
      const query = {
        titleIncludes: ['React'],
        titleExcludes: ['Senior'],
        keywordExcludes: ['ruby'],
        companies: ['Acme, Inc.'],
      };
      prisma.$queryRaw.mockResolvedValue([
        { posting_id: POSTING_A },
        { posting_id: POSTING_B },
      ]);

      await service.getFeed(USER, query);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      const [sql] = prisma.$queryRaw.mock.calls[0] as [Prisma.Sql];
      const expected = buildTermMatchQuery(USER, query, new Date());
      expect(sql.text).toBe(expected?.text);
      // [user, the 60-day bound of view all measured from the request, patterns]
      expect(sql.values).toEqual([
        USER,
        expect.any(Date),
        ...(expected?.values.slice(2) ?? []),
      ]);
      expect(
        Math.abs((sql.values[1] as Date).getTime() - daysAgo(60).getTime()),
      ).toBeLessThan(60_000);
      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(where.AND).toContainEqual({
        posting_id: { in: [POSTING_A, POSTING_B] },
      });
      expect(prisma.userJobState.count).toHaveBeenCalledWith({ where });
    });

    it('free-text filters that match nothing leave an empty page', async () => {
      prisma.$queryRaw.mockResolvedValue([]);

      await service.getFeed(USER, { locations: ['Atlantis'] });

      const { where } = prisma.userJobState.findMany.mock.calls[0][0];
      expect(where.AND).toContainEqual({ posting_id: { in: [] } });
    });

    it('without a finished run nothing is new and the new count makes no query', async () => {
      prisma.userJobState.findMany.mockResolvedValue([stateRow()]);

      const response = await service.getFeed(USER, {});

      expect(response.counts.new).toBe(0);
      expect(response.items[0].isNew).toBe(false);
      expect(prisma.userJobState.count).toHaveBeenCalledTimes(4);
    });

    it('computes the profile fingerprint once per request', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({ ...scoredOverrides('fp-current') }),
        stateRow({ posting_id: POSTING_B, ...scoredOverrides('fp-current') }),
      ]);

      await service.getFeed(USER, {});

      expect(fingerprints.compute).toHaveBeenCalledTimes(1);
      expect(fingerprints.compute).toHaveBeenCalledWith(USER);
    });

    it('reports tailoredCvId only while the CV still exists for the user', async () => {
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow({ tailored_cv_id: 'cv-kept' }),
        stateRow({ posting_id: POSTING_B, tailored_cv_id: 'cv-deleted' }),
      ]);
      prisma.cvMetadata.findMany.mockResolvedValue([{ id: 'cv-kept' }]);

      const response = await service.getFeed(USER, {});

      expect(prisma.cvMetadata.findMany).toHaveBeenCalledWith({
        where: { id: { in: ['cv-kept', 'cv-deleted'] }, auth0_user_id: USER },
        select: { id: true },
      });
      expect(response.items.map((item) => item.state.tailoredCvId)).toEqual([
        'cv-kept',
        null,
      ]);
    });

    it('makes no CV query when no row was tailored', async () => {
      prisma.userJobState.findMany.mockResolvedValue([stateRow()]);

      await service.getFeed(USER, {});

      expect(prisma.cvMetadata.findMany).not.toHaveBeenCalled();
    });

    it('reports paging: hasMore while rows remain', async () => {
      total = 3;
      prisma.userJobState.findMany.mockResolvedValue([
        stateRow(),
        stateRow({ posting_id: POSTING_B }),
      ]);

      const response = await service.getFeed(USER, { page: 1, limit: 2 });

      expect(response).toMatchObject({
        total: 3,
        page: 1,
        limit: 2,
        hasMore: true,
      });
    });

    it('a page past the end returns no items and hasMore false', async () => {
      total = 3;

      const response = await service.getFeed(USER, { page: 5, limit: 2 });

      expect(prisma.userJobState.findMany.mock.calls[0][0]).toMatchObject({
        skip: 8,
        take: 2,
      });
      expect(response).toMatchObject({
        items: [],
        total: 3,
        page: 5,
        hasMore: false,
      });
    });
  });

  describe('getFacets', () => {
    it('reads the view rows (view condition only) with the faceted columns', async () => {
      prisma.userJobState.findMany.mockResolvedValue([stateRow()]);

      const facets = await service.getFacets(USER, 'saved');

      expect(prisma.userJobState.findMany).toHaveBeenCalledWith({
        where: { auth0_user_id: USER, saved_at: { not: null } },
        select: {
          match_tier: true,
          posting: {
            select: {
              is_remote: true,
              employment_type: true,
              seniority: true,
              salary_min: true,
              salary_max: true,
              company: true,
              location: true,
              country: true,
              location_restrictions: true,
              remote_scope: true,
            },
          },
        },
      });
      expect(facets.total).toBe(1);
      expect(prisma.userJobState.count).not.toHaveBeenCalled();
    });

    it('defaults to view all', async () => {
      await service.getFacets(USER);

      expect(prisma.userJobState.findMany.mock.calls[0][0].where).toEqual({
        auth0_user_id: USER,
        hidden_at: null,
      });
    });
  });

  describe('getDetail', () => {
    it('returns the posting with the full description', async () => {
      prisma.userJobState.findUnique.mockResolvedValue(
        stateRow({ ...scoredOverrides('fp-current') }),
      );

      const { item } = await service.getDetail(USER, POSTING_A);

      expect(prisma.userJobState.findUnique).toHaveBeenCalledWith({
        where: {
          auth0_user_id_posting_id: {
            auth0_user_id: USER,
            posting_id: POSTING_A,
          },
        },
        include: { posting: true },
      });
      expect(item.job.description).toBe(LONG_DESCRIPTION);
      expect(item.match?.overall).toBe(82);
      expect(item.scoreOutdated).toBe(false);
    });

    it('says whether the job can be scored: never an excerpt without its full description pasted', async () => {
      const excerpt = stateRow();
      excerpt.posting.description_complete = false;
      prisma.userJobState.findUnique.mockResolvedValue(excerpt);
      expect((await service.getDetail(USER, POSTING_A)).item.scorable).toBe(
        false,
      );

      prisma.userJobState.findUnique.mockResolvedValue({
        ...excerpt,
        custom_description: LONG_DESCRIPTION,
      });
      expect((await service.getDetail(USER, POSTING_A)).item.scorable).toBe(
        true,
      );

      const tooShort = stateRow();
      tooShort.posting.description = 'Senior React developer, remote.';
      prisma.userJobState.findUnique.mockResolvedValue(tooShort);
      expect((await service.getDetail(USER, POSTING_A)).item.scorable).toBe(
        false,
      );

      prisma.userJobState.findUnique.mockResolvedValue(stateRow());
      expect((await service.getDetail(USER, POSTING_A)).item.scorable).toBe(
        true,
      );
    });

    it('answers 404 JOB_NOT_FOUND when the posting is not in the user feed', async () => {
      const error = await service
        .getDetail(USER, POSTING_B)
        .catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'JOB_NOT_FOUND',
      });
    });

    it('reports a deleted tailored CV as null', async () => {
      prisma.userJobState.findUnique.mockResolvedValue(
        stateRow({ tailored_cv_id: 'cv-deleted' }),
      );

      const { item } = await service.getDetail(USER, POSTING_A);

      expect(item.state.tailoredCvId).toBeNull();
    });

    it('adds the skill chips and the scoring state too', async () => {
      prisma.userJobState.findUnique.mockResolvedValue(stateRow());
      userState.activeRuns.mockResolvedValue([
        {
          id: 'run-r',
          status: 'running',
          posting_ids: [POSTING_A],
          skipped: [],
          started_at: daysAgo(0.01),
        },
      ]);

      const { item } = await service.getDetail(USER, POSTING_A);

      expect(item).toMatchObject({
        requirements: null,
        scoring: 'scoring',
        scoringRunId: 'run-r',
      });
    });
  });
});

describe('feedScoring', () => {
  const started = new Date('2026-10-10T10:00:00.000Z');
  const runs = [
    {
      id: 'queued',
      status: 'queued',
      posting_ids: ['q'],
      skipped: [],
      started_at: null,
    },
    {
      id: 'running',
      status: 'running',
      posting_ids: ['waiting', 'scored-before', 'scored-now', 'failed'],
      skipped: [{ postingId: 'failed', reason: 'EXTRACTION_FAILED' }],
      started_at: started,
    },
  ];
  const row = (posting_id: string, scoredAt: Date | null = null) => ({
    posting_id,
    match_scored_at: scoredAt,
  });

  it('is queued, scoring until scored by the running run, else absent', () => {
    const scoring = feedScoring(runs, [
      row('q'),
      row('waiting'),
      row('scored-before', new Date(started.getTime() - 1000)),
      row('scored-now', new Date(started.getTime() + 1000)),
      row('failed'),
      row('elsewhere'),
    ]);

    expect(Object.fromEntries(scoring)).toEqual({
      q: { scoring: 'queued', runId: 'queued' },
      waiting: { scoring: 'scoring', runId: 'running' },
      'scored-before': { scoring: 'scoring', runId: 'running' },
    });
  });
});

describe('toJobRequirementsDto', () => {
  it('maps a model extraction and leaves a keyword fallback out', () => {
    const entry = (modelUsed: string) =>
      ({
        requirements: {
          mustHaveSkills: ['Go'],
          niceToHaveSkills: [],
          minYearsExperience: 0,
          seniorityLevel: 'senior',
          modelUsed,
        },
      }) as unknown as Parameters<typeof toJobRequirementsDto>[0];

    expect(toJobRequirementsDto(entry('quality-model'))).toEqual({
      mustHaveSkills: ['Go'],
      niceToHaveSkills: [],
      minYearsExperience: 0,
      seniority: 'senior',
    });
    expect(toJobRequirementsDto(entry(KEYWORD_FALLBACK_MODEL))).toBeNull();
    expect(toJobRequirementsDto(undefined)).toBeNull();
  });
});

describe('toFeedFacets', () => {
  function facetRow(
    posting: Partial<FacetRow['posting']> = {},
    matchTier: string | null = null,
  ): FacetRow {
    return {
      match_tier: matchTier,
      posting: {
        is_remote: false,
        employment_type: null,
        seniority: 'mid',
        salary_min: null,
        salary_max: null,
        company: 'Acme',
        location: 'Lisbon',
        country: null,
        location_restrictions: [],
        remote_scope: null,
        ...posting,
      },
    };
  }

  it('reports every key with 0 for no rows', () => {
    expect(toFeedFacets([])).toEqual({
      total: 0,
      workplace: { remote: 0, onsite: 0 },
      employmentTypes: { FULLTIME: 0, PARTTIME: 0, CONTRACTOR: 0, INTERN: 0 },
      seniorities: {
        intern: 0,
        entry: 0,
        mid: 0,
        senior: 0,
        lead: 0,
        director: 0,
      },
      withSalary: 0,
      matchTiers: { strong: 0, moderate: 0, weak: 0, unscored: 0 },
      worldwide: 0,
      reachUnknown: 0,
      companies: [],
      locations: [],
      countries: [],
    });
  });

  it('counts countries (restricted per listed code plus on-site per country), worldwide and unknown reach', () => {
    const facets = toFeedFacets([
      facetRow({
        is_remote: true,
        remote_scope: 'restricted',
        location_restrictions: ['AR', 'BR', 'AR'],
      }),
      facetRow({
        is_remote: true,
        remote_scope: 'restricted',
        location_restrictions: ['BR'],
      }),
      facetRow({ is_remote: true, remote_scope: 'worldwide' }),
      facetRow({ is_remote: true, remote_scope: 'worldwide', country: 'US' }),
      facetRow({ is_remote: true, remote_scope: 'unknown' }),
      facetRow({ country: 'AR' }),
      facetRow({ country: 'TX' }),
      facetRow({ country: null }),
    ]);

    expect(facets.countries).toEqual([
      { value: 'AR', count: 2 },
      { value: 'BR', count: 2 },
    ]);
    expect(facets.worldwide).toBe(2);
    expect(facets.reachUnknown).toBe(1);
  });

  it('counts workplace, employment types, seniorities, salary and match tiers', () => {
    const facets = toFeedFacets([
      facetRow(
        {
          is_remote: true,
          employment_type: 'FULLTIME',
          seniority: 'senior',
          salary_max: 1,
        },
        'strong',
      ),
      facetRow(
        {
          is_remote: true,
          employment_type: 'FULLTIME',
          seniority: null,
          salary_min: 1,
        },
        'weak',
      ),
      facetRow(
        { employment_type: 'CONTRACTOR', seniority: 'lead' },
        'moderate',
      ),
      facetRow({ employment_type: 'FULLTIME, PARTTIME', seniority: 'intern' }),
      facetRow({ employment_type: 'INTERN', seniority: 'director' }, 'unknown'),
    ]);

    expect(facets).toMatchObject({
      total: 5,
      workplace: { remote: 2, onsite: 3 },
      employmentTypes: { FULLTIME: 2, PARTTIME: 0, CONTRACTOR: 1, INTERN: 1 },
      seniorities: {
        intern: 1,
        entry: 0,
        mid: 1,
        senior: 1,
        lead: 1,
        director: 1,
      },
      withSalary: 2,
      matchTiers: { strong: 1, moderate: 1, weak: 1, unscored: 1 },
    });
  });

  it('lists companies and locations by count desc then value asc, without blanks or remote', () => {
    const facets = toFeedFacets([
      facetRow({ company: 'Globex', location: 'Remote' }),
      facetRow({ company: 'Acme', location: 'remote ' }),
      facetRow({ company: 'Globex', location: 'Location Not Specified' }),
      facetRow({ company: '', location: '' }),
      facetRow({ company: '  ', location: 'Berlin' }),
      facetRow({ company: 'Initech', location: 'Lisbon' }),
      facetRow({ company: 'Acme', location: 'Lisbon' }),
      facetRow({ company: 'acme', location: 'Remote (US)' }),
    ]);

    expect(facets.companies).toEqual([
      { value: 'Acme', count: 2 },
      { value: 'Globex', count: 2 },
      { value: 'Initech', count: 1 },
      { value: 'acme', count: 1 },
    ]);
    expect(facets.locations).toEqual([
      { value: 'Lisbon', count: 2 },
      { value: 'Berlin', count: 1 },
      { value: 'Remote (US)', count: 1 },
    ]);
  });

  it('keeps the top 100 values', () => {
    const rows = Array.from({ length: 120 }, (_v, i) =>
      facetRow({ company: `Company ${String(i).padStart(3, '0')}` }),
    );
    rows.push(facetRow({ company: 'Company 119' }));

    const { companies } = toFeedFacets(rows);

    expect(companies).toHaveLength(100);
    expect(companies[0]).toEqual({ value: 'Company 119', count: 2 });
    expect(companies[1]).toEqual({ value: 'Company 000', count: 1 });
    expect(companies[99].value).toBe('Company 098');
  });
});
