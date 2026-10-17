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
import type { JobsBillingService, PricedJob } from '../jobs-billing.service';
import {
  type JobsUserStateService,
  reservedCents,
} from '../jobs-user-state.service';
import { MATCH_SCORE_VERSION } from '../../shared/matching/match-judge.reply';
import type { MatchPricingService } from './match-pricing.service';
import type { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import * as runLease from './run-lease';
import type { RunResultsWriter } from './run-results.writer';

/** Characters of the profile block every judge call of a run reads. */
const PROFILE_CHARS = 2_400;
const USER = 'auth0|worker';
const CREATED = new Date('2026-10-10T10:00:00.000Z');
const EXTRACTION: TokenUsage = {
  model: 'quality-model',
  promptTokens: 1000,
  completionTokens: 100,
};
/** The tokens of one judge call. */
const JUDGE: TokenUsage = {
  model: 'fast-model',
  promptTokens: 4000,
  completionTokens: 700,
};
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
    search_words: [],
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
  profileFingerprint: 'judged-fp',
  version: MATCH_SCORE_VERSION,
  model: 'fast-model',
  overall: 70,
  requirements: [{ text: 'React', kind: 'must', met: true, evidence: 'Used' }],
  experience: null,
  role: null,
  summary,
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
};

describe('MatchRunWorker', () => {
  let run: RunRow;
  let events: string[];
  let prisma: Record<string, unknown>;
  let matching: { matchJobs: jest.Mock };
  let writer: { writeScore: jest.Mock };
  let settlement: { chargeOnce: jest.Mock; settleEnded: jest.Mock };
  let pricing: { price: jest.Mock; profileChars: jest.Mock };
  let billing: {
    getBalanceCents: jest.Mock;
    largestAffordablePrefix: jest.Mock;
    estimateRunCostCents: jest.Mock;
    usageCostCents: jest.Mock;
  };
  let userState: { activeRuns: jest.Mock; heldCents: jest.Mock };
  let logger: { log: jest.Mock; warn: jest.Mock; error: jest.Mock };
  let postings: JobPosting[];
  let states: StateRow[];
  let autoScore: boolean | null;
  let autoLimit: number;
  let worker: MatchRunWorker;
  /** Jobs the fake matcher fails; the rest are scored. */
  let failing: Set<string>;
  /** Called after each reported job, before the next one. */
  let afterEvent: (index: number) => void;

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
            cachedJobs: 0,
            extractedJobs: 0,
          };
          for (const [index, job] of jobs.entries()) {
            hooks.signal?.throwIfAborted();
            const scored = !failing.has(job.id);
            // Each job: its extraction, then one judge call.
            await hooks.onJobEvaluated?.({
              job,
              score: scored ? score(job, 'event') : null,
              usage: [EXTRACTION, JUDGE],
              fromCache: false,
            });
            result.usage.push(EXTRACTION, JUDGE);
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
      profileChars: jest.fn().mockResolvedValue(PROFILE_CHARS),
    };
    billing = {
      getBalanceCents: jest.fn().mockResolvedValue(100),
      // One cent per job.
      largestAffordablePrefix: jest.fn(
        (jobs: PricedJob[], budget: number, max: number) => {
          const cost = (count: number) => Math.min(count, jobs.length);
          let fits = 0;
          for (let count = 1; count <= Math.min(jobs.length, max); count++) {
            if (cost(count) <= budget) fits = count;
          }
          return { jobs: fits, costCents: cost(fits) };
        },
      ),
      // One cent per job, as the prefix prices them.
      estimateRunCostCents: jest.fn((jobs: PricedJob[]) => jobs.length),
      // One cent per job scored: its judge call.
      usageCostCents: jest.fn(
        (usages: TokenUsage[]) =>
          usages.filter((usage) => usage.model === JUDGE.model).length,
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
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

    worker = new MatchRunWorker(
      prisma as unknown as PrismaService,
      matching as unknown as MatchingService,
      {
        findByIds: jest.fn(() => Promise.resolve(postings)),
      } as unknown as JobPostingsService,
      writer as unknown as RunResultsWriter,
      settlement as unknown as MatchRunSettlementService,
      pricing as unknown as MatchPricingService,
      billing as unknown as JobsBillingService,
      userState as unknown as JobsUserStateService,
      logger as unknown as LoggerService,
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

  it('asks the matcher for nothing but the cancel signal, the priority and the progress hook', async () => {
    await executed();

    const [, , hooks] = matching.matchJobs.mock.calls[0] as [
      string,
      JobListing[],
      MatchJobsHooks,
    ];
    expect(Object.keys(hooks).sort()).toEqual([
      'onJobEvaluated',
      'priority',
      'signal',
    ]);
  });

  it('asks for the extraction and judge slots first for a card run, in turn for a bulk run', async () => {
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
    expect(pricing.price).toHaveBeenCalledWith([
      expect.objectContaining({ posting_id: 'p1', custom_description: text }),
      expect.objectContaining({ posting_id: 'p2', custom_description: null }),
    ]);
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
      { contentHash: 'hash-p1', scoredAt: expect.any(Date) },
    );
  });

  it('writes each score with the content hash it scored; the score carries the fingerprint of the profile judged', async () => {
    await executed();

    expect(writer.writeScore).toHaveBeenCalledTimes(4);
    for (const call of writer.writeScore.mock.calls) {
      expect((call[3] as JobMatchScore).profileFingerprint).toBe('judged-fp');
      expect(call[4]).toStrictEqual({
        contentHash: `hash-${call[2] as string}`,
        scoredAt: expect.any(Date),
      });
    }
  });

  it('persists every usage entry, the extraction and judge call of each job, once, before charging once', async () => {
    await executed();

    expect(run.usage).toEqual([EXTRACTION, JUDGE, EXTRACTION, JUDGE]);
    expect(run).toMatchObject({
      prompt_tokens: 10_000,
      completion_tokens: 1_600,
    });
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
    expect(pricing.price).toHaveBeenCalledWith([
      expect.objectContaining({ posting_id: 'p1' }),
    ]);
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
    expect(run).toMatchObject({
      prompt_tokens: 10_000,
      completion_tokens: 1_600,
    });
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
    expect(run.usage).toEqual([EXTRACTION, JUDGE]);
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
      // Usage only grows: every chunk adds the extraction and the judge
      // call of each of its jobs.
      expect(usageAfterChunk).toEqual([100, 200, 240]);
      expect(run).toMatchObject({ status: 'completed', scored: 120 });
      expect(
        (run.usage as TokenUsage[]).filter((u) => u.model === JUDGE.model),
      ).toHaveLength(120);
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

    it('stops before chunk 2 once the balance was spent during chunk 1, skipping the rest as INSUFFICIENT_BALANCE and charging chunk 1 only', async () => {
      let balance = 1000;
      billing.getBalanceCents.mockImplementation(() =>
        Promise.resolve(balance),
      );
      // The user spends in the agent chat while chunk 1 runs.
      afterEvent = (index) => {
        if (index === 49) balance = 60;
      };

      await executed();

      expect(matching.matchJobs).toHaveBeenCalledTimes(1);
      // 50 used plus 50 for the next chunk is more than the 60 left: the
      // check before chunk 2, the last one, prices all of chunk 1's usage.
      expect(billing.usageCostCents).toHaveBeenCalledWith(
        expect.arrayContaining([JUDGE]),
      );
      expect(
        (billing.usageCostCents.mock.calls.at(-1) as [TokenUsage[]])[0],
      ).toHaveLength(100);
      expect(billing.estimateRunCostCents).toHaveBeenCalledWith(
        expect.any(Array),
        { profileChars: PROFILE_CHARS },
      );
      expect(
        (billing.estimateRunCostCents.mock.calls[0] as [PricedJob[]])[0].map(
          (job) => job.listing?.id,
        ),
      ).toEqual(postings.slice(50, 100).map((p) => p.external_id));
      expect(run).toMatchObject({ status: 'completed', scored: 50 });
      expect(run.skipped).toEqual(
        postings
          .slice(50)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      );
      // Charged once, for what chunk 1 recorded.
      expect(run.usage).toHaveLength(100);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
      expect(events.filter((event) => event === FINAL_WRITE)).toHaveLength(1);
      expect(events.slice(-3)).toEqual([
        'charge',
        'status:completed',
        'settle',
      ]);
    });

    it('scores a chunk the balance covers exactly, then stops before the next one', async () => {
      let balance = 1000;
      billing.getBalanceCents.mockImplementation(() =>
        Promise.resolve(balance),
      );
      afterEvent = (index) => {
        if (index === 49) balance = 100;
      };

      await executed();

      // Before chunk 2: 50 + 50 = 100 fits; before chunk 3: 100 + 20 does not.
      expect(matching.matchJobs).toHaveBeenCalledTimes(2);
      expect(run).toMatchObject({ status: 'completed', scored: 100 });
      expect(run.skipped).toEqual(
        postings
          .slice(100)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      );
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });

    it('keeps the skips of the start checks and of failed extractions when it stops', async () => {
      run.posting_ids = [...(run.posting_ids as string[]), 'gone'];
      failing.add(postings[3].external_id);
      let balance = 1000;
      billing.getBalanceCents.mockImplementation(() =>
        Promise.resolve(balance),
      );
      afterEvent = (index) => {
        if (index === 49) balance = 0;
      };

      await executed();

      expect(run.skipped).toEqual([
        { postingId: 'gone', reason: 'NOT_FOUND' },
        { postingId: postings[3].id, reason: 'EXTRACTION_FAILED' },
        ...postings
          .slice(50)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      ]);
      expect(run).toMatchObject({ status: 'completed', scored: 49 });
    });

    it('scores every chunk while the balance covers them, never counting its own reservation against itself', async () => {
      // 120 cents: exactly this run's reservation, which it may spend.
      billing.getBalanceCents.mockResolvedValue(120);
      userState.activeRuns.mockResolvedValue([
        {
          id: 'run-1',
          lane: 'bulk',
          status: 'running',
          free: false,
          estimated_cost_cents: new Prisma.Decimal(120),
        },
        {
          id: 'queued-card',
          lane: 'single',
          status: 'queued',
          free: false,
          estimated_cost_cents: new Prisma.Decimal(30),
        },
      ]);

      await executed();

      expect(matching.matchJobs).toHaveBeenCalledTimes(3);
      expect(run).toMatchObject({ status: 'completed', scored: 120 });
      expect(run.skipped).toEqual([]);
      // Once at the start, after each of the 120 jobs, and before chunks 2
      // and 3.
      expect(billing.getBalanceCents).toHaveBeenCalledTimes(1 + 120 + 2);
      // The holds: once at the start, once per chunk for its checks after
      // each job, and before chunks 2 and 3.
      expect(userState.activeRuns).toHaveBeenCalledTimes(1 + 3 + 2);
      expect(userState.heldCents).toHaveBeenCalledTimes(1 + 3 + 2);
      expect(
        billing.estimateRunCostCents.mock.calls.map(
          (call: unknown[]) => (call[0] as PricedJob[]).length,
        ),
      ).toEqual([50, 20]);
      /** The usage entries priced after each job of a chunk: 2 per job. */
      const afterJobs = (used: number, jobs: number) =>
        Array.from({ length: jobs }, (_, index) => used + 2 * (index + 1));
      expect(
        billing.usageCostCents.mock.calls.map(
          (call: unknown[]) => (call[0] as TokenUsage[]).length,
        ),
      ).toEqual([
        ...afterJobs(0, 50),
        100,
        ...afterJobs(100, 50),
        200,
        ...afterJobs(200, 20),
      ]);
      for (const call of userState.heldCents.mock.calls) {
        expect(call[2]).toEqual([]);
      }
    });

    it('prices each next chunk as the start checks priced it, cached requirements included', async () => {
      pricing.price.mockImplementation((list: Array<{ posting: JobPosting }>) =>
        Promise.resolve(
          list.map((item, index) => ({
            listing: item.posting,
            cached: index % 2 === 0,
          })),
        ),
      );

      await executed();

      const [chunk2] = billing.estimateRunCostCents.mock.calls[0] as [
        PricedJob[],
      ];
      expect(chunk2.map((job) => job.cached)).toEqual(
        Array.from({ length: 50 }, (_, index) => (50 + index) % 2 === 0),
      );
      expect(pricing.price).toHaveBeenCalledTimes(1);
    });

    it('never checks the balance of a free run', async () => {
      run.free = true;
      billing.getBalanceCents.mockResolvedValue(0);

      await executed();

      expect(matching.matchJobs).toHaveBeenCalledTimes(3);
      expect(run).toMatchObject({ status: 'completed', scored: 120 });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(billing.estimateRunCostCents).not.toHaveBeenCalled();
      expect(billing.usageCostCents).not.toHaveBeenCalled();
    });

    it('writes nothing more and charges nothing once the lease is lost before the skip is written', async () => {
      let balance = 1000;
      billing.getBalanceCents.mockImplementation(() => {
        if (balance === 0) {
          // Recovered by another request while the balance was read.
          run.status = 'failed';
        }
        return Promise.resolve(balance);
      });
      afterEvent = (index) => {
        if (index === 49) balance = 0;
      };

      await executed();

      expect(matching.matchJobs).toHaveBeenCalledTimes(1);
      expect(run.skipped).toEqual([]);
      expect(settlement.chargeOnce).not.toHaveBeenCalled();
      expect(settlement.settleEnded).not.toHaveBeenCalled();
    });

    it('stops within chunk 2 once its usage exceeds the balance, skipping the rest of it and chunk 3', async () => {
      let balance = 1000;
      billing.getBalanceCents.mockImplementation(() =>
        Promise.resolve(balance),
      );
      let jobsDone = 0;
      afterEvent = () => {
        jobsDone += 1;
        if (jobsDone === 60) balance = 55;
      };

      await executed();

      // The check after job 61 finds 61 cents used, above the 55 left.
      expect(matching.matchJobs).toHaveBeenCalledTimes(2);
      expect(run).toMatchObject({ status: 'completed', scored: 61 });
      expect(run.skipped).toEqual(
        postings
          .slice(61)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      );
      expect(run.usage).toHaveLength(122);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });
  });

  describe('balance within a chunk', () => {
    let balance: number;

    beforeEach(() => {
      postings = Array.from({ length: 30 }, (_, index) => posting(`p${index}`));
      states = postings.map((p) => ({
        posting_id: p.id,
        custom_description: null,
        hidden_at: null,
      }));
      run.posting_ids = postings.map((p) => p.id);
      run.selection = { kind: 'top', n: 30 };
      run.total = 30;
      balance = 1000;
      billing.getBalanceCents.mockImplementation(() =>
        Promise.resolve(balance),
      );
    });

    afterEach(() => jest.restoreAllMocks());

    it("writes no skip and logs no skip count when the stop comes after the run's last job", async () => {
      // The user spends after the 29th job: the check after the 30th, the
      // last, stops the run with nothing left to skip.
      afterEvent = (index) => {
        if (index === 28) balance = 29;
      };

      await executed();

      expect(logger.log).toHaveBeenCalledWith(
        expect.stringContaining('no further job of this chunk starts'),
      );
      expect(run).toMatchObject({ status: 'completed', scored: 30 });
      expect(run.skipped).toEqual([]);
      // The start checks' write only: no skip write followed the stop.
      expect(events.filter((event) => event === 'start-check')).toHaveLength(1);
      expect(logger.log).not.toHaveBeenCalledWith(
        expect.stringContaining('skipped as INSUFFICIENT_BALANCE'),
      );
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });

    it('ends the run as lost, with no balance stop, when the lease is lost during the balance read', async () => {
      let lost!: () => void;
      jest
        .spyOn(runLease, 'startHeartbeat')
        .mockImplementation((_renew, options) => {
          lost = options.onLost;
          return { stop: () => undefined };
        });
      billing.getBalanceCents.mockImplementation(() => {
        if (balance === 5) {
          // A renewal finds the run recovered elsewhere meanwhile.
          run.status = 'failed';
          lost();
        }
        return Promise.resolve(balance);
      });
      afterEvent = (index) => {
        if (index === 9) balance = 5;
      };

      await executed();

      // The check after the 11th job read 5 cents for 11 used, but the
      // lease was lost while it read: the lost lease ends the run.
      expect(logger.log).not.toHaveBeenCalledWith(
        expect.stringContaining('no further job of this chunk starts'),
      );
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('stopped: its lease was lost'),
      );
      expect(matching.matchJobs).toHaveBeenCalledTimes(1);
      expect(run.skipped).toEqual([]);
      expect(events).not.toContain(FINAL_WRITE);
      expect(settlement.chargeOnce).not.toHaveBeenCalled();
      expect(settlement.settleEnded).not.toHaveBeenCalled();
    });

    it('stops a run of 50 jobs or fewer once its usage exceeds the balance, charged only for what it used up to the stop', async () => {
      // The user spends in the agent chat after the run's 10th job.
      afterEvent = (index) => {
        if (index === 9) balance = 5;
      };

      await executed();

      // The check after the 11th job finds 11 cents used, above the 5 left:
      // no 12th job starts.
      expect(matching.matchJobs).toHaveBeenCalledTimes(1);
      // Each written as it was evaluated, then again by the chunk's final
      // write, which sums the jobs reported up to the stop.
      const written = postings.slice(0, 11).map((p) => `score:${p.id}:event`);
      expect(events.filter((event) => event.startsWith('score:'))).toEqual([
        ...written,
        ...written,
      ]);
      expect(run).toMatchObject({ status: 'completed', scored: 11 });
      expect(run.skipped).toEqual(
        postings
          .slice(11)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      );
      // Charged once, for the usage of the 11 jobs it scored.
      expect(run.usage).toHaveLength(22);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
      expect(events.slice(-3)).toEqual([
        'charge',
        'status:completed',
        'settle',
      ]);
      // Once at the start, then after each finished job, and again after
      // the holds read before the stop.
      expect(billing.getBalanceCents).toHaveBeenCalledTimes(1 + 11 + 1);
      // The holds: at the start, for the chunk's checks, and again before
      // the stop.
      expect(userState.heldCents).toHaveBeenCalledTimes(1 + 1 + 1);
    });

    it('reads the holds again before a stop, and runs on when a held run of the other lane was charged during the chunk', async () => {
      let otherLane = [
        {
          id: 'card-run',
          lane: 'single',
          status: 'running',
          free: false,
          estimated_cost_cents: new Prisma.Decimal(50),
        },
      ];
      userState.activeRuns.mockImplementation(() => Promise.resolve(otherLane));
      balance = 100;
      // The card run is charged 40 cents after this run's 10th job.
      afterEvent = (index) => {
        if (index === 9) {
          balance = 60;
          otherLane = [];
        }
      };

      await executed();

      // After the 11th job the kept hold of 50 leaves 10 cents for the 11
      // used; read again, nothing is held and 60 are left.
      expect(run).toMatchObject({ status: 'completed', scored: 30 });
      expect(run.skipped).toEqual([]);
      // Once at the start, after each job, and once more after the holds
      // read before the stop that did not happen.
      expect(billing.getBalanceCents).toHaveBeenCalledTimes(1 + 30 + 1);
      // At the start, for the chunk's checks, and once more before the
      // stop that did not happen: the holds read then are kept.
      expect(userState.heldCents).toHaveBeenCalledTimes(1 + 1 + 1);
    });

    it('skips a job the stop aborted in flight as INSUFFICIENT_BALANCE, counting the calls of it that returned', async () => {
      let abortedAfterFirst: boolean | undefined;
      matching.matchJobs.mockImplementationOnce(
        async (
          _userId: string,
          jobs: JobListing[],
          hooks: MatchJobsHooks,
        ): Promise<MatchJobsResult> => {
          // The first two jobs run side by side; the user spends meanwhile.
          balance = 0;
          await hooks.onJobEvaluated?.({
            job: jobs[0],
            score: score(jobs[0], 'event'),
            usage: [EXTRACTION, JUDGE],
            fromCache: false,
          });
          abortedAfterFirst = hooks.signal?.aborted;
          // The stop aborted the second one's judge call; its extraction
          // had returned.
          await hooks.onJobEvaluated?.({
            job: jobs[1],
            score: null,
            usage: [EXTRACTION],
            fromCache: false,
          });
          hooks.signal?.throwIfAborted();
          return {
            matches: [score(jobs[0], 'chunk')],
            failed: [jobs[1]],
            usage: [EXTRACTION, JUDGE, EXTRACTION],
            cachedJobs: 0,
            extractedJobs: 1,
          };
        },
      );

      await executed();

      expect(abortedAfterFirst).toBe(true);
      expect(run).toMatchObject({ status: 'completed', scored: 1 });
      expect(run.skipped).toEqual(
        postings
          .slice(1)
          .map((p) => ({ postingId: p.id, reason: 'INSUFFICIENT_BALANCE' })),
      );
      // Its usage is recorded and charged, never an EXTRACTION_FAILED skip.
      expect(events).toContain('update:usage');
      expect(events).not.toContain('update:scored,skipped,usage');
      expect(events).not.toContain('update:skipped,usage');
      expect(run.usage).toEqual([EXTRACTION, JUDGE, EXTRACTION]);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });

    it('scores a card run of one job as before while the balance holds', async () => {
      postings = [posting('p1')];
      states = [
        { posting_id: 'p1', custom_description: null, hidden_at: null },
      ];
      Object.assign(run, {
        lane: 'single',
        selection: { kind: 'ids', postingIds: ['p1'] },
        posting_ids: ['p1'],
        total: 1,
      });
      balance = 1;

      await executed();

      expect(events).toEqual([
        'start-check',
        'score:p1:event',
        'update:scored,usage',
        'score:p1:chunk',
        FINAL_WRITE,
        'charge',
        'status:completed',
        'settle',
      ]);
      expect(run).toMatchObject({ status: 'completed', scored: 1 });
      expect(run.skipped).toEqual([]);
      // Once at the start, once after its job.
      expect(billing.getBalanceCents).toHaveBeenCalledTimes(2);
    });

    it('never reads the balance of a free run', async () => {
      run.free = true;
      balance = 0;

      await executed();

      expect(run).toMatchObject({ status: 'completed', scored: 30 });
      expect(billing.getBalanceCents).not.toHaveBeenCalled();
      expect(userState.activeRuns).not.toHaveBeenCalled();
      expect(billing.usageCostCents).not.toHaveBeenCalled();
    });
  });

  describe('outdated runs', () => {
    beforeEach(() => {
      run.selection = { kind: 'outdated', reasons: ['profile', 'scorer'] };
      run.posting_ids = ['p1', 'p2'];
    });

    it('prices, judges and charges an outdated run like any other, extracting what is not cached', async () => {
      await executed();

      expect(pricing.price).toHaveBeenCalledWith([
        expect.objectContaining({ posting_id: 'p1' }),
        expect.objectContaining({ posting_id: 'p2' }),
      ]);
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        100,
        2,
        { profileChars: PROFILE_CHARS },
      );
      const [, , hooks] = matching.matchJobs.mock.calls[0] as [
        string,
        JobListing[],
        MatchJobsHooks,
      ];
      expect(Object.keys(hooks).sort()).toEqual([
        'onJobEvaluated',
        'priority',
        'signal',
      ]);
      expect(run).toMatchObject({
        status: 'completed',
        scored: 2,
        estimated_cost_cents: 2,
      });
      expect(run.usage).toEqual([EXTRACTION, JUDGE, EXTRACTION, JUDGE]);
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });

    it('leaves out a job the user hid since it was queued, as for any server-resolved selection', async () => {
      states[0] = { ...states[0], hidden_at: new Date() };

      await executed();

      expect(run.skipped).toEqual([{ postingId: 'p1', reason: 'HIDDEN' }]);
      expect(run.scored).toBe(1);
    });

    it("still runs a queued run of the earlier 'refresh' origin as a normal paid run", async () => {
      run.origin = 'refresh';

      await executed();

      expect(run).toMatchObject({ status: 'completed', scored: 2 });
      expect(settlement.chargeOnce).toHaveBeenCalledTimes(1);
    });
  });

  it('counts a job as scored only when a score write updated its row', async () => {
    // p2's row left the feed meanwhile: neither write of it applies.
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

    it('skips postings hidden since a stacks selection queued them', async () => {
      run.selection = {
        kind: 'stacks',
        stackKeys: ['acme'],
        view: 'all',
        sort: 'found',
        filters: {},
      };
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
        { profileChars: PROFILE_CHARS },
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

    it('sizes the judge calls of its prefix from the profile', async () => {
      await executed();

      expect(pricing.profileChars).toHaveBeenCalledWith(USER);
      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Number),
        expect.any(Number),
        { profileChars: PROFILE_CHARS },
      );
    });

    it('counts nothing available when the running run of the other lane holds more than the balance', async () => {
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
        { profileChars: PROFILE_CHARS },
      );
      expect(run).toMatchObject({
        status: 'failed',
        error: 'INSUFFICIENT_BALANCE',
      });
      expect(matching.matchJobs).not.toHaveBeenCalled();
    });

    it('never goes above the estimate it was queued with: the rest is COST_LIMIT', async () => {
      run.estimated_cost_cents = new Prisma.Decimal(1);

      await executed();

      expect(billing.largestAffordablePrefix).toHaveBeenCalledWith(
        expect.any(Array),
        1,
        2,
        { profileChars: PROFILE_CHARS },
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
        { profileChars: PROFILE_CHARS },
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
