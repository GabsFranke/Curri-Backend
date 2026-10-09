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
    jobPosting: { findMany: jest.fn() },
    $executeRaw: jest.fn(),
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new PostingBackfillService(prisma as never, logger as never);
  return { service, prisma, logger };
}

/** The `[ids, seniorities, years]` bound to one `$executeRaw` call. */
function boundArrays(call: unknown[]): [string[], string[], unknown[]] {
  const [, ids, seniorities, years] = call as [
    TemplateStringsArray,
    string[],
    string[],
    unknown[],
  ];
  return [ids, seniorities, years];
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

      expect(prisma.jobPosting.findMany).not.toHaveBeenCalled();
    });

    it('does nothing when JOBS_POSTING_BACKFILL_DISABLED=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.JOBS_POSTING_BACKFILL_DISABLED = 'true';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.jobPosting.findMany).not.toHaveBeenCalled();
    });

    it('starts the backfill without waiting for it', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.JOBS_POSTING_BACKFILL_DISABLED;
      const { service, prisma, logger } = build();
      let release: (value: Row[]) => void = () => undefined;
      prisma.jobPosting.findMany.mockReturnValue(
        new Promise<Row[]>((resolve) => {
          release = resolve;
        }),
      );

      expect(service.onApplicationBootstrap()).toBeUndefined();
      expect(prisma.jobPosting.findMany).toHaveBeenCalledTimes(1);
      expect(logger.log).not.toHaveBeenCalled();

      release([]);
      await new Promise((resolve) => setImmediate(resolve));
      expect(logger.log).toHaveBeenCalledWith(
        'Posting seniority backfill: classified 0 posting(s)',
      );
    });
  });

  describe('backfill', () => {
    it('classifies unclassified postings in batches of 500 until none remain', async () => {
      const { service, prisma, logger } = build();
      prisma.jobPosting.findMany
        .mockResolvedValueOnce(rows(POSTING_BACKFILL_BATCH_SIZE))
        .mockResolvedValueOnce(rows(3, POSTING_BACKFILL_BATCH_SIZE));
      prisma.$executeRaw
        .mockResolvedValueOnce(POSTING_BACKFILL_BATCH_SIZE)
        .mockResolvedValueOnce(3);

      await expect(service.backfill()).resolves.toBe(503);

      expect(prisma.jobPosting.findMany).toHaveBeenCalledTimes(2);
      expect(prisma.jobPosting.findMany).toHaveBeenCalledWith({
        where: { seniority: null },
        select: { id: true, title: true, description: true },
        orderBy: { id: 'asc' },
        take: 500,
      });
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(logger.log).toHaveBeenCalledWith(
        'Posting seniority backfill: classified 503 posting(s)',
      );
    });

    it('binds the ids with the seniority of the title and the years of title and description', async () => {
      const { service, prisma } = build();
      prisma.jobPosting.findMany.mockResolvedValueOnce([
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

      const [ids, seniorities, years] = boundArrays(
        prisma.$executeRaw.mock.calls[0],
      );
      expect(ids).toEqual(['a', 'b', 'c']);
      expect(seniorities).toEqual(['senior', 'entry', 'mid']);
      expect(years).toEqual([null, 1, null]);
      const sql = (prisma.$executeRaw.mock.calls[0][0] as string[]).join('?');
      expect(sql).toContain('AND p.seniority IS NULL');
    });

    it('makes no update when nothing is unclassified', async () => {
      const { service, prisma } = build();
      prisma.jobPosting.findMany.mockResolvedValueOnce([]);

      await expect(service.backfill()).resolves.toBe(0);

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('stops after a full batch that updated nothing', async () => {
      const { service, prisma } = build();
      prisma.jobPosting.findMany.mockResolvedValue(
        rows(POSTING_BACKFILL_BATCH_SIZE),
      );
      prisma.$executeRaw.mockResolvedValue(0);

      await expect(service.backfill()).resolves.toBe(0);

      expect(prisma.jobPosting.findMany).toHaveBeenCalledTimes(1);
    });

    it('logs a failure instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.jobPosting.findMany
        .mockResolvedValueOnce(rows(POSTING_BACKFILL_BATCH_SIZE))
        .mockRejectedValueOnce(new Error('connection lost'));
      prisma.$executeRaw.mockResolvedValueOnce(POSTING_BACKFILL_BATCH_SIZE);

      await expect(service.backfill()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'Posting seniority backfill failed after 500 posting(s): connection lost',
        expect.any(String),
      );
      expect(logger.log).not.toHaveBeenCalled();
    });
  });
});
