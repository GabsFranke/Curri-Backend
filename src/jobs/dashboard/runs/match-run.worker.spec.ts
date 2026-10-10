import type { JobPosting } from '@prisma/client';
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
import type { MatchRunSettlementService } from './match-run-settlement.service';
import { MatchRunWorker } from './match-run.worker';
import type { RunResultsWriter } from './run-results.writer';

const USER = 'auth0|worker';
const EXTRACTION: TokenUsage = {
  model: 'quality-model',
  promptTokens: 1000,
  completionTokens: 100,
};
const INSIGHT: TokenUsage = {
  model: 'fast-model',
  promptTokens: 300,
  completionTokens: 50,
};

const posting = (id: string): JobPosting =>
  ({
    id,
    source: 'fixture',
    external_id: `ext-${id}`,
    title: `Title ${id}`,
    company: 'Acme',
    description: 'A long enough description of the role.',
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

const score = (job: JobListing, fitInsight: string): JobMatchScore => ({
  jobId: job.id,
  source: job.source,
  jobTitle: job.title,
  company: job.company,
  overall: 70,
  mustHaveSkills: 70,
  niceToHaveSkills: 70,
  experience: 70,
  domain: 70,
  roleFit: 70,
  matchedMustHaveSkills: [],
  missingMustHaveSkills: [],
  matchedNiceToHaveSkills: [],
  missingNiceToHaveSkills: [],
  fitInsight,
});

type RunRow = Record<string, unknown> & {
  id: string;
  status: string;
  lease_expires_at: Date | null;
  scored: number;
  usage: unknown[];
  skipped: unknown[];
};

describe('MatchRunWorker', () => {
  let run: RunRow;
  let events: string[];
  let prisma: Record<string, unknown>;
  let matching: { matchJobs: jest.Mock };
  let writer: { writeScore: jest.Mock };
  let settlement: {
    chargeOnce: jest.Mock;
    releaseFreeClaimIfUnused: jest.Mock;
  };
  let worker: MatchRunWorker;
  /** Jobs the fake matcher fails; the rest are scored. */
  let failing: Set<string>;
  /** Called after each reported job, before the next one. */
  let afterEvent: (index: number) => void;
  /** The user's pasted descriptions the worker reads. */
  let pasted: Array<{ posting_id: string; custom_description: string }>;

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

  beforeEach(() => {
    events = [];
    failing = new Set();
    pasted = [];
    afterEvent = () => undefined;
    run = {
      id: 'run-1',
      auth0_user_id: USER,
      status: 'queued',
      free: false,
      posting_ids: ['p1', 'p2', 'gone'],
      total: 3,
      scored: 0,
      skipped: [],
      usage: [],
      lease_expires_at: null,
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
          return Promise.resolve({ count: 1 });
        },
      ),
      findUnique: jest.fn(() => Promise.resolve({ ...run })),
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
        findMany: jest.fn(() => Promise.resolve(pasted)),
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
            await hooks.onJobEvaluated?.({
              job,
              score: scored ? score(job, 'provisional') : null,
              usage: EXTRACTION,
              fromCache: false,
            });
            result.usage.push(EXTRACTION);
            if (scored) result.matches.push(score(job, 'final'));
            else result.failed.push(job);
            afterEvent(index);
          }
          hooks.signal?.throwIfAborted();
          result.usage.push(INSIGHT);
          result.extractedJobs = result.matches.length;
          return result;
        },
      ),
    };
    writer = {
      writeScore: jest.fn(
        (_tx: unknown, _user: string, postingId: string, s: JobMatchScore) => {
          events.push(`score:${postingId}:${s.fitInsight}`);
          return Promise.resolve();
        },
      ),
    };
    settlement = {
      chargeOnce: jest.fn(() => {
        events.push('charge');
        return Promise.resolve();
      }),
      releaseFreeClaimIfUnused: jest.fn(() => {
        events.push('release-check');
        return Promise.resolve(false);
      }),
    };

    worker = new MatchRunWorker(
      prisma as unknown as PrismaService,
      matching as unknown as MatchingService,
      {
        findByIds: jest.fn(() =>
          Promise.resolve([posting('p1'), posting('p2')]),
        ),
      } as unknown as JobPostingsService,
      {
        compute: jest.fn(() => Promise.resolve('fp')),
      } as unknown as ProfileFingerprintService,
      writer as unknown as RunResultsWriter,
      settlement as unknown as MatchRunSettlementService,
      {
        log: jest.fn(),
        warn: jest.fn(),
        error: jest.fn(),
      } as unknown as LoggerService,
    );
  });

  it('writes each score as it is evaluated, then the final insights, then charges and completes', async () => {
    await worker.run('run-1');

    expect(events).toEqual([
      'status:running',
      'update:usage',
      'score:p1:provisional',
      'update:usage',
      'score:p2:provisional',
      'score:p1:final',
      'score:p2:final',
      'update:cached_jobs,completion_tokens,prompt_tokens,scored,skipped,usage',
      'charge',
      'status:completed',
    ]);
    expect(run).toMatchObject({
      status: 'completed',
      scored: 2,
      error: null,
      lease_expires_at: null,
    });
  });

  it('scores a posting with the description the user pasted, under its content hash', async () => {
    const text = 'The full description the user pasted. '.repeat(10);
    pasted = [{ posting_id: 'p1', custom_description: text }];

    await worker.run(run.id);

    const [jobs] = matching.matchJobs.mock.calls.map(
      (call: unknown[]) => call[1] as JobListing[],
    );
    expect(jobs[0]).toMatchObject({ id: 'ext-p1', description: text });
    expect(jobs[0].descriptionComplete).toBeUndefined();
    expect(jobs[1].description).toBe('A long enough description of the role.');
    const states = prisma.userJobState as { findMany: jest.Mock };
    expect(states.findMany).toHaveBeenCalledWith({
      where: {
        auth0_user_id: run.auth0_user_id,
        posting_id: { in: ['p1', 'p2'] },
        custom_description: { not: null },
      },
      select: { posting_id: true, custom_description: true },
    });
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
  });

  it('scores progressively: scored grows with each recorded job', async () => {
    const seen: number[] = [];
    afterEvent = () => seen.push(run.scored);

    await worker.run('run-1');

    expect(seen).toEqual([1, 2]);
    expect(writer.writeScore).toHaveBeenCalledWith(
      prisma,
      USER,
      'p1',
      expect.objectContaining({ fitInsight: 'provisional' }),
      { fingerprint: 'fp', contentHash: 'hash-p1', scoredAt: expect.any(Date) },
    );
  });

  it('persists every usage entry, including the insight call, before charging', async () => {
    await worker.run('run-1');

    expect(run.usage).toEqual([EXTRACTION, EXTRACTION, INSIGHT]);
    expect(
      events.indexOf(
        'update:cached_jobs,completion_tokens,prompt_tokens,scored,skipped,usage',
      ),
    ).toBeLessThan(events.indexOf('charge'));
  });

  it('records failed extractions and vanished postings as skipped', async () => {
    failing.add('ext-p2');

    await worker.run('run-1');

    expect(run.scored).toBe(1);
    expect(run.skipped).toEqual([
      { postingId: 'gone', reason: 'NOT_FOUND' },
      { postingId: 'p2', reason: 'EXTRACTION_FAILED' },
    ]);
  });

  it('never charges a free run and lets the completing caller apply the claim rule', async () => {
    run.free = true;

    await worker.run('run-1');

    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(events.slice(-2)).toEqual(['status:completed', 'release-check']);
    // The free run still reports what it used.
    expect(run).toMatchObject({ prompt_tokens: 2300, completion_tokens: 250 });
  });

  it('stops before the next job and writes nothing once the lease is lost', async () => {
    afterEvent = (index) => {
      if (index === 0) {
        // Recovered by another request: the lease ran out.
        run.status = 'failed';
      }
    };

    await worker.run('run-1');

    expect(matching.matchJobs).toHaveBeenCalledTimes(1);
    expect(writer.writeScore).toHaveBeenCalledTimes(1);
    expect(events).not.toContain('status:completed');
    expect(events).not.toContain(
      'update:cached_jobs,completion_tokens,prompt_tokens,scored,skipped,usage',
    );
    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(settlement.releaseFreeClaimIfUnused).not.toHaveBeenCalled();
  });

  it('fails an unexpected error as INTERNAL and charges what a paid run recorded', async () => {
    afterEvent = (index) => {
      if (index === 0) throw new Error('model exploded');
    };

    await worker.run('run-1');

    expect(run).toMatchObject({ status: 'failed', error: 'INTERNAL' });
    expect(run.usage).toEqual([EXTRACTION]);
    expect(events.slice(-2)).toEqual(['status:failed', 'charge']);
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

    await worker.run('run-1');

    expect(settlement.chargeOnce).not.toHaveBeenCalled();
    expect(settlement.releaseFreeClaimIfUnused).not.toHaveBeenCalled();
  });

  it('does nothing when the run is no longer queued', async () => {
    run.status = 'failed';

    await worker.run('run-1');

    expect(matching.matchJobs).not.toHaveBeenCalled();
    expect(events).toEqual([]);
  });
});
