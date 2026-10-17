import { readFileSync } from 'fs';
import { join } from 'path';
import { JobProviderError } from '../../errors/job-errors';
import { usdConverter } from '../../currency/usd-converter';
import { boardPostingWrite } from '../board-posting-write';
import type { BoardIndexClients } from './board-index-clients';
import type {
  BoardJobInput,
  BoardRef,
  StoredBoardPosting,
} from './board-reader';
import {
  GREENHOUSE_WHOLE_BOARD_SHARE,
  GreenhouseReader,
} from './greenhouse.reader';

jest.mock('../../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    log: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  })),
}));

type Job = Record<string, unknown> & { id: number; updated_at: string };

/**
 * Real gitlab answers of the same moment, trimmed: the list without
 * `content` (no offices) and the content answer (offices, and the first
 * sentence of each text).
 */
function fixture(name: string): { jobs: Job[] } {
  return JSON.parse(
    readFileSync(
      join(__dirname, '..', '..', 'providers', 'fixtures', `${name}.json`),
      'utf8',
    ),
  ) as { jobs: Job[] };
}
const LIST = fixture('greenhouse-gitlab-list');
const CONTENT = fixture('greenhouse-gitlab-content');

const BOARD: BoardRef = { id: 'board-1', slug: 'gitlab', status: 'active' };
const PATH = '/v1/boards/gitlab/jobs';

function setup() {
  const get = jest.fn();
  const clients = {
    greenhouse: { get },
    usage: { greenhouse: { requests: 0, bytes: 0 } },
  } as unknown as BoardIndexClients;
  return { get, reader: new GreenhouseReader(clients) };
}

/** Answers the board path from `list` or `content` by the `content` param, and one-job paths from `detail`. */
function answer(
  get: jest.Mock,
  {
    list = LIST,
    content = CONTENT,
    detail = (id: string): unknown =>
      CONTENT.jobs.find((job) => String(job.id) === id),
  }: {
    list?: unknown;
    content?: unknown;
    detail?: (id: string) => unknown;
  } = {},
): void {
  get.mockImplementation((path: string, params: Record<string, string>) => {
    if (path === PATH) {
      return Promise.resolve(params.content === 'true' ? content : list);
    }
    const id = path.slice(PATH.length + 1);
    const found = detail(id);
    return found instanceof Error
      ? Promise.reject(found)
      : Promise.resolve(found);
  });
}

/** What the index would store after `jobs`, keyed by external id. */
function storedFrom(jobs: BoardJobInput[]): Map<string, StoredBoardPosting> {
  return new Map(
    jobs.map((job) => [
      job.listing.id,
      {
        postingId: `posting-${job.listing.id}`,
        sourceUpdatedAt: job.sourceUpdatedAt,
        descriptionSourceUpdatedAt: job.sourceUpdatedAt,
        described: job.description !== null,
        officeNames: [...job.officeNames],
      },
    ]),
  );
}

/** The row hash the board write keeps for a job of the gitlab board. */
function rowHash(job: BoardJobInput): string {
  return boardPostingWrite(
    job,
    { site: 'greenhouse', slug: 'gitlab', companyName: 'GitLab' },
    usdConverter(new Map([['USD', 1]])),
    new Date('2026-10-15T09:00:00.000Z'),
  )!.rowHash;
}

/** The listing without its description. */
function bare(job: BoardJobInput): unknown {
  return { ...job.listing, description: undefined };
}

function notFound(): JobProviderError {
  return new JobProviderError('greenhouse', 'http', 'HTTP 404', {
    status: 404,
  });
}

