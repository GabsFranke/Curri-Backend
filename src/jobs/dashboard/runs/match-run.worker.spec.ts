import { type JobMatchRun, type JobPosting, Prisma } from '@prisma/client';
import type { TokenUsage } from '../../../billing/dto/token-usage.dto';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { MatchingService } from '../../shared/matching/matching.service';
import type {
  JobMatchScore,
  MatchJobsHooks,
  MatchJobsResult,
} from '../../shared/matching/matching.types';
import { jobContentHash } from '../../shared/extraction/requirement-extractor.service';
import type { JobPostingsService } from '../../shared/postings/job-postings.service';
import type { JobListing } from '../../types/job.types';
import type { ProfileFingerprintService } from '../core/profile-fingerprint.service';
import type { JobsBillingService, PricedJob } from '../jobs-billing.service';
import {
  type JobsUserStateService,
  reservedCents,
} from '../jobs-user-state.service';
import {
  MATCH_SCORE_VERSION,
  MATCH_SCORER_VERSION,
  READING_WAIT_MS,
} from '../../shared/matching/score-v3.util';
import type { MatchPricingService } from './match-pricing.service';
import type { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import type { RunResultsWriter } from './run-results.writer';

/** The reading call a run would make, sized from the profile. */
const READING_CALL = { promptChars: 8_000, items: 30, underWay: false };
const USER = 'auth0|worker';
const CREATED = new Date('2026-10-10T10:00:00.000Z');
const EXTRACTION: TokenUsage = {
  model: 'quality-model',
  promptTokens: 1000,
  completionTokens: 100,
};
/** The tokens of a profile reading a chunk made while it waited. */
const READING: TokenUsage = {
  model: 'quality-model',
  promptTokens: 3300,
  completionTokens: 3500,
};
/** What the fake billing prices a profile reading at. */
const READING_CENTS = 5;
const FINAL_WRITE =
  'update:cached_jobs,completion_tokens,prompt_tokens,scored,skipped,usage';

const posting = (id: string): JobPosting =>
  ({
    id,
    source: 'fixture',
    external_id: `ext-${id}`,
    title: `Title ${id}`,
    company: 'Acme',
    description:
      'A long enough description of the role: build and ship product features with React and TypeScript.',
    description_complete: true,
    url: '',
    location: '',
    is_remote: false,
    employment_type: null,
    salary_min: null,
    salary_max: null,
    salary_currency: null,
    salary_min_usd: null,
    salary_max_usd: null,
    salary_period: null,
    posted_at: null,
    seniority: null,
    min_years_experience: null,
    country: null,
    location_restrictions: [],
    timezone_restrictions: [],
    remote_scope: null,
    expires_at: null,
    content_hash: `hash-${id}`,
    first_seen_at: new Date(),
    last_seen_at: new Date(),
    created_at: new Date(),
    updated_at: new Date(),
  }) as JobPosting;

/** A score whose summary tells which write it came with. */
const score = (job: JobListing, summary: string): JobMatchScore => ({
  jobId: job.id,
  source: job.source,
  jobTitle: job.title,
  company: job.company,
  readingFingerprint: 'reading-fp',
  version: MATCH_SCORE_VERSION,
  readingId: 'reading-1',
  threshold: 0.4,
  overall: 70,
  parts: { must: 70, nice: null, experience: null, role: null },
  requirements: [],
  experience: {
    years: 3,
    statedYears: null,
    datedYears: 3,
    level: 'mid',
    minYears: 0,
    jobLevel: 'mid',
  },
  role: { category: null, strength: null, levelFit: 100 },
  summary,
  basedOnSkillsOnly: false,
});

type RunRow = Record<string, unknown> & {
  id: string;
  status: string;
  lease_expires_at: Date | null;
  scored: number;
  usage: unknown[];
  skipped: unknown[];
};

type StateRow = {
  posting_id: string;
  custom_description: string | null;
  hidden_at: Date | null;
  match_score?: unknown;
  match_scored_at?: Date | null;
  match_content_hash?: string | null;
  match_scorer_version?: number | null;
};

describe('MatchRunWorker', () => {
  let run: RunRow;
  let events: string[];
  let prisma: Record<string, unknown>;
  let matching: { matchJobs: jest.Mock };
  let writer: { writeScore: jest.Mock };
  let settlement: { chargeOnce: jest.Mock; settleEnded: jest.Mock };
  let pricing: { price: jest.Mock; readingEstimate: jest.Mock };
  let billing: {
    getBalanceCents: jest.Mock;
    largestAffordablePrefix: jest.Mock;
  };
  let userState: { activeRuns: jest.Mock; heldCents: jest.Mock };
  let postings: JobPosting[];
  let states: StateRow[];
  let autoScore: boolean | null;
  let autoLimit: number;
  let worker: MatchRunWorker;
  /** Jobs the fake matcher fails; the rest are scored. */
  let failing: Set<string>;
  /** Called after each reported job, before the next one. */
  let afterEvent: (index: number) => void;
  /** The reading tokens the fake matcher reports per chunk, in turn. */
  let readingUsages: Array<TokenUsage | null>;

  /** A minimal in-memory `job_match_runs` row honouring the guards used. */
  const matches = (where: Record<string, unknown>): boolean => {
    if (where.id !== run.id) return false;
    if (typeof where.status === 'string' && where.status !== run.status) {
      return false;
    }
    const lease = where.lease_expires_at as { gt?: Date } | undefined;
    if (lease?.gt) {
      return !!run.lease_expires_at && run.lease_expires_at > lease.gt;
    }
    return true;
  };
  const apply = (data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      const increment = (value as { increment?: number } | null)?.increment;
      run[key] =
        typeof increment === 'number'
          ? (run[key] as number) + increment
          : value;
    }
  };
  const row = () => ({ ...run }) as unknown as JobMatchRun;
  const executed = () => worker.execute(row());

  beforeEach(() => {
    events = [];
    failing = new Set();
    afterEvent = () => undefined;
    readingUsages = [];
    autoScore = null;
    autoLimit = 500;
    postings = [posting('p1'), posting('p2')];
    states = [
      { posting_id: 'p1', custom_description: null, hidden_at: null },
      { posting_id: 'p2', custom_description: null, hidden_at: null },
    ];
    run = {
      id: 'run-1',
      auth0_user_id: USER,
      status: 'running',
      origin: 'manual',
      lane: 'bulk',
      selection: { kind: 'ids', postingIds: ['p1', 'p2', 'gone'] },
      free: false,
      posting_ids: ['p1', 'p2', 'gone'],
      total: 3,
      scored: 0,
      skipped: [],
      usage: [],
      estimated_cost_cents: null,
      lease_expires_at: new Date(Date.now() + 60_000),
      created_at: CREATED,
    };

    const jobMatchRun = {
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          if (!matches(where)) return Promise.resolve({ count: 0 });
          apply(data);
          if (typeof data.status === 'string')
            events.push(`status:${data.status}`);
          if ('skipped' in data) events.push('start-check');
          return Promise.resolve({ count: 1 });
        },
      ),
      findUniqueOrThrow: jest.fn(() => Promise.resolve({ ...run })),
      update: jest.fn(({ data }: { data: Record<string, unknown> }) => {
        apply(data);
        events.push(`update:${Object.keys(data).sort().join(',')}`);
        return Promise.resolve({ ...run });
      }),
    };
    prisma = {
      jobMatchRun,
      userJobState: {
        findMany: jest.fn(() => Promise.resolve(states)),
      },
      jobsUserSettings: {
        findUnique: jest.fn(() =>
          Promise.resolve(
            autoScore === null
              ? null
              : {
                  auto_score: autoScore,
                  auto_score_limit_cents: autoLimit,
                  score_settings_updated_at: null,
                },
          ),
        ),
      },
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
    };

    matching = {
      matchJobs: jest.fn(
        async (
          _userId: string,
          jobs: JobListing[],
          hooks: MatchJobsHooks,
        ): Promise<MatchJobsResult> => {
          const result: MatchJobsResult = {
            matches: [],
            failed: [],
            usage: [],
            readingUsage: readingUsages.shift() ?? null,
            cachedJobs: 0,
            extractedJobs: 0,
          };
          for (const [index, job] of jobs.entries()) {
            hooks.signal?.throwIfAborted();
            const scored = !failing.has(job.id);
            await hooks.onJobEvaluated?.({
              job,
              score: scored ? score(job, 'event') : null,
              usage: EXTRACTION,
              fromCache: false,
            });
            result.usage.push(EXTRACTION);
            if (scored) result.matches.push(score(job, 'chunk'));
            else result.failed.push(job);
            afterEvent(index);
          }
          hooks.signal?.throwIfAborted();
          result.extractedJobs = result.matches.length;
          return result;
        },
      ),
    };
    writer = {
      writeScore: jest.fn(
        (_tx: unknown, _user: string, postingId: string, s: JobMatchScore) => {
          events.push(`score:${postingId}:${s.summary}`);
          // The row was written.
          return Promise.resolve(true);
        },
      ),
    };
    settlement = {
      chargeOnce: jest.fn(() => {
        events.push('charge');
        return Promise.resolve();
      }),
      settleEnded: jest.fn(() => {
        events.push('settle');
        return Promise.resolve();
      }),
    };
    // One cent per posting; a priced job remembers its posting.
    pricing = {
      price: jest.fn((list: Array<{ posting: JobPosting }>) =>
        Promise.resolve(
          list.map((item) => ({ listing: item.posting, cached: false })),
        ),
      ),
      readingEstimate: jest.fn().mockResolvedValue(null),
    };
    billing = {
      getBalanceCents: jest.fn().mockResolvedValue(100),
      // One cent per job that is not free, plus a priced reading.
      largestAffordablePrefix: jest.fn(
        (
          jobs: PricedJob[],
          budget: number,
          max: number,
          options: { reading?: boolean } = {},
        ) => {
          const cost = (count: number) => {
            const paid = jobs.slice(0, count).filter((job) => !job.free);
            return (
              paid.length + (options.reading && paid.length ? READING_CENTS : 0)
            );
          };
          let fits = 0;
          for (let count = 1; count <= Math.min(jobs.length, max); count++) {
            if (cost(count) <= budget) fits = count;
          }
          return { jobs: fits, costCents: cost(fits) };
        },
      ),
    };
    userState = {
      activeRuns: jest.fn().mockResolvedValue([]),
      // Reservations as the real service sums them, with no ended run.
      heldCents: jest.fn(
        (
          _tx: unknown,
          _user: string,
          counted: Parameters<typeof reservedCents>[0],
        ) => Promise.resolve(reservedCents(counted)),
      ),
    };

    worker = new MatchRunWorker(
      prisma as unknown as PrismaService,
      matching as unknown as MatchingService,
      {
        findByIds: jest.fn(() => Promise.resolve(postings)),
      } as unknown as JobPostingsService,
      {
        compute: jest.fn(() => Promise.resolve('fp')),
      } as unknown as ProfileFingerprintService,
      writer as unknown as RunResultsWriter,
      settlement as unknown as MatchRunSettlementService,
      pricing as unknown as MatchPricingService,
      billing as unknown as JobsBillingService,
      userState as unknown as JobsUserStateService,
      {
        log: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as LoggerService,
    );
  });

  it("checks, writes each score as it is evaluated, then the chunk's scores again, then charges and completes", async () => {
    await executed();

    expect(events).toEqual([
      'start-check',
      'score:p1:event',
      'update:scored,usage',
      'score:p2:event',
      'update:scored,usage',
      'score:p1:chunk',
      'score:p2:chunk',
      FINAL_WRITE,
      'charge',
      'status:completed',
      'settle',
    ]);
    expect(run).toMatchObject({
      status: 'completed',
      scored: 2,
      error: null,
      lease_expires_at: null,
      estimated_cost_cents: 2,
    });
    expect(settlement.settleEnded).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-1', free: false }),
    );
  });

  it('lets every chunk of a run wait for a fresh reading until one deadline, 60 s after it started', async () => {
    pricing.readingEstimate.mockResolvedValue(READING_CALL);
    const ids = Array.from({ length: 60 }, (_v, index) => `p${index}`);
    run.posting_ids = ids;
    postings = ids.map((id) => posting(id));
    states = postings.map((row) => ({
      posting_id: row.id,
      custom_description: null,
      hidden_at: null,
    }));
    billing.getBalanceCents.mockResolvedValue(1_000);
    const before = Date.now();

    await executed();

    const deadlines = matching.matchJobs.mock.calls.map(
      (call: unknown[]) => (call[2] as MatchJobsHooks).readingDeadline,
    );
    expect(deadlines).toHaveLength(2);
    expect(deadlines[1]).toBe(deadlines[0]);
    expect(deadlines[0]).toBeGreaterThanOrEqual(before + READING_WAIT_MS);
    expect(deadlines[0]).toBeLessThanOrEqual(Date.now() + READING_WAIT_MS);
  });

  it('asks for the extraction slots first for a card run, in turn for a bulk run', async () => {
    await executed();
    run.lane = 'single';
    run.status = 'running';
    run.estimated_cost_cents = null;
    run.lease_expires_at = new Date(Date.now() + 60_000);
    await executed();

    expect(
      matching.matchJobs.mock.calls.map(
        (call: unknown[]) => (call[2] as MatchJobsHooks).priority,
      ),
    ).toEqual(['normal', 'high']);
  });

  it('scores a posting with the description the user pasted, under its content hash', async () => {
    const text = 'The full description the user pasted. '.repeat(10);
    states[0].custom_description = text;

    await executed();

    const [jobs] = matching.matchJobs.mock.calls.map(
      (call: unknown[]) => call[1] as JobListing[],
    );
    expect(jobs[0]).toMatchObject({ id: 'ext-p1', description: text });
    expect(jobs[0].descriptionComplete).toBeUndefined();
    expect(jobs[1].description).toBe(posting('p2').description);
    const hashes = writer.writeScore.mock.calls.map(
      (call: unknown[]) =>
        `${call[2] as string}:${(call[4] as { contentHash: string }).contentHash}`,
    );
    const pastedHash = jobContentHash({
      title: 'Title p1',
      company: 'Acme',
      description: text,
    });
    expect(new Set(hashes)).toEqual(
      new Set([`p1:${pastedHash}`, 'p2:hash-p2']),
    );
    // The re-pricing reads the pasted text too.
    expect(pricing.price).toHaveBeenCalledWith(
      [
        expect.objectContaining({ posting_id: 'p1', custom_description: text }),
        expect.objectContaining({ posting_id: 'p2', custom_description: null }),
      ],
      undefined,
      {},
    );
  });

  it('scores progressively: scored grows with each recorded job', async () => {
    const seen: number[] = [];
    afterEvent = () => seen.push(run.scored);

    await executed();

    expect(seen).toEqual([1, 2]);
    expect(writer.writeScore).toHaveBeenCalledWith(
      prisma,
      USER,
      'p1',
      expect.objectContaining({ summary: 'event' }),
      { fingerprint: 'fp', contentHash: 'hash-p1', scoredAt: expect.any(Date) },
    );
  });

  it("writes each score with the run's fingerprint and the content hash it scored", async () => {
    await executed();

    expect(writer.writeScore).toHaveBeenCalledTimes(4);
    for (const call of writer.writeScore.mock.calls) {
      expect(call[4]).toStrictEqual({
        fingerprint: 'fp',
        contentHash: `hash-${call[2] as string}`,
        scoredAt: expect.any(Date),
      });
    }
  });

  it('persists every usage entry before charging; scoring adds no call', async () => {
    await executed();

    expect(run.usage).toEqual([EXTRACTION, EXTRACTION]);
    expect(events.indexOf(FINAL_WRITE)).toBeLessThan(events.indexOf('charge'));
  });

  it('adds the tokens of a profile reading the chunk made to the usage it charges', async () => {
    // The reading is priced within what the run may cost.
    pricing.readingEstimate.mockResolvedValue(READING_CALL);
    readingUsages = [READING];

    await executed();

    expect(run.usage).toEqual([EXTRACTION, EXTRACTION, READING]);
    expect(events.indexOf(FINAL_WRITE)).toBeLessThan(events.indexOf('charge'));
    expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
  });

  it('skips vanished postings and states as NOT_FOUND before any call, and failed extractions as EXTRACTION_FAILED', async () => {
    run.posting_ids = ['p1', 'p2', 'gone', 'unfollowed'];
    run.skipped = [{ postingId: 'never', reason: 'NOT_FOUND' }];
    postings = [posting('p1'), posting('p2'), posting('unfollowed')];
    failing.add('ext-p2');
    let skippedAtStart: unknown[] = [];
    matching.matchJobs.mockImplementationOnce(
      (...args: Parameters<typeof matching.matchJobs>) => {
        skippedAtStart = [...run.skipped];
        return (
          matching.matchJobs.getMockImplementation() as (
            ...a: unknown[]
          ) => Promise<MatchJobsResult>
        )(...args);
      },
    );

    await executed();

    expect(skippedAtStart).toEqual([
      { postingId: 'never', reason: 'NOT_FOUND' },
      { postingId: 'gone', reason: 'NOT_FOUND' },
      { postingId: 'unfollowed', reason: 'NOT_FOUND' },
    ]);
    expect(run.scored).toBe(1);
    expect(run.skipped).toEqual([
      ...skippedAtStart,
      { postingId: 'p2', reason: 'EXTRACTION_FAILED' },
    ]);
  });

  it('skips a posting no longer scorable when the run starts as SHORT_DESCRIPTION, never priced or charged', async () => {
    run.posting_ids = ['p1', 'p2'];
    // The pasted full description of this excerpt was removed while the run waited.
    postings = [
      posting('p1'),
      { ...posting('p2'), description: 'Teaser.', description_complete: false },
    ];
    let skippedAtStart: unknown[] = [];
    matching.matchJobs.mockImplementationOnce(
      (...args: Parameters<typeof matching.matchJobs>) => {
        skippedAtStart = [...run.skipped];
        return (
          matching.matchJobs.getMockImplementation() as (
            ...a: unknown[]
          ) => Promise<MatchJobsResult>
        )(...args);
      },
    );

    await executed();

    expect(skippedAtStart).toEqual([
      { postingId: 'p2', reason: 'SHORT_DESCRIPTION' },
    ]);
    const [jobs] = matching.matchJobs.mock.calls.map(
      (call: unknown[]) => call[1] as JobListing[],
    );
    expect(jobs.map((job) => job.id)).toEqual(['ext-p1']);
    expect(pricing.price).toHaveBeenCalledWith(
      [expect.objectContaining({ posting_id: 'p1' })],
      undefined,
      {},
    );
    expect(run.scored).toBe(1);
    expect(run.skipped).toEqual([
      { postingId: 'p2', reason: 'SHORT_DESCRIPTION' },
    ]);
  });

  it('never prices or charges a free run, and settles it with the claim rule', async () => {
    run.free = true;

    await executed();

    expect(pricing.price).not.toHaveBeenCalled();
    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(events.slice(-2)).toEqual(['status:completed', 'settle']);
    expect(run.estimated_cost_cents).toBeNull();
    // The free run still reports what it used.
    expect(run).toMatchObject({ prompt_tokens: 2000, completion_tokens: 200 });
  });

  it('stops before the next job and writes nothing once the lease is lost', async () => {
    afterEvent = (index) => {
      if (index === 0) {
        // Recovered by another request: the lease ran out.
        run.status = 'failed';
      }
    };

    await executed();

    expect(matching.matchJobs).toHaveBeenCalledTimes(1);
    expect(writer.writeScore).toHaveBeenCalledTimes(1);
    expect(events).not.toContain('status:completed');
    expect(events).not.toContain(FINAL_WRITE);
    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(settlement.settleEnded).not.toHaveBeenCalled();
  });

  it('starts nothing when the lease is lost before the start checks are written', async () => {
    run.status = 'failed';

    await executed();

    expect(matching.matchJobs).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(settlement.settleEnded).not.toHaveBeenCalled();
  });

  it('fails an unexpected error as INTERNAL and settles what a paid run recorded', async () => {
    afterEvent = (index) => {
      if (index === 0) throw new Error('model exploded');
    };

    await executed();

    expect(run).toMatchObject({ status: 'failed', error: 'INTERNAL' });
    expect(run.usage).toEqual([EXTRACTION]);
    expect(events.slice(-2)).toEqual(['status:failed', 'settle']);
  });

  it('settles nothing when it loses the compare-and-set to recovery', async () => {
    afterEvent = () => {
      throw new Error('boom');
    };
    const { updateMany } = prisma.jobMatchRun as { updateMany: jest.Mock };
    const guarded = updateMany.getMockImplementation()!;
    updateMany.mockImplementation((args: { data: { status?: string } }) =>
      args.data.status === 'failed'
        ? Promise.resolve({ count: 0 })
        : guarded(args),
    );

    await executed();

    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(settlement.settleEnded).not.toHaveBeenCalled();
  });

  describe('chunks', () => {
    beforeEach(() => {
      postings = Array.from({ length: 120 }, (_, index) =>
        posting(`p${index}`),
      );
      states = postings.map((p) => ({
        posting_id: p.id,
        custom_description: null,
        hidden_at: null,
      }));
      run.posting_ids = postings.map((p) => p.id);
      run.selection = { kind: 'top', n: 120 };
      run.total = 120;
      billing.getBalanceCents.mockResolvedValue(1000);
    });

    it('scores 120 postings in chunks of 50, 50 and 20, in run order, with totals summed over the chunks', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);
      readingUsages = [READING];
      const usageAfterChunk: number[] = [];
      const update = (prisma.jobMatchRun as { update: jest.Mock }).update;
      const write = update.getMockImplementation()!;
      update.mockImplementation((args: { data: Record<string, unknown> }) => {
        const result = write(args);
        if ('cached_jobs' in args.data) usageAfterChunk.push(run.usage.length);
        return result;
      });

      await executed();

      expect(
        matching.matchJobs.mock.calls.map((call: unknown[]) =>
          (call[1] as JobListing[]).map((job) => job.id),
        ),
      ).toEqual([
        postings.slice(0, 50).map((p) => p.external_id),
        postings.slice(50, 100).map((p) => p.external_id),
        postings.slice(100).map((p) => p.external_id),
      ]);
      // Usage only grows: every chunk adds its extractions, and the first
      // the reading it waited for.
      expect(usageAfterChunk).toEqual([51, 101, 121]);
      expect(run).toMatchObject({ status: 'completed', scored: 120 });
      expect(
        (run.usage as TokenUsage[]).filter(
          (u) => u.promptTokens === READING.promptTokens,
        ),
      ).toHaveLength(1);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
      expect(events.filter((event) => event === FINAL_WRITE)).toHaveLength(3);
    });

    it('starts no next chunk once the lease is lost', async () => {
      afterEvent = (index) => {
        if (index === 49) run.status = 'failed';
      };

      await executed();

      expect(matching.matchJobs).toHaveBeenCalledTimes(1);
      expect(events).not.toContain(FINAL_WRITE);
      expect(settlement.chargeOnce).not.toHaveBeenCalled();
    });
  });

  describe('refresh runs', () => {
    const SCORED_AT = new Date('2026-10-01T10:00:00.000Z');
    /** A stored score of the current scorer. */
    const stored = score(
      {
        id: 'ext-p1',
        source: 'fixture',
        title: 'Title p1',
        company: 'Acme',
      } as JobListing,
      'stored',
    );
    const outdatedForProfile = (postingId: string): StateRow => ({
      posting_id: postingId,
      custom_description: null,
      hidden_at: null,
      match_score: stored,
      match_scored_at: SCORED_AT,
      match_content_hash: `hash-${postingId}`,
      match_scorer_version: MATCH_SCORER_VERSION,
    });
    const outdatedForScorer = (postingId: string): StateRow => ({
      ...outdatedForProfile(postingId),
      match_score: { overall: 60, fitInsight: 'An old sentence.' },
      match_scorer_version: null,
    });

    beforeEach(() => {
      run.origin = 'refresh';
      run.selection = { kind: 'outdated' };
      run.posting_ids = ['p1', 'p2'];
      // p1 outdated for the profile (paid), p2 by the scorer (free).
      states = [outdatedForProfile('p1'), outdatedForScorer('p2')];
      // Their requirements are cached: a refresh never extracts.
      pricing.price.mockImplementation((list: Array<{ posting: JobPosting }>) =>
        Promise.resolve(
          list.map((item) => ({ listing: item.posting, cached: true })),
        ),
      );
    });

    it('leaves out a job whose requirements left the cache, unpriced, and fails none for it', async () => {
      pricing.price.mockImplementation((list: Array<{ posting: JobPosting }>) =>
        Promise.resolve(
          list.map((item) => ({
            listing: item.posting,
            cached: item.posting.id !== 'p1',
          })),
        ),
      );

      await executed();

      expect(run.skipped).toEqual([
        { postingId: 'p1', reason: 'EXTRACTION_FAILED' },
      ]);
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        [expect.objectContaining({ cached: true })],
        expect.any(Number),
        1,
        { reading: null },
      );
      const [, jobs] = matching.matchJobs.mock.calls[0] as [
        string,
        JobListing[],
      ];
      expect(jobs.map((job) => job.id)).toEqual(['ext-p2']);
      expect(run.status).toBe('completed');
    });

    it('completes scoring nothing when no job is cached any more', async () => {
      pricing.price.mockImplementation((list: Array<{ posting: JobPosting }>) =>
        Promise.resolve(
          list.map((item) => ({ listing: item.posting, cached: false })),
        ),
      );

      await executed();

      expect(run).toMatchObject({ status: 'completed', scored: 0 });
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('scores the free jobs first, from requirements cached at any age, their calls unbilled', async () => {
      await executed();

      expect(pricing.price).toHaveBeenCalledWith(
        [
          expect.objectContaining({ posting_id: 'p2' }),
          expect.objectContaining({ posting_id: 'p1' }),
        ],
        undefined,
        { anyAge: true, freePostingIds: new Set(['p2']) },
      );
      const [, jobs, hooks] = matching.matchJobs.mock.calls[0] as [
        string,
        JobListing[],
        MatchJobsHooks,
      ];
      expect(jobs.map((job) => job.id)).toEqual(['ext-p2', 'ext-p1']);
      expect(hooks).toMatchObject({
        cachedRequirementsOnly: true,
        unbilledJobIds: new Set(['ext-p2']),
      });
      expect(run.status).toBe('completed');
    });

    it('writes each score only over the score it read at the start check', async () => {
      await executed();

      expect(writer.writeScore).toHaveBeenCalledWith(
        prisma,
        USER,
        'p1',
        expect.anything(),
        {
          fingerprint: 'fp',
          contentHash: 'hash-p1',
          scoredAt: expect.any(Date),
          unchangedSince: { scoredAt: SCORED_AT, contentHash: 'hash-p1' },
        },
      );
    });

    it('bills the reading it waited for only when some job is paid', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);
      readingUsages = [READING];
      await executed();
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION, READING]);

      states = [outdatedForScorer('p1'), outdatedForScorer('p2')];
      readingUsages = [READING];
      run.status = 'running';
      run.usage = [];
      run.estimated_cost_cents = null;
      run.lease_expires_at = new Date(Date.now() + 60_000);
      await executed();
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION]);
    });

    it('leaves out a job the user hid since it was queued', async () => {
      states[0] = { ...states[0], hidden_at: new Date() };

      await executed();

      expect(run.skipped).toEqual([{ postingId: 'p1', reason: 'HIDDEN' }]);
    });

    it('is no refresh for any other origin: no free job, no compare-and-set', async () => {
      run.origin = 'manual';
      run.selection = { kind: 'ids', postingIds: ['p1', 'p2'] };

      await executed();

      const [, , hooks] = matching.matchJobs.mock.calls[0] as [
        string,
        JobListing[],
        MatchJobsHooks,
      ];
      expect(hooks.cachedRequirementsOnly).toBeUndefined();
      expect(hooks.unbilledJobIds).toBeUndefined();
      for (const call of writer.writeScore.mock.calls) {
        expect(call[4]).not.toHaveProperty('unchangedSince');
      }
    });
  });

  it('counts a job as scored only when a score write updated its row', async () => {
    // p2's row took a newer score meanwhile: neither write of it applies.
    writer.writeScore.mockImplementation(
      (_tx: unknown, _user: string, postingId: string) =>
        Promise.resolve(postingId !== 'p2'),
    );
    const seen: number[] = [];
    afterEvent = () => seen.push(run.scored);

    await executed();

    expect(seen).toEqual([1, 1]);
    expect(run).toMatchObject({ status: 'completed', scored: 1 });
  });

  describe('the profile reading', () => {
    const hooksOf = (call = 0) =>
      (matching.matchJobs.mock.calls[call] as unknown[])[2] as MatchJobsHooks;

    it('waits for a reading, and bills it, when the agreed cost has room for it with every job', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);
      readingUsages = [READING];

      await executed();

      expect(hooksOf().readingDeadline).toEqual(expect.any(Number));
      expect(billing.largestAffordablePrefix).toHaveBeenCalledTimes(1);
      expect(run.estimated_cost_cents).toBe(2 + READING_CENTS);
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION, READING]);
    });

    it('makes and bills no reading when none was needed at its start, even if the profile is edited during it', async () => {
      // Needed none at the start check: a 0-cost run of cached jobs.
      readingUsages = [READING];

      await executed();

      expect(hooksOf().readingDeadline).toBeUndefined();
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION]);
      expect(run.status).toBe('completed');
    });

    it('still scores within its limit when queued before an edit: the stored reading, no reading billed', async () => {
      // Agreed to 2 jobs at 1 cent; the edit since then asks for a reading.
      run.estimated_cost_cents = new Prisma.Decimal(2);
      pricing.readingEstimate.mockResolvedValue(READING_CALL);
      readingUsages = [READING];

      await executed();

      expect(
        billing.largestAffordablePrefix.mock.calls.map(
          (call: unknown[]) => call[3],
        ),
      ).toEqual([{ reading: READING_CALL }, { reading: null }]);
      expect(run).toMatchObject({
        status: 'completed',
        scored: 2,
        skipped: [{ postingId: 'gone', reason: 'NOT_FOUND' }],
        estimated_cost_cents: 2,
      });
      expect(hooksOf().readingDeadline).toBeUndefined();
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION]);
    });

    it('with no room for a reading call, still waits, unbilled and never claiming, for one under way', async () => {
      // Queued before an edit; another lane is reading the edited profile.
      run.estimated_cost_cents = new Prisma.Decimal(2);
      pricing.readingEstimate.mockResolvedValue({
        ...READING_CALL,
        underWay: true,
      });
      readingUsages = [READING];

      await executed();

      const hooks = hooksOf();
      expect(hooks.readingDeadline).toEqual(expect.any(Number));
      expect(hooks.readingPollOnly).toBe(true);
      expect(run).toMatchObject({ status: 'completed', scored: 2 });
      expect(run.usage).toEqual([EXTRACTION, EXTRACTION]);
    });

    it('may claim and bill the reading when it fits, even with one under way', async () => {
      pricing.readingEstimate.mockResolvedValue({
        ...READING_CALL,
        underWay: true,
      });

      await executed();

      expect(hooksOf().readingDeadline).toEqual(expect.any(Number));
      expect(hooksOf().readingPollOnly).toBeUndefined();
    });

    it("never refuses a free refresh for another lane's reservation", async () => {
      run.origin = 'refresh';
      run.selection = { kind: 'outdated', reasons: ['scorer'] };
      run.posting_ids = ['p1', 'p2'];
      run.estimated_cost_cents = new Prisma.Decimal(0);
      states = ['p1', 'p2'].map((postingId) => ({
        posting_id: postingId,
        custom_description: null,
        hidden_at: null,
        match_score: { overall: 60, fitInsight: 'An old sentence.' },
        match_scored_at: new Date('2026-10-01T10:00:00.000Z'),
        match_content_hash: `hash-${postingId}`,
        match_scorer_version: null,
      }));
      pricing.price.mockImplementation(
        (
          list: Array<{ posting: JobPosting }>,
          _client: unknown,
          options: { freePostingIds?: ReadonlySet<string> } = {},
        ) =>
          Promise.resolve(
            list.map((item) => ({
              listing: item.posting,
              cached: true,
              free: options.freePostingIds?.has(item.posting.id) ?? false,
            })),
          ),
      );
      // The other lane's running run holds more than the balance.
      billing.getBalanceCents.mockResolvedValue(1);
      userState.activeRuns.mockResolvedValue([
        {
          id: 'card',
          lane: 'single',
          status: 'running',
          free: false,
          posting_ids: ['x'],
          skipped: [],
          estimated_cost_cents: 50,
        },
      ]);

      await executed();

      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        0,
        2,
        { reading: null },
      );
      expect(run).toMatchObject({ status: 'completed', scored: 2 });
    });
  });

  describe('start checks', () => {
    it('skips postings hidden since a server-resolved selection queued them', async () => {
      run.selection = { kind: 'filters', filters: {}, view: 'all' };
      states[1].hidden_at = new Date(CREATED.getTime() + 1000);

      await executed();

      expect(run.skipped).toEqual([
        { postingId: 'p2', reason: 'HIDDEN' },
        { postingId: 'gone', reason: 'NOT_FOUND' },
      ]);
      expect(run.scored).toBe(1);
    });

    it('scores hidden postings the user listed by id, and those hidden before an auto run queued', async () => {
      states[1].hidden_at = new Date(CREATED.getTime() + 1000);

      await executed();
      expect(run.scored).toBe(2);

      run.status = 'running';
      run.scored = 0;
      run.origin = 'auto';
      run.free = true;
      run.estimated_cost_cents = null;
      run.lease_expires_at = new Date(Date.now() + 60_000);
      states[1].hidden_at = new Date(CREATED.getTime() - 1000);
      await executed();
      expect(run.scored).toBe(2);
    });

    it('cancels a paid auto run once auto-score is off, with no LLM call', async () => {
      run.origin = 'auto';
      autoScore = false;

      await executed();

      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(run).toMatchObject({
        status: 'cancelled',
        error: 'AUTO_SCORE_OFF',
      });
      expect(events).toEqual(['status:cancelled', 'settle']);
    });

    it('still runs a free auto run, and a paid one while auto-score is on or never set', async () => {
      run.origin = 'auto';
      run.free = true;
      autoScore = false;
      await executed();
      expect(run.status).toBe('completed');

      for (const setting of [true, null]) {
        Object.assign(run, {
          status: 'running',
          free: false,
          estimated_cost_cents: null,
          lease_expires_at: new Date(Date.now() + 60_000),
        });
        autoScore = setting;
        await executed();
        expect(run.status).toBe('completed');
      }
    });

    it('trims to the prefix the balance affords, net of the running run of the other lane only', async () => {
      billing.getBalanceCents.mockResolvedValue(3);
      userState.activeRuns.mockResolvedValue([
        {
          id: 'run-1',
          lane: 'bulk',
          status: 'running',
          free: false,
          estimated_cost_cents: 9,
        },
        {
          id: 'other',
          lane: 'single',
          status: 'running',
          free: false,
          estimated_cost_cents: 2,
        },
        {
          id: 'queued-here',
          lane: 'bulk',
          status: 'queued',
          free: false,
          estimated_cost_cents: 5,
        },
        {
          id: 'queued-there',
          lane: 'single',
          status: 'queued',
          free: false,
          estimated_cost_cents: 7,
        },
      ]);

      await executed();

      // 3 - 2 = 1 cent: one posting.
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        1,
        2,
        { reading: null },
      );
      expect(run.skipped).toEqual([
        { postingId: 'gone', reason: 'NOT_FOUND' },
        { postingId: 'p2', reason: 'INSUFFICIENT_BALANCE' },
      ]);
      expect(run).toMatchObject({
        status: 'completed',
        scored: 1,
        estimated_cost_cents: 1,
      });
      expect(
        (matching.matchJobs.mock.calls[0] as unknown[])[1] as JobListing[],
      ).toHaveLength(1);
    });

    it('prices the profile reading the run will make in its prefix', async () => {
      pricing.readingEstimate.mockResolvedValue(READING_CALL);

      await executed();

      expect(pricing.readingEstimate).toHaveBeenCalledWith(USER);
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        expect.any(Number),
        { reading: READING_CALL },
      );
    });

    it('never goes above the estimate it was queued with: the rest is COST_LIMIT', async () => {
      run.estimated_cost_cents = new Prisma.Decimal(1);

      await executed();

      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        1,
        2,
        { reading: null },
      );
      expect(run.skipped).toEqual([
        { postingId: 'gone', reason: 'NOT_FOUND' },
        { postingId: 'p2', reason: 'COST_LIMIT' },
      ]);
      expect(run).toMatchObject({ status: 'completed', scored: 1 });
    });

    it('fails COST_LIMIT with no LLM call when nothing fits the agreed estimate', async () => {
      run.estimated_cost_cents = new Prisma.Decimal('0.5');

      await executed();

      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(run).toMatchObject({ status: 'failed', error: 'COST_LIMIT' });
      expect(events).toEqual(['start-check', 'status:failed', 'settle']);
    });

    it('says INSUFFICIENT_BALANCE when the balance binds before the agreed estimate', async () => {
      run.estimated_cost_cents = new Prisma.Decimal(5);
      billing.getBalanceCents.mockResolvedValue(1);

      await executed();

      expect(run.skipped).toContainEqual({
        postingId: 'p2',
        reason: 'INSUFFICIENT_BALANCE',
      });
    });

    it('bounds a paid auto run by the auto-score limit as it is now', async () => {
      postings = Array.from({ length: 12 }, (_, i) => posting(`a${i}`));
      states = postings.map((p) => ({
        posting_id: p.id,
        custom_description: null,
        hidden_at: null,
      }));
      Object.assign(run, {
        origin: 'auto',
        posting_ids: postings.map((p) => p.id),
        total: 12,
        estimated_cost_cents: new Prisma.Decimal(12),
      });
      autoScore = true;
      autoLimit = 10;

      await executed();

      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        10,
        12,
        { reading: null },
      );
      expect(run).toMatchObject({ status: 'completed', scored: 10 });
      expect(
        (run.skipped as Array<{ reason: string }>).map((s) => s.reason),
      ).toEqual(['COST_LIMIT', 'COST_LIMIT']);
    });

    it('fails INSUFFICIENT_BALANCE with no LLM call when nothing is affordable', async () => {
      billing.getBalanceCents.mockResolvedValue(0);

      await executed();

      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(run).toMatchObject({
        status: 'failed',
        error: 'INSUFFICIENT_BALANCE',
        estimated_cost_cents: 0,
      });
      expect(run.skipped).toEqual([
        { postingId: 'gone', reason: 'NOT_FOUND' },
        { postingId: 'p1', reason: 'INSUFFICIENT_BALANCE' },
        { postingId: 'p2', reason: 'INSUFFICIENT_BALANCE' },
      ]);
      expect(events).toEqual(['start-check', 'status:failed', 'settle']);
    });

    it('completes a paid run whose postings all vanished without pricing or calling the model', async () => {
      postings = [];
      states = [];

      await executed();

      expect(pricing.price).not.toHaveBeenCalled();
      expect(matching.matchJobs).not.toHaveBeenCalled();
      expect(run).toMatchObject({ status: 'completed', scored: 0 });
      expect(events).toEqual([
        'start-check',
        'charge',
        'status:completed',
        'settle',
      ]);
    });
  });
});
