import type { PrismaService } from '../../../database/prisma.service';
import type { JobBoardFeedService } from '../../public/job-board-feed.service';
import { RunResultsWriter } from '../runs/run-results.writer';
import {
  BOARD_IMPORT_MAX,
  BoardImportService,
  toBoardImportQuery,
} from './board-import.service';

const USER = 'auth0|board-import';

describe('toBoardImportQuery', () => {
  it('reads the latest jobs, sorted found, without words', () => {
    expect(toBoardImportQuery({})).toEqual({ sort: 'found' });
    expect(toBoardImportQuery({ q: [], where: [] })).toEqual({
      sort: 'found',
    });
  });

  it('runs the board search with words, sorted relevance, the filters on top', () => {
    expect(
      toBoardImportQuery({
        q: ['react developer'],
        where: ['AR'],
        remote: true,
        employmentTypes: ['FULLTIME'],
        salaryMin: 100_000,
      }),
    ).toEqual({
      q: ['react developer'],
      where: ['AR'],
      remote: true,
      employmentTypes: ['FULLTIME'],
      salaryMin: 100_000,
      sort: 'relevance',
    });
  });

  it('keeps a Location without words (it only shapes salary-options)', () => {
    expect(toBoardImportQuery({ where: ['BR'] })).toEqual({
      where: ['BR'],
      sort: 'found',
    });
  });
});