describe('GreenhouseReader', () => {
  it('reads a board never read whole, with content and offices', async () => {
    const { get, reader } = setup();
    answer(get);

    const read = await reader.readBoard(
      { ...BOARD, status: 'pending' },
      new Map(),
    );

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(
      PATH,
      { content: 'true' },
      { signal: undefined },
    );
    expect(read.status).toBe('ok');
    expect(read.companyName).toBe('GitLab');
    expect(read.jobs).toHaveLength(215);
    expect(read.listedIds).toEqual(read.jobs.map((job) => job.listing.id));
    expect(read.jobs[0]).toMatchObject({
      listing: { id: '8860302002', company: 'GitLab' },
      description:
        'GitLab is the intelligent orchestration platform for DevSecOps.',
      officeNames: ['France'],
      sourceUpdatedAt: new Date('2026-10-02T15:31:50.000Z'),
    });
  });

  describe('offices parity (list mode against content mode)', () => {
    it('maps all 215 gitlab jobs the same from the list plus stored offices: equal listings and row hashes', async () => {
      const { get, reader } = setup();
      answer(get);
      const content = await reader.readBoard(
        { ...BOARD, status: 'pending' },
        new Map(),
      );
      get.mockClear();

      const list = await reader.readBoard(BOARD, storedFrom(content.jobs));

      // Nothing changed since: one list request, no description read.
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith(PATH, {}, { signal: undefined });
      expect(list.jobs).toHaveLength(215);
      expect(list.jobs.every((job) => job.description === null)).toBe(true);
      expect(list.jobs.map(bare)).toEqual(content.jobs.map(bare));
      expect(list.jobs.map(rowHash)).toEqual(content.jobs.map(rowHash));
    });

    it('would map some jobs differently without the stored offices', async () => {
      const { get, reader } = setup();
      answer(get);
      const content = await reader.readBoard(
        { ...BOARD, status: 'pending' },
        new Map(),
      );
      const stored = storedFrom(content.jobs);
      for (const job of stored.values()) {
        job.officeNames = [];
      }

      const list = await reader.readBoard(BOARD, stored);

      const differing = list.jobs.filter(
        (job, index) =>
          JSON.stringify(bare(job)) !==
          JSON.stringify(bare(content.jobs[index])),
      );
      expect(differing.length).toBeGreaterThan(0);
    });
  });

  describe('descriptions', () => {
    async function storedState() {
      const { get, reader } = setup();
      answer(get);
      const content = await reader.readBoard(
        { ...BOARD, status: 'pending' },
        new Map(),
      );
      return storedFrom(content.jobs);
    }

    /** The list fixture with `count` jobs edited after their description was read. */
    function edited(count: number): { jobs: Job[] } {
      return {
        jobs: LIST.jobs.map((job, index) =>
          index < count ? { ...job, updated_at: '2026-10-14T09:00:00Z' } : job,
        ),
      };
    }

    it('reads each changed job alone below a quarter of the board', async () => {
      const stored = await storedState();
      const { get, reader } = setup();
      const changed = Math.ceil(215 * GREENHOUSE_WHOLE_BOARD_SHARE) - 1;
      const list = edited(changed);
      answer(get, {
        list,
        detail: (id) => ({
          ...CONTENT.jobs.find((job) => String(job.id) === id),
          updated_at: '2026-10-14T09:00:00Z',
        }),
      });

      const read = await reader.readBoard(BOARD, stored);

      expect(get).toHaveBeenCalledTimes(1 + changed);
      expect(get.mock.calls[1][0]).toBe(`${PATH}/${LIST.jobs[0].id}`);
      const described = read.jobs.filter((job) => job.description !== null);
      expect(described).toHaveLength(changed);
      expect(described[0]).toMatchObject({
        sourceUpdatedAt: new Date('2026-10-14T09:00:00Z'),
        officeNames: ['France'],
      });
    });

    it('reads the whole board again for a bulk edit of a quarter or more', async () => {
      const stored = await storedState();
      const { get, reader } = setup();
      const changed = Math.ceil(215 * GREENHOUSE_WHOLE_BOARD_SHARE);
      answer(get, {
        list: edited(changed),
        content: {
          jobs: CONTENT.jobs.map((job, index) =>
            index < changed
              ? { ...job, updated_at: '2026-10-14T09:00:00Z' }
              : job,
          ),
        },
      });

      const read = await reader.readBoard(BOARD, stored);

      expect(get.mock.calls.map(([, params]) => params)).toEqual([
        {},
        { content: 'true' },
      ]);
      expect(read.jobs.every((job) => job.description !== null)).toBe(true);
      expect(read.jobs[0].sourceUpdatedAt).toEqual(
        new Date('2026-10-14T09:00:00Z'),
      );
    });

    it('reads new and undescribed jobs, and marks a failed one-job call', async () => {
      const stored = await storedState();
      stored.delete(String(LIST.jobs[0].id));
      stored.get(String(LIST.jobs[1].id))!.described = false;
      const { get, reader } = setup();
      answer(get, {
        detail: (id) =>
          id === String(LIST.jobs[1].id)
            ? notFound()
            : CONTENT.jobs.find((job) => String(job.id) === id),
      });

      const read = await reader.readBoard(BOARD, stored);

      expect(get).toHaveBeenCalledTimes(3);
      expect(read.jobs[0].description).not.toBeNull();
      expect(read.jobs[1]).toMatchObject({
        description: null,
        descriptionFailed: true,
      });
      expect(read.listedIds).toContain(String(LIST.jobs[1].id));
    });

    it('lets a throttled one-job call fail the read, to be paused and read again', async () => {
      const stored = await storedState();
      stored.delete(String(LIST.jobs[0].id));
      const { get, reader } = setup();
      const throttle = new JobProviderError('greenhouse', 'rate_limited', 'x', {
        status: 429,
        retryAfterMs: 60_000,
      });
      answer(get, { detail: () => throttle });

      await expect(reader.readBoard(BOARD, stored)).rejects.toBe(throttle);
    });
  });

  it('reads a 404 as a missing board', async () => {
    const { get, reader } = setup();
    get.mockRejectedValue(notFound());

    await expect(reader.readBoard(BOARD, new Map())).resolves.toEqual({
      status: 'missing',
      listedIds: [],
      jobs: [],
    });
  });

  it('reads an empty board as listing nothing', async () => {
    const { get, reader } = setup();
    get.mockResolvedValue({ jobs: [] });

    await expect(reader.readBoard(BOARD, new Map())).resolves.toMatchObject({
      status: 'ok',
      listedIds: [],
      jobs: [],
    });
  });

  it.each([
    ['an answer without jobs', { error: 'nope' }],
    ['jobs that cannot be read', { jobs: [{ id: 'x' }, { title: 'y' }] }],
  ])('fails on %s', async (_label, body) => {
    const { get, reader } = setup();
    get.mockResolvedValue(body);

    await expect(reader.readBoard(BOARD, new Map())).rejects.toMatchObject({
      kind: 'invalid_response',
    });
  });

  it('reads one description with its page URL for the backlog', async () => {
    const { get, reader } = setup();
    answer(get);

    await expect(
      reader.readDescription({
        id: 'row-1',
        externalId: '8860302002',
        slug: 'gitlab',
      }),
    ).resolves.toEqual({
      description:
        'GitLab is the intelligent orchestration platform for DevSecOps.',
      url: 'https://job-boards.greenhouse.io/gitlab/jobs/8860302002',
    });
  });
});
