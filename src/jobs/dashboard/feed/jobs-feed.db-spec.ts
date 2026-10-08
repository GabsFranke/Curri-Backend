/**
 * Real-database checks of the feed: every view, age, filter and sort of
 * `buildFeedQuery` run as SQL through Prisma (relation filters, `nulls:
 * 'last'`, the COALESCE salary rule), the flags and counts, the state
 * mutations and the tailor claim on real timestamps.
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
import { HttpException } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import type { CvService } from '../../../cv/cv.service';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobSearchService } from '../../shared/services/job-search.service';
import { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import { JobsUserStateService } from '../jobs-user-state.service';
import { FeedItemDto, FeedQueryDto } from './dto/feed.dto';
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
const SRC_A = `fdb-${TAG}`;
const SRC_B = `fdb-${TAG}-b`;

interface Seed {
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
 * P1..P6. Runs: R1 (3 days ago) and R2 (1 hour ago), both completed, plus a
 * later failed run that must not count as the latest.
 * - P1: R2 rank 0, remote, max 120k, posted 2d, scored strong (current fp)
 * - P2: R2 rank 1, on-site, min 80k only, posted 40d (stale), scored
 *   moderate with an old fingerprint (outdated)
 * - P3: R1 rank 0, remote, no salary, no posted date, unseen by providers
 *   for 20d (stale), saved
 * - P4: R1 rank 1, on-site, max 50k, posted 70d, saved + hidden + applied
 * - P5: R2 rank 2, source B, remote, 200k-250k, posted 1d, seen, tailored
 *   CV that does not exist
 * - P6: first R1, re-found by R2 at rank 3, on-site, min 90k max 60k
 *   (COALESCE takes max), posted 5d
 */
const SEEDS: Record<number, Seed> = {
  1: {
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
    source: SRC_A,
    remote: true,
    salaryMin: null,
    salaryMax: null,
    postedDaysAgo: null,
    lastSeenDaysAgo: 20,
    firstRun: 1,
    lastRun: 1,
    rank: 0,
    marks: { saved: true },
  },
  4: {
    source: SRC_A,
    remote: false,
    salaryMin: null,
    salaryMax: 50000,
    postedDaysAgo: 70,
    lastSeenDaysAgo: 3,
    firstRun: 1,
    lastRun: 1,
    rank: 1,
    marks: { saved: true, hidden: true, applied: true },
  },
  5: {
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
    source: SRC_A,
    remote: false,
    salaryMin: 90000,
    salaryMax: 60000,
    postedDaysAgo: 5,
    lastSeenDaysAgo: 0,
    firstRun: 1,
    lastRun: 2,
    rank: 3,
  },
};