describe('BoardImportService', () => {
  /** The import's transaction client. */
  let tx: {
    appUser: { count: jest.Mock };
    $queryRaw: jest.Mock;
    $executeRaw: jest.Mock;
    userJobState: { findMany: jest.Mock; createMany: jest.Mock };
    jobSearchRun: { findFirst: jest.Mock; create: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
  let board: { orderedIds: jest.Mock };
  /** The real writer, so the import records its jobs as a search run does. */
  let writer: RunResultsWriter;
  let pruneFeed: jest.SpyInstance;
  let service: BoardImportService;

  beforeEach(() => {
    tx = {
      appUser: { count: jest.fn().mockResolvedValue(1) },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]),
      $executeRaw: jest.fn().mockResolvedValue(0),
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 3 }),
      },
      jobSearchRun: {
        // No search runs.
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    prisma = {
      $transaction: jest.fn((callback: (client: unknown) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    board = {
      orderedIds: jest
        .fn()
        .mockResolvedValue({ ids: ['p-1', 'p-2', 'p-3'], copies: {} }),
    };
    writer = new RunResultsWriter();
    pruneFeed = jest.spyOn(writer, 'pruneFeed').mockResolvedValue(0);
    service = new BoardImportService(
      prisma as unknown as PrismaService,
      board as unknown as JobBoardFeedService,
      writer,
    );
  });

  const inserted = () =>
    tx.userJobState.createMany.mock.calls[0][0] as {
      data: Array<Record<string, unknown>>;
      skipDuplicates: boolean;
    };
  const recordedRun = () =>
    (
      tx.jobSearchRun.create.mock.calls[0][0] as {
        data: Record<string, unknown>;
      }
    ).data;

  it("records the board search as the user's newest search: a completed run with its words, Location and filters, the jobs in board order found now, then caps the inbox in the same transaction", async () => {
    const client = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0' };

    expect(
      await service.importBoard(
        USER,
        { q: ['nurse'], where: ['AR'], remote: true },
        client,
      ),
    ).toEqual({ added: 3 });

    expect(board.orderedIds).toHaveBeenCalledWith(
      { q: ['nurse'], where: ['AR'], remote: true, sort: 'relevance' },
      client,
      BOARD_IMPORT_MAX,
    );
    const { data, skipDuplicates } = inserted();
    expect(skipDuplicates).toBe(true);
    expect(data.map((row) => [row.posting_id, row.relevance_rank])).toEqual([
      ['p-1', 0],
      ['p-2', 1],
      ['p-3', 2],
    ]);
    const run = recordedRun();
    expect(run).toMatchObject({
      auth0_user_id: USER,
      status: 'completed',
      queries: ['nurse'],
      locations: ['AR'],
      filters: { remote: true },
      postings_found: 3,
      new_postings: 3,
    });
    expect(typeof run.id).toBe('string');
    for (const row of data) {
      expect(row).toMatchObject({ auth0_user_id: USER, last_run_id: run.id });
      expect(row.first_found_at).toBe(row.last_found_at);
      expect(row.first_found_at).toBe(run.started_at);
    }
    expect(run.finished_at).toBe(run.started_at);
    expect(pruneFeed).toHaveBeenCalledWith(tx, USER);
    expect(tx.userJobState.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      pruneFeed.mock.invocationCallOrder[0],
    );
  });

  it('gives a job already in the inbox the run and its place, keeping its marks and score', async () => {
    tx.userJobState.findMany.mockResolvedValue([{ posting_id: 'p-2' }]);
    tx.userJobState.createMany.mockResolvedValue({ count: 2 });

    expect(await service.importBoard(USER, {})).toEqual({ added: 2 });

    expect(inserted().data.map((row) => row.posting_id)).toEqual([
      'p-1',
      'p-3',
    ]);
    // The update sets only last_found_at, last_run_id and relevance_rank.
    const values = (tx.$executeRaw.mock.calls[0] as unknown[]).slice(1);
    expect(values).toContainEqual(['p-2']);
    expect(values).toContainEqual([1]);
    expect(values).toContain(recordedRun().id);
    expect(recordedRun()).toMatchObject({ postings_found: 3, new_postings: 2 });
  });

  it('skips a posting deleted since the board read it, keeping the others in order', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'p-1' }, { id: 'p-3' }]);

    await service.importBoard(USER, {});

    // Places count the recorded jobs, as in a search run.
    expect(
      inserted().data.map((row) => [row.posting_id, row.relevance_rank]),
    ).toEqual([
      ['p-1', 0],
      ['p-3', 1],
    ]);
  });

  it('records nothing when the latest jobs are none: a user who never searched is still asked to search', async () => {
    board.orderedIds.mockResolvedValueOnce({ ids: [], copies: {} });

    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });

    expect(tx.jobSearchRun.create).not.toHaveBeenCalled();
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
  });

  it('dates the run when the request came in, so a search started while the board was read is the newer one', async () => {
    jest.useFakeTimers({ now: new Date('2026-10-21T10:00:00.000Z') });
    try {
      board.orderedIds.mockImplementation(() => {
        jest.setSystemTime(new Date('2026-10-21T10:00:05.000Z'));
        return Promise.resolve({ ids: ['p-1'], copies: {} });
      });

      await service.importBoard(USER, { q: ['nurse'] });

      expect(recordedRun()).toMatchObject({
        created_at: new Date('2026-10-21T10:00:00.000Z'),
        started_at: new Date('2026-10-21T10:00:05.000Z'),
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('answers 409 SEARCH_IN_PROGRESS while a search runs, writing nothing: that search keeps the All view', async () => {
    tx.jobSearchRun.findFirst.mockResolvedValue({ id: 'run-a' });

    await expect(
      service.importBoard(USER, { q: ['nurse'] }),
    ).rejects.toMatchObject({
      response: { code: 'SEARCH_IN_PROGRESS', details: { runId: 'run-a' } },
    });
    expect(tx.jobSearchRun.findFirst).toHaveBeenCalledWith({
      where: { auth0_user_id: USER, status: { in: ['queued', 'running'] } },
      select: { id: true },
    });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
    expect(tx.$executeRaw).not.toHaveBeenCalled();
    expect(tx.jobSearchRun.create).not.toHaveBeenCalled();
  });

  it('writes in a transaction with the time a search run has to write', async () => {
    await service.importBoard(USER, {});

    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 30_000,
    });
  });

  it('records a board search that found nothing, so the All view shows nothing', async () => {
    board.orderedIds.mockResolvedValueOnce({ ids: [], copies: {} });

    expect(await service.importBoard(USER, { where: ['BR'] })).toEqual({
      added: 0,
    });

    expect(recordedRun()).toMatchObject({
      queries: [],
      locations: ['BR'],
      postings_found: 0,
      new_postings: 0,
    });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
    expect(pruneFeed).not.toHaveBeenCalled();
  });

  it('prunes nothing when nothing is new', async () => {
    tx.userJobState.createMany.mockResolvedValue({ count: 0 });

    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });

    expect(recordedRun()).toMatchObject({ new_postings: 0 });
    expect(pruneFeed).not.toHaveBeenCalled();
  });

  describe('a job the board merged from several sites', () => {
    /** The user's feed rows: posting id and the user timestamp it holds. */
    function userHas(
      rows: Array<[string, 'hidden_at' | 'applied_at' | 'saved_at']>,
    ): void {
      tx.userJobState.findMany.mockImplementation(
        ({ where }: { where: { posting_id: { in: string[] } } }) =>
          Promise.resolve(
            rows
              .filter(([id]) => where.posting_id.in.includes(id))
              .map(([id, held]) => ({
                posting_id: id,
                hidden_at: null,
                applied_at: null,
                saved_at: null,
                tailored_cv_id: null,
                match_scored_at: null,
                [held]: new Date('2026-10-01T10:00:00Z'),
              })),
          ),
      );
    }

    beforeEach(() => {
      board.orderedIds.mockResolvedValue({
        ids: ['p-1', 'greenhouse-kept', 'p-3'],
        copies: { 'greenhouse-kept': ['jsearch-copy'] },
      });
      // The posting lock: every id is stored.
      tx.$queryRaw.mockImplementation((_sql: unknown, ids: string[]) =>
        Promise.resolve(ids.map((id) => ({ id }))),
      );
    });

    it('records it under the copy the user applied to: that row is the job', async () => {
      userHas([['jsearch-copy', 'applied_at']]);

      await service.importBoard(USER, {});

      expect(tx.userJobState.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            auth0_user_id: USER,
            posting_id: { in: ['greenhouse-kept', 'jsearch-copy'] },
          },
        }),
      );
      // The applied copy is the one locked and recorded; the insert skips
      // it, as it is already in the inbox.
      expect(tx.$queryRaw.mock.calls[0][1]).toEqual([
        'p-1',
        'jsearch-copy',
        'p-3',
      ]);
      expect(inserted().data.map((row) => row.posting_id)).toEqual([
        'p-1',
        'p-3',
      ]);
    });

    it('leaves it out when the user hid any of its copies, the others keeping their place in the chosen order', async () => {
      userHas([['jsearch-copy', 'hidden_at']]);

      await service.importBoard(USER, {});

      expect(
        inserted().data.map((row) => [row.posting_id, row.relevance_rank]),
      ).toEqual([
        ['p-1', 0],
        ['p-3', 1],
      ]);
    });

    it('imports the kept posting when the user has none of its copies', async () => {
      userHas([]);

      await service.importBoard(USER, {});

      expect(inserted().data.map((row) => row.posting_id)).toEqual([
        'p-1',
        'greenhouse-kept',
        'p-3',
      ]);
    });

    it('records the run but no row when every job shown is hidden under a copy', async () => {
      board.orderedIds.mockResolvedValue({
        ids: ['greenhouse-kept'],
        copies: { 'greenhouse-kept': ['jsearch-copy'] },
      });
      userHas([['jsearch-copy', 'hidden_at']]);

      expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.userJobState.createMany).not.toHaveBeenCalled();
      expect(recordedRun()).toMatchObject({ new_postings: 0 });
    });
  });

  it('answers 404 ACCOUNT_NOT_FOUND when the user has no account row, writing nothing', async () => {
    tx.appUser.count.mockResolvedValue(0);

    await expect(service.importBoard(USER, {})).rejects.toMatchObject({
      response: { code: 'ACCOUNT_NOT_FOUND' },
    });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
    expect(tx.jobSearchRun.create).not.toHaveBeenCalled();
  });
});
