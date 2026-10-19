import type { PrismaService } from '../../../database/prisma.service';
import type { JobBoardFeedService } from '../../public/job-board-feed.service';
import type { RunResultsWriter } from '../runs/run-results.writer';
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
    userJobState: { createMany: jest.Mock };
  };
  let prisma: { $transaction: jest.Mock };
  let board: { orderedIds: jest.Mock };
  let writer: { pruneFeed: jest.Mock };
  let service: BoardImportService;

  beforeEach(() => {
    tx = {
      appUser: { count: jest.fn().mockResolvedValue(1) },
      $queryRaw: jest
        .fn()
        .mockResolvedValue([{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]),
      userJobState: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
    };
    prisma = {
      $transaction: jest.fn((callback: (client: unknown) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    board = { orderedIds: jest.fn().mockResolvedValue(['p-1', 'p-2', 'p-3']) };
    writer = { pruneFeed: jest.fn().mockResolvedValue(0) };
    service = new BoardImportService(
      prisma as unknown as PrismaService,
      board as unknown as JobBoardFeedService,
      writer as unknown as RunResultsWriter,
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
    expect(writer.pruneFeed).toHaveBeenCalledWith(tx, USER);
    expect(tx.userJobState.createMany.mock.invocationCallOrder[0]).toBeLessThan(
      writer.pruneFeed.mock.invocationCallOrder[0],
    );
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
    board.orderedIds.mockResolvedValueOnce([]);
    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();

    tx.userJobState.createMany.mockResolvedValue({ count: 0 });
    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
    expect(writer.pruneFeed).not.toHaveBeenCalled();
  });

  it('answers 404 ACCOUNT_NOT_FOUND when the user has no account row, writing nothing', async () => {
    tx.appUser.count.mockResolvedValue(0);

    await expect(service.importBoard(USER, {})).rejects.toMatchObject({
      response: { code: 'ACCOUNT_NOT_FOUND' },
    });
    expect(tx.userJobState.createMany).not.toHaveBeenCalled();
  });
});
