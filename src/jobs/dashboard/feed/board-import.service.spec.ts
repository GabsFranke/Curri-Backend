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
    userJobState: { findMany: jest.Mock; createMany: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
  let board: { orderedIds: jest.Mock };
  /** The real writer, so the import follows the copy rule of search runs. */
  let writer: RunResultsWriter;
  let pruneFeed: jest.SpyInstance;
  let service: BoardImportService;

  beforeEach(() => {
    tx = {
      appUser: { count: jest.fn().mockResolvedValue(1) },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]),
      userJobState: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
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

  it('inserts the board jobs in its order, found now, skipping the rows already in the inbox, then caps the inbox in the same transaction', async () => {
    const client = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0' };

    expect(await service.importBoard(USER, { q: ['nurse'] }, client)).toEqual({
      added: 2,
    });

    expect(board.orderedIds).toHaveBeenCalledWith(
      { q: ['nurse'], sort: 'relevance' },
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
    for (const row of data) {
      expect(row).toMatchObject({ auth0_user_id: USER });
      expect(row.first_found_at).toBe(row.last_found_at);
      expect(row).not.toHaveProperty('last_run_id');
    }
    expect(pruneFeed).toHaveBeenCalledWith(tx, USER);
    expect(tx.userJobState.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      pruneFeed.mock.invocationCallOrder[0],
    );
    // No job has merged copies: no feed row is read to choose one.
    expect(tx.userJobState.findMany).not.toHaveBeenCalled();
  });

  it('skips a posting deleted since the board read it, keeping the others in place', async () => {
    tx.$queryRaw.mockResolvedValue([{ id: 'p-1' }, { id: 'p-3' }]);

    await service.importBoard(USER, {});

    expect(
      inserted().data.map((row) => [row.posting_id, row.relevance_rank]),
    ).toEqual([
      ['p-1', 0],
      ['p-3', 2],
    ]);
  });

  it('writes nothing and prunes nothing when the board shows no job or nothing is new', async () => {
    board.orderedIds.mockResolvedValueOnce({ ids: [], copies: {} });
    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();

    tx.userJobState.createMany.mockResolvedValue({ count: 0 });
    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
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

    it('adds no row for it when the user applied to another copy: that row is the job', async () => {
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
      expect(inserted().data.map((row) => row.posting_id)).not.toContain(
        'greenhouse-kept',
      );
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

    it('imports nothing when every job shown is hidden under a copy', async () => {
      board.orderedIds.mockResolvedValue({
        ids: ['greenhouse-kept'],
        copies: { 'greenhouse-kept': ['jsearch-copy'] },
      });
      userHas([['jsearch-copy', 'hidden_at']]);

      expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
      expect(tx.userJobState.createMany).not.toHaveBeenCalled();
    });
  });

  it('answers 404 ACCOUNT_NOT_FOUND when the user has no account row, writing nothing', async () => {
    tx.appUser.count.mockResolvedValue(0);

    await expect(service.importBoard(USER, {})).rejects.toMatchObject({
      response: { code: 'ACCOUNT_NOT_FOUND' },
    });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
  });
});
