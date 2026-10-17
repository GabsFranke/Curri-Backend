import axios from 'axios';
import {
  type BackgroundLeaseService,
  BOARD_JOB_STOP_AFTER_MS,
  BoardLeaseLostError,
  type LeaseGrant,
} from './background-lease.service';
import { BoardDiscoveryService } from './board-discovery.service';
import type { JobsMaintenanceService } from '../cache/jobs-maintenance.service';
import { JobProviderError } from '../errors/job-errors';
import { BoardIndexJob } from './board-index.job';
import type { BoardPostingsStore } from './board-postings.store';
import { BoardRefresher } from './board-refresher.service';
import type { BoardRegistryService, DueBoard } from './board-registry.service';
import type { BoardWriteQueue } from './board-write-queue';
import { CommonCrawlClient } from './common-crawl.client';
import type { BoardReader, BoardRef } from './readers/board-reader';

// Mock axios: no request leaves the test.
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({ get: jest.fn(), post: jest.fn() })),
  isAxiosError: jest.fn(),
}));

const mockLog = jest.fn();
const mockWarn = jest.fn();
const mockError = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: mockLog,
    warn: mockWarn,
    error: mockError,
    debug: jest.fn(),
  })),
}));

const HOUR = 60 * 60 * 1000;

/** A grant whose run started `hoursAgo` hours ago. */
function grantStarted(hoursAgo: number): LeaseGrant {
  const runStartedAt = new Date(Date.now() - hoursAgo * HOUR);
  return {
    runStartedAt,
    stopAt: new Date(runStartedAt.getTime() + BOARD_JOB_STOP_AFTER_MS),
  };
}

function setup() {
  const tx = { marker: 'tx' };
  const lease = {
    waitToAcquire: jest.fn().mockResolvedValue(grantStarted(0)),
    acquire: jest.fn().mockResolvedValue(grantStarted(0)),
    renew: jest.fn().mockResolvedValue(1),
    release: jest.fn().mockResolvedValue(undefined),
    guardedTransaction: jest.fn((fn: (client: unknown) => Promise<unknown>) =>
      fn(tx),
    ),
  };
  const registry = {
    seedStarterList: jest.fn().mockResolvedValue({ boards: 60, added: 60 }),
    seedCrawlFile: jest.fn().mockResolvedValue({ boards: 7519, added: 7475 }),
  };
  const discovery = {
    learnFromPostings: jest.fn().mockResolvedValue([
      { site: 'greenhouse', postings: 3, added: 2, revived: 0 },
      { site: 'lever', postings: 0, added: 0, revived: 0 },
      { site: 'ashby', postings: 1, added: 1, revived: 1 },
      { site: 'smartrecruiters', postings: 0, added: 0, revived: 0 },
    ]),
    reseedFromCrawls: jest.fn().mockResolvedValue({
      crawlId: 'CC-MAIN-2026-39',
      sites: [
        {
          site: 'greenhouse',
          upToDate: false,
          hosts: [
            {
              host: 'job-boards.greenhouse.io',
              pages: 5,
              read: 5,
              unstable: 1,
              failed: 0,
            },
            {
              host: 'boards.greenhouse.io',
              pages: null,
              read: 0,
              unstable: 0,
              failed: 0,
            },
          ],
          slugs: 3402,
          added: 12,
          revived: 3,
          finished: false,
        },
        {
          site: 'lever',
          upToDate: true,
          hosts: [],
          slugs: 0,
          added: 0,
          revived: 0,
          finished: true,
        },
        {
          site: 'ashby',
          upToDate: false,
          hosts: [
            {
              host: 'jobs.ashbyhq.com',
              pages: 2,
              read: 2,
              unstable: 0,
              failed: 1,
            },
          ],
          slugs: 2716,
          added: 4,
          revived: 0,
          finished: false,
        },
      ],
      ended: 'finished',
    }),
  };
  const refresher = {
    runSites: jest.fn().mockResolvedValue([]),
    indexBytes: jest.fn().mockResolvedValue({
      job_postings: 1_234_000_000,
      board_listings: 56_000_000,
      board_posting_state: 78_000_000,
    }),
  };
  const maintenance = {
    runDailyCleanup: jest.fn().mockResolvedValue(undefined),
  };
  const job = new BoardIndexJob(
    lease as unknown as BackgroundLeaseService,
    registry as unknown as BoardRegistryService,
    discovery as unknown as BoardDiscoveryService,
    refresher as unknown as BoardRefresher,
    maintenance as unknown as JobsMaintenanceService,
  );
  return { tx, lease, registry, discovery, refresher, maintenance, job };
}

