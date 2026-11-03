/**
 * Real-database checks of the feed: every view, date rule, filter and sort
 * of `buildFeedQuery` run as SQL through Prisma (relation filters, `nulls:
 * 'last'`, the COALESCE salary rule), the whole-word matching of the
 * free-text filters in Postgres, the facets, the seniority backfill and
 * upsert classification, the flags and counts, the state mutations and the
 * tailor claim on real timestamps, and who can apply (location contract
 * 1.6: eligibility filters, reach facets, stale by expiry, the reach
 * columns' types), salaries in USD (the exchange-rate recompute and the
 * USD salary filter), a posting no search or board has returned for weeks
 * (not stale: only its age and expiry make one), and the company stacks (stacked pages
 * and the rest of one stack, timed over 2,000 rows).
 *
 * Not part of the default suite (the file name does not end in
 * `.spec.ts`). Run it against the throwaway database only:
 *
 *   JOBS_FEED_TEST_DATABASE_URL=postgresql://curri:curri@localhost:5899/curri_jobs_test \
 *     npx jest src/jobs/dashboard/feed --testRegex='db-spec\.ts$' --coverage=false --runInBand
 *
 * Every row it writes belongs to its own random users and provider sources,
 * and is deleted afterwards. No LLM or job provider is called.
 */
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { createServer } from 'http';
import type { AddressInfo } from 'net';
import { join } from 'path';
import { HttpException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';
import { prismaAdapter } from '../../../database/prisma-adapter';
import type { CvService } from '../../../cv/cv.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import {
  EXCHANGE_RATES_LOCK_KEY,
  ExchangeRatesService,
} from '../../shared/currency/exchange-rates.service';
import { JobPostingsService } from '../../shared/postings/job-postings.service';
import { PostingBackfillService } from '../../shared/postings/posting-backfill.service';
import { ProviderRegistry } from '../../shared/providers/provider-registry';
import type { JobSearchService } from '../../shared/services/job-search.service';
import { JobCacheService } from '../../shared/cache/job-cache.service';
import { FeedWhereResolver } from '../core/feed-where.resolver';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
} from '../../shared/matching/match-judge.reply';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { FeedItemDto, FeedQueryDto, FeedSort } from './dto/feed.dto';
import { buildTermMatchQuery } from './feed-query.builder';
import { JobFeedService } from './job-feed.service';
import { JobStatesService } from './job-states.service';
import { JobTailorService } from './job-tailor.service';
import { JobsStatusService } from './jobs-status.service';

const DB_URL = process.env.JOBS_FEED_TEST_DATABASE_URL ?? '';
if (!DB_URL.includes('5899/curri_jobs_test')) {
  throw new Error(
    'Set JOBS_FEED_TEST_DATABASE_URL to the throwaway 5899 curri_jobs_test database',
  );
}

const DAY = 24 * 60 * 60 * 1000;
const TAG = randomUUID().slice(0, 8);
const USER = `auth0|feed-db-${TAG}`;
const OTHER = `auth0|feed-db-other-${TAG}`;
const WORDS = `auth0|feed-db-words-${TAG}`;
const REACH = `auth0|feed-db-reach-${TAG}`;
const PAY = `auth0|feed-db-pay-${TAG}`;
const SRC_A = `fdb-${TAG}`;
const SRC_B = `fdb-${TAG}-b`;
const SRC_W = `fdb-${TAG}-w`;
const SRC_R = `fdb-${TAG}-r`;
const SRC_P = `fdb-${TAG}-p`;
const SEEN = `auth0|feed-db-seen-${TAG}`;
/** The source of the board posting and the site of its board. */
const SRC_S = `fdb-${TAG}-s`;

interface Seed {
  title: string;
  /** Years phrase in the description. */
  years: string;
  employmentType: string | null;
  source: string;
  remote: boolean;
  salaryMin: number | null;
  salaryMax: number | null;
  postedDaysAgo: number | null;
  lastSeenDaysAgo: number;
  firstRun: 1 | 2;
  lastRun: 1 | 2;
  rank: number;
  marks?: {
    saved?: boolean;
    hidden?: boolean;
    applied?: boolean;
    seen?: boolean;
    tailoredCvId?: string;
  };
  match?: { overall: number; tier: string; currentFingerprint: boolean };
}

/**
 * P1..P6. Runs: R1 (3 days ago) and R2 (1 hour ago), both completed; R2 is
 * the newest search, so view all holds its jobs. Seniority and years come
 * from the backfill of the title and description.
 * - P1: R2 rank 0, remote, max 120k, posted 2d, scored strong (current fp);
 *   senior, 5 years, FULLTIME
 * - P2: R2 rank 1, on-site, min 80k only, posted 40d (not stale: within
 *   90 days), scored moderate with an old fingerprint (outdated); mid, 2
 *   years, CONTRACTOR
 * - P3: first R1, re-found by R2 at rank 3, remote, no salary, no posted
 *   date, unseen by providers for 20d (not stale), saved; entry, no years,
 *   FULLTIME
 * - P4: R1 rank 5 (an earlier search only), on-site, max 50k, posted 70d,
 *   saved + hidden + applied; director, 10 years, no employment type
 * - P5: R2 rank 2, source B, remote, 200k-250k, posted 1d, seen, tailored
 *   CV that does not exist; lead, 8 years, PARTTIME
 * - P6: first R1, re-found by R2 at rank 4, on-site, min 90k max 60k
 *   (COALESCE takes max), posted 5d; 0 years, INTERN, seniority reset to
 *   null after the backfill (an unclassified posting counts as mid)
 */
const SEEDS: Record<number, Seed> = {
  1: {
    title: 'Senior Frontend Engineer',
    years: 'You bring 5+ years of experience.',
    employmentType: 'FULLTIME',
    source: SRC_A,
    remote: true,
    salaryMin: null,
    salaryMax: 120000,
    postedDaysAgo: 2,
    lastSeenDaysAgo: 0,
    firstRun: 2,
    lastRun: 2,
    rank: 0,
    match: { overall: 85, tier: 'strong', currentFingerprint: true },
  },
  2: {
    title: 'Software Engineer II',
    years: 'We look for 2-4 years experience.',
    employmentType: 'CONTRACTOR',
    source: SRC_A,
    remote: false,
    salaryMin: 80000,
    salaryMax: null,
    postedDaysAgo: 40,
    lastSeenDaysAgo: 0,
    firstRun: 2,
    lastRun: 2,
    rank: 1,
    match: { overall: 65, tier: 'moderate', currentFingerprint: false },
  },
  3: {
    title: 'Junior Developer',
    years: '',
    employmentType: 'FULLTIME',
    source: SRC_A,
    remote: true,
    salaryMin: null,
    salaryMax: null,
    postedDaysAgo: null,
    lastSeenDaysAgo: 20,
    firstRun: 1,
    lastRun: 2,
    rank: 3,
    marks: { saved: true },
  },
  4: {
    title: 'Director of Engineering',
    years: '10 years of experience leading teams.',
    employmentType: null,
    source: SRC_A,
    remote: false,
    salaryMin: null,
    salaryMax: 50000,
    postedDaysAgo: 70,
    lastSeenDaysAgo: 3,
    firstRun: 1,
    lastRun: 1,
    rank: 5,
    marks: { saved: true, hidden: true, applied: true },
  },
  5: {
    title: 'Staff Engineer',
    years: 'At least 8 years of experience.',
    employmentType: 'PARTTIME',
    source: SRC_B,
    remote: true,
    salaryMin: 200000,
    salaryMax: 250000,
    postedDaysAgo: 1,
    lastSeenDaysAgo: 0,
    firstRun: 2,
    lastRun: 2,
    rank: 2,
    marks: { seen: true, tailoredCvId: randomUUID() },
  },
  6: {
    title: 'Platform Engineer',
    years: 'Requires 0-1 years experience.',
    employmentType: 'INTERN',
    source: SRC_A,
    remote: false,
    salaryMin: 90000,
    salaryMax: 60000,
    postedDaysAgo: 5,
    lastSeenDaysAgo: 0,
    firstRun: 1,
    lastRun: 2,
    rank: 4,
  },
};

interface WordSeed {
  title: string;
  company: string;
  location: string;
  description: string;
  /** In the other user's feed instead of WORDS's. */
  otherUser?: boolean;
}

/**
 * W1..W7: the whole-word matching cases of the free-text filters (filters
 * contract 2.4), in WORDS's feed except W7 (OTHER's). No posted date, so the
 * default date rule keeps them all.
 */
const WORD_SEEDS: Record<number, WordSeed> = {
  1: {
    title: 'Java Developer',
    company: 'Acme, Inc.',
    location: 'Lisbon, Portugal',
    description: 'Spring Boot services.',
  },
  2: {
    title: 'JavaScript Engineer',
    company: 'Globex',
    location: 'Remote',
    description: 'React and Node. Use axb naming.',
  },
  3: {
    title: 'Senior Backend Engineer',
    company: 'Initech',
    location: 'Berlin',
    description: 'We use ASP.NET Core and C# daily.',
  },
  4: {
    title: 'Seniority Analyst',
    company: 'Umbrella',
    location: 'São Paulo',
    description: 'Modern C++ (C++20) and some Python.',
  },
  5: {
    title: 'Desenvolvedor Técnico',
    company: 'Hooli',
    location: 'Porto',
    description:
      'Discount of 100% guaranteed. Tools in C:\\tools\\bin. Use a_b naming (remote) ok.',
  },
  6: {
    title: 'Lead Engineer',
    company: '50% Off Co',
    location: 'Lisbon',
    description: 'Uses .NET Framework and Java.',
  },
  7: {
    title: 'Java Architect',
    company: 'Other Co',
    location: 'Lisbon',
    description: 'Java everywhere.',
    otherUser: true,
  },
};