describe('jobs feed on a real database (5899)', () => {
  const prisma = new PrismaClient({ datasources: { db: { url: DB_URL } } });
  const asService = prisma as unknown as PrismaService;
  const logger = { warn: jest.fn() } as unknown as LoggerService;
  const fingerprints = new ProfileFingerprintService(asService);
  const status = new JobsStatusService(
    asService,
    new JobsUserStateService(asService, logger),
    { getRegisteredSources: () => ['fixture'] } as unknown as JobSearchService,
  );
  const feed = new JobFeedService(asService, fingerprints, status);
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

  const now = Date.now();
  const runStarts = {
    1: new Date(now - 3 * DAY),
    2: new Date(now - 3_600_000),
  };
  const ids: Record<number, string> = {};
  const runIds: string[] = [];
  let templateId = '';
  let cvId = '';

  const name = (postingId: string): string =>
    `P${Object.keys(ids).find((key) => ids[Number(key)] === postingId)}`;
  const names = (items: FeedItemDto[]): string[] =>
    items.map((item) => name(item.postingId));
  const itemOf = (items: FeedItemDto[], n: number): FeedItemDto =>
    items.find((item) => item.postingId === ids[n]) as FeedItemDto;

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
      ],
    });
    const fingerprint = await fingerprints.compute(USER);

    for (const [runStatus, startedAt] of [
      ['completed', runStarts[1]],
      ['completed', runStarts[2]],
      ['failed', new Date(now - 600_000)],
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
          title: `Feed check posting ${n}`,
          company: 'Check Co',
          description: `Full description ${n}. ${'word '.repeat(150)}`,
          url: `https://example.com/${n}`,
          location: seed.remote ? 'Remote' : 'Lisbon',
          is_remote: seed.remote,
          salary_min: seed.salaryMin,
          salary_max: seed.salaryMax,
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
                match_score: { overall: seed.match.overall, fitInsight: 'x' },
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
      where: { auth0_user_id: { in: [USER, OTHER] } },
    });
    await prisma.jobPosting.deleteMany({
      where: { source: { in: [SRC_A, SRC_B] } },
    });
    await prisma.jobSearchRun.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.cvMetadata.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.template.deleteMany({ where: { auth0_user_id: USER } });
    await prisma.appUser.deleteMany({
      where: { auth0_user_id: { in: [USER, OTHER] } },
    });
    await prisma.$disconnect();
  });

  describe('reads', () => {
    it('default feed: view all, age default, sort found', async () => {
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
      expect(flags(2)).toEqual([true, true, true]);
      expect(flags(3)).toEqual([false, true, false]);
      expect(flags(5)).toEqual([false, false, false]);
      expect(flags(6)).toEqual([false, false, false]);
      expect(itemOf(items, 1).match?.tier).toBe('strong');
      expect(itemOf(items, 5).state.tailoredCvId).toBeNull();
      expect(itemOf(items, 1).job.description.length).toBeLessThanOrEqual(500);
    });

    it.each<[string, FeedQueryDto, string[]]>([
      ['view hidden', { view: 'hidden' }, ['P4']],
      ['view saved keeps hidden, age all', { view: 'saved' }, ['P3', 'P4']],
      ['view applied', { view: 'applied' }, ['P4']],
      [
        'view saved with age default',
        { view: 'saved', age: 'default' },
        ['P3'],
      ],
      [
        'age all (hidden still out)',
        { age: 'all' },
        ['P1', 'P2', 'P5', 'P3', 'P6'],
      ],
      ['age fresh', { age: 'fresh' }, ['P1', 'P5', 'P6']],
      ['remote true', { remote: true }, ['P1', 'P5', 'P3']],
      ['remote false', { remote: false }, ['P2', 'P6']],
      ['salaryMin 100000', { salaryMin: 100000 }, ['P1', 'P5']],
      [
        'salaryMin 70000 (P6 max 60k wins)',
        { salaryMin: 70000 },
        ['P1', 'P2', 'P5'],
      ],
      [
        'salaryMin 0 (no salary out)',
        { salaryMin: 0 },
        ['P1', 'P2', 'P5', 'P6'],
      ],
      ['sources B', { sources: [SRC_B] }, ['P5']],
      ['sources A', { sources: [SRC_A] }, ['P1', 'P2', 'P3', 'P6']],
      ['matchTier strong', { matchTier: 'strong' }, ['P1']],
      ['matchTier moderate', { matchTier: 'moderate' }, ['P2']],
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
        ['P1', 'P2', 'P5', 'P6', 'P3'],
      ],
      [
        'combined',
        {
          age: 'all',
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

    it('detail has the full description; a posting outside the feed is 404', async () => {
      const { item } = await feed.getDetail(USER, ids[1]);
      expect(item.job.description.length).toBeGreaterThan(500);

      const error = await feed
        .getDetail(OTHER, ids[2])
        .catch((caught: unknown) => caught);
      expect((error as HttpException).getStatus()).toBe(404);
    });

    it('status: the latest completed run, not the later failed one', async () => {
      const response = await status.getStatus(USER);

      expect(response.hasPreviousSearch).toBe(true);
      expect(response.lastCompletedRun).toMatchObject({
        id: runIds[1],
        startedAt: runStarts[2].toISOString(),
      });
    });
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

    it('another user cannot act on a posting outside their feed', async () => {
      const error = await states
        .save(OTHER, ids[2])
        .catch((caught: unknown) => caught);

      expect((error as HttpException).getStatus()).toBe(404);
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
});
