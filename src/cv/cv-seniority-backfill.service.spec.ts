import {
  CV_SENIORITY_BACKFILL_BATCH_SIZE,
  CvSeniorityBackfillService,
} from './cv-seniority-backfill.service';

interface Row {
  id: string;
  job_title: string;
}

function rows(count: number, from = 0): Row[] {
  return Array.from({ length: count }, (_v, i) => ({
    id: `cv-${String(from + i).padStart(4, '0')}`,
    job_title: 'Backend Engineer',
  }));
}

function build() {
  const prisma = {
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn(),
  };
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  const service = new CvSeniorityBackfillService(
    prisma as never,
    logger as never,
  );
  return { service, prisma, logger };
}

/** The SQL text and bound values of one mocked raw call. */
function sqlOf(call: unknown[]): { text: string; values: unknown[] } {
  const [query] = call as [{ text: string; values: unknown[] }];
  return { text: query.text, values: query.values };
}

/** The values bound (as JSON) to one `$executeRaw` call. */
function classifiedOf(
  call: unknown[],
): Array<{ id: string; job_title: string; seniority: string }> {
  const [, json] = call as [TemplateStringsArray, string];
  return JSON.parse(json) as ReturnType<typeof classifiedOf>;
}

describe('CvSeniorityBackfillService', () => {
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

    it('does nothing when CV_SENIORITY_BACKFILL_DISABLED=true', () => {
      process.env.NODE_ENV = 'production';
      process.env.CV_SENIORITY_BACKFILL_DISABLED = 'true';
      const { service, prisma } = build();

      service.onApplicationBootstrap();

      expect(prisma.$queryRaw).not.toHaveBeenCalled();
    });

    it('starts the backfill without waiting for it', async () => {
      process.env.NODE_ENV = 'production';
      delete process.env.CV_SENIORITY_BACKFILL_DISABLED;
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
        'CV seniority backfill: classified 0 CV(s)',
      );
    });
  });

  describe('backfill', () => {
    it('classifies unclassified CVs in batches of 500, paged by id, until a short batch', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(CV_SENIORITY_BACKFILL_BATCH_SIZE))
        .mockResolvedValueOnce(rows(3, CV_SENIORITY_BACKFILL_BATCH_SIZE));
      prisma.$executeRaw
        .mockResolvedValueOnce(CV_SENIORITY_BACKFILL_BATCH_SIZE)
        .mockResolvedValueOnce(3);

      await expect(service.backfill()).resolves.toBe(503);

      const [first, second] = prisma.$queryRaw.mock.calls.map(sqlOf);
      expect(first.values).toEqual(['', CV_SENIORITY_BACKFILL_BATCH_SIZE]);
      expect(second.values).toEqual([
        'cv-0499',
        CV_SENIORITY_BACKFILL_BATCH_SIZE,
      ]);
      expect(first.text.replace(/\s+/g, ' ')).toContain(
        "WHERE seniority IS NULL AND job_title ~ '[^[:space:]]' AND id > $1 ORDER BY id LIMIT $2",
      );
      expect(prisma.$executeRaw).toHaveBeenCalledTimes(2);
      expect(logger.log).toHaveBeenCalledWith(
        'CV seniority backfill: classified 503 CV(s)',
      );
    });

    it('binds the seniority of each title, and none for a title the classifier reads as blank', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce([
        { id: 'a', job_title: 'Senior Data Engineer' },
        { id: 'b', job_title: 'Junior Developer' },
        { id: 'c', job_title: ' ' },
        { id: 'd', job_title: 'Product Designer' },
      ]);
      prisma.$executeRaw.mockResolvedValueOnce(3);

      await service.backfill();

      expect(classifiedOf(prisma.$executeRaw.mock.calls[0])).toEqual([
        { id: 'a', job_title: 'Senior Data Engineer', seniority: 'senior' },
        { id: 'b', job_title: 'Junior Developer', seniority: 'entry' },
        { id: 'd', job_title: 'Product Designer', seniority: 'mid' },
      ]);
    });

    it('writes only CVs still unclassified with the same title, and not updated_at', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw.mockResolvedValueOnce(rows(1));
      prisma.$executeRaw.mockResolvedValueOnce(1);

      await service.backfill();

      const sql = (prisma.$executeRaw.mock.calls[0][0] as string[])
        .join('?')
        .replace(/\s+/g, ' ');
      expect(sql).toContain('SET seniority = d.seniority');
      expect(sql).toContain(
        'AND c.seniority IS NULL AND c.job_title = d.job_title',
      );
      expect(sql).not.toContain('updated_at');
    });

    it('makes no update when nothing is unclassified, or nothing classifiable', async () => {
      const { service, prisma } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'a', job_title: '　' }]);

      await expect(service.backfill()).resolves.toBe(0);
      await expect(service.backfill()).resolves.toBe(0);

      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('logs a failure instead of throwing', async () => {
      const { service, prisma, logger } = build();
      prisma.$queryRaw
        .mockResolvedValueOnce(rows(CV_SENIORITY_BACKFILL_BATCH_SIZE))
        .mockRejectedValueOnce(new Error('connection lost'));
      prisma.$executeRaw.mockResolvedValueOnce(
        CV_SENIORITY_BACKFILL_BATCH_SIZE,
      );

      await expect(service.backfill()).resolves.toBeNull();

      expect(logger.error).toHaveBeenCalledWith(
        'CV seniority backfill failed after 500 CV(s): connection lost',
        expect.any(String),
      );
      expect(logger.log).not.toHaveBeenCalled();
    });
  });
});
