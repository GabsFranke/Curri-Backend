import { Prisma, type JobPosting } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { LoggerService } from '../../../logger/logger.service';
import type { JobSearchService } from '../../shared/services/job-search.service';
import {
  SEARCH_RUN_PROVIDER_TIMEOUT_MS,
  type FetchPostingsResult,
} from '../../types/job-search.types';
import type { AutoScoreService } from './auto-score.service';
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
    userJobState: { findMany: jest.Mock; count: jest.Mock };
    $transaction: jest.Mock;
  };
  let jobSearch: { fetchPostings: jest.Mock };
  let writer: { recordSearchResults: jest.Mock; pruneFeed: jest.Mock };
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
        count: jest.fn().mockResolvedValue(2),
      },
      $transaction: jest.fn((fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
    };
    jobSearch = { fetchPostings: jest.fn(() => Promise.resolve(fetched)) };
    writer = {
      recordSearchResults: jest.fn().mockResolvedValue(2),
      pruneFeed: jest.fn().mockResolvedValue(0),
    };
    autoScore = { enqueueFor: jest.fn().mockResolvedValue(QUEUED_AUTO) };
    logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    worker = new SearchRunWorker(
      prisma as unknown as PrismaService,
      jobSearch as unknown as JobSearchService,
      writer as unknown as RunResultsWriter,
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
        onPartial: expect.any(Function),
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
    expect(finishData()).not.toHaveProperty('free_match_outcome');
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
      data: { lease_expires_at: expect.any(Date), postings_found: 2 },
    });
  });

  describe('partial results', () => {
    const partial = (...ids: string[]) => ({
      postings: rows(...ids),
      copies: {},
    });
    type OnPartial = (
      found: Pick<FetchPostingsResult, 'postings' | 'copies'>,
    ) => Promise<void>;
    /** The `onPartial` the worker gave the search. */
    const onPartialOf = (): OnPartial =>
      (
        jobSearch.fetchPostings.mock.calls[0] as [
          unknown,
          { onPartial: OnPartial },
        ]
      )[1].onPartial;

    it('records a partial in the lease-guarded transaction and sets postings_found', async () => {
      jobSearch.fetchPostings.mockImplementation(
        async (_queries: unknown, options: { onPartial: OnPartial }) => {
          await options.onPartial({
            postings: rows('p2'),
            copies: { p2: ['p2-copy'] },
          });
          return fetched;
        },
      );

      await worker.run('run-1');

      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      const guards = prisma.jobSearchRun.updateMany.mock.calls.filter(
        ([args]: [{ where: object }]) => 'lease_expires_at' in args.where,
      ) as Array<[{ where: unknown; data: Record<string, unknown> }]>;
      expect(guards.map(([args]) => args.data.postings_found)).toEqual([1, 2]);
      expect(guards[0][0].where).toEqual({
        id: 'run-1',
        status: 'running',
        lease_expires_at: { gt: expect.any(Date) },
      });
      const [, user, runId, postingIds, foundAt, copies] = writer
        .recordSearchResults.mock.calls[0] as [
        unknown,
        string,
        string,
        string[],
        Date,
        Record<string, string[]>,
      ];
      expect([user, runId, postingIds, copies]).toEqual([
        USER,
        'run-1',
        ['p2'],
        { p2: ['p2-copy'] },
      ]);
      expect(foundAt).toBe(run.started_at);
      // Only the final write caps the feed.
      expect(writer.recordSearchResults).toHaveBeenCalledTimes(2);
      expect(writer.pruneFeed).toHaveBeenCalledTimes(1);
      expect(
        writer.recordSearchResults.mock.invocationCallOrder[1],
      ).toBeLessThan(writer.pruneFeed.mock.invocationCallOrder[0]);
    });

    describe('a write that loses to a conflict', () => {
      const conflict = () =>
        new Prisma.PrismaClientKnownRequestError(
          'Transaction failed due to a write conflict or a deadlock. Please retry your transaction',
          { code: 'P2034', clientVersion: '7.10.1' },
        );

      /** What a partial write threw, run through the worker's own callback. */
      async function partialError(): Promise<unknown> {
        let thrown: unknown;
        jobSearch.fetchPostings.mockImplementation(
          async (_queries: unknown, options: { onPartial: OnPartial }) => {
            try {
              await options.onPartial(partial('p2'));
            } catch (error) {
              thrown = error;
            }
            return fetched;
          },
        );
        await worker.run('run-1');
        return thrown;
      }

      it('is run once more on P2034', async () => {
        prisma.$transaction.mockRejectedValueOnce(conflict());

        await expect(partialError()).resolves.toBeUndefined();

        // The failed partial, its retry, then the final write.
        expect(prisma.$transaction).toHaveBeenCalledTimes(3);
        expect(writer.recordSearchResults).toHaveBeenCalledTimes(2);
        expect(logger.warn).toHaveBeenCalledWith(
          expect.stringContaining('trying again'),
        );
        expect(finishData()).toMatchObject({ status: 'completed' });
      });

      it('is run once more for the final write too', async () => {
        prisma.$transaction
          .mockImplementationOnce((fn: (tx: unknown) => Promise<unknown>) =>
            fn(prisma),
          )
          .mockRejectedValueOnce(conflict());
        jobSearch.fetchPostings.mockImplementation(
          async (_queries: unknown, options: { onPartial: OnPartial }) => {
            await options.onPartial(partial('p2'));
            return fetched;
          },
        );

        await worker.run('run-1');

        expect(prisma.$transaction).toHaveBeenCalledTimes(3);
        expect(writer.pruneFeed).toHaveBeenCalledTimes(1);
        expect(finishData()).toMatchObject({
          status: 'completed',
          new_postings: 2,
        });
      });

      it('throws the second conflict', async () => {
        const second = conflict();
        prisma.$transaction
          .mockRejectedValueOnce(conflict())
          .mockRejectedValueOnce(second);

        await expect(partialError()).resolves.toBe(second);

        expect(prisma.$transaction).toHaveBeenCalledTimes(3);
      });

      it('throws any other error without trying again', async () => {
        const failure = new Error('connection lost');
        prisma.$transaction.mockRejectedValueOnce(failure);

        await expect(partialError()).resolves.toBe(failure);

        expect(prisma.$transaction).toHaveBeenCalledTimes(2);
      });
    });

    it('writes nothing for a partial once the run lost its lease', async () => {
      prisma.jobSearchRun.updateMany.mockImplementation(
        ({ where }: { where: { status?: string } }) =>
          Promise.resolve({ count: where.status === 'running' ? 0 : 1 }),
      );
      await worker.run('run-1');
      writer.recordSearchResults.mockClear();
      writer.pruneFeed.mockClear();

      // The guard matches no row (recovered elsewhere): nothing is written.
      await onPartialOf()(partial('p1'));

      expect(writer.recordSearchResults).not.toHaveBeenCalled();
      expect(writer.pruneFeed).not.toHaveBeenCalled();
    });

    it('does not even open a transaction for a partial after the signal aborted', async () => {
      jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
      try {
        jobSearch.fetchPostings.mockImplementation(
          async (_queries: unknown, options: { onPartial: OnPartial }) => {
            // Recovered elsewhere: the next lease renewal aborts the signal.
            run.status = 'failed';
            jest.advanceTimersByTime(15_000);
            await new Promise((resolve) => setImmediate(resolve));
            await options.onPartial(partial('p1'));
            return fetched;
          },
        );

        await worker.run('run-1');

        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(writer.recordSearchResults).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });

    it('takes new_postings from the count of the run rows in the final transaction', async () => {
      jobSearch.fetchPostings.mockImplementation(
        async (_queries: unknown, options: { onPartial: OnPartial }) => {
          await options.onPartial(partial('p1'));
          return fetched;
        },
      );
      prisma.userJobState.count.mockResolvedValue(7);
      writer.recordSearchResults.mockResolvedValue(1);

      await worker.run('run-1');

      expect(prisma.userJobState.count).toHaveBeenLastCalledWith({
        where: {
          auth0_user_id: USER,
          last_run_id: 'run-1',
          first_found_at: run.started_at,
        },
      });
      expect(finishData()).toMatchObject({
        postings_found: 2,
        new_postings: 7,
      });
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
        onPartial: expect.any(Function),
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
        onPartial: expect.any(Function),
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
      onPartial: expect.any(Function),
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
    expect(autoScore.enqueueFor).not.toHaveBeenCalled();
    expect(run.status).toBe('failed');
  });

  it('marks an unexpected error INTERNAL, with no free match outcome', async () => {
    run.auto_free_match = true;
    jobSearch.fetchPostings.mockRejectedValue(new Error('db down'));

    await worker.run('run-1');

    expect(finishData()).toMatchObject({ status: 'failed', error: 'INTERNAL' });
    expect(finishData()).not.toHaveProperty('free_match_outcome');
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

    it('queues the auto-score run after recording the results and finishes with its outcome, never starting a free match', async () => {
      run.auto_score = true;
      // An older run that asked for the automatic free match: none starts.
      run.auto_free_match = true;

      await worker.run('run-1');

      expect(autoScore.enqueueFor).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'run-1', auth0_user_id: USER }),
      );
      expect(
        writer.recordSearchResults.mock.invocationCallOrder[0],
      ).toBeLessThan(autoScore.enqueueFor.mock.invocationCallOrder[0]);
      expect(finishData()).toMatchObject({
        status: 'completed',
        auto_score_outcome: QUEUED_AUTO,
      });
      expect(finishData()).not.toHaveProperty('free_match_outcome');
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
        writer.recordSearchResults.mockImplementation(async () => {
          // Recovered elsewhere: the next lease renewal finds no row.
          run.status = 'failed';
          jest.advanceTimersByTime(15_000);
          await new Promise((resolve) => setImmediate(resolve));
          return 2;
        });

        await worker.run('run-1');

        expect(autoScore.enqueueFor).not.toHaveBeenCalled();
      } finally {
        jest.useRealTimers();
      }
    });
  });
});
