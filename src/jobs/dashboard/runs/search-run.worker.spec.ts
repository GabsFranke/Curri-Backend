import { HttpStatus } from '@nestjs/common';
import { type JobPosting, Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import { jobsHttpError } from '../../dto/jobs-http-errors';
import type { JobSearchService } from '../../shared/services/job-search.service';
import {
  SEARCH_RUN_PROVIDER_TIMEOUT_MS,
  type FetchPostingsResult,
} from '../../types/job-search.types';
import { EXCERPT_ONLY_WHERE } from '../core/custom-description.util';
import type { AutoScoreService } from './auto-score.service';
import type { MatchRunsService } from './match-runs.service';
import type { RunResultsWriter } from './run-results.writer';
import { SearchRunWorker, searchRunStatus } from './search-run.worker';

const USER = 'auth0|search-worker';
const QUEUED_AUTO = {
  status: 'queued',
  skipReason: null,
  matchRunId: 'auto-1',
  limitCents: 100,
  candidates: 2,
  inOtherRuns: 0,
  unscorable: 0,
  queued: 2,
  leftUnscored: 0,
  stoppedBy: null,
  estimatedCostCents: 3,
  requiredCents: null,
  balanceCents: 500,
  availableCents: 500,
  remainingSelection: null,
};
const rows = (...ids: string[]) => ids.map((id) => ({ id }) as JobPosting);
const failure = {
  provider: 'jsearch',
  query: 'react',
  reason: 'timeout' as const,
};
const notConfigured = {
  provider: 'careerjet',
  query: 'react',
  reason: 'not_configured' as const,
};
const noProvider = {
  provider: 'none',
  query: '',
  reason: 'not_configured' as const,
};

describe('searchRunStatus', () => {
  it.each([
    ['completed', 'nothing failed', [], 2],
    ['completed', 'nothing to ask', [], 0],
    [
      'completed',
      'only not_configured failures and a success',
      [notConfigured],
      1,
    ],
    ['partial', 'a timeout and a source that answered', [failure], 1],
    [
      'partial',
      'a timeout and not_configured and a success',
      [failure, notConfigured],
      1,
    ],
    ['failed', 'every task failed', [failure, failure], 0],
    ['failed', 'only not_configured failures', [notConfigured], 0],
    ['failed', 'no provider registered', [noProvider], 0],
  ] as const)('is %s for %s', (status, _label, failures, succeededTasks) => {
    expect(searchRunStatus({ failures: [...failures], succeededTasks })).toBe(
      status,
    );
  });
});

describe('SearchRunWorker', () => {
  let run: Record<string, unknown> & { status: string };
  let prisma: {
    jobSearchRun: Record<'updateMany' | 'findUnique', jest.Mock>;
    userJobState: { findMany: jest.Mock };
    jobsFreeMatchClaim: { findUnique: jest.Mock };
    jobMatchRun: { findFirst: jest.Mock };
    $transaction: jest.Mock;
  };
  let jobSearch: { fetchPostings: jest.Mock };
  let writer: { recordSearchResults: jest.Mock; pruneFeed: jest.Mock };
  let matchRuns: { startFreeMatch: jest.Mock };
  let autoScore: { enqueueFor: jest.Mock };
  let logger: Record<'log' | 'warn' | 'error', jest.Mock>;
  let worker: SearchRunWorker;
  let fetched: FetchPostingsResult;

  /** The data of the compare-and-set that finished the run. */
  const finishData = (): Record<string, unknown> => {
    const call = prisma.jobSearchRun.updateMany.mock.calls.find(
      ([args]: [{ where: { status?: string } }]) =>
        args.where.status === 'running' && !('lease_expires_at' in args.where),
    ) as [{ data: Record<string, unknown> }] | undefined;
    if (!call) throw new Error('The run was not finished');
    return call[0].data;
  };

  beforeEach(() => {
    run = {
      id: 'run-1',
      auth0_user_id: USER,
      status: 'queued',
      queries: ['react', 'node'],
      filters: { remote: true, salaryMin: 50000 },
      refresh: false,
      auto_free_match: false,
      free_match_outcome: null,
    };
    fetched = {
      postings: rows('p1', 'p2'),
      copies: { p1: ['p1-copy'] },
      providerCalls: 2,
      failures: [],
      succeededTasks: 2,
    };
    prisma = {
      jobSearchRun: {
        updateMany: jest.fn(
          ({
            where,
            data,
          }: {
            where: { status?: string };
            data: Record<string, unknown>;
          }) => {
            if (where.status !== undefined && where.status !== run.status) {
              return Promise.resolve({ count: 0 });
            }
            Object.assign(run, data);
            return Promise.resolve({ count: 1 });
          },
        ),
        findUnique: jest.fn(() => Promise.resolve({ ...run })),
      },
      userJobState: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ posting_id: 'p1' }, { posting_id: 'p2' }]),
      },
      jobsFreeMatchClaim: { findUnique: jest.fn().mockResolvedValue(null) },
      jobMatchRun: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
    };
    jobSearch = { fetchPostings: jest.fn(() => Promise.resolve(fetched)) };
    writer = {
      recordSearchResults: jest.fn().mockResolvedValue(2),
      pruneFeed: jest.fn().mockResolvedValue(0),
    };
    matchRuns = {
      startFreeMatch: jest.fn().mockResolvedValue({ id: 'match-1' }),
    };
    autoScore = { enqueueFor: jest.fn().mockResolvedValue(QUEUED_AUTO) };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    worker = new SearchRunWorker(
      prisma as unknown as PrismaService,
      jobSearch as unknown as JobSearchService,
      writer as unknown as RunResultsWriter,
      matchRuns as unknown as MatchRunsService,
      autoScore as unknown as AutoScoreService,
      logger as unknown as LoggerService,
    );
  });

  it('fetches the snapshot queries, records postings with the run start time and completes', async () => {
    await worker.run('run-1');

    expect(jobSearch.fetchPostings).toHaveBeenCalledWith(
      [
        { query: 'react', filters: { remote: true } },
        { query: 'node', filters: { remote: true } },
      ],
      {
        refresh: false,
        providerTimeoutMs: SEARCH_RUN_PROVIDER_TIMEOUT_MS,
        budgetUserId: USER,
      },
    );
    const startedAt = run.started_at as Date;
    expect(startedAt).toBeInstanceOf(Date);
    const [, user, runId, postingIds, foundAt, copies] = writer
      .recordSearchResults.mock.calls[0] as [
      unknown,
      string,
      string,
      string[],
      Date,
      Record<string, string[]>,
    ];
    expect([user, runId, postingIds]).toEqual([USER, 'run-1', ['p1', 'p2']]);
    expect(copies).toEqual({ p1: ['p1-copy'] });
    // V11: one Date for started_at and every first_found_at of the run.
    expect(foundAt).toBe(startedAt);
    expect(finishData()).toMatchObject({
      status: 'completed',
      provider_calls: 2,
      postings_found: 2,
      new_postings: 2,
      failures: [],
      lease_expires_at: null,
    });
    expect(matchRuns.startFreeMatch).not.toHaveBeenCalled();
  });

  it('prunes the feed of the user after recording, in the same transaction', async () => {
    await worker.run('run-1');

    expect(writer.pruneFeed).toHaveBeenCalledTimes(1);
    expect(writer.pruneFeed).toHaveBeenCalledWith(prisma, USER);
    expect(writer.recordSearchResults.mock.invocationCallOrder[0]).toBeLessThan(
      writer.pruneFeed.mock.invocationCallOrder[0],
    );
  });

  it('records the results only while it still holds the lease', async () => {
    await worker.run('run-1');

    expect(prisma.jobSearchRun.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'run-1',
        status: 'running',
        lease_expires_at: { gt: expect.any(Date) },
      },
      data: { lease_expires_at: expect.any(Date) },
    });
  });

  it('sends no remote filter when the draft is not remote-only', async () => {
    run.filters = { remote: false };

    await worker.run('run-1');

    expect(jobSearch.fetchPostings).toHaveBeenCalledWith(
      [{ query: 'react' }, { query: 'node' }],
      {
        refresh: false,
        providerTimeoutMs: SEARCH_RUN_PROVIDER_TIMEOUT_MS,
        budgetUserId: USER,
      },
    );
  });

  it('runs every snapshot query once per snapshot Location', async () => {
    run.locations = ['AR', 'BR', 'ZZ'];

    await worker.run('run-1');

    expect(jobSearch.fetchPostings).toHaveBeenCalledWith(
      [
        { query: 'react', filters: { remote: true, country: 'AR' } },
        { query: 'react', filters: { remote: true, country: 'BR' } },
        { query: 'node', filters: { remote: true, country: 'AR' } },
        { query: 'node', filters: { remote: true, country: 'BR' } },
      ],
      {
        refresh: false,
        providerTimeoutMs: SEARCH_RUN_PROVIDER_TIMEOUT_MS,
        budgetUserId: USER,
      },
    );
  });

  it('passes the end user who started the run and the budget owner to the search', async () => {
    const client = { ip: '203.0.113.7', userAgent: 'Mozilla/5.0 (test)' };

    await worker.run('run-1', client);

    expect(jobSearch.fetchPostings).toHaveBeenCalledWith(expect.any(Array), {
      refresh: false,
      providerTimeoutMs: SEARCH_RUN_PROVIDER_TIMEOUT_MS,
      budgetUserId: USER,
      client,
    });
  });

  it('is partial when some tasks failed but postings were found', async () => {
    fetched = {
      postings: rows('p1'),
      copies: {},
      providerCalls: 2,
      failures: [failure],
      succeededTasks: 1,
    };

    await worker.run('run-1');

    expect(finishData()).toMatchObject({
      status: 'partial',
      failures: [failure],
    });
  });

  it('is partial with 0 postings when a source answered with no job and another timed out', async () => {
    fetched = {
      postings: [],
      copies: {},
      providerCalls: 2,
      failures: [failure],
      succeededTasks: 1,
    };
    writer.recordSearchResults.mockResolvedValue(0);

    await worker.run('run-1');

    expect(finishData()).toMatchObject({
      status: 'partial',
      postings_found: 0,
      failures: [failure],
    });
  });

  it('completes when the only failures are not_configured and another source answered', async () => {
    fetched = {
      postings: rows('p1', 'p2'),
      copies: {},
      providerCalls: 1,
      failures: [notConfigured],
      succeededTasks: 1,
    };

    await worker.run('run-1');

    expect(finishData()).toMatchObject({ status: 'completed' });
  });

  it('fails when the only failures are not_configured and nothing else succeeded', async () => {
    fetched = {
      postings: [],
      copies: {},
      providerCalls: 0,
      failures: [notConfigured],
      succeededTasks: 0,
    };
    writer.recordSearchResults.mockResolvedValue(0);

    await worker.run('run-1');

    expect(finishData()).toMatchObject({ status: 'failed', postings_found: 0 });
  });

  it('fails when every task failed', async () => {
    fetched = {
      postings: [],
      copies: {},
      providerCalls: 2,
      failures: [failure, { ...failure, query: 'node' }],
      succeededTasks: 0,
    };
    writer.recordSearchResults.mockResolvedValue(0);

    await worker.run('run-1');

    expect(finishData()).toMatchObject({ status: 'failed', postings_found: 0 });
  });

  it('fails when no provider is registered', async () => {
    fetched = {
      postings: [],
      copies: {},
      providerCalls: 0,
      failures: [noProvider],
      succeededTasks: 0,
    };
    writer.recordSearchResults.mockResolvedValue(0);

    await worker.run('run-1');

    // Stored for diagnosis; the run DTO leaves not_configured out.
    expect(finishData()).toMatchObject({
      status: 'failed',
      postings_found: 0,
      failures: [noProvider],
    });
    // A provider failure is reported in failures, not as a run error.
    expect(finishData()).not.toHaveProperty('error');
  });

  it('writes nothing once its run was recovered elsewhere', async () => {
    jobSearch.fetchPostings.mockImplementation(() => {
      run.status = 'failed';
      return Promise.resolve(fetched);
    });

    await worker.run('run-1');

    expect(writer.recordSearchResults).not.toHaveBeenCalled();
    expect(writer.pruneFeed).not.toHaveBeenCalled();
    expect(matchRuns.startFreeMatch).not.toHaveBeenCalled();
    expect(run.status).toBe('failed');
  });

  it('marks an unexpected error INTERNAL', async () => {
    run.auto_free_match = true;
    jobSearch.fetchPostings.mockRejectedValue(new Error('db down'));

    await worker.run('run-1');

    expect(finishData()).toMatchObject({
      status: 'failed',
      error: 'INTERNAL',
      free_match_outcome: { status: 'no_results' },
    });
    expect(prisma.jobsFreeMatchClaim.findUnique).toHaveBeenCalledWith({
      where: { auth0_user_id: USER },
      select: { auth0_user_id: true },
    });
  });

  it('never reports the free match as available after an error once it is claimed', async () => {
    run.auto_free_match = true;
    prisma.jobsFreeMatchClaim.findUnique.mockResolvedValue({
      auth0_user_id: USER,
    });
    jobSearch.fetchPostings.mockRejectedValue(new Error('db down'));

    await worker.run('run-1');

    expect(finishData()).toMatchObject({
      status: 'failed',
      error: 'INTERNAL',
      free_match_outcome: {
        status: 'unavailable',
        matchRunId: null,
        postingIds: [],
        reason: null,
      },
    });
  });

  it('still ends the run INTERNAL when the free match claim cannot be read', async () => {
    run.auto_free_match = true;
    jobSearch.fetchPostings.mockRejectedValue(new Error('db down'));
    prisma.jobsFreeMatchClaim.findUnique.mockRejectedValue(
      new Error('connection lost'),
    );

    await worker.run('run-1');

    // Whether the free match was used cannot be known: never "still available".
    expect(finishData()).toMatchObject({
      status: 'failed',
      error: 'INTERNAL',
      free_match_outcome: {
        status: 'unavailable',
        matchRunId: null,
        postingIds: [],
        reason: null,
      },
    });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('connection lost'),
    );
  });

  it('does nothing when the run is no longer queued', async () => {
    run.status = 'running';

    await worker.run('run-1');

    expect(jobSearch.fetchPostings).not.toHaveBeenCalled();
  });

  describe('auto-score', () => {
    it('makes no auto-score run when the run snapshotted it off', async () => {
      await worker.run('run-1');

      expect(autoScore.enqueueFor).not.toHaveBeenCalled();
      expect(finishData()).not.toHaveProperty('auto_score_outcome');
    });

    it('queues the auto-score run after the free match and finishes with both outcomes', async () => {
      run.auto_score = true;
      run.auto_free_match = true;

      await worker.run('run-1');

      expect(autoScore.enqueueFor).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'run-1', auth0_user_id: USER }),
      );
      expect(matchRuns.startFreeMatch.mock.invocationCallOrder[0]).toBeLessThan(
        autoScore.enqueueFor.mock.invocationCallOrder[0],
      );
      expect(
        writer.recordSearchResults.mock.invocationCallOrder[0],
      ).toBeLessThan(autoScore.enqueueFor.mock.invocationCallOrder[0]);
      expect(finishData()).toMatchObject({
        status: 'completed',
        free_match_outcome: { status: 'started' },
        auto_score_outcome: QUEUED_AUTO,
      });
    });

    it('fails with the auto-score outcome it had, else not_started', async () => {
      run.auto_score = true;
      run.filters = { remote: true };
      const updateMany = prisma.jobSearchRun.updateMany.getMockImplementation();
      prisma.jobSearchRun.updateMany.mockImplementation(
        (args: { where: { status?: string }; data: { status?: string } }) =>
          args.data.status === 'completed'
            ? Promise.reject(new Error('connection lost'))
            : updateMany?.(args),
      );

      await worker.run('run-1');
      expect(run).toMatchObject({
        status: 'failed',
        error: 'INTERNAL',
        auto_score_outcome: QUEUED_AUTO,
      });

      Object.assign(run, { status: 'queued', auto_score_outcome: null });
      jobSearch.fetchPostings.mockRejectedValueOnce(
        new Error('providers down'),
      );
      await worker.run('run-1');
      expect(run).toMatchObject({
        status: 'failed',
        auto_score_outcome: {
          status: 'not_started',
          remainingSelection: {
            kind: 'top',
            n: 200,
            filters: { remote: true },
            view: 'all',
          },
        },
      });
    });

    it('starts no auto-score run once the lease is lost', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      try {
        run.auto_score = true;
        run.auto_free_match = true;
        matchRuns.startFreeMatch.mockImplementation(async () => {
          // Recovered elsewhere: the next lease renewal finds no row.
          run.status = 'failed';
          jest.advanceTimersByTime(15_000);
          await new Promise((resolve) => setImmediate(resolve));
          return { id: 'match-1' };
        });

        await worker.run('run-1');

        expect(autoScore.enqueueFor).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('automatic free match', () => {
    beforeEach(() => {
      run.auto_free_match = true;
    });

    it('starts the free match on the top 25 postings of this run in view all (neither hidden nor applied), never on an excerpt', async () => {
      await worker.run('run-1');

      expect(prisma.userJobState.findMany).toHaveBeenCalledWith({
        where: {
          auth0_user_id: USER,
          last_run_id: 'run-1',
          hidden_at: null,
          applied_at: null,
          NOT: EXCERPT_ONLY_WHERE,
        },
        orderBy: { relevance_rank: 'asc' },
        take: 25,
        select: { posting_id: true },
      });
      expect(matchRuns.startFreeMatch).toHaveBeenCalledWith(
        USER,
        ['p1', 'p2'],
        'run-1',
      );
      expect(finishData().free_match_outcome).toEqual({
        status: 'started',
        matchRunId: 'match-1',
        postingIds: ['p1', 'p2'],
        reason: null,
      });
    });

    it('stores the started free match at once, before the run finishes', async () => {
      const outcome = {
        status: 'started',
        matchRunId: 'match-1',
        postingIds: ['p1', 'p2'],
        reason: null,
      };

      await worker.run('run-1');

      const calls = prisma.jobSearchRun.updateMany.mock.calls as Array<
        [{ where: Record<string, unknown>; data: Record<string, unknown> }]
      >;
      const early = calls.findIndex(
        ([args]) =>
          !('status' in args.where) && 'free_match_outcome' in args.data,
      );
      expect(calls[early][0]).toEqual({
        where: { id: 'run-1' },
        data: { free_match_outcome: outcome },
      });
      const finish = calls.findIndex(
        ([args]) => args.where.status === 'running' && 'status' in args.data,
      );
      expect(early).toBeLessThan(finish);
      expect(matchRuns.startFreeMatch.mock.invocationCallOrder[0]).toBeLessThan(
        prisma.jobSearchRun.updateMany.mock.invocationCallOrder[early],
      );
    });

    it('still finishes with the started free match when storing it early fails', async () => {
      const updateMany = prisma.jobSearchRun.updateMany.getMockImplementation();
      prisma.jobSearchRun.updateMany.mockImplementation(
        (args: { where: { status?: string } }) =>
          args.where.status === undefined
            ? Promise.reject(new Error('connection lost'))
            : updateMany?.(args),
      );

      await worker.run('run-1');

      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('could not store the started free match'),
      );
      expect(finishData()).toMatchObject({
        status: 'completed',
        free_match_outcome: { status: 'started', matchRunId: 'match-1' },
      });
    });

    it('keeps the stored started free match when finishing fails', async () => {
      const updateMany = prisma.jobSearchRun.updateMany.getMockImplementation();
      let finishes = 0;
      prisma.jobSearchRun.updateMany.mockImplementation(
        (args: {
          where: { status?: string };
          data: Record<string, unknown>;
        }) => {
          if (
            args.where.status === 'running' &&
            args.data.status === 'completed' &&
            finishes++ === 0
          ) {
            return Promise.reject(new Error('connection lost'));
          }
          return updateMany?.(args);
        },
      );

      await worker.run('run-1');

      expect(run).toMatchObject({
        status: 'failed',
        error: 'INTERNAL',
        free_match_outcome: {
          status: 'started',
          matchRunId: 'match-1',
          postingIds: ['p1', 'p2'],
          reason: null,
        },
      });
      expect(prisma.jobsFreeMatchClaim.findUnique).not.toHaveBeenCalled();
    });

    it('carries the started free match to the failed run when neither write stored it', async () => {
      const updateMany = prisma.jobSearchRun.updateMany.getMockImplementation();
      prisma.jobSearchRun.updateMany.mockImplementation(
        (args: {
          where: { status?: string };
          data: Record<string, unknown>;
        }) =>
          args.where.status === undefined || args.data.status === 'completed'
            ? Promise.reject(new Error('connection lost'))
            : updateMany?.(args),
      );

      await worker.run('run-1');

      expect(run).toMatchObject({
        status: 'failed',
        error: 'INTERNAL',
        free_match_outcome: {
          status: 'started',
          matchRunId: 'match-1',
          postingIds: ['p1', 'p2'],
          reason: null,
        },
      });
      expect(prisma.jobsFreeMatchClaim.findUnique).not.toHaveBeenCalled();
    });

    it.each([
      ['FREE_MATCH_UNAVAILABLE', HttpStatus.CONFLICT],
      ['MATCH_IN_PROGRESS', HttpStatus.CONFLICT],
    ] as const)('reports %s as unavailable', async (code, status) => {
      matchRuns.startFreeMatch.mockRejectedValue(
        jobsHttpError(code, status, 'no'),
      );

      await worker.run('run-1');

      expect(finishData().free_match_outcome).toEqual({
        status: 'unavailable',
        matchRunId: null,
        postingIds: ['p1', 'p2'],
        reason: code,
      });
    });

    it('reports no_results when every chosen posting is already queued or scoring', async () => {
      matchRuns.startFreeMatch.mockRejectedValue(
        jobsHttpError('NOTHING_TO_SCORE', HttpStatus.CONFLICT, 'no'),
      );

      await worker.run('run-1');

      expect(finishData().free_match_outcome).toEqual({
        status: 'no_results',
        matchRunId: null,
        postingIds: ['p1', 'p2'],
        reason: null,
      });
      expect(logger.error).not.toHaveBeenCalled();
    });

    it('reports the free match a second worker of the run already queued as started', async () => {
      matchRuns.startFreeMatch.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: 'test',
        }),
      );
      prisma.jobMatchRun.findFirst.mockResolvedValue({ id: 'match-0' });

      await worker.run('run-1');

      expect(prisma.jobMatchRun.findFirst).toHaveBeenCalledWith({
        where: { search_run_id: 'run-1', free: true },
        select: { id: true },
      });
      expect(finishData().free_match_outcome).toMatchObject({
        status: 'started',
        matchRunId: 'match-0',
      });
    });

    it('reports any other refusal as unavailable without a reason', async () => {
      matchRuns.startFreeMatch.mockRejectedValue(new Error('db down'));

      await worker.run('run-1');

      expect(finishData()).toMatchObject({
        status: 'completed',
        free_match_outcome: { status: 'unavailable', reason: null },
      });
    });

    it('reports no_results when the run found nothing visible', async () => {
      prisma.userJobState.findMany.mockResolvedValue([]);

      await worker.run('run-1');

      expect(matchRuns.startFreeMatch).not.toHaveBeenCalled();
      expect(finishData().free_match_outcome).toEqual({
        status: 'no_results',
        matchRunId: null,
        postingIds: [],
        reason: null,
      });
    });
  });
});
