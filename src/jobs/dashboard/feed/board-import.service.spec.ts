import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../database/prisma.service';
import type { JobBoardFeedService } from '../../public/job-board-feed.service';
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
  let prisma: {
    userJobState: { createMany: jest.Mock };
    appUser: { count: jest.Mock };
  };
  let board: { orderedIds: jest.Mock };
  let service: BoardImportService;

  beforeEach(() => {
    prisma = {
      userJobState: { createMany: jest.fn().mockResolvedValue({ count: 2 }) },
      appUser: { count: jest.fn().mockResolvedValue(1) },
    };
    board = { orderedIds: jest.fn().mockResolvedValue(['p-1', 'p-2', 'p-3']) };
    service = new BoardImportService(
      prisma as unknown as PrismaService,
      board as unknown as JobBoardFeedService,
    );
  });

  it('inserts the board jobs in its order, found now, skipping the rows already in the inbox', async () => {
    const client = { ip: '198.51.100.9', userAgent: 'Mozilla/5.0' };

    expect(await service.importBoard(USER, { q: ['nurse'] }, client)).toEqual({
      added: 2,
    });

    expect(board.orderedIds).toHaveBeenCalledWith(
      { q: ['nurse'], sort: 'relevance' },
      client,
      BOARD_IMPORT_MAX,
    );
    const { data, skipDuplicates } = prisma.userJobState.createMany.mock
      .calls[0][0] as {
      data: Array<Record<string, unknown>>;
      skipDuplicates: boolean;
    };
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
  });

  it('writes nothing when the board shows no job', async () => {
    board.orderedIds.mockResolvedValue([]);

    expect(await service.importBoard(USER, {})).toEqual({ added: 0 });
    expect(prisma.userJobState.createMany).not.toHaveBeenCalled();
  });

  it('answers 404 ACCOUNT_NOT_FOUND when the user has no account row', async () => {
    prisma.userJobState.createMany.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('fk', {
        code: 'P2003',
        clientVersion: 'test',
      }),
    );
    prisma.appUser.count.mockResolvedValue(0);

    await expect(service.importBoard(USER, {})).rejects.toMatchObject({
      response: { code: 'ACCOUNT_NOT_FOUND' },
    });
  });

  it('rethrows a foreign key error of a posting deleted meanwhile', async () => {
    const error = new Prisma.PrismaClientKnownRequestError('fk', {
      code: 'P2003',
      clientVersion: 'test',
    });
    prisma.userJobState.createMany.mockRejectedValue(error);

    await expect(service.importBoard(USER, {})).rejects.toBe(error);
  });
});
