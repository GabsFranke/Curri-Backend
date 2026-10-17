import { matchWordSet } from '../providers/feed-search.util';
import {
  POSTING_BACKFILL_BATCH_SIZE,
  PostingBackfillService,
} from './posting-backfill.service';

interface Row {
  id: string;
  title: string;
  description: string;
}

function rows(count: number, from = 0): Row[] {
  return Array.from({ length: count }, (_v, i) => ({
    id: `p-${String(from + i).padStart(4, '0')}`,
    title: 'Backend Engineer',
    description: 'Ship things.',
  }));
}

function build() {
  const prisma = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new PostingBackfillService(prisma as never, logger as never);
  return { service, prisma, logger };
}

/** The SQL text and bound values of one mocked raw call. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [query] = call as [{ text: string; values: unknown[] }];
  return { text: query.text, values: query.values };
}

/** The derived values bound (as JSON) to one `$executeRaw` call. */
function derivedOf(call: unknown[]): Array<{
  id: string;
  seniority: string;
  years: number | null;
  search_words: string[];
}> {
  const [, json] = call as [TemplateStringsArray, string];
  return JSON.parse(json) as ReturnType<typeof derivedOf>;
}

describe('PostingBackfillService', () => {
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    env = { ...process.env };
  });

  afterEach(() => {
    process.env = env;
  });

  describe('onApplicationBootstrap', () => {
    it('does nothing under NODE_ENV=test', () => {
      process.env.NODE_ENV = 'test';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('does nothing when JOBS_POSTING_BACKFILL_DISABLED=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.JOBS_POSTING_BACKFILL_DISABLED = 'true';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('starts the backfill without waiting for it', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.JOBS_POSTING_BACKFILL_DISABLED;
      const { service, prisma, logger } = build();
      let release: (value: Row[]) => void = () => undefined;
      prisma.$queryRaw.mockReturnValue(
        new Promise<Row[]>((resolve) => {
          release = resolve;
        }),
      );

      expect(service.onApplicationBootstrap()).toBeUndefined();
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(logger.log).not.toHaveBeenCalled();

      release([]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(logger.log).toHaveBeenCalledWith(
        'Posting backfill: derived 0 posting(s)',
      );
    });
  });

  describe('backfill', () => {
    it('derives underived postings in batches of 500, paged by id, until a short batch', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(POSTING_BACKFILL_BATCH_SIZE))
        .mockResolvedValueOnce(rows(3, POSTING_BACKFILL_BATCH_SIZE));
      prisma.$executeRaw
        .mockResolvedValueOnce(POSTING_BACKFILL_BATCH_SIZE)
        .mockResolvedValueOnce(3);

      await expect(service.backfill()).resolves.toBe(503);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
      const [first, second] = prisma.$queryRaw.mock.calls.map(sqlOf);
      expect(first.values).toEqual(['', POSTING_BACKFILL_BATCH_SIZE]);
      expect(second.values).toEqual(['p-0499', POSTING_BACKFILL_BATCH_SIZE]);
      expect(first.text.replace(/\s+/g, ' ')).toContain(
        'WHERE (seniority IS NULL OR search_words IS NULL) AND id > $1 ORDER BY id LIMIT $2',
      );
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(logger.log).toHaveBeenCalledWith(
        'Posting backfill: derived 503 posting(s)',
      );
    });

    it('binds the seniority of the title, the years of title and description, and the title words', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce([
        { id: 'a', title: 'Senior Data Engineer', description: 'Python.' },
        {
          id: 'b',
          title: 'Junior Developer (2+ years experience)',
          description: 'At least 1 year of experience with React.',
        },
        { id: 'c', title: 'Internal Tools Engineer', description: '' },
      ]);
      prisma.$executeRaw.mockResolvedValueOnce(3);

      await service.backfill();

      expect(derivedOf(prisma.$executeRaw.mock.calls[0])).toEqual([
        {
          id: 'a',
          seniority: 'senior',
          years: null,
          search_words: [...matchWordSet('Senior Data Engineer')],
        },
        {
          id: 'b',
          seniority: 'entry',
          years: 1,
          search_words: [
            ...matchWordSet('Junior Developer (2+ years experience)'),
          ],
        },
        {
          id: 'c',
          seniority: 'mid',
          years: null,
          search_words: [...matchWordSet('Internal Tools Engineer')],
        },
      ]);
    });

    it('keeps the values already set and writes only rows still underived', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce(rows(1));
      prisma.$executeRaw.mockResolvedValueOnce(1);

      await service.backfill();

      const sql = (prisma.$executeRaw.mock.calls[0][0] as string[])
        .join('?')
        .replace(/\s+/g, ' ');
      expect(sql).toContain('seniority = COALESCE(p.seniority, d.seniority)');
      expect(sql).toContain(
        'search_words = COALESCE(p.search_words, d.search_words)',
      );
      expect(sql).toContain(
        'AND (p.seniority IS NULL OR p.search_words IS NULL)',
      );
      expect(sql).not.toContain('updated_at');
    });

    it('makes no update when nothing is underived', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce([]);

      await expect(service.backfill()).resolves.toBe(0);

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('goes on past a full batch that upserts derived meanwhile', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(POSTING_BACKFILL_BATCH_SIZE))
        .mockResolvedValueOnce(rows(2, POSTING_BACKFILL_BATCH_SIZE));
      prisma.$executeRaw.mockResolvedValueOnce(0).mockResolvedValueOnce(2);

      await expect(service.backfill()).resolves.toBe(2);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    });

    it('logs a failure instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(POSTING_BACKFILL_BATCH_SIZE))
        .mockRejectedValueOnce(new Error('connection lost'));
      prisma.$executeRaw.mockResolvedValueOnce(POSTING_BACKFILL_BATCH_SIZE);

      await expect(service.backfill()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'Posting backfill failed after 500 posting(s): connection lost',
        expect.any(String),
      );
      expect(logger.log).not.toHaveBeenCalled();
    });
  });
});
