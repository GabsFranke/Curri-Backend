import {
  type BackgroundLeaseService,
  BOARD_JOB_STOP_AFTER_MS,
  BoardLeaseLostError,
  type LeaseGrant,
} from './background-lease.service';
import type { BoardDiscoveryService } from './board-discovery.service';
import { BoardIndexJob } from './board-index.job';
import type { BoardRefresher } from './board-refresher.service';
import type { BoardRegistryService } from './board-registry.service';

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
  };
  const refresher = {
    runSites: jest.fn().mockResolvedValue([]),
    indexBytes: jest.fn().mockResolvedValue(1_234_000_000),
  };
  const job = new BoardIndexJob(
    lease as unknown as BackgroundLeaseService,
    registry as unknown as BoardRegistryService,
    discovery as unknown as BoardDiscoveryService,
    refresher as unknown as BoardRefresher,
  );
  return { tx, lease, registry, discovery, refresher, job };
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

  it('takes the lease, seeds, reads the boards, scans links, releases the lease and exits 0', async () => {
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
    expect(registry.seedCrawlFile.mock.invocationCallOrder[0]).toBeLessThan(
      refresher.runSites.mock.invocationCallOrder[0],
    );
    expect(refresher.runSites.mock.invocationCallOrder[0]).toBeLessThan(
      discovery.learnFromPostings.mock.invocationCallOrder[0],
    );
    expect(refresher.runSites).toHaveBeenCalledWith(
      ['greenhouse', 'lever', 'ashby', 'smartrecruiters'],
      { stopAt: expect.any(Date) as Date, signal: undefined },
    );
    expect(lease.guardedTransaction).toHaveBeenCalledTimes(2);
    expect(lease.release).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(
      expect.arrayContaining([
        'Board index seed: 60 starter boards (60 new), 7,519 crawl boards (7,475 new)',
        'Board index links: 4 postings with a board link, 3 new boards (greenhouse 2, ashby 1), 1 retired boards back',
      ]),
    );
    expect(logged().at(-1)).toMatch(
      /^Board index run finished in \d+ s \(exit 0, peak RSS \d+ MB, board_jobs 1\.23 GB\)$/,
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
        { stopAt: grant.stopAt, signal: undefined },
      );
      expect(logged()).toContain(
        'Board index lever: not read (JOBS_LEVER_DISABLED=true)',
      );
    });

    it('reads nothing with every site switched off, and still scans links', async () => {
      switches.forEach((name) => (process.env[name] = 'true'));
      const { refresher, discovery, job } = setup();

      await expect(job.run()).resolves.toBe(0);

      expect(refresher.runSites).not.toHaveBeenCalled();
      expect(discovery.learnFromPostings).toHaveBeenCalledTimes(1);
    });

    it('takes the lease again once when a pass lost it, and repeats the passes', async () => {
      const { lease, refresher, job } = setup();
      refresher.runSites.mockRejectedValueOnce(new BoardLeaseLostError());

      await expect(job.run()).resolves.toBe(0);

      expect(lease.acquire).toHaveBeenCalledTimes(1);
      expect(refresher.runSites).toHaveBeenCalledTimes(2);
      expect(logged().at(-1)).toMatch(/^Board index run finished in/);
    });

    it('exits 1 when a pass crashes', async () => {
      const { lease, refresher, discovery, job } = setup();
      refresher.runSites.mockRejectedValueOnce(new Error('connection reset'));

      await expect(job.run()).resolves.toBe(1);

      expect(discovery.learnFromPostings).not.toHaveBeenCalled();
      expect(lease.release).toHaveBeenCalledTimes(1);
    });

    it('ends its last line without the table size when it cannot be read', async () => {
      const { refresher, job } = setup();
      refresher.indexBytes.mockRejectedValueOnce(new Error('timeout'));

      await expect(job.run()).resolves.toBe(0);

      expect(logged().at(-1)).toMatch(/peak RSS \d+ MB\)$/);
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
});