/** Every message logged at info level. */
function logged(): string[] {
  return mockLog.mock.calls.map(([message]) => String(message));
}

describe('BoardIndexJob', () => {
  const executionBefore = process.env.CLOUD_RUN_EXECUTION;

  afterEach(() => {
    if (executionBefore === undefined) {
      delete process.env.CLOUD_RUN_EXECUTION;
    } else {
      process.env.CLOUD_RUN_EXECUTION = executionBefore;
    }
  });

  it('takes the lease, seeds, scans links, checks the crawl, reads the boards, releases the lease and exits 0', async () => {
    process.env.CLOUD_RUN_EXECUTION = 'curri-board-index-abc12';
    const { tx, lease, registry, discovery, refresher, job } = setup();

    await expect(job.run()).resolves.toBe(0);

    expect(lease.waitToAcquire).toHaveBeenCalledWith(
      'curri-board-index-abc12',
      undefined,
    );
    expect(registry.seedStarterList).toHaveBeenCalledWith(tx);
    expect(registry.seedCrawlFile).toHaveBeenCalledWith(tx);
    expect(registry.seedStarterList.mock.invocationCallOrder[0]).toBeLessThan(
      registry.seedCrawlFile.mock.invocationCallOrder[0],
    );
    // The discovery steps run before the site passes.
    expect(registry.seedCrawlFile.mock.invocationCallOrder[0]).toBeLessThan(
      discovery.learnFromPostings.mock.invocationCallOrder[0],
    );
    expect(
      discovery.learnFromPostings.mock.invocationCallOrder[0],
    ).toBeLessThan(discovery.reseedFromCrawls.mock.invocationCallOrder[0]);
    expect(discovery.reseedFromCrawls.mock.invocationCallOrder[0]).toBeLessThan(
      refresher.runSites.mock.invocationCallOrder[0],
    );
    expect(discovery.reseedFromCrawls).toHaveBeenCalledWith({
      stopAt: expect.any(Date) as Date,
      signal: expect.any(AbortSignal) as AbortSignal,
    });
    expect(refresher.runSites).toHaveBeenCalledWith(
      ['greenhouse', 'lever', 'ashby', 'smartrecruiters'],
      {
        stopAt: expect.any(Date) as Date,
        signal: expect.any(AbortSignal) as AbortSignal,
      },
    );
    expect(lease.guardedTransaction).toHaveBeenCalledTimes(2);
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(
      expect.arrayContaining([
        'Board index seed: 60 starter boards (60 new), 7,519 crawl boards (7,475 new)',
        'Board index links: 4 postings with a board link, 3 new boards (greenhouse 2, ashby 1), 1 retired boards back',
        'Board index crawl CC-MAIN-2026-39: job-boards.greenhouse.io 5 of 5 pages read (1 unstable, 0 failed), boards.greenhouse.io pages not counted, jobs.ashbyhq.com 2 of 2 pages read (0 unstable, 1 failed); 6,118 slugs seen, 16 new boards, 3 boards revived; lever already read it',
      ]),
    );
    expect(logged().at(-1)).toMatch(
      /^Board index run finished in \d+ s \(exit 0, peak RSS \d+ MB, job_postings 1\.23 GB, board_listings 0\.06 GB, board_posting_state 0\.08 GB\)$/,
    );
    expect(mockError).not.toHaveBeenCalled();
  });

  describe('site passes', () => {
    const switches = [
      'JOBS_GREENHOUSE_DISABLED',
      'JOBS_LEVER_DISABLED',
      'JOBS_ASHBY_DISABLED',
      'JOBS_SMARTRECRUITERS_DISABLED',
    ];
    const saved = switches.map((name) => process.env[name]);

    afterEach(() => {
      switches.forEach((name, index) => {
        if (saved[index] === undefined) {
          delete process.env[name];
        } else {
          process.env[name] = saved[index];
        }
      });
    });

    it('reads only the sites not switched off, until the stop time', async () => {
      process.env.JOBS_LEVER_DISABLED = 'true';
      process.env.JOBS_ASHBY_DISABLED = 'false';
      const { lease, refresher, job } = setup();
      const grant = grantStarted(2);
      lease.waitToAcquire.mockResolvedValueOnce(grant);

      await expect(job.run()).resolves.toBe(0);

      expect(refresher.runSites).toHaveBeenCalledWith(
        ['greenhouse', 'ashby', 'smartrecruiters'],
        {
          stopAt: grant.stopAt,
          signal: expect.any(AbortSignal) as AbortSignal,
        },
      );
      expect(logged()).toContain(
        'Board index lever: not read (JOBS_LEVER_DISABLED=true)',
      );
    });

    it('passes the sites a signal that SIGTERM aborts', async () => {
      const { refresher, job } = setup();
      const controller = new AbortController();
      let passSignal: AbortSignal | undefined;
      refresher.runSites.mockImplementationOnce(
        (_sites: unknown, options: { signal: AbortSignal }) => {
          passSignal = options.signal;
          controller.abort();
          return Promise.resolve([]);
        },
      );

      await expect(job.run(controller.signal)).resolves.toBe(0);

      expect(passSignal?.aborted).toBe(true);
      expect(logged().at(-1)).toMatch(/^Board index run stopped by SIGTERM in/);
    });

    it('reads nothing with every site switched off, and still scans links', async () => {
      switches.forEach((name) => (process.env[name] = 'true'));
      const { refresher, discovery, job } = setup();
      discovery.reseedFromCrawls.mockResolvedValueOnce({
        crawlId: null,
        sites: [],
        ended: 'finished',
      });

      await expect(job.run()).resolves.toBe(0);

      expect(refresher.runSites).not.toHaveBeenCalled();
      expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
      expect(logged()).toContain('Board index crawl: no site to check');
    });

    it('takes the lease again once when a pass lost it, and repeats the passes', async () => {
      const { lease, refresher, job } = setup();
      refresher.runSites.mockRejectedValueOnce(new BoardLeaseLostError());

      await expect(job.run()).resolves.toBe(0);

      expect(lease.acquire).toHaveBeenCalledTimes(1);
      expect(refresher.runSites).toHaveBeenCalledTimes(2);
      expect(logged().at(-1)).toMatch(/^Board index run finished in/);
    });

    it('exits 1 when a pass crashes, after the discovery steps ran', async () => {
      const { lease, refresher, discovery, job } = setup();
      refresher.runSites.mockRejectedValueOnce(new Error('connection reset'));

      await expect(job.run()).resolves.toBe(1);

      expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
      expect(discovery.reseedFromCrawls).toHaveBeenCalledTimes(1);
      expect(lease.release).toHaveBeenCalledTimes(1);
    });

    it('ends its last line without the table size when it cannot be read', async () => {
      const { refresher, job } = setup();
      refresher.indexBytes.mockRejectedValueOnce(new Error('timeout'));

      await expect(job.run()).resolves.toBe(0);

      expect(logged().at(-1)).toMatch(/peak RSS \d+ MB\)$/);
    });
  });

  describe('daily jobs cleanup', () => {
    it('runs once after the site passes, before the lease is released', async () => {
      const { lease, refresher, maintenance, job } = setup();

      await expect(job.run()).resolves.toBe(0);

      expect(maintenance.runDailyCleanup).toHaveBeenCalledTimes(1);
      expect(refresher.runSites.mock.invocationCallOrder[0]).toBeLessThan(
        maintenance.runDailyCleanup.mock.invocationCallOrder[0],
      );
      expect(
        maintenance.runDailyCleanup.mock.invocationCallOrder[0],
      ).toBeLessThan(lease.release.mock.invocationCallOrder[0]);
      expect(logged().at(-1)).toMatch(/^Board index run finished in/);
    });

    it('survives a failed cleanup: logged, and still exit 0', async () => {
      const { lease, maintenance, job } = setup();
      maintenance.runDailyCleanup.mockRejectedValueOnce(
        new Error('connection reset'),
      );

      await expect(job.run()).resolves.toBe(0);

      expect(mockError).toHaveBeenCalledWith(
        'Board index cleanup failed; the run carries on: connection reset',
        expect.any(String),
      );
      expect(lease.release).toHaveBeenCalledTimes(1);
      expect(logged().at(-1)).toMatch(/^Board index run finished in/);
    });

    it('runs when the steps reached the stop time', async () => {
      const { lease, maintenance, job } = setup();
      lease.waitToAcquire.mockResolvedValueOnce(grantStarted(23));

      await expect(job.run()).resolves.toBe(0);

      expect(maintenance.runDailyCleanup).toHaveBeenCalledTimes(1);
      expect(logged().at(-1)).toMatch(/^Board index run stop time reached in/);
    });

    it('is skipped by a run SIGTERM stopped', async () => {
      const { refresher, maintenance, job } = setup();
      const controller = new AbortController();
      refresher.runSites.mockImplementationOnce(() => {
        controller.abort();
        return Promise.resolve([]);
      });

      await expect(job.run(controller.signal)).resolves.toBe(0);

      expect(maintenance.runDailyCleanup).not.toHaveBeenCalled();
      expect(logged().at(-1)).toMatch(/^Board index run stopped by SIGTERM in/);
    });

    it('is skipped while another run holds the lease, and when the run crashes', async () => {
      const held = setup();
      held.lease.waitToAcquire.mockResolvedValueOnce(null);
      await expect(held.job.run()).resolves.toBe(0);
      expect(held.maintenance.runDailyCleanup).not.toHaveBeenCalled();

      const crashed = setup();
      crashed.refresher.runSites.mockRejectedValueOnce(new Error('deadlock'));
      await expect(crashed.job.run()).resolves.toBe(1);
      expect(crashed.maintenance.runDailyCleanup).not.toHaveBeenCalled();
    });
  });

  it('uses a random run key outside Cloud Run', async () => {
    delete process.env.CLOUD_RUN_EXECUTION;
    const { lease, job } = setup();

    await job.run();

    expect(lease.waitToAcquire.mock.calls[0][0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('exits 0 without doing anything while another run holds the lease', async () => {
    const { lease, registry, discovery, job } = setup();
    lease.waitToAcquire.mockResolvedValueOnce(null);

    await expect(job.run()).resolves.toBe(0);

    expect(registry.seedStarterList).not.toHaveBeenCalled();
    expect(discovery.learnFromPostings).not.toHaveBeenCalled();
    expect(lease.release).not.toHaveBeenCalled();
    expect(logged()).toEqual([
      'Board index run skipped: the lease is held by another run',
    ]);
  });

  it('exits 1 when it cannot start (database unreachable)', async () => {
    const { lease, registry, job } = setup();
    lease.waitToAcquire.mockRejectedValueOnce(
      new Error("Can't reach database server"),
    );

    await expect(job.run()).resolves.toBe(1);

    expect(registry.seedStarterList).not.toHaveBeenCalled();
    expect(lease.release).not.toHaveBeenCalled();
    expect(mockError).toHaveBeenCalledWith(
      "Board index run failed (exit 1): Can't reach database server",
      expect.any(String),
    );
  });

  it('exits 1 on a crash, and still releases the lease', async () => {
    const { lease, registry, discovery, job } = setup();
    registry.seedCrawlFile.mockRejectedValueOnce(new Error('deadlock'));

    await expect(job.run()).resolves.toBe(1);

    expect(discovery.learnFromPostings).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(mockError).toHaveBeenCalledWith(
      'Board index run failed (exit 1): deadlock',
      expect.any(String),
    );
  });

  it('keeps a retry to the first attempt stop time: past it, no step starts', async () => {
    const { lease, registry, discovery, job } = setup();
    // A retry of the same execution 23 hours after its first attempt began:
    // the lease hands back that first start.
    lease.waitToAcquire.mockResolvedValueOnce(grantStarted(23));

    await expect(job.run()).resolves.toBe(0);

    expect(registry.seedStarterList).not.toHaveBeenCalled();
    expect(discovery.learnFromPostings).not.toHaveBeenCalled();
    expect(discovery.reseedFromCrawls).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(logged().at(-1)).toMatch(/^Board index run stop time reached in/);
  });

  it('runs every step of a retry still before the first attempt stop time', async () => {
    const { lease, discovery, job } = setup();
    lease.waitToAcquire.mockResolvedValueOnce(grantStarted(21));

    await expect(job.run()).resolves.toBe(0);

    expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
  });

  it('stops between steps on SIGTERM and releases the lease', async () => {
    const { lease, registry, discovery, job } = setup();
    const controller = new AbortController();
    registry.seedCrawlFile.mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve({ boards: 7519, added: 0 });
    });

    await expect(job.run(controller.signal)).resolves.toBe(0);

    expect(lease.waitToAcquire).toHaveBeenCalledWith(
      expect.any(String),
      controller.signal,
    );
    expect(discovery.learnFromPostings).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(logged().at(-1)).toMatch(/^Board index run stopped by SIGTERM in/);
  });

  it('does not wait for the lease once SIGTERM arrived during the wait', async () => {
    const { lease, registry, job } = setup();
    const controller = new AbortController();
    lease.waitToAcquire.mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve(null);
    });

    await expect(job.run(controller.signal)).resolves.toBe(0);

    expect(registry.seedStarterList).not.toHaveBeenCalled();
    expect(logged()).toEqual([
      'Board index run stopped by SIGTERM before it took the lease',
    ]);
  });

  it('takes the lease again once after losing it, and repeats the step', async () => {
    process.env.CLOUD_RUN_EXECUTION = 'execution-7';
    const { lease, registry, discovery, job } = setup();
    discovery.learnFromPostings.mockRejectedValueOnce(
      new BoardLeaseLostError(),
    );

    await expect(job.run()).resolves.toBe(0);

    expect(lease.acquire).toHaveBeenCalledTimes(1);
    expect(lease.acquire).toHaveBeenCalledWith('execution-7');
    expect(discovery.learnFromPostings).toHaveBeenCalledTimes(2);
    expect(registry.seedStarterList).toHaveBeenCalledTimes(1);
    expect(mockWarn).toHaveBeenCalledWith(
      'Board index run lost its lease; trying to take it again',
    );
    expect(logged().at(-1)).toMatch(/^Board index run finished in/);
  });

  it('stops with exit 0 when the lease cannot be taken again', async () => {
    const { lease, registry, discovery, job } = setup();
    lease.guardedTransaction.mockRejectedValueOnce(new BoardLeaseLostError());
    lease.acquire.mockResolvedValueOnce(null);

    await expect(job.run()).resolves.toBe(0);

    expect(lease.acquire).toHaveBeenCalledTimes(1);
    expect(registry.seedStarterList).not.toHaveBeenCalled();
    expect(discovery.learnFromPostings).not.toHaveBeenCalled();
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(mockWarn).toHaveBeenLastCalledWith(
      'Board index run stopped: it lost its lease (exit 0)',
    );
    expect(mockError).not.toHaveBeenCalled();
  });

  it('tries to take the lease again only once per loss', async () => {
    const { lease, discovery, job } = setup();
    discovery.learnFromPostings
      .mockRejectedValueOnce(new BoardLeaseLostError())
      .mockRejectedValueOnce(new BoardLeaseLostError());

    await expect(job.run()).resolves.toBe(0);

    expect(lease.acquire).toHaveBeenCalledTimes(1);
    expect(discovery.learnFromPostings).toHaveBeenCalledTimes(2);
    expect(mockWarn).toHaveBeenLastCalledWith(
      'Board index run stopped: it lost its lease (exit 0)',
    );
  });

  it('still exits 0 when releasing the lease fails', async () => {
    const { lease, job } = setup();
    lease.release.mockRejectedValueOnce(new Error('connection closed'));

    await expect(job.run()).resolves.toBe(0);

    expect(mockWarn).toHaveBeenCalledWith(
      'Could not release the board index lease (it expires on its own): connection closed',
    );
  });

  describe('crawl check', () => {
    it('carries on to the passes with one warn when the check fails', async () => {
      const { discovery, refresher, job } = setup();
      discovery.reseedFromCrawls.mockRejectedValueOnce(
        new Error('Common Crawl index request timed out'),
      );

      await expect(job.run()).resolves.toBe(0);

      expect(refresher.runSites).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenCalledWith(
        'Board index crawl check failed; the run carries on: Common Crawl index request timed out',
      );
      expect(mockError).not.toHaveBeenCalled();
      expect(logged().at(-1)).toMatch(/^Board index run finished in/);
    });

    it('takes the lease again once after the check lost it, and repeats the check', async () => {
      const { lease, discovery, refresher, job } = setup();
      discovery.reseedFromCrawls.mockRejectedValueOnce(
        new BoardLeaseLostError(),
      );

      await expect(job.run()).resolves.toBe(0);

      expect(lease.acquire).toHaveBeenCalledTimes(1);
      expect(discovery.reseedFromCrawls).toHaveBeenCalledTimes(2);
      expect(refresher.runSites).toHaveBeenCalledTimes(1);
    });

    it('logs no warn for a check SIGTERM stopped, and reads no board', async () => {
      const { discovery, refresher, job } = setup();
      const controller = new AbortController();
      discovery.reseedFromCrawls.mockImplementationOnce(() => {
        controller.abort();
        return Promise.reject(
          new JobProviderError(
            'common-crawl',
            'timeout',
            'Common Crawl index request was aborted',
          ),
        );
      });

      await expect(job.run(controller.signal)).resolves.toBe(0);

      expect(mockWarn).not.toHaveBeenCalled();
      expect(refresher.runSites).not.toHaveBeenCalled();
      expect(logged().at(-1)).toMatch(/^Board index run stopped by SIGTERM in/);
    });

    it('says when the check stopped at the stop time', async () => {
      const { discovery, job } = setup();
      discovery.reseedFromCrawls.mockResolvedValueOnce({
        crawlId: 'CC-MAIN-2026-39',
        sites: [
          {
            site: 'greenhouse',
            upToDate: false,
            hosts: [
              {
                host: 'job-boards.greenhouse.io',
                pages: 5,
                read: 2,
                unstable: 0,
                failed: 0,
              },
            ],
            slugs: 1400,
            added: 0,
            revived: 0,
            finished: false,
          },
        ],
        ended: 'stop time reached',
      });

      await job.run();

      expect(logged()).toContain(
        'Board index crawl CC-MAIN-2026-39: job-boards.greenhouse.io 2 of 5 pages read (0 unstable, 0 failed); 1,400 slugs seen, 0 new boards, 0 boards revived; stop time reached',
      );
    });

    it('says when the check used its time budget, and runs the passes', async () => {
      const { discovery, refresher, job } = setup();
      discovery.reseedFromCrawls.mockResolvedValueOnce({
        crawlId: 'CC-MAIN-2026-39',
        sites: [],
        ended: 'budget used',
      });

      await job.run();

      expect(logged()).toContain(
        'Board index crawl CC-MAIN-2026-39: 30 min budget used; the crawl check continues next run',
      );
      expect(mockWarn).not.toHaveBeenCalled();
      expect(refresher.runSites).toHaveBeenCalledTimes(1);
    });

    describe('over an index that throttles forever', () => {
      const MIN = 60 * 1000;

      afterEach(() => {
        jest.useRealTimers();
      });

      /**
       * A job whose crawl check is the real one, over a Common Crawl index
       * that answers every request 503 (a throttle the client waits out
       * and retries until the check aborts it).
       */
      function withThrottlingIndex() {
        const parts = setup();
        (axios.isAxiosError as unknown as jest.Mock).mockImplementation(
          (error: { isAxiosError?: boolean } | undefined) =>
            error?.isAxiosError === true,
        );
        const get = jest.fn(() =>
          Promise.reject(
            Object.assign(new Error('Service Unavailable'), {
              isAxiosError: true,
              config: {},
              response: { status: 503, data: '', headers: {} },
            }),
          ),
        );
        (axios.create as jest.Mock).mockReturnValue({ get, post: jest.fn() });
        const discovery = new BoardDiscoveryService(
          {} as never,
          {} as never,
          {} as never,
          {} as never,
          new CommonCrawlClient(),
        );
        jest.spyOn(discovery, 'learnFromPostings').mockResolvedValue([]);
        const job = new BoardIndexJob(
          parts.lease as unknown as BackgroundLeaseService,
          parts.registry as unknown as BoardRegistryService,
          discovery,
          parts.refresher as unknown as BoardRefresher,
          parts.maintenance as unknown as JobsMaintenanceService,
        );
        return { ...parts, job, get };
      }

      it('ends the check at its 30 min budget with one info line, then runs the passes', async () => {
        jest.useFakeTimers();
        const { refresher, job, get } = withThrottlingIndex();

        const run = job.run();
        await jest.advanceTimersByTimeAsync(30 * MIN - 1);
        expect(refresher.runSites).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(1_000);

        expect(refresher.runSites).toHaveBeenCalledTimes(1);
        await expect(run).resolves.toBe(0);
        expect(get.mock.calls.length).toBeGreaterThan(1);
        expect(
          logged().filter((line) => line.startsWith('Board index crawl')),
        ).toEqual([
          'Board index crawl: 30 min budget used before the crawls were listed; the crawl check continues next run',
        ]);
        expect(
          mockWarn.mock.calls.filter(([line]) =>
            String(line).startsWith('Board index'),
          ),
        ).toEqual([]);
        expect(logged().at(-1)).toMatch(/^Board index run finished in/);
      });

      it('still skips the passes when the check reaches the run stop time', async () => {
        jest.useFakeTimers();
        const { lease, refresher, job } = withThrottlingIndex();
        lease.waitToAcquire.mockResolvedValueOnce({
          runStartedAt: new Date(
            Date.now() - BOARD_JOB_STOP_AFTER_MS + 6 * MIN,
          ),
          stopAt: new Date(Date.now() + 6 * MIN),
        });

        const run = job.run();
        await jest.advanceTimersByTimeAsync(6 * MIN);

        await expect(run).resolves.toBe(0);
        expect(refresher.runSites).not.toHaveBeenCalled();
        expect(logged()).toContain(
          'Board index crawl: stop time reached before the crawls were listed',
        );
        expect(logged().at(-1)).toMatch(
          /^Board index run stop time reached in/,
        );
      });
    });
  });

  describe('when the heartbeat finds the lease gone', () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    /**
     * A job whose site pass is the real refresher, over 100 due boards a
     * fake reader reads one a second (fake timers), with mocked writes.
     */
    function withRealPass() {
      const parts = setup();
      const boards: DueBoard[] = Array.from({ length: 100 }, (_, index) => ({
        id: `id-${index}`,
        slug: `board-${index}`,
        status: 'active',
        origin: 'crawl',
        company_name: null,
        company_name_source: null,
        captures: null,
        next_refresh_at: null,
        last_read_had_jobs: true,
        unfinished_reads: 0,
        consecutive_missing: 0,
        consecutive_failures: 0,
      }));
      const store = {
        quarantinedBoards: jest.fn().mockResolvedValue([]),
        claim: jest.fn().mockResolvedValue(true),
        releaseClaim: jest.fn().mockResolvedValue(undefined),
        storedJobs: jest.fn().mockResolvedValue(new Map()),
        writeBoardRead: jest.fn().mockResolvedValue({
          status: 'active',
          listed: 1,
          added: 0,
          rewritten: 0,
          closed: 0,
          shared: 0,
        }),
        writeBoardFailure: jest.fn().mockResolvedValue(undefined),
        finishSite: jest
          .fn()
          .mockResolvedValue({ warmAt: null, warmedNow: false }),
        pruneClosed: jest.fn().mockResolvedValue({ deleted: 0, lastId: null }),
        jobCount: jest.fn().mockResolvedValue(0),
        undescribed: jest.fn().mockResolvedValue({ waiting: 0, recent: 0 }),
        tableBytes: jest.fn().mockResolvedValue({
          job_postings: 0,
          board_listings: 0,
          board_posting_state: 0,
        }),
      };
      const reads: string[] = [];
      const reader = {
        site: 'greenhouse',
        usage: { requests: 0, bytes: 0 },
        readBoard: jest.fn(
          (board: BoardRef, _stored: unknown, signal?: AbortSignal) => {
            reads.push(board.slug);
            return new Promise((resolve, reject) => {
              const timer = setTimeout(
                () => resolve({ status: 'ok', listedIds: ['1'], jobs: [] }),
                1_000,
              );
              signal?.addEventListener('abort', () => {
                clearTimeout(timer);
                reject(
                  new JobProviderError('greenhouse', 'timeout', 'aborted'),
                );
              });
            });
          },
        ),
      } as unknown as BoardReader;
      const refresher = new BoardRefresher(
        {
          dueBoards: jest.fn().mockResolvedValue(boards),
        } as unknown as BoardRegistryService,
        store as unknown as BoardPostingsStore,
        {
          run: (fn: (tx: unknown) => Promise<unknown>) => fn({}),
        } as unknown as BoardWriteQueue,
        { load: () => Promise.resolve(() => null) } as never,
        reader as never,
        reader as never,
        reader as never,
        reader as never,
      );
      const job = new BoardIndexJob(
        parts.lease as unknown as BackgroundLeaseService,
        parts.registry as unknown as BoardRegistryService,
        parts.discovery as unknown as BoardDiscoveryService,
        refresher,
        parts.maintenance as unknown as JobsMaintenanceService,
      );
      return { ...parts, job, reads, store };
    }

    const switches = [
      'JOBS_LEVER_DISABLED',
      'JOBS_ASHBY_DISABLED',
      'JOBS_SMARTRECRUITERS_DISABLED',
    ];

    beforeEach(() => {
      switches.forEach((name) => (process.env[name] = 'true'));
    });

    afterEach(() => {
      switches.forEach((name) => delete process.env[name]);
    });

    it('starts no further board request and exits 0 once the lease cannot be taken again', async () => {
      jest.useFakeTimers();
      const { lease, discovery, job, reads, store } = withRealPass();
      lease.renew.mockResolvedValue(0);
      lease.acquire.mockResolvedValue(null);

      const run = job.run();
      // The heartbeat renews every 15 s and finds the lease gone.
      await jest.advanceTimersByTimeAsync(15_000);
      const readsAtLoss = reads.length;
      await jest.advanceTimersByTimeAsync(60_000);

      await expect(run).resolves.toBe(0);
      expect(readsAtLoss).toBeGreaterThan(0);
      expect(readsAtLoss).toBeLessThan(100);
      expect(reads).toHaveLength(readsAtLoss);
      expect(store.writeBoardRead.mock.calls.length).toBeLessThan(readsAtLoss);
      expect(lease.acquire).toHaveBeenCalledTimes(1);
      // The link scan ran once, before the passes.
      expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
      expect(mockWarn).toHaveBeenLastCalledWith(
        'Board index run stopped: it lost its lease (exit 0)',
      );
    });

    it('carries on with the next boards once the lease is taken again', async () => {
      jest.useFakeTimers();
      const { lease, discovery, job, reads } = withRealPass();
      lease.renew.mockResolvedValueOnce(0).mockResolvedValue(1);

      const run = job.run();
      await jest.advanceTimersByTimeAsync(15_000);
      await jest.advanceTimersByTimeAsync(200_000);

      await expect(run).resolves.toBe(0);
      expect(lease.acquire).toHaveBeenCalledTimes(1);
      // Both passes read from the same due list (mocked); the second one ran.
      expect(reads.length).toBeGreaterThan(100);
      expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
    });
  });
});