describe('jobs feed on a real database (5899)', () => {
  const prisma = new PrismaClient({ adapter: prismaAdapter(DB_URL) });
  const asService = prisma as unknown as PrismaService;
  const logger = { warn: jest.fn() } as unknown as LoggerService;
  const fingerprints = new ProfileFingerprintService(asService);
  const status = new JobsStatusService(
    asService,
    new JobsUserStateService(asService, logger),
    { getRegisteredSources: () => ['fixture'] } as unknown as JobSearchService,
  );
  const registry = new ProviderRegistry();
  registry.describe({
    source: SRC_R,
    attributionName: 'Reach Board',
    syndicationAllowed: false,
    search: () => Promise.resolve([]),
    getJob: () => Promise.resolve(null),
  });
  const rates = new ExchangeRatesService(asService, {
    log: jest.fn(),
    warn: jest.fn(),
  } as unknown as LoggerService);
  const feed = new JobFeedService(
    asService,
    fingerprints,
    registry,
    new FeedWhereResolver(asService, rates),
    new JobCacheService(asService, {
      log: jest.fn(),
      error: jest.fn(),
    } as unknown as LoggerService),
    new JobsUserStateService(asService, logger),
  );
  const states = new JobStatesService(asService);
  const cvService = {
    patchCvMetadata: async (
      userId: string,
      cvId: string,
      dto: { job_title: string },
    ) => {
      const data = await prisma.cvMetadata.update({
        where: { id: cvId, auth0_user_id: userId },
        data: { job_title: dto.job_title },
      });
      return { success: true, data };
    },
  } as unknown as CvService;
  const tailor = new JobTailorService(asService, cvService, logger);
  const backfill = new PostingBackfillService(asService, {
    log: jest.fn(),
    error: jest.fn(),
  } as unknown as LoggerService);
  const postings = new JobPostingsService(asService, logger, rates);

  const now = Date.now();
  const runStarts = {
    1: new Date(now - 3 * DAY),
    2: new Date(now - 3_600_000),
  };
  const ids: Record<number, string> = {};
  const wordIds: Record<number, string> = {};
  const runIds: string[] = [];
  let backfilled: number | null = null;
  let classified: Array<{
    id: string;
    seniority: string | null;
    min_years_experience: number | null;
  }> = [];
  let templateId = '';
  let cvId = '';

  const name = (postingId: string): string =>
    `P${Object.keys(ids).find((key) => ids[Number(key)] === postingId)}`;
  const names = (items: FeedItemDto[]): string[] =>
    items.map((item) => name(item.postingId));
  const itemOf = (items: FeedItemDto[], n: number): FeedItemDto =>
    items.find((item) => item.postingId === ids[n]) as FeedItemDto;
  const wordName = (postingId: string): string =>
    `W${Object.keys(wordIds).find((key) => wordIds[Number(key)] === postingId)}`;

  beforeAll(async () => {
    const [{ db }] = await prisma.$queryRaw<
      Array<{ db: string }>
    >`SELECT current_database() AS db`;
    if (db !== 'curri_jobs_test') {
      throw new Error(`Refusing to run against ${db}`);
    }
    // Job states and runs reference app_users.
    await prisma.appUser.createMany({
      data: [
        { auth0_user_id: USER, email: `${TAG}@feed-db.invalid` },
        { auth0_user_id: OTHER, email: `${TAG}-other@feed-db.invalid` },
        { auth0_user_id: WORDS, email: `${TAG}-words@feed-db.invalid` },
      ],
    });
    const fingerprint = await fingerprints.compute(USER);

    for (const [runStatus, startedAt] of [
      ['completed', runStarts[1]],
      ['completed', runStarts[2]],
    ] as const) {
      const run = await prisma.jobSearchRun.create({
        data: {
          auth0_user_id: USER,
          status: runStatus,
          queries: ['react'],
          started_at: startedAt,
          finished_at: new Date(startedAt.getTime() + 20_000),
          created_at: startedAt,
          postings_found: 4,
          new_postings: 3,
        },
      });
      runIds.push(run.id);
    }

    for (const [key, seed] of Object.entries(SEEDS)) {
      const n = Number(key);
      const posting = await prisma.jobPosting.create({
        data: {
          source: seed.source,
          external_id: `${TAG}-p${n}`,
          title: seed.title,
          company: 'Check Co',
          description: `Full description ${n}. ${seed.years} ${'word '.repeat(150)}`,
          url: `https://example.com/${n}`,
          location: seed.remote ? 'Remote' : 'Lisbon',
          is_remote: seed.remote,
          employment_type: seed.employmentType,
          salary_min: seed.salaryMin,
          salary_max: seed.salaryMax,
          // USD, so the USD columns hold the same values.
          salary_currency:
            seed.salaryMin === null && seed.salaryMax === null ? null : 'USD',
          salary_min_usd: seed.salaryMin,
          salary_max_usd: seed.salaryMax,
          posted_at:
            seed.postedDaysAgo === null
              ? null
              : new Date(now - seed.postedDaysAgo * DAY),
          content_hash: `hash-${n}`,
          last_seen_at: new Date(now - seed.lastSeenDaysAgo * DAY),
        },
      });
      ids[n] = posting.id;
      const marked = new Date(now - DAY);
      await prisma.userJobState.create({
        data: {
          // The first hex digit orders the ids, so id tie-breaks are known.
          id: `${n}${randomUUID().slice(1)}`,
          auth0_user_id: USER,
          posting_id: posting.id,
          first_found_at: runStarts[seed.firstRun],
          last_found_at: runStarts[seed.lastRun],
          last_run_id: runIds[seed.lastRun - 1],
          relevance_rank: seed.rank,
          saved_at: seed.marks?.saved ? marked : null,
          hidden_at: seed.marks?.hidden ? marked : null,
          applied_at: seed.marks?.applied ? marked : null,
          seen_at: seed.marks?.seen ? new Date(now - 60_000) : null,
          tailored_cv_id: seed.marks?.tailoredCvId ?? null,
          ...(seed.match
            ? {
                match_overall: seed.match.overall,
                match_tier: seed.match.tier,
                match_score: {
                  version: MATCH_SCORE_VERSION,
                  model: 'fast-model',
                  overall: seed.match.overall,
                  requirements: [],
                  experience: null,
                  role: null,
                  summary: 'x',
                },
                match_scorer_version: MATCH_SCORER_VERSION,
                match_scored_at: new Date(now - 1_800_000),
                match_profile_fingerprint: seed.match.currentFingerprint
                  ? fingerprint
                  : 'old-fingerprint',
                match_content_hash: `hash-${n}`,
              }
            : {}),
        },
      });
    }
    // Another user's state on P1 must never reach this user's feed.
    await prisma.userJobState.create({
      data: { auth0_user_id: OTHER, posting_id: ids[1], saved_at: new Date() },
    });

    // The postings above were stored without a seniority, like rows from
    // before the column existed.
    backfilled = await backfill.backfill();
    classified = await prisma.jobPosting.findMany({
      where: { id: { in: Object.values(ids) } },
      select: { id: true, seniority: true, min_years_experience: true },
    });
    await prisma.jobPosting.update({
      where: { id: ids[6] },
      data: { seniority: null },
    });

    for (const [key, seed] of Object.entries(WORD_SEEDS)) {
      const n = Number(key);
      const posting = await prisma.jobPosting.create({
        data: {
          source: SRC_W,
          external_id: `${TAG}-w${n}`,
          title: seed.title,
          company: seed.company,
          description: seed.description,
          location: seed.location,
          content_hash: `hash-w${n}`,
        },
      });
      wordIds[n] = posting.id;
      // W1 found last, so sort found lists W1 first.
      const foundAt = new Date(now - n * 60_000);
      await prisma.userJobState.create({
        data: {
          auth0_user_id: seed.otherUser ? OTHER : WORDS,
          posting_id: posting.id,
          first_found_at: foundAt,
          last_found_at: foundAt,
          relevance_rank: n,
        },
      });
    }

    templateId = (
      await prisma.template.create({
        data: { name: `feed-db ${TAG}`, auth0_user_id: USER },
      })
    ).id;
    cvId = (
      await prisma.cvMetadata.create({
        data: {
          auth0_user_id: USER,
          status: 'DRAFT',
          template_id: templateId,
          cv_name: 'Base CV',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.userJobState.deleteMany({
      where: { auth0_user_id: { in: [USER, OTHER, WORDS] } },
    });
    await prisma.jobPosting.deleteMany({
      where: { source: { in: [SRC_A, SRC_B, SRC_W] } },
    });
    await prisma.jobSearchRun.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.cvMetadata.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.template.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [USER, OTHER, WORDS] } },
    });
    await prisma.$disconnect();
  });

  describe('reads', () => {
    it('the backfill classified the stored postings from title and description', () => {
      const byId = new Map(classified.map((row) => [row.id, row]));
      const derived = (n: number) => {
        const row = byId.get(ids[n]);
        return [row?.seniority, row?.min_years_experience];
      };

      expect(derived(1)).toEqual(['senior', 5]);
      expect(derived(2)).toEqual(['mid', 2]);
      expect(derived(3)).toEqual(['entry', null]);
      expect(derived(4)).toEqual(['director', 10]);
      expect(derived(5)).toEqual(['lead', 8]);
      expect(derived(6)).toEqual(['mid', 0]);
      // Every seeded posting, plus any unclassified rows left in the database.
      expect(backfilled).toBeGreaterThanOrEqual(6);
    });

    it('an upsert stores the seniority and years of the listing', async () => {
      const [row] = await postings.upsertListings([
        {
          id: `${TAG}-u1`,
          source: SRC_A,
          title: 'Sr. DevOps Engineer (Platform Engineering) (Remote)',
          company: 'Upsert Co',
          description: "Minimum of 4 years' experience with Terraform.",
          url: '',
          location: 'Remote',
          postedDate: new Date(),
        },
      ]);

      expect(row).toMatchObject({
        seniority: 'senior',
        min_years_experience: 4,
      });
    });

    it('feed items carry seniority and years, null when unclassified', async () => {
      const { items } = await feed.getFeed(USER, {});

      expect(itemOf(items, 1).job).toMatchObject({
        seniority: 'senior',
        minYearsExperience: 5,
      });
      expect(itemOf(items, 3).job).toMatchObject({
        seniority: 'entry',
        minYearsExperience: null,
      });
      expect(itemOf(items, 6).job).toMatchObject({
        seniority: null,
        minYearsExperience: 0,
      });
      const { item } = await feed.getDetail(USER, ids[5]);
      expect(item.job).toMatchObject({
        seniority: 'lead',
        minYearsExperience: 8,
      });
    });

    it('default feed: view all, the 60-day date rule, sort found', async () => {
      const response = await feed.getFeed(USER, {});

      expect(names(response.items)).toEqual(['P1', 'P2', 'P5', 'P3', 'P6']);
      expect(response).toMatchObject({
        total: 5,
        page: 1,
        limit: 20,
        hasMore: false,
        counts: { new: 2, saved: 2, applied: 1, hidden: 1 },
      });
    });

    it('flags: isNew, isStale, scoreOutdated, tailoredCvId of a missing CV', async () => {
      const { items } = await feed.getFeed(USER, {});
      const flags = (n: number) => {
        const item = itemOf(items, n);
        return [item.isNew, item.isStale, item.scoreOutdated];
      };

      expect(flags(1)).toEqual([true, false, false]);
      expect(flags(2)).toEqual([true, false, true]);
      expect(itemOf(items, 2).outdatedReason).toBe('profile');
      expect(itemOf(items, 1).outdatedReason).toBeNull();
      expect(flags(3)).toEqual([false, false, false]);
      expect(flags(5)).toEqual([false, false, false]);
      expect(flags(6)).toEqual([false, false, false]);
      expect(itemOf(items, 1).match?.tier).toBe('strong');
      expect(itemOf(items, 5).state.tailoredCvId).toBeNull();
      expect(itemOf(items, 1).job.description.length).toBeLessThanOrEqual(500);
    });

    it.each<[string, FeedQueryDto, string[]]>([
      ['view hidden', { view: 'hidden' }, ['P4']],
      [
        'view saved keeps hidden, no date limit',
        { view: 'saved' },
        ['P3', 'P4'],
      ],
      ['view applied', { view: 'applied' }, ['P4']],
      [
        'view saved with an explicit window excludes no date',
        { view: 'saved', datePosted: 'month' },
        [],
      ],
      [
        'datePosted any (hidden still out)',
        { datePosted: 'any' },
        ['P1', 'P2', 'P5', 'P3', 'P6'],
      ],
      ['datePosted 3days', { datePosted: '3days' }, ['P1', 'P5']],
      ['datePosted week', { datePosted: 'week' }, ['P1', 'P5', 'P6']],
      [
        'datePosted month (P2 40d out, P3 no date out)',
        { datePosted: 'month' },
        ['P1', 'P5', 'P6'],
      ],
      [
        'hideStale (P2 40d kept, P3 unseen for 20d kept)',
        { hideStale: true },
        ['P1', 'P2', 'P5', 'P3', 'P6'],
      ],
      ['hideViewed', { hideViewed: true }, ['P1', 'P2', 'P3', 'P6']],
      [
        'hideViewed is ignored outside view all',
        { view: 'saved', hideViewed: true, hideApplied: true },
        ['P3', 'P4'],
      ],
      [
        'employmentTypes FULLTIME',
        { employmentTypes: ['FULLTIME'] },
        ['P1', 'P3'],
      ],
      [
        'employmentTypes CONTRACTOR, INTERN',
        { employmentTypes: ['CONTRACTOR', 'INTERN'] },
        ['P2', 'P6'],
      ],
      ['seniorities senior', { seniorities: ['senior'] }, ['P1']],
      [
        'seniorities entry, lead',
        { seniorities: ['entry', 'lead'] },
        ['P5', 'P3'],
      ],
      [
        'seniorities mid keeps the unclassified P6',
        { seniorities: ['mid'] },
        ['P2', 'P6'],
      ],
      [
        'maxYearsExperience 2 keeps no years stated',
        { maxYearsExperience: 2 },
        ['P2', 'P3', 'P6'],
      ],
      ['maxYearsExperience 0', { maxYearsExperience: 0 }, ['P3', 'P6']],
      ['salaryRequired', { salaryRequired: true }, ['P1', 'P2', 'P5', 'P6']],
      ['remote true', { remote: true }, ['P1', 'P5', 'P3']],
      ['remote false', { remote: false }, ['P2', 'P6']],
      [
        'salaryMin 100000 keeps P3, which lists no salary',
        { salaryMin: 100000 },
        ['P1', 'P5', 'P3'],
      ],
      [
        'salaryMin 70000 (P6 max 60k wins)',
        { salaryMin: 70000 },
        ['P1', 'P2', 'P5', 'P3'],
      ],
      ['salaryMin 0', { salaryMin: 0 }, ['P1', 'P2', 'P5', 'P3', 'P6']],
      [
        'salaryMin with salaryRequired drops no salary',
        { salaryMin: 100000, salaryRequired: true },
        ['P1', 'P5'],
      ],
      ['sources B', { sources: [SRC_B] }, ['P5']],
      ['sources A', { sources: [SRC_A] }, ['P1', 'P2', 'P3', 'P6']],
      ['matchTiers strong', { matchTiers: ['strong'] }, ['P1']],
      ['matchTiers moderate', { matchTiers: ['moderate'] }, ['P2']],
      ['matchTiers unscored', { matchTiers: ['unscored'] }, ['P5', 'P3', 'P6']],
      [
        'matchTiers strong and unscored',
        { matchTiers: ['strong', 'unscored'] },
        ['P1', 'P5', 'P3', 'P6'],
      ],
      [
        'sort posted, nulls last',
        { sort: 'posted' },
        ['P5', 'P1', 'P6', 'P2', 'P3'],
      ],
      [
        'sort match, unscored last, id tie-break',
        { sort: 'match' },
        ['P1', 'P2', 'P5', 'P3', 'P6'],
      ],
      [
        'sort relevance, latest run in provider order',
        { sort: 'relevance' },
        ['P1', 'P2', 'P5', 'P3', 'P6'],
      ],
      [
        'combined',
        {
          datePosted: 'any',
          remote: false,
          salaryMin: 50000,
          sources: [SRC_A],
          sort: 'posted',
        },
        ['P6', 'P2'],
      ],
      ['page 1 of 2', { page: 1, limit: 2 }, ['P1', 'P2']],
      ['page 3 of 2', { page: 3, limit: 2 }, ['P6']],
      ['page past the end', { page: 4, limit: 2 }, []],
    ])('%s', async (_label, query, expected) => {
      const response = await feed.getFeed(USER, query);

      expect(names(response.items)).toEqual(expected);
      if (query.limit === 2) {
        expect(response.total).toBe(5);
        expect(response.hasMore).toBe(query.page === 1);
      }
    });

    it('view all leaves out applied postings (hideApplied changes nothing), and they are not new', async () => {
      const setApplied = (at: Date | null) =>
        prisma.userJobState.updateMany({
          where: { auth0_user_id: USER, posting_id: ids[1] },
          data: { applied_at: at },
        });
      await setApplied(new Date());
      try {
        const all = await feed.getFeed(USER, {});
        expect(names(all.items)).toEqual(['P2', 'P5', 'P3', 'P6']);
        expect(all.counts).toEqual({ new: 1, saved: 2, applied: 2, hidden: 1 });
        expect(
          names((await feed.getFeed(USER, { hideApplied: true })).items),
        ).toEqual(['P2', 'P5', 'P3', 'P6']);

        const applied = await feed.getFeed(USER, { view: 'applied' });
        expect(names(applied.items)).toEqual(['P1', 'P4']);
        expect(itemOf(applied.items, 1).isNew).toBe(false);
      } finally {
        await setApplied(null);
      }
    });

    it('counts ignore every filter', async () => {
      const response = await feed.getFeed(USER, {
        datePosted: 'day',
        seniorities: ['director'],
        titleIncludes: ['nothing-matches-this'],
      });

      expect(response.items).toEqual([]);
      expect(response.counts).toEqual({
        new: 2,
        saved: 2,
        applied: 1,
        hidden: 1,
      });
    });

    it('detail has the full description; a posting outside the feed is 404', async () => {
      const { item } = await feed.getDetail(USER, ids[1]);
      expect(item.job.description.length).toBeGreaterThan(500);

      const error = await feed
        .getDetail(OTHER, ids[2])
        .catch((caught: unknown) => caught);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('status: the latest completed run', async () => {
      const response = await status.getStatus(USER);

      expect(response.hasPreviousSearch).toBe(true);
      expect(response.lastCompletedRun).toMatchObject({
        id: runIds[1],
        startedAt: runStarts[2].toISOString(),
      });
    });

    it('a newer search shows only its own jobs, marked jobs of every search staying in their views; one that failed shows none, while status still names the latest completed run', async () => {
      const later = await prisma.jobSearchRun.create({
        data: {
          auth0_user_id: USER,
          status: 'completed',
          queries: ['vue'],
          started_at: new Date(now - 60_000),
          finished_at: new Date(now - 50_000),
          created_at: new Date(now - 60_000),
        },
      });
      try {
        // It found P1 again, and nothing new.
        await prisma.userJobState.updateMany({
          where: { auth0_user_id: USER, posting_id: ids[1] },
          data: { last_run_id: later.id },
        });

        const all = await feed.getFeed(USER, {});
        expect(names(all.items)).toEqual(['P1']);
        expect(all.total).toBe(1);
        expect(all.items[0].isNew).toBe(false);
        expect(all.counts.new).toBe(0);
        expect((await feed.getFacets(USER, 'all')).total).toBe(1);
        // P4 was found by an earlier search only.
        expect(
          names((await feed.getFeed(USER, { view: 'saved' })).items),
        ).toEqual(expect.arrayContaining(['P3', 'P4']));

        const failed = await prisma.jobSearchRun.create({
          data: {
            auth0_user_id: USER,
            status: 'failed',
            queries: ['svelte'],
            started_at: new Date(now - 30_000),
            finished_at: new Date(now - 20_000),
            created_at: new Date(now - 30_000),
          },
        });
        try {
          const none = await feed.getFeed(USER, {});
          expect(none.items).toEqual([]);
          expect(none.total).toBe(0);
          expect((await status.getStatus(USER)).lastCompletedRun).toMatchObject(
            { id: later.id },
          );
        } finally {
          await prisma.jobSearchRun.delete({ where: { id: failed.id } });
        }
      } finally {
        await prisma.userJobState.updateMany({
          where: { auth0_user_id: USER, posting_id: ids[1] },
          data: { last_run_id: runIds[1] },
        });
        await prisma.jobSearchRun.delete({ where: { id: later.id } });
      }
    });
  });

  describe('facets', () => {
    it('view all: every row not hidden, unclassified counted as mid', async () => {
      expect(await feed.getFacets(USER, 'all')).toEqual({
        total: 5,
        workplace: { remote: 3, onsite: 2 },
        employmentTypes: { FULLTIME: 2, PARTTIME: 1, CONTRACTOR: 1, INTERN: 1 },
        seniorities: {
          intern: 0,
          entry: 1,
          mid: 2,
          senior: 1,
          lead: 1,
          director: 0,
        },
        withSalary: 4,
        matchTiers: { strong: 1, moderate: 1, weak: 0, unscored: 3 },
        companies: [{ value: 'Check Co', count: 5 }],
        locations: [{ value: 'Lisbon', count: 2 }],
        // The seeds carry no reach (see the who-can-apply block).
        countries: [],
        worldwide: 0,
        reachUnknown: 0,
      });
    });

    it('view saved keeps the hidden P4', async () => {
      expect(await feed.getFacets(USER, 'saved')).toMatchObject({
        total: 2,
        workplace: { remote: 1, onsite: 1 },
        employmentTypes: { FULLTIME: 1, PARTTIME: 0, CONTRACTOR: 0, INTERN: 0 },
        seniorities: { entry: 1, director: 1, mid: 0 },
        withSalary: 1,
        matchTiers: { unscored: 2 },
        locations: [{ value: 'Lisbon', count: 1 }],
      });
    });

    it.each(['hidden', 'applied'] as const)('view %s', async (view) => {
      expect(await feed.getFacets(USER, view)).toMatchObject({
        total: 1,
        seniorities: { director: 1 },
      });
    });

    it('ignores the date rule the default feed applies', async () => {
      const setPosted = (at: Date | null) =>
        prisma.jobPosting.update({
          where: { id: ids[1] },
          data: { posted_at: at },
        });
      await setPosted(new Date(now - 90 * DAY));
      try {
        expect((await feed.getFeed(USER, {})).total).toBe(4);
        expect((await feed.getFacets(USER, 'all')).total).toBe(5);
      } finally {
        await setPosted(new Date(now - 2 * DAY));
      }
    });
  });

  describe('free-text filters (whole words in Postgres)', () => {
    it.each<[string, FeedQueryDto, string[]]>([
      ['Java does not match JavaScript', { titleIncludes: ['Java'] }, ['W1']],
      [
        'javascript matches JavaScript',
        { titleIncludes: ['javascript'] },
        ['W2'],
      ],
      [
        'Senior does not match Seniority',
        { titleIncludes: ['Senior'] },
        ['W3'],
      ],
      [
        'excluding Senior keeps Seniority',
        { titleExcludes: ['Senior'] },
        ['W1', 'W2', 'W4', 'W5', 'W6'],
      ],
      [
        '.net matches ASP.NET and .NET',
        { keywordIncludes: ['.net'] },
        ['W3', 'W6'],
      ],
      ['c++ matches C++ only', { keywordIncludes: ['c++'] }, ['W4']],
      ['c# matches C# only', { keywordIncludes: ['c#'] }, ['W3']],
      ['% matches literally', { keywordIncludes: ['100%'] }, ['W5']],
      ['% is not a wildcard', { keywordIncludes: ['1%'] }, []],
      ['% in a company', { companies: ['50%'] }, ['W6']],
      [
        '_ matches literally, not any char',
        { keywordIncludes: ['a_b'] },
        ['W5'],
      ],
      ['( matches literally', { keywordIncludes: ['(remote)'] }, ['W5']],
      [
        'an unbalanced ( is no regex error',
        { keywordIncludes: ['(c++20'] },
        ['W4'],
      ],
      ['\\ matches literally', { keywordIncludes: ['C:\\tools'] }, ['W5']],
      ['Técnico matches técnico', { titleIncludes: ['técnico'] }, ['W5']],
      ['tecnico does not match Técnico', { titleIncludes: ['tecnico'] }, []],
      ['a non-ASCII location', { locations: ['são paulo'] }, ['W4']],
      [
        'include lists match ANY term',
        { titleIncludes: ['Java', 'Lead'] },
        ['W1', 'W6'],
      ],
      [
        'exclude lists match NO term',
        { titleExcludes: ['Senior', 'Lead'] },
        ['W1', 'W2', 'W4', 'W5'],
      ],
      ['keywords search the title', { keywordIncludes: ['Analyst'] }, ['W4']],
      [
        'keywords search the description',
        { keywordIncludes: ['Python'] },
        ['W4'],
      ],
      [
        'keyword excludes check title and description',
        { keywordExcludes: ['Java'] },
        ['W2', 'W3', 'W4', 'W5'],
      ],
      ['a company with a comma', { companies: ['Acme, Inc.'] }, ['W1']],
      [
        'excludeCompanies',
        { excludeCompanies: ['Globex', 'initech'] },
        ['W1', 'W4', 'W5', 'W6'],
      ],
      ['locations', { locations: ['Lisbon'] }, ['W1', 'W6']],
      ['a phrase', { keywordIncludes: ['spring boot'] }, ['W1']],
      [
        'lists combine with AND',
        { keywordIncludes: ['Java', 'C#'], excludeCompanies: ['Initech'] },
        ['W1', 'W6'],
      ],
    ])('%s', async (_label, query, expected) => {
      const { items, total } = await feed.getFeed(WORDS, query);

      expect(items.map((item) => wordName(item.postingId)).sort()).toEqual(
        expected,
      );
      expect(total).toBe(expected.length);
    });

    it('the term query returns postings of the user feed only', async () => {
      const ids = async (userId: string) =>
        (
          await prisma.$queryRaw<Array<{ posting_id: string }>>(
            buildTermMatchQuery(
              userId,
              { titleIncludes: ['Java'] },
              new Date(),
            )!,
          )
        ).map((row) => row.posting_id);

      expect(await ids(WORDS)).toEqual([wordIds[1]]);
      expect(await ids(OTHER)).toEqual([wordIds[7]]);
    });

    it('the term query reads the view and date rule of the request only, with the same results', async () => {
      const termIds = async (query: FeedQueryDto) =>
        (
          await prisma.$queryRaw<Array<{ posting_id: string }>>(
            buildTermMatchQuery(WORDS, query, new Date())!,
          )
        ).map((row) => wordName(row.posting_id));
      const feedNames = async (query: FeedQueryDto) =>
        (await feed.getFeed(WORDS, query)).items.map((item) =>
          wordName(item.postingId),
        );

      await states.hide(WORDS, wordIds[2]);
      try {
        const all = { titleIncludes: ['javascript'] };
        const hidden = { ...all, view: 'hidden' as const };
        expect(await termIds(all)).toEqual([]);
        expect(await feedNames(all)).toEqual([]);
        expect(await termIds(hidden)).toEqual(['W2']);
        expect(await feedNames(hidden)).toEqual(['W2']);
      } finally {
        await states.unhide(WORDS, wordIds[2]);
      }

      // The word postings have no posted date: an explicit window drops them.
      const week = { keywordIncludes: ['Java'], datePosted: 'week' as const };
      expect(await termIds(week)).toEqual([]);
      expect(await feedNames(week)).toEqual([]);
      const any = { keywordIncludes: ['Java'], datePosted: 'any' as const };
      expect((await termIds(any)).sort()).toEqual(['W1', 'W6']);
    });

    it.each<[string, FeedQueryDto, string[], number, boolean]>([
      [
        'page 1 of 2, sort found',
        { titleExcludes: ['Senior'], page: 1, limit: 2 },
        ['W1', 'W2'],
        5,
        true,
      ],
      [
        'page 2 of 2, sort found',
        { titleExcludes: ['Senior'], page: 2, limit: 2 },
        ['W4', 'W5'],
        5,
        true,
      ],
      [
        'page 3 of 2, sort found',
        { titleExcludes: ['Senior'], page: 3, limit: 2 },
        ['W6'],
        5,
        false,
      ],
      [
        'page 1 of 2, sort relevance',
        { titleExcludes: ['Senior'], sort: 'relevance', page: 1, limit: 2 },
        ['W1', 'W2'],
        5,
        true,
      ],
      [
        'page 2 of 2, sort posted (no dates, so found order)',
        {
          keywordIncludes: ['Java', '.net', 'c#'],
          sort: 'posted',
          page: 2,
          limit: 2,
        },
        ['W6'],
        3,
        false,
      ],
      [
        'page past the end',
        { locations: ['Lisbon'], page: 2, limit: 2 },
        [],
        2,
        false,
      ],
    ])(
      'free-text paging: %s',
      async (_label, query, expected, total, hasMore) => {
        const response = await feed.getFeed(WORDS, query);

        expect(response.items.map((item) => wordName(item.postingId))).toEqual(
          expected,
        );
        expect(response).toMatchObject({ total, hasMore });
      },
    );
  });

  describe('writes', () => {
    it('seen is idempotent and clears isNew', async () => {
      const first = await states.markSeen(USER, ids[1]);
      const second = await states.markSeen(USER, ids[1]);
      expect(second.state.seenAt).toBe(first.state.seenAt);

      const response = await feed.getFeed(USER, {});
      expect(itemOf(response.items, 1).isNew).toBe(false);
      expect(response.counts.new).toBe(1);
    });

    it('hide removes from view all, unhide restores', async () => {
      await states.hide(USER, ids[2]);
      expect(names((await feed.getFeed(USER, {})).items)).toEqual([
        'P1',
        'P5',
        'P3',
        'P6',
      ]);

      await states.unhide(USER, ids[2]);
      expect(names((await feed.getFeed(USER, {})).items)).toContain('P2');
    });

    it('applied removes from view all, unmark applied restores (idempotent)', async () => {
      await states.markApplied(USER, ids[2]);
      expect(names((await feed.getFeed(USER, {})).items)).toEqual([
        'P1',
        'P5',
        'P3',
        'P6',
      ]);

      for (let i = 0; i < 2; i++) {
        const cleared = await states.unmarkApplied(USER, ids[2]);
        expect(cleared.state.appliedAt).toBeNull();
      }
      expect(names((await feed.getFeed(USER, {})).items)).toContain('P2');
    });

    it('another user cannot act on a posting outside their feed', async () => {
      const error = await states
        .save(OTHER, ids[2])
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('pasted description: stored, in the detail only, outdates the score, cleared idempotently', async () => {
      const text =
        'The full description pasted from the original posting. '.repeat(5);

      const set = await states.setCustomDescription(USER, ids[1], text);
      expect(set.state.hasCustomDescription).toBe(true);
      const detail = await feed.getDetail(USER, ids[1]);
      expect(detail.customDescription).toBe(text);
      expect(detail.item.scoreOutdated).toBe(true);
      const listed = itemOf((await feed.getFeed(USER, {})).items, 1);
      expect(listed.state.hasCustomDescription).toBe(true);
      expect(listed).not.toHaveProperty('customDescription');

      for (let i = 0; i < 2; i++) {
        const cleared = await states.clearCustomDescription(USER, ids[1]);
        expect(cleared.state.hasCustomDescription).toBe(false);
      }
      const after = await feed.getDetail(USER, ids[1]);
      expect(after.customDescription).toBeNull();
      expect(after.item.scoreOutdated).toBe(false);

      const error = await states
        .setCustomDescription(OTHER, ids[2], text)
        .catch((caught: unknown) => caught);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('removing the pasted description of an excerpt also clears its score, in the same write', async () => {
      const key = {
        auth0_user_id_posting_id: { auth0_user_id: USER, posting_id: ids[1] },
      };
      const before = await prisma.userJobState.findUniqueOrThrow({
        where: key,
      });
      expect(before.match_scored_at).not.toBeNull();
      const text =
        'The full description pasted from the original posting. '.repeat(5);
      try {
        await prisma.jobPosting.update({
          where: { id: ids[1] },
          data: { description_complete: false },
        });
        await states.setCustomDescription(USER, ids[1], text);

        await states.clearCustomDescription(USER, ids[1]);

        expect(
          await prisma.userJobState.findUniqueOrThrow({ where: key }),
        ).toMatchObject({
          custom_description: null,
          custom_description_updated_at: null,
          match_overall: null,
          match_tier: null,
          match_score: null,
          match_scored_at: null,
          match_profile_fingerprint: null,
          match_content_hash: null,
        });
        expect((await feed.getDetail(USER, ids[1])).item.match).toBeNull();
      } finally {
        await prisma.jobPosting.update({
          where: { id: ids[1] },
          data: { description_complete: true },
        });
        await prisma.userJobState.update({
          where: key,
          data: {
            match_overall: before.match_overall,
            match_tier: before.match_tier,
            match_score: before.match_score ?? Prisma.DbNull,
            match_scored_at: before.match_scored_at,
            match_profile_fingerprint: before.match_profile_fingerprint,
            match_content_hash: before.match_content_hash,
          },
        });
      }
    });

    it('tailor: write, reuse, 409 while claimed, expired claim taken over', async () => {
      const written = await tailor.tailor(USER, ids[1], { cvId });
      expect(written).toMatchObject({ cvId, created: false, reused: false });
      const row = () =>
        prisma.userJobState.findUniqueOrThrow({
          where: {
            auth0_user_id_posting_id: {
              auth0_user_id: USER,
              posting_id: ids[1],
            },
          },
        });
      expect(await row()).toMatchObject({
        tailored_cv_id: cvId,
        tailor_started_at: null,
      });

      await expect(
        tailor.tailor(USER, ids[1], { templateId }),
      ).resolves.toMatchObject({ cvId, reused: true });

      const setClaim = (at: Date) =>
        prisma.userJobState.updateMany({
          where: { auth0_user_id: USER, posting_id: ids[1] },
          data: { tailor_started_at: at },
        });
      await setClaim(new Date());
      const conflict = await tailor
        .tailor(USER, ids[1], { cvId, forceNew: true })
        .catch((caught: unknown) => caught);
      expect((conflict as HttpException).getStatus()).toBe(409);

      await setClaim(new Date(Date.now() - 180_000));
      await expect(
        tailor.tailor(USER, ids[1], { cvId, forceNew: true }),
      ).resolves.toMatchObject({ reused: false });
      expect((await row()).tailor_started_at).toBeNull();
    });

    it('tailor: a template the user cannot use is 404', async () => {
      const error = await tailor
        .tailor(USER, ids[2], { templateId: randomUUID() })
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('feed reports the tailored CV until it is deleted', async () => {
      expect(
        itemOf((await feed.getFeed(USER, {})).items, 1).state.tailoredCvId,
      ).toBe(cvId);

      await prisma.cvMetadata.delete({ where: { id: cvId } });

      expect(
        itemOf((await feed.getFeed(USER, {})).items, 1).state.tailoredCvId,
      ).toBeNull();
    });
  });

  /**
   * R1..R9 in REACH's feed (location contract L3, 1.6), all posted a day
   * ago, so only an expiry makes one stale:
   * - R1 remote restricted to AR and BR; R2 remote restricted to US
   * - R3 remote worldwide; R4 remote, reach unknown (legacy)
   * - R5 on-site in AR; R6 on-site in DE; R7 on-site, no country
   * - R8 remote restricted to AR, expired yesterday
   * - R9 remote worldwide, expires tomorrow
   */
  describe('who can apply (eligibility, reach facets, expiry)', () => {
    const reachIds: Record<number, string> = {};
    const REACH_SEEDS: Record<
      number,
      {
        remote: boolean;
        scope: string | null;
        restrictions?: string[];
        country?: string;
        expiresInDays?: number;
      }
    > = {
      1: { remote: true, scope: 'restricted', restrictions: ['AR', 'BR'] },
      2: { remote: true, scope: 'restricted', restrictions: ['US'] },
      3: { remote: true, scope: 'worldwide' },
      4: { remote: true, scope: 'unknown' },
      5: { remote: false, scope: null, country: 'AR' },
      6: { remote: false, scope: null, country: 'DE' },
      7: { remote: false, scope: null },
      8: {
        remote: true,
        scope: 'restricted',
        restrictions: ['AR'],
        expiresInDays: -1,
      },
      9: { remote: true, scope: 'worldwide', expiresInDays: 1 },
    };
    const reachNames = (items: FeedItemDto[]): string[] =>
      items
        .map(
          (item) =>
            `R${Object.keys(reachIds).find((key) => reachIds[Number(key)] === item.postingId)}`,
        )
        .sort();
    const reachFeed = async (query: FeedQueryDto) =>
      reachNames((await feed.getFeed(REACH, { limit: 50, ...query })).items);

    beforeAll(async () => {
      await prisma.appUser.create({
        data: { auth0_user_id: REACH, email: `${TAG}-reach@feed-db.invalid` },
      });
      for (const [key, seed] of Object.entries(REACH_SEEDS)) {
        const n = Number(key);
        const posting = await prisma.jobPosting.create({
          data: {
            source: SRC_R,
            external_id: `${TAG}-r${n}`,
            title: `Reach ${n}`,
            company: 'Reach Co',
            description: `Reach posting ${n}.`,
            url: `https://example.com/reach/${n}`,
            location: seed.remote ? 'Remote' : 'Somewhere',
            is_remote: seed.remote,
            remote_scope: seed.scope,
            location_restrictions: seed.restrictions ?? [],
            country: seed.country ?? null,
            expires_at:
              seed.expiresInDays === undefined
                ? null
                : new Date(now + seed.expiresInDays * DAY),
            posted_at: new Date(now - DAY),
            content_hash: `hash-r${n}`,
          },
        });
        reachIds[n] = posting.id;
        await prisma.userJobState.create({
          data: {
            auth0_user_id: REACH,
            posting_id: posting.id,
            relevance_rank: n,
          },
        });
      }
    });

    afterAll(async () => {
      await prisma.userJobState.deleteMany({
        where: { auth0_user_id: REACH },
      });
      await prisma.jobPosting.deleteMany({ where: { source: SRC_R } });
      await prisma.appUser.deleteMany({ where: { auth0_user_id: REACH } });
    });

    it('eligibleCountries keeps restricted to any, worldwide and on-site in any; never unknown reach', async () => {
      expect(await reachFeed({ eligibleCountries: ['AR'] })).toEqual([
        'R1',
        'R3',
        'R5',
        'R8',
        'R9',
      ]);
      expect(await reachFeed({ eligibleCountries: ['US', 'DE'] })).toEqual([
        'R2',
        'R3',
        'R6',
        'R9',
      ]);
      expect(await reachFeed({ eligibleCountries: ['JP'] })).toEqual([
        'R3',
        'R9',
      ]);
    });

    it('excludeWorldwide drops worldwide postings, with or without countries', async () => {
      expect(
        await reachFeed({ eligibleCountries: ['AR'], excludeWorldwide: true }),
      ).toEqual(['R1', 'R5', 'R8']);
      expect(await reachFeed({ excludeWorldwide: true })).toEqual([
        'R1',
        'R2',
        'R4',
        'R5',
        'R6',
        'R7',
        'R8',
      ]);
    });

    it('includeUnknownReach adds remote postings of unknown reach to the countries, and changes nothing without them', async () => {
      expect(
        await reachFeed({
          eligibleCountries: ['AR'],
          includeUnknownReach: true,
        }),
      ).toEqual(['R1', 'R3', 'R4', 'R5', 'R8', 'R9']);
      expect(
        await reachFeed({
          eligibleCountries: ['AR'],
          excludeWorldwide: true,
          includeUnknownReach: true,
        }),
      ).toEqual(['R1', 'R4', 'R5', 'R8']);
      expect(await reachFeed({ includeUnknownReach: true })).toEqual(
        await reachFeed({}),
      );
    });

    it('an expired posting is stale: flagged and dropped by hideStale', async () => {
      const page = await feed.getFeed(REACH, { limit: 50 });
      const stale = page.items
        .filter((item) => item.isStale)
        .map((item) => item.postingId);
      expect(stale).toEqual([reachIds[8]]);

      expect(await reachFeed({ hideStale: true })).toEqual([
        'R1',
        'R2',
        'R3',
        'R4',
        'R5',
        'R6',
        'R7',
        'R9',
      ]);
    });

    it('maps the reach columns and the listing terms of the source', async () => {
      const { items } = await feed.getFeed(REACH, { limit: 50 });
      const r1 = items.find((item) => item.postingId === reachIds[1]);
      const r9 = items.find((item) => item.postingId === reachIds[9]);

      expect(r1?.job).toMatchObject({
        locationRestrictions: ['AR', 'BR'],
        remoteScope: 'restricted',
        expiresAt: null,
        attribution: {
          name: 'Reach Board',
          url: 'https://example.com/reach/1',
        },
        syndicationAllowed: false,
      });
      expect(r9?.job.expiresAt).toBe(new Date(now + DAY).toISOString());
    });

    it('facets count countries, worldwide and unknown reach', async () => {
      const facets = await feed.getFacets(REACH);

      expect(facets.countries).toEqual([
        { value: 'AR', count: 3 },
        { value: 'BR', count: 1 },
        { value: 'DE', count: 1 },
        { value: 'US', count: 1 },
      ]);
      expect(facets.worldwide).toBe(2);
      expect(facets.reachUnknown).toBe(1);
    });

    it('the migration backfill reads only JSearch "City, Region, CC" as a country', async () => {
      const sql = readFileSync(
        join(
          __dirname,
          '../../../../prisma/migrations/20261009200000_add_posting_reach_and_search_locations/migration.sql',
        ),
        'utf8',
      );
      const updates = sql
        .split(';')
        .map((chunk) => chunk.replace(/^\s*--.*$/gm, '').trim())
        .filter((statement) => statement.startsWith('UPDATE'));
      expect(updates).toHaveLength(2);

      const legacy: Array<[string, string, string, boolean]> = [
        ['jsearch', 'bf1', 'San Francisco, CA, US', false],
        ['jsearch', 'bf2', 'Little Rock, AR', false],
        ['jsearch', 'bf3', 'Indianapolis, IN', false],
        ['jsearch', 'bf4', 'Berlin, Berlin, DE', false],
        ['jsearch', 'bf5', 'Remote', true],
        ['fixture', 'bf6', 'Austin, TX, US', false],
        ['jsearch', 'bf7', 'Lisbon', false],
      ];
      const rollback = new Error('rollback');
      let backfilled: Array<{
        external_id: string;
        country: string | null;
        remote_scope: string | null;
      }> = [];
      await prisma
        .$transaction(async (tx) => {
          // Rows as they were before the migration: no reach data.
          for (const [source, key, location, isRemote] of legacy) {
            await tx.jobPosting.create({
              data: {
                source,
                external_id: `${TAG}-${key}`,
                title: 'Legacy',
                company: 'Legacy Co',
                description: 'Stored before reach existed.',
                location,
                is_remote: isRemote,
                content_hash: `hash-${key}`,
              },
            });
          }
          for (const statement of updates) {
            await tx.$executeRawUnsafe(statement);
          }
          backfilled = await tx.jobPosting.findMany({
            where: { external_id: { startsWith: `${TAG}-bf` } },
            select: { external_id: true, country: true, remote_scope: true },
            orderBy: { external_id: 'asc' },
          });
          // The updates touched every row of the table: undo them all.
          throw rollback;
        })
        .catch((error: unknown) => {
          if (error !== rollback) {
            throw error;
          }
        });

      expect(
        backfilled.map((row) => [
          row.external_id.slice(TAG.length + 1),
          row.country,
          row.remote_scope,
        ]),
      ).toEqual([
        ['bf1', 'US', null],
        ['bf2', null, null],
        ['bf3', null, null],
        ['bf4', 'DE', null],
        ['bf5', null, 'unknown'],
        ['bf6', null, null],
        ['bf7', null, null],
      ]);
    });

    it('an upsert stores the reach with its column types', async () => {
      const [row] = await postings.upsertListings([
        {
          id: `${TAG}-r-upsert`,
          source: SRC_R,
          title: 'Remote Backend Engineer',
          company: 'Reach Co',
          description: 'Go services.',
          url: 'https://example.com/reach/upsert',
          location: 'Remote: Argentina, Brazil',
          isRemote: true,
          postedDate: new Date(now - DAY),
          locationRestrictions: ['AR', 'BR', 'ZZ'],
          timezoneRestrictions: [-3, 5.75],
          remoteScope: 'restricted',
          expiresAt: new Date('2026-12-01T12:34:56.789Z'),
          seniority: 'entry',
        },
      ]);

      const stored = await prisma.jobPosting.findUniqueOrThrow({
        where: { id: row.id },
      });
      expect(stored).toMatchObject({
        location_restrictions: ['AR', 'BR'],
        timezone_restrictions: [-3, 5.75],
        remote_scope: 'restricted',
        country: null,
        expires_at: new Date('2026-12-01T12:34:56.789Z'),
        seniority: 'entry',
      });
      const [{ type }] = await prisma.$queryRaw<Array<{ type: string }>>`
        SELECT pg_typeof(expires_at)::text AS type
        FROM "user_content"."job_postings" WHERE id = ${row.id}`;
      expect(type).toBe('timestamp with time zone');
    });
  });

  describe('a board posting not returned for weeks', () => {
    let postingId = '';
    let boardId = '';
    const boardReadDaysAgo = (days: number) =>
      prisma.companyBoard.update({
        where: { id: boardId },
        data: { last_read_at: new Date(now - days * DAY) },
      });
    const seenFeed = async (query: FeedQueryDto) =>
      (await feed.getFeed(SEEN, query)).items;

    beforeAll(async () => {
      await prisma.appUser.create({
        data: { auth0_user_id: SEEN, email: `${TAG}-seen@feed-db.invalid` },
      });
      boardId = (
        await prisma.companyBoard.create({
          data: {
            site: SRC_S,
            slug: 'acme',
            slug_key: 'acme',
            origin: 'list',
            status: 'active',
          },
        })
      ).id;
      postingId = (
        await prisma.jobPosting.create({
          data: {
            source: SRC_S,
            external_id: `${TAG}-s1`,
            title: 'Board Engineer',
            company: 'Acme',
            description: 'A posting a company board lists.',
            posted_at: new Date(now - 2 * DAY),
            content_hash: 'hash-s1',
            // A search last returned it 30 days ago.
            last_seen_at: new Date(now - 30 * DAY),
          },
        })
      ).id;
      await prisma.boardListing.create({
        data: { board_id: boardId, posting_id: postingId },
      });
      await prisma.userJobState.create({
        data: { auth0_user_id: SEEN, posting_id: postingId },
      });
    });

    afterAll(async () => {
      await prisma.userJobState.deleteMany({ where: { auth0_user_id: SEEN } });
      // Cascades to its listing.
      await prisma.jobPosting.deleteMany({ where: { source: SRC_S } });
      await prisma.companyBoard.deleteMany({ where: { site: SRC_S } });
      await prisma.appUser.deleteMany({ where: { auth0_user_id: SEEN } });
    });

    it('is not stale when neither a search (30 days ago) nor its board (15 days ago) returned it lately: kept by hideStale, in the feed and the detail', async () => {
      await boardReadDaysAgo(15);

      const [item] = await seenFeed({});

      expect([item.postingId, item.isStale]).toEqual([postingId, false]);
      expect(
        (await seenFeed({ hideStale: true })).map((each) => each.postingId),
      ).toEqual([postingId]);
      expect((await feed.getDetail(SEEN, postingId)).item.isStale).toBe(false);
    });
  });

  describe('salaries in USD (exchange rates)', () => {
    const payIds: Record<string, string> = {};
    /** USD per unit of the test currencies. */
    const RATES: Record<string, number> = {
      USD: 1,
      ARS: 1 / 1500,
      EUR: 1.1,
      PLN: 0.25,
    };
    const PAY_SEEDS: Record<
      string,
      { min: number | null; max: number | null; currency: string | null }
    > = {
      ars: { min: 24_000_000, max: 36_000_000, currency: 'ARS' },
      eur: { min: 90_000, max: null, currency: ' eur ' },
      usd: { min: 110_000, max: 130_000, currency: 'USD' },
      unknown: { min: 500_000, max: null, currency: 'ZZZ' },
      none: { min: 60_000, max: null, currency: null },
      unpaid: { min: null, max: null, currency: 'EUR' },
    };
    let savedRates: Array<{
      code: string;
      usd_per_unit: number;
      source_updated_at: Date | null;
      fetched_at: Date;
    }> = [];
    let recomputed = 0;

    const payFeed = async (query: FeedQueryDto) =>
      (await feed.getFeed(PAY, { limit: 50, ...query })).items
        .map(
          (item) =>
            Object.keys(payIds).find((key) => payIds[key] === item.postingId) ??
            '?',
        )
        .sort();

    beforeAll(async () => {
      savedRates = await prisma.currencyRate.findMany({
        where: { code: { in: Object.keys(RATES) } },
      });
      for (const [code, usdPerUnit] of Object.entries(RATES)) {
        await prisma.currencyRate.upsert({
          where: { code },
          create: { code, usd_per_unit: usdPerUnit, fetched_at: new Date() },
          update: { usd_per_unit: usdPerUnit },
        });
      }
      await prisma.appUser.create({
        data: { auth0_user_id: PAY, email: `${TAG}-pay@feed-db.invalid` },
      });
      for (const [key, seed] of Object.entries(PAY_SEEDS)) {
        const posting = await prisma.jobPosting.create({
          data: {
            source: SRC_P,
            external_id: `${TAG}-${key}`,
            title: `Pay ${key}`,
            company: 'Pay Co',
            description: `Pay posting ${key}.`,
            salary_min: seed.min,
            salary_max: seed.max,
            salary_currency: seed.currency,
            posted_at: new Date(now - DAY),
            content_hash: `hash-pay-${key}`,
          },
        });
        payIds[key] = posting.id;
        await prisma.userJobState.create({
          data: { auth0_user_id: PAY, posting_id: posting.id },
        });
      }
      recomputed = (await rates.recomputeUsdSalaries()).changed;
    });

    afterAll(async () => {
      await prisma.userJobState.deleteMany({ where: { auth0_user_id: PAY } });
      await prisma.jobPosting.deleteMany({ where: { source: SRC_P } });
      await prisma.appUser.deleteMany({ where: { auth0_user_id: PAY } });
      await prisma.currencyRate.deleteMany({
        where: { code: { in: Object.keys(RATES) } },
      });
      if (savedRates.length > 0) {
        await prisma.currencyRate.createMany({ data: savedRates });
      }
    });

    it('the recompute converts every posting with a salary in a known currency, in one UPDATE', async () => {
      const rows = await prisma.jobPosting.findMany({
        where: { source: SRC_P },
        select: {
          external_id: true,
          salary_min_usd: true,
          salary_max_usd: true,
        },
      });
      const usd = Object.fromEntries(
        rows.map((row) => [
          row.external_id.slice(TAG.length + 1),
          [row.salary_min_usd, row.salary_max_usd],
        ]),
      );

      expect(usd).toEqual({
        ars: [16_000, 24_000],
        eur: [99_000, null],
        usd: [110_000, 130_000],
        unknown: [null, null],
        none: [null, null],
        unpaid: [null, null],
      });
      // The pay postings with a known currency and a salary, at least.
      expect(recomputed).toBeGreaterThanOrEqual(3);
    });

    it('salaryMin compares annual USD, keeping salaries it cannot convert', async () => {
      expect(await payFeed({ salaryMin: 50_000 })).toEqual([
        'eur',
        'none',
        'unknown',
        'unpaid',
        'usd',
      ]);
      expect(await payFeed({ salaryMin: 100_000 })).toEqual([
        'none',
        'unknown',
        'unpaid',
        'usd',
      ]);
      expect(await payFeed({ salaryMin: 20_000 })).toEqual([
        'ars',
        'eur',
        'none',
        'unknown',
        'unpaid',
        'usd',
      ]);
    });

    it('salaryRequired still reads the salary in any currency', async () => {
      expect(
        await payFeed({ salaryMin: 100_000, salaryRequired: true }),
      ).toEqual(['none', 'unknown', 'usd']);
    });

    it('a recompute rewrites no row whose USD values are current, and batches give the same values', async () => {
      await rates.recomputeUsdSalaries();
      expect((await rates.recomputeUsdSalaries()).changed).toBe(0);

      await prisma.jobPosting.updateMany({
        where: { source: SRC_P },
        data: { salary_min_usd: null, salary_max_usd: null },
      });
      expect((await rates.recomputeUsdSalaries(2)).changed).toBe(3);
      const ars = await prisma.jobPosting.findUniqueOrThrow({
        where: { id: payIds.ars },
      });
      expect([ars.salary_min_usd, ars.salary_max_usd]).toEqual([
        16_000, 24_000,
      ]);
      // Batches of 2 walk every posting with a salary, the board index's
      // (tens of thousands on 5899) among them.
    }, 300_000);

    it('an upsert without a rate for the currency keeps the stored USD values', async () => {
      // A service that never loaded the table: EUR has no rate in memory.
      const unloaded = new JobPostingsService(
        asService,
        logger,
        new ExchangeRatesService(asService, {
          log: jest.fn(),
          warn: jest.fn(),
        } as unknown as LoggerService),
      );
      const [row] = await unloaded.upsertListings([
        {
          id: `${TAG}-eur`,
          source: SRC_P,
          title: 'Pay eur',
          company: 'Pay Co',
          description: 'Pay posting eur.',
          url: '',
          location: '',
          postedDate: new Date(now - DAY),
          salaryMin: 90_000,
          salaryCurrency: 'EUR',
        },
      ]);

      expect(row.salary_min_usd).toBe(99_000);
    });

    it('a refresh leaves the fetch to the instance holding the lock, or to fresh rates', async () => {
      const warn = jest.fn();
      const quiet = { log: jest.fn(), warn } as unknown as LoggerService;
      // Any fetch would fail fast: nothing listens there.
      process.env.EXCHANGE_RATES_URL = 'http://127.0.0.1:9/rates';
      const other = new ExchangeRatesService(asService, quiet);
      const fresh = new ExchangeRatesService(asService, quiet);
      delete process.env.EXCHANGE_RATES_URL;

      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      let taken!: () => void;
      const lockTaken = new Promise<void>((resolve) => {
        taken = resolve;
      });
      const holder = prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(${EXCHANGE_RATES_LOCK_KEY}::bigint)`;
          taken();
          await held;
        },
        { timeout: 20_000 },
      );
      await lockTaken;
      // A year on, so only the lock stops the fetch.
      const whileLocked = await other.refresh(Date.now() + 365 * DAY);
      release();
      await holder;

      expect(whileLocked).toBe(false);
      // The test rates were fetched just now (beforeAll): fresh.
      expect(await fresh.refresh(Date.now())).toBe(false);
      expect(warn).not.toHaveBeenCalledWith(
        expect.stringContaining('fetch failed'),
      );
      // Both reloaded the stored rates instead.
      expect(other.toUsd(1_500, 'ARS')).toBe(1);
      expect(fresh.toUsd(100, 'EUR')).toBe(110);
    });

    it('the feed item carries the USD salaries', async () => {
      const { items } = await feed.getFeed(PAY, { limit: 50 });
      const ars = items.find((item) => item.postingId === payIds.ars);

      expect(ars?.job).toMatchObject({
        salaryMin: 24_000_000,
        salaryCurrency: 'ARS',
        salaryMinUsd: 16_000,
        salaryMaxUsd: 24_000,
      });
      expect(
        items.find((item) => item.postingId === payIds.unknown)?.job,
      ).toMatchObject({ salaryMinUsd: null, salaryMaxUsd: null });
    });

    it('salaryMin in another currency and per month is converted to annual USD', async () => {
      await rates.reload();

      // ARS 2,000,000 a month = USD 16,000 a year: ARS (max 24,000) passes.
      expect(
        await payFeed({
          salaryMin: 2_000_000,
          salaryCurrency: 'ARS',
          salaryPeriod: 'month',
        }),
      ).toEqual(['ars', 'eur', 'none', 'unknown', 'unpaid', 'usd']);
      // ARS 3,500,000 a month = USD 28,000: ARS drops.
      expect(
        await payFeed({
          salaryMin: 3_500_000,
          salaryCurrency: 'ARS',
          salaryPeriod: 'month',
        }),
      ).toEqual(['eur', 'none', 'unknown', 'unpaid', 'usd']);
      // PLN 30,000 a month = USD 90,000: EUR (99,000) and USD pass.
      expect(
        await payFeed({
          salaryMin: 30_000,
          salaryCurrency: 'PLN',
          salaryPeriod: 'month',
        }),
      ).toEqual(['eur', 'none', 'unknown', 'unpaid', 'usd']);
      // EUR 100,000 a year = USD 110,000: EUR (99,000) drops.
      expect(
        await payFeed({ salaryMin: 100_000, salaryCurrency: 'EUR' }),
      ).toEqual(['none', 'unknown', 'unpaid', 'usd']);
      // Defaults: USD per year, as before.
      expect(
        await payFeed({
          salaryMin: 100_000,
          salaryCurrency: 'USD',
          salaryPeriod: 'year',
        }),
      ).toEqual(await payFeed({ salaryMin: 100_000 }));
    });

    it('answers 400 UNKNOWN_CURRENCY for a currency with no rate', async () => {
      const error = await feed
        .getFeed(PAY, { salaryMin: 1_000, salaryCurrency: 'ZZZ' })
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getStatus()).toBe(400);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'UNKNOWN_CURRENCY',
        details: { currency: 'ZZZ' },
      });
    });

    it('the recompute leaves implausible salaries without USD values, keeping them as posted', async () => {
      const seed = async (
        key: string,
        salary: {
          salary_min: number | null;
          salary_max: number | null;
          salary_currency: string;
          salary_period?: string;
          salary_min_usd?: number;
          salary_max_usd?: number;
        },
      ) =>
        (
          await prisma.jobPosting.create({
            data: {
              source: SRC_P,
              external_id: `${TAG}-${key}`,
              title: `Pay ${key}`,
              company: 'Pay Co',
              description: `Pay posting ${key}.`,
              content_hash: `hash-pay-${key}`,
              ...salary,
            },
          })
        ).id;
      const ids: Record<string, string> = {
        // A monthly amount read as yearly: EUR 800 is USD 880, below 1,000.
        tiny: await seed('tiny', {
          salary_min: 800,
          salary_max: 1_500,
          salary_currency: 'EUR',
          salary_period: 'year',
          salary_min_usd: 880,
          salary_max_usd: 1_650,
        }),
        // A typo: USD 3,000,000, above 2,000,000.
        huge: await seed('huge', {
          salary_min: 3_000_000,
          salary_max: 2_100_000,
          salary_currency: 'USD',
          salary_min_usd: 3_000_000,
          salary_max_usd: 2_100_000,
        }),
        // EUR 909 is USD 999.9 and EUR 1,818,182 is USD 2,000,000.2: within
        // the bounds once rounded, as on upsert.
        edge: await seed('edge', {
          salary_min: 909,
          salary_max: 1_818_182,
          salary_currency: 'EUR',
        }),
        // No rate for the currency: left as it is, however small.
        norate: await seed('norate', {
          salary_min: 10,
          salary_max: null,
          salary_currency: 'ZZZ',
          salary_period: 'month',
        }),
      };

      const result = await rates.recomputeUsdSalaries();

      const rows = await prisma.jobPosting.findMany({
        where: { id: { in: Object.values(ids) } },
        select: {
          id: true,
          salary_min: true,
          salary_max: true,
          salary_currency: true,
          salary_period: true,
          salary_min_usd: true,
          salary_max_usd: true,
        },
      });
      const byKey = Object.fromEntries(
        rows.map(
          ({ id, ...salary }) =>
            [
              Object.keys(ids).find((key) => ids[key] === id) ?? id,
              salary,
            ] as const,
        ),
      );
      expect(byKey).toEqual({
        tiny: {
          salary_min: 800,
          salary_max: 1_500,
          salary_currency: 'EUR',
          salary_period: 'year',
          salary_min_usd: null,
          salary_max_usd: null,
        },
        huge: {
          salary_min: 3_000_000,
          salary_max: 2_100_000,
          salary_currency: 'USD',
          salary_period: null,
          salary_min_usd: null,
          salary_max_usd: null,
        },
        edge: {
          salary_min: 909,
          salary_max: 1_818_182,
          salary_currency: 'EUR',
          salary_period: null,
          salary_min_usd: 1_000,
          salary_max_usd: 2_000_000,
        },
        norate: {
          salary_min: 10,
          salary_max: null,
          salary_currency: 'ZZZ',
          salary_period: 'month',
          salary_min_usd: null,
          salary_max_usd: null,
        },
      });
      // At least these two (the table may hold other implausible rows).
      expect(result.implausible).toBeGreaterThanOrEqual(2);
      // The plausible ones keep their USD values.
      const ars = await prisma.jobPosting.findUniqueOrThrow({
        where: { id: payIds.ars },
      });
      expect([ars.salary_min, ars.salary_min_usd]).toEqual([
        24_000_000, 16_000,
      ]);
    });

    // Last of the block: it moves the ARS rate the tests above rely on.
    it('a rate that moved more than 50% waits for a fetch 12 hours later to confirm it', async () => {
      const HOUR = 60 * 60 * 1000;
      // A local stand-in for the rates API (stored ARS: 1,500 per USD).
      let arsPerUsd = 3_500;
      const server = createServer((_request, response) => {
        response.setHeader('Content-Type', 'application/json');
        response.end(
          JSON.stringify({
            result: 'success',
            time_last_update_utc: 'Fri, 09 Oct 2026 00:02:31 +0000',
            time_next_update_utc: 'Sat, 10 Oct 2026 00:02:31 +0000',
            base_code: 'USD',
            rates: { USD: 1, ARS: arsPerUsd, EUR: 1 / 1.1, PLN: 4 },
          }),
        );
      });
      await new Promise<void>((resolve) =>
        server.listen(0, '127.0.0.1', resolve),
      );
      const { port } = server.address() as AddressInfo;
      process.env.EXCHANGE_RATES_URL = `http://127.0.0.1:${port}/rates`;
      const log = jest.fn();
      const warn = jest.fn();
      const local = new ExchangeRatesService(asService, {
        log,
        warn,
      } as unknown as LoggerService);
      delete process.env.EXCHANGE_RATES_URL;
      // ARS per USD, rounded: a float sent as a raw query parameter can come
      // back one unit off in its last digit.
      const storedArs = async () => {
        const row = await prisma.currencyRate.findUniqueOrThrow({
          where: { code: 'ARS' },
        });
        return {
          perUsd: Math.round(1 / row.usd_per_unit),
          pendingPerUsd:
            row.pending_usd_per_unit === null
              ? null
              : Math.round(1 / row.pending_usd_per_unit),
          pendingSince: row.pending_since,
        };
      };
      // Past the hour gap of the rates stored in beforeAll.
      const start = Date.now() + 2 * HOUR;

      try {
        // Down 57%: the stored rate stays, the new one is pending.
        expect(await local.refresh(start)).toBe(true);
        expect(await storedArs()).toEqual({
          perUsd: 1_500,
          pendingPerUsd: 3_500,
          pendingSince: new Date(start),
        });
        expect(local.toUsd(1_500, 'ARS')).toBe(1);

        // 6 hours later, 2.9% off the pending rate: still waiting.
        arsPerUsd = 3_600;
        expect(await local.refresh(start + 6 * HOUR)).toBe(true);
        expect(await storedArs()).toEqual({
          perUsd: 1_500,
          pendingPerUsd: 3_500,
          pendingSince: new Date(start),
        });

        // 12 hours after it was first fetched: the new rate is taken.
        expect(await local.refresh(start + 12 * HOUR)).toBe(true);
        expect(await storedArs()).toEqual({
          perUsd: 3_600,
          pendingPerUsd: null,
          pendingSince: null,
        });
        expect(local.toUsd(3_600, 'ARS')).toBe(1);
        expect(warn).toHaveBeenCalledWith(
          'Exchange rate moves of more than 50% confirmed 12 hours later, new rates taken: ARS',
        );
        // The salaries follow: ARS 24,000,000 is USD 6,667 now.
        const ars = await prisma.jobPosting.findUniqueOrThrow({
          where: { id: payIds.ars },
        });
        expect(ars.salary_min_usd).toBe(6_667);

        // A spike, then a fetch back near the stored rate: dropped.
        arsPerUsd = 9_000;
        expect(await local.refresh(start + 13 * HOUR)).toBe(true);
        expect(await storedArs()).toEqual({
          perUsd: 3_600,
          pendingPerUsd: 9_000,
          pendingSince: new Date(start + 13 * HOUR),
        });
        arsPerUsd = 3_700;
        expect(await local.refresh(start + 14 * HOUR)).toBe(true);
        expect(await storedArs()).toEqual({
          perUsd: 3_700,
          pendingPerUsd: null,
          pendingSince: null,
        });
        expect(log).toHaveBeenCalledWith(
          'Pending exchange rate moves dropped, back within 50% of the stored rates: ARS',
        );
      } finally {
        server.close();
      }
    });
  });

  describe('company stacks', () => {
    const STACK = `auth0|feed-db-stack-${TAG}`;
    const PAGES = `auth0|feed-db-pages-${TAG}`;
    const TIMED = `auth0|feed-db-timed-${TAG}`;
    const SRC_S = `fdb-${TAG}-s`;
    const stackIds: Record<string, string> = {};
    const pageIds: string[] = [];
    /** `last_found_at` of the two searches that found STACK's postings. */
    const SEARCHED = {
      old: new Date(now - 10 * DAY),
      new: new Date(now - DAY),
    };

    /**
     * STACK's feed: the company, found and posted (days ago), the stored
     * overall match, and the search (and rank in it) that last found it.
     * Stacks: Acme (A1 to A3, case and suffix variants, H1 hidden), Acme
     * Labs (A4, a longer name), Beta (B1, B2 applied), Gamma (C1) and two
     * placeholder companies (U1, U2). A1 and A3 are remote.
     */
    const STACK_SEEDS: Record<
      string,
      {
        company: string;
        found: number;
        posted: number | null;
        match: number | null;
        search: 'old' | 'new';
        rank: number;
        remote?: boolean;
        mark?: 'saved_at' | 'applied_at' | 'hidden_at';
      }
    > = {
      A1: {
        company: 'Acme',
        found: 1,
        posted: 10,
        match: 50,
        search: 'old',
        rank: 0,
        remote: true,
      },
      A2: {
        company: 'ACME, Inc.',
        found: 5,
        posted: 1,
        match: null,
        search: 'new',
        rank: 3,
      },
      A3: {
        company: 'acme',
        found: 6,
        posted: 20,
        match: 90,
        search: 'old',
        rank: 1,
        remote: true,
        mark: 'saved_at',
      },
      A4: {
        company: 'Acme Labs',
        found: 8,
        posted: 30,
        match: null,
        search: 'old',
        rank: 4,
      },
      B1: {
        company: 'Beta',
        found: 2,
        posted: 3,
        match: 70,
        search: 'new',
        rank: 0,
      },
      B2: {
        company: 'Beta',
        found: 3,
        posted: null,
        match: null,
        search: 'new',
        rank: 1,
        mark: 'applied_at',
      },
      C1: {
        company: 'Gamma S.A.',
        found: 4,
        posted: 2,
        match: 95,
        search: 'old',
        rank: 2,
      },
      U1: {
        company: 'Unknown Company',
        found: 2.5,
        posted: 4,
        match: null,
        search: 'new',
        rank: 2,
      },
      U2: {
        company: 'Unknown Company',
        found: 7,
        posted: 5,
        match: 60,
        search: 'old',
        rank: 3,
      },
      H1: {
        company: 'Acme',
        found: 0.5,
        posted: 1,
        match: null,
        search: 'new',
        rank: 4,
        mark: 'hidden_at',
      },
    };
    const stackName = (postingId: string): string =>
      Object.keys(stackIds).find((key) => stackIds[key] === postingId) ?? '?';
    const stackNames = (items: FeedItemDto[]): string[] =>
      items.map((item) => stackName(item.postingId));

    /** One feed row of `userId` per company, found a minute apart in this order. */
    async function seedRows(
      userId: string,
      companies: string[],
      prefix: string,
    ): Promise<string[]> {
      await prisma.jobPosting.createMany({
        data: companies.map((company, index) => ({
          source: SRC_S,
          external_id: `${TAG}-${prefix}-${index}`,
          title: `Role ${index}`,
          company,
          description: `Stacked posting ${index}.`,
          posted_at: new Date(now - DAY),
          content_hash: `hash-${prefix}-${index}`,
        })),
      });
      const postings = await prisma.jobPosting.findMany({
        where: {
          source: SRC_S,
          external_id: { startsWith: `${TAG}-${prefix}-` },
        },
        select: { id: true, external_id: true },
      });
      const byExternalId = new Map(
        postings.map((posting) => [posting.external_id, posting.id]),
      );
      const ids = companies.map(
        (_company, index) =>
          byExternalId.get(`${TAG}-${prefix}-${index}`) as string,
      );
      await prisma.userJobState.createMany({
        data: ids.map((postingId, index) => {
          const foundAt = new Date(now - (index + 1) * 60_000);
          return {
            auth0_user_id: userId,
            posting_id: postingId,
            first_found_at: foundAt,
            last_found_at: foundAt,
            relevance_rank: index,
          };
        }),
      });
      return ids;
    }

    beforeAll(async () => {
      await prisma.appUser.createMany({
        data: [STACK, PAGES, TIMED].map((userId, index) => ({
          auth0_user_id: userId,
          email: `${TAG}-stack-${index}@feed-db.invalid`,
        })),
      });
      for (const [key, seed] of Object.entries(STACK_SEEDS)) {
        const posting = await prisma.jobPosting.create({
          data: {
            source: SRC_S,
            external_id: `${TAG}-${key}`,
            title: `Stack ${key}`,
            company: seed.company,
            description: `Stack posting ${key}.`,
            is_remote: seed.remote ?? false,
            posted_at:
              seed.posted === null ? null : new Date(now - seed.posted * DAY),
            content_hash: `hash-stack-${key}`,
          },
        });
        stackIds[key] = posting.id;
        await prisma.userJobState.create({
          data: {
            auth0_user_id: STACK,
            posting_id: posting.id,
            first_found_at: new Date(now - seed.found * DAY),
            last_found_at: SEARCHED[seed.search],
            relevance_rank: seed.rank,
            match_overall: seed.match,
            ...(seed.mark ? { [seed.mark]: new Date(now - DAY) } : {}),
          },
        });
      }

      // PAGES: 25 companies found in turn, then 7 more of the first and 2
      // more of the second (some spelled with a legal suffix).
      const company = (n: number) => `Pages Co ${String(n).padStart(2, '0')}`;
      pageIds.push(
        ...(await seedRows(
          PAGES,
          [
            ...Array.from({ length: 25 }, (_v, index) => company(index + 1)),
            ...Array.from({ length: 7 }, (_v, index) =>
              index % 2 === 0 ? `${company(1)}, Inc.` : company(1),
            ),
            `${company(2)} LLC`,
            company(2),
          ],
          'pages',
        )),
      );

      // TIMED: 2,000 rows of 500 companies, 100 of them placeholders.
      await seedRows(
        TIMED,
        Array.from({ length: 2000 }, (_v, index) =>
          index % 20 === 19 ? 'Unknown Company' : `Timed ${index % 500}`,
        ),
        'timed',
      );
    });

    afterAll(async () => {
      await prisma.userJobState.deleteMany({
        where: { auth0_user_id: { in: [STACK, PAGES, TIMED] } },
      });
      await prisma.jobPosting.deleteMany({ where: { source: SRC_S } });
      await prisma.appUser.deleteMany({
        where: { auth0_user_id: { in: [STACK, PAGES, TIMED] } },
      });
    });

    it.each<[FeedSort, string[][]]>([
      ['found', [['A1', 'A2', 'A3'], ['B1'], ['U1'], ['C1'], ['U2'], ['A4']]],
      ['posted', [['A2', 'A1', 'A3'], ['C1'], ['B1'], ['U1'], ['U2'], ['A4']]],
      ['match', [['C1'], ['A3', 'A1', 'A2'], ['B1'], ['U2'], ['U1'], ['A4']]],
      [
        'relevance',
        [['B1'], ['U1'], ['A2', 'A1', 'A3'], ['C1'], ['U2'], ['A4']],
      ],
    ])(
      'sort %s: each stack sits at its best job and keeps its jobs in order',
      async (sort, expected) => {
        const stacked = await feed.getFeed(STACK, { stack: true, sort });
        const flat = await feed.getFeed(STACK, { sort });

        expect(
          stacked.stacks?.map((stack) => stack.postingIds.map(stackName)),
        ).toEqual(expected);
        expect(stackNames(stacked.items)).toEqual(expected.flat());
        // The flat feed of the same sort, grouped in its order.
        const order = stackNames(flat.items);
        const byOrder = (names: string[]) =>
          [...names].sort((a, b) => order.indexOf(a) - order.indexOf(b));
        expect(byOrder(expected.map((names) => names[0]))).toEqual(
          expected.map((names) => names[0]),
        );
        expect(expected.map(byOrder)).toEqual(expected);
        // A stack is named after its first job's company, as posted.
        const acmeFirst = expected.find((names) => names.includes('A1'))?.[0];
        expect(
          stacked.stacks?.find((stack) => stack.key === 'acme')?.company,
        ).toBe(STACK_SEEDS[acmeFirst ?? '']?.company);
      },
    );

    it('never groups placeholder companies: one stack per posting', async () => {
      const { stacks } = await feed.getFeed(STACK, { stack: true });

      expect(stacks?.map((stack) => stack.key)).toEqual([
        'acme',
        'beta',
        `posting:${stackIds.U1}`,
        'gamma',
        `posting:${stackIds.U2}`,
        'acme labs',
      ]);
      expect(stacks?.[2]).toEqual({
        key: `posting:${stackIds.U1}`,
        company: 'Unknown Company',
        total: 1,
        postingIds: [stackIds.U1],
      });
    });

    it('total counts jobs, stackTotal stacks and hasMore the stacks after the page; hidden, applied and filtered-out jobs are not counted', async () => {
      const first = await feed.getFeed(STACK, { stack: true, limit: 4 });
      const second = await feed.getFeed(STACK, {
        stack: true,
        limit: 4,
        page: 2,
      });

      expect(first).toMatchObject({
        total: 8,
        stackTotal: 6,
        page: 1,
        limit: 4,
        hasMore: true,
      });
      // H1 (Acme, hidden) and B2 (Beta, applied) are not in view all.
      expect(first.stacks?.[0]).toMatchObject({ key: 'acme', total: 3 });
      expect(second.stacks?.map((stack) => stack.key)).toEqual([
        `posting:${stackIds.U2}`,
        'acme labs',
      ]);
      expect(second).toMatchObject({ total: 8, stackTotal: 6, hasMore: false });

      const remote = await feed.getFeed(STACK, { stack: true, remote: true });
      expect(remote.stacks).toEqual([
        {
          key: 'acme',
          company: 'Acme',
          total: 2,
          postingIds: [stackIds.A1, stackIds.A3],
        },
      ]);
      expect(remote).toMatchObject({ total: 2, stackTotal: 1, hasMore: false });

      // hideApplied changes nothing: B2 is already out.
      const notApplied = await feed.getFeed(STACK, {
        stack: true,
        hideApplied: true,
      });
      expect(
        notApplied.stacks?.find((stack) => stack.key === 'beta'),
      ).toMatchObject({ total: 1, postingIds: [stackIds.B1] });
      expect(notApplied).toMatchObject({ total: 8, stackTotal: 6 });
    });

    it.each<[string, FeedQueryDto, string[]]>([
      ['view saved', { view: 'saved' }, ['A3']],
      ['view applied', { view: 'applied' }, ['B2']],
      ['view hidden', { view: 'hidden' }, ['H1']],
      ['a companies filter', { companies: ['Acme'] }, ['A1', 'A2', 'A3', 'A4']],
    ])(
      'stack is ignored with %s: the flat page',
      async (_name, query, names) => {
        const response = await feed.getFeed(STACK, { ...query, stack: true });

        expect(stackNames(response.items)).toEqual(names);
        expect(response).toMatchObject({ total: names.length, hasMore: false });
        expect(response).not.toHaveProperty('stacks');
        expect(response).not.toHaveProperty('stackTotal');
      },
    );

    it('stackKey returns that key flat: case and suffix variants in, a longer name out, filters and sort applied', async () => {
      const acme = await feed.getFeed(STACK, { stackKey: 'acme' });
      expect(stackNames(acme.items)).toEqual(['A1', 'A2', 'A3']);
      expect(acme).toMatchObject({ total: 3, page: 1, hasMore: false });
      expect(acme).not.toHaveProperty('stacks');

      const posted = await feed.getFeed(STACK, {
        stackKey: 'acme',
        sort: 'posted',
      });
      expect(stackNames(posted.items)).toEqual(['A2', 'A1', 'A3']);

      const remoteByMatch = await feed.getFeed(STACK, {
        stackKey: 'acme',
        remote: true,
        sort: 'match',
      });
      expect(stackNames(remoteByMatch.items)).toEqual(['A3', 'A1']);
      expect(remoteByMatch.total).toBe(2);

      const paged = await feed.getFeed(STACK, {
        stackKey: 'acme',
        limit: 2,
        page: 2,
      });
      expect(stackNames(paged.items)).toEqual(['A3']);
      expect(paged).toMatchObject({ total: 3, hasMore: false });

      expect(
        stackNames(
          (await feed.getFeed(STACK, { stackKey: 'acme labs' })).items,
        ),
      ).toEqual(['A4']);
      expect(
        stackNames(
          (await feed.getFeed(STACK, { stackKey: `posting:${stackIds.U1}` }))
            .items,
        ),
      ).toEqual(['U1']);
      // Another user's stack key reads only this user's rows.
      expect((await feed.getFeed(PAGES, { stackKey: 'acme' })).items).toEqual(
        [],
      );
    });

    it('page 2 starts at stack 21, no company split across pages; each stack holds its first 5 jobs and counts them all', async () => {
      const first = await feed.getFeed(PAGES, { stack: true });
      const second = await feed.getFeed(PAGES, { stack: true, page: 2 });
      const whole = await feed.getFeed(PAGES, { stack: true, limit: 50 });
      const keys = (stacks: typeof first.stacks) =>
        (stacks ?? []).map((stack) => stack.key);

      expect(first).toMatchObject({
        total: 34,
        stackTotal: 25,
        limit: 20,
        hasMore: true,
      });
      expect(first.stacks).toHaveLength(20);
      expect(second).toMatchObject({
        total: 34,
        stackTotal: 25,
        page: 2,
        hasMore: false,
      });
      expect(keys(second.stacks)).toEqual(keys(whole.stacks).slice(20));
      expect(keys(second.stacks)[0]).toBe('pages co 21');
      expect(
        keys(first.stacks).filter((key) => keys(second.stacks).includes(key)),
      ).toEqual([]);

      // Pages Co 01: 8 jobs, the first 5 held, in order.
      const first01 = [0, 25, 26, 27, 28].map((index) => pageIds[index]);
      expect(first.stacks?.[0]).toEqual({
        key: 'pages co 01',
        company: 'Pages Co 01',
        total: 8,
        postingIds: first01,
      });
      expect(first.stacks?.[1]).toMatchObject({
        key: 'pages co 02',
        total: 3,
        postingIds: [1, 32, 33].map((index) => pageIds[index]),
      });
      expect(first.items.map((item) => item.postingId)).toEqual(
        first.stacks?.flatMap((stack) => stack.postingIds),
      );
      expect(first.items).toHaveLength(5 + 3 + 18);
      // Page 2 holds no job of a page-1 company, though the flat feed
      // lists the later Pages Co 01 jobs after Pages Co 21 to 25.
      expect(second.items.map((item) => item.postingId)).toEqual(
        [20, 21, 22, 23, 24].map((index) => pageIds[index]),
      );
    });

    it('stacks 2,000 rows in under max(1 s, 10 times a flat page), printing both median times', async () => {
      const time = async (query: FeedQueryDto): Promise<number> => {
        const runs: number[] = [];
        for (let run = 0; run < 5; run++) {
          const start = performance.now();
          await feed.getFeed(TIMED, query);
          runs.push(performance.now() - start);
        }
        return runs.sort((a, b) => a - b)[2];
      };

      const stacked = await feed.getFeed(TIMED, { stack: true });
      expect(stacked).toMatchObject({
        total: 2000,
        // 475 companies (25 have only placeholder rows), and 100 placeholders.
        stackTotal: 475 + 100,
        hasMore: true,
      });
      expect(stacked.stacks?.[0]).toMatchObject({ key: 'timed 0', total: 4 });
      // Timed 0 to 18 (4 jobs each), then a placeholder.
      expect(stacked.items).toHaveLength(19 * 4 + 1);

      const flatMs = await time({});
      const stackedMs = await time({ stack: true });
      console.info(
        `Feed over 2,000 rows, median of 5: flat ${flatMs.toFixed(1)} ms, stacked ${stackedMs.toFixed(1)} ms`,
      );
      expect(stackedMs).toBeLessThan(Math.max(1000, flatMs * 10));
    });
  });
});
